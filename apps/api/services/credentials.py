"""Shared credential status and the metadata safe to show outside the review queue."""
import datetime
from textwrap import wrap
from urllib.parse import quote

from core.config import settings
from services.reports import _pdf_escape, single_page_pdf

from sqlalchemy import select

from models.schema import Certificate


def expired(c):
    return bool(c.expires_on and c.expires_on < datetime.date.today())


def verification(c):
    if c.status != "earned":
        return {"rejected": "Rejected", "revoked": "Revoked", "scheduled": "Awaiting result",
                "pending_proof": "Pending verification"}.get(c.status, "Unverified")
    if c.cert_type == "course":
        return "IREP issued"
    return "Trainer reviewed" if c.decided_by else "Recorded by IREP"


def credential_id(c):
    # Primary keys are immutable and unique, including legacy rows without a verification code.
    if c.cert_type == "course":
        return c.credential_id or f"IREP-{c.id}"
    return c.credential_id


def earned(db, student):
    return db.scalars(select(Certificate).filter_by(student_id=student.id, college_id=student.college_id,
                                                    status="earned").order_by(Certificate.issued_on.desc(), Certificate.id))


def summary(c):
    return {"title": c.title, "issuer": c.issuer, "issued_on": c.issued_on, "expires_on": c.expires_on,
            "verification": verification(c), "expired": expired(c)}


def certificate_pdf(c, name, register_no, college):
    """Render an existing award. Only the student's own authenticated page resolves the link."""
    internal = c.cert_type == "course"
    blue, ink, gray = "0.16 0.36 0.81", "0.08 0.16 0.30", "0.23 0.31 0.43"
    page = [f"{blue} rg 0 817 595 25 re f", "0.76 0.84 0.97 RG 1 w 32 33 531 759 re S",
            "0.94 0.97 1 rg 49 49 497 68 re f", f"{blue} rg 65 657 66 4 re f"]

    def line(text, y, size=12, color=ink):
        text = _pdf_escape(" ".join(text.split()))
        page.append(f"BT {color} rg /F1 {size} Tf 65 {y} Td ({text}) Tj ET")

    def paragraph(text, y, size, color=ink):
        for part in wrap(text, width=int(660 / size)):
            line(part, y, size, color)
            y -= size + 5
        return y

    line("IREP    /    TRAINING PORTAL", 746, 13, blue)
    line("Certificate of achievement" if internal else "Record of achievement", 690, 30)
    line("AWARDED TO", 610, 11, gray)
    y = paragraph(name, 578, 22)
    y = paragraph(f"{register_no or '-'}  ·  {college}", y, 11, gray)
    line("CREDENTIAL", y - 32, 11, gray)
    y = paragraph(c.title, y - 58, 17 if len(c.title) <= 90 else 13, blue)
    y = paragraph(c.issuer, y, 12)
    date = c.issued_on.strftime("%d %B %Y") if c.issued_on else "Not provided"
    line(f"Issue date    {date}", y - 26)
    if c.expires_on:
        line(f"Expiry date    {c.expires_on}" + (" (expired)" if expired(c) else ""), y - 46)
    if credential_id(c):
        paragraph(f"Credential ID    {credential_id(c)}", y - 70, 10)
    if c.verify_code:
        line(f"Verification code    {c.verify_code}", y - 120, 10, gray)
    line(verification(c), 90, 13, blue)
    link = None
    if internal:
        link = f"{settings.PUBLIC_BASE_URL.rstrip('/')}/student/certificates?verify={quote(c.id, safe='')}"
        line("Check current status in IREP   /   Student sign-in required", 69, 11)
    else:
        line("Independent verification by the issuer has not been recorded.", 69, 11)
    return single_page_pdf(page, link=link)


def history(c):
    if c.review_log is not None:
        return c.review_log
    # Include pre-migration decisions before an old rejection is resubmitted.
    events = []
    if c.proof_submitted_at:
        events.append({"status": "submitted", "at": c.proof_submitted_at.isoformat()})
    if c.decided_at or c.decision_note:
        events.append({"status": c.status, "at": c.decided_at.isoformat() if c.decided_at else None,
                       "trainer": c.decided_by, "note": c.decision_note})
    return events
