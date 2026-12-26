import base64
import logging
import smtplib
import ssl
import time
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

import requests
from pymongo.database import Database

from backend.config.settings import EVENT_CONSTANTS, get_env
from backend.models.collections import utc_now
from backend.services.pass_service import generate_entry_pass_pdf
from backend.services.qr_service import render_qr_png_bytes
from backend.utils.security import escape_html

logger = logging.getLogger("micstorm.email")
IST = timezone(timedelta(hours=5, minutes=30))


def _active_provider(env: dict) -> str:
    has_smtp = bool(env["smtp_host"] and env["smtp_user"] and env["smtp_pass"])
    has_resend = bool(env["resend_api_key"] and env["smtp_from_email"])
    if env["email_provider"] == "resend" and has_resend:
        return "resend"
    if has_smtp:
        return "smtp"
    if has_resend:
        return "resend"
    return "unconfigured"


def _fmt_ist(dt: datetime | None) -> str:
    if not isinstance(dt, datetime):
        dt = utc_now()
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(IST).strftime("%d %b %Y, %I:%M:%S %p IST")


def _organizer_html(reg: dict) -> str:
    leader = reg.get("teamLeader", {})
    second = reg.get("secondMember")
    if reg.get("hasSecondMember") and second:
        second_html = f"""
        <tr><td colspan="2" style="padding:12px 0 6px;color:#29d8ff;font-weight:700;font-size:13px;border-top:1px solid #162a5a;">SECOND MEMBER DETAILS</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">Full Name</td><td style="padding:5px 0;color:#f8fafc;font-weight:600;">{escape_html(second.get("fullName"))}</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">Email</td><td style="padding:5px 0;color:#f8fafc;">{escape_html(second.get("email"))}</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">Mobile</td><td style="padding:5px 0;color:#f8fafc;">{escape_html(second.get("mobile"))}</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">College ID</td><td style="padding:5px 0;color:#f8fafc;">{escape_html(second.get("collegeId") or "Not provided")}</td></tr>
        """
    else:
        second_html = """
        <tr><td style="padding:8px 0;color:#94a3b8;border-top:1px solid #162a5a;">Second Member</td><td style="padding:8px 0;color:#cbd5e1;border-top:1px solid #162a5a;">Individual Registration (1 Participant)</td></tr>
        """

    return f"""
    <div style="font-family:Inter,Arial,sans-serif;background:#040b1f;color:#f8fafc;padding:28px;border-radius:12px;max-width:640px;margin:0 auto;border:1px solid #0e2d68;">
      <div style="border-bottom:2px solid #29d8ff;padding-bottom:14px;margin-bottom:20px;">
        <p style="margin:0;color:#ff9900;font-size:11px;letter-spacing:2px;font-weight:700;">{escape_html(EVENT_CONSTANTS["COLLEGE"])} × {escape_html(EVENT_CONSTANTS["PARTNER"])}</p>
        <h1 style="margin:6px 0 0;font-size:22px;color:#ffffff;">New {escape_html(EVENT_CONSTANTS["EVENT_NAME"])} Registration</h1>
        <p style="margin:6px 0 0;color:#29d8ff;font-family:monospace;font-size:15px;">ID: {escape_html(reg.get("registrationId"))} • FREE ENTRY</p>
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <tr><td style="padding:5px 0;color:#94a3b8;width:40%;">Registration ID</td><td style="padding:5px 0;color:#ffe01b;font-weight:700;font-family:monospace;">{escape_html(reg.get("registrationId"))}</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">Team Name</td><td style="padding:5px 0;color:#f8fafc;font-weight:600;">{escape_html(reg.get("teamName"))}</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">College Name</td><td style="padding:5px 0;color:#f8fafc;">{escape_html(reg.get("collegeName"))} ({escape_html(reg.get("collegeCategory"))})</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">Department</td><td style="padding:5px 0;color:#f8fafc;">{escape_html(reg.get("department"))} • {escape_html(reg.get("yearOfStudy"))}</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">Selected Domain</td><td style="padding:5px 0;color:#29d8ff;font-weight:700;">{escape_html(reg.get("domain"))}</td></tr>
        <tr><td colspan="2" style="padding:12px 0 6px;color:#29d8ff;font-weight:700;font-size:13px;border-top:1px solid #162a5a;">TEAM LEADER DETAILS</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">Full Name</td><td style="padding:5px 0;color:#f8fafc;font-weight:600;">{escape_html(leader.get("fullName"))}</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">Email</td><td style="padding:5px 0;color:#f8fafc;">{escape_html(leader.get("email"))}</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">Mobile</td><td style="padding:5px 0;color:#f8fafc;">{escape_html(leader.get("mobile"))}</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">College ID</td><td style="padding:5px 0;color:#f8fafc;">{escape_html(leader.get("collegeId") or "Not provided")}</td></tr>
        {second_html}
        <tr><td colspan="2" style="padding:12px 0 6px;color:#ff9900;font-weight:700;font-size:13px;border-top:1px solid #162a5a;">REGISTRATION SUMMARY</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">Participants</td><td style="padding:5px 0;color:#f8fafc;font-weight:600;">{escape_html(reg.get("participantCount"))}</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">Registration Fee</td><td style="padding:5px 0;color:#34d399;font-weight:700;">FREE</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">Status</td><td style="padding:5px 0;color:#34d399;font-weight:700;">{escape_html(reg.get("registrationStatus") or "Confirmed")}</td></tr>
        <tr><td style="padding:5px 0;color:#94a3b8;">Registered At (IST)</td><td style="padding:5px 0;color:#cbd5e1;">{escape_html(_fmt_ist(reg.get("createdAt")))}</td></tr>
      </table>
    </div>
    """


