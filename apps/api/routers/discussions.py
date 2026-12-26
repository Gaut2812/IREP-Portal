"""Screen 34 Discussion Groups (moderated student chat) + the 1-1 thread policy."""
import datetime
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy import select, func, delete, update
from sqlalchemy.orm import Session

from core.staff_scope import college_staff
from core.database import get_db, SessionLocal
from core.security import require_role, TokenPayload, decode_access_token, websocket_user, normalize_role
from core.tenant import get_trainer_for_user, get_trainer_batch_ids
from models.schema import (
    DiscussionGroup, GroupMessage, GroupMember, MessageReaction, MessageReport, User, College, TrainerDirectThread,
    Student, ParentStudent, Batch, BatchTrainer, Trainer,
)
from services.chat_policy import assigned_contacts, can_message, student_thread_id
from services.chat_content import ChatContent, message_content, reply_previews, download
from services.moderation import REASONS as MOD_REASONS, check_text
from services.notifications import notify_user
from services.realtime import hub, publish_sync
from services.audit import record_audit
from services.discussion_access import eligible_moderators, eligible_recipients, group_memberships, sync_discussion_groups
from services.training_scope import assigned_batches, batch_students

router = APIRouter(tags=["Discussion Groups"])
GROUP_ROLES = ["student", "trainer"]
HELPER_WINDOW_DAYS = 30
ONLINE_WINDOW_MIN = 10
EDIT_WINDOW_MIN = 15          # a sent message can be edited for this long
REACTIONS = ("👍", "❤️", "😂", "😮", "🙏", "👏")     # one reaction per person per message, as in WhatsApp


class MessageIn(ChatContent):
    message_text: str = Field(min_length=1, max_length=4000)


class EditIn(BaseModel):
    message_text: str = Field(min_length=1, max_length=4000)


class ReactIn(BaseModel):
    emoji: str = Field(default="👍", max_length=8)


class ReportIn(BaseModel):
    reason: str = Field(min_length=3, max_length=255)


class ThreadIn(BaseModel):
    to_user_id: str


def _membership(db: Session, group_id: str, user: TokenPayload) -> tuple:
    membership = db.execute(group_memberships(db, user).where(DiscussionGroup.id == group_id)).first()
    if membership is None:
        raise HTTPException(status_code=404, detail="Group not found")
    return membership


def _local(dt: datetime.datetime) -> datetime.datetime:
    """created_at is stored in UTC; show campus-local time."""
    return dt + (datetime.datetime.now() - datetime.datetime.utcnow())


def _with_legacy_likes(summary: list, legacy: int) -> list:
    """Seeded messages carry a like count from before per-person reactions: it counts as 👍."""
    out = [dict(x) for x in summary]
    if legacy:
        like = next((x for x in out if x["emoji"] == "👍"), None)
        if like:
            like["count"] += legacy
        else:
            out.append({"emoji": "👍", "count": legacy})
    return sorted(out, key=lambda x: -x["count"])


