# IREP Portal native integration status

Baseline on 15 December 2026 is `5d639ba` on `feature/irep-native-integration`. The GitHub integration ref matched the local commit. The earlier preview work is present as untracked material. The previous contents of this ledger describe that work and are archived in `docs/verification` for reference. The current brief governs the native implementation.

I inspected the native App Router tree, sidebar entries, FastAPI router and service registrations, permissions, existing tests and seeds, the plain-text 63-screen engineering specification and the native integration status. The module findings below are a source audit. Runtime coverage is recorded separately. The original SQLite file passed `quick_check` and reported zero foreign-key violations. It contains 155 tables, 629 users, 612 students, four trainers, one college and 25 batches. The Alembic version table exists and has no rows.

## Baseline module audit

| Role | Module | Purpose | Current status | Decision | Dependencies | Required changes | Test cases |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Shared | Login, register, invitations, account | Resolve identity and role | Native local credentials, parent OTP, optional Keycloak | Keep | User, invitations, auth provider | Verify six logins and direct route restrictions | Wrong role, expired token, reload, valid logins |
| Shared | Notifications | Deliver and track account events | Stored per user with preferences and bell | Repair | Notifications, outbox, role routes | Emit missing events and ensure retries are safe | Own unread, mark one/all, event links |
| Shared | Support | Private tickets | Shared requester desk and staff queue | Keep | Support sessions, messages, audit | Verify role and ticket ownership | Ticket creation, reply, close, denied unrelated read |
| Admin | Dashboard | Platform operational overview | Default route is Colleges and MoU | Implement | Users, allocations, applications, employers | Show counts sourced from data | Counts change after allocation and review |
| Admin | Colleges and departments | Academic affiliation directory | College creation exists, department authoring is in retired college structure | Repair | Colleges, branches, registration | Supply a staff-owned department editor | New college/department appears in registration when active |
| Admin | MoU, billing, usage | Commercial and operational oversight | MoU details mixed with directory; super-admin billing | Keep | MoUs, invoices, quotas | Verify commercial controls and actual usage | Staff and super-admin matrix, provider cost reconciliation |
| Admin | Applications | Review student affiliation | Application, review, same-college allocation, invite | Repair | Directory, batches, invitations | Add program eligibility with cross-college training | Register, review, allocate, invite, duplicate denial |
| Admin | Students, trainers, programs and batches | Manage allocations | Legacy structure under retired college workspace | Implement | Users, branches, batches, trainers | Add staff management and assignment audit | Eligible roster, capacity, different colleges and scopes |
| Admin | Employer verification | Review company identity | Native verification and invitation | Keep | Employer profile and audit | Verify transitions and suspension | Pending denied, approve, track status |
| Admin | Content library | Preserve reusable platform material | Library also has legacy course and bank authoring | Repair | Courses, bank, templates, media | Preserve reference access and retire routine authoring | Reference reads, guarded mutations, trainer authoring |
| Admin | Audit, consent, support and platform settings | Govern platform | Existing audit, privacy, ticket and super-admin routes | Keep | Audit ledger, consent, settings | Review access and state transitions | Staff reads, privileged operations, ownership |
| Trainer | Dashboard, batches, roster, student detail | Monitor assigned learners | Legacy scopes combine same-college tenant and batch assignment | Repair | BatchTrainer, Student, profile | Add explicit program scope and show live allocation | Assigned and unassigned rosters, transfers |
| Trainer | Courses and lessons | Author and publish learning | Native immutable publish, text lessons | Repair | Course, LessonProgress, batch | Notify students, show trainer progress, validate cross-college access | Draft hidden, publish, completion, outsider denied |
| Trainer | Scheduling, live workspace, attendance | Deliver classes and record attendance | Native and provider paths, prior college schedule approval | Repair | Schedule, meeting adapters, attendance | Move decisions to trainer workflow, verify provider and membership | Schedule, join, end, attendance, outsider denied |
| Trainer | Assessments and coding authoring | Create and evaluate learning tasks | Shared authoring screen, legacy tenant filters | Repair | Problems, tests, Judge0 | Enforce creator and assignment scope, validate attempts | Publish, answer redaction, execute, deadline, double submit |
| Trainer | Projects and code reviews | Assign and review work | Existing project/team/task/review flows | Repair | Teams, sprints, sprint tasks, PR review | Verify actual assignment, submissions and feedback | Create project, assign task, submit, review |
| Trainer | Interviews, at-risk, reports | Evaluate and monitor learner progress | Existing slot, rubric, rules and reporting | Repair | Interviews, readiness, monthly cards | Validate student scope and evidence provenance | Book and release rubric, aged evidence, outsider denied |
| Trainer | Messages and discussions | Communicate with learners and parents | Existing group creation, direct threads and WebSockets | Repair | Groups, members, threads, realtime | Recheck membership across allocation changes, remove college-only actions | Bidirectional chat, unread, transfer denial, reconnect |
| Trainer | Approvals and lab board | Review permitted learning requests | Mixed leave, proof and lab flows | Repair | Certificates, lab approvals, quota | Confirm retained approvals and configured providers | Approve assigned learner, provisioning failure |
| Student | Dashboard and profile | Monitor own learning and update profile | Existing dashboard, onboarding split, profile mutations | Repair | Users, allocation, scores, profile requests | Show assigned trainer and truthful readiness; review old college handoff | Real counts, own access, allocation shown |
| Student | My Courses | Read published assigned content | Existing library and native course reader | Repair | Course, lessons, completion | Support explicit program scope, concurrent idempotence | Draft and guessed ID denial, completion persists |
| Student | Live classes and timetable | Attend scheduled learning | Native live hub and timetable | Repair | Sessions, join credentials, reminders | Validate scope, actual connectivity and join-derived attendance | Assigned class shown, connect, attendance |
| Student | Coding Lab and practice tests | Practice and submit | Judge0 adapters and server-side attempt logic | Repair | Judge0, tests, attempts | Verify live provider, timing, grading and evidence | Hidden cases, time limit, concurrent submit, provider failure |
| Student | Labs and AI assistant | Request compute and learning assistance | Real adapter paths and development fakes | Repair | Lab agent, browser labs, Gemini or Anthropic | Advertise only supported capabilities | Quota, expiry, no fake compute or AI success |
| Student | Projects, portfolio and certificates | Submit work and present learning records | Existing project boards, portfolio, proof workflow | Keep | Teams, tasks, portfolio, certificates | Validate scope and privacy | Assignment, feedback, owner CRUD, certification approval |
| Student | Mock interviews | Book slots and view feedback | Existing slots and interview results | Keep | Interviews, bookings | Validate overlaps and release status | Booking race, released feedback |
| Student | Conversations | Discuss and message trainers | Native groups and direct discussions | Repair | Membership, direct messages, WebSockets | Verify unread, reconnect, allocation changes | Message round trip, reconnect, privacy |
| Student | Readiness | Understand placement preparation | Legacy seven-component weights and nightly snapshots | Repair | Skills, attendance, snapshots | Keep weights and flag incomplete evidence, confirm approved mapping | Missing and low evidence, history, same score by role |
| Student | Recruitment preferences and opportunities | Consent and reply to requests | Native explicit consent and revocation | Keep | Recruitment profile, college forwarding | Verify lifecycle, revocation and notifications | Default off, consent, response, withdrawal |
| College | Overview and placement readiness | Monitor affiliated students only | Three-module sidebar and API allowlist already present | Keep | College affiliation, Student and readiness | Verify tenant denial and missing evidence display | Two colleges, no access to training APIs |
| College | Recruitment requests | Forward or reject employer requests | Native tenant decisions and tracking | Keep | Requests, consent, notifications | Verify state transitions and tenant isolation | Wrong college denied, decision and student response |
| College | Legacy operations | Prior training and administration | Old source routes remain with redirect and API denial | Remove | Route allowlist, old migrations and tests | Verify no direct access and replace obsolete test expectations | Direct navigation, HTTP and WebSocket denial |
| Employer | Dashboard and profile | View status, counts and company details | Existing verified counts and controlled profile editing | Keep | EmployerProfile, recruitment summary | Verify pending and verified routes | Verification and counts, identity edits refused |
| Employer | Talent discovery and shortlist | Find and save consented candidates | Native eligibility and scoped shortlist | Keep | Consent, adulthood, affiliation, readiness | Verify stale snapshots and withdrawn visibility | Unverified denied, scoped candidate, revoke |
| Employer | Create request and tracking | Request through college and follow student response | Native workflow, duplicate guard and bell | Keep | Recruitment requests, notifications | Verify correct routing and effective withdrawals | Forward, reject, accept interest, duplicate, withdraw |
| Parent | Overview, reports, attendance | Monitor linked student | Existing parent link and consent-aware views | Keep | ParentStudent, releases, attendance | Verify every child selector and data release | Multiple linked children and unrelated denial |
| Parent | Portfolio, projects and certifications | Monitor authorized achievements | Existing released views | Keep | Portfolio, projects, certificates | Verify current access and release scopes | Linked evidence and unrelated denial |
| Parent | Messages, consent, events and surveys | Monitor and communicate | Legacy parent activities rely partly on college operations | Merge | Parent threads, links, consent, events | Keep trainer communication and consent; review redundant old activities | Parent-only Tamil, trainer thread and unauthorized child denial |

