import pytest
from sqlalchemy import create_engine, MetaData, Table, Column, String, Boolean, insert, update
from sqlalchemy.exc import IntegrityError
from services.v2_foundation import Foundation, PolicyError


@pytest.fixture(scope="session", autouse=True)
def token_test_users():
    """Override the legacy autouse fixture: these tests use only their own SQLite DB."""
    yield


@pytest.fixture
def setup():
    md = MetaData()
    users = Table('users', md, Column('id', String, primary_key=True), Column('role', String),
                  Column('college_id', String), Column('is_active', Boolean), Column('name', String))
    colleges = Table('colleges', md, Column('id', String, primary_key=True), Column('status', String), Column('name', String))
    branches = Table('branches', md, Column('id', String, primary_key=True), Column('college_id', String))
    f = Foundation(md)
    engine = create_engine('sqlite://')
    with engine.begin() as c:
        c.exec_driver_sql('PRAGMA foreign_keys=ON')
        md.create_all(c)
        c.execute(insert(colleges), [dict(id=x, status='active') for x in ('c1','c2')])
        c.execute(insert(branches), [dict(id='d1', college_id='c1'), dict(id='d2', college_id='c2')])
        c.execute(insert(users), [dict(id=i, role=r, college_id=co, is_active=True) for i,r,co in [
            ('admin','irep_admin','c1'), ('s1','student','c1'), ('s2','student','c2'),
            ('s3','student','c1'), ('t1','trainer','c1'), ('t2','trainer','c2'),
            ('co1','college_admin','c1'), ('co2','college_admin','c2')]])
    yield engine, f
    engine.dispose()


def submit(c, f, student='s1', college='c1', branch='d1', **kwargs):
    args = dict(college_id=college, branch_id=branch, register_no='abc', program='AI', evidence_ref='private/proof', email_verified=True)
    args.update(kwargs)
    f.submit_affiliation(c, student, **args)


def verified(c,f,s='s1',co='c1',d='d1',**kwargs):
    submit(c,f,s,co,d,**kwargs)
    f.review(c,'admin',s,'verified')


def batch(c,f,b='b1',capacity=2,program='AI'):
    f.create_batch(c,'admin',b,program,capacity)
    f.assign_trainer(c,'admin',b,'t1')


def test_cross_college_training_and_readiness(setup):
    e,f=setup
    with e.begin() as c:
        verified(c,f); verified(c,f,'s2','c2','d2'); batch(c,f)
        assert f.allocate(c,'admin','s1','b1')=='allocated'
        assert f.allocate(c,'admin','s2','b1')=='allocated'
        assert f.student_access(c,'s1','b1') and f.student_access(c,'s2','b1')
        assert f.trainer_access(c,'t1','b1') and not f.trainer_access(c,'t2','b1')
        assert f.college_readiness_access(c,'co1','s1') and not f.college_readiness_access(c,'co1','s2')
        assert f.college_readiness_access(c,'co2','s2')


@pytest.mark.parametrize('actor', ['co1','s1','t1'])
def test_nonstaff_cannot_allocate_or_review(setup,actor):
    e,f=setup
    with e.begin() as c:
        submit(c,f); batch(c,f)
        with pytest.raises(PolicyError): f.review(c,actor,'s1','verified')
        with pytest.raises(PolicyError): f.allocate(c,actor,'s1','b1')
        with pytest.raises(PolicyError): f.create_batch(c,actor,'b2','AI',5)
        with pytest.raises(PolicyError): f.assign_trainer(c,actor,'b1','t2')


def test_pending_and_email_and_department(setup):
    e,f=setup
    with e.begin() as c:
        with pytest.raises(PolicyError): submit(c,f,email_verified=False)
        with pytest.raises(PolicyError): submit(c,f,branch='d2')
        submit(c,f); batch(c,f)
        with pytest.raises(PolicyError): f.allocate(c,'admin','s1','b1')
        assert not f.student_access(c,'s1','b1')
        assert not f.college_readiness_access(c,'co1','s1')