def _serialize(db: Session, msgs, user: TokenPayload) -> list:
    ids = [m.id for m in msgs] or ["_"]
    counts = dict(db.execute(select(MessageReaction.message_id, func.count(MessageReaction.id)).where(MessageReaction.message_id.in_(ids)).group_by(MessageReaction.message_id)).all())
    by_emoji: dict = {}
    for mid, emoji, n in db.execute(select(MessageReaction.message_id, MessageReaction.emoji, func.count(MessageReaction.id))
                                    .where(MessageReaction.message_id.in_(ids)).group_by(MessageReaction.message_id, MessageReaction.emoji)):
        by_emoji.setdefault(mid, []).append({"emoji": emoji, "count": n})
    my_emoji = dict(db.execute(select(MessageReaction.message_id, MessageReaction.emoji).where(MessageReaction.message_id.in_(ids), MessageReaction.user_id == user.sub)).all())
    mine = set(my_emoji)
    # seen ticks for my own messages: the other members whose last read is at or after the message
    group_ids = {m.group_id for m in msgs}
    readers = db.execute(select(GroupMember.group_id, GroupMember.user_id, GroupMember.last_read_at, User.name)
                         .join(User, User.id == GroupMember.user_id)
                         .where(GroupMember.group_id.in_(list(group_ids) or ["_"]), GroupMember.user_id != user.sub,
                                GroupMember.last_read_at.is_not(None))).all()
    now = datetime.datetime.utcnow()
    reported = set(db.execute(select(MessageReport.message_id).where(MessageReport.message_id.in_(ids), MessageReport.reporter_user_id == user.sub)).scalars().all())
    out = []
    parents = reply_previews(db, GroupMessage, msgs)
    for m in msgs:
        is_mine = m.sender_user_id == user.sub
        gone = m.is_removed or m.deleted_at is not None
        seen_by = [name for gid, uid, at, name in readers if gid == m.group_id and at >= m.created_at] if is_mine and not gone else []
        out.append({
            "id": m.id, "sender_name": m.sender_name, "sender_role": m.sender_role, "sender_initials": m.sender_initials,
            "is_mine": is_mine,
            "reply": None if gone else parents.get((m.group_id, m.reply_to_id)),
            "attachment_name": None if gone else m.attachment_name,
            "message_text": ("This message was removed by a moderator." if m.is_removed
                             else "This message was deleted." if m.deleted_at else m.message_text),
            "code_snippet": None if gone else m.code_snippet, "is_removed": m.is_removed,
            "is_deleted": m.deleted_at is not None, "edited": bool(m.edited_at) and not gone,
            "can_edit": is_mine and not gone and (now - m.created_at) <= datetime.timedelta(minutes=EDIT_WINDOW_MIN),
            "can_delete": is_mine and not gone,
            "seen_by": seen_by[:20], "seen_count": len(seen_by),
            "reaction_summary": [] if gone else _with_legacy_likes(by_emoji.get(m.id, []), m.reactions_count or 0),
            "my_emoji": my_emoji.get(m.id),
            "is_marked_as_answer": m.is_marked_as_answer, "reactions": counts.get(m.id, 0) + (m.reactions_count or 0),
            "my_reaction": m.id in mine, "reported_by_me": m.id in reported,
            "time": _local(m.created_at).strftime("%I:%M %p").lstrip("0"), "date": _local(m.created_at).strftime("%b %d"),
            "created_at": m.created_at.replace(tzinfo=datetime.timezone.utc).isoformat(),
        })
    return out


class GroupIn(BaseModel):
    announcements: bool = False
    name: str = Field(min_length=1, max_length=128)
    batch_id: str = Field(min_length=1, max_length=64)


@router.post("/trainer/groups", status_code=201)
def create_group(req: GroupIn, current_user: TokenPayload = Depends(require_role(["trainer"])),
                 db: Session = Depends(get_db)):
    trainer = get_trainer_for_user(current_user, db)
    db.execute(update(Batch).where(Batch.id == req.batch_id).values(id=Batch.id))
    batch = db.scalar(assigned_batches(trainer).where(Batch.id == req.batch_id))
    if not batch:
        raise HTTPException(status_code=404, detail="Assigned batch not found")
    cid = batch.college_id
    name = " ".join(req.name.split())
    if not name:
        raise HTTPException(status_code=422, detail="Enter a group name")
    names = db.scalars(select(DiscussionGroup.name).where(DiscussionGroup.batch_id == batch.id))
    if any(" ".join(other.split()).casefold() == name.casefold() for other in names):
        raise HTTPException(409, "This learning group already has a chat with that name")
    students = db.scalars(batch_students().with_only_columns(Student.user_id)
                          .where(Student.batch_id == batch.id)).all()
    if not students:
        raise HTTPException(status_code=422, detail="This batch has no active students")
    group = DiscussionGroup(id=f"grp_{uuid.uuid4().hex}", college_id=cid, name=name, batch_id=batch.id,
                            kind="announcements" if req.announcements else "batch", is_locked_announcement=req.announcements,
                            moderators=(current_user.name or "Trainer")[:255],
                            members_count=len(students) + 1, online_count=0)
    db.add(group)
    db.flush()
    db.add(GroupMember(id=f"gm_{uuid.uuid4().hex}", college_id=cid, group_id=group.id,
                       user_id=current_user.sub, role="moderator"))
    db.add_all(GroupMember(id=f"gm_{uuid.uuid4().hex}", college_id=cid, group_id=group.id,
                           user_id=uid, role="member") for uid in students)
    record_audit(db, current_user, "chat.group_created", "discussion_group", group.id,
                 {"batch_id": batch.id, "student_count": len(students)})
    group_id = group.id
    # Notifications belong to each recipient's affiliation, not the training tenant.
    for uid in students:
        notify_user(db, uid, "New discussion group", name, kind="info", link="/student/discussions")
    db.commit()
    for uid in students:
        publish_sync(f"inbox:{uid}", {"type": "refresh"})
    return {"id": group_id}


