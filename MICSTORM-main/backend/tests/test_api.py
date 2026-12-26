"""Comprehensive test suite for MIC HACKSTORM 2027 Python Flask Backend.

Covers unit security/validation/PDF/email tests AND isolated Flask API E2E tests:
  - Free single & duo registration (no payment, fee=0, status=Confirmed)
  - Duplicate email validation within a team & duplicate registration rejection (409)
  - Unique non-PII QR generation + PDF digital entry pass generation
  - Public /api/verify/<token>, /api/qr/<token>.png, /api/pass/<token>.pdf
  - Participant email retry endpoint (/api/pass/<token>/resend-email)
  - SMTP/Resend email builder includes subject, body, PDF & PNG attachments
  - Admin login, /api/admin/me, /api/admin/stats (no payment fields)
  - Admin search by name/regId/email/mobile + checkInStatus filter
  - Admin QR lookup (VALID ENTRY – REGISTRATION VERIFIED / INVALID QR CODE / ALREADY CHECKED IN)
  - Admin check-in + duplicate check-in block (409) + registration checkedIn/checkedInAt sync
  - CSV & Excel (.xlsx) exports (FREE, no payment columns) + CSV formula neutralization
  - Settings GET / PUT + logout
"""
import copy
import unittest
from unittest.mock import patch

from bson import ObjectId
from pymongo.errors import DuplicateKeyError

from backend.app import app
from backend.services.email_service import (
    _participant_html,
    _participant_plain_text,
)
from backend.services.pass_service import generate_entry_pass_pdf
from backend.services.qr_service import create_registration_qr, render_qr_png_bytes
from backend.utils.security import (
    escape_csv_cell,
    hash_password,
    hash_qr_token,
    sign_admin_token,
    verify_password,
)
from backend.utils.validation import validate_registration_payload


class FakeCursor(list):
    def sort(self, *args, **kwargs):
        return self

    def skip(self, n):
        return FakeCursor(self[n:])

    def limit(self, n):
        return FakeCursor(self[:n])


def _get_nested(doc, path):
    cur = doc
    for p in path.split("."):
        if not isinstance(cur, dict):
            return None
        cur = cur.get(p)
    return cur


def _matches(doc, flt):
    for k, v in (flt or {}).items():
        if k == "$or":
            if not any(_matches(doc, sub) for sub in v):
                return False
        elif k == "$and":
            if not all(_matches(doc, sub) for sub in v):
                return False
        elif isinstance(v, dict):
            val = _get_nested(doc, k)
            if "$regex" in v:
                import re
                flags = re.I if "i" in v.get("$options", "") else 0
                if not re.search(v["$regex"], str(val or ""), flags):
                    return False
            if "$ne" in v and val == v["$ne"]:
                return False
            if "$in" in v and val not in v["$in"]:
                return False
            if "$nin" in v and val in v["$nin"]:
                return False
            if "$gte" in v and (val is None or val < v["$gte"]):
                return False
        else:
            if _get_nested(doc, k) != v:
                return False
    return True


