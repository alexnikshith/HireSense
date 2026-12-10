import os
import sys
import json
import time
import asyncio
import urllib.parse
from contextlib import asynccontextmanager
from dotenv import load_dotenv

load_dotenv()

# Ensure the 'api' directory is in the path for module discovery
sys.path.append(os.path.dirname(os.path.abspath(__file__)))

from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Request, Header
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse, Response
from pydantic import BaseModel
import uvicorn
import httpx

# Core modules
try:
    from modules.parser import ResumeParser, build_docx_bytes
    from modules.nlp_engine import NLPEngine
    from modules.matcher import JobMatcher
    from modules.scorer import ATSScorer
    from modules.suggestions import SuggestionsEngine
    from modules.database import Database, hash_password, verify_password, utc_now_iso
    from modules.job_aggregator import JobAggregator
    from modules.mailer import send_application_confirmation, send_password_reset_email
    from modules.email_tracker import sync_user_applications
    from modules.resume_alterer import ResumeAlterer
except Exception as _e:
    err_msg = str(_e)
    print(f"IMPORT ERROR: {err_msg}")
    raise


# Initialize Database & Engines once
db = Database()
db.init_schema()

parser = ResumeParser()
nlp = NLPEngine()
matcher = JobMatcher()
scorer = ATSScorer()
suggester = SuggestionsEngine()
job_aggregator = JobAggregator()
resume_alterer = ResumeAlterer()


async def _run_global_background_sync() -> dict:
    """Sync active applications for every user with Gmail OAuth or IMAP credentials."""
    oauth_users = {r[0] for r in db.fetchall("SELECT username FROM oauth_tokens")}
    imap_users = {r[0] for r in db.fetchall("SELECT username FROM email_credentials")}
    connected_users = sorted(oauth_users | imap_users)
    total_updates = 0
    synced_users = 0
    for uname in connected_users:
        apps = db.list_applications(uname)
        if not any(a.get("status") in ("Applied", "Interviewing") for a in apps):
            continue
        try:
            res = await sync_user_applications(db, uname)
            synced_users += 1
            total_updates += len(res.get("updates") or [])
        except Exception:
            pass
    return {"connected_users": len(connected_users), "synced_users": synced_users, "updates": total_updates}


async def _background_sync_loop():
    while True:
        await asyncio.sleep(120)
        try:
            await _run_global_background_sync()
        except Exception:
            pass


@asynccontextmanager
async def lifespan(_app: FastAPI):
    bg_task = None
    if not os.environ.get("VERCEL") and not os.environ.get("DISABLE_BG_SYNC"):
        bg_task = asyncio.create_task(_background_sync_loop())
    try:
        yield
    finally:
        if bg_task:
            bg_task.cancel()


