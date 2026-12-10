"""
Application Confirmation Mailer.
Sends complete, structured HTML + plain-text job application confirmation emails
using Gmail API (when Google OAuth with gmail.send is connected) or SMTP
(user's connected App Password or platform SMTP env credentials).
"""
import os
import time
import base64
import smtplib
import html
import httpx
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText


def _build_confirmation_email(
    to_email: str,
    candidate_name: str,
    app_record: dict,
    resume_filename: str = "",
    cover_note: str = "",
) -> tuple[str, str, str]:
    company = html.escape(app_record.get("company", "Company"))
    title = html.escape(app_record.get("title", "Role"))
    app_id = html.escape(app_record.get("id", ""))
    location = html.escape(app_record.get("location", "Not specified"))
    salary = html.escape(app_record.get("salary", "Not disclosed"))
    job_type = html.escape(app_record.get("type", "Full-time"))
    portal = html.escape(app_record.get("source_portal", "Company Career Portal"))
    apply_link = app_record.get("apply_link", "")
    applied_at = html.escape(app_record.get("applied_at", ""))
    company_confirmed = bool(app_record.get("company_confirmed"))
    company_email_subject = html.escape(app_record.get("last_email_subject", ""))

    company_status_badge = (
        f"<span style='background:#dcfce7;color:#166534;padding:4px 10px;border-radius:999px;font-weight:700;font-size:12px;'>CONFIRMED BY COMPANY</span>"
        if company_confirmed
        else f"<span style='background:#fef3c7;color:#92400e;padding:4px 10px;border-radius:999px;font-weight:700;font-size:12px;'>PENDING COMPANY RECEIPT (AUTO-TRACKING)</span>"
    )
    company_detail_line = (
        f"Company confirmation email detected: <strong>{company_email_subject}</strong>"
        if company_confirmed
        else f"TalentScope's real-time tracker is actively monitoring your inbox for an official confirmation or interview update from <strong>{company}</strong>."
    )

    subject = f"[TalentScope] Application Confirmation: {app_record.get('title', 'Role')} at {app_record.get('company', 'Company')} ({app_id})"

    plain_body = (
        f"Hello {candidate_name},\n\n"
        f"Your job application has been recorded in TalentScope.\n\n"
        f"--- APPLICATION DETAILS ---\n"
        f"Reference ID: {app_id}\n"
        f"Role: {app_record.get('title')}\n"
        f"Company: {app_record.get('company')}\n"
        f"Location: {app_record.get('location')}\n"
        f"Type: {app_record.get('type')} | Salary: {app_record.get('salary')}\n"
        f"Portal: {app_record.get('source_portal')}\n"
        f"Portal URL: {apply_link}\n"
        f"Resume Used: {resume_filename or 'Profile Resume'}\n"
        f"Applied Timestamp: {app_record.get('applied_at')}\n\n"
        f"--- CONFIRMATION STATUS ---\n"
        f"TalentScope Side: CONFIRMED & TRACKED\n"
        f"Company Side: {'CONFIRMED (' + app_record.get('last_email_subject', '') + ')' if company_confirmed else 'PENDING COMPANY EMAIL (Real-time inbox tracking active)'}\n\n"
        f"{'Cover Note: ' + cover_note + chr(10) + chr(10) if cover_note else ''}"
        f"You can view live status updates anytime in TalentScope -> Applications.\n"
    )

    html_body = f"""
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;border:1px solid #e5e7eb;border-radius:16px;overflow:hidden;background:#ffffff;color:#111827;">
      <div style="background:#5b1931;color:#ffffff;padding:24px 28px;">
        <div style="font-size:12px;letter-spacing:1.5px;text-transform:uppercase;opacity:0.85;">TalentScope Application Receipt</div>
        <h1 style="margin:6px 0 0;font-size:22px;">{title}</h1>
        <p style="margin:4px 0 0;font-size:14px;opacity:0.9;">{company} &bull; {location}</p>
      </div>
      <div style="padding:24px 28px;">
        <p style="margin-top:0;font-size:14px;line-height:1.6;">Hi <strong>{html.escape(candidate_name)}</strong>,</p>
        <p style="font-size:14px;line-height:1.6;color:#374151;">Here are the complete details and confirmation status for your application:</p>

        <table style="width:100%;border-collapse:collapse;margin:18px 0;font-size:13px;">
          <tr><td style="padding:8px 0;color:#6b7280;width:160px;">Reference ID</td><td style="padding:8px 0;font-weight:700;">{app_id}</td></tr>
          <tr><td style="padding:8px 0;color:#6b7280;border-top:1px solid #f3f4f6;">Company</td><td style="padding:8px 0;border-top:1px solid #f3f4f6;font-weight:600;">{company}</td></tr>
          <tr><td style="padding:8px 0;color:#6b7280;border-top:1px solid #f3f4f6;">Role</td><td style="padding:8px 0;border-top:1px solid #f3f4f6;font-weight:600;">{title}</td></tr>
          <tr><td style="padding:8px 0;color:#6b7280;border-top:1px solid #f3f4f6;">Location &amp; Type</td><td style="padding:8px 0;border-top:1px solid #f3f4f6;">{location} &bull; {job_type}</td></tr>
          <tr><td style="padding:8px 0;color:#6b7280;border-top:1px solid #f3f4f6;">Compensation</td><td style="padding:8px 0;border-top:1px solid #f3f4f6;">{salary}</td></tr>
          <tr><td style="padding:8px 0;color:#6b7280;border-top:1px solid #f3f4f6;">Verified Portal</td><td style="padding:8px 0;border-top:1px solid #f3f4f6;">{portal}</td></tr>
          <tr><td style="padding:8px 0;color:#6b7280;border-top:1px solid #f3f4f6;">Resume Used</td><td style="padding:8px 0;border-top:1px solid #f3f4f6;">{html.escape(resume_filename or 'Profile Resume')}</td></tr>
          <tr><td style="padding:8px 0;color:#6b7280;border-top:1px solid #f3f4f6;">Applied At</td><td style="padding:8px 0;border-top:1px solid #f3f4f6;">{applied_at}</td></tr>
        </table>

        <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:12px;padding:16px;margin:18px 0;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:#6b7280;margin-bottom:10px;">Dual Confirmation Status</div>
          <div style="margin-bottom:10px;">
            <strong>TalentScope Platform:</strong>
            <span style="background:#dbeafe;color:#1e40af;padding:4px 10px;border-radius:999px;font-weight:700;font-size:12px;">CONFIRMED &amp; LOGGED</span>
          </div>
          <div style="margin-bottom:8px;">
            <strong>Company Portal:</strong> {company_status_badge}
          </div>
          <p style="margin:6px 0 0;font-size:12px;color:#4b5563;line-height:1.5;">{company_detail_line}</p>
        </div>

        {f'<div style="background:#f3f4f6;border-radius:10px;padding:12px;font-size:12px;color:#374151;margin-bottom:16px;"><strong>Your Note:</strong> {html.escape(cover_note)}</div>' if cover_note else ''}

        {f'<a href="{html.escape(apply_link)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:700;font-size:13px;">Open Official Application Portal</a>' if apply_link else ''}
      </div>
    </div>
    """
    return subject, plain_body, html_body


