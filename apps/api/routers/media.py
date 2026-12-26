"""Signed media access (stand-in for presigned object-storage URLs)."""
import hashlib

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import JSONResponse, RedirectResponse, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.config import settings
from core.database import get_db
from models.schema import Recording, Student, User
from services import provider_recordings
from services.live_sessions import verify_signed
from services.storage import get_storage

router = APIRouter(tags=["Media"])


@router.get("/protected-recording/{recording_id}/{student_id}")
def get_protected_recording(
    recording_id: str, student_id: str, exp: int, sig: str,
    byte_range: str | None = Header(default=None, alias="Range"), db: Session = Depends(get_db),
):
    if not verify_signed(provider_recordings.playback_key(recording_id, student_id), exp, sig):
        raise HTTPException(403, "Link expired or invalid")
    student = db.get(Student, student_id)
    account = db.get(User, student.user_id) if student else None
    recording = db.get(Recording, recording_id)
    if (not account or not account.is_active or account.role != "student" or account.college_id != student.college_id
            or not provider_recordings.can_play(db, recording, student)):
        raise HTTPException(404, "Recording not found")
    return provider_recordings.stream(recording, byte_range)


@router.get("/trainer-replay/{recording_id}/{trainer_id}")
def trainer_replay(recording_id: str, trainer_id: str, exp: int, sig: str,
                   byte_range: str | None = Header(default=None, alias="Range"), db: Session = Depends(get_db)):
    from models.schema import Trainer
    from services.syllabus import trainer_recording

    if not verify_signed(f"trainer-replay/{recording_id}/{trainer_id}", exp, sig):
        raise HTTPException(403, "Link expired or invalid")
    trainer = db.get(Trainer, trainer_id)
    account = db.get(User, trainer.user_id) if trainer else None
    if not account or not account.is_active or account.role != "trainer" or account.college_id != trainer.college_id:
        raise HTTPException(404, "Recording unavailable")
    rec = trainer_recording(db, trainer, recording_id)
    if not rec or rec.status not in ("ready", "unpublished"):
        raise HTTPException(404, "Recording unavailable")
    if rec.provider_recording_id:
        return provider_recordings.stream(rec, byte_range)
    if not rec.storage_key.startswith("recordings/"):
        raise HTTPException(404, "Recording unavailable")
    return _serve_media(rec.storage_key, preview=True)


@router.get("/media/{storage_key:path}")
def get_media(storage_key: str, exp: int, sig: str, db: Session = Depends(get_db)):
    if not verify_signed(storage_key, exp, sig):
        raise HTTPException(status_code=403, detail="Link expired or invalid")
    # Certificate evidence always requires an authenticated owner or assigned trainer.
    if storage_key.replace("\\", "/").lstrip("./").lower().startswith(("quarantine/", "certificates/")):
        raise HTTPException(status_code=404, detail="Not found")
    if storage_key.startswith("recordings/") and db.scalar(
        select(Recording.id).filter_by(storage_key=storage_key, status="unpublished")
    ):
        raise HTTPException(404, "Recording unavailable")
    return _serve_media(storage_key)


def _serve_media(storage_key: str, *, preview=False):
    storage = get_storage()
    try:
        found = storage.exists(storage_key)
    except ValueError:
        raise HTTPException(status_code=404, detail="Not found")
    if found:
        return Response(content=storage.get(storage_key), media_type=storage.content_type(storage_key),
                        headers={"Cache-Control": "private, no-store" if preview or storage_key.startswith("recordings/") else "private, max-age=300",
                                 "X-Content-Type-Options": "nosniff"})
    # Demo recordings have no stored file. Outside production, play an openly licensed sample clip instead, picked by
    # the key so each recording keeps "its" video.
    if storage_key.startswith("recordings/") and settings.ENVIRONMENT.lower() != "production":
        clips = [u.strip() for u in (settings.DEMO_RECORDING_URLS or "").split(",") if u.strip()]
        if clips:
            pick = int(hashlib.sha256(storage_key.encode()).hexdigest(), 16) % len(clips)
            return RedirectResponse(clips[pick], status_code=307)
    return JSONResponse({"storage_key": storage_key, "status": "ok", "note": "No stored file for this key; the signed link is valid."})