def test_capacity_transfer_and_idempotence(setup):
    e,f=setup
    with e.begin() as c:
        verified(c,f); verified(c,f,'s2','c2','d2'); batch(c,f,capacity=1); batch(c,f,'b2')
        f.allocate(c,'admin','s1','b1')
        assert f.allocate(c,'admin','s1','b1')=='unchanged'
        with pytest.raises(PolicyError): f.allocate(c,'admin','s2','b1')
        with pytest.raises(PolicyError): f.allocate(c,'admin','s1','b2')
        assert f.allocate(c,'admin','s1','b2',transfer=True)=='transferred'
        assert not f.student_access(c,'s1','b1') and f.student_access(c,'s1','b2')
        assert f.allocate(c,'admin','s2','b1')=='allocated'


def test_correction_and_duplicate(setup):
    e,f=setup
    with e.begin() as c:
        submit(c,f); f.review(c,'admin','s1','correction'); submit(c,f,register_no='xyz')
        f.review(c,'admin','s1','verified')
        with pytest.raises(PolicyError): submit(c,f)
        with pytest.raises(PolicyError): f.review(c,'admin','s1','rejected')
    with pytest.raises(IntegrityError):
        with e.begin() as c: submit(c,f,'s3',register_no='XYZ')


def test_program_trainer_and_suspension(setup):
    e,f=setup
    with e.begin() as c:
        verified(c,f); batch(c,f,'wrong',program='Cloud'); f.create_batch(c,'admin','unassigned','AI',1)
        with pytest.raises(PolicyError): f.allocate(c,'admin','s1','wrong')
        with pytest.raises(PolicyError): f.allocate(c,'admin','s1','unassigned')
        batch(c,f); f.allocate(c,'admin','s1','b1')
        c.execute(update(f.users).where(f.users.c.id=='t1').values(is_active=False))
        assert not f.trainer_access(c,'t1','b1')
        c.execute(update(f.colleges).where(f.colleges.c.id=='c1').values(status='suspended'))
        assert not f.student_access(c,'s1','b1') and not f.college_readiness_access(c,'co1','s1')


def test_v2_course_authorization_and_progress(setup):
    from services.v2_courses import Courses
    e,f=setup
    cs=Courses(f)
    f.aff.metadata.create_all(e)
    with e.begin() as c:
        verified(c,f); verified(c,f,'s2','c2','d2'); verified(c,f,'s3',register_no='other')
        batch(c,f); batch(c,f,'b2')
        f.allocate(c,'admin','s1','b1'); f.allocate(c,'admin','s2','b1'); f.allocate(c,'admin','s3','b2')
        with pytest.raises(PolicyError): cs.create(c,'t2','c0','b1','Python','Basics')
        with pytest.raises(PolicyError): cs.create(c,'co1','c0','b1','Python','Basics')
        cs.create(c,'t1','c1','b1','Python','Basics')
        assert cs.student_list(c,'s1') == []
        with pytest.raises(PolicyError): cs.detail(c,'s1','c1',student=True)
        with pytest.raises(PolicyError): cs.publish(c,'t1','c1')
        cs.add_module(c,'t1','c1','m1','Introduction')
        with pytest.raises(PolicyError): cs.publish(c,'t1','c1')
        cs.add_lesson(c,'t1','c1','m1','l1','Variables','Python variables')
        with pytest.raises(PolicyError): cs.publish(c,'t2','c1')
        cs.publish(c,'t1','c1')
        assert len(cs.student_list(c,'s1')) == len(cs.student_list(c,'s2')) == 1
        assert cs.student_list(c,'s3') == []
        with pytest.raises(PolicyError): cs.detail(c,'s3','c1',student=True)
        with pytest.raises(PolicyError): cs.complete(c,'s3','c1','l1')
        with pytest.raises(PolicyError): cs.add_lesson(c,'t1','c1','m1','l2','New','Text')
        assert cs.complete(c,'s1','c1','l1') == 'completed'
        assert cs.complete(c,'s1','c1','l1') == 'unchanged'
        assert cs.detail(c,'s1','c1',student=True)['modules'][0]['lessons'][0]['completed']
        assert not cs.detail(c,'s2','c1',student=True)['modules'][0]['lessons'][0]['completed']
        f.allocate(c,'admin','s1','b2',transfer=True)
        assert cs.student_list(c,'s1') == []
        with pytest.raises(PolicyError): cs.complete(c,'s1','c1','l1')


