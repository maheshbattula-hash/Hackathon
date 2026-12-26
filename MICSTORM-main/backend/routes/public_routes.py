import io
import json
import logging
import sys
from datetime import timedelta

from flask import Blueprint, jsonify, request, send_file
from pymongo.errors import DuplicateKeyError

from backend.config.database import (
    DatabaseError,
    drop_legacy_transaction_id_index,
    get_db,
    get_db_status,
)
from backend.config.settings import EVENT_CONSTANTS, get_env
from backend.models.collections import iso_utc, utc_now
from backend.services.email_service import send_registration_emails
from backend.services.pass_service import generate_entry_pass_pdf
from backend.services.qr_service import create_registration_qr, render_qr_png_bytes
from backend.services.registration_id_service import generate_registration_id
from backend.utils.rate_limit import rate_limit
from backend.utils.security import escape_regex, hash_qr_token
from backend.utils.validation import validate_registration_payload

logger = logging.getLogger("micstorm.public")
public_bp = Blueprint("public", __name__, url_prefix="/api")


def _default_settings(env: dict) -> dict:
    return {
        "registrationDeadlineIso": EVENT_CONSTANTS["REGISTRATION_DEADLINE_ISO"],
        "registrationDeadlineLabel": EVENT_CONSTANTS["REGISTRATION_DEADLINE_LABEL"],
        "eventDateLabel": EVENT_CONSTANTS["EVENT_DATE_LABEL"],
        "eventTiming": EVENT_CONSTANTS["EVENT_TIMING"],
        "venue": EVENT_CONSTANTS["VENUE"],
        "organizerNotificationEmail": env["organizer_notification_email"],
        "registrationsOpen": True,
    }


def _get_effective_settings() -> dict:
    env = get_env()
    try:
        db = get_db()
        doc = db["settings"].find_one({"key": "global"})
        if doc:
            return doc
    except DatabaseError:
        pass
    except Exception as err:
        logger.warning("Falling back to default settings: %s", err)
    return _default_settings(env)


def _resolve_base_url(env: dict) -> str:
    origin = request.headers.get("Origin", "").strip()
    if origin and (
        origin in env["cors_origins"]
        or origin.endswith(".vercel.app")
        or origin.endswith(".onrender.com")
    ):
        return origin.rstrip("/")
    return env["app_base_url"].rstrip("/")


@public_bp.get("/health")
def health():
    env = get_env()
    db_status, db_connected = get_db_status()
    return jsonify(
        {
            "success": True,
            "service": f"{EVENT_CONSTANTS['EVENT_NAME']} API (Python Flask)",
            "runtime": f"Python {sys.version.split()[0]}",
            "environment": "vercel-serverless" if env["is_vercel"] else env["env_name"],
            "database": {
                "configured": bool(env["mongodb_uri"]),
                "status": db_status,
                "connected": db_connected,
            },
            "email": {
                "configured": bool(
                    (env["smtp_host"] and env["smtp_user"] and env["smtp_pass"])
                    or env["resend_api_key"]
                ),
                "provider": env["email_provider"],
            },
            "timestamp": iso_utc(utc_now()),
        }
    )


@public_bp.get("/config")
def get_config():
    settings = _get_effective_settings()
    return jsonify(
        {
            "success": True,
            "event": {
                "name": EVENT_CONSTANTS["EVENT_NAME"],
                "mainTagline": EVENT_CONSTANTS["MAIN_TAGLINE"],
                "secondaryTagline": EVENT_CONSTANTS["SECONDARY_TAGLINE"],
                "college": EVENT_CONSTANTS["COLLEGE"],
                "partner": EVENT_CONSTANTS["PARTNER"],
                "venue": settings.get("venue") or EVENT_CONSTANTS["VENUE"],
                "venueShort": EVENT_CONSTANTS["VENUE_SHORT"],
                "venueMapUrl": EVENT_CONSTANTS["VENUE_MAP_URL"],
                "registrationDeadlineIso": (
                    settings.get("registrationDeadlineIso")
                    or EVENT_CONSTANTS["REGISTRATION_DEADLINE_ISO"]
                ),
                "registrationDeadlineLabel": (
                    settings.get("registrationDeadlineLabel")
                    or EVENT_CONSTANTS["REGISTRATION_DEADLINE_LABEL"]
                ),
                "eventDateLabel": settings.get("eventDateLabel") or EVENT_CONSTANTS["EVENT_DATE_LABEL"],
                "eventTiming": settings.get("eventTiming") or EVENT_CONSTANTS["EVENT_TIMING"],
                "durationHours": EVENT_CONSTANTS["DURATION_HOURS"],
                "maxTeamSize": EVENT_CONSTANTS["MAX_TEAM_SIZE"],
                "feePerPerson": 0,
                "currency": EVENT_CONSTANTS["CURRENCY"],
                "isFree": True,
                "outsidersAllowed": EVENT_CONSTANTS["OUTSIDERS_ALLOWED"],
                "domains": EVENT_CONSTANTS["DOMAINS"],
                "coordinators": EVENT_CONSTANTS["COORDINATORS"],
                "registrationsOpen": settings.get("registrationsOpen", True) is not False,
            },
        }
    )