@router.get("/student/discussions/groups")
def list_groups(current_user: TokenPayload = Depends(require_role(GROUP_ROLES)), db: Session = Depends(get_db)):
    sync_discussion_groups(db, current_user)
    rows = db.execute(group_memberships(db, current_user)).all()
    order = ["batch", "track_doubts", "daily_dsa", "team", "announcements", "gd"]
    out = []
    for g, m in sorted(rows, key=lambda r: (order.index(r[0].kind) if r[0].kind in order else 99, r[0].name)):
        last = db.execute(select(GroupMessage).where(GroupMessage.group_id == g.id, GroupMessage.is_removed.is_(False),
                                                     GroupMessage.deleted_at.is_(None)).order_by(GroupMessage.created_at.desc(), GroupMessage.id.desc()).limit(1)).scalars().first()
        unread_q = select(func.count(GroupMessage.id)).where(GroupMessage.group_id == g.id, GroupMessage.sender_user_id != current_user.sub, GroupMessage.is_removed.is_(False), GroupMessage.deleted_at.is_(None))
        if m.last_read_at:
            unread_q = unread_q.where(GroupMessage.created_at > m.last_read_at)
        out.append({
            "id": g.id, "name": g.name, "kind": g.kind, "icon": g.icon, "is_locked": g.is_locked_announcement,
            "unread": db.execute(unread_q).scalar_one(),
            "preview": (f"{last.sender_name.split(' ')[0]}: {last.message_text[:60]}" if last else ""),
            "last_at": last.created_at.isoformat() + "Z" if last else None,
            "my_role": m.role,
        })
    return {"groups": out}


@router.get("/groups/{group_id}/messages")
def get_messages(group_id: str, after: Optional[str] = None, current_user: TokenPayload = Depends(require_role(GROUP_ROLES)),
                 db: Session = Depends(get_db), before: Optional[str] = None):
    g, m = _membership(db, group_id, current_user)
    q = select(GroupMessage).where(GroupMessage.group_id == g.id)
    if after:
        try:
            since = datetime.datetime.fromisoformat(after)
        except ValueError as exc:
            raise HTTPException(422, "Enter an ISO 8601 timestamp") from exc
        if since.tzinfo:
            since = since.astimezone(datetime.timezone.utc).replace(tzinfo=None)
        q = q.where(GroupMessage.created_at > since)
    if before:
        cursor = db.get(GroupMessage, before)
        if not cursor or cursor.group_id != g.id:
            raise HTTPException(404, "Message not found")
        q = q.where((GroupMessage.created_at < cursor.created_at) |
                    ((GroupMessage.created_at == cursor.created_at) & (GroupMessage.id < cursor.id)))
    page = db.scalars(q.order_by(GroupMessage.created_at.desc(), GroupMessage.id.desc()).limit(61)).all()
    msgs = page[:60][::-1]
    now = datetime.datetime.utcnow()
    newest_other = max((x.created_at for x in msgs if x.sender_user_id != current_user.sub), default=None)
    read_something_new = newest_other is not None and (m.last_read_at is None or newest_other > m.last_read_at)
    if read_something_new and not before:
        db.execute(update(GroupMember).where(
            GroupMember.id == m.id,
            (GroupMember.last_read_at.is_(None) | (GroupMember.last_read_at < newest_other)),
        ).values(last_read_at=newest_other))
    m.last_seen_at = now
    db.commit()
    if read_something_new and not before:
        publish_sync(f"group:{g.id}", {"type": "read", "group_id": g.id})
    mods = db.execute(select(User.name).join(GroupMember, GroupMember.user_id == User.id).where(GroupMember.group_id == g.id, GroupMember.role == "moderator").order_by(User.name)).scalars().all()   # stable order on every database
    muted = bool(m.muted_until and m.muted_until > now)
    can_post = not muted and (not g.is_locked_announcement or (current_user.role == "trainer" and m.role == "moderator"))
    return {
        "group": {"id": g.id, "name": g.name, "kind": g.kind, "icon": g.icon, "is_locked": g.is_locked_announcement, "pinned_note": g.pinned_note,
                  "moderators": [n.replace("Arun Kumar", "Arun K.").replace("Meena S", "Meena S.") for n in mods]},
        "me": {"role": m.role, "can_post": can_post, "muted_until": m.muted_until.isoformat() if muted else None},
        "reactions": list(REACTIONS), "edit_window_min": EDIT_WINDOW_MIN,
        "messages": _serialize(db, msgs, current_user), "has_more": len(page) > 60,
    }