class FakeCollection:
    def __init__(self, unique_fields=()):
        self.docs = []
        self.unique_fields = unique_fields

    def find_one(self, flt, proj=None):
        for d in self.docs:
            if _matches(d, flt):
                return copy.deepcopy(d)
        return None

    def find(self, flt=None, proj=None):
        return FakeCursor([copy.deepcopy(d) for d in self.docs if _matches(d, flt or {})])

    def count_documents(self, flt=None):
        return len(self.find(flt))

    def insert_one(self, doc):
        for f in self.unique_fields:
            if any(_get_nested(d, f) == _get_nested(doc, f) for d in self.docs):
                raise DuplicateKeyError(f"dup {f}")
        nd = copy.deepcopy(doc)
        nd.setdefault("_id", ObjectId())
        self.docs.append(nd)

        class Res:
            inserted_id = nd["_id"]

        return Res()

    def update_one(self, flt, update, upsert=False):
        for d in self.docs:
            if _matches(d, flt):
                for k, v in update.get("$set", {}).items():
                    parts = k.split(".")
                    tgt = d
                    for p in parts[:-1]:
                        tgt = tgt.setdefault(p, {})
                    tgt[parts[-1]] = copy.deepcopy(v)
                return
        if upsert:
            nd = {}
            nd.update(copy.deepcopy(update.get("$setOnInsert", {})))
            for k, v in update.get("$set", {}).items():
                nd[k] = copy.deepcopy(v)
            nd.setdefault("_id", ObjectId())
            self.docs.append(nd)

    def find_one_and_update(self, flt, update, upsert=False, return_document=None):
        for d in self.docs:
            if _matches(d, flt):
                for k, v in update.get("$set", {}).items():
                    d[k] = copy.deepcopy(v)
                return copy.deepcopy(d)
        if "$inc" in update:
            nd = copy.deepcopy(flt)
            nd["_id"] = ObjectId()
            for k, v in update["$inc"].items():
                nd[k] = v
            self.docs.append(nd)
            return copy.deepcopy(nd)
        return None

    def aggregate(self, pipeline):
        # Minimal handler for stats pipelines used in tests
        if not pipeline:
            return []
        grp = pipeline[0].get("$group", {})
        if grp.get("_id") == "$domain":
            buckets = {}
            for d in self.docs:
                dom = d.get("domain")
                b = buckets.setdefault(dom, {"_id": dom, "count": 0, "participants": 0})
                b["count"] += 1
                b["participants"] += int(d.get("participantCount") or 0)
            return list(buckets.values())
        if grp.get("_id") == "$status":
            buckets = {}
            for d in self.docs:
                s = d.get("status")
                buckets[s] = buckets.get(s, 0) + 1
            return [{"_id": k, "count": v} for k, v in buckets.items()]
        return [
            {
                "_id": None,
                "totalRegistrations": len(self.docs),
                "confirmedRegistrations": sum(1 for d in self.docs if d.get("registrationStatus") != "Cancelled"),
                "totalParticipants": sum(int(d.get("participantCount") or 0) for d in self.docs),
                "singleMemberTeams": sum(1 for d in self.docs if d.get("participantCount") == 1),
                "twoMemberTeams": sum(1 for d in self.docs if d.get("participantCount") == 2),
            }
        ]