def _participant_html(reg: dict, verify_url: str, has_inline_qr: bool = False) -> str:
    leader = reg.get("teamLeader", {})
    second = reg.get("secondMember")
    leader_name = leader.get("fullName", "Participant")
    team_member_row = (
        f'<tr><td style="padding:8px 14px;color:#94a3b8;">Second Member</td><td style="padding:8px 14px;color:#f8fafc;">{escape_html(second.get("fullName"))}</td></tr>'
        if reg.get("hasSecondMember") and second
        else ""
    )
    inline_qr_block = (
        '<div style="text-align:center;margin:22px 0;padding:18px;background:#ffffff;border-radius:12px;display:inline-block;">'
        '<img src="cid:entry-qr" alt="Digital Entry Pass QR Code" width="200" height="200" style="display:block;border:0;" />'
        '</div>'
        if has_inline_qr
        else ""
    )
    btn_html = (
        f'<p style="text-align:center;margin:20px 0;">'
        f'<a href="{escape_html(verify_url)}" '
        f'style="display:inline-block;background:linear-gradient(90deg,#0077e6,#29d8ff);color:#030714;'
        f'text-decoration:none;font-weight:700;padding:12px 26px;border-radius:8px;">Open Digital Entry Pass</a></p>'
        if verify_url
        else ""
    )
    return f"""
    <div style="font-family:Inter,Arial,sans-serif;background:#03081a;color:#f8fafc;padding:28px;border-radius:14px;max-width:640px;margin:0 auto;border:1px solid #0e2d68;">
      <div style="border-bottom:2px solid #ff6b00;padding-bottom:14px;margin-bottom:20px;">
        <p style="margin:0;color:#29d8ff;font-size:11px;letter-spacing:2px;font-weight:700;">{escape_html(EVENT_CONSTANTS["MAIN_TAGLINE"])}</p>
        <h1 style="margin:6px 0 0;font-size:22px;color:#ffffff;">{escape_html(EVENT_CONSTANTS["EVENT_NAME"])} — Registration Confirmed!</h1>
        <p style="margin:6px 0 0;color:#ffe01b;font-family:monospace;font-size:15px;">Registration ID: {escape_html(reg.get("registrationId"))}</p>
      </div>

      <p style="font-size:14px;color:#e2e8f0;line-height:1.65;">
        Hello <strong>{escape_html(leader_name)}</strong>,<br/><br/>
        Congratulations!<br/>
        Your registration for <strong>{escape_html(EVENT_CONSTANTS["EVENT_NAME"])}</strong> has been successfully completed.<br/>
        Your digital entry pass is ready.
      </p>

      <table style="width:100%;border-collapse:collapse;font-size:14px;margin:18px 0;background:#07122e;border-radius:10px;border:1px solid #163063;">
        <tr><td style="padding:8px 14px;color:#94a3b8;width:38%;">Registration ID</td><td style="padding:8px 14px;color:#ffe01b;font-family:monospace;font-weight:700;">{escape_html(reg.get("registrationId"))}</td></tr>
        <tr><td style="padding:8px 14px;color:#94a3b8;">Participant Name</td><td style="padding:8px 14px;color:#f8fafc;font-weight:600;">{escape_html(leader_name)}</td></tr>
        {team_member_row}
        <tr><td style="padding:8px 14px;color:#94a3b8;">Team Name</td><td style="padding:8px 14px;color:#f8fafc;font-weight:600;">{escape_html(reg.get("teamName"))}</td></tr>
        <tr><td style="padding:8px 14px;color:#94a3b8;">College</td><td style="padding:8px 14px;color:#f8fafc;">{escape_html(reg.get("collegeName"))}</td></tr>
        <tr><td style="padding:8px 14px;color:#94a3b8;">Domain</td><td style="padding:8px 14px;color:#29d8ff;font-weight:600;">{escape_html(reg.get("domain"))}</td></tr>
        <tr><td style="padding:8px 14px;color:#94a3b8;">Event</td><td style="padding:8px 14px;color:#f8fafc;font-weight:600;">{escape_html(EVENT_CONSTANTS["EVENT_NAME"])}</td></tr>
        <tr><td style="padding:8px 14px;color:#94a3b8;">Venue</td><td style="padding:8px 14px;color:#cbd5e1;">{escape_html(EVENT_CONSTANTS["VENUE_SHORT"])}</td></tr>
        <tr><td style="padding:8px 14px;color:#94a3b8;">Registration Fee</td><td style="padding:8px 14px;color:#34d399;font-weight:700;">FREE</td></tr>
      </table>

      <div style="text-align:center;">{inline_qr_block}</div>

      <p style="font-size:14px;color:#cbd5e1;line-height:1.65;">
        Your personal QR entry pass (PDF &amp; PNG) is attached to this email.<br/>
        Please bring this QR code on your mobile phone when you arrive at the college.<br/>
        Our organizing team will scan your QR code at the entrance to verify your registration.
      </p>

      {btn_html}

      <p style="font-size:13px;color:#e2e8f0;line-height:1.6;margin-top:18px;">
        We look forward to welcoming you!<br/><br/>
        Regards,<br/>
        <strong>{escape_html(EVENT_CONSTANTS["EVENT_NAME"])} Organizing Team</strong><br/>
        {escape_html(EVENT_CONSTANTS["COLLEGE"])}
      </p>
      <p style="font-size:12px;color:#94a3b8;border-top:1px solid #162a5a;padding-top:12px;margin-top:18px;">
        Student Coordinators: B. Mahesh – 8341457479 | B. Pavan – 9347805071
      </p>
    </div>
    """