@router.get("/groups/{group_id}/info")
def group_info(group_id: str, current_user: TokenPayload = Depends(require_role(GROUP_ROLES)), db: Session = Depends(get_db)):
    g, _ = _membership(db, group_id, current_user)
    members = db.execute(select(GroupMember.role, func.count(GroupMember.id)).where(GroupMember.group_id == g.id).group_by(GroupMember.role)).all()
    by_role = dict(members)
    now = datetime.datetime.utcnow()
    online = db.execute(select(func.count(GroupMember.id)).where(GroupMember.group_id == g.id, GroupMember.last_seen_at >= now - datetime.timedelta(minutes=ONLINE_WINDOW_MIN))).scalar_one()
    answered = db.execute(select(func.count(GroupMessage.id)).where(GroupMessage.group_id == g.id, GroupMessage.is_marked_as_answer.is_(True))).scalar_one()
    # average trainer reply: time from a student message to the next trainer message in the group
    msgs = db.execute(select(GroupMessage.sender_role, GroupMessage.created_at).where(GroupMessage.group_id == g.id).order_by(GroupMessage.created_at)).all()
    waits, pending = [], None
    for role, at in msgs:
        if role == "Student" and pending is None:
            pending = at
        elif role == "Trainer" and pending is not None:
            waits.append((at - pending).total_seconds() / 60)
            pending = None
    since = now - datetime.timedelta(days=HELPER_WINDOW_DAYS)
    # a helper answer = a student reply that is not itself a question, in the last 30 days
    helpers = db.execute(
        select(GroupMessage.sender_name, func.count(GroupMessage.id)).where(
            GroupMessage.group_id == g.id, GroupMessage.sender_role == "Student", GroupMessage.created_at >= since,
            GroupMessage.is_removed.is_(False), GroupMessage.message_text.notlike("%?%"))
        .group_by(GroupMessage.sender_name).order_by(func.count(GroupMessage.id).desc()).limit(3)
    ).all()
    return {
        "students": by_role.get("member", 0), "moderators": by_role.get("moderator", 0), "online": online,
        "doubts_answered": answered, "avg_trainer_reply_min": round(sum(waits) / len(waits)) if waits else None,
        "top_helpers": [{"name": n, "answers": c, "medal": ["gold", "silver", "bronze"][i]} for i, (n, c) in enumerate(helpers)],
    }