def test_v2_coding_scope_hidden_and_submission(setup):
    from services.v2_coding import Coding
    e,f=setup
    lab=Coding(f)
    f.aff.metadata.create_all(e)
    with e.begin() as c:
        verified(c,f); verified(c,f,'s2','c2','d2'); verified(c,f,'s3',register_no='other')
        batch(c,f); batch(c,f,'b2')
        f.allocate(c,'admin','s1','b1'); f.allocate(c,'admin','s2','b1'); f.allocate(c,'admin','s3','b2')
        with pytest.raises(PolicyError): lab.create(c,'t2','p0','b1','Sum','Read two integers','Easy')
        with pytest.raises(PolicyError): lab.create(c,'co1','p0','b1','Sum','Read two integers','Easy')
        lab.create(c,'t1','p1','b1','Sum','Read two integers','Easy')
        assert lab.listing(c,'s1') == []
        with pytest.raises(PolicyError): lab.publish(c,'t1','p1')
        lab.add_case(c,'t1','p1','1 2','3',False)
        with pytest.raises(PolicyError): lab.publish(c,'t1','p1')
        lab.add_case(c,'t1','p1','99 100','199',True)
        with pytest.raises(PolicyError): lab.add_case(c,'t1','p1','99 100','200',True)
        lab.publish(c,'t1','p1')
        assert len(lab.detail(c,'s1','p1')['cases']) == 1
        assert 'cases' not in lab.listing(c,'s1')[0]
        assert len(lab.detail(c,'t1','p1',True)['cases']) == 2
        assert lab.listing(c,'s3') == []
        with pytest.raises(PolicyError): lab.detail(c,'s3','p1')
        with pytest.raises(PolicyError): lab.submit(c,'s3','p1','sub0','python','print(3)',False)
        with pytest.raises(PolicyError): lab.add_case(c,'t1','p1','0 0','0',True)
        lab.submit(c,'s1','p1','sub1','python','print(3)',False)
        assert lab.history(c,'s1','p1')[0]['status'] == 'Ungraded'
        assert lab.history(c,'s1','p1')[0]['passed'] is None
        assert lab.history(c,'s2','p1') == []
        with pytest.raises(PolicyError): lab.submit(c,'s1','p1','sub2','python','print(3)',False)
        with pytest.raises(PolicyError): lab.finish(c,'sub1','Accepted',2,2)
        lab.submit(c,'s2','p1','sub3','python','print(3)',True)
        lab.finish(c,'sub3','Wrong Answer',1,2)
        assert lab.history(c,'s2','p1')[0]['passed'] == 1
        f.allocate(c,'admin','s1','b2',transfer=True)
        with pytest.raises(PolicyError): lab.history(c,'s1','p1')
        assert len(lab.history(c,'t1','p1',True)) == 1