app = FastAPI(title="Talent Scope AI API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Request Models
# ---------------------------------------------------------------------------

class SignupRequest(BaseModel):
    username: str
    email: str
    password: str
    full_name: str = ""


class LoginRequest(BaseModel):
    username_or_email: str
    password: str


class UpdateProfileRequest(BaseModel):
    username: str
    full_name: str = ""
    email: str = ""
    phone: str = ""
    location: str = ""
    target_role: str = ""
    bio: str = ""


class UpdateUserRequest(BaseModel):
    username: str
    credits: int = 400
    active_plan: str = "free"


class SyncLegacyRequest(BaseModel):
    username: str
    resumes: list[dict] = []
    applications: list[dict] = []
    last_analysis: dict | None = None
    last_job_description: str = ""
    last_resume_filename: str = ""


class OptimizeBulletsRequest(BaseModel):
    bullets: list[str]
    job_description: str = ""
    full_text: str = ""
    use_ai: bool = True


class ExportDocxRequest(BaseModel):
    title: str = "Tailored Resume"
    bullets: list[str]
    summary: str = ""


class ChangePasswordRequest(BaseModel):
    username: str
    current_password: str = ""
    new_password: str


class ForgotPasswordRequest(BaseModel):
    username_or_email: str


class ResetPasswordRequest(BaseModel):
    username_or_email: str
    code: str
    new_password: str


class SaveAlteredResumeRequest(BaseModel):
    username: str
    draft_id: str | None = None
    title: str
    bullets: list[str]
    full_text: str
    target_jd: str = ""


class ApplyJobRequest(BaseModel):
    username: str
    job_id: str
    title: str
    company: str
    location: str = ""
    salary: str = "Not disclosed"
    job_type: str = "Full-time"
    apply_link: str = ""
    source_portal: str = "Verified Portal"
    logo: str = ""
    candidate_name: str = ""
    candidate_email: str = ""
    resume_filename: str = ""
    cover_note: str = ""
    send_email: bool = True


class EmailConnectRequest(BaseModel):
    username: str
    email_address: str
    app_password: str
    imap_server: str = "imap.gmail.com"


class EmailSyncRequest(BaseModel):
    username: str
    tracked_companies: list[str] = []


# ---------------------------------------------------------------------------
# Auth & User Data Persistence Endpoints
# ---------------------------------------------------------------------------

@app.post("/api/auth/signup")
async def auth_signup(req: SignupRequest):
    username = req.username.strip()
    email = req.email.strip().lower()
    if not username or not email or not req.password:
        raise HTTPException(status_code=400, detail="Username, email, and password are required.")
    if len(req.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters.")

    existing_user = db.fetchone("SELECT 1 FROM users WHERE LOWER(username) = ?", (username.lower(),))
    existing_email = db.fetchone("SELECT 1 FROM users WHERE LOWER(email) = ?", (email,))
    if existing_user or existing_email:
        raise HTTPException(status_code=400, detail="Username or email already exists.")

    now = utc_now_iso()
    db.execute(
        """INSERT INTO users (username, email, password, credits, active_plan, full_name, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (username, email, hash_password(req.password), 400, "free", req.full_name.strip() or username, now, now),
    )
    token = db.create_session(username, email=email, full_name=req.full_name.strip() or username)
    bundle = db.get_user_bundle(username)
    return {
        "status": "success",
        "token": token,
        "username": username,
        "email": email,
        "bundle": bundle,
    }


@app.post("/api/auth/login")
async def auth_login(req: LoginRequest):
    identifier = req.username_or_email.strip().lower()
    if not identifier or not req.password:
        raise HTTPException(status_code=400, detail="Please enter both username/email and password.")

    user = db.fetchone(
        "SELECT username, email, password, active_plan FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?",
        (identifier, identifier),
    )
    if not user:
        raise HTTPException(status_code=404, detail="No account found with that username or email.")

    db_username, db_email, db_password, db_active_plan = user
    if not db_password:
        raise HTTPException(
            status_code=400,
            detail="This account uses Google Sign-In. Please click 'Sign in with Google'.",
        )

    is_valid, needs_rehash = verify_password(req.password, db_password)
    if not is_valid:
        raise HTTPException(status_code=401, detail="Incorrect password.")

    # Transparently upgrade legacy plaintext passwords in DB to PBKDF2-HMAC-SHA256
    if needs_rehash:
        db.execute(
            "UPDATE users SET password = ?, updated_at = ? WHERE username = ?",
            (hash_password(req.password), utc_now_iso(), db_username),
        )

    token = db.create_session(db_username, email=db_email or "", full_name=db_username)
    bundle = db.get_user_bundle(db_username)
    return {
        "status": "success",
        "token": token,
        "username": db_username,
        "email": db_email,
        "active_plan": db_active_plan,
        "bundle": bundle,
    }


@app.post("/api/auth/logout")
async def auth_logout(authorization: str | None = Header(default=None)):
    if authorization and authorization.startswith("Bearer "):
        db.delete_session(authorization[7:].strip())
    return {"status": "success"}


@app.get("/api/auth/user")
async def auth_user(username: str = "", authorization: str | None = Header(default=None)):
    resolved_user = ""
    token_payload = None
    if authorization and authorization.startswith("Bearer "):
        token_payload = db.get_session_payload(authorization[7:].strip())
        if token_payload:
            resolved_user = token_payload.get("u", "")
    if not resolved_user and username:
        resolved_user = username.strip()

    if not resolved_user:
        raise HTTPException(status_code=401, detail="Not authenticated.")

    bundle = db.get_user_bundle(resolved_user)
    if not bundle and token_payload:
        # Re-hydrate user row on ephemeral serverless /tmp SQLite if token signature is valid
        now = utc_now_iso()
        t_email = (token_payload.get("e") or f"{resolved_user}@example.com").lower()
        t_name = token_payload.get("n") or resolved_user
        try:
            db.execute(
                """INSERT INTO users (username, email, password, credits, active_plan, full_name, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(username) DO NOTHING""",
                (resolved_user, t_email, "", 400, "free", t_name, now, now),
            )
            bundle = db.get_user_bundle(resolved_user)
        except Exception:
            pass

    if not bundle:
        raise HTTPException(status_code=404, detail="User not found.")

    profile = bundle["profile"]
    return {
        **profile,
        "bundle": bundle,
    }


@app.post("/api/auth/profile")
async def update_profile(req: UpdateProfileRequest, authorization: str | None = Header(default=None)):
    resolved_user = req.username.strip()
    token_payload = None
    if authorization and authorization.startswith("Bearer "):
        token_payload = db.get_session_payload(authorization[7:].strip())
        if token_payload and not resolved_user:
            resolved_user = token_payload.get("u", "")

    if not resolved_user:
        raise HTTPException(status_code=400, detail="Username is required.")

    user = db.fetchone("SELECT username FROM users WHERE LOWER(username) = LOWER(?)", (resolved_user,))
    if not user and token_payload:
        now = utc_now_iso()
        db.execute(
            """INSERT INTO users (username, email, password, credits, active_plan, full_name, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(username) DO NOTHING""",
            (
                resolved_user,
                (req.email or token_payload.get("e") or f"{resolved_user}@example.com").strip().lower(),
                "",
                400,
                "free",
                req.full_name.strip() or resolved_user,
                now,
                now,
            ),
        )
        user = (resolved_user,)

    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    uname = user[0]

    email = req.email.strip().lower()
    if email:
        dup = db.fetchone(
            "SELECT username FROM users WHERE LOWER(email) = ? AND LOWER(username) != LOWER(?)",
            (email, uname),
        )
        if dup:
            raise HTTPException(status_code=400, detail="That email is already linked to another account.")

    db.execute(
        """UPDATE users
           SET full_name = ?, email = CASE WHEN ? != '' THEN ? ELSE email END,
               phone = ?, location = ?, target_role = ?, bio = ?, updated_at = ?
           WHERE username = ?""",
        (
            req.full_name.strip(),
            email,
            email,
            req.phone.strip(),
            req.location.strip(),
            req.target_role.strip(),
            req.bio.strip(),
            utc_now_iso(),
            uname,
        ),
    )
    return {"status": "success", "profile": db.get_user_profile(uname)}


@app.post("/api/auth/update")
async def auth_update(req: UpdateUserRequest):
    db.execute(
        "UPDATE users SET active_plan = ?, updated_at = ? WHERE username = ?",
        (req.active_plan, utc_now_iso(), req.username),
    )
    return {"status": "success"}


@app.post("/api/user/sync-legacy")
async def sync_legacy_data(req: SyncLegacyRequest):
    """Migrate any existing localStorage data into the database on sign-in."""
    user = db.fetchone("SELECT username FROM users WHERE LOWER(username) = LOWER(?)", (req.username.strip(),))
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    uname = user[0]

    for r in req.resumes:
        name = (r.get("name") or r.get("filename") or "").strip()
        if name:
            db.save_resume(uname, filename=name, file_type=r.get("type", "Uploaded"), is_primary=False)

    for a in req.applications:
        if a.get("title") and a.get("company"):
            db.upsert_application(uname, a)

    if req.last_analysis and isinstance(req.last_analysis, dict) and not db.list_analyses(uname, limit=1):
        fname = req.last_resume_filename or req.last_analysis.get("resume_meta", {}).get("filename", "resume.pdf")
        db.save_analysis(uname, fname, req.last_job_description, req.last_analysis)

    return {"status": "success", "bundle": db.get_user_bundle(uname)}


@app.get("/api/health")
@app.get("/health")
async def health():
    return {"status": "healthy", "version": "2.0.0"}


# ---------------------------------------------------------------------------
# Fast Multi-Portal Job Hunt
# ---------------------------------------------------------------------------

@app.get("/api/jobs")
async def get_jobs(
    query: str = "software engineer",
    country: str = "IN",
    location: str = "",
    job_type: str = "ALL",
    portal_filter: str = "ALL",
    page: int = 1,
    username: str = "",
):
    user_skills: list[str] = []
    if username:
        resumes = db.list_resumes(username)
        for res in resumes:
            parsed = res.get("parsed") or {}
            skills = parsed.get("skills") or parsed.get("technical_skills") or []
            if skills:
                user_skills = skills
                break
        if not user_skills:
            analyses = db.list_analyses(username, limit=1)
            if analyses:
                user_skills = analyses[0].get("result", {}).get("profile", {}).get("skills", [])

    try:
        return await job_aggregator.search_jobs(
            query=query,
            country=country,
            location=location,
            job_type=job_type,
            portal_filter=portal_filter,
            page=page,
            user_skills=user_skills,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to fetch jobs: {str(e)}")


# ---------------------------------------------------------------------------
# Real Job Application & Dual Confirmation Email
# ---------------------------------------------------------------------------

@app.post("/api/applications/apply")
async def submit_application(req: ApplyJobRequest):
    profile = db.get_user_profile(req.username)
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")

    uname = profile["username"]
    target_email = (req.candidate_email or profile.get("email") or "").strip()
    candidate_name = (req.candidate_name or profile.get("full_name") or uname).strip()

    app_record = db.upsert_application(
        uname,
        {
            "job_id": req.job_id,
            "title": req.title,
            "company": req.company,
            "location": req.location,
            "salary": req.salary,
            "job_type": req.job_type,
            "apply_link": req.apply_link,
            "source_portal": req.source_portal,
            "logo": req.logo,
            "status": "Applied",
            "status_reason": f"Applied via {req.source_portal}. Monitoring inbox for {req.company} confirmation.",
            "notes": req.cover_note,
        },
    )

    # Check inbox immediately in case the company sent an instant auto-acknowledge
    try:
        sync_res = await sync_user_applications(db, uname)
        if sync_res.get("applications"):
            updated_match = next((a for a in sync_res["applications"] if a["id"] == app_record["id"]), None)
            if updated_match:
                app_record = updated_match
    except Exception:
        pass

    email_result = {"sent": False, "method": "skipped", "needs_gmail_reauth": False, "message": "Email sending skipped."}
    if req.send_email:
        email_result = await send_application_confirmation(
            db=db,
            username=uname,
            to_email=target_email,
            candidate_name=candidate_name,
            app_record=app_record,
            resume_filename=req.resume_filename,
            cover_note=req.cover_note,
        )
        db.upsert_application(
            uname,
            {
                **app_record,
                "email_confirmation_sent": 1 if email_result.get("sent") else 0,
                "email_confirmation_detail": email_result.get("message", ""),
            },
        )
        db.add_application_event(
            application_id=app_record["id"],
            username=uname,
            stage=app_record["status"],
            title="Confirmation Email Sent" if email_result.get("sent") else "Confirmation Email Pending Setup",
            detail=email_result.get("message", ""),
            source="mailer",
        )
        app_record = db.get_application(uname, app_record["id"])

    return {
        "status": "success",
        "application": app_record,
        "email": email_result,
    }


@app.get("/api/applications")
async def list_user_applications(username: str):
    profile = db.get_user_profile(username)
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    return {"status": "success", "applications": db.list_applications(profile["username"])}


@app.delete("/api/applications/{application_id}")
async def remove_application(application_id: str, username: str):
    profile = db.get_user_profile(username)
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    db.delete_application(profile["username"], application_id)
    return {"status": "success"}


# ---------------------------------------------------------------------------
# Resume Upload, Parsing & Analysis Persistence
# ---------------------------------------------------------------------------

@app.post("/api/analyze")
@app.post("/analyze")
async def analyze_resume(
    file: UploadFile = File(...),
    job_description: str = Form(...),
    username: str = Form(default=""),
):
    try:
        contents = await file.read()
        resume_data = parser.parse_file(contents, file.filename or "resume.pdf")

        if not resume_data["text"].strip():
            raise HTTPException(status_code=400, detail="Could not extract text from resume file (supports PDF, DOCX, TXT).")

        analysis = nlp.analyze(resume_data["text"], resume_data["sections"])
        match_results = matcher.match(resume_data["text"], job_description, analysis["skills"])
        scores = scorer.score(resume_data, analysis, match_results)
        suggestions = suggester.generate(resume_data, analysis, match_results, scores, job_description)

        payload = {
            "resume_meta": {
                "filename": file.filename,
                "page_count": resume_data.get("page_count", 1),
                "has_tables": resume_data.get("has_tables", False),
                "has_images": resume_data.get("has_images", False),
                "word_count": resume_data.get("word_count", 0),
            },
            "ats": {
                "overall_score": scores["overall_score"],
                "grade": scores["grade"],
                "dimensions": scores["dimensions"],
                "formatting_issues": scores["formatting_issues"],
                "section_feedback": scores["section_feedback"],
            },
            "matching": {
                "match_score": match_results["match_score"],
                "matching_keywords": match_results["matching_keywords"],
                "missing_keywords": match_results["missing_keywords"],
                "job_skills": match_results["job_skills"],
                "resume_skills": match_results["resume_skills"],
            },
            "profile": {
                "skills": analysis["skills"],
                "experience_years": analysis["experience_years"],
                "bullet_count": len(analysis["bullet_points"]),
                "weak_bullet_count": len(analysis["weak_bullets"]),
                "technical_skills": analysis["technical_skills"],
                "soft_skills": analysis["soft_skills"],
                "action_verb_score": analysis["action_verb_score"],
            },
            "suggestions": suggestions,
        }

        if username.strip():
            profile = db.get_user_profile(username.strip())
            if profile:
                uname = profile["username"]
                db.save_resume(
                    username=uname,
                    filename=file.filename or "resume.pdf",
                    file_type="Analyzed PDF",
                    raw_text=resume_data["text"],
                    parsed={
                        "skills": analysis["skills"],
                        "technical_skills": analysis["technical_skills"],
                        "bullets": analysis["bullet_points"],
                        "sections": resume_data["sections"],
                    },
                    is_primary=True,
                )
                db.save_analysis(uname, file.filename or "resume.pdf", job_description, payload)

        return payload
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        raise HTTPException(status_code=500, detail=f"Analysis Error: {str(e)}")


@app.get("/api/resumes")
async def get_user_resumes(username: str):
    profile = db.get_user_profile(username)
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    return {"status": "success", "resumes": db.list_resumes(profile["username"])}


@app.post("/api/resumes/upload")
async def upload_resume_to_library(
    file: UploadFile = File(...),
    username: str = Form(...),
):
    profile = db.get_user_profile(username)
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    contents = await file.read()
    raw_text = ""
    parsed_meta: dict = {}
    try:
        resume_data = parser.parse_file(contents, file.filename or "resume.pdf")
        raw_text = resume_data.get("text", "")
        if raw_text.strip():
            analysis = nlp.analyze(raw_text, resume_data["sections"])
            parsed_meta = {
                "skills": analysis["skills"],
                "technical_skills": analysis["technical_skills"],
                "bullets": analysis["bullet_points"],
                "sections": resume_data["sections"],
            }
    except Exception:
        pass

    saved = db.save_resume(
        username=profile["username"],
        filename=file.filename or "resume.pdf",
        file_type="Uploaded",
        raw_text=raw_text,
        parsed=parsed_meta,
        is_primary=True,
    )
    return {"status": "success", "resume": saved}


@app.delete("/api/resumes/{resume_id}")
async def delete_user_resume(resume_id: str, username: str):
    profile = db.get_user_profile(username)
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    db.delete_resume(profile["username"], resume_id)
    return {"status": "success"}


# ---------------------------------------------------------------------------
# Alter Resume Endpoints (Intelligent Bullet & JD Tailoring + Saved Drafts)
# ---------------------------------------------------------------------------

@app.post("/api/optimize-bullets")
async def optimize_bullets(request: OptimizeBulletsRequest):
    return await resume_alterer.analyze_and_alter_async(
        bullets=request.bullets,
        job_description=request.job_description,
        full_text=request.full_text,
        use_ai=request.use_ai,
    )


@app.post("/api/alter-resume/export-docx")
async def export_altered_docx(req: ExportDocxRequest):
    docx_bytes = build_docx_bytes(title=req.title, bullets=req.bullets, summary=req.summary)
    safe_name = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in (req.title or "tailored_resume")).strip("_") or "tailored_resume"
    return Response(
        content=docx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}.docx"'},
    )


@app.post("/api/alter-resume/extract")
async def extract_bullets_from_upload(file: UploadFile = File(...)):
    contents = await file.read()
    resume_data = parser.parse_file(contents, file.filename or "resume.pdf")
    text = resume_data.get("text", "")
    if not text.strip():
        raise HTTPException(status_code=400, detail="Could not extract text from uploaded file (PDF/DOCX/TXT).")
    analysis = nlp.analyze(text, resume_data.get("sections", {}))
    bullets = analysis.get("bullet_points", [])
    if not bullets:
        # Fallback to non-empty lines with >= 5 words
        bullets = [ln.strip() for ln in text.splitlines() if len(ln.strip().split()) >= 5][:15]
    return {
        "status": "success",
        "filename": file.filename,
        "bullets": bullets,
        "full_text": text,
        "skills": analysis.get("skills", []),
    }


@app.get("/api/altered-resumes")
async def get_altered_resumes(username: str):
    profile = db.get_user_profile(username)
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    return {"status": "success", "drafts": db.list_altered_resumes(profile["username"])}


@app.post("/api/altered-resumes")
async def save_altered_resume(req: SaveAlteredResumeRequest):
    profile = db.get_user_profile(req.username)
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    draft = db.save_altered_resume(
        username=profile["username"],
        title=req.title.strip() or "Tailored Resume",
        bullets=req.bullets,
        full_text=req.full_text,
        target_jd=req.target_jd,
        draft_id=req.draft_id,
    )
    return {"status": "success", "draft": draft}


@app.delete("/api/altered-resumes/{draft_id}")
async def delete_altered_resume(draft_id: str, username: str):
    profile = db.get_user_profile(username)
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")
    db.delete_altered_resume(profile["username"], draft_id)
    return {"status": "success"}


# ---------------------------------------------------------------------------
# Google OAuth & Real-Time Email Tracking
# ---------------------------------------------------------------------------

@app.post("/api/email/connect")
async def email_connect(req: EmailConnectRequest):
    import imaplib
    try:
        mail = imaplib.IMAP4_SSL(req.imap_server)
        mail.login(req.email_address, req.app_password)
        mail.logout()

        db.execute(
            "INSERT INTO email_credentials (username, email_address, app_password, imap_server) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(username) DO UPDATE SET email_address=excluded.email_address, app_password=excluded.app_password, imap_server=excluded.imap_server",
            (req.username, req.email_address, req.app_password, req.imap_server),
        )
        return {"status": "success", "message": "Email connected successfully for real-time tracking & confirmations."}
    except imaplib.IMAP4.error as e:
        raise HTTPException(status_code=401, detail=f"Authentication failed. Please check your App Password. Error: {str(e)}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"IMAP connection failed. Error: {str(e)}")


@app.get("/api/auth/google/login")
async def google_login(request: Request, next: str = "/dashboard"):
    client_id = os.environ.get("GOOGLE_CLIENT_ID")
    if not client_id:
        raise HTTPException(status_code=500, detail="Google OAuth not configured on server")

    redirect_uri = "http://localhost:8000/api/auth/google/callback"
    if os.environ.get("VERCEL"):
        host = request.headers.get("x-forwarded-host", request.headers.get("host", ""))
        redirect_uri = "https://" + host + "/api/auth/google/callback"

    scope = "openid email profile https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send"
    url = "https://accounts.google.com/o/oauth2/v2/auth"
    params = {
        "client_id": client_id.strip(),
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": scope,
        "access_type": "offline",
        "prompt": "consent",
        "state": next,
    }
    return RedirectResponse(f"{url}?{urllib.parse.urlencode(params)}")


@app.get("/api/auth/google/callback")
async def google_callback(request: Request, code: str = None, error: str = None, state: str = "/dashboard"):
    try:
        if os.environ.get("VERCEL"):
            frontend_host = request.headers.get("x-forwarded-host", request.headers.get("host", ""))
            clean_host = frontend_host[4:] if frontend_host.startswith("api.") else frontend_host
            frontend_url = "https://" + clean_host
        else:
            frontend_url = "http://localhost:3000"

        if error:
            return RedirectResponse(f"{frontend_url}/login?error={urllib.parse.quote(error)}")

        client_id = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
        client_secret = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()

        redirect_uri = "http://localhost:8000/api/auth/google/callback"
        if os.environ.get("VERCEL"):
            host = request.headers.get("x-forwarded-host", request.headers.get("host", ""))
            redirect_uri = "https://" + host + "/api/auth/google/callback"

        async with httpx.AsyncClient() as client:
            token_res = await client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "code": code,
                    "grant_type": "authorization_code",
                    "redirect_uri": redirect_uri,
                },
            )
            if token_res.status_code != 200:
                return RedirectResponse(
                    f"{frontend_url}/login?error={urllib.parse.quote('Failed to obtain token from Google: ' + token_res.text)}"
                )

            token_data = token_res.json()
            access_token = token_data.get("access_token")
            refresh_token = token_data.get("refresh_token")
            expires_in = token_data.get("expires_in", 3600)
            expires_at = int(time.time()) + int(expires_in)

            user_info_res = await client.get(
                "https://www.googleapis.com/oauth2/v2/userinfo",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            if user_info_res.status_code != 200:
                return RedirectResponse(f"{frontend_url}/login?error={urllib.parse.quote('Failed to fetch user info from Google')}")

            user_info = user_info_res.json()
            email = user_info.get("email", "").lower()
            full_name = user_info.get("name", "")
            base_username = email.split("@")[0] if email else "google_user"

            existing_user = db.fetchone("SELECT username FROM users WHERE LOWER(email) = ?", (email,))
            if existing_user:
                username = existing_user[0]
            else:
                test_username = base_username
                counter = 1
                while db.fetchone("SELECT 1 FROM users WHERE LOWER(username) = LOWER(?)", (test_username,)):
                    test_username = f"{base_username}{counter}"
                    counter += 1
                username = test_username
                now = utc_now_iso()
                db.execute(
                    """INSERT INTO users (username, email, password, credits, active_plan, full_name, created_at, updated_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (username, email, "", 400, "free", full_name or username, now, now),
                )

            db.execute(
                "INSERT INTO oauth_tokens (username, access_token, refresh_token, expires_at) VALUES (?, ?, ?, ?) "
                "ON CONFLICT(username) DO UPDATE SET access_token=excluded.access_token, "
                "refresh_token=COALESCE(excluded.refresh_token, oauth_tokens.refresh_token), expires_at=excluded.expires_at",
                (username, access_token, refresh_token, expires_at),
            )

            session_token = db.create_session(username, email=email, full_name=full_name or username)
            next_path = state if state and state.startswith("/") else "/dashboard"
            return RedirectResponse(
                f"{frontend_url}/login?googleAuth=true&username={urllib.parse.quote(username)}"
                f"&email={urllib.parse.quote(email)}&full_name={urllib.parse.quote(full_name or username)}"
                f"&token={urllib.parse.quote(session_token)}&next={urllib.parse.quote(next_path)}"
            )
    except Exception as e:
        import traceback
        return {"error": "Internal Server Error", "details": str(e), "trace": traceback.format_exc()}


@app.post("/api/email/sync")
async def email_sync(req: EmailSyncRequest):
    profile = db.get_user_profile(req.username)
    if not profile:
        raise HTTPException(status_code=404, detail="User not found.")

    res = await sync_user_applications(db, profile["username"])
    if res["status"] == "not_connected":
        raise HTTPException(status_code=404, detail=res["message"])
    if res["status"] == "auth_expired":
        raise HTTPException(status_code=401, detail=res["message"])
    if res["status"] == "error":
        raise HTTPException(status_code=500, detail=res["message"])
    return res


@app.api_route("/api/cron/sync-applications", methods=["GET", "POST"])
async def cron_sync_applications(authorization: str | None = Header(default=None)):
    """Background webhook / Vercel Cron endpoint to sync applications for all connected users."""
    cron_secret = os.environ.get("CRON_SECRET", "").strip()
    if cron_secret and authorization != f"Bearer {cron_secret}":
        raise HTTPException(status_code=401, detail="Unauthorized cron trigger.")
    summary = await _run_global_background_sync()
    return {"status": "success", **summary}


@app.post("/api/auth/change-password")
async def change_password(req: ChangePasswordRequest):
    if len(req.new_password) < 6:
        raise HTTPException(status_code=400, detail="New password must be at least 6 characters.")
    row = db.fetchone(
        "SELECT username, password FROM users WHERE LOWER(username) = LOWER(?)",
        (req.username.strip(),),
    )
    if not row:
        raise HTTPException(status_code=404, detail="User not found.")
    uname, existing_pw = row
    if existing_pw:
        if not req.current_password:
            raise HTTPException(status_code=400, detail="Current password is required.")
        is_valid, _ = verify_password(req.current_password, existing_pw)
        if not is_valid:
            raise HTTPException(status_code=401, detail="Current password is incorrect.")
    db.execute(
        "UPDATE users SET password = ?, updated_at = ? WHERE username = ?",
        (hash_password(req.new_password), utc_now_iso(), uname),
    )
    return {
        "status": "success",
        "message": "Password updated successfully." if existing_pw else "Local password set! You can now sign in with username/email + password as well.",
    }


@app.post("/api/auth/forgot-password")
async def forgot_password(req: ForgotPasswordRequest):
    identifier = req.username_or_email.strip().lower()
    if not identifier:
        raise HTTPException(status_code=400, detail="Please enter your username or email.")
    row = db.fetchone(
        "SELECT username, email FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?",
        (identifier, identifier),
    )
    if not row:
        raise HTTPException(status_code=404, detail="No account found with that username or email.")
    uname, email = row
    code = db.create_password_reset(uname)
    mail_res = await send_password_reset_email(db, uname, email, code)
    if not mail_res.get("sent"):
        raise HTTPException(
            status_code=400,
            detail=f"Cannot email reset code automatically ({mail_res.get('message')}). Configure SMTP credentials or use Google Sign-In.",
        )
    return {
        "status": "success",
        "message": f"Verification code sent to {email}. Check your inbox (expires in 15 minutes).",
    }


@app.post("/api/auth/reset-password")
async def reset_password(req: ResetPasswordRequest):
    if len(req.new_password) < 6:
        raise HTTPException(status_code=400, detail="New password must be at least 6 characters.")
    identifier = req.username_or_email.strip().lower()
    row = db.fetchone(
        "SELECT username FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?",
        (identifier, identifier),
    )
    if not row:
        raise HTTPException(status_code=404, detail="Account not found.")
    uname = row[0]
    ok = db.verify_password_reset(uname, req.code, req.new_password)
    if not ok:
        raise HTTPException(status_code=400, detail="Invalid or expired verification code.")
    return {"status": "success", "message": "Password reset successful. You can now sign in."}


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))
    uvicorn.run(app, host="0.0.0.0", port=port)