async def _deliver_email(
    db,
    username: str,
    to_email: str,
    subject: str,
    plain_body: str,
    html_body: str,
    fallback_notice: str,
) -> dict:
    if not to_email:
        return {
            "sent": False,
            "method": "none",
            "needs_gmail_reauth": False,
            "message": "No recipient email address on profile.",
        }

    msg = MIMEMultipart("alternative")
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.attach(MIMEText(plain_body, "plain", "utf-8"))
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    # 1. Try Gmail API OAuth
    oauth = db.fetchone(
        "SELECT access_token, refresh_token, expires_at FROM oauth_tokens WHERE username = ?",
        (username,),
    )
    if oauth:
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

        msg["From"] = to_email
        raw_b64 = base64.urlsafe_b64encode(msg.as_bytes()).decode("utf-8")
        try:
            async with httpx.AsyncClient(timeout=12.0) as client:
                send_res = await client.post(
                    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
                    headers={"Authorization": f"Bearer {access_token}", "Content-Type": "application/json"},
                    json={"raw": raw_b64},
                )
                if send_res.status_code in (200, 201):
                    return {
                        "sent": True,
                        "method": "gmail_api",
                        "needs_gmail_reauth": False,
                        "message": f"Email delivered to {to_email} via Gmail.",
                    }
        except Exception:
            pass

    # 2. Try user's IMAP/SMTP credentials or platform SMTP env vars
    smtp_user = ""
    smtp_pass = ""
    smtp_host = os.environ.get("SMTP_HOST", "smtp.gmail.com")
    smtp_port = int(os.environ.get("SMTP_PORT", "465"))

    creds = db.fetchone(
        "SELECT email_address, app_password, imap_server FROM email_credentials WHERE username = ?",
        (username,),
    )
    if creds and creds[0] and creds[1]:
        smtp_user, smtp_pass, imap_srv = creds
        if "outlook" in (imap_srv or "").lower() or "office365" in (imap_srv or "").lower():
            smtp_host = "smtp.office365.com"
            smtp_port = 587
        elif "yahoo" in (imap_srv or "").lower():
            smtp_host = "smtp.mail.yahoo.com"
            smtp_port = 465
        else:
            smtp_host = "smtp.gmail.com"
            smtp_port = 465
    elif os.environ.get("SMTP_USER") and os.environ.get("SMTP_PASS"):
        smtp_user = os.environ["SMTP_USER"]
        smtp_pass = os.environ["SMTP_PASS"]

    if smtp_user and smtp_pass:
        try:
            if "From" in msg:
                del msg["From"]
            msg["From"] = smtp_user
            if smtp_port == 587:
                with smtplib.SMTP(smtp_host, smtp_port, timeout=12) as server:
                    server.starttls()
                    server.login(smtp_user, smtp_pass)
                    server.sendmail(smtp_user, [to_email], msg.as_string())
            else:
                with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=12) as server:
                    server.login(smtp_user, smtp_pass)
                    server.sendmail(smtp_user, [to_email], msg.as_string())
            return {
                "sent": True,
                "method": "smtp",
                "needs_gmail_reauth": False,
                "message": f"Email delivered to {to_email} via SMTP.",
            }
        except Exception as e:
            return {
                "sent": False,
                "method": "smtp_failed",
                "needs_gmail_reauth": bool(oauth),
                "message": f"{fallback_notice} Email delivery failed ({str(e)}).",
            }

    if oauth:
        return {
            "sent": False,
            "method": "gmail_scope_needed",
            "needs_gmail_reauth": True,
            "message": f"{fallback_notice} Reconnect your Google account once to grant Gmail Send permission.",
        }

    return {
        "sent": False,
        "method": "not_connected",
        "needs_gmail_reauth": True,
        "message": f"{fallback_notice} Connect your Google Account or SMTP App Password to send emails.",
    }


