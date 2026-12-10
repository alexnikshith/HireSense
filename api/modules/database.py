"""
Database Abstraction & User Persistence Layer.
Supports SQLite (local/Vercel tmp) and PostgreSQL (DATABASE_URL).
Handles password hashing, session tokens, and full user data storage
(profiles, resumes, analyses, applications, application events, altered drafts).
"""
import os
import json
import time
import uuid
import hmac
import base64
import hashlib
import secrets
import sqlite3
import threading
from datetime import datetime, timezone


def _session_secret() -> bytes:
    secret = (
        os.environ.get("SESSION_SECRET")
        or os.environ.get("GOOGLE_CLIENT_SECRET")
        or os.environ.get("DATABASE_URL")
        or "talentscope-default-signing-key-2026"
    )
    return secret.encode("utf-8")


def _sign_token_payload(payload: dict) -> str:
    raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8")).decode("utf-8").rstrip("=")
    sig = hmac.new(_session_secret(), raw.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"ts1.{raw}.{sig}"


def _verify_signed_token(token: str) -> dict | None:
    if not token or not token.startswith("ts1."):
        return None
    try:
        _, raw, sig = token.split(".", 2)
        expected = hmac.new(_session_secret(), raw.encode("utf-8"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        padded = raw + "=" * (-len(raw) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
        if int(time.time()) > int(payload.get("exp", 0)):
            return None
        return payload
    except Exception:
        return None


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def hash_password(password: str) -> str:
    """Hash a password with PBKDF2-HMAC-SHA256 and a random 16-byte salt."""
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"pbkdf2_sha256${salt}${dk.hex()}"


def verify_password(password: str, stored_value: str) -> tuple[bool, bool]:
    """
    Verify a password against a stored PBKDF2 hash or legacy plaintext password.
    Returns (is_valid, needs_rehash).
    """
    if not stored_value:
        return False, False
    if stored_value.startswith("pbkdf2_sha256$"):
        try:
            _, salt, expected_hex = stored_value.split("$", 2)
            dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
            return hmac.compare_digest(dk.hex(), expected_hex), False
        except Exception:
            return False, False
    # Legacy plaintext migration support
    is_match = hmac.compare_digest(password, stored_value)
    return is_match, is_match


class Database:
    def __init__(self):
        database_url = os.environ.get("DATABASE_URL")
        self.is_postgres = bool(database_url and database_url.startswith("postgres"))
        self._lock = threading.RLock()
        self._pg_conn = None
        if self.is_postgres:
            self.conn_str = database_url
            if "sslmode" not in self.conn_str:
                sep = "&" if "?" in self.conn_str else "?"
                self.conn_str = f"{self.conn_str}{sep}sslmode=require"
        else:
            if os.environ.get("VERCEL"):
                self.db_file = "/tmp/users.db"
            else:
                api_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
                self.db_file = os.path.join(api_dir, "users.db")

    def _get_pg_conn(self):
        import psycopg2
        if self._pg_conn is not None and self._pg_conn.closed == 0:
            return self._pg_conn
        self._pg_conn = psycopg2.connect(self.conn_str, connect_timeout=8)
        return self._pg_conn

    def _reset_pg_conn(self):
        if self._pg_conn is not None:
            try:
                self._pg_conn.close()
            except Exception:
                pass
            self._pg_conn = None

    def get_connection(self):
        if self.is_postgres:
            return self._get_pg_conn()
        conn = sqlite3.connect(self.db_file, timeout=15.0)
        try:
            conn.execute("PRAGMA journal_mode=WAL;")
        except Exception:
            pass
        return conn

    def _prepare_query(self, query: str) -> str:
        return query.replace("?", "%s") if self.is_postgres else query

    def execute(self, query: str, params=()):
        q = self._prepare_query(query)
        with self._lock:
            if self.is_postgres:
                for attempt in range(2):
                    conn = self._get_pg_conn()
                    try:
                        with conn.cursor() as cursor:
                            cursor.execute(q, params)
                        conn.commit()
                        return
                    except Exception:
                        try:
                            conn.rollback()
                        except Exception:
                            pass
                        self._reset_pg_conn()
                        if attempt == 1:
                            raise
            else:
                conn = self.get_connection()
                try:
                    cursor = conn.cursor()
                    cursor.execute(q, params)
                    conn.commit()
                finally:
                    conn.close()

    def fetchone(self, query: str, params=()):
        q = self._prepare_query(query)
        with self._lock:
            if self.is_postgres:
                for attempt in range(2):
                    conn = self._get_pg_conn()
                    try:
                        with conn.cursor() as cursor:
                            cursor.execute(q, params)
                            return cursor.fetchone()
                    except Exception:
                        try:
                            conn.rollback()
                        except Exception:
                            pass
                        self._reset_pg_conn()
                        if attempt == 1:
                            raise
            else:
                conn = self.get_connection()
                try:
                    cursor = conn.cursor()
                    cursor.execute(q, params)
                    return cursor.fetchone()
                finally:
                    conn.close()

    def fetchall(self, query: str, params=()):
        q = self._prepare_query(query)
        with self._lock:
            if self.is_postgres:
                for attempt in range(2):
                    conn = self._get_pg_conn()
                    try:
                        with conn.cursor() as cursor:
                            cursor.execute(q, params)
                            return cursor.fetchall()
                    except Exception:
                        try:
                            conn.rollback()
                        except Exception:
                            pass
                        self._reset_pg_conn()
                        if attempt == 1:
                            raise
            else:
                conn = self.get_connection()
                try:
                    cursor = conn.cursor()
                    cursor.execute(q, params)
                    return cursor.fetchall()
                finally:
                    conn.close()

    def _table_columns(self, table: str) -> set[str]:
        if self.is_postgres:
            rows = self.fetchall(
                "SELECT column_name FROM information_schema.columns WHERE table_name = ?",
                (table,),
            )
            return {r[0] for r in rows}
        rows = self.fetchall(f"PRAGMA table_info({table})")
        return {r[1] for r in rows}

    def _ensure_column(self, table: str, column: str, definition: str):
        cols = self._table_columns(table)
        if column not in cols:
            self.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")

    def init_schema(self):
        # Fast-path: if latest schema already exists on Postgres/SQLite, skip 24 redundant DDL checks
        try:
            if self.is_postgres:
                ready = self.fetchone(
                    "SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'bio'"
                )
                ready2 = self.fetchone(
                    "SELECT 1 FROM information_schema.tables WHERE table_name = 'password_resets'"
                ) if ready else None
                if ready and ready2:
                    return
            else:
                ready = self.fetchone("SELECT 1 FROM sqlite_master WHERE type='table' AND name='password_resets'")
                if ready and "bio" in self._table_columns("users"):
                    return
        except Exception:
            pass

        self.execute("""
            CREATE TABLE IF NOT EXISTS users (
                username TEXT PRIMARY KEY,
                email TEXT UNIQUE,
                password TEXT,
                credits INTEGER DEFAULT 400,
                active_plan TEXT DEFAULT 'free',
                full_name TEXT DEFAULT '',
                phone TEXT DEFAULT '',
                location TEXT DEFAULT '',
                target_role TEXT DEFAULT '',
                bio TEXT DEFAULT '',
                created_at TEXT DEFAULT '',
                updated_at TEXT DEFAULT ''
            )
        """)
        # Safe migrations for pre-existing users table
        self._ensure_column("users", "full_name", "TEXT DEFAULT ''")
        self._ensure_column("users", "phone", "TEXT DEFAULT ''")
        self._ensure_column("users", "location", "TEXT DEFAULT ''")
        self._ensure_column("users", "target_role", "TEXT DEFAULT ''")
        self._ensure_column("users", "bio", "TEXT DEFAULT ''")
        self._ensure_column("users", "created_at", "TEXT DEFAULT ''")
        self._ensure_column("users", "updated_at", "TEXT DEFAULT ''")

        self.execute("""
            CREATE TABLE IF NOT EXISTS email_credentials (
                username TEXT PRIMARY KEY,
                email_address TEXT,
                app_password TEXT,
                imap_server TEXT DEFAULT 'imap.gmail.com'
            )
        """)

        self.execute("""
            CREATE TABLE IF NOT EXISTS oauth_tokens (
                username TEXT PRIMARY KEY,
                access_token TEXT,
                refresh_token TEXT,
                expires_at INTEGER
            )
        """)

        self.execute("""
            CREATE TABLE IF NOT EXISTS user_sessions (
                token TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                expires_at INTEGER NOT NULL,
                created_at TEXT DEFAULT ''
            )
        """)

        self.execute("""
            CREATE TABLE IF NOT EXISTS user_resumes (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                filename TEXT NOT NULL,
                file_type TEXT DEFAULT 'Uploaded',
                raw_text TEXT DEFAULT '',
                parsed_json TEXT DEFAULT '{}',
                is_primary INTEGER DEFAULT 0,
                created_at TEXT DEFAULT ''
            )
        """)

        self.execute("""
            CREATE TABLE IF NOT EXISTS user_analyses (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                resume_filename TEXT DEFAULT '',
                job_description TEXT DEFAULT '',
                ats_score INTEGER DEFAULT 0,
                grade TEXT DEFAULT 'N/A',
                match_score REAL DEFAULT 0,
                result_json TEXT DEFAULT '{}',
                created_at TEXT DEFAULT ''
            )
        """)

        self.execute("""
            CREATE TABLE IF NOT EXISTS user_applications (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                job_id TEXT NOT NULL,
                title TEXT NOT NULL,
                company TEXT NOT NULL,
                location TEXT DEFAULT '',
                salary TEXT DEFAULT 'Not disclosed',
                job_type TEXT DEFAULT 'Full-time',
                apply_link TEXT DEFAULT '',
                source_portal TEXT DEFAULT '',
                logo TEXT DEFAULT '',
                status TEXT DEFAULT 'Applied',
                company_confirmed INTEGER DEFAULT 0,
                applied_at TEXT DEFAULT '',
                last_synced_at TEXT DEFAULT '',
                auto_updated INTEGER DEFAULT 0,
                status_reason TEXT DEFAULT '',
                last_email_subject TEXT DEFAULT '',
                last_email_from TEXT DEFAULT '',
                last_email_date TEXT DEFAULT '',
                email_confirmation_sent INTEGER DEFAULT 0,
                email_confirmation_detail TEXT DEFAULT '',
                notes TEXT DEFAULT '',
                updated_at TEXT DEFAULT ''
            )
        """)

        self.execute("""
            CREATE TABLE IF NOT EXISTS application_events (
                id TEXT PRIMARY KEY,
                application_id TEXT NOT NULL,
                username TEXT NOT NULL,
                stage TEXT NOT NULL,
                title TEXT NOT NULL,
                detail TEXT DEFAULT '',
                source TEXT DEFAULT 'system',
                email_subject TEXT DEFAULT '',
                email_from TEXT DEFAULT '',
                created_at TEXT DEFAULT ''
            )
        """)

        self.execute("""
            CREATE TABLE IF NOT EXISTS user_altered_resumes (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                title TEXT NOT NULL,
                bullets_json TEXT DEFAULT '[]',
                full_text TEXT DEFAULT '',
                target_jd TEXT DEFAULT '',
                created_at TEXT DEFAULT '',
                updated_at TEXT DEFAULT ''
            )
        """)

        self.execute("""
            CREATE TABLE IF NOT EXISTS password_resets (
                token TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                code TEXT NOT NULL,
                expires_at INTEGER NOT NULL,
                used INTEGER DEFAULT 0,
                created_at TEXT DEFAULT ''
            )
        """)

        # Seed default user if missing (hashed password)
        user = self.fetchone("SELECT username, password FROM users WHERE username = ?", ("nikshith",))
        if not user:
            now = utc_now_iso()
            self.execute(
                """INSERT INTO users
                   (username, email, password, credits, active_plan, full_name, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                ("nikshith", "nikshith@example.com", hash_password("1234567890"), 400, "free", "Nikshith", now, now),
            )

    # ------------------------------------------------------------------ #
    #  Session helpers                                                     #
    # ------------------------------------------------------------------ #

    def create_session(self, username: str, ttl_seconds: int = 86400 * 30, email: str = "", full_name: str = "") -> str:
        expires_at = int(time.time()) + ttl_seconds
        token = _sign_token_payload({
            "u": username,
            "e": email,
            "n": full_name or username,
            "exp": expires_at,
            "jti": secrets.token_hex(8),
        })
        try:
            self.execute(
                "INSERT INTO user_sessions (token, username, expires_at, created_at) VALUES (?, ?, ?, ?)",
                (token, username, expires_at, utc_now_iso()),
            )
        except Exception:
            pass
        return token

    def get_session_payload(self, token: str) -> dict | None:
        if not token:
            return None
        signed = _verify_signed_token(token)
        if signed and signed.get("u"):
            return signed
        row = self.fetchone(
            "SELECT username, expires_at FROM user_sessions WHERE token = ?",
            (token,),
        )
        if not row:
            return None
        username, expires_at = row
        if int(time.time()) > int(expires_at):
            self.execute("DELETE FROM user_sessions WHERE token = ?", (token,))
            return None
        return {"u": username, "e": "", "n": username, "exp": int(expires_at)}

    def get_session_username(self, token: str) -> str | None:
        payload = self.get_session_payload(token)
        return payload.get("u") if payload else None

    def delete_session(self, token: str):
        if token:
            self.execute("DELETE FROM user_sessions WHERE token = ?", (token,))

    # ------------------------------------------------------------------ #
    #  User & Profile helpers                                              #
    # ------------------------------------------------------------------ #

    def get_user_profile(self, username: str) -> dict | None:
        row = self.fetchone(
            """SELECT username, email, full_name, phone, location, target_role, bio, active_plan, created_at
               FROM users WHERE LOWER(username) = LOWER(?)""",
            (username,),
        )
        if not row:
            return None
        uname, email, full_name, phone, location, target_role, bio, active_plan, created_at = row
        has_oauth = bool(self.fetchone("SELECT 1 FROM oauth_tokens WHERE username = ?", (uname,)))
        imap_row = self.fetchone("SELECT email_address FROM email_credentials WHERE username = ?", (uname,))
        pw_row = self.fetchone("SELECT password FROM users WHERE username = ?", (uname,))
        return {
            "username": uname,
            "email": email or "",
            "full_name": full_name or uname,
            "phone": phone or "",
            "location": location or "",
            "target_role": target_role or "",
            "bio": bio or "",
            "active_plan": active_plan or "free",
            "created_at": created_at or "",
            "google_connected": has_oauth,
            "imap_connected": bool(imap_row),
            "imap_email": imap_row[0] if imap_row else "",
            "has_password": bool(pw_row and pw_row[0]),
        }

    def create_password_reset(self, username: str) -> str:
        code = f"{secrets.randbelow(900000) + 100000}"
        token = secrets.token_urlsafe(16)
        expires_at = int(time.time()) + 900  # 15 minutes
        self.execute("UPDATE password_resets SET used = 1 WHERE username = ?", (username,))
        self.execute(
            "INSERT INTO password_resets (token, username, code, expires_at, used, created_at) VALUES (?, ?, ?, ?, 0, ?)",
            (token, username, code, expires_at, utc_now_iso()),
        )
        return code

    def verify_password_reset(self, username: str, code: str, new_password: str) -> bool:
        row = self.fetchone(
            "SELECT token, expires_at FROM password_resets WHERE username = ? AND code = ? AND used = 0 ORDER BY created_at DESC LIMIT 1",
            (username, code.strip()),
        )
        if not row:
            return False
        token, expires_at = row
        if int(time.time()) > int(expires_at):
            self.execute("UPDATE password_resets SET used = 1 WHERE token = ?", (token,))
            return False
        self.execute(
            "UPDATE users SET password = ?, updated_at = ? WHERE username = ?",
            (hash_password(new_password), utc_now_iso(), username),
        )
        self.execute("UPDATE password_resets SET used = 1 WHERE token = ?", (token,))
        return True

    def get_user_bundle(self, username: str) -> dict | None:
        profile = self.get_user_profile(username)
        if not profile:
            return None
        uname = profile["username"]
        return {
            "profile": profile,
            "resumes": self.list_resumes(uname),
            "analyses": self.list_analyses(uname),
            "applications": self.list_applications(uname),
            "altered_resumes": self.list_altered_resumes(uname),
        }

    # ------------------------------------------------------------------ #
    #  Resumes                                                             #
    # ------------------------------------------------------------------ #

    def save_resume(
        self,
        username: str,
        filename: str,
        file_type: str = "Uploaded",
        raw_text: str = "",
        parsed: dict | None = None,
        is_primary: bool = True,
    ) -> dict:
        existing = self.fetchone(
            "SELECT id FROM user_resumes WHERE username = ? AND filename = ?",
            (username, filename),
        )
        parsed_json = json.dumps(parsed or {})
        now = utc_now_iso()
        if is_primary:
            self.execute("UPDATE user_resumes SET is_primary = 0 WHERE username = ?", (username,))

        if existing:
            rid = existing[0]
            self.execute(
                """UPDATE user_resumes
                   SET file_type = ?, raw_text = CASE WHEN ? != '' THEN ? ELSE raw_text END,
                       parsed_json = CASE WHEN ? != '{}' THEN ? ELSE parsed_json END,
                       is_primary = ?
                   WHERE id = ?""",
                (file_type, raw_text, raw_text, parsed_json, parsed_json, 1 if is_primary else 0, rid),
            )
        else:
            rid = f"res_{uuid.uuid4().hex[:12]}"
            self.execute(
                """INSERT INTO user_resumes (id, username, filename, file_type, raw_text, parsed_json, is_primary, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (rid, username, filename, file_type, raw_text, parsed_json, 1 if is_primary else 0, now),
            )
        return self.get_resume(rid)

    def get_resume(self, resume_id: str) -> dict | None:
        r = self.fetchone(
            "SELECT id, username, filename, file_type, raw_text, parsed_json, is_primary, created_at FROM user_resumes WHERE id = ?",
            (resume_id,),
        )
        if not r:
            return None
        return self._row_to_resume(r)

    def list_resumes(self, username: str) -> list[dict]:
        rows = self.fetchall(
            """SELECT id, username, filename, file_type, raw_text, parsed_json, is_primary, created_at
               FROM user_resumes WHERE username = ? ORDER BY is_primary DESC, created_at DESC""",
            (username,),
        )
        return [self._row_to_resume(r) for r in rows]

    def delete_resume(self, username: str, resume_id: str):
        self.execute("DELETE FROM user_resumes WHERE id = ? AND username = ?", (resume_id, username))

    def _row_to_resume(self, r) -> dict:
        try:
            parsed = json.loads(r[5]) if r[5] else {}
        except Exception:
            parsed = {}
        return {
            "id": r[0],
            "username": r[1],
            "filename": r[2],
            "name": r[2],
            "type": r[3],
            "raw_text": r[4] or "",
            "parsed": parsed,
            "is_primary": bool(r[6]),
            "created_at": r[7] or "",
        }

    # ------------------------------------------------------------------ #
    #  Analyses                                                            #
    # ------------------------------------------------------------------ #

    def save_analysis(
        self,
        username: str,
        resume_filename: str,
        job_description: str,
        result: dict,
    ) -> dict:
        aid = f"ana_{uuid.uuid4().hex[:12]}"
        ats_score = int(result.get("ats", {}).get("overall_score", 0))
        grade = str(result.get("ats", {}).get("grade", "N/A"))
        match_score = float(result.get("matching", {}).get("match_score", 0))
        now = utc_now_iso()
        self.execute(
            """INSERT INTO user_analyses
               (id, username, resume_filename, job_description, ats_score, grade, match_score, result_json, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (aid, username, resume_filename, job_description, ats_score, grade, match_score, json.dumps(result), now),
        )
        return {
            "id": aid,
            "username": username,
            "resume_filename": resume_filename,
            "job_description": job_description,
            "ats_score": ats_score,
            "grade": grade,
            "match_score": match_score,
            "result": result,
            "created_at": now,
        }

    def list_analyses(self, username: str, limit: int = 20) -> list[dict]:
        rows = self.fetchall(
            """SELECT id, username, resume_filename, job_description, ats_score, grade, match_score, result_json, created_at
               FROM user_analyses WHERE username = ? ORDER BY created_at DESC LIMIT ?""",
            (username, limit),
        )
        out = []
        for r in rows:
            try:
                res_obj = json.loads(r[7]) if r[7] else {}
            except Exception:
                res_obj = {}
            out.append({
                "id": r[0],
                "username": r[1],
                "resume_filename": r[2],
                "job_description": r[3],
                "ats_score": r[4],
                "grade": r[5],
                "match_score": r[6],
                "result": res_obj,
                "created_at": r[8],
            })
        return out

    # ------------------------------------------------------------------ #
    #  Applications & Events                                               #
    # ------------------------------------------------------------------ #

    def upsert_application(self, username: str, app_data: dict) -> dict:
        job_id = str(app_data.get("job_id") or app_data.get("id") or f"job_{uuid.uuid4().hex[:10]}")
        existing = self.fetchone(
            "SELECT id FROM user_applications WHERE username = ? AND (job_id = ? OR id = ?)",
            (username, job_id, job_id),
        )
        now = utc_now_iso()
        if existing:
            app_id = existing[0]
            self.execute(
                """UPDATE user_applications
                   SET title = ?, company = ?, location = ?, salary = ?, job_type = ?,
                       apply_link = ?, source_portal = ?, logo = ?,
                       email_confirmation_sent = COALESCE(?, email_confirmation_sent),
                       email_confirmation_detail = COALESCE(?, email_confirmation_detail),
                       notes = COALESCE(?, notes),
                       updated_at = ?
                   WHERE id = ?""",
                (
                    app_data.get("title", ""),
                    app_data.get("company", ""),
                    app_data.get("location", ""),
                    app_data.get("salary", "Not disclosed"),
                    app_data.get("job_type", app_data.get("type", "Full-time")),
                    app_data.get("apply_link", ""),
                    app_data.get("source_portal", ""),
                    app_data.get("logo", ""),
                    app_data.get("email_confirmation_sent"),
                    app_data.get("email_confirmation_detail"),
                    app_data.get("notes"),
                    now,
                    app_id,
                ),
            )
            return self.get_application(username, app_id)

        app_id = f"APP-{uuid.uuid4().hex[:8].upper()}"
        applied_at = app_data.get("applied_at") or app_data.get("appliedAt") or now
        status = app_data.get("status", "Applied")
        company_confirmed = 1 if app_data.get("company_confirmed") else 0
        self.execute(
            """INSERT INTO user_applications
               (id, username, job_id, title, company, location, salary, job_type, apply_link, source_portal,
                logo, status, company_confirmed, applied_at, last_synced_at, auto_updated, status_reason,
                email_confirmation_sent, email_confirmation_detail, notes, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                app_id,
                username,
                job_id,
                app_data.get("title", "Role"),
                app_data.get("company", "Company"),
                app_data.get("location", ""),
                app_data.get("salary", "Not disclosed"),
                app_data.get("job_type", app_data.get("type", "Full-time")),
                app_data.get("apply_link", ""),
                app_data.get("source_portal", "Verified Portal"),
                app_data.get("logo", ""),
                status,
                company_confirmed,
                applied_at,
                app_data.get("last_synced_at", ""),
                1 if app_data.get("auto_updated") else 0,
                app_data.get("status_reason", "Application submitted and logged in TalentScope."),
                1 if app_data.get("email_confirmation_sent") else 0,
                app_data.get("email_confirmation_detail", ""),
                app_data.get("notes", ""),
                now,
            ),
        )
        self.add_application_event(
            application_id=app_id,
            username=username,
            stage=status,
            title="Application Logged in TalentScope",
            detail=f"Applied to {app_data.get('title', 'Role')} at {app_data.get('company', 'Company')} via {app_data.get('source_portal', 'Company Portal')}.",
            source="talentscope",
        )
        return self.get_application(username, app_id)

    def add_application_event(
        self,
        application_id: str,
        username: str,
        stage: str,
        title: str,
        detail: str = "",
        source: str = "system",
        email_subject: str = "",
        email_from: str = "",
    ):
        eid = f"evt_{uuid.uuid4().hex[:12]}"
        self.execute(
            """INSERT INTO application_events
               (id, application_id, username, stage, title, detail, source, email_subject, email_from, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (eid, application_id, username, stage, title, detail, source, email_subject, email_from, utc_now_iso()),
        )

    def update_application_tracking(
        self,
        username: str,
        application_id: str,
        status: str,
        company_confirmed: bool,
        reason: str,
        email_subject: str = "",
        email_from: str = "",
        email_date: str = "",
    ):
        now = utc_now_iso()
        current = self.get_application(username, application_id)
        if not current:
            return None

        changed = (
            current["status"] != status
            or bool(current["company_confirmed"]) != bool(company_confirmed)
            or (email_subject and current["last_email_subject"] != email_subject)
        )
        self.execute(
            """UPDATE user_applications
               SET status = ?, company_confirmed = ?, last_synced_at = ?, auto_updated = 1,
                   status_reason = ?, last_email_subject = ?, last_email_from = ?, last_email_date = ?,
                   updated_at = ?
               WHERE id = ? AND username = ?""",
            (
                status,
                1 if company_confirmed else 0,
                now,
                reason,
                email_subject or current["last_email_subject"],
                email_from or current["last_email_from"],
                email_date or current["last_email_date"],
                now,
                application_id,
                username,
            ),
        )
        if changed:
            stage_label = f"{status} (Company Confirmed)" if (status == "Applied" and company_confirmed) else status
            self.add_application_event(
                application_id=application_id,
                username=username,
                stage=stage_label,
                title=f"Real-Time Email Update: {stage_label}",
                detail=reason,
                source="email_tracker",
                email_subject=email_subject,
                email_from=email_from,
            )
        return self.get_application(username, application_id)

    def mark_application_synced(self, username: str, application_id: str):
        self.execute(
            "UPDATE user_applications SET last_synced_at = ? WHERE id = ? AND username = ?",
            (utc_now_iso(), application_id, username),
        )

    def get_application(self, username: str, application_id: str) -> dict | None:
        r = self.fetchone(
            """SELECT id, username, job_id, title, company, location, salary, job_type, apply_link,
                      source_portal, logo, status, company_confirmed, applied_at, last_synced_at,
                      auto_updated, status_reason, last_email_subject, last_email_from, last_email_date,
                      email_confirmation_sent, email_confirmation_detail, notes, updated_at
               FROM user_applications WHERE id = ? AND username = ?""",
            (application_id, username),
        )
        if not r:
            return None
        return self._row_to_application(r, include_events=True)

    def list_applications(self, username: str) -> list[dict]:
        rows = self.fetchall(
            """SELECT id, username, job_id, title, company, location, salary, job_type, apply_link,
                      source_portal, logo, status, company_confirmed, applied_at, last_synced_at,
                      auto_updated, status_reason, last_email_subject, last_email_from, last_email_date,
                      email_confirmation_sent, email_confirmation_detail, notes, updated_at
               FROM user_applications WHERE username = ? ORDER BY updated_at DESC, applied_at DESC""",
            (username,),
        )
        if not rows:
            return []
        ev_rows = self.fetchall(
            """SELECT application_id, id, stage, title, detail, source, email_subject, email_from, created_at
               FROM application_events WHERE username = ? ORDER BY created_at DESC""",
            (username,),
        )
        events_by_app: dict[str, list[dict]] = {}
        for e in ev_rows:
            events_by_app.setdefault(e[0], []).append({
                "id": e[1],
                "stage": e[2],
                "title": e[3],
                "detail": e[4],
                "source": e[5],
                "email_subject": e[6],
                "email_from": e[7],
                "created_at": e[8],
            })
        return [
            self._row_to_application(r, include_events=False, preloaded_events=events_by_app.get(r[0], []))
            for r in rows
        ]

    def delete_application(self, username: str, application_id: str):
        self.execute("DELETE FROM application_events WHERE application_id = ? AND username = ?", (application_id, username))
        self.execute("DELETE FROM user_applications WHERE id = ? AND username = ?", (application_id, username))

    def _row_to_application(self, r, include_events: bool = False, preloaded_events: list[dict] | None = None) -> dict:
        events = preloaded_events if preloaded_events is not None else []
        if include_events and preloaded_events is None:
            ev_rows = self.fetchall(
                """SELECT id, stage, title, detail, source, email_subject, email_from, created_at
                   FROM application_events WHERE application_id = ? ORDER BY created_at DESC""",
                (r[0],),
            )
            events = [
                {
                    "id": e[0],
                    "stage": e[1],
                    "title": e[2],
                    "detail": e[3],
                    "source": e[4],
                    "email_subject": e[5],
                    "email_from": e[6],
                    "created_at": e[7],
                }
                for e in ev_rows
            ]
        return {
            "id": r[0],
            "username": r[1],
            "job_id": r[2],
            "title": r[3],
            "company": r[4],
            "location": r[5],
            "salary": r[6],
            "type": r[7],
            "job_type": r[7],
            "apply_link": r[8],
            "source_portal": r[9] or "Verified Portal",
            "logo": r[10],
            "status": r[11],
            "company_confirmed": bool(r[12]),
            "appliedAt": r[13],
            "applied_at": r[13],
            "last_synced_at": r[14] or "",
            "autoUpdated": bool(r[15]),
            "auto_updated": bool(r[15]),
            "status_reason": r[16] or "",
            "last_email_subject": r[17] or "",
            "last_email_from": r[18] or "",
            "last_email_date": r[19] or "",
            "email_confirmation_sent": bool(r[20]),
            "email_confirmation_detail": r[21] or "",
            "notes": r[22] or "",
            "updated_at": r[23] or "",
            "events": events,
        }

    # ------------------------------------------------------------------ #
    #  Altered Resume Drafts                                               #
    # ------------------------------------------------------------------ #

    def save_altered_resume(
        self,
        username: str,
        title: str,
        bullets: list[str],
        full_text: str,
        target_jd: str = "",
        draft_id: str | None = None,
    ) -> dict:
        now = utc_now_iso()
        if draft_id:
            existing = self.fetchone(
                "SELECT id FROM user_altered_resumes WHERE id = ? AND username = ?",
                (draft_id, username),
            )
            if existing:
                self.execute(
                    """UPDATE user_altered_resumes
                       SET title = ?, bullets_json = ?, full_text = ?, target_jd = ?, updated_at = ?
                       WHERE id = ? AND username = ?""",
                    (title, json.dumps(bullets), full_text, target_jd, now, draft_id, username),
                )
                return self.get_altered_resume(username, draft_id)

        did = f"alt_{uuid.uuid4().hex[:12]}"
        self.execute(
            """INSERT INTO user_altered_resumes
               (id, username, title, bullets_json, full_text, target_jd, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (did, username, title, json.dumps(bullets), full_text, target_jd, now, now),
        )
        return self.get_altered_resume(username, did)

    def get_altered_resume(self, username: str, draft_id: str) -> dict | None:
        r = self.fetchone(
            """SELECT id, username, title, bullets_json, full_text, target_jd, created_at, updated_at
               FROM user_altered_resumes WHERE id = ? AND username = ?""",
            (draft_id, username),
        )
        if not r:
            return None
        try:
            bullets = json.loads(r[3]) if r[3] else []
        except Exception:
            bullets = []
        return {
            "id": r[0],
            "username": r[1],
            "title": r[2],
            "bullets": bullets,
            "full_text": r[4],
            "target_jd": r[5],
            "created_at": r[6],
            "updated_at": r[7],
        }

    def list_altered_resumes(self, username: str) -> list[dict]:
        rows = self.fetchall(
            """SELECT id, username, title, bullets_json, full_text, target_jd, created_at, updated_at
               FROM user_altered_resumes WHERE username = ? ORDER BY updated_at DESC""",
            (username,),
        )
        out = []
        for r in rows:
            try:
                bullets = json.loads(r[3]) if r[3] else []
            except Exception:
                bullets = []
            out.append({
                "id": r[0],
                "username": r[1],
                "title": r[2],
                "bullets": bullets,
                "full_text": r[4],
                "target_jd": r[5],
                "created_at": r[6],
                "updated_at": r[7],
            })
        return out

    def delete_altered_resume(self, username: str, draft_id: str):
        self.execute("DELETE FROM user_altered_resumes WHERE id = ? AND username = ?", (draft_id, username))