@public_bp.post("/registrations")
@rate_limit(
    "registration",
    max_requests=20,
    window_seconds=900,
    message="Too many registration attempts from this IP. Please wait 15 minutes and try again.",
)
def create_registration():
    db = get_db()
    env = get_env()

    settings = _get_effective_settings()
    if settings.get("registrationsOpen", True) is False:
        return (
            jsonify(
                {
                    "success": False,
                    "code": "REGISTRATIONS_CLOSED",
                    "message": f"Registrations for {EVENT_CONSTANTS['EVENT_NAME']} are currently closed.",
                }
            ),
            403,
        )

    # Support direct JSON body OR multipart/form-data (`payload` JSON)
    raw_payload = None
    if request.is_json:
        raw_payload = request.get_json(silent=True)
    elif "payload" in request.form:
        try:
            raw_payload = json.loads(request.form["payload"])
        except (ValueError, TypeError):
            return (
                jsonify({"success": False, "message": "Invalid registration payload format."}),
                400,
            )
    else:
        raw_payload = request.form.to_dict() if request.form else None

    ok, validation_result = validate_registration_payload(raw_payload)
    if not ok:
        errors = validation_result
        return (
            jsonify(
                {
                    "success": False,
                    "code": "VALIDATION_ERROR",
                    "message": errors[0]["message"] if errors else "Validation failed.",
                    "errors": errors,
                }
            ),
            400,
        )

    data = validation_result
    leader_email = data["teamLeader"]["email"]
    now = utc_now()

    # Prevent accidental duplicate submissions (same email + same team name, or rapid double submit)
    existing_dup = db["registrations"].find_one(
        {
            "teamLeader.email": leader_email,
            "registrationStatus": {"$ne": "Cancelled"},
            "$or": [
                {"teamName": {"$regex": f"^{escape_regex(data['teamName'])}$", "$options": "i"}},
                {"createdAt": {"$gte": now - timedelta(minutes=2)}},
            ],
        },
        {"registrationId": 1, "teamName": 1},
    )
    if existing_dup:
        return (
            jsonify(
                {
                    "success": False,
                    "code": "DUPLICATE_REGISTRATION",
                    "message": (
                        f"A registration already exists for '{existing_dup.get('teamName')}' "
                        f"({existing_dup.get('registrationId')}) with this email address."
                    ),
                }
            ),
            409,
        )

    # Generate unique registration ID & non-PII signed QR verification token
    registration_id = generate_registration_id(db)
    base_url = _resolve_base_url(env)
    qr_bundle = create_registration_qr(registration_id, base_url)
    qr_png_bytes = render_qr_png_bytes(qr_bundle["verifyUrl"], box_size=12)

    reg_doc = {
        "registrationId": registration_id,
        "teamName": data["teamName"],
        "collegeName": data["collegeName"],
        "collegeCategory": data["collegeCategory"],
        "department": data["department"],
        "yearOfStudy": data["yearOfStudy"],
        "domain": data["domain"],
        "teamLeader": data["teamLeader"],
        "hasSecondMember": data["hasSecondMember"],
        "secondMember": data["secondMember"],
        "participantCount": data["participantCount"],
        "registrationFee": 0,
        "currency": data["currency"],
        "registrationStatus": "Confirmed",
        "checkedIn": False,
        "checkedInAt": None,
        "qrTokenHash": qr_bundle["tokenHash"],
        "qrTokenPreview": qr_bundle["token"],
        "qrCodeDataUrl": qr_bundle["qrCodeDataUrl"],
        "emailDeliveryStatus": {
            "organizer": {"status": "Pending", "sentAt": None, "lastError": ""},
            "leader": {"status": "Pending", "sentAt": None, "lastError": ""},
        },
        "notes": "",
        "createdAt": now,
        "updatedAt": now,
    }

    try:
        res = db["registrations"].insert_one(reg_doc)
        reg_doc["_id"] = res.inserted_id
    except DuplicateKeyError as dup_err:
        err_text = str(dup_err)
        logger.warning("DuplicateKeyError on registration insert: %s", err_text)
        retried = False

        if "transactionId" in err_text:
            try:
                dropped = drop_legacy_transaction_id_index(db)
                if dropped:
                    reg_doc.pop("_id", None)
                    res = db["registrations"].insert_one(reg_doc)
                    reg_doc["_id"] = res.inserted_id
                    retried = True
            except Exception as retry_err:
                logger.warning("Retry after dropping legacy transactionId index failed: %s", retry_err)
        elif "registrationId" in err_text or "qrTokenHash" in err_text:
            try:
                registration_id = generate_registration_id(db)
                qr_bundle = create_registration_qr(registration_id, base_url)
                qr_png_bytes = render_qr_png_bytes(qr_bundle["verifyUrl"], box_size=12)
                reg_doc.pop("_id", None)
                reg_doc["registrationId"] = registration_id
                reg_doc["qrTokenHash"] = qr_bundle["tokenHash"]
                reg_doc["qrTokenPreview"] = qr_bundle["token"]
                reg_doc["qrCodeDataUrl"] = qr_bundle["qrCodeDataUrl"]
                res = db["registrations"].insert_one(reg_doc)
                reg_doc["_id"] = res.inserted_id
                retried = True
            except Exception as retry_err:
                logger.warning("Retry after regenerating registration ID/QR failed: %s", retry_err)

        if not retried:
            return (
                jsonify(
                    {
                        "success": False,
                        "code": "DUPLICATE_RECORD",
                        "message": "A duplicate registration record was detected. Please try again.",
                    }
                ),
                409,
            )

    event_overrides = {
        "venue": settings.get("venue") or EVENT_CONSTANTS["VENUE"],
        "eventDateLabel": settings.get("eventDateLabel") or EVENT_CONSTANTS["EVENT_DATE_LABEL"],
        "eventTiming": settings.get("eventTiming") or EVENT_CONSTANTS["EVENT_TIMING"],
    }
    pass_pdf_bytes = None
    try:
        pass_pdf_bytes = generate_entry_pass_pdf(reg_doc, qr_png_bytes, event_overrides=event_overrides)
    except Exception as pdf_err:
        logger.warning("Entry pass PDF generation error: %s", pdf_err)

    # Trigger emails AFTER DB save (never loses registration on email failure)
    email_results = send_registration_emails(
        db=db,
        registration=reg_doc,
        verify_url=qr_bundle["verifyUrl"],
        organizer_email_override=settings.get("organizerNotificationEmail")
        or env["organizer_notification_email"],
        qr_png_bytes=qr_png_bytes,
        pass_pdf_bytes=pass_pdf_bytes,
        event_overrides=event_overrides,
    )

    leader_email_status = email_results["leader"]["status"]
    msg = (
        "Registration successful! Your digital entry pass has been generated and emailed."
        if leader_email_status == "Sent"
        else "Registration successful! Your digital entry pass is ready to download below."
    )

    return (
        jsonify(
            {
                "success": True,
                "message": msg,
                "registration": {
                    "registrationId": reg_doc["registrationId"],
                    "teamName": reg_doc["teamName"],
                    "collegeName": reg_doc["collegeName"],
                    "collegeCategory": reg_doc["collegeCategory"],
                    "department": reg_doc["department"],
                    "yearOfStudy": reg_doc["yearOfStudy"],
                    "domain": reg_doc["domain"],
                    "teamLeaderName": reg_doc["teamLeader"]["fullName"],
                    "secondMemberName": (
                        reg_doc["secondMember"]["fullName"] if reg_doc["secondMember"] else None
                    ),
                    "hasSecondMember": reg_doc["hasSecondMember"],
                    "participantCount": reg_doc["participantCount"],
                    "registrationFee": 0,
                    "currency": reg_doc["currency"],
                    "registrationStatus": reg_doc["registrationStatus"],
                    "checkedIn": False,
                    "checkedInAt": None,
                    "qrCodeDataUrl": qr_bundle["qrCodeDataUrl"],
                    "verifyToken": qr_bundle["token"],
                    "verifyUrl": qr_bundle["verifyUrl"],
                    "passPdfUrl": f"/api/pass/{qr_bundle['token']}.pdf",
                    "qrPngUrl": f"/api/qr/{qr_bundle['token']}.png",
                    "eventName": EVENT_CONSTANTS["EVENT_NAME"],
                    "eventDateLabel": event_overrides["eventDateLabel"],
                    "eventTiming": event_overrides["eventTiming"],
                    "venue": event_overrides["venue"],
                    "createdAt": iso_utc(reg_doc["createdAt"]),
                    "updatedAt": iso_utc(reg_doc["updatedAt"]),
                    "emailNotifications": {
                        "organizer": email_results["organizer"]["status"],
                        "leader": leader_email_status,
                        "leaderError": email_results["leader"].get("error", ""),
                    },
                },
            }
        ),
        201,
    )