## Implementation and verification

## Changes and current module status

“Verified” below refers to the recorded workflow tests. “Source” means the existing code path was inspected. “Partial” means a retained workflow still has an implementation or verification gap.

| Role | Module | Decision | Frontend | Backend and database | Permission and cross-role outcome | Verification and remaining work |
| --- | --- | --- | --- | --- | --- | --- |
| Admin | Dashboard, programs and batches | Implement | Original shell and form components with native dashboard | Database counts, programs, capacity, trainer assignments and enrollment | Platform staff only. Student affiliation stays with the college. Trainer roster and student dashboard follow allocation | Verified API and browser. Broader trainer lifecycle, batch edits and assignment removal remain open |
| Admin | Colleges, departments, MoU | Repair | Directory on college detail. Commercial controls retained | Staff can create departments and open registration through the existing college row | Directory opens separately from MoU. Suspended colleges stay closed | Verified API. Commercial lifecycle remains on the legacy suite |
| Admin | Applications and student management | Repair | Verified applicant selection and existing student search | Invitation, program or same-college allocation, profile decision queue and audit events | Staff verifies affiliation and controls allocation. The college account cannot use these APIs | Cross-college verification and capacity checked. Full profile lifecycle browser coverage remains open |
| Admin | Employers, usage, audit, support and settings | Keep | Existing workspaces | Existing verification, billing, usage, audit, settings and support tables | Existing super-admin and staff boundaries | Recruitment focused tests passed. Full operational suite and production provider review remain open |
| Admin | Content library | Repair | Existing reference material retained | Library reads and mutations exclude trainer-owned courses and lessons | Trainer author and batch restrictions apply to native content | Course tests passed. Retiring remaining admin bank and course authoring actions remains open |
| Trainer | Dashboard, roster, courses | Repair | Program roster and course completion report | Scoped published content, active roster and completion records | Assigned trainer access and transfer denial. Cross-college display omits links to private legacy student profiles | Verified API and browser access. Upload and course edit/version workflows remain partial |
| Trainer | Live classroom, schedule and attendance | Repair | Schedule changes save directly. Current classes visible through the original live interface | Reuses sessions, schedule history, signed provider webhooks and attendance records | College approval removed from application flow. Assigned learners receive class notifications | Scheduling and authorization passed. Actual OpenVidu media and metered attendance remain blocked |
| Trainer | Group messages and moderation | Repair | Create an assigned-batch group and reply using original message hub | Persists membership, messages, read markers and in-app alerts; existing transport reconnects | Assigned learner and moderator checks. College threads restricted | Browser round trip passed. Private trainer-to-student threads and multiworker transport verification remain open |
| Trainer | Assessment and coding | Repair | Existing authoring and results screens | Newly authored or imported assessments allow one attempt. Due date caps the attempt. Answer keys stay hidden until release | Current batch membership governs cross-college publication and submission visibility. Creator scope applies to items with recorded authorship | Cross-college assessment API checked. Real coding evaluation, rubric marks and legacy item authorship remain open |
| Trainer | Projects, reviews, interviews, reports, at-risk, lab approvals | Keep / Repair | Existing screens, plus project due dates and feedback on the board | Existing teams, tasks, code reviews, slots, reports and rules. Project history persists on the task. Unassessed readiness does not trigger low-score flags | Project submission evidence is visible to its author and team trainers. Cross-college project scope remains open | Task submission, review, alert and persistence passed focused verification. Broader portfolio, interview and lab acceptance remains open |
| Student | Dashboard, profile, courses | Repair | Actual batch and trainer displayed. Published lesson progress persists | Existing identity plus native enrollment and completion | Date-of-birth and affiliation review rules retained. Other students' records stay private | Verified allocated and outsider behavior. Historical onboarding status and some profile cases remain open |
| Student | Live, assessments, coding and readiness | Repair | Existing modules with deadline and provider errors | Authorized schedule reads and graded attempts. Existing readiness weights with a completeness check | Authorized current batch or owner | API workflow passed where supported. Real video and code execution plus approved evidence mapping remain open |
| Student | Labs and AI | Repair | Browser labs retained. Unconfigured server labs show unavailable and AI sending is disabled | Server checks refuse unconfigured providers instead of counting demo provisioning or AI answers | Existing consent, quotas and eligibility checks remain | Local provider discovery completed. Real provisioning, usage cost, expiry and AI outputs remain unverified |
| Student | Projects, portfolio, certificates, mock interviews | Keep / Repair | Existing modules and project work history | Existing project, portfolio, certificate proof and booking data. Due dates and learner submissions persist | Assigned student submits and sees trainer feedback | Project workflow passed focused verification. Cross-college project scope and full portfolio and interview evidence remain open |
| Student | Discussions, recruitment, notifications | Keep / Repair | Group messaging, existing recruitment and bell | Current group membership checks, transactional recruitment state and notification rows | Students share voluntarily and respond to college-forwarded opportunities | API and browser group tests passed. Recruitment API lifecycle passed |
| College | Overview, readiness, recruitment | Keep / Repair | Three retained modules. Readiness drill-down includes affiliated students in program batches | Readiness reads and decisions through current native records | College tenant filter applies to every result; other college students stay hidden even in a shared cohort | College browser scope and isolated program readiness passed |
| College | Prior learning and platform operations | Remove from role | Old URLs redirect through college layout | Existing authorization allowlist blocks prior learning/admin endpoints | No college scheduling, learning, grading, chat, or allocation | Browser and API denial passed. Legacy tests still expect previously granted capabilities |
| Employer | Dashboard, discovery, shortlist, request, tracking, profile | Keep | Six native destinations and existing notification bell | Verified company, consented candidates, shortlist and request lifecycle | Consent withdrawal removes discovery and changes request visibility | Recruitment API and employer navigation passed. Real company verification and organization-level membership remain open |
| Parent | Progress, attendance, portfolio, credentials, communication, consent | Keep / Repair | English and Tamil parent workspace. Unassessed readiness has an empty score | Existing parent link and released information | Parent linked-child boundaries remain required | Parent OTP/browser and language verified. Full linked-child and legacy events/surveys review remains open |
| Shared | Auth, alerts and support | Keep / Repair | Native login and bell across roles | Existing accounts and notification table; socket query log redaction and transactional event writes | Personal unread counts and exact recipient checks for changed flows | Six browser logins passed. Full notification coverage, SMS and email remain open |