@router.post("/groups/{group_id}/messages")
def post_message(group_id: str, req: MessageIn, current_user: TokenPayload = Depends(require_role(GROUP_ROLES)), db: Session = Depends(get_db)):
    g, m = _membership(db, group_id, current_user)
    # The scanner writes its own audit transaction on rejection. Scan before
    # serializing sends, otherwise SQLite would block that transaction.
    content = message_content(db, GroupMessage, g.id, req, current_user, g.college_id)
    db.execute(update(DiscussionGroup).where(DiscussionGroup.id == group_id).values(id=DiscussionGroup.id))
    g, m = _membership(db, group_id, current_user)
    message_text = req.message_text.strip()
    if not message_text:
        raise HTTPException(422, "Enter a message")
    msg_id = f"msg_{uuid.uuid4().hex}"
    if req.client_message_id:
        key = f"{group_id}:{current_user.sub}:{req.client_message_id}"
        msg_id = f"msg_{uuid.uuid5(uuid.NAMESPACE_URL, key).hex}"
        if db.get(GroupMessage, msg_id):
            return {"success": True, "message_id": msg_id}
    now = datetime.datetime.utcnow()
    if g.is_locked_announcement and (current_user.role != "trainer" or m.role != "moderator"):
        raise HTTPException(status_code=403, detail="This is an announcement-only group. Students can read and react.")
    if m.muted_until and m.muted_until > now:
        raise HTTPException(status_code=403, detail="A moderator has muted you in this group for now.")
    verdict = check_text(db, g.college_id, req.message_text) or (check_text(db, g.college_id, req.code_snippet) if req.code_snippet else None)
    if verdict and verdict[0] == "block":
        raise HTTPException(status_code=422, detail=MOD_REASONS[verdict[1]])
    # flood control: the same text three times in two minutes
    recent_same = db.execute(select(func.count(GroupMessage.id)).where(
        GroupMessage.group_id == g.id, GroupMessage.sender_user_id == current_user.sub,
        GroupMessage.message_text == req.message_text.strip(), GroupMessage.created_at >= now - datetime.timedelta(minutes=2))).scalar_one()
    if recent_same >= 2:
        raise HTTPException(status_code=429, detail="You already posted that. Wait for replies before posting it again.")
    user = db.execute(select(User).filter_by(id=current_user.sub)).scalar_one()
    role = "Trainer" if normalize_role(current_user.role) == "trainer" else "Student"
    msg = GroupMessage(id=msg_id, college_id=g.college_id, group_id=g.id, sender_user_id=user.id,
                       sender_name=user.name, sender_role=role, sender_initials=user.avatar_initials, message_text=message_text,
                       **content,
                       timestamp_str=datetime.datetime.now().strftime("%I:%M %p").lstrip("0"),
                       reactions_count=0)
    db.add(msg)
    m.last_seen_at = now
    recipients = eligible_recipients(db, g)
    for uid, recipient_role in recipients:
        if uid != user.id:
            link = "/trainer/messages" if recipient_role == "trainer" else "/student/discussions"
            notify_user(db, uid, "New group message", kind="message", link=link)
    if verdict and verdict[0] == "flag":          # posted, and queued for the moderators (L18)
        db.flush()
        db.add(MessageReport(id=f"rep_{uuid.uuid4().hex[:14]}", college_id=g.college_id, message_id=msg.id, group_id=g.id,
                             reporter_user_id="system", reason=f"Auto-flag: '{verdict[1]}'", status="open"))
        for uid in eligible_moderators(db, g):
            notify_user(db, uid, f"Message flagged in {g.name}", f"Contains '{verdict[1]}'", kind="approval", link="/trainer/messages")
    db.commit()
    for uid, _ in recipients:
        publish_sync(f"inbox:{uid}", {"type": "refresh"})
    publish_sync(f"group:{g.id}", {"type": "message", "group_id": g.id, "message_id": msg.id})
    return {"success": True, "message_id": msg.id}


def _message_for(db: Session, message_id: str, user: TokenPayload):
    msg = db.get(GroupMessage, message_id)
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    g, m = _membership(db, msg.group_id, user)
    return msg, g, m


@router.get("/messages/{message_id}/attachment")
def group_attachment(message_id: str, user=Depends(require_role(GROUP_ROLES)), db: Session = Depends(get_db)):
    msg, _, _ = _message_for(db, message_id, user)
    return download(msg)


@router.post("/messages/{message_id}/react")
def react(message_id: str, req: Optional[ReactIn] = None, current_user: TokenPayload = Depends(require_role(GROUP_ROLES)), db: Session = Depends(get_db)):
    """React with one of REACTIONS (default 👍). The same emoji again takes the reaction back; another one replaces it."""
    msg, g, _ = _message_for(db, message_id, current_user)
    emoji = (req.emoji if req else None) or "👍"
    if emoji not in REACTIONS:
        raise HTTPException(status_code=422, detail="Pick one of the offered reactions")
    if msg.deleted_at or msg.is_removed:
        raise HTTPException(status_code=409, detail="This message is no longer there")
    existing = db.execute(select(MessageReaction).filter_by(message_id=msg.id, user_id=current_user.sub)).scalar_one_or_none()
    if existing and existing.emoji == emoji:
        db.delete(existing)
        mine = False
    elif existing:
        existing.emoji = emoji
        mine = True
    else:
        db.add(MessageReaction(id=f"rx_{uuid.uuid4().hex[:16]}", college_id=g.college_id, message_id=msg.id, user_id=current_user.sub, emoji=emoji))
        mine = True
    db.commit()
    total = db.execute(select(func.count(MessageReaction.id)).filter_by(message_id=msg.id)).scalar_one() + (msg.reactions_count or 0)
    publish_sync(f"group:{g.id}", {"type": "reaction", "group_id": g.id})
    return {"success": True, "my_reaction": mine, "my_emoji": emoji if mine else None, "reactions": total}


