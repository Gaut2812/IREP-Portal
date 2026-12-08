"""Signed media access (stand-in for presigned object-storage URLs)."""
import hashlib

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse, RedirectResponse, Response

from core.config import settings
from services.live_sessions import verify_signed
from services.storage import get_storage

router = APIRouter(tags=["Media"])


@router.get("/media/{storage_key:path}")
def get_media(storage_key: str, exp: int, sig: str):
    if not verify_signed(storage_key, exp, sig):
        raise HTTPException(status_code=403, detail="Link expired or invalid")
    if storage_key.startswith("quarantine/"):
        raise HTTPException(status_code=404, detail="Not found")      # infected uploads are never served
    storage = get_storage()
    try:
        found = storage.exists(storage_key)
    except ValueError:
        raise HTTPException(status_code=404, detail="Not found")
    if found:
        return Response(content=storage.get(storage_key), media_type=storage.content_type(storage_key),
                        headers={"Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff"})
    # Demo recordings have no stored file. Outside production, play an openly licensed sample clip instead, picked by
    # the key so each recording keeps "its" video.
    if storage_key.startswith("recordings/") and settings.ENVIRONMENT.lower() != "production":
        clips = [u.strip() for u in (settings.DEMO_RECORDING_URLS or "").split(",") if u.strip()]
        if clips:
            pick = int(hashlib.sha256(storage_key.encode()).hexdigest(), 16) % len(clips)
            return RedirectResponse(clips[pick], status_code=307)
    return JSONResponse({"storage_key": storage_key, "status": "ok", "note": "No stored file for this key; the signed link is valid."})