## Architecture and workflow

```mermaid
flowchart LR
  Staff[IREP staff] --> Directory[College and department directory]
  Staff --> Training[Program batches and trainer assignments]
  Directory --> Student[Student academic affiliation]
  Training --> Member[Current training membership]
  Student --> Member
  Trainer[Assigned trainer] --> Member
  Member --> Learning[Courses, classes, discussions and learning evidence]
  Learning --> Score[Central readiness calculation]
  Student --> Consent[Recruitment sharing]
  Score --> Consent
  Employer[Verified employer] --> Consent
  Employer --> Request[Recruitment request]
  Request --> College[Affiliated college review]
  College --> Opportunity[Student opportunity and response]
  Opportunity --> Request
  Student --> Parent[Authorized parent link]
```

- **Onboarding and allocation.** Registration references the academic directory. Staff verifies the application, selects an eligible batch with an active trainer and an available seat, then issues the original password setup invitation. The trainer roster and student dashboard use the stored allocation. The college follows academic affiliation even if the student trains in a platform-owned batch.
- **Courses, groups and scheduled classes.** Trainers work through active assignments. Publishing a course, posting a group message or scheduling a class writes notifications for its recipients. Lesson completion is idempotent. Current group membership gates fetching and posting messages. The real video provider supplies join records when configured and reachable.
- **Assessments.** New trainer assessments use a single attempt, capped by the earlier of the timer and the deadline. Retries return the same result. Existing study fixtures remain repeatable. The code execution adapter must genuinely execute submissions for grading.
- **Projects.** The trainer assigns a task and due date on the existing sprint board. Its assignee submits a work note or link. A trainer records a review decision with feedback. The submission and decision are stored together, and the learner receives an in-app alert.
- **Readiness and recruitment.** The existing weights, bands and snapshot records are retained. Missing components stop a fresh score calculation. College drill-down and placement monitoring retain affiliation scope. Verified employers discover consenting adults, save candidates and route requests through the affiliated college. A student accepts interest in an opportunity. Consent revocation removes discovery and closes affected requests.
- **Parent access.** The existing linked-child requirements remain. Language selection and translated notifications are available to parents.

