import io
import math
import re
from datetime import datetime, timedelta, timezone

from flask import Blueprint, Response, g, jsonify, request, send_file
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from pymongo import DESCENDING, ReturnDocument
from pymongo.errors import DuplicateKeyError

from backend.config.database import get_db
from backend.config.settings import EVENT_CONSTANTS, get_env
from backend.middleware.auth import require_admin_auth, require_roles
from backend.models.collections import iso_utc, parse_object_id, serialize_doc, utc_now
from backend.services.email_service import send_registration_emails
from backend.utils.security import escape_csv_cell, escape_regex, hash_qr_token
from backend.utils.validation import validate_settings_payload

admin_bp = Blueprint("admin", __name__, url_prefix="/api/admin")
IST = timezone(timedelta(hours=5, minutes=30))


def _build_filter(args, checked_in_ids: list | None = None) -> dict:
    query: dict = {}
    domain = args.get("domain", "").strip()
    if domain in EVENT_CONSTANTS["DOMAINS"]:
        query["domain"] = domain

    reg_status = args.get("registrationStatus", "").strip()
    if reg_status in {"Confirmed", "Cancelled"}:
        query["registrationStatus"] = reg_status

    college_cat = args.get("collegeCategory", "").strip()
    if college_cat in {"MIC College", "Other College"}:
        query["collegeCategory"] = college_cat

    college = args.get("college", "").strip()
    if college:
        query["collegeName"] = {"$regex": escape_regex(college), "$options": "i"}

    check_in_filter = args.get("checkInStatus", "").strip().lower()
    if check_in_filter == "checked_in":
        ors: list[dict] = [{"checkedIn": True}]
        if checked_in_ids:
            ors.append({"_id": {"$in": checked_in_ids}})
        query["$and"] = query.get("$and", []) + [{"$or": ors}]
    elif check_in_filter == "not_checked_in":
        clauses: list[dict] = [{"checkedIn": {"$ne": True}}]
        if checked_in_ids:
            clauses.append({"_id": {"$nin": checked_in_ids}})
        query["$and"] = query.get("$and", []) + clauses

    search = args.get("search", "").strip()
    if search:
        rx = {"$regex": escape_regex(search), "$options": "i"}
        query["$and"] = query.get("$and", []) + [
            {
                "$or": [
                    {"registrationId": rx},
                    {"teamName": rx},
                    {"teamLeader.fullName": rx},
                    {"teamLeader.email": rx},
                    {"teamLeader.mobile": rx},
                    {"secondMember.fullName": rx},
                    {"secondMember.email": rx},
                    {"secondMember.mobile": rx},
                    {"collegeName": rx},
                ]
            }
        ]
    return query


def _find_registration(db, id_param: str, projection: dict | None = None):
    oid = parse_object_id(id_param)
    flt = {"_id": oid} if oid else {"registrationId": str(id_param).strip().upper()}
    return db["registrations"].find_one(flt, projection)


def _resolve_registration_by_identifier(db, raw: str):
    """Resolve a registration from a QR verify URL, raw hex QR token, or Registration ID."""
    clean = str(raw or "").strip()
    if not clean:
        return None
    url_match = re.search(r"/verify/([a-fA-F0-9]{24,128})", clean)
    extracted = url_match.group(1) if url_match else clean

    if re.match(r"^MS27-", clean, re.I):
        return db["registrations"].find_one({"registrationId": clean.upper()})
    if re.match(r"^[a-fA-F0-9]{24,128}$", extracted):
        found = db["registrations"].find_one({"qrTokenHash": hash_qr_token(extracted)})
        if found:
            return found
        oid = parse_object_id(extracted)
        if oid:
            return db["registrations"].find_one({"_id": oid})
        return None
    return db["registrations"].find_one({"registrationId": clean.upper()})


def _serialize_registration_with_links(reg: dict, attendance: dict | None = None) -> dict:
    env = get_env()
    sreg = serialize_doc(reg)
    token = reg.get("qrTokenPreview", "")
    sreg["verifyUrl"] = f"{env['app_base_url']}/verify/{token}" if token else ""
    sreg["verifyToken"] = token
    sreg["passPdfUrl"] = f"/api/pass/{token}.pdf" if token else ""
    sreg["qrPngUrl"] = f"/api/qr/{token}.png" if token else ""
    sreg["registrationFee"] = 0
    is_checked_in = bool(attendance or reg.get("checkedIn"))
    checked_in_at = attendance.get("checkedInAt") if attendance else reg.get("checkedInAt")
    sreg["checkedIn"] = is_checked_in
    sreg["checkedInAt"] = iso_utc(checked_in_at) if checked_in_at else None
    return sreg