def test_v2_assessment_scope_timer_and_scoring(setup):
    from datetime import datetime, timedelta
    from services.v2_assessments import Assessments
    e,f=setup
    a=Assessments(f)
    f.aff.metadata.create_all(e)
    now=datetime(2026,1,1,12)
    with e.begin() as c:
        verified(c,f); verified(c,f,'s2','c2','d2'); verified(c,f,'s3',register_no='other')
        batch(c,f); batch(c,f,'b2')
        f.allocate(c,'admin','s1','b1'); f.allocate(c,'admin','s2','b1'); f.allocate(c,'admin','s3','b2')
        with pytest.raises(PolicyError): a.create(c,'t2','a0','b1','Test','Instructions',5)
        a.create(c,'t1','a1','b1','Test','Instructions',5)
        assert a.listing(c,'s1') == []
        with pytest.raises(PolicyError): a.publish(c,'t1','a1')
        a.add_question(c,'t1','a1','2+2?', ['2','3','4','5'],2,3)
        a.add_question(c,'t1','a1','1+1?', ['1','2','3','4'],1,2)
        a.publish(c,'t1','a1')
        assert 'questions' not in a.listing(c,'s1')[0]
        with pytest.raises(PolicyError): a.start(c,'s3','a1','x',now)
        first=a.start(c,'s1','a1','x1',now)
        assert first['remaining_seconds']==300
        assert 'correct' not in first['questions'][0]
        assert a.start(c,'s1','a1','x2',now+timedelta(minutes=1))['id']=='x1'
        assert a.act(c,'s1','a1','answer','1',2,now+timedelta(seconds=5))['answers']=={'1':2}
        with pytest.raises(PolicyError): a.act(c,'s1','a1','answer','9',0,now+timedelta(seconds=6))
        final=a.act(c,'s1','a1','submit',now=now+timedelta(minutes=2))
        assert final['score']==3 and final['max_score']==5 and final['status']=='submitted'
        assert a.act(c,'s1','a1','answer','2',1,now+timedelta(minutes=3))['score']==3
        a.start(c,'s2','a1','x3',now)
        a.act(c,'s2','a1','answer','2',1,now+timedelta(seconds=5))
        expired=a.act(c,'s2','a1','answer','1',2,now+timedelta(minutes=5))
        assert expired['status']=='expired' and expired['score']==2
        assert len(a.results(c,'t1','a1',now+timedelta(minutes=6)))==2
        with pytest.raises(PolicyError): a.results(c,'t2','a1')
        with pytest.raises(PolicyError): a.add_question(c,'t1','a1','Late',['a','b','c','d'],0,1)
        f.allocate(c,'admin','s1','b2',transfer=True)
        with pytest.raises(PolicyError): a.start(c,'s1','a1','x4',now)


def test_v2_classroom_schedule_scope_and_attendance(setup):
    from datetime import datetime, timedelta, timezone
    from services.v2_classroom import Classroom
    e,f=setup
    live=Classroom(f)
    f.aff.metadata.create_all(e)
    now=datetime(2026,1,1,12)
    starts=(now+timedelta(minutes=5)).replace(tzinfo=timezone.utc)
    with e.begin() as c:
        verified(c,f); verified(c,f,'s2','c2','d2'); verified(c,f,'s3',register_no='other')
        batch(c,f); batch(c,f,'b2')
        f.allocate(c,'admin','s1','b1'); f.allocate(c,'admin','s2','b1'); f.allocate(c,'admin','s3','b2')
        with pytest.raises(PolicyError): live.schedule(c,'t2','l0','b1','Python','Agenda',starts,60,now)
        live.schedule(c,'t1','l1','b1','Python','Agenda',starts,60,now)
        with pytest.raises(PolicyError): live.schedule(c,'t1','l2','b2','Overlap','Agenda',starts,60,now)
        assert len(live.listing(c,'s1',now=now))==1
        assert live.listing(c,'s3',now=now)==[]
        with pytest.raises(PolicyError): live.start(c,'t2','l1',now)
        with pytest.raises(PolicyError): live.join(c,'s1','l1',now)
        assert live.start(c,'t1','l1',now)=='live'
        assert live.start(c,'t1','l1',now)=='unchanged'
        assert len(live.details(c,'t1','l1',now)['roster'])==2
        with pytest.raises(PolicyError): live.join(c,'s3','l1',now)
        assert live.join(c,'s1','l1',now)=='preview_joined'
        assert live.listing(c,'s1',now=now)[0]['attendance'] is None
        with pytest.raises(PolicyError): live.attendance(c,'t1','l1','s1','Present','Confirmed',now)
        with pytest.raises(PolicyError): live.join(c,'s1','l1',now+timedelta(hours=2))
        live.close(c,'t1','l1',now=now+timedelta(minutes=10))
        live.attendance(c,'t1','l1','s1','Present','Trainer confirmed demo',now)
        assert live.listing(c,'s1',now=now)[0]['attendance']=='Present'
        assert live.listing(c,'s2',now=now)[0]['attendance'] is None
        with pytest.raises(PolicyError): live.attendance(c,'t1','l1','s3','Present','Outside roster',now)
        with pytest.raises(PolicyError): live.join(c,'s1','l1',now)