## Schema and local data

- `0044_training_programs` adds `training_programs` and `program_batches`. The latter links a program, its capacity and the existing batch. The legacy required batch-to-branch foreign key uses a reserved platform branch. Academic college and department IDs remain on `students` and appear in the public directory only under their own college.
- `0045_single_attempt_assessments` adds `practice_tests.single_attempt` with the default set to false. Trainer-authoring and import set it to true. Earlier practice data keeps its existing behavior.
- `0046_project_task_submissions` adds nullable `sprint_tasks.due_on` and `sprint_tasks.work_submissions`. Existing tasks retain their prior state.
- Alembic rejects an existing portal schema with no recorded revision. A fresh disposable database upgraded through `0044`, then through `0045` and `0046`. The original database was inspected independently and its empty revision table was preserved. The additive development schema path was rehearsed on a copy. PostgreSQL runtime and race tests remain open.
- The original database was backed up to `_backups/irep-before-native-audit-20261215-095609.db` before adding the fictional cohort. The account ID, email, password hash, role and affiliation of all 629 previous users matched the backup. The 612 original students, four trainer profiles and existing consent records were retained. Two fictional students and one fictional college coordinator were added. The original database passed integrity and foreign-key checks after seeding, then again when the task fields were checked against `_backups/irep-before-project-fields-20261215-101343.db`. Running the new training seeder twice succeeded.
- The new seed adds a cross-college program, two fictional learners, a fictional Harbour college coordinator, draft and published courses, lessons, a scheduled class, a discussion and notifications. Only the two new fictional learners have seeded recruitment consent. Their requests demonstrate requested and forwarded states, and their profiles suppress readiness. Existing consent was compared before and after the seed. Broader family, scoring, attendance and project examples still rely on existing seeds or focused test fixtures.