def _build_attendance_summary(reg: dict, attendance: dict | None = None) -> dict:
    leader = reg.get("teamLeader") or {}
    second = reg.get("secondMember") or {}
    reg_status = reg.get("registrationStatus") or "Confirmed"
    is_checked_in = bool(attendance or reg.get("checkedIn"))
    checked_in_at = attendance.get("checkedInAt") if attendance else reg.get("checkedInAt")

    if reg_status == "Cancelled" or reg_status == "Rejected":
        eligible = False
        eligibility_status = "cancelled"
        eligibility_message = f"REGISTRATION {reg_status.upper()}"
    elif is_checked_in:
        eligible = False
        eligibility_status = "already_checked_in"
        eligibility_message = "ALREADY CHECKED IN"
    else:
        eligible = True
        eligibility_status = "eligible"
        eligibility_message = "VALID ENTRY – REGISTRATION VERIFIED"

    return {
        "_id": str(reg["_id"]),
        "registrationId": reg["registrationId"],
        "teamName": reg["teamName"],
        "collegeName": reg.get("collegeName", ""),
        "department": reg.get("department", ""),
        "yearOfStudy": reg.get("yearOfStudy", ""),
        "domain": reg["domain"],
        "teamLeaderName": leader.get("fullName", ""),
        "teamLeaderEmail": leader.get("email", ""),
        "teamLeaderMobile": leader.get("mobile", ""),
        "secondMemberName": second.get("fullName") if reg.get("hasSecondMember") else None,
        "secondMemberEmail": second.get("email") if reg.get("hasSecondMember") else None,
        "secondMemberMobile": second.get("mobile") if reg.get("hasSecondMember") else None,
        "participantCount": reg["participantCount"],
        "registrationStatus": reg_status,
        "checkedIn": is_checked_in,
        "checkedInAt": iso_utc(checked_in_at) if checked_in_at else None,
        "eligible": eligible,
        "eligibilityStatus": eligibility_status,
        "eligibilityMessage": eligibility_message,
    }


def _format_ist_str(val) -> str:
    if isinstance(val, datetime):
        if val.tzinfo is None:
            val = val.replace(tzinfo=timezone.utc)
        return val.astimezone(IST).strftime("%d %b %Y, %I:%M %p IST")
    return str(val or "")


@admin_bp.get("/stats")
@require_admin_auth
def get_stats():
    db = get_db()

    totals = list(
        db["registrations"].aggregate(
            [
                {
                    "$group": {
                        "_id": None,
                        "totalRegistrations": {"$sum": 1},
                        "confirmedRegistrations": {
                            "$sum": {"$cond": [{"$ne": ["$registrationStatus", "Cancelled"]}, 1, 0]}
                        },
                        "totalParticipants": {"$sum": "$participantCount"},
                        "singleMemberTeams": {
                            "$sum": {"$cond": [{"$eq": ["$participantCount", 1]}, 1, 0]}
                        },
                        "twoMemberTeams": {
                            "$sum": {"$cond": [{"$eq": ["$participantCount", 2]}, 1, 0]}
                        },
                    }
                }
            ]
        )
    )
    domain_counts = list(
        db["registrations"].aggregate(
            [
                {
                    "$group": {
                        "_id": "$domain",
                        "count": {"$sum": 1},
                        "participants": {"$sum": "$participantCount"},
                    }
                }
            ]
        )
    )

    checked_in_docs = list(
        db["attendance"].find({}, {"registration": 1, "participantCount": 1})
    )
    checked_in_reg_ids = {d["registration"] for d in checked_in_docs}
    checked_in_teams = len(checked_in_reg_ids)
    checked_in_participants = sum(int(d.get("participantCount") or 1) for d in checked_in_docs)

    email_counts = list(
        db["email_notifications"].aggregate([{"$group": {"_id": "$status", "count": {"$sum": 1}}}])
    )

    t = totals[0] if totals else {
        "totalRegistrations": 0,
        "confirmedRegistrations": 0,
        "totalParticipants": 0,
        "singleMemberTeams": 0,
        "twoMemberTeams": 0,
    }
    total_participants = int(t["totalParticipants"])
    not_checked_in_participants = max(0, total_participants - checked_in_participants)

    domain_lookup = {d["_id"]: d for d in domain_counts}
    domains = [
        {
            "domain": dom,
            "count": (domain_lookup.get(dom) or {}).get("count", 0),
            "participants": (domain_lookup.get(dom) or {}).get("participants", 0),
        }
        for dom in EVENT_CONSTANTS["DOMAINS"]
    ]

    email_map = {"Sent": 0, "Failed": 0, "Skipped": 0, "Pending": 0}
    for row in email_counts:
        email_map[row["_id"]] = row["count"]

    return jsonify(
        {
            "success": True,
            "stats": {
                "totalRegistrations": int(t["totalRegistrations"]),
                "confirmedRegistrations": int(t["confirmedRegistrations"]),
                "totalParticipants": total_participants,
                "singleMemberTeams": int(t["singleMemberTeams"]),
                "twoMemberTeams": int(t["twoMemberTeams"]),
                "checkedInTeams": checked_in_teams,
                "checkedInParticipants": checked_in_participants,
                "notCheckedInParticipants": not_checked_in_participants,
                "domains": domains,
                "emailSummary": email_map,
            },
        }
    )