@router.patch("/messages/{message_id}")
def edit_message(message_id: str, req: EditIn, current_user: TokenPayload = Depends(require_role(GROUP_ROLES)), db: Session = Depends(get_db)):
    """The sender fixes a message within EDIT_WINDOW_MIN. Moderation checks the new text; the first version is kept."""
    msg, g, _ = _message_for(db, message_id, current_user)
    if msg.sender_user_id != current_user.sub:
        raise HTTPException(status_code=403, detail="You can edit only your own messages")
    if msg.deleted_at or msg.is_removed:
        raise HTTPException(status_code=409, detail="This message is no longer there")
    if datetime.datetime.utcnow() - msg.created_at > datetime.timedelta(minutes=EDIT_WINDOW_MIN):
        raise HTTPException(status_code=409, detail=f"Messages can be edited for {EDIT_WINDOW_MIN} minutes after sending")
    verdict = check_text(db, g.college_id, req.message_text)
    if verdict and verdict[0] == "block":
        raise HTTPException(status_code=422, detail=MOD_REASONS[verdict[1]])
    if msg.original_text is None:
        msg.original_text = msg.message_text
    msg.message_text = req.message_text.strip()
    msg.edited_at = datetime.datetime.utcnow()
    if verdict and verdict[0] == "flag":
        db.add(MessageReport(id=f"rep_{uuid.uuid4().hex[:14]}", college_id=g.college_id, message_id=msg.id, group_id=g.id,
                             reporter_user_id=f"system-edit-{uuid.uuid4().hex[:6]}", reason=f"Auto-flag after edit: '{verdict[1]}'", status="open"))
    db.commit()
    publish_sync(f"group:{g.id}", {"type": "edit", "group_id": g.id, "message_id": msg.id})
    return {"success": True, "edited": True}


@router.delete("/messages/{message_id}")
def delete_message(message_id: str, current_user: TokenPayload = Depends(require_role(GROUP_ROLES)), db: Session = Depends(get_db)):
    """The sender deletes their own message: everyone sees "This message was deleted"; moderators keep the text
    (a report or a moderation review can still read it)."""
    msg, g, _ = _message_for(db, message_id, current_user)
    if msg.sender_user_id != current_user.sub:
        raise HTTPException(status_code=403, detail="You can delete only your own messages")
    if msg.deleted_at or msg.is_removed:
        raise HTTPException(status_code=409, detail="This message is no longer there")
    msg.deleted_at = datetime.datetime.utcnow()
    msg.is_marked_as_answer = False
    db.execute(delete(MessageReaction).where(MessageReaction.message_id == msg.id))
    record_audit(db, current_user, "group.message_deleted", "group_message", msg.id, {"group_id": g.id})
    db.commit()
    publish_sync(f"group:{g.id}", {"type": "delete", "group_id": g.id, "message_id": msg.id})
    return {"success": True}


@router.post("/messages/{message_id}/mark-answer")
def mark_answer(message_id: str, current_user: TokenPayload = Depends(require_role(["trainer"])), db: Session = Depends(get_db)):
    msg, g, m = _message_for(db, message_id, current_user)
    if m.role != "moderator":
        raise HTTPException(status_code=403, detail="Only the group's moderators can mark answers")
    msg.is_marked_as_answer = not msg.is_marked_as_answer
    db.commit()
    publish_sync(f"group:{g.id}", {"type": "answer", "group_id": g.id})
    return {"success": True, "is_marked_as_answer": msg.is_marked_as_answer}