## Test evidence

| Check | Evidence |
| --- | --- |
| Baseline backend suite | Disposable copy at the initial branch head. 695 passed, 89 failed, 6 errors, 7 skipped. Many failed tests assume the retired college role or specific mutable demo activity. |
| Full backend regression | 686 passed, 101 failed, 6 errors, 7 skipped on the later original-data copy. A separate freshly migrated database populated by the original seed ran 699 passes, 88 failures, 6 errors and 7 skips. Retired college assumptions, legacy fixtures and provider behavior still need review. These runs preceded the final project additions. |
| Focused backend tests | 86 passed for native training, onboarding, courses, recruitment, coding, assessments, review feedback, discussions, lab and OpenVidu adapter tests, migrations, OpenAPI agreement and security. Three legacy assessment regressions from applying single-attempt policy too widely were corrected and passed on a separate targeted run. |
| Focused browser | 15 passed with Edge on ports 3017 and 8017 against a disposable copy and test-only signing key. Covers the six role dashboards, college direct-route denials, employer navigation and alerts, staff program creation and trainer assignment, cross-college course visibility and group send/reply, and a task due date, student submission and trainer feedback. The OpenVidu cases use stand-in adapter responses. |
| Broad browser regression | 254 tracked native cases at the regression checkpoint. 197 passed, 53 failed, 2 skipped and 2 did not run. The run used the isolated local app and included legacy assumptions that predate the current role rules. |
| TypeScript and build | `tsc --noEmit` and production Next.js build passed. TypeScript API definitions regenerated from the FastAPI contract with `openapi-typescript`. |
| Lint | Whole web scan found 190 errors and 41 warnings at the integration checkpoint. Targeted lint for the new dashboard, program workspace, directory component, WebSocket helper and browser spec passed. |
| Data integrity | Original, upgraded versioned database and isolated seeded copy passed SQLite integrity checks and returned zero foreign-key violations. |

The focused checks cover persisted state and business outcomes. Broad regression remains a release gate.