@admin_bp.get("/registrations")
@require_admin_auth
def list_registrations():
    db = get_db()
    checked_in_ids = [
        d["registration"] for d in db["attendance"].find({}, {"registration": 1})
    ]
    flt = _build_filter(request.args, checked_in_ids=checked_in_ids)

    try:
        page = max(1, int(request.args.get("page", 1)))
    except ValueError:
        page = 1
    try:
        limit = min(100, max(1, int(request.args.get("limit", 25))))
    except ValueError:
        limit = 25
    skip = (page - 1) * limit

    total = db["registrations"].count_documents(flt)
    items = list(
        db["registrations"]
        .find(flt, {"qrTokenPreview": 0})
        .sort("createdAt", DESCENDING)
        .skip(skip)
        .limit(limit)
    )

    reg_oids = [doc["_id"] for doc in items]
    attendances = list(
        db["attendance"].find(
            {"registration": {"$in": reg_oids}},
            {"registration": 1, "checkedInAt": 1, "checkedInByEmail": 1, "method": 1},
        )
    )
    att_by_reg = {str(a["registration"]): a for a in attendances}

    enriched = []
    for doc in items:
        att_doc = att_by_reg.get(str(doc["_id"]))
        sdoc = serialize_doc(doc)
        sdoc["checkedIn"] = bool(att_doc or doc.get("checkedIn"))
        checked_at = att_doc.get("checkedInAt") if att_doc else doc.get("checkedInAt")
        sdoc["checkedInAt"] = iso_utc(checked_at) if checked_at else None
        sdoc["attendance"] = serialize_doc(att_doc)
        sdoc["registrationFee"] = 0
        enriched.append(sdoc)

    pages = max(1, math.ceil(total / limit))
    return jsonify(
        {
            "success": True,
            "items": enriched,
            "pagination": {"page": page, "limit": limit, "total": total, "pages": pages},
        }
    )


@admin_bp.get("/registrations/<id_param>")
@require_admin_auth
def get_registration_detail(id_param: str):
    db = get_db()
    reg = _find_registration(db, id_param)
    if not reg:
        return jsonify({"success": False, "message": "Registration not found."}), 404

    attendance = db["attendance"].find_one({"registration": reg["_id"]})
    emails = list(
        db["email_notifications"].find({"registration": reg["_id"]}).sort("createdAt", DESCENDING)
    )
    sreg = _serialize_registration_with_links(reg, attendance=attendance)

    return jsonify(
        {
            "success": True,
            "registration": sreg,
            "attendance": serialize_doc(attendance),
            "emails": [serialize_doc(e) for e in emails],
        }
    )