def test_v2_lab_scope_and_monthly_quota(setup):
    from datetime import datetime,timedelta
    from services.v2_labs import Labs
    e,f=setup
    labs=Labs(f)
    f.aff.metadata.create_all(e)
    now=datetime(2026,1,1,12)
    with e.begin() as c:
        verified(c,f); verified(c,f,'s2','c2','d2'); verified(c,f,'s3',register_no='other')
        batch(c,f); batch(c,f,'b2')
        f.allocate(c,'admin','s1','b1'); f.allocate(c,'admin','s2','b1'); f.allocate(c,'admin','s3','b2')
        with pytest.raises(PolicyError): labs.create(c,'t2','bad','b1','GPU','Instructions','gpu',120)
        labs.create(c,'t1','g','b1','GPU','Instructions','gpu',120)
        labs.create(c,'t1','p','b1','CPU','Instructions','cpu',60)
        assert labs.listing(c,'s1')==[]
        labs.publish(c,'t1','g'); labs.publish(c,'t1','p')
        assert labs.listing(c,'s3')==[]
        with pytest.raises(PolicyError): labs.launch(c,'s3','g','x',now)
        first=labs.launch(c,'s1','g','x1',now)
        assert first['remaining_seconds']==7200 and first['mode']=='preview'
        assert labs.launch(c,'s1','g','x2',now)['id']=='x1'
        with pytest.raises(PolicyError): labs.launch(c,'s1','p','x3',now)
        with pytest.raises(PolicyError): labs.stop(c,'s2','x1',now)
        labs.stop(c,'s1','x1',now+timedelta(minutes=30))
        second=labs.launch(c,'s1','g','x4',now+timedelta(minutes=30))
        assert second['remaining_seconds']==5400
        assert labs.overview(c,'s1',now+timedelta(hours=2))['quota'][1]['remaining_seconds']==0
        with pytest.raises(PolicyError): labs.launch(c,'s1','g','x5',now+timedelta(hours=2))
        assert labs.launch(c,'s2','g','x6',now+timedelta(hours=2))['remaining_seconds']==7200
        assert labs.launch(c,'s1','p','x7',now+timedelta(hours=2))['remaining_seconds']==3600
        labs.stop(c,'s1','x7',now+timedelta(hours=2,minutes=1))
        assert labs.launch(c,'s1','g','x8',datetime(2026,2,1))['remaining_seconds']==7200
        f.allocate(c,'admin','s1','b2',transfer=True)
        with pytest.raises(PolicyError): labs.launch(c,'s1','g','x9',datetime(2026,2,1))
        assert labs.stop(c,'s1','x8',datetime(2026,2,1,0,1))['status']=='stopped'