async def send_application_confirmation(
    db,
    username: str,
    to_email: str,
    candidate_name: str,
    app_record: dict,
    resume_filename: str = "",
    cover_note: str = "",
) -> dict:
    subject, plain_body, html_body = _build_confirmation_email(
        to_email=to_email,
        candidate_name=candidate_name or username,
        app_record=app_record,
        resume_filename=resume_filename,
        cover_note=cover_note,
    )
    return await _deliver_email(
        db=db,
        username=username,
        to_email=to_email,
        subject=subject,
        plain_body=plain_body,
        html_body=html_body,
        fallback_notice="Application logged!",
    )


async def send_password_reset_email(db, username: str, to_email: str, code: str) -> dict:
    subject = "[TalentScope] Password Reset Verification Code"
    plain_body = (
        f"Hello {username},\n\n"
        f"Your TalentScope password reset verification code is: {code}\n"
        f"This code expires in 15 minutes.\n\n"
        f"If you did not request a password reset, you can safely ignore this email.\n"
    )
    html_body = f"""
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e5e7eb;border-radius:14px;padding:24px;color:#111827;">
      <h2 style="margin-top:0;color:#5b1931;">TalentScope Password Reset</h2>
      <p style="font-size:14px;">Hi <strong>{html.escape(username)}</strong>,</p>
      <p style="font-size:14px;">Use the verification code below to reset your password (expires in 15 minutes):</p>
      <div style="font-size:28px;font-weight:800;letter-spacing:6px;background:#f3f4f6;padding:14px 20px;border-radius:10px;text-align:center;margin:18px 0;">
        {html.escape(code)}
      </div>
      <p style="font-size:12px;color:#6b7280;">If you did not request this, ignore this email.</p>
    </div>
    """
    return await _deliver_email(
        db=db,
        username=username,
        to_email=to_email,
        subject=subject,
        plain_body=plain_body,
        html_body=html_body,
        fallback_notice="Reset code generated.",
    )
