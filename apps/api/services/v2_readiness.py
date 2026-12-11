"""Evidence-based V2 readiness preview; no hiring eligibility decision."""
from datetime import datetime, timezone
from sqlalchemy import select, func
from services.v2_foundation import PolicyError

POLICY_VERSION = "v2-preview-1"
WEIGHTS = {"courses":20, "assessments":35, "coding":35, "attendance":10}
LABELS = {"courses":"Course completion", "assessments":"Assessment performance",
          "coding":"Coding performance", "attendance":"Confirmed attendance"}
GRADED = ("Accepted","Wrong Answer","Compile Error","Runtime Error","Time Limit Exceeded")

def utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)

def component(key, earned, possible, observed, assigned, note):
    value = round(100*earned/possible,2) if possible else None
    return {"key":key,"label":LABELS[key],"weight":WEIGHTS[key],"score":value,
            "observed":observed,"assigned":assigned,"note":note}

class Readiness:
    def __init__(self,f,courses,coding,assessments,classroom):
        self.f=f
        self.courses=courses
        self.coding=coding
        self.assessments=assessments
        self.classroom=classroom

    def report(self,c,student,now=None):
        self.f._role(c,student,"student")
        now=now or utcnow()
        bid=c.scalar(select(self.f.enrollment.c.batch_id).where(self.f.enrollment.c.student_id==student))
        base={"student_id":student,"batch_id":None,"policy_version":POLICY_VERSION,
              "computed_at":now.isoformat()+"Z","mode":"preview","score":None,
              "coverage_weight":0,"status":"Awaiting allocation","components":[]}
        if not bid or not self.f.student_access(c,student,bid):
            return base
        base["batch_id"]=bid
        cs,lab,a,live=self.courses,self.coding,self.assessments,self.classroom

        # Completion is engagement evidence, not proof of mastery.
        lesson_ids=list(c.scalars(select(cs.lesson.c.id).join(cs.module,
            cs.module.c.id==cs.lesson.c.module_id).join(cs.course,
            cs.course.c.id==cs.module.c.course_id).where(
            cs.course.c.batch_id==bid,cs.course.c.status=="published")))
        done=c.scalar(select(func.count()).select_from(cs.progress).where(
            cs.progress.c.student_id==student,cs.progress.c.lesson_id.in_(lesson_ids))) if lesson_ids else 0
        # An assigned lesson is observable as completed/not completed; no assignments means missing.
        parts=[component("courses",done,len(lesson_ids),len(lesson_ids),len(lesson_ids),
            "Student-marked completion of published lessons; not a mastery measure.")]

        tests=c.execute(select(a.test.c.id,a.test.c.questions).where(
            a.test.c.batch_id==bid,a.test.c.status=="published")).mappings().all()
        test_ids=[t["id"] for t in tests]
        attempts={r["test_id"]:r for r in c.execute(select(a.attempt).where(
            a.attempt.c.student_id==student,a.attempt.c.test_id.in_(test_ids))).mappings()} if test_ids else {}
        earned=possible=observed=0
        for test in tests:
            r=attempts.get(test["id"])
            if not r:
                continue
            # An expired attempt uses its saved answers, even before a later write finalizes it.
            if r["status"]=="active" and now>=r["deadline"]:
                points=sum(q["marks"] for q in test["questions"] if r["answers"].get(q["id"])==q["correct"])
            elif r["status"] in ("submitted","expired") and r["score"] is not None:
                points=r["score"]
            else:
                continue
            maximum=sum(q["marks"] for q in test["questions"])
            if maximum>0 and 0<=points<=maximum:
                earned+=points;possible+=maximum;observed+=1
        parts.append(component("assessments",earned,possible,observed,len(tests),
            "Marks earned / maximum marks across completed or expired attempts. Unattempted tests are missing evidence."))

        problem_ids=list(c.scalars(select(lab.problem.c.id).where(
            lab.problem.c.batch_id==bid,lab.problem.c.status=="published")))
        best={}
        if problem_ids:
            for r in c.execute(select(lab.sub.c.problem_id,lab.sub.c.passed,lab.sub.c.total).where(
                lab.sub.c.student_id==student,lab.sub.c.problem_id.in_(problem_ids),
                lab.sub.c.status.in_(GRADED),lab.sub.c.passed.is_not(None),lab.sub.c.total>0)).mappings():
                if 0<=r["passed"]<=r["total"]:
                    best[r["problem_id"]]=max(best.get(r["problem_id"],0),r["passed"]/r["total"])
        parts.append(component("coding",sum(best.values()),len(best),len(best),len(problem_ids),
            "Best real judged test-pass ratio per attempted problem. Ungraded, unavailable and judging attempts excluded."))

        attendance=list(c.scalars(select(live.roster.c.attendance).join(live.session,
            live.session.c.id==live.roster.c.session_id).where(
            live.session.c.batch_id==bid,live.session.c.status=="ended",live.roster.c.student_id==student)))
        present=attendance.count("Present"); absent=attendance.count("Absent")
        parts.append(component("attendance",present,present+absent,present+absent,
            len(attendance)-attendance.count("Excused"),
            "Trainer-confirmed present / (present + absent). Excused, unmarked and preview joins do not count."))

        # Coverage is weight-adjusted fraction of assigned items with usable evidence.
        coverage=round(sum(p["weight"]*p["observed"]/p["assigned"] for p in parts if p["assigned"]),2)
        complete=all(p["score"] is not None and p["observed"]==p["assigned"] for p in parts)
        base.update(components=parts,coverage_weight=coverage,
                    status="Evidence complete (preview)" if complete else "Insufficient evidence",
                    score=round(sum(p["score"]*p["weight"]/100 for p in parts),2) if complete else None)
        return base

    def batch_reports(self,c,trainer,bid,now=None):
        if not self.f.trainer_access(c,trainer,bid):
            raise PolicyError("Batch not available")
        now=now or utcnow()
        ids=c.scalars(select(self.f.enrollment.c.student_id).where(
            self.f.enrollment.c.batch_id==bid).order_by(self.f.enrollment.c.student_id)).all()
        return [self.report(c,s,now) for s in ids if self.f.student_access(c,s,bid)]


    def college_scope(self,c,viewer):
        actor=self.f._role(c,viewer,"v2_college_viewer")
        college=self.f._row(c,self.f.colleges,self.f.colleges.c.id==actor["college_id"])
        if not college or college["status"]!="active":
            raise PolicyError("College not available")
        return college

    def college_reports(self,c,viewer,offset=0,limit=50,now=None):
        college=self.college_scope(c,viewer)
        f=self.f
        source=f.aff.join(f.users,f.users.c.id==f.aff.c.user_id)
        cond=(f.aff.c.college_id==college["id"]) & (f.aff.c.status=="verified") & (
            f.users.c.role=="student") & f.users.c.is_active.is_(True)
        total=c.scalar(select(func.count()).select_from(source).where(cond))
        rows=c.execute(select(f.aff.c.user_id,f.users.c.name,f.aff.c.register_no,
            f.aff.c.program,f.aff.c.study_year).select_from(source).where(cond)
            .order_by(f.aff.c.user_id).offset(offset).limit(limit)).mappings().all()
        now=now or utcnow()
        items=[]
        for row in rows:
            if not f.college_readiness_access(c,viewer,row["user_id"]):
                continue
            r=self.report(c,row["user_id"],now)
            items.append({"student_id":row["user_id"],"name":row["name"] or row["user_id"],
                "register_no":row["register_no"],"program":row["program"],"study_year":row["study_year"],
                "allocated":r["batch_id"] is not None,"score":r["score"],
                "coverage_weight":r["coverage_weight"],"status":r["status"]})
        return {"college_name":college.get("name") or college["id"],"total":total,
                "offset":offset,"limit":limit,"items":items,"policy_version":POLICY_VERSION}

    def college_detail(self,c,viewer,student,now=None):
        self.college_scope(c,viewer)
        if not self.f.college_readiness_access(c,viewer,student):
            raise PolicyError("Student not available")
        r=self.report(c,student,now)
        return {k:r[k] for k in ("student_id","policy_version","computed_at","mode",
            "score","coverage_weight","status","components")}