@admin_bp.patch("/registrations/<id_param>/status")
@require_admin_auth
@require_roles("super_admin", "admin")
def update_registration_status(id_param: str):
    body = request.get_json(silent=True) or {}
    new_status = str(body.get("registrationStatus") or "").strip()
    if new_status not in {"Confirmed", "Cancelled"}:
        return (
            jsonify(
                {
                    "success": False,
                    "message": "Registration status must be Confirmed or Cancelled.",
                }
            ),
            400,
        )

    db = get_db()
    reg = _find_registration(db, id_param)
    if not reg:
        return jsonify({"success": False, "message": "Registration not found."}), 404

    updated_reg = db["registrations"].find_one_and_update(
        {"_id": reg["_id"]},
        {"$set": {"registrationStatus": new_status, "updatedAt": utc_now()}},
        return_document=ReturnDocument.AFTER,
    )
    if not updated_reg:
        return jsonify({"success": False, "message": "Failed to update registration status."}), 500

    attendance = db["attendance"].find_one({"registration": reg["_id"]})
    return jsonify(
        {
            "success": True,
            "message": f"Registration status updated to {new_status}.",
            "registrationStatus": updated_reg["registrationStatus"],
            "registration": _serialize_registration_with_links(updated_reg, attendance=attendance),
        }
    )


@admin_bp.post("/registrations/<id_param>/resend-email")
@require_admin_auth
def resend_email(id_param: str):
    db = get_db()
    reg = _find_registration(db, id_param)
    if not reg:
        return jsonify({"success": False, "message": "Registration not found."}), 404

    settings = db["settings"].find_one({"key": "global"}) or {}
    env = get_env()
    token = reg.get("qrTokenPreview", "")
    verify_url = f"{env['app_base_url']}/verify/{token}" if token else ""
    result = send_registration_emails(
        db=db,
        registration=reg,
        verify_url=verify_url,
        organizer_email_override=settings.get("organizerNotificationEmail")
        or env["organizer_notification_email"],
        event_overrides={
            "venue": settings.get("venue") or EVENT_CONSTANTS["VENUE"],
            "eventDateLabel": settings.get("eventDateLabel") or EVENT_CONSTANTS["EVENT_DATE_LABEL"],
            "eventTiming": settings.get("eventTiming") or EVENT_CONSTANTS["EVENT_TIMING"],
        },
    )
    return jsonify(
        {
            "success": True,
            "message": "Entry pass email resend completed.",
            "result": {
                "organizer": result["organizer"]["status"],
                "leader": result["leader"]["status"],
                "organizerError": result["organizer"].get("error", ""),
                "leaderError": result["leader"].get("error", ""),
            },
        }
    )


@admin_bp.get("/attendance/lookup")
@require_admin_auth
def lookup_attendance():
    raw = str(request.args.get("identifier") or "").strip()
    if not raw:
        return (
            jsonify(
                {
                    "success": False,
                    "code": "INVALID_QR",
                    "message": "INVALID QR CODE",
                }
            ),
            400,
        )

    db = get_db()
    reg = _resolve_registration_by_identifier(db, raw)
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

    existing = db["attendance"].find_one({"registration": reg["_id"]})
    summary = _build_attendance_summary(reg, existing)
    return jsonify(
        {
            "success": True,
            "message": summary["eligibilityMessage"],
            "registration": summary,
            "attendance": serialize_doc(existing),
        }
    )


