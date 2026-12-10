"""
Real-Time Application Email Tracker.
Automatically scans the user's inbox (via Gmail API OAuth or IMAP App Password),
matches emails against tracked companies & roles (including ATS platforms like
Greenhouse, Lever, Workday, Ashby), classifies application lifecycle stages
chronologically, and persists updates & audit events directly in the database.
"""
import os
import re
import time
import base64
import email as email_lib
import imaplib
import asyncio
import datetime
from email.header import decode_header
from email.utils import parsedate_to_datetime
import httpx


COMPANY_SUFFIXES = (
    "inc.", "inc", "llc", "ltd.", "ltd", "corp.", "corp", "corporation",
    "technologies", "technology", "laboratories", "labs", "solutions",
    "systems", "group", "pvt", "private", "limited", "co.", "co",
)

PROMO_NOISE_PATTERNS = (
    "[talentscope] application confirmation:",
    "jobs you might like",
    "recommended jobs for you",
    "new jobs match your alert",
    "job alert",
    "daily job digest",
    "weekly job digest",
)

OFFER_PHRASES = (
    "pleased to offer",
    "offer of employment",
    "formal offer",
    "job offer",
    "offer letter",
    "excited to extend an offer",
    "welcome to the team",
    "welcome aboard",
    "compensation package",
)

REJECTION_PHRASES = (
    "not moving forward",
    "decided not to proceed",
    "not be advancing",
    "not selected",
    "pursue other candidates",
    "other candidates whose",
    "more closely align",
    "position has been filled",
    "regret to inform",
    "unable to offer",
    "unfortunately, we will not",
    "unfortunately we are unable",
    "we won't be moving forward",
)

INTERVIEW_PHRASES = (
    "invitation to interview",
    "invite you to interview",
    "schedule an interview",
    "schedule a call",
    "interview availability",
    "technical screen",
    "phone screen",
    "recruiter screen",
    "coding assessment",
    "online assessment",
    "take-home assignment",
    "hackerrank",
    "codility",
    "karat",
    "hiring manager",
    "next steps in our process",
    "calendly.com",
    "interview process",
)

CONFIRMATION_PHRASES = (
    "thank you for applying",
    "thanks for applying",
    "thank you for your application",
    "thanks for your application",
    "we have received your application",
    "we received your application",
    "application has been received",
    "application received",
    "application submitted",
    "confirming receipt of your application",
    "your application to",
)


def _company_aliases(company: str) -> list[str]:
    clean = re.sub(r"[^\w\s&\.-]", " ", (company or "").lower()).strip()
    aliases = {clean} if clean else set()
    tokens = clean.split()
    stripped = [t for t in tokens if t not in COMPANY_SUFFIXES]
    if stripped:
        joined = " ".join(stripped)
        aliases.add(joined)
        if len(stripped[0]) >= 3:
            aliases.add(stripped[0])
    return [a for a in aliases if len(a) >= 3]


def _classify_email(subject: str, sender: str, body: str, timestamp_num: float) -> tuple[str | None, bool, str]:
    """
    Classify an email into (status, company_confirmed, reason).
    Returns (None, False, "") if unrelated noise or non-status email.
    """
    subj_low = (subject or "").lower()
    body_low = (body or "").lower()
    full_text = f"{subj_low}\n{body_low}"

    if any(noise in subj_low or noise in body_low[:400] for noise in PROMO_NOISE_PATTERNS):
        return None, False, ""

    for p in OFFER_PHRASES:
        if p in full_text:
            return "Offered", True, f"Detected offer signal ('{p}') in email from {sender}."

    for p in REJECTION_PHRASES:
        if p in full_text:
            return "Rejected", True, f"Detected rejection notice ('{p}') in email from {sender}."

    if "unfortunately" in full_text and any(k in full_text for k in ("application", "candidacy", "role", "position")):
        return "Rejected", True, f"Detected application rejection ('unfortunately') in email from {sender}."

    for p in INTERVIEW_PHRASES:
        if p in full_text:
            return "Interviewing", True, f"Detected interview/assessment invite ('{p}') in email from {sender}."

    for p in CONFIRMATION_PHRASES:
        if p in full_text:
            return "Applied", True, f"Company confirmed application receipt ('{p}') via email from {sender}."

    return None, False, ""


def _decode_gmail_payload(payload: dict) -> str:
    if not payload:
        return ""
    mime_type = payload.get("mimeType", "")
    body_data = (payload.get("body") or {}).get("data")
    if body_data and mime_type in ("text/plain", "text/html", ""):
        try:
            decoded = base64.urlsafe_b64decode(body_data + "==").decode("utf-8", errors="ignore")
            if mime_type == "text/html":
                decoded = re.sub(r"<[^>]+>", " ", decoded)
            return decoded
        except Exception:
            pass
    for part in payload.get("parts") or []:
        txt = _decode_gmail_payload(part)
        if txt:
            return txt
    return ""