def test_v2_readiness_evidence_and_scope(setup):
    from datetime import datetime,timedelta,timezone
    from services.v2_courses import Courses
    from services.v2_coding import Coding
    from services.v2_assessments import Assessments
    from services.v2_classroom import Classroom
    from services.v2_readiness import Readiness
    e,f=setup
    cs,code,a,live=Courses(f),Coding(f),Assessments(f),Classroom(f)
    rd=Readiness(f,cs,code,a,live)
    f.aff.metadata.create_all(e)
    now=datetime(2026,1,1,12)
    with e.begin() as c:
        verified(c,f); verified(c,f,'s2','c2','d2')
        batch(c,f)
        f.allocate(c,'admin','s1','b1')
        assert rd.report(c,'s2',now)['status']=='Awaiting allocation'
        assert rd.report(c,'s1',now)['score'] is None
        cs.create(c,'t1','c1','b1','Python','Learn')
        cs.add_module(c,'t1','c1','m1','Intro')
        cs.add_lesson(c,'t1','c1','m1','l1','Lesson','Text')
        cs.publish(c,'t1','c1')
        cs.complete(c,'s1','c1','l1')
        a.create(c,'t1','a1','b1','Quiz','Instructions',5)
        a.add_question(c,'t1','a1','2+2?',['1','2','3','4'],3,5)
        a.publish(c,'t1','a1')
        a.start(c,'s1','a1','at1',now)
        a.act(c,'s1','a1','answer','1',3,now)
        a.act(c,'s1','a1','submit',now=now)
        code.create(c,'t1','p1','b1','Sum','Statement','Easy')
        code.add_case(c,'t1','p1','1 2','3',False)
        code.add_case(c,'t1','p1','2 3','5',True)
        code.publish(c,'t1','p1')
        code.submit(c,'s1','p1','sub1','python','print(3)',False)
        live.schedule(c,'t1','ls1','b1','Class','Agenda',(now+timedelta(minutes=5)).replace(tzinfo=timezone.utc),60,now)
        live.start(c,'t1','ls1',now)
        live.join(c,'s1','ls1',now)
        live.close(c,'t1','ls1',now=now+timedelta(minutes=10))
        r=rd.report(c,'s1',now+timedelta(minutes=11))
        assert r['score'] is None and r['coverage_weight']==55
        assert [p['score'] for p in r['components']]==[100,100,None,None]
        # Fixture injects a graded record to test arithmetic, never the demo runner.
        c.execute(insert(code.sub).values(id='graded1',problem_id='p1',student_id='s1',
            language='python',source='test fixture',status='Wrong Answer',passed=1,total=2,created_at=now))
        live.attendance(c,'t1','ls1','s1','Present','Confirmed',now)
        r=rd.report(c,'s1',now+timedelta(minutes=11))
        assert r['coverage_weight']==100 and r['score']==82.5
        assert len(rd.batch_reports(c,'t1','b1',now))==1
        with pytest.raises(PolicyError): rd.batch_reports(c,'t2','b1',now)
        code.create(c,'t1','p2','b1','Another','Statement','Easy')
        code.add_case(c,'t1','p2','x','x',False)
        code.add_case(c,'t1','p2','y','y',True)
        code.publish(c,'t1','p2')
        r=rd.report(c,'s1',now+timedelta(minutes=11))
        assert r['score'] is None and r['coverage_weight']==82.5


def test_v2_college_readiness_isolation_and_privacy(setup):
    from services.v2_courses import Courses
    from services.v2_coding import Coding
    from services.v2_assessments import Assessments
    from services.v2_classroom import Classroom
    from services.v2_readiness import Readiness
    e,f=setup
    rd=Readiness(f,Courses(f),Coding(f),Assessments(f),Classroom(f))
    f.aff.metadata.create_all(e)
    with e.begin() as c:
        c.execute(update(f.users).where(f.users.c.id.in_(['co1','co2'])).values(role='v2_college_viewer'))
        verified(c,f); verified(c,f,'s2','c2','d2'); submit(c,f,'s3',register_no='pending')
        batch(c,f)
        f.allocate(c,'admin','s1','b1'); f.allocate(c,'admin','s2','b1')
        c.execute(update(f.users).where(f.users.c.id=='s1').values(college_id='c2'))
        page=rd.college_reports(c,'co1')
        assert page['total']==1 and [r['student_id'] for r in page['items']]==['s1']
        assert [r['student_id'] for r in rd.college_reports(c,'co2')['items']]==['s2']
        assert rd.college_reports(c,'co1',offset=1,limit=1)['items']==[]
        assert rd.college_detail(c,'co1','s1')['score'] is None
        assert 'batch_id' not in rd.college_detail(c,'co1','s1')
        assert 'evidence_ref' not in page['items'][0]
        with pytest.raises(PolicyError): rd.college_detail(c,'co1','s2')
        with pytest.raises(PolicyError): rd.college_detail(c,'co1','s3')
        with pytest.raises(PolicyError): rd.college_reports(c,'t1')
        with pytest.raises(PolicyError): f.create_batch(c,'co1','bad','AI',5)
        c.execute(update(f.colleges).where(f.colleges.c.id=='c1').values(status='inactive'))
        with pytest.raises(PolicyError): rd.college_reports(c,'co1')