@public_bp.get("/verify/<token>")
@rate_limit(
    "verify",
    max_requests=120,
    window_seconds=300,
    message="Verification rate limit exceeded. Please try again shortly.",
)
def verify_qr(token: str):
    clean = (token or "").strip()
    if len(clean) < 24 or len(clean) > 128:
        return jsonify({"success": False, "code": "INVALID_QR", "message": "INVALID QR CODE"}), 400

    db = get_db()
    settings = _get_effective_settings()
    reg = db["registrations"].find_one(
        {"qrTokenHash": hash_qr_token(clean)},
        {
            "registrationId": 1,
            "teamName": 1,
            "collegeName": 1,
            "domain": 1,
            "teamLeader.fullName": 1,
            "secondMember.fullName": 1,
            "hasSecondMember": 1,
            "participantCount": 1,
            "registrationStatus": 1,
            "checkedIn": 1,
            "checkedInAt": 1,
            "emailDeliveryStatus": 1,
            "createdAt": 1,
            "updatedAt": 1,
        },
    )
    if not reg:
        return (
            jsonify(
                {
                    "success": False,
                    "code": "INVALID_QR",
                    "message": "INVALID QR CODE",
                }
            ),
            404,
        )

    attendance = db["attendance"].find_one({"registration": reg["_id"]}, {"checkedInAt": 1})
    is_checked_in = bool(attendance or reg.get("checkedIn"))
    checked_in_at = (
        attendance.get("checkedInAt") if attendance else reg.get("checkedInAt")
    )
    leader_email_status = ((reg.get("emailDeliveryStatus") or {}).get("leader") or {}).get(
        "status", "Pending"
    )

    # Public endpoint NEVER exposes email, mobile, or collegeId!
    return jsonify(
        {
            "success": True,
            "verification": {
                "valid": True,
                "registrationId": reg["registrationId"],
                "teamName": reg["teamName"],
                "collegeName": reg.get("collegeName", ""),
                "teamLeaderName": (reg.get("teamLeader") or {}).get("fullName", ""),
                "secondMemberName": (
                    (reg.get("secondMember") or {}).get("fullName")
                    if reg.get("hasSecondMember")
                    else None
                ),
                "domain": reg["domain"],
                "participantCount": reg["participantCount"],
                "registrationFee": 0,
                "registrationStatus": reg.get("registrationStatus") or "Confirmed",
                "checkedIn": is_checked_in,
                "checkedInAt": iso_utc(checked_in_at) if checked_in_at else None,
                "emailDeliveryStatus": leader_email_status,
                "eventName": EVENT_CONSTANTS["EVENT_NAME"],
                "eventDateLabel": settings.get("eventDateLabel") or EVENT_CONSTANTS["EVENT_DATE_LABEL"],
                "eventTiming": settings.get("eventTiming") or EVENT_CONSTANTS["EVENT_TIMING"],
                "venue": settings.get("venue") or EVENT_CONSTANTS["VENUE"],
                "passPdfUrl": f"/api/pass/{clean}.pdf",
                "qrPngUrl": f"/api/qr/{clean}.png",
                "registeredAt": iso_utc(reg.get("createdAt")),
                "updatedAt": iso_utc(reg.get("updatedAt") or reg.get("createdAt")),
            },
        }
    )