def _participant_plain_text(reg: dict, verify_url: str) -> str:
    leader = reg.get("teamLeader", {})
    second = reg.get("secondMember")
    lines = [
        f"Hello {leader.get('fullName', 'Participant')},",
        "",
        "Congratulations!",
        "",
        f"Your registration for {EVENT_CONSTANTS['EVENT_NAME']} has been successfully completed.",
        "",
        "Your digital entry pass is ready.",
        "",
        "Registration Details:",
        f"- Registration ID: {reg.get('registrationId')}",
        f"- Participant Name: {leader.get('fullName')}",
    ]
    if reg.get("hasSecondMember") and second:
        lines.append(f"- Second Member: {second.get('fullName')}")
    lines.extend(
        [
            f"- Team Name: {reg.get('teamName')}",
            f"- College: {reg.get('collegeName')}",
            f"- Event: {EVENT_CONSTANTS['EVENT_NAME']}",
            f"- Venue: {EVENT_CONSTANTS['VENUE_SHORT']}.",
            "",
            "Your personal QR entry pass is attached to this email.",
            "Please bring this QR code on your mobile phone when you arrive at the college.",
            "Our organizing team will scan your QR code at the entrance to verify your registration.",
            "",
            "Registration Fee: FREE",
        ]
    )
    if verify_url:
        lines.extend(["", f"Digital Entry Pass Link: {verify_url}"])
    lines.extend(
        [
            "",
            "We look forward to welcoming you!",
            "",
            "Regards,",
            f"{EVENT_CONSTANTS['EVENT_NAME']} Organizing Team",
            EVENT_CONSTANTS["COLLEGE"],
        ]
    )
    return "\n".join(lines)


