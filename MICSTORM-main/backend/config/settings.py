import os
from pathlib import Path
from dotenv import load_dotenv

# Load root .env if present (no-op on Vercel where env vars are injected)
ROOT_DIR = Path(__file__).resolve().parents[2]
load_dotenv(ROOT_DIR / ".env")
load_dotenv()

IS_PRODUCTION = (
    os.getenv("NODE_ENV", "").lower() == "production"
    or os.getenv("FLASK_ENV", "").lower() == "production"
    or bool(os.getenv("VERCEL"))
)

EVENT_CONSTANTS = {
    "EVENT_NAME": "MIC HACKSTORM 2027",
    "MAIN_TAGLINE": "CREATE WITHOUT LIMITS",
    "SECONDARY_TAGLINE": "THINK • BUILD • TRANSFORM",
    "COLLEGE": "DVR & Dr. HS MIC College of Technology",
    "PARTNER": "DEVNOVATE",
    "VENUE": "DVR & Dr. HS MIC College of Technology, Kanchikacherla, NTR District, Andhra Pradesh – 521180",
    "VENUE_SHORT": "DVR & Dr. HS MIC College of Technology, Kanchikacherla",
    "VENUE_MAP_URL": "https://maps.app.goo.gl/hbd56yYG1p7coHQE9",
    "REGISTRATION_DEADLINE_ISO": "2027-01-20T23:59:59+05:30",
    "REGISTRATION_DEADLINE_LABEL": "January 20, 2027",
    "EVENT_DATE_LABEL": "Announcing Soon",
    "EVENT_TIMING": "9:00 AM – 4:00 PM",
    "DURATION_HOURS": 6,
    "MAX_TEAM_SIZE": 2,
    "FEE_PER_PERSON": 0,
    "CURRENCY": "INR",
    "OUTSIDERS_ALLOWED": True,
    "DOMAINS": ["AI / ML", "Cybersecurity", "Blockchain", "Emerging Technologies"],
    "COORDINATORS": [
        {"name": "B. Mahesh", "phone": "8341457479"},
        {"name": "B. Pavan", "phone": "9347805071"},
    ],
    "ORGANIZER_EMAIL_DEFAULT": "chodisettiakshitha@gmail.com",
}


def _as_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


def get_env() -> dict:
    vercel_url = os.getenv("VERCEL_URL", "").strip()
    default_base = f"https://{vercel_url}" if vercel_url else "http://localhost:5174"
    raw_origins = os.getenv(
        "CORS_ORIGINS", "http://localhost:5174,http://localhost:5173,http://localhost:3000"
    )
    cors_origins = [o.strip() for o in raw_origins.split(",") if o.strip()]

    jwt_secret = os.getenv("JWT_SECRET", "").strip()
    qr_secret = os.getenv("QR_TOKEN_SECRET", "").strip()

    # Never fall back to hardcoded secrets in production
    if not IS_PRODUCTION:
        if not jwt_secret:
            jwt_secret = "dev-only-jwt-secret-change-in-production-32chars"
        if not qr_secret:
            qr_secret = "dev-only-qr-secret-change-in-production-32chars"

    return {
        "env_name": os.getenv("FLASK_ENV") or os.getenv("NODE_ENV") or "development",
        "is_production": IS_PRODUCTION,
        "is_vercel": bool(os.getenv("VERCEL")),
        "port": int(os.getenv("PORT", "5000")),
        "app_base_url": os.getenv("APP_BASE_URL", default_base).rstrip("/"),
        "cors_origins": cors_origins,
        "mongodb_uri": os.getenv("MONGODB_URI", "").strip(),
        "mongodb_db_name": os.getenv("MONGODB_DB_NAME", "").strip(),
        "jwt_secret": jwt_secret,
        "qr_token_secret": qr_secret,
        "admin_setup_key": os.getenv("ADMIN_SETUP_KEY", "").strip(),
        "organizer_notification_email": (
            os.getenv("ORGANIZER_NOTIFICATION_EMAIL", "").strip()
            or EVENT_CONSTANTS["ORGANIZER_EMAIL_DEFAULT"]
        ),
        "email_provider": (os.getenv("EMAIL_PROVIDER", "smtp") or "smtp").strip().lower(),
        "smtp_host": os.getenv("SMTP_HOST", "").strip(),
        "smtp_port": int(os.getenv("SMTP_PORT", "465")),
        "smtp_secure": _as_bool(os.getenv("SMTP_SECURE"), True),
        "smtp_user": os.getenv("SMTP_USER", "").strip(),
        "smtp_pass": os.getenv("SMTP_PASS", "").strip(),
        "smtp_from_name": os.getenv("SMTP_FROM_NAME", EVENT_CONSTANTS["EVENT_NAME"]).strip(),
        "smtp_from_email": (
            os.getenv("SMTP_FROM_EMAIL", "").strip() or os.getenv("SMTP_USER", "").strip()
        ),
        "resend_api_key": os.getenv("RESEND_API_KEY", "").strip(),
    }


def missing_production_secrets() -> list[str]:
    env = get_env()
    missing = []
    if env["is_production"]:
        if not env["jwt_secret"] or len(env["jwt_secret"]) < 24:
            missing.append("JWT_SECRET")
        if not env["qr_token_secret"] or len(env["qr_token_secret"]) < 24:
            missing.append("QR_TOKEN_SECRET")
        if not env["mongodb_uri"]:
            missing.append("MONGODB_URI")
    return missing