@admin_bp.post("/attendance/check-in")
@require_admin_auth
@require_roles("super_admin", "admin", "verifier")
def check_in_attendance():
    body = request.get_json(silent=True) or {}
    raw = str(body.get("identifier") or "").strip()
    method = "qr_scan" if body.get("method") == "qr_scan" else "manual_admin"
    notes = str(body.get("notes") or "").strip()[:300]

    if not raw:
        return jsonify({"success": False, "code": "INVALID_QR", "message": "INVALID QR CODE"}), 400

    db = get_db()
    reg = _resolve_registration_by_identifier(db, raw)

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

    if reg.get("registrationStatus") in {"Cancelled", "Rejected"}:
        summary = _build_attendance_summary(reg, None)
        return (
            jsonify(
                {
                    "success": False,
                    "code": "REGISTRATION_CANCELLED",
                    "message": f"Cannot check in {reg['registrationId']}: registration is {reg.get('registrationStatus')}.",
                    "registration": summary,
                }
            ),
            400,
        )

    existing = db["attendance"].find_one({"registration": reg["_id"]})
    if existing or reg.get("checkedIn"):
        summary = _build_attendance_summary(reg, existing)
        return (
            jsonify(
                {
                    "success": False,
                    "code": "ALREADY_CHECKED_IN",
                    "message": "ALREADY CHECKED IN",
                    "attendance": serialize_doc(existing),
                    "registration": summary,
                }
            ),
            409,
        )

    now = utc_now()
    att_doc = {
        "registration": reg["_id"],
        "registrationId": reg["registrationId"],
        "teamName": reg["teamName"],
        "domain": reg["domain"],
        "participantCount": reg["participantCount"],
        "checkedInAt": now,
        "checkedInBy": parse_object_id(g.admin["id"]),
        "checkedInByEmail": g.admin["email"],
        "method": method,
        "notes": notes,
        "createdAt": now,
        "updatedAt": now,
    }
    try:
        res = db["attendance"].insert_one(att_doc)
        att_doc["_id"] = res.inserted_id
    except DuplicateKeyError:
        existing_after = db["attendance"].find_one({"registration": reg["_id"]})
        summary = _build_attendance_summary(reg, existing_after)
        return (
            jsonify(
                {
                    "success": False,
                    "code": "ALREADY_CHECKED_IN",
                    "message": "ALREADY CHECKED IN",
                    "attendance": serialize_doc(existing_after),
                    "registration": summary,
                }
            ),
            409,
        )

    # Mirror check-in state on registration document for fast queries & export
    db["registrations"].update_one(
        {"_id": reg["_id"]},
        {"$set": {"checkedIn": True, "checkedInAt": now, "updatedAt": now}},
    )
    reg["checkedIn"] = True
    reg["checkedInAt"] = now

    summary = _build_attendance_summary(reg, att_doc)
    return (
        jsonify(
            {
                "success": True,
                "message": f"Check-in confirmed for {reg['teamName']} ({reg['registrationId']})!",
                "attendance": serialize_doc(att_doc),
                "registration": summary,
            }
        ),
        201,
    )


@admin_bp.get("/export/csv")
@require_admin_auth
def export_csv():
    db = get_db()
    checked_in_ids = [d["registration"] for d in db["attendance"].find({}, {"registration": 1})]
    flt = _build_filter(request.args, checked_in_ids=checked_in_ids)
    items = list(db["registrations"].find(flt).sort("createdAt", DESCENDING))
    att_by_reg = {
        str(a["registration"]): a for a in db["attendance"].find({}, {"registration": 1, "checkedInAt": 1})
    }

    headers = [
        "Registration ID",
        "Team Name",
        "Domain",
        "College",
        "College Category",
        "Department",
        "Year",
        "Leader Name",
        "Leader Email",
        "Leader Mobile",
        "Leader College ID",
        "Second Member Name",
        "Second Member Email",
        "Second Member Mobile",
        "Second Member College ID",
        "Participants",
        "Registration Fee",
        "Registration Status",
        "Check-In Status",
        "Checked In At",
        "Organizer Email Status",
        "Participant Email Status",
        "Registered At",
    ]
    lines = [",".join(escape_csv_cell(h) for h in headers)]
    for r in items:
        leader = r.get("teamLeader") or {}
        second = r.get("secondMember") or {}
        eds = r.get("emailDeliveryStatus") or {}
        att = att_by_reg.get(str(r["_id"]))
        is_ci = bool(att or r.get("checkedIn"))
        ci_at = att.get("checkedInAt") if att else r.get("checkedInAt")
        row = [
            r.get("registrationId"),
            r.get("teamName"),
            r.get("domain"),
            r.get("collegeName"),
            r.get("collegeCategory"),
            r.get("department"),
            r.get("yearOfStudy"),
            leader.get("fullName"),
            leader.get("email"),
            leader.get("mobile"),
            leader.get("collegeId", ""),
            second.get("fullName", ""),
            second.get("email", ""),
            second.get("mobile", ""),
            second.get("collegeId", ""),
            r.get("participantCount"),
            "FREE",
            r.get("registrationStatus") or "Confirmed",
            "Checked In" if is_ci else "Not Checked In",
            iso_utc(ci_at) if ci_at else "",
            (eds.get("organizer") or {}).get("status", ""),
            (eds.get("leader") or {}).get("status", ""),
            iso_utc(r.get("createdAt")) or "",
        ]
        lines.append(",".join(escape_csv_cell(c) for c in row))

    csv_body = "\r\n".join(lines)
    return Response(
        csv_body,
        mimetype="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="MIC-HACKSTORM-2027-Registrations.csv"'},
    )