def test_v2_recruitment_consent_and_college_routing(setup):
    from services.v2_recruitment import Recruitment
    e,f=setup
    r=Recruitment(f)
    f.aff.metadata.create_all(e)
    with e.begin() as c:
        c.execute(update(f.users).where(f.users.c.id.in_(['co1','co2'])).values(role='v2_college_viewer'))
        c.execute(update(f.users).where(f.users.c.id=='t2').values(role='v2_employer'))
        verified(c,f); verified(c,f,'s2','c2','d2')
        r.register(c,'t2','Demo Company','demo-proof')
        with pytest.raises(PolicyError): r.discover(c,'t2')
        with pytest.raises(PolicyError): r.review(c,'t1','t2','verified','demo')
        r.review(c,'admin','t2','verified','demo')
        assert r.discover(c,'t2')==[]
        with pytest.raises(PolicyError): r.share(c,'s1','Python',False)
        r.share(c,'s1','Python',True)
        candidate=r.discover(c,'t2')[0]
        assert set(candidate)=={'candidate_id','skills','program','college_name'}
        r.request_candidate(c,'t2','req1',candidate['candidate_id'],'Intern','Demo role')
        assert len(r.college_requests(c,'co1'))==1
        assert r.college_requests(c,'co2')==[]
        assert 'student_id' not in r.employer_requests(c,'t2')[0]
        r.revoke(c,'s1')
        assert r.discover(c,'t2')==[] and r.college_requests(c,'co1')==[]
        assert r.employer_requests(c,'t2')[0]['status']=='withdrawn'
        with pytest.raises(PolicyError): r.request_candidate(c,'t2','req2',candidate['candidate_id'],'Intern','Demo')
        r.share(c,'s1','Python',True)
        assert r.discover(c,'t2')[0]['candidate_id']!=candidate['candidate_id']
        r.review(c,'admin','t2','suspended','Demo suspension')
        with pytest.raises(PolicyError): r.discover(c,'t2')


def test_v2_recruitment_forwarding_response_and_withdrawal(setup):
    from services.v2_recruitment import Recruitment
    e,f=setup
    r=Recruitment(f)
    f.aff.metadata.create_all(e)
    with e.begin() as c:
        c.execute(update(f.users).where(f.users.c.id.in_(['co1','co2'])).values(role='v2_college_viewer'))
        c.execute(update(f.users).where(f.users.c.id=='t2').values(role='v2_employer'))
        verified(c,f); verified(c,f,'s2','c2','d2')
        r.register(c,'t2','Demo Company','demo-proof')
        r.review(c,'admin','t2','verified','demo')
        r.share(c,'s1','Python',True)
        candidate=r.discover(c,'t2')[0]['candidate_id']
        r.request_candidate(c,'t2','req1',candidate,'Intern','Demo role')
        assert r.student_requests(c,'s1')==[]
        with pytest.raises(PolicyError): r.student_decision(c,'s1','req1','accepted')
        with pytest.raises(PolicyError): r.college_decision(c,'co2','req1','forwarded')
        assert r.college_decision(c,'co1','req1','forwarded')=='forwarded'
        assert r.college_decision(c,'co1','req1','forwarded')=='forwarded'
        assert r.student_requests(c,'s2')==[]
        assert r.student_requests(c,'s1')[0]['status']=='forwarded'
        with pytest.raises(PolicyError): r.student_decision(c,'s2','req1','accepted')
        assert r.student_decision(c,'s1','req1','accepted')=='accepted'
        assert r.student_decision(c,'s1','req1','accepted')=='accepted'
        assert r.employer_requests(c,'t2')[0]['status']=='accepted'
        assert r.college_requests(c,'co1')[0]['status']=='accepted'
        with pytest.raises(PolicyError): r.student_decision(c,'s1','req1','declined')
        with pytest.raises(PolicyError): r.college_decision(c,'co1','req1','rejected')
        r.revoke(c,'s1')
        assert r.student_requests(c,'s1')[0]['status']=='withdrawn'
        assert r.college_requests(c,'co1')==[]
        r.share(c,'s1','Python',True)
        candidate=r.discover(c,'t2')[0]['candidate_id']
        r.request_candidate(c,'t2','req2',candidate,'Intern','Demo role')
        r.college_decision(c,'co1','req2','forwarded')
        r.student_decision(c,'s1','req2','declined')
        assert next(x for x in r.student_requests(c,'s1') if x['id']=='req2')['status']=='declined'
        with pytest.raises(PolicyError): r.employer_withdraw(c,'t2','req2')
        r.share(c,'s2','SQL',True)
        candidate=next(x['candidate_id'] for x in r.discover(c,'t2') if x['skills']=='SQL')
        r.request_candidate(c,'t2','req3',candidate,'Intern','Demo role')
        assert r.employer_withdraw(c,'t2','req3')=='withdrawn'
        with pytest.raises(PolicyError): r.college_decision(c,'co2','req3','forwarded')


