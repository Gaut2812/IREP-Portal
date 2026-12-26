"""Program-wide definitions and group-specific teaching, release and resource permissions."""
import datetime
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from core.database import Base
from core.security import TokenPayload, PLATFORM_TENANT
from models.schema import (Batch, BatchTrainer, Branch, CourseTopic, LiveMeeting, ProgramBatch, Recording, SessionItem,
                           Student, SyllabusModule, Trainer, TrainingProgram, User)
from routers import media, syllabus as api, trainer_courses as library
from services import recording as live_recording, storage as storage_service
from services.courses import visible_courses


@pytest.fixture(scope="session", autouse=True)
def token_test_users():
    yield


def actor(uid, role="trainer"):
    return TokenPayload(sub=uid, college_id="college", role=role)


a, b = actor("a"), actor("b")
shared = {"shared_program_id": "program", "group_count": 2}


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(Branch(id="branch",college_id=PLATFORM_TENANT,name="Program",code="P"))
        db.flush()
        for uid in ("a","b","s1","s2"):
            db.add(User(id=uid, name=uid, role="student" if uid.startswith("s") else "trainer",
                        email=uid+"@test.invalid", college_id="college", hashed_password="fixture"))
        for pid in ("program","other"):
            db.add(TrainingProgram(id=pid, name=pid, track="Engineering"))
        for gid in ("one","two","three"):
            db.add(Batch(id=gid, branch_id="branch", name=gid, short_name=gid, college_id=PLATFORM_TENANT, semester=5))
        db.flush()
        for uid in ("a","b"):
            db.add(Trainer(id="t"+uid, user_id=uid, college_id="college"))
        db.flush()
        for gid in ("one","two","three"):
            db.add(ProgramBatch(batch_id=gid, program_id="other" if gid=="three" else "program", capacity=10))
            db.add(BatchTrainer(id="bt"+gid, college_id=PLATFORM_TENANT, batch_id=gid,
                               trainer_id="tb" if gid=="two" else "ta"))
        for uid,gid in (("s1","one"),("s2","two")):
            db.add(Student(id=uid, user_id=uid, batch_id=gid, college_id="college", register_no=uid, semester=5))
        db.commit()
        yield db
    engine.dispose()


def entry(title, order):
    return api.EntryIn(title=title, position=order, **shared)


def test_order_and_shared_confirmation(db):
    for invalid in (True, 0, -1, 1.5, 10000):
        with pytest.raises(ValidationError):
            entry("Bad", invalid)
    with pytest.raises(HTTPException) as conflict:
        api.add_module("one", api.EntryIn(title="Unconfirmed", position=1), a, db)
    assert conflict.value.status_code == 409
    db.rollback()
    m = api.add_module("one", entry("Alpha",1), a, db)["id"]
    n = api.add_module("one", entry("Beta",2), a, db)["id"]
    api.edit_module("one", m, entry("Updated",1), a, db)
    t = api.add_topic("one", m, entry("Read",1), a, db)["id"]
    u = api.add_topic("one", m, entry("Write",2), a, db)["id"]
    v = api.add_topic("one", n, entry("Test",1), a, db)["id"]
    api.edit_topic("one", t, entry("Review",1), a, db)

    def move(kind, row, neighbor):
        api.move_entry("one", kind, row, api.MoveIn(position=1, neighbor_id=neighbor, **shared), a, db)

    for operation, status in (
        (lambda: api.add_module("one",entry("Dupe",1),a,db),409),
        (lambda: api.edit_topic("one",u,entry("Dupe",1),a,db),409),
        (lambda: api.add_topic("one",m,entry("Dupe",1),a,db),409),
        (lambda: api.edit_module("two",m,entry("Denied",3),a,db),404),
        (lambda: api.edit_topic("three",t,entry("Stale",3),a,db),409),
        (lambda: api.edit_topic("three",t,api.EntryIn(title="Denied", position=3, shared_program_id="other"),a,db),404),
        (lambda: move("topics",t,v),404),
    ):
        with pytest.raises(HTTPException) as denied:
            operation()
        assert denied.value.status_code == status
        db.rollback()
    move("modules",m,n)
    move("topics",t,u)
    modules = api.trainer_syllabus("two",b,db)["modules"]
    assert [item["title"] for item in modules] == ["Beta","Updated"]
    assert [item["title"] for item in modules[1]["topics"]] == ["Write","Review"]
    assert not api.trainer_syllabus("three",a,db)["modules"]
    assert db.scalar(select(SyllabusModule).where(SyllabusModule.id==m)).position == 2