def _organizer_plain_text(reg: dict) -> str:
    leader = reg.get("teamLeader", {})
    second = reg.get("secondMember")
    lines = [
        f"{EVENT_CONSTANTS['EVENT_NAME']} — NEW REGISTRATION NOTIFICATION",
        f"Registration ID: {reg.get('registrationId')}",
        f"Team Name: {reg.get('teamName')}",
        f"College: {reg.get('collegeName')} ({reg.get('collegeCategory')})",
        f"Department: {reg.get('department')} | Year: {reg.get('yearOfStudy')}",
        f"Domain: {reg.get('domain')}",
        f"Leader: {leader.get('fullName')} | {leader.get('email')} | {leader.get('mobile')}",
        (
            f"Second Member: {second.get('fullName')} | {second.get('email')} | {second.get('mobile')}"
            if reg.get("hasSecondMember") and second
            else "Second Member: None (Individual)"
        ),
        f"Participants: {reg.get('participantCount')} | Registration Fee: FREE | Status: {reg.get('registrationStatus') or 'Confirmed'}",
    ]
    return "\n".join(lines)


def _send_via_provider(
    provider: str,
    env: dict,
    to: str,
    subject: str,
    html: str,
    text: str,
    attachments: list[dict] | None = None,
    inline_qr_bytes: bytes | None = None,
) -> str:
    if provider == "resend":
        payload: dict = {
            "from": f"{env['smtp_from_name']} <{env['smtp_from_email']}>",
            "to": [to],
            "subject": subject,
            "html": html,
            "text": text,
        }
        if attachments:
            payload["attachments"] = [
                {
                    "filename": att["filename"],
                    "content": base64.b64encode(att["data"]).decode("ascii"),
                }
                for att in attachments
            ]
        resp = requests.post(
            "https://api.resend.com/emails",
            headers={
                "Authorization": f"Bearer {env['resend_api_key']}",
                "Content-Type": "application/json",
            },
            json=payload,
            timeout=20,
        )
        if not resp.ok:
            raise RuntimeError(f"Resend HTTP {resp.status_code}: {resp.text[:240]}")
        return str(resp.json().get("id", ""))

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"{env['smtp_from_name']} <{env['smtp_from_email'] or env['smtp_user']}>"
    msg["To"] = to
    msg.set_content(text)
    msg.add_alternative(html, subtype="html")

    if inline_qr_bytes:
        html_part = msg.get_payload()[1]
        html_part.add_related(
            inline_qr_bytes,
            maintype="image",
            subtype="png",
            cid="<entry-qr>",
            filename="entry-qr.png",
        )

    for att in attachments or []:
        msg.add_attachment(
            att["data"],
            maintype=att["maintype"],
            subtype=att["subtype"],
            filename=att["filename"],
        )

    if env["smtp_secure"]:
        ctx = ssl.create_default_context()
        with smtplib.SMTP_SSL(env["smtp_host"], env["smtp_port"], context=ctx, timeout=15) as server:
            server.login(env["smtp_user"], env["smtp_pass"])
            server.send_message(msg)
    else:
        with smtplib.SMTP(env["smtp_host"], env["smtp_port"], timeout=15) as server:
            server.ehlo()
            server.starttls(context=ssl.create_default_context())
            server.login(env["smtp_user"], env["smtp_pass"])
            server.send_message(msg)
    return ""


def _send_with_retry(
    db: Database,
    registration: dict,
    recipient_type: str,
    to: str,
    subject: str,
    html: str,
    text: str,
    env: dict,
    attachments: list[dict] | None = None,
    inline_qr_bytes: bytes | None = None,
    max_attempts: int = 2,
) -> dict:
    provider = _active_provider(env)
    now = utc_now()
    log_doc = {
        "registration": registration["_id"],
        "registrationId": registration["registrationId"],
        "recipientType": recipient_type,
        "to": to.lower(),
        "subject": subject,
        "provider": provider,
        "status": "Skipped" if provider == "unconfigured" else "Pending",
        "attempts": 0,
        "messageId": "",
        "lastError": (
            "Email service credentials (SMTP_* or RESEND_API_KEY) are not configured on the server."
            if provider == "unconfigured"
            else ""
        ),
        "sentAt": None,
        "createdAt": now,
        "updatedAt": now,
    }
    inserted = db["email_notifications"].insert_one(log_doc)
    log_id = inserted.inserted_id

    if provider == "unconfigured":
        return {"status": "Skipped", "error": log_doc["lastError"], "logId": str(log_id)}

    last_err = ""
    for attempt in range(1, max_attempts + 1):
        try:
            msg_id = _send_via_provider(
                provider,
                env,
                to,
                subject,
                html,
                text,
                attachments=attachments,
                inline_qr_bytes=inline_qr_bytes,
            )
            db["email_notifications"].update_one(
                {"_id": log_id},
                {
                    "$set": {
                        "status": "Sent",
                        "attempts": attempt,
                        "messageId": msg_id,
                        "sentAt": utc_now(),
                        "lastError": "",
                        "updatedAt": utc_now(),
                    }
                },
            )
            return {"status": "Sent", "messageId": msg_id, "logId": str(log_id)}
        except Exception as err:
            last_err = str(err)[:500]
            logger.warning("Email send attempt %d failed (%s): %s", attempt, to, last_err)
            db["email_notifications"].update_one(
                {"_id": log_id},
                {"$set": {"attempts": attempt, "lastError": last_err, "updatedAt": utc_now()}},
            )
            if attempt < max_attempts:
                time.sleep(0.4 * attempt)

    db["email_notifications"].update_one(
        {"_id": log_id},
        {"$set": {"status": "Failed", "lastError": last_err, "updatedAt": utc_now()}},
    )
    return {"status": "Failed", "error": last_err, "logId": str(log_id)}