def test_v2_parent_linking_expiry_and_revocation(setup):
    from datetime import datetime,timedelta
    from services.v2_courses import Courses
    from services.v2_coding import Coding
    from services.v2_assessments import Assessments
    from services.v2_classroom import Classroom
    from services.v2_readiness import Readiness
    from services.v2_parents import Parents
    e,f=setup
    p=Parents(f,Readiness(f,Courses(f),Coding(f),Assessments(f),Classroom(f)))
    f.aff.metadata.create_all(e)
    now=datetime(2026,1,1,12)
    with e.begin() as c:
        c.execute(update(f.users).where(f.users.c.id.in_(['co1','co2'])).values(role='v2_parent_viewer'))
        verified(c,f); verified(c,f,'s2','c2','d2')
        batch(c,f); f.allocate(c,'admin','s1','b1')
        assert p.children(c,'co1')==[]
        with pytest.raises(PolicyError): p.report(c,'co1','s1')
        code=p.issue(c,'co1',now)['code']
        with pytest.raises(PolicyError): p.approve(c,'s1',code,False,now)
        with pytest.raises(PolicyError): p.approve(c,'s1',code,True,now+timedelta(minutes=10))
        code=p.issue(c,'co1',now)['code']
        assert p.approve(c,'s1',code,True,now)=='linked'
        with pytest.raises(PolicyError): p.approve(c,'s2',code,True,now)
        assert len(p.children(c,'co1'))==1 and p.children(c,'co2')==[]
        assert p.report(c,'co1','s1')['allocated']
        with pytest.raises(PolicyError): p.report(c,'co1','s2')
        with pytest.raises(PolicyError): p.report(c,'co2','s1')
        with pytest.raises(PolicyError): p.revoke(c,'s2','co1',now)
        assert p.revoke(c,'s1','co1',now)=='revoked'
        assert p.children(c,'co1')==[]
        with pytest.raises(PolicyError): p.report(c,'co1','s1')
        code=p.issue(c,'co1',now)['code']
        p.approve(c,'s1',code,True,now)
        c.execute(update(f.users).where(f.users.c.id=='s1').values(is_active=False))
        assert p.children(c,'co1')==[]


def test_v2_admin_overview_and_account_safety(setup):
    from services.v2_admin import overview,check_account_state
    from services.v2_courses import Courses
    from services.v2_coding import Coding
    from services.v2_assessments import Assessments
    from services.v2_classroom import Classroom
    from services.v2_labs import Labs
    from services.v2_recruitment import Recruitment
    from services.v2_readiness import Readiness
    from services.v2_parents import Parents
    e,f=setup
    cs,code,a,live,labs,r=Courses(f),Coding(f),Assessments(f),Classroom(f),Labs(f),Recruitment(f)
    p=Parents(f,Readiness(f,cs,code,a,live))
    f.aff.metadata.create_all(e)
    with e.begin() as c:
        verified(c,f);batch(c,f)
        f.allocate(c,'admin','s1','b1')
        report=overview(c,f,'admin',cs,code,a,live,labs,r,p)
        assert report['active_colleges']==2 and report['active_batches']==1
        assert report['allocated_students']==1 and report['reserved_seats']==2
        assert report['affiliations_by_status']=={'verified':1}
        assert report['published_courses']==0 and report['preview_lab_sessions']==0
        with pytest.raises(PolicyError): overview(c,f,'t1',cs,code,a,live,labs,r,p)
        with pytest.raises(PolicyError): check_account_state(c,f,'admin','t1',False)
        with pytest.raises(PolicyError): check_account_state(c,f,'admin','admin',False)
        with pytest.raises(PolicyError): check_account_state(c,f,'admin','s1',False)
        with pytest.raises(PolicyError): check_account_state(c,f,'t1','t2',False)
        assert check_account_state(c,f,'admin','t2',False)['role']=='trainer'
