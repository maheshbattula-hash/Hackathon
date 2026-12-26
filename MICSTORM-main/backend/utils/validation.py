import re
from backend.config.settings import EVENT_CONSTANTS
from backend.utils.security import sanitize_text

EMAIL_RX = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")
INDIAN_MOBILE_RX = re.compile(r"^(?:\+?91[\s-]?)?[6-9]\d{9}$")
VALID_YEARS = {"1st Year", "2nd Year", "3rd Year", "4th Year", "PG / Other"}
VALID_COLLEGE_CATEGORIES = {"MIC College", "Other College"}


def normalize_phone(value: object) -> str:
    digits = re.sub(r"\D", "", str(value or ""))
    if len(digits) == 12 and digits.startswith("91"):
        return digits[2:]
    return digits


def _parse_bool(value: object) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in {"true", "1", "yes"}
    return False


def _validate_member(raw: object, prefix: str, errors: list[dict]) -> dict | None:
    if not isinstance(raw, dict):
        errors.append({"field": prefix, "message": f"{prefix} details are required."})
        return None

    full_name = sanitize_text(raw.get("fullName"), 100)
    email = str(raw.get("email") or "").strip().lower()[:160]
    mobile_raw = sanitize_text(raw.get("mobile"), 20)
    college_id = sanitize_text(raw.get("collegeId"), 60)

    if len(full_name) < 2:
        errors.append({"field": f"{prefix}.fullName", "message": "Full Name must be at least 2 characters."})
    if not EMAIL_RX.match(email):
        errors.append({"field": f"{prefix}.email", "message": "Please provide a valid email address."})
    if not INDIAN_MOBILE_RX.match(mobile_raw):
        errors.append(
            {"field": f"{prefix}.mobile", "message": "Enter a valid 10-digit Indian mobile number."}
        )

    return {
        "fullName": full_name,
        "email": email,
        "mobile": normalize_phone(mobile_raw),
        "collegeId": college_id,
    }


def validate_registration_payload(raw_payload: object) -> tuple[bool, dict | list[dict]]:
    if not isinstance(raw_payload, dict):
        return False, [{"field": "payload", "message": "Invalid registration payload."}]

    errors: list[dict] = []

    team_name = sanitize_text(raw_payload.get("teamName"), 80)
    college_name = sanitize_text(raw_payload.get("collegeName"), 150)
    college_category = str(raw_payload.get("collegeCategory") or "").strip()
    department = sanitize_text(raw_payload.get("department"), 100)
    year_of_study = str(raw_payload.get("yearOfStudy") or "").strip()
    domain = str(raw_payload.get("domain") or "").strip()

    if len(team_name) < 2:
        errors.append({"field": "teamName", "message": "Team Name must be at least 2 characters."})
    if len(college_name) < 2:
        errors.append(
            {"field": "collegeName", "message": "College / Institution Name must be at least 2 characters."}
        )
    if college_category not in VALID_COLLEGE_CATEGORIES:
        errors.append(
            {
                "field": "collegeCategory",
                "message": "College category must be MIC College or Other College.",
            }
        )
    if len(department) < 2:
        errors.append(
            {"field": "department", "message": "Department / Branch must be at least 2 characters."}
        )
    if year_of_study not in VALID_YEARS:
        errors.append({"field": "yearOfStudy", "message": "Please select a valid Year of Study."})
    if domain not in EVENT_CONSTANTS["DOMAINS"]:
        errors.append(
            {"field": "domain", "message": "Please select one of the 4 official hackathon domains."}
        )

    leader = _validate_member(raw_payload.get("teamLeader"), "teamLeader", errors)

    has_second = _parse_bool(raw_payload.get("hasSecondMember"))
    second_member = None
    if has_second:
        second_member = _validate_member(raw_payload.get("secondMember"), "secondMember", errors)
        if leader and second_member and leader["email"] and second_member["email"] == leader["email"]:
            errors.append(
                {
                    "field": "secondMember.email",
                    "message": "Second member email must be different from the team leader email.",
                }
            )

    if errors:
        return False, errors

    participant_count = 2 if has_second else 1

    return True, {
        "teamName": team_name,
        "collegeName": college_name,
        "collegeCategory": college_category,
        "department": department,
        "yearOfStudy": year_of_study,
        "domain": domain,
        "teamLeader": leader,
        "hasSecondMember": has_second,
        "secondMember": second_member,
        "participantCount": participant_count,
        "registrationFee": 0,
        "currency": EVENT_CONSTANTS["CURRENCY"],
    }


def validate_settings_payload(raw: object) -> tuple[bool, dict | str]:
    if not isinstance(raw, dict):
        return False, "Invalid settings payload."

    update: dict = {}
    str_limits = {
        "registrationDeadlineIso": 50,
        "registrationDeadlineLabel": 80,
        "eventDateLabel": 80,
        "eventTiming": 80,
        "venue": 300,
    }
    for key, max_len in str_limits.items():
        if key in raw and raw[key] is not None:
            update[key] = sanitize_text(raw[key], max_len)

    if "organizerNotificationEmail" in raw:
        email = str(raw.get("organizerNotificationEmail") or "").strip().lower()
        if email and not EMAIL_RX.match(email):
            return False, "Organizer notification email must be a valid email address."
        update["organizerNotificationEmail"] = email

    if "registrationsOpen" in raw:
        update["registrationsOpen"] = bool(raw["registrationsOpen"])

    return True, update