@router.post("/messages/{message_id}/report")
def report(message_id: str, req: ReportIn, current_user: TokenPayload = Depends(require_role(GROUP_ROLES)), db: Session = Depends(get_db)):
    msg, g, _ = _message_for(db, message_id, current_user)
    if msg.sender_user_id == current_user.sub:
        raise HTTPException(status_code=422, detail="You cannot report your own message")
    if db.execute(select(MessageReport).filter_by(message_id=msg.id, reporter_user_id=current_user.sub)).scalar_one_or_none():
        return {"success": True, "already": True}
    rep = MessageReport(id=f"rep_{uuid.uuid4().hex[:14]}", college_id=g.college_id, message_id=msg.id, group_id=g.id,
                        reporter_user_id=current_user.sub, reason=req.reason.strip(), status="open")
    db.add(rep)
    for uid in eligible_moderators(db, g):
        notify_user(db, uid, f"Message reported in {g.name}", req.reason, kind="approval", link="/trainer/messages")
    record_audit(db, current_user, "group.report", "group_message", msg.id, {"reason": req.reason})
    db.commit()
    return {"success": True, "report_id": rep.id}


@router.post("/threads")
def create_thread(req: ThreadIn, current_user: TokenPayload = Depends(require_role(["student", "trainer", "parent", "college_admin"])), db: Session = Depends(get_db)):
    """One-to-one threads obey the messaging policy at the API, not just in the UI."""
    other = db.get(User, req.to_user_id)
    if other and {normalize_role(current_user.role), normalize_role(other.role)} == {"student", "trainer"}:
        trainer_id, student_id = ((current_user.sub, other.id) if current_user.role == "trainer"
                                  else (other.id, current_user.sub))
        if other.id not in assigned_contacts(db, current_user, other.id):
            raise HTTPException(403, "Choose a currently assigned trainer or student")
        db.execute(update(User).where(User.id == student_id).values(id=User.id))
        if other.id not in assigned_contacts(db, current_user, other.id):
            raise HTTPException(403, "The trainer assignment has changed")
        thread = db.scalar(select(TrainerDirectThread).filter_by(
            trainer_user_id=trainer_id, contact_user_id=student_id, contact_category="Students"))
        if not thread:
            contact = db.get(User, student_id)
            thread = TrainerDirectThread(
                id=student_thread_id(trainer_id, student_id), college_id=contact.college_id,
                trainer_user_id=trainer_id, contact_user_id=contact.id, contact_name=contact.name,
                contact_category="Students", contact_role_chip="Student", avatar_initials=contact.avatar_initials,
                pref_language="Prefers English", last_message_time="")
            db.add(thread)
        db.commit()
        return {"success": True, "thread_id": thread.id}
    if other and other.college_id != current_user.college_id:
        other = None
    if not other:
        raise HTTPException(status_code=404, detail="User not found")
    ok, why = can_message(current_user.role, other.role)
    if not ok:
        record_audit(db, current_user, "thread.blocked", "user", other.id, {"to_role": other.role})
        db.commit()
        raise HTTPException(status_code=403, detail=why)
    if {normalize_role(current_user.role), normalize_role(other.role)} == {"parent", "trainer"}:
        parent_id, trainer_uid = (current_user.sub, other.id) if normalize_role(current_user.role) == "parent" else (other.id, current_user.sub)
        child_batches = db.execute(select(Student.batch_id).join(ParentStudent, ParentStudent.student_id == Student.id).where(ParentStudent.parent_user_id == parent_id)).scalars().all()
        teaches = db.execute(select(BatchTrainer.id).join(Trainer, Trainer.id == BatchTrainer.trainer_id)
                             .where(Trainer.user_id == trainer_uid, BatchTrainer.batch_id.in_(child_batches or ["_"]))).first()
        if not teaches:
            raise HTTPException(status_code=403, detail="Parents can message only their child's trainers.")
    trainer_id, contact = (current_user.sub, other) if normalize_role(current_user.role) == "trainer" else (other.id, db.execute(select(User).filter_by(id=current_user.sub)).scalar_one())
    existing = db.execute(select(TrainerDirectThread).filter_by(trainer_user_id=trainer_id, contact_user_id=contact.id)).scalars().first()
    if existing:
        return {"success": True, "thread_id": existing.id}
    t = TrainerDirectThread(id=f"th_{uuid.uuid4().hex[:12]}", college_id=current_user.college_id, trainer_user_id=trainer_id,
                            contact_user_id=contact.id, contact_name=contact.name,
                            contact_category="Parents" if contact.role == "parent" else "College",
                            contact_role_chip="Parent" if contact.role == "parent" else "College", avatar_initials=contact.avatar_initials,
                            pref_language="Prefers Tamil" if contact.language_pref == "ta" else "Prefers English",
                            last_message_preview="", last_message_time="")
    db.add(t)
    db.commit()
    return {"success": True, "thread_id": t.id}