def _parse_date_ts(date_str: str) -> float:
    if not date_str:
        return 0.0
    try:
        return parsedate_to_datetime(date_str).timestamp()
    except Exception:
        return 0.0


async def _fetch_gmail_messages(db, username: str, applications: list[dict]) -> tuple[list[dict], str | None]:
    oauth = db.fetchone(
        "SELECT access_token, refresh_token, expires_at FROM oauth_tokens WHERE username = ?",
        (username,),
    )
    if not oauth:
        return [], "no_oauth"

    access_token, refresh_token, expires_at = oauth
    if int(time.time()) > int(expires_at or 0) - 300 and refresh_token:
        client_id = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
        client_secret = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
        async with httpx.AsyncClient(timeout=10.0) as client:
            r = await client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "refresh_token": refresh_token,
                    "grant_type": "refresh_token",
                },
            )
            if r.status_code == 200:
                rj = r.json()
                access_token = rj.get("access_token", access_token)
                expires_at = int(time.time()) + int(rj.get("expires_in", 3600))
                db.execute(
                    "UPDATE oauth_tokens SET access_token = ?, expires_at = ? WHERE username = ?",
                    (access_token, expires_at, username),
                )

    headers = {"Authorization": f"Bearer {access_token}"}
    date_limit = (datetime.date.today() - datetime.timedelta(days=120)).strftime("%Y/%m/%d")
    company_terms = []
    for app in applications[:12]:
        aliases = _company_aliases(app.get("company", ""))
        if aliases:
            company_terms.append(f'"{aliases[0]}"')
    ats_terms = ["application", "interview", "offer", "greenhouse", "lever", "workday", "ashby", "smartrecruiters"]
    or_clause = " OR ".join(company_terms + ats_terms)
    query = f"after:{date_limit} ({or_clause})"

    async with httpx.AsyncClient(timeout=12.0) as client:
        list_res = await client.get(
            "https://gmail.googleapis.com/gmail/v1/users/me/messages",
            params={"q": query, "maxResults": 40},
            headers=headers,
        )
        if list_res.status_code == 401:
            return [], "oauth_expired"
        if list_res.status_code != 200:
            return [], f"gmail_error_{list_res.status_code}"

        msg_refs = list_res.json().get("messages") or []
        if not msg_refs:
            return [], None

        async def fetch_detail(mid: str) -> dict | None:
            r = await client.get(
                f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{mid}",
                params={"format": "full"},
                headers=headers,
            )
            if r.status_code != 200:
                return None
            m = r.json()
            hdrs = (m.get("payload") or {}).get("headers") or []
            subject = next((h["value"] for h in hdrs if h["name"].lower() == "subject"), "")
            sender = next((h["value"] for h in hdrs if h["name"].lower() == "from"), "")
            date_hdr = next((h["value"] for h in hdrs if h["name"].lower() == "date"), "")
            snippet = m.get("snippet", "")
            body = _decode_gmail_payload(m.get("payload") or {}) or snippet
            internal_ms = int(m.get("internalDate") or 0)
            ts = internal_ms / 1000.0 if internal_ms else _parse_date_ts(date_hdr)
            return {
                "subject": subject,
                "sender": sender,
                "date": date_hdr,
                "timestamp": ts,
                "body": f"{snippet}\n{body[:3000]}",
            }

        fetched = await asyncio.gather(*(fetch_detail(ref["id"]) for ref in msg_refs[:35]), return_exceptions=True)
        emails = [e for e in fetched if isinstance(e, dict)]
        emails.sort(key=lambda e: e["timestamp"])  # Oldest -> newest so latest decision wins
        return emails, None


def _fetch_imap_messages_sync(db, username: str) -> tuple[list[dict], str | None]:
    creds = db.fetchone(
        "SELECT email_address, app_password, imap_server FROM email_credentials WHERE username = ?",
        (username,),
    )
    if not creds:
        return [], "no_imap"

    email_address, app_password, imap_server = creds
    emails = []
    mail = imaplib.IMAP4_SSL(imap_server or "imap.gmail.com")
    try:
        mail.login(email_address, app_password)
        mail.select("inbox")
        date_limit = (datetime.date.today() - datetime.timedelta(days=120)).strftime("%d-%b-%Y")
        status, messages = mail.search(None, f'(SINCE "{date_limit}")')
        if status == "OK" and messages and messages[0]:
            eids = messages[0].split()[-35:]
            for eid in eids:
                res, msg_data = mail.fetch(eid, "(RFC822)")
                if res != "OK":
                    continue
                for part in msg_data:
                    if not isinstance(part, tuple):
                        continue
                    msg = email_lib.message_from_bytes(part[1])
                    raw_subj = msg.get("Subject") or ""
                    decoded_parts = decode_header(raw_subj)
                    subj = ""
                    for chunk, enc in decoded_parts:
                        if isinstance(chunk, bytes):
                            subj += chunk.decode(enc or "utf-8", errors="ignore")
                        else:
                            subj += str(chunk)
                    sender = msg.get("From") or ""
                    date_hdr = msg.get("Date") or ""
                    body = ""
                    if msg.is_multipart():
                        for sub in msg.walk():
                            if sub.get_content_type() == "text/plain":
                                payload = sub.get_payload(decode=True)
                                if payload:
                                    body = payload.decode(errors="ignore")
                                    break
                    else:
                        payload = msg.get_payload(decode=True)
                        if payload:
                            body = payload.decode(errors="ignore")
                    emails.append({
                        "subject": subj,
                        "sender": sender,
                        "date": date_hdr,
                        "timestamp": _parse_date_ts(date_hdr),
                        "body": body[:3000],
                    })
    finally:
        try:
            mail.close()
        except Exception:
            pass
        try:
            mail.logout()
        except Exception:
            pass

    emails.sort(key=lambda e: e["timestamp"])
    return emails, None