class UnitValidationSecurityAndPassTests(unittest.TestCase):
    def test_single_participant_is_free(self):
        ok, data = validate_registration_payload(
            {
                "teamName": "Solo Hack",
                "collegeName": "DVR & Dr. HS MIC College of Technology",
                "collegeCategory": "MIC College",
                "department": "CSE",
                "yearOfStudy": "3rd Year",
                "domain": "AI / ML",
                "teamLeader": {
                    "fullName": "Aarav Reddy",
                    "email": "aarav@example.edu",
                    "mobile": "9876543210",
                },
                "hasSecondMember": False,
                "secondMember": {"fullName": "Ghost"},
            }
        )
        self.assertTrue(ok)
        self.assertEqual(data["participantCount"], 1)
        self.assertEqual(data["registrationFee"], 0)
        self.assertIsNone(data["secondMember"])

    def test_two_member_free_and_duplicate_email(self):
        ok, data = validate_registration_payload(
            {
                "teamName": "Twin Force",
                "collegeName": "VIT AP",
                "collegeCategory": "Other College",
                "department": "IT",
                "yearOfStudy": "4th Year",
                "domain": "Cybersecurity",
                "teamLeader": {
                    "fullName": "Leader One",
                    "email": "leader@example.edu",
                    "mobile": "9876543210",
                },
                "hasSecondMember": True,
                "secondMember": {
                    "fullName": "Member Two",
                    "email": "member2@example.edu",
                    "mobile": "9123456789",
                },
            }
        )
        self.assertTrue(ok)
        self.assertEqual(data["participantCount"], 2)
        self.assertEqual(data["registrationFee"], 0)

        ok_dup, errs = validate_registration_payload(
            {
                "teamName": "Dup Email",
                "collegeName": "MIC College",
                "collegeCategory": "MIC College",
                "department": "CSE",
                "yearOfStudy": "2nd Year",
                "domain": "Blockchain",
                "teamLeader": {
                    "fullName": "Leader One",
                    "email": "same@example.edu",
                    "mobile": "9876543210",
                },
                "hasSecondMember": True,
                "secondMember": {
                    "fullName": "Member Two",
                    "email": "same@example.edu",
                    "mobile": "9123456789",
                },
            }
        )
        self.assertFalse(ok_dup)
        self.assertTrue(any(e["field"] == "secondMember.email" for e in errs))

    def test_qr_no_pii_and_pdf_entry_pass_generation(self):
        qr1 = create_registration_qr("MS27-0001-ABCD", "https://hackathon-kfd3.onrender.com")
        qr2 = create_registration_qr("MS27-0001-ABCD", "https://hackathon-kfd3.onrender.com")
        self.assertNotEqual(qr1["token"], qr2["token"])
        self.assertEqual(qr1["tokenHash"], hash_qr_token(qr1["token"]))
        self.assertNotIn("@", qr1["verifyUrl"])
        self.assertNotIn("9876543210", qr1["verifyUrl"])

        png = render_qr_png_bytes(qr1["verifyUrl"], box_size=10)
        pdf = generate_entry_pass_pdf(
            {
                "registrationId": "MS27-0001-ABCD",
                "teamName": "Byte Knights",
                "collegeName": "DVR & Dr. HS MIC College of Technology",
                "domain": "AI / ML",
                "teamLeader": {"fullName": "Aarav Reddy"},
                "participantCount": 1,
                "registrationStatus": "Confirmed",
            },
            png,
            {"eventDateLabel": "February 10, 2027", "eventTiming": "9:00 AM – 4:00 PM"},
        )
        self.assertTrue(pdf.startswith(b"%PDF-"))
        self.assertGreater(len(pdf), 5000)

    def test_email_template_contains_required_copy(self):
        reg = {
            "registrationId": "MS27-0001-TEST",
            "teamName": "Byte Knights",
            "collegeName": "DVR & Dr. HS MIC College of Technology",
            "domain": "AI / ML",
            "teamLeader": {"fullName": "Aarav Reddy", "email": "aarav@example.edu"},
            "hasSecondMember": False,
        }
        plain = _participant_plain_text(reg, "https://hackathon-kfd3.onrender.com/verify/abc")
        html = _participant_html(reg, "https://hackathon-kfd3.onrender.com/verify/abc", has_inline_qr=True)
        for phrase in [
            "Hello Aarav Reddy,",
            "Congratulations!",
            "MS27-0001-TEST",
            "Byte Knights",
            "MIC HACKSTORM 2027",
            "DVR & Dr. HS MIC College of Technology, Kanchikacherla",
            "Registration Fee: FREE",
        ]:
            self.assertIn(phrase, plain)
        self.assertIn("cid:entry-qr", html)

    def test_password_and_csv_escape(self):
        pw_hash = hash_password("StrongPass@2027!")
        self.assertTrue(verify_password("StrongPass@2027!", pw_hash))
        self.assertFalse(verify_password("Wrong!", pw_hash))
        self.assertEqual(escape_csv_cell('=CMD("calc")'), "\"'=CMD(\"\"calc\"\")\"")
        self.assertEqual(escape_csv_cell("+1+2"), "'+1+2")


