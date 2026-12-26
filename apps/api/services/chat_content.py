"""Shared content for discussion posts and private trainer conversations."""
import base64
import binascii
import uuid
from urllib.parse import quote

from fastapi import HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import select

from models.schema import GroupMessage
from services.antivirus import check_upload

MAX_BYTES = 2 * 1024 * 1024


class Attachment(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    data: str = Field(min_length=1, max_length=4 * ((MAX_BYTES + 2) // 3))


class ChatContent(BaseModel):
    client_message_id: uuid.UUID | None = None
    code_snippet: str | None = Field(default=None, max_length=8000)
    reply_to_id: str | None = Field(default=None, max_length=64)
    attachment: Attachment | None = None


def message_content(db, model, conversation_id, req, user, college_id):
    if req.reply_to_id is not None:
        parent = db.get(model, req.reply_to_id)
        if (not parent or parent.deleted_at or getattr(parent, "is_removed", False)
                or (parent.group_id if model is GroupMessage else parent.thread_id) != conversation_id):
            raise HTTPException(404, "The original message is unavailable")
    fields = {"reply_to_id": req.reply_to_id, "code_snippet": (req.code_snippet or "").rstrip() or None}
    if req.attachment:
        name = req.attachment.name.strip()
        if not name or any(c in name for c in "/\\:") or not name.isprintable():
            raise HTTPException(422, "Use a plain file name")
        try:
            data = base64.b64decode(req.attachment.data, validate=True)
        except (ValueError, binascii.Error):
            raise HTTPException(422, "Invalid attachment")
        if not 0 < len(data) <= MAX_BYTES:
            raise HTTPException(422, "Choose a non-empty file up to 2 MB")
        ext = name.rsplit(".", 1)[-1].lower()
        signatures = {"png": b"\x89PNG\r\n\x1a\n", "jpg": b"\xff\xd8\xff", "jpeg": b"\xff\xd8\xff", "pdf": b"%PDF-"}
        if ext == "txt":
            if b"\0" in data:
                raise HTTPException(422, "Choose a plain text file")
            try:
                data.decode("utf-8")
            except UnicodeDecodeError:
                raise HTTPException(422, "Choose UTF-8 text")
        elif ext not in signatures or not data.startswith(signatures[ext]):
            raise HTTPException(422, "Choose a PDF, PNG, JPEG or text file")
        check_upload(user, data, name, college_id=college_id, purpose="chat")
        fields.update(attachment_name=name, attachment_data=data)
    return fields


def download(message):
    if (not message or message.deleted_at or getattr(message, "is_removed", False)
            or not message.attachment_name or not message.attachment_data):
        raise HTTPException(404, "Attachment unavailable")
    return Response(message.attachment_data, media_type="application/octet-stream", headers={
        "Content-Disposition": "attachment; filename*=UTF-8''" + quote(message.attachment_name, safe=""),
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    })


def reply_previews(db, model, messages):
    # Resolve on each read, including edits, moderation and retention.
    parents = {m.reply_to_id for m in messages if m.reply_to_id}
    if not parents:
        return {}
    group = model is GroupMessage
    key = "group_id" if group else "thread_id"
    return {(getattr(m, key), m.id): {
        "id": m.id, "name": m.sender_name,
        "text": (m.message_text if group else (m.text_ta if m.original_lang == "ta" and m.text_ta else m.text_en))[:160],
    } for m in db.scalars(select(model).where(model.id.in_(parents)))
        if not m.deleted_at and not getattr(m, "is_removed", False)}