def test_group_specific_teaching_and_release(db, monkeypatch):
    m = api.add_module("one",entry("Foundations",1),a,db)["id"]
    t = api.add_topic("one",m,entry("Practical",1),a,db)["id"]
    api.add_topic("one",m,entry("Pending",2),a,db)
    now = datetime.datetime.now()
    session = SessionItem(id="session",college_id=PLATFORM_TENANT,batch_id="one",title="Workshop",
                          syllabus_topic_id=t,scheduled_start=now,scheduled_end=now+datetime.timedelta(hours=1),
                          trainer_name="a")
    db.add(session)
    db.commit()
    def overview():
        return api.trainer_syllabus("one",a,db)
    assert overview()["modules"][0]["topics"][0]["status"]=="Upcoming"
    assert overview()["summary"]["completed"]==0
    session.scheduled_end=now-datetime.timedelta(days=1)
    session.scheduled_start=session.scheduled_end-datetime.timedelta(hours=1)
    db.commit()
    assert overview()["summary"]["completed"]==0
    meeting=LiveMeeting(id="lm",session_id=session.id,college_id=PLATFORM_TENANT,provider="livekit",
                        started_at=session.scheduled_start,ended_at=session.scheduled_end)
    db.add(meeting)
    # the trainer's LiveKit recording of this class, finished by the recorder's report (plan v1.2 PR 6)
    db.add(Recording(id="rec_lk",college_id=PLATFORM_TENANT,batch_id="one",session_id=session.id,title="Workshop",
                     storage_key="recordings/x/session/rec_lk.mp4",storage="s3",egress_id="EG_1",status="processing",
                     started_by="a"))
    db.flush()
    monkeypatch.setattr("services.quotas.can_store_recording", lambda *args: True)
    live_recording.apply_egress(db,db.get(Recording,"rec_lk"),{"egressId":"EG_1","status":"EGRESS_COMPLETE",
        "fileResults":[{"size":"1048576","duration":"1500000000000"}]})
    db.commit()
    data=overview()
    assert data["summary"]=={"modules":1,"topics":2,"completed":1,"published":0,"percent":50}
    rec=data["recordings"][0]
    assert rec["duration_seconds"]==1500 and rec["topic"]=="Practical"
    signed = urlsplit(api.preview_recording(rec["id"],a,db)["url"])
    assert "trainer-replay" in signed.path
    params = parse_qs(signed.query)
    def play():
        return media.trainer_replay(rec["id"],"ta",int(params["exp"][0]),params["sig"][0],"bytes=0-99",db)
    class Bucket:
        def signed_url(self, key, expires_seconds=900):
            return f"https://bucket.example/{key}?sig"
    storage_service.set_recording_storage_factory(lambda: Bucket())
    try:
        assert play().headers["location"] == "https://bucket.example/recordings/x/session/rec_lk.mp4?sig"
    finally:
        storage_service.set_recording_storage_factory(None)
    with pytest.raises(HTTPException) as invalid:
        media.trainer_replay(rec["id"],"tb",int(params["exp"][0]),params["sig"][0],None,db)
    assert invalid.value.status_code == 403
    publish=api.RecordingIn(title="Workshop replay",publish=True,batch_id="one")
    for operation in (lambda: api.preview_recording(rec["id"],b,db),
                      lambda: api.manage_recording(rec["id"],publish,b,db),
                      lambda: api.manage_recording(rec["id"],publish.model_copy(update={"batch_id":"three"}),a,db)):
        with pytest.raises(HTTPException) as denied:
            operation()
        assert denied.value.status_code==404
        db.rollback()
    def student(uid):
        return str(api.student_syllabus(actor(uid,"student"),db))
    assert rec["id"] not in student("s1")
    api.manage_recording(rec["id"],publish,a,db)
    assert overview()["summary"]["published"]==1
    assert rec["id"] in student("s1") and rec["id"] not in student("s2")
    assert api.trainer_syllabus("two",b,db)["summary"]["percent"]==0
    assert not api.trainer_syllabus("two",b,db)["recordings"]
    assert api.manage_recording(rec["id"],api.RecordingIn(title="New title"),a,db)["published"]
    api.manage_recording(rec["id"],publish.model_copy(update={"publish":False}),a,db)
    assert rec["id"] not in student("s1")
    db.delete(db.get(BatchTrainer, "btone"))
    db.commit()
    storage_service.set_recording_storage_factory(lambda: Bucket())
    with pytest.raises(HTTPException) as removed:
        play()
    storage_service.set_recording_storage_factory(None)
    assert removed.value.status_code == 404


def test_library_link_and_mutations(db):
    m=api.add_module("one",entry("Module",1),a,db)["id"]
    t=api.add_topic("one",m,entry("Topic",1),a,db)["id"]
    req=library.CourseIn(batch_id="one",topic_id=t,title="Practice",description="Practice exercises",skill_key="dsa")
    with pytest.raises(HTTPException):
        library.create(req.model_copy(update={"batch_id":"three"}),a,db)
    db.rollback()
    cid=library.create(req,a,db)["id"]
    assert library.edit_course(cid,req.model_copy(update={"title":"Updated"}),a,db)["topic_id"]==t
    lesson=library.LessonIn(title="First",body="Content",duration_min=5)
    lid=library.add(cid,lesson,a,db)["id"]
    library.edit_lesson(cid,lid,lesson.model_copy(update={"title":"Edited"}),a,db)
    assert library.detail(cid,a,db)["items"][0]["title"]=="Edited"
    with pytest.raises(HTTPException):
        library.delete_course(cid,b,db)
    db.rollback()
    library.delete_lesson(cid,lid,a,db)
    library.delete_course(cid,a,db)
    assert not db.get(CourseTopic,cid)
    cid=library.create(req,a,db)["id"]
    library.add(cid,lesson,a,db)
    library.publish(cid,a,db)
    assert cid in [c.id for c in visible_courses(db,db.get(Student,"s1"))]
    assert cid not in [c.id for c in visible_courses(db,db.get(Student,"s2"))]
    with pytest.raises(HTTPException) as denied:
        library.delete_course(cid,a,db)
    assert denied.value.status_code==409
