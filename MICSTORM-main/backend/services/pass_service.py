import io
from datetime import datetime, timedelta, timezone

from PIL import Image, ImageDraw, ImageFont

from backend.config.settings import EVENT_CONSTANTS

IST = timezone(timedelta(hours=5, minutes=30))

# Official MIC HACKSTORM 2027 Palette
NAVY_BG = (3, 8, 26)
NAVY_CARD = (7, 17, 45)
NAVY_PANEL = (11, 25, 62)
ELECTRIC = (41, 216, 255)
ELECTRIC_DIM = (18, 92, 130)
ORANGE = (255, 118, 12)
AMBER = (255, 184, 28)
EMERALD = (52, 211, 153)
WHITE = (248, 250, 252)
MUTED = (148, 163, 184)
GRID_COLOR = (12, 34, 72)


def _font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _wrap_text(draw: ImageDraw.ImageDraw, text: str, font, max_width: int) -> list[str]:
    words = str(text or "").split()
    if not words:
        return [""]
    lines = [words[0]]
    for word in words[1:]:
        candidate = f"{lines[-1]} {word}"
        bbox = draw.textbbox((0, 0), candidate, font=font)
        if (bbox[2] - bbox[0]) <= max_width:
            lines[-1] = candidate
        else:
            lines.append(word)
    return lines


def _clean_ascii(text: object) -> str:
    """Replace punctuation missing from Pillow's compact built-in font."""
    return (
        str(text or "")
        .replace("•", "|")
        .replace("–", "-")
        .replace("—", "-")
        .replace("×", "x")
        .replace("\u2019", "'")
        .replace("\u201c", '"')
        .replace("\u201d", '"')
    )


def _format_ist(val) -> str:
    if isinstance(val, datetime):
        dt = val if val.tzinfo else val.replace(tzinfo=timezone.utc)
        return dt.astimezone(IST).strftime("%d %b %Y, %I:%M %p IST")
    if val:
        return _clean_ascii(val)
    return datetime.now(IST).strftime("%d %b %Y, %I:%M %p IST")