| Required scenario | Evidence |
| --- | --- |
| All six logins | Browser passed using real local authentication and parent OTP |
| Registration to allocation and cross-college privacy | API passed through two verified applications, enrollment, complete assigned roster and foreign college denial |
| Group send, reply, refresh and authorization | API and browser passed. Browser re-established the socket after reload |
| Scheduled class visible to assigned learners | API passed. Authorized session read and schedule clash rejection verified |
| Actual meeting join | Blocked on the configured OpenVidu API |
| Published course visibility and progress | API and browser visibility passed, API verified persisted idempotent lesson completion and trainer progress |
| Assessment creation and grading | API passed cross-college publication, single-attempt creation, resume, submission, repeat result and answer-key restrictions |
| Coding real execution | Blocked by the configured fake adapter and unavailable local Judge0 listener |
| Project task submission and review | Focused API and browser tests verified task deadline, assignee submission, trainer decision and persisted feedback. Cross-college project allocation and artifact upload remain open |
| Readiness calculation and college monitoring | Insufficient evidence, affiliation isolation and snapshot-based recruitment disclosure tested. The full approved evidence lifecycle remains open |
| Employer recruitment through college and student | Native API workflow and employer UI passed. Full cross-role browser sequence remains open |
| Notifications, duplicate requests, invalid actions | Focused API tests and employer bell passed. Full event coverage remains open |
| Credential and record preservation | Database comparison and six-role browser logins passed |

## Authorization findings and external dependencies

- Training batches use a platform owner only when an explicit program mapping exists. Assignment checks apply to course, message, class and roster reads. The college role continues to use a limited endpoint allowlist. Candidate discovery checks employer verification, student consent, adulthood and current academic affiliation.
- Database-side boundaries include capacity serialization, role and object checks, duplicate message request IDs, locked assessment attempt mutations, idempotent lesson completion and transactional notifications. External identity verification, long-lived video member revocation, allocation transitions for remaining legacy modules and PostgreSQL concurrency need release verification.
- During the first isolated browser run, Uvicorn's WebSocket logger printed local demo access tokens. Its formatter now redacts tokens on access and server loggers. The second isolated run verified redaction and used a per-run signing key. The application’s original environment settings were retained.
- **OpenVidu.** The configured local endpoint accepted a TCP connection and then closed authenticated HTTP requests without a response. The mocked integration tests pass. The configured API, browser media connection and signed webhook attendance need a healthy local server.
- **Judge0.** The configured adapter is fake and the local TCP connection was refused. The existing playground identifies simulated output and the grading endpoint refuses to persist a simulated grade. A running Judge0 deployment is needed to verify grading, failures and hidden-case handling end to end.
- **Labs and AI.** An authenticated real lab provider, GPU profile and actual metering are required for server-lab acceptance. No live AI adapter was configured. Browser labs remain distinct from server provisioning.
- **Readiness policy.** The established component weights and historical snapshots remain. Product approval is still needed for how specific coding, project, assessment and interview evidence feeds those components, and for evidence release, minimum coverage and refresh rules beyond the existing checks.
- **Other release gates.** Confirm production SSO, company verification, mail and SMS, PostgreSQL throughput, supported languages and privacy retention. No production environment was deployed.

## Demo sign-ins and startup

Use the original local `apps/api/.env`, `apps/api/venv` and `apps/api/irep.db`. Both command blocks run from a terminal opened at the workspace root.

```powershell
Set-Location apps/api
.\venv\Scripts\python.exe -m uvicorn main:app --reload --port 8000
```

```powershell
Set-Location apps/web
pnpm dev --port 3000
```

| Role | Identifier | Credential |
| --- | --- | --- |
| IREP staff | `staff@irep.demo` | `password123` |
| Trainer | `arun.k@demo.edu` | `password123` |
| Student | `priya.r@demo.edu` | `password123` |
| College | `admin@demo.edu` | `password123` |
| Employer | `recruiter@demo.edu` | `password123` |
| Parent | `9876543210` | Development OTP shown at sign-in |
| Fictional program students | `learner.harbour@demo.invalid` and `learner.coast@demo.invalid` | `password123` |
| Fictional Harbour college | `admin.harbour@demo.invalid` | `password123` |

## Local commit summary

- `d583b2e` connects native program allocation, courses, messages, schedule and attendance with the original role workspaces.
- `7137ed0` covers directory ownership, evidence and provider checks, migration protection and typed API regeneration.
- `f79a857` connects cross-college assessments, project tasks and feedback, and fictional recruitment fixtures.