@public_bp.get("/qr/<token>.png")
@rate_limit(
    "qr_png",
    max_requests=100,
    window_seconds=300,
    message="QR download rate limit exceeded.",
)
def download_qr_png(token: str):
    clean = (token or "").strip()
    if len(clean) < 24 or len(clean) > 128:
        return ("Invalid QR token", 400)

    db = get_db()
    reg = db["registrations"].find_one({"qrTokenHash": hash_qr_token(clean)}, {"registrationId": 1})
    if not reg:
        return ("QR code not found", 404)

    env = get_env()
    verify_url = f"{_resolve_base_url(env)}/verify/{clean}"
    png_bytes = render_qr_png_bytes(verify_url, box_size=12)
    resp = send_file(
        io.BytesIO(png_bytes),
        mimetype="image/png",
        as_attachment=True,
        download_name=f"{reg['registrationId']}-QR.png",
    )
    resp.headers["Cache-Control"] = "private, max-age=3600"
    return resp


@public_bp.get("/pass/<token>.pdf")
@rate_limit(
    "pass_pdf",
    max_requests=60,
    window_seconds=300,
    message="Entry pass download rate limit exceeded.",
)
def download_entry_pass_pdf(token: str):
    clean = (token or "").strip()
    if len(clean) < 24 or len(clean) > 128:
        return ("Invalid pass token", 400)

    db = get_db()
    reg = db["registrations"].find_one({"qrTokenHash": hash_qr_token(clean)})
    if not reg:
        return ("Entry pass not found", 404)

    env = get_env()
    settings = _get_effective_settings()
    verify_url = f"{_resolve_base_url(env)}/verify/{clean}"
    qr_png_bytes = render_qr_png_bytes(verify_url, box_size=12)
    pdf_bytes = generate_entry_pass_pdf(
        reg,
        qr_png_bytes,
        event_overrides={
            "venue": settings.get("venue") or EVENT_CONSTANTS["VENUE"],
            "eventDateLabel": settings.get("eventDateLabel") or EVENT_CONSTANTS["EVENT_DATE_LABEL"],
            "eventTiming": settings.get("eventTiming") or EVENT_CONSTANTS["EVENT_TIMING"],
        },
    )
    resp = send_file(
        io.BytesIO(pdf_bytes),
        mimetype="application/pdf",
        as_attachment=True,
        download_name=f"{reg['registrationId']}-Entry-Pass.pdf",
    )
    resp.headers["Cache-Control"] = "no-store"
    return resp