def generate_entry_pass_pdf(
    registration: dict,
    qr_png_bytes: bytes,
    event_overrides: dict | None = None,
) -> bytes:
    """Render a crisp, high-resolution, print-ready PDF digital entry pass using Pillow."""
    overrides = event_overrides or {}
    event_name = EVENT_CONSTANTS["EVENT_NAME"]
    college = EVENT_CONSTANTS["COLLEGE"]
    partner = EVENT_CONSTANTS["PARTNER"]
    venue = overrides.get("venue") or EVENT_CONSTANTS["VENUE"]
    event_date = overrides.get("eventDateLabel") or EVENT_CONSTANTS["EVENT_DATE_LABEL"]
    event_timing = overrides.get("eventTiming") or EVENT_CONSTANTS["EVENT_TIMING"]

    width, height = 1600, 960
    img = Image.new("RGB", (width, height), NAVY_BG)
    draw = ImageDraw.Draw(img)

    # Futuristic circuit-board background grid & trace accents
    for x in range(0, width, 48):
        draw.line([(x, 0), (x, height)], fill=GRID_COLOR, width=1)
    for y in range(0, height, 48):
        draw.line([(0, y), (width, y)], fill=GRID_COLOR, width=1)

    circuit_traces = [
        [(0, 120), (140, 120), (190, 170), (340, 170)],
        [(0, 820), (180, 820), (240, 760), (420, 760)],
        [(1600, 140), (1420, 140), (1370, 190), (1240, 190)],
        [(1600, 800), (1440, 800), (1380, 740), (1210, 740)],
    ]
    for pts in circuit_traces:
        draw.line(pts, fill=ELECTRIC_DIM, width=3)
        end = pts[-1]
        draw.ellipse((end[0] - 6, end[1] - 6, end[0] + 6, end[1] + 6), fill=ELECTRIC)

    # Outer ticket frame
    margin = 44
    draw.rounded_rectangle(
        (margin, margin, width - margin, height - margin),
        radius=34,
        fill=NAVY_CARD,
        outline=ELECTRIC,
        width=4,
    )

    # Corner energy brackets (electric blue & orange)
    draw.line([(margin, margin + 80), (margin, margin), (margin + 80, margin)], fill=AMBER, width=8)
    draw.line(
        [(width - margin - 80, height - margin), (width - margin, height - margin), (width - margin, height - margin - 80)],
        fill=ORANGE,
        width=8,
    )

    # Header band
    header_bottom = 225
    draw.rounded_rectangle(
        (margin + 6, margin + 6, width - margin - 6, header_bottom),
        radius=28,
        fill=(8, 22, 58),
    )
    draw.rectangle((margin + 6, header_bottom - 34, width - margin - 6, header_bottom), fill=(8, 22, 58))
    draw.line([(margin + 6, header_bottom), (width - margin - 6, header_bottom)], fill=ORANGE, width=4)

    f_kicker = _font(22)
    f_title = _font(54)
    f_sub = _font(24)
    f_badge = _font(22)
    f_label = _font(19)
    f_value = _font(28)
    f_regid = _font(36)
    f_small = _font(19)

    draw.text((92, 74), _clean_ascii(f"{college.upper()}  x  {partner}"), font=f_kicker, fill=ELECTRIC)
    draw.text((92, 110), _clean_ascii(event_name), font=f_title, fill=WHITE)
    draw.text((92, 178), "OFFICIAL DIGITAL ENTRY PASS  |  CREATE WITHOUT LIMITS", font=f_sub, fill=AMBER)

    # Top-right confirmed pill + FREE pill (centered cleanly)
    reg_status = _clean_ascii(registration.get("registrationStatus") or "Confirmed")
    pill_color = EMERALD if reg_status == "Confirmed" else AMBER
    draw.rounded_rectangle((1170, 82, 1508, 136), radius=27, fill=(10, 48, 42), outline=pill_color, width=3)
    st_text = f"STATUS: {reg_status.upper()}"
    st_box = draw.textbbox((0, 0), st_text, font=f_badge)
    draw.text((1339 - (st_box[2] - st_box[0]) / 2, 96), st_text, font=f_badge, fill=pill_color)

    draw.rounded_rectangle((1248, 150, 1508, 198), radius=24, fill=(56, 26, 6), outline=ORANGE, width=2)
    fr_text = "ENTRY: FREE PASS"
    fr_box = draw.textbbox((0, 0), fr_text, font=f_badge)
    draw.text((1378 - (fr_box[2] - fr_box[0]) / 2, 161), fr_text, font=f_badge, fill=AMBER)

    # Vertical dashed tear-line separator
    split_x = 1040
    for y in range(header_bottom + 24, height - margin - 88, 22):
        draw.line([(split_x, y), (split_x, y + 12)], fill=ELECTRIC_DIM, width=3)

    # Semi-circle ticket notches on tear line
    draw.ellipse((split_x - 20, margin - 20, split_x + 20, margin + 20), fill=NAVY_BG)
    draw.ellipse((split_x - 20, height - margin - 20, split_x + 20, height - margin + 20), fill=NAVY_BG)

    # Left section: Participant & Event Details
    leader = registration.get("teamLeader") or {}
    second = registration.get("secondMember") or {}
    leader_name = leader.get("fullName") or registration.get("teamLeaderName") or ""
    second_name = second.get("fullName") or registration.get("secondMemberName") or ""
    participant_text = f"{leader_name} & {second_name}" if second_name else leader_name

    # Registration ID highlight panel
    draw.rounded_rectangle((92, 260, 995, 355), radius=18, fill=NAVY_PANEL, outline=AMBER, width=2)
    draw.text((118, 276), "UNIQUE REGISTRATION ID", font=f_label, fill=MUTED)
    draw.text((118, 304), str(registration.get("registrationId") or ""), font=f_regid, fill=AMBER)

    draw.text((710, 276), "TRACK / DOMAIN", font=f_label, fill=MUTED)
    draw.text((710, 308), str(registration.get("domain") or ""), font=_font(26), fill=ELECTRIC)

    # Detail grid
    rows = [
        ("PARTICIPANT NAME(S)", participant_text, 388),
        ("TEAM NAME", str(registration.get("teamName") or ""), 474),
        ("COLLEGE / INSTITUTION", str(registration.get("collegeName") or ""), 560),
    ]
    for label, val, y in rows:
        draw.text((92, y), label, font=f_label, fill=ELECTRIC)
        lines = _wrap_text(draw, val, f_value, 900)
        draw.text((92, y + 26), lines[0], font=f_value, fill=WHITE)
        if len(lines) > 1 and y == 560:
            draw.text((92, y + 58), lines[1], font=_font(22), fill=WHITE)

    # Event metadata row
    draw.rounded_rectangle((92, 668, 995, 810), radius=16, fill=NAVY_PANEL, outline=ELECTRIC_DIM, width=2)
    draw.text((118, 686), "EVENT DATE", font=f_label, fill=MUTED)
    draw.text((118, 714), _clean_ascii(event_date), font=_font(24), fill=WHITE)

    draw.text((405, 686), "TIMING", font=f_label, fill=MUTED)
    draw.text((405, 714), _clean_ascii(event_timing), font=_font(24), fill=WHITE)

    draw.text((705, 686), "TEAM SIZE / FEE", font=f_label, fill=MUTED)
    pcount = registration.get("participantCount") or (2 if second_name else 1)
    draw.text((705, 714), f"{pcount} Member{'s' if int(pcount) > 1 else ''} | FREE", font=_font(24), fill=AMBER)

    venue_lines = _wrap_text(draw, _clean_ascii(f"Venue: {venue}"), _font(18), 850)
    draw.text((118, 756), venue_lines[0], font=_font(18), fill=ELECTRIC)
    if len(venue_lines) > 1:
        draw.text((118, 780), venue_lines[1], font=_font(18), fill=MUTED)

    # Right section: Scannable QR Code card
    qr_box_left, qr_box_top = 1105, 275
    qr_box_size = 400
    draw.rounded_rectangle(
        (qr_box_left, qr_box_top, qr_box_left + qr_box_size, qr_box_top + qr_box_size),
        radius=22,
        fill=(255, 255, 255),
        outline=ELECTRIC,
        width=4,
    )
    qr_img = Image.open(io.BytesIO(qr_png_bytes)).convert("RGB")
    qr_inner = qr_box_size - 40
    qr_img = qr_img.resize((qr_inner, qr_inner), Image.Resampling.NEAREST)
    img.paste(qr_img, (qr_box_left + 20, qr_box_top + 20))

    draw.text((1138, 700), "SCAN AT ENTRANCE FOR CHECK-IN", font=_font(21), fill=ELECTRIC)
    scan_note_lines = _wrap_text(
        draw,
        "Present this QR pass on your phone or printed sheet at the registration desk.",
        f_small,
        420,
    )
    for i, ln in enumerate(scan_note_lines[:2]):
        draw.text((1105, 738 + i * 28), ln, font=f_small, fill=MUTED)

    # Footer bar
    footer_y = height - margin - 68
    draw.line([(margin + 20, footer_y), (width - margin - 20, footer_y)], fill=ELECTRIC_DIM, width=2)
    issued = _format_ist(registration.get("createdAt"))
    draw.text(
        (92, footer_y + 20),
        _clean_ascii(f"Issued: {issued}  |  Coordinators: B. Mahesh (8341457479) / B. Pavan (9347805071)  |  Registration Fee: FREE"),
        font=_font(18),
        fill=MUTED,
    )

    out = io.BytesIO()
    img.save(out, format="PDF", resolution=150.0, title=f"{event_name} Entry Pass - {registration.get('registrationId')}")
    return out.getvalue()