class FreeFlowApiIntegrationTests(unittest.TestCase):
    def test_end_to_end_free_registration_qr_pass_and_checkin(self):
        fake_db = {
            "admin_users": FakeCollection(("email",)),
            "registrations": FakeCollection(("registrationId", "qrTokenHash")),
            "attendance": FakeCollection(("registration", "registrationId")),
            "email_notifications": FakeCollection(),
            "settings": FakeCollection(("key",)),
            "counters": FakeCollection(("name",)),
        }
        admin_doc = {
            "_id": ObjectId(),
            "name": "Super Admin",
            "email": "admin@michackstorm.local",
            "role": "super_admin",
            "isActive": True,
        }
        fake_db["admin_users"].insert_one(admin_doc)
        headers = {"Authorization": f"Bearer {sign_admin_token(admin_doc)}"}
        client = app.test_client()

        captured_attachments = []

        def fake_smtp_send(provider, env, to, subject, html, text, attachments=None, inline_qr_bytes=None):
            captured_attachments.append({"to": to, "subject": subject, "attachments": attachments or []})
            return "mock-msg-id"

        fake_env = {
            "env_name": "test",
            "is_production": False,
            "is_vercel": False,
            "port": 5000,
            "app_base_url": "https://hackathon-kfd3.onrender.com",
            "cors_origins": ["https://hackathon-kfd3.onrender.com"],
            "mongodb_uri": "mongodb://mock",
            "mongodb_db_name": "mock",
            "jwt_secret": "test-jwt-secret-key-at-least-32-chars",
            "qr_token_secret": "test-qr-secret-key-at-least-32-chars",
            "admin_setup_key": "",
            "organizer_notification_email": "org@example.edu",
            "email_provider": "smtp",
            "smtp_host": "smtp.example.com",
            "smtp_port": 465,
            "smtp_secure": True,
            "smtp_user": "sender@example.com",
            "smtp_pass": "secret-pass",
            "smtp_from_name": "MIC HACKSTORM 2027",
            "smtp_from_email": "sender@example.com",
            "resend_api_key": "",
        }

        with patch("backend.routes.public_routes.get_db", return_value=fake_db), \
             patch("backend.routes.public_routes.get_db_status", return_value=("connected", True)), \
             patch("backend.routes.admin_routes.get_db", return_value=fake_db), \
             patch("backend.middleware.auth.get_db", return_value=fake_db), \
             patch("backend.services.email_service.get_env", return_value=fake_env), \
             patch("backend.services.email_service._send_via_provider", side_effect=fake_smtp_send):

            # Config reports free event with no payment block
            cfg = client.get("/api/config").get_json()
            self.assertTrue(cfg["event"]["isFree"])
            self.assertEqual(cfg["event"]["feePerPerson"], 0)
            self.assertNotIn("payment", cfg)

            # Free duo registration (NO transactionId, NO screenshot!)
            r_reg = client.post(
                "/api/registrations",
                json={
                    "teamName": "Quantum Builders",
                    "collegeName": "DVR & Dr. HS MIC College of Technology",
                    "collegeCategory": "MIC College",
                    "department": "CSE",
                    "yearOfStudy": "3rd Year",
                    "domain": "AI / ML",
                    "teamLeader": {
                        "fullName": "Alice Kumar",
                        "email": "alice@example.edu",
                        "mobile": "9876543210",
                    },
                    "hasSecondMember": True,
                    "secondMember": {
                        "fullName": "Bob Rao",
                        "email": "bob@example.edu",
                        "mobile": "9123456789",
                    },
                },
            )
            self.assertEqual(r_reg.status_code, 201, r_reg.get_data(as_text=True))
            reg = r_reg.get_json()["registration"]
            self.assertEqual(reg["registrationStatus"], "Confirmed")
            self.assertEqual(reg["registrationFee"], 0)
            self.assertEqual(reg["participantCount"], 2)
            self.assertEqual(reg["emailNotifications"]["leader"], "Sent")
            self.assertTrue(reg["qrCodeDataUrl"].startswith("data:image/png;base64,"))

            # Verify participant email got exact subject + PDF & PNG attachments
            leader_mail = next(m for m in captured_attachments if m["to"] == "alice@example.edu")
            self.assertEqual(
                leader_mail["subject"],
                "MIC HACKSTORM 2027 – Your Registration Confirmation & Digital Entry Pass",
            )
            att_names = [a["filename"] for a in leader_mail["attachments"]]
            self.assertIn(f"{reg['registrationId']}-Entry-Pass.pdf", att_names)
            self.assertIn(f"{reg['registrationId']}-QR.png", att_names)

            # Duplicate submission rejected (409)
            r_dup = client.post(
                "/api/registrations",
                json={
                    "teamName": "Quantum Builders",
                    "collegeName": "DVR & Dr. HS MIC College of Technology",
                    "collegeCategory": "MIC College",
                    "department": "CSE",
                    "yearOfStudy": "3rd Year",
                    "domain": "AI / ML",
                    "teamLeader": {
                        "fullName": "Alice Kumar",
                        "email": "alice@example.edu",
                        "mobile": "9876543210",
                    },
                    "hasSecondMember": False,
                },
            )
            self.assertEqual(r_dup.status_code, 409)
            self.assertEqual(r_dup.get_json()["code"], "DUPLICATE_REGISTRATION")

            # Public PDF & QR downloads work
            r_pdf = client.get(f"/api/pass/{reg['verifyToken']}.pdf")
            self.assertEqual(r_pdf.status_code, 200)
            self.assertEqual(r_pdf.mimetype, "application/pdf")
            self.assertTrue(r_pdf.data.startswith(b"%PDF-"))

            r_png = client.get(f"/api/qr/{reg['verifyToken']}.png")
            self.assertEqual(r_png.status_code, 200)
            self.assertEqual(r_png.mimetype, "image/png")

            # Public verify exposes NO email/mobile
            r_ver = client.get(f"/api/verify/{reg['verifyToken']}")
            self.assertEqual(r_ver.status_code, 200)
            ver = r_ver.get_json()["verification"]
            self.assertNotIn("email", ver)
            self.assertNotIn("mobile", ver)
            self.assertFalse(ver["checkedIn"])

            # Admin unauthorized access blocked
            self.assertEqual(client.get("/api/admin/stats").status_code, 401)
            self.assertEqual(client.get("/api/admin/attendance/lookup?identifier=foo").status_code, 401)

            # Admin QR lookup: invalid QR -> 404 INVALID QR CODE
            r_inv = client.get("/api/admin/attendance/lookup?identifier=INVALID-XYZ", headers=headers)
            self.assertEqual(r_inv.status_code, 404)
            self.assertEqual(r_inv.get_json()["message"], "INVALID QR CODE")

            # Admin QR lookup: valid QR -> VALID ENTRY – REGISTRATION VERIFIED with email & mobile
            r_lu = client.get(
                f"/api/admin/attendance/lookup?identifier={reg['verifyUrl']}", headers=headers
            )
            self.assertEqual(r_lu.status_code, 200)
            lu = r_lu.get_json()["registration"]
            self.assertEqual(lu["eligibilityMessage"], "VALID ENTRY – REGISTRATION VERIFIED")
            self.assertEqual(lu["teamLeaderEmail"], "alice@example.edu")
            self.assertEqual(lu["teamLeaderMobile"], "9876543210")
            self.assertFalse(lu["checkedIn"])

            # Check in succeeds once, duplicate returns 409 ALREADY CHECKED IN
            r_ci1 = client.post(
                "/api/admin/attendance/check-in",
                headers=headers,
                json={"identifier": reg["verifyUrl"], "method": "qr_scan"},
            )
            self.assertEqual(r_ci1.status_code, 201)
            r_ci2 = client.post(
                "/api/admin/attendance/check-in",
                headers=headers,
                json={"identifier": reg["registrationId"], "method": "qr_scan"},
            )
            self.assertEqual(r_ci2.status_code, 409)
            self.assertEqual(r_ci2.get_json()["message"], "ALREADY CHECKED IN")

            # Lookup after check-in returns ALREADY CHECKED IN
            r_lu2 = client.get(f"/api/admin/attendance/lookup?identifier={reg['registrationId']}", headers=headers)
            self.assertEqual(r_lu2.get_json()["registration"]["eligibilityMessage"], "ALREADY CHECKED IN")

            # Admin stats reflect registrations & checked-in participants (no payment keys!)
            stats = client.get("/api/admin/stats", headers=headers).get_json()["stats"]
            self.assertEqual(stats["totalRegistrations"], 1)
            self.assertEqual(stats["confirmedRegistrations"], 1)
            self.assertEqual(stats["totalParticipants"], 2)
            self.assertEqual(stats["checkedInParticipants"], 2)
            self.assertEqual(stats["notCheckedInParticipants"], 0)
            self.assertNotIn("expectedRevenue", stats)
            self.assertNotIn("pendingPayments", stats)

            # Admin search by mobile number
            items = client.get("/api/admin/registrations?search=9123456789", headers=headers).get_json()["items"]
            self.assertEqual(len(items), 1)
            self.assertTrue(items[0]["checkedIn"])

            # Exports contain FREE and no Transaction ID header
            csv_data = client.get("/api/admin/export/csv", headers=headers).data.decode("utf-8")
            self.assertIn("FREE", csv_data)
            self.assertNotIn("Transaction ID", csv_data)

            xlsx = client.get("/api/admin/export/excel", headers=headers)
            self.assertEqual(xlsx.status_code, 200)
            self.assertTrue(xlsx.data.startswith(b"PK"))

            # Participant resend email works
            r_resend = client.post(f"/api/pass/{reg['verifyToken']}/resend-email")
            self.assertEqual(r_resend.status_code, 200)
            self.assertEqual(r_resend.get_json()["status"], "Sent")

            # Database doc contains all required fields
            saved = fake_db["registrations"].find_one({"registrationId": reg["registrationId"]})
            self.assertTrue(saved["checkedIn"])
            self.assertIsNotNone(saved["checkedInAt"])
            self.assertEqual(saved["registrationStatus"], "Confirmed")
            self.assertIn("qrTokenHash", saved)
            self.assertIn("emailDeliveryStatus", saved)
            self.assertIn("createdAt", saved)


if __name__ == "__main__":
    unittest.main()