@admin_bp.get("/export/excel")
@require_admin_auth
def export_excel():
    db = get_db()
    checked_in_ids = [d["registration"] for d in db["attendance"].find({}, {"registration": 1})]
    flt = _build_filter(request.args, checked_in_ids=checked_in_ids)
    items = list(db["registrations"].find(flt).sort("createdAt", DESCENDING))
    att_by_reg = {
        str(a["registration"]): a for a in db["attendance"].find({}, {"registration": 1, "checkedInAt": 1})
    }

    wb = Workbook()
    ws = wb.active
    ws.title = "Registrations"

    headers = [
        "Registration ID",
        "Team Name",
        "Domain",
        "College",
        "Category",
        "Department",
        "Year",
        "Leader Name",
        "Leader Email",
        "Leader Mobile",
        "Leader College ID",
        "Second Member Name",
        "Second Member Email",
        "Second Member Mobile",
        "Participants",
        "Fee",
        "Reg Status",
        "Check-In Status",
        "Checked In At",
        "Email Status",
        "Registered At",
    ]
    ws.append(headers)
    header_fill = PatternFill(start_color="07122E", end_color="07122E", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font

    for r in items:
        leader = r.get("teamLeader") or {}
        second = r.get("secondMember") or {}
        eds = r.get("emailDeliveryStatus") or {}
        att = att_by_reg.get(str(r["_id"]))
        is_ci = bool(att or r.get("checkedIn"))
        ci_at = att.get("checkedInAt") if att else r.get("checkedInAt")
        ws.append(
            [
                r.get("registrationId", ""),
                r.get("teamName", ""),
                r.get("domain", ""),
                r.get("collegeName", ""),
                r.get("collegeCategory", ""),
                r.get("department", ""),
                r.get("yearOfStudy", ""),
                leader.get("fullName", ""),
                leader.get("email", ""),
                leader.get("mobile", ""),
                leader.get("collegeId", ""),
                second.get("fullName", ""),
                second.get("email", ""),
                second.get("mobile", ""),
                r.get("participantCount", ""),
                "FREE",
                r.get("registrationStatus") or "Confirmed",
                "Checked In" if is_ci else "Not Checked In",
                _format_ist_str(ci_at) if ci_at else "",
                (eds.get("leader") or {}).get("status", "Pending"),
                _format_ist_str(r.get("createdAt")),
            ]
        )

    widths = [20, 22, 22, 30, 15, 16, 12, 22, 26, 16, 18, 22, 26, 16, 12, 10, 14, 16, 22, 14, 22]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[ws.cell(row=1, column=i).column_letter].width = w

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return send_file(
        buf,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment=True,
        download_name="MIC-HACKSTORM-2027-Registrations.xlsx",
    )


@admin_bp.get("/settings")
@require_admin_auth
def get_settings():
    db = get_db()
    settings = db["settings"].find_one({"key": "global"})
    if not settings:
        env = get_env()
        settings = {
            "registrationDeadlineIso": EVENT_CONSTANTS["REGISTRATION_DEADLINE_ISO"],
            "registrationDeadlineLabel": EVENT_CONSTANTS["REGISTRATION_DEADLINE_LABEL"],
            "eventDateLabel": EVENT_CONSTANTS["EVENT_DATE_LABEL"],
            "eventTiming": EVENT_CONSTANTS["EVENT_TIMING"],
            "venue": EVENT_CONSTANTS["VENUE"],
            "organizerNotificationEmail": env["organizer_notification_email"],
            "registrationsOpen": True,
        }
    return jsonify({"success": True, "settings": serialize_doc(settings)})


@admin_bp.put("/settings")
@require_admin_auth
@require_roles("super_admin", "admin")
def update_settings():
    body = request.get_json(silent=True)
    ok, result = validate_settings_payload(body)
    if not ok:
        return jsonify({"success": False, "message": result}), 400

    update = result
    now = utc_now()
    update["updatedByEmail"] = g.admin["email"]
    update["updatedAt"] = now

    db = get_db()
    db["settings"].update_one(
        {"key": "global"},
        {"$set": update, "$setOnInsert": {"key": "global", "createdAt": now}},
        upsert=True,
    )
    saved = db["settings"].find_one({"key": "global"})
    return jsonify(
        {"success": True, "message": "Settings saved successfully.", "settings": serialize_doc(saved)}
    )


@admin_bp.get("/email-logs")
@require_admin_auth
def get_email_logs():
    db = get_db()
    logs = list(db["email_notifications"].find({}).sort("createdAt", DESCENDING).limit(100))
    return jsonify({"success": True, "logs": [serialize_doc(l) for l in logs]})