def purge_expired_messages(db: Session, college_id: str, now: Optional[datetime.datetime] = None) -> int:
    """Retention policy (college setting): delete group messages older than the limit."""
    now = now or datetime.datetime.utcnow()
    college = db.execute(select(College).filter_by(id=college_id)).scalar_one_or_none()
    days = college.chat_retention_days if college and college.chat_retention_days else 365
    cutoff = now - datetime.timedelta(days=days)
    old = db.execute(select(GroupMessage.id).where(GroupMessage.college_id == college_id, GroupMessage.created_at < cutoff)).scalars().all()
    if old:
        db.execute(delete(MessageReaction).where(MessageReaction.message_id.in_(old)))
        db.execute(delete(MessageReport).where(MessageReport.message_id.in_(old)))
        db.execute(delete(GroupMessage).where(GroupMessage.id.in_(old)))
    return len(old)


@router.post("/admin/jobs/chat-retention")
def run_retention(current_user: TokenPayload = Depends(require_role(["college_admin", "irep_admin"])), db: Session = Depends(get_db)):
    n = purge_expired_messages(db, current_user.college_id)
    record_audit(db, current_user, "job.chat_retention", "college", current_user.college_id, {"deleted": n})
    db.commit()
    return {"success": True, "deleted": n}


@router.websocket("/ws/groups/{group_id}")
async def group_socket(websocket: WebSocket, group_id: str, token: Optional[str] = None):
    payload = websocket_user(token)          # local or Keycloak token, and still active
    if not payload or payload.role not in GROUP_ROLES:
        await websocket.close(code=4401)
        return
    db = SessionLocal()
    try:
        _membership(db, group_id, payload)
    except HTTPException:
        await websocket.close(code=4404)
        return
    finally:
        db.close()
    channel = f"group:{group_id}"
    await hub.subscribe(channel, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        await hub.unsubscribe(channel, websocket)


# ---------------------------------------------------------------- screen 34 (S10): the college's own terms

class TermIn(BaseModel):
    term: str = Field(min_length=2, max_length=64)
    action: str = "flag"


@router.get("/college/moderation/terms")
def list_terms(current_user: TokenPayload = Depends(college_staff), db: Session = Depends(get_db)):
    from models.schema import ModerationTerm
    rows = db.execute(select(ModerationTerm).where(ModerationTerm.college_id == current_user.college_id).order_by(ModerationTerm.term)).scalars().all()
    return {"terms": [{"id": t.id, "term": t.term, "action": t.action} for t in rows]}


@router.post("/college/moderation/terms", status_code=201)
def add_term(req: TermIn, current_user: TokenPayload = Depends(college_staff), db: Session = Depends(get_db)):
    from models.schema import ModerationTerm
    if req.action not in ("block", "flag"):
        raise HTTPException(status_code=422, detail="action must be block or flag")
    term = req.term.strip().lower()
    if db.execute(select(ModerationTerm.id).where(ModerationTerm.college_id == current_user.college_id, ModerationTerm.term == term)).first():
        raise HTTPException(status_code=409, detail="That term is already on the list")
    t = ModerationTerm(id=f"mt_{uuid.uuid4().hex[:14]}", college_id=current_user.college_id, term=term, action=req.action, created_by=current_user.sub)
    db.add(t)
    record_audit(db, current_user, "moderation.term_added", "moderation_term", t.id, {"term": term, "action": req.action})
    db.commit()
    return {"id": t.id, "term": t.term, "action": t.action}


@router.delete("/college/moderation/terms/{term_id}")
def delete_term(term_id: str, current_user: TokenPayload = Depends(college_staff), db: Session = Depends(get_db)):
    from models.schema import ModerationTerm
    t = db.execute(select(ModerationTerm).where(ModerationTerm.id == term_id, ModerationTerm.college_id == current_user.college_id)).scalar_one_or_none()
    if t is None:
        raise HTTPException(status_code=404, detail="Term not found")
    db.delete(t)
    record_audit(db, current_user, "moderation.term_removed", "moderation_term", term_id, {"term": t.term})
    db.commit()
    return {"deleted": term_id}