async def sync_user_applications(db, username: str) -> dict:
    applications = db.list_applications(username)
    if not applications:
        return {
            "status": "success",
            "method": "none",
            "updates": [],
            "applications": [],
            "message": "No tracked applications yet.",
        }

    method = "gmail_api"
    emails, err = await _fetch_gmail_messages(db, username, applications)
    if err == "no_oauth":
        method = "imap"
        emails, err = await asyncio.to_thread(_fetch_imap_messages_sync, db, username)
        if err == "no_imap":
            return {
                "status": "not_connected",
                "method": "none",
                "updates": [],
                "applications": applications,
                "message": "Connect Google Account or IMAP App Password to enable real-time application tracking.",
            }
    elif err == "oauth_expired":
        # Check if IMAP is available before failing
        imap_emails, imap_err = await asyncio.to_thread(_fetch_imap_messages_sync, db, username)
        if not imap_err:
            method = "imap"
            emails = imap_emails
            err = None
        else:
            return {
                "status": "auth_expired",
                "method": "gmail_api",
                "updates": [],
                "applications": applications,
                "message": "Google authentication expired. Please reconnect your Google Account.",
            }

    if err:
        return {
            "status": "error",
            "method": method,
            "updates": [],
            "applications": applications,
            "message": f"Sync error: {err}",
        }

    updates = []
    for app in applications:
        aliases = _company_aliases(app.get("company", ""))
        title_tokens = [t for t in re.findall(r"[a-z0-9]+", (app.get("title") or "").lower()) if len(t) >= 4]
        best_match = None

        for em in emails:
            haystack = f"{em['subject']} {em['sender']} {em['body']}".lower()
            company_hit = any(re.search(r"\b" + re.escape(alias) + r"\b", haystack) for alias in aliases)
            if not company_hit:
                # Also match ATS sender if role title strongly matches
                is_ats = any(ats in em["sender"].lower() for ats in ("greenhouse", "lever", "workday", "ashby", "smartrecruiters", "icims"))
                role_hits = sum(1 for t in title_tokens[:4] if t in haystack)
                if not (is_ats and role_hits >= 2):
                    continue

            new_status, confirmed, reason = _classify_email(em["subject"], em["sender"], em["body"], em["timestamp"])
            if new_status:
                best_match = (new_status, confirmed, reason, em)

        if best_match:
            new_status, confirmed, reason, em = best_match
            # Don't downgrade an advanced stage (Interviewing/Offered/Rejected) back to Applied on an older confirmation email
            stage_rank = {"Applied": 1, "Interviewing": 2, "Offered": 3, "Rejected": 3}
            current_rank = stage_rank.get(app["status"], 1)
            new_rank = stage_rank.get(new_status, 1)
            final_status = new_status if new_rank >= current_rank else app["status"]
            final_confirmed = bool(app.get("company_confirmed")) or confirmed

            changed = (
                final_status != app["status"]
                or final_confirmed != bool(app.get("company_confirmed"))
                or (em["subject"] and em["subject"] != app.get("last_email_subject"))
            )
            db.update_application_tracking(
                username=username,
                application_id=app["id"],
                status=final_status,
                company_confirmed=final_confirmed,
                reason=reason,
                email_subject=em["subject"],
                email_from=em["sender"],
                email_date=em["date"],
            )
            if changed:
                updates.append({
                    "application_id": app["id"],
                    "company": app["company"],
                    "title": app["title"],
                    "new_status": final_status,
                    "company_confirmed": final_confirmed,
                    "reason": reason,
                    "email_subject": em["subject"],
                })
        else:
            db.mark_application_synced(username, app["id"])

    refreshed = db.list_applications(username)
    return {
        "status": "success",
        "method": method,
        "scanned_emails": len(emails),
        "updates": updates,
        "applications": refreshed,
        "message": (
            f"Real-time sync complete ({len(emails)} emails checked, {len(updates)} application updates found)."
            if updates
            else f"Real-time sync complete ({len(emails)} recent emails checked). All statuses are up to date."
        ),
    }