@public_bp.post("/pass/<token>/resend-email")
@rate_limit(
    "pass_resend_email",
    max_requests=5,
    window_seconds=600,
    message="Too many email resend requests. Please wait a few minutes and try again.",
)
def participant_resend_pass_email(token: str):
    clean = (token or "").strip()
    if len(clean) < 24 or len(clean) > 128:
        return jsonify({"success": False, "code": "INVALID_QR", "message": "INVALID QR CODE"}), 400

    db = get_db()
    reg = db["registrations"].find_one({"qrTokenHash": hash_qr_token(clean)})
    if not reg:
        return jsonify({"success": False, "code": "INVALID_QR", "message": "INVALID QR CODE"}), 404

    env = get_env()
    settings = _get_effective_settings()
    verify_url = f"{_resolve_base_url(env)}/verify/{clean}"
    result = send_registration_emails(
        db=db,
        registration=reg,
        verify_url=verify_url,
        event_overrides={
            "venue": settings.get("venue") or EVENT_CONSTANTS["VENUE"],
            "eventDateLabel": settings.get("eventDateLabel") or EVENT_CONSTANTS["EVENT_DATE_LABEL"],
            "eventTiming": settings.get("eventTiming") or EVENT_CONSTANTS["EVENT_TIMING"],
        },
        include_organizer=False,
    )
    leader_res = result["leader"]
    if leader_res["status"] == "Sent":
        return jsonify(
            {
                "success": True,
                "status": "Sent",
                "message": "Your digital entry pass has been re-sent to your registered email address.",
            }
        )
    return (
        jsonify(
            {
                "success": False,
                "status": leader_res["status"],
                "message": (
                    leader_res.get("error")
                    or "Email delivery is currently unavailable. Please download your PDF entry pass directly."
                ),
            }
        ),
        503 if leader_res["status"] == "Skipped" else 502,
    )
