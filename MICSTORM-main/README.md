# MIC HACKSTORM 2027 — Free Hackathon Registration & QR Digital Entry Pass Platform

**CREATE WITHOUT LIMITS • THINK • BUILD • TRANSFORM**

Organized by **DVR & Dr. HS MIC College of Technology** in association with **DEVNOVATE**.

---

## Key Features

- **100% Free Registration** — No payment gateway, no UTR, no screenshot upload.
- **Automatic Unique QR Code** — Non-PII HMAC-signed verification token bound to each Registration ID.
- **Digital Entry Pass (PDF + Web + PNG QR)** — Downloadable high-resolution PDF ticket and crisp QR code.
- **Automatic Email Delivery** — Sends confirmation emails with attached PDF Digital Entry Pass & PNG QR code via SMTP (SSL/STARTTLS) or Resend API, with MongoDB audit logs and retry button if delivery fails.
- **Mobile QR Scanner & Check-In** — Admin-only rear-camera QR scanner (`Scan QR`), image upload fallback, participant lookup showing full details (`VALID ENTRY – REGISTRATION VERIFIED`, `ALREADY CHECKED IN`, `INVALID QR CODE`), and atomic duplicate check-in prevention.
- **Admin Dashboard** — Registration, confirmation, participant, check-in, and email delivery analytics; search by name, Registration ID, email, or mobile number; filters; resend entry pass emails; CSV/Excel exports.

## Architecture

- **Frontend:** React 18 + Vite 6 + Tailwind CSS (`client/`)
- **Backend:** Python Flask 3 + PyMongo + Pillow (`backend/`)
- **Database:** MongoDB Atlas (`pymongo` + `dnspython` + `certifi`)

## Local Development

```bash
# 1. Install frontend dependencies
npm install --include=dev

# 2. Install Python dependencies
python -m pip install -r requirements.txt

# 3. Configure environment
cp .env.example .env

# 4. Seed initial admin user
python -m backend.seed_admin

# 5. Run tests
python -m unittest backend.tests.test_api -v

# 6. Run backend + frontend together
npm run dev
```

## Required Production Environment Variables (Render)

| Variable | Notes |
| --- | --- |
| `FLASK_ENV` / `NODE_ENV` | `production` |
| `APP_BASE_URL` | `https://hackathon-kfd3.onrender.com` |
| `CORS_ORIGINS` | `https://hackathon-kfd3.onrender.com` |
| `MONGODB_URI` | MongoDB Atlas SRV URI |
| `MONGODB_DB_NAME` | `micstorm2027_platform` |
| `JWT_SECRET` | Random 64-char hex string |
| `QR_TOKEN_SECRET` | Separate random 64-char hex string |
| `ORGANIZER_NOTIFICATION_EMAIL` | Organizer notification recipient email |
| `EMAIL_PROVIDER` | `smtp` or `resend` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_NAME`, `SMTP_FROM_EMAIL` | For SMTP (e.g. Gmail App Password) |
| `RESEND_API_KEY` | Alternative if `EMAIL_PROVIDER=resend` |