def send_registration_emails(
    db: Database,
    registration: dict,
    verify_url: str = "",
    organizer_email_override: str = "",
    qr_png_bytes: bytes | None = None,
    pass_pdf_bytes: bytes | None = None,
    event_overrides: dict | None = None,
    include_organizer: bool = True,
) -> dict:
    """NEVER raises — failures are audited so registration data is never lost."""
    env = get_env()
    provider = _active_provider(env)

    # Generate attachments cleanly when missing so resend works identically
    if qr_png_bytes is None and verify_url:
        try:
            qr_png_bytes = render_qr_png_bytes(verify_url, box_size=12)
        except Exception as qr_err:
            logger.warning("Failed to render QR PNG for email attachment: %s", qr_err)
    if pass_pdf_bytes is None and qr_png_bytes is not None:
        try:
            pass_pdf_bytes = generate_entry_pass_pdf(
                registration, qr_png_bytes, event_overrides=event_overrides
            )
        except Exception as pdf_err:
            logger.warning("Failed to generate PDF entry pass for email: %s", pdf_err)

    attachments: list[dict] = []
    if pass_pdf_bytes:
        attachments.append(
            {
                "filename": f"{registration['registrationId']}-Entry-Pass.pdf",
                "maintype": "application",
                "subtype": "pdf",
                "data": pass_pdf_bytes,
            }
        )
    if qr_png_bytes:
        attachments.append(
            {
                "filename": f"{registration['registrationId']}-QR.png",
                "maintype": "image",
                "subtype": "png",
                "data": qr_png_bytes,
            }
        )

    org_result = {"status": "Skipped", "error": ""}
    if include_organizer:
        org_to = (
            organizer_email_override
            or env["organizer_notification_email"]
            or EVENT_CONSTANTS["ORGANIZER_EMAIL_DEFAULT"]
        ).strip()
        org_result = _send_with_retry(
            db=db,
            registration=registration,
            recipient_type="organizer",
            to=org_to,
            subject=f"New {EVENT_CONSTANTS['EVENT_NAME']} Registration – {registration['registrationId']}",
            html=_organizer_html(registration),
            text=_organizer_plain_text(registration),
            env=env,
        )

    has_inline_qr = bool(qr_png_bytes and provider == "smtp")
    leader_result = _send_with_retry(
        db=db,
        registration=registration,
        recipient_type="leader",
        to=registration["teamLeader"]["email"],
        subject=f"{EVENT_CONSTANTS['EVENT_NAME']} – Your Registration Confirmation & Digital Entry Pass",
        html=_participant_html(registration, verify_url, has_inline_qr=has_inline_qr),
        text=_participant_plain_text(registration, verify_url),
        env=env,
        attachments=attachments,
        inline_qr_bytes=qr_png_bytes if has_inline_qr else None,
    )

    now = utc_now()
    updates: dict = {
        "emailDeliveryStatus.leader.status": leader_result["status"],
        "emailDeliveryStatus.leader.sentAt": now if leader_result["status"] == "Sent" else None,
        "emailDeliveryStatus.leader.lastError": leader_result.get("error", ""),
        "updatedAt": now,
    }
    if include_organizer:
        updates.update(
            {
                "emailDeliveryStatus.organizer.status": org_result["status"],
                "emailDeliveryStatus.organizer.sentAt": now if org_result["status"] == "Sent" else None,
                "emailDeliveryStatus.organizer.lastError": org_result.get("error", ""),
            }
        )
    db["registrations"].update_one({"_id": registration["_id"]}, {"$set": updates})
    return {"organizer": org_result, "leader": leader_result}
