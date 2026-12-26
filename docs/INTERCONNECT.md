# IREP Portal — Interconnect

The source of truth for how the 50 screens link together (screen 50 Lab board added by the labs plan v1.6). `scripts/link_gate.py` reads the link table in section 3 and fails CI when an **active** link has no passing test tagged with its ID.

Source: *IREP Portal — 26 + 9 Screen Map, Links and Visual Flows* (19 Nov 2026), which builds on the Final Screen Map and Link Table v1.0 (15 Nov 2026) and the mockup PDF. If this file and that document disagree, fix this file and note the change in the PR.

## 1. How to use this file

- **Building a screen:** wire every link listed for it in section 4, and write the notification and audit events from section 5.3.
- **Proving a link:** tag the test that exercises both ends.
  - pytest: `@pytest.mark.link("L07")`
  - Playwright: `test("…", { tag: "@L07" }, …)`
- **Turning a link on:** when both screens of a link exist, change its status from `planned` to `active` in the same PR that adds the test. From then on the gate requires a passing test for it.
- **Build sprint:** each link is built in the same sprint as the later of its two screens.

## 2. Status values

| Status | Meaning | Gate |
| --- | --- | --- |
| `active` | Both ends are built | Needs at least one passing tagged test and no failing one |
| `retired` | Removed relationship, ID retained for traceability | Requires a passing tagged denial test and no failures |
| `planned` | At least one end is not built yet | Reported only |

Screens built so far: 01, 07, 08, 12, 13, 15, 18 (parent messages at `/parent/messages`), 19, 23, 24, 29, 30, 31, 32, 33, 34, 35, 36, 02, 03, 04, 05, 06, 09, 10, 11, 14, 16, 17, 20 (MoU terms; usage figures with 47), 21, 22, 25, 26, 27, 28, 40, 41, 42, 43 (leave, Cyber Range and certificate proofs), 44, 45, 46 (curriculum, templates and the problem and question bank), 47 (usage, quotas and billing), 48, 49, 37, 38, 39 (S15). Readiness v1 (S7) recomputes attendance from the register every night.

Screen specs live in `docs/screens/` (one file per screen, written before the screen is built).

## 3. Link table

### 3.1 Arrow links (drawn on the map)

| ID | From | To | Direction | What moves | Trigger | Basis | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| L01 | 01 Sign-in | 12, 13, 15, 19, 45 | One way | Role, college and language decide the home screen and sidebar | After login | PDF | active |
| L02 | 12 Student dashboard | 13 Trainer dashboard | Both | Up: readiness, attendance, problems solved. Down: plan, notes, flags | Nightly and on events | PDF | active |
| L03 | 13 Trainer dashboard | 15 Parent overview | One way | Parent updates, monthly report, at-risk alert | Trainer quick actions | PDF | active |
| L04 | 08 Live sessions | 07 Live classroom | Both | Join request; recording and attendance back | Join session | PDF | active |
| L05 | 42 IREP events | 17 Parent events | Both | Invitations down; RSVPs and counts up | IREP staff publish, parent replies | PDF, Gap fix | active |
| L06 | 07 Live classroom | 09 Trainer attendance | One way | Join and leave events; Present at 75% of the session | Meeting ends | PDF | active |
| L07 | 09 Trainer attendance | 10 Parent attendance | Both | Attendance record down; leave request up | Marking; parent request | Inferred | active |
| L08 | 29 Virtual labs | 43 Approvals | Both | Cyber Range access request; approve or deny | Student requests a lab | PDF, Gap fix | active |
| L09 | 10 Parent attendance | 43 Approvals | Both | Leave request; decision | Parent submits | Gap fix | active |
| L10 | 26 Student certificates | 43 Approvals | Both | External certificate proof; decision | Student uploads proof | Gap fix | active |
| L11 | 05 Trainer schedule | 08 Student live sessions | Down | Direct trainer scheduling; clashes rejected | Any schedule change | Inferred | active |
| L12 | 46 Content library | 11 My courses | One way | Curriculum, lessons, notes by semester and track | Content published | Gap fix | active |
| L13 | 22 Assessments | 24 Coding Lab, 23 Practice tests | Both | Problems, tests, trainer notes; results back to 22 | Trainer publishes | PDF | active |
| L14 | 30 Sprint board | 31 Code reviews | Both | Pull-request queue; review result and change requests | Pull request opened | PDF | active |
| L15 | 32 Portfolio | 33 Parent projects | One way | Public projects, links and demo videos | Student sets visibility | Inferred | active |
| L16 | 36 Student interviews | 37 Trainer interviews | Both | Slots, rubric scores, feedback, recording | Booking, then scoring | PDF | active |
| L17 | 38 IREP mock drives | 37 Trainer interviews | One way | Drive rounds reuse interview slots and tests | Drive published | Inferred | active |
| L18 | 34 Discussions | 35 Messages | Both | Reports to the moderation queue; remove or keep back | One-tap report | PDF | active |
| L19 | 35 Messages | 18 Message trainer | Both | One-to-one chat, translation, 24-hour reply promise | Message sent | PDF | active |
| L20 | 35 Messages | 41 College messages | Both | Trainer and coordinator chat removed from both roles. Verify denial and no thread creation | Direct access attempted | PDF, Gap fix | retired |
| L21 | 25 Study Buddy | 14 At-risk, 13 Trainer dashboard | One way | AI usage counts for each student | Every AI call | PDF | active |
| L22 | 21 Reports | 16 Parent progress reports | One way | Approved monthly card and PDF | Trainer approves | PDF, plan | active |
| L23 | 47 Usage and billing | 20 IREP MoU reports | One way | Usage figures included in reports | Monthly | Gap fix | active |
| L24 | 04 Batches | 03 IREP branches and batches | Both | Assigned lists to trainers, change requests to IREP staff for review | Import, semester promotion | Inferred | active |
| L25 | 45 Colleges | 03 IREP branches and batches | One way | New affiliation, monitoring account, verified import | IREP staff create a college | Gap fix | active |
| L26 | IREP surveys | 40 Parent survey | Both | Survey sent, aggregate responses returned | IREP staff publish a survey | Inferred | active |
| L27 | 48 Audit | Student privacy / Parent consent | Both | Authorized self-service export and deletion requests; staff review and audit trail | Student or linked parent requests | Gap fix | active |
| L28 | 49 Support | 44 Notification centre | One way | Ticket replies as notifications | Support replies | Gap fix | active |

### 3.2 Core links (through the portal core, no arrow)

| ID | From | To | Direction | What moves | Trigger | Basis | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| L29 | 42 IREP events | 12, 34, 38 | One way | Upcoming list, placement-update posts; a mock drive is an event type (a "drive" event creates its drive on 38) | Event created or published | Gap fix | active |
| L30 | 41 IREP announcements | 34, 15 | One way | Announcement-only posts to students and parents | Announcement posted | PDF, Gap fix | active |
| L31 | 14 At-risk | 18, 15 | One way | A flag creates a parent call and alert; the parent sees it in messages and the overview | Flag action | PDF | active |
| L32 | 26 Student certificates | 27 Parent certificates | One way | Read-only copy of earned certificates | Certificate verified | Inferred | active |
| L33 | 11 My courses | 12 Dashboard | One way | Course progress feeds the skill bars | Lesson progress | Inferred | active |
| L34 | 24, 23, 30, 36, graded lab assessments (29) and attendance (09) | 12, 13, 14, 15, 19, 39 | One way | One readiness score and band shown everywhere | Nightly and on events | PDF | active |
| L35 | All data | 19, 39 College monitoring and 28, 20 IREP reports | One way | Affiliation-scoped readiness and aggregates. No trainer notes, private learning records or chats | On read | PDF | active |
| L36 | 47 Usage and billing | 29, 25, 08 | One way | Quotas for lab hours, AI calls and recording storage | Every metered use | Gap fix | active |
| L37 | 46 Content library | 22, 24, 44 | One way | Question bank, problem bank, notification templates | Content published | Gap fix | active |
| L38 | Every sensitive action | 48 Audit; consent records for 15 and 32 | One way | Audit trail and consent | Every sensitive action | Gap fix | active |
| L39 | Every screen | 44 Notification centre, 49 Support | One way | Alerts in; report-a-problem out | Any alert or report | Gap fix | active |
| L44 | Student profile (`/student/profile`) | 45 IREP college administration | Both | Email, college name or department change request up; approve or reject (with reason) down | Student asks; IREP staff decides | Gap fix | active |

L38 is `active` for the audit writer that already records sensitive actions. Screen 48 and the consent records stay to be built in S2.

### 3.3 Labs links (labs plan v1.6)

The Master Plan reserved L40–L43 for the labs track. `docs/labs/LABS_FRONTEND_PLAN.md` §13 defines them; each turns `active` in the milestone that adds its tagged test (L40 and L41 in M6, L42 in M7, L43 in M9). Screen 50 is the trainer Lab board (`/trainer/labs`).

Labs frontend v1.5 (2026-12-12): the REST and WebSocket contract is `apps/web/contracts/labs.openapi.yaml` and `labs.ws.md`, mounted at `/api/v1/labs`. **L34 extension, decided 2026-12-12:** graded lab assessment scores (29, set on 50) feed the readiness score, weighted like practice tests; practice labs never do. The readiness job reads them: the latest graded submission per assessment makes up a third of the Cloud & DevOps component (`services/readiness.py`, nightly), and `GET /api/v1/labs/students/{id}/lab-readiness-input` serves the inputs.

| ID | From | To | Direction | What moves | Trigger | Basis | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| L40 | 50 Lab board | 29 Virtual labs | One way | A published lab assessment appears under "Assigned by your trainer" (title, tasks, window, time limit) | Trainer publishes; opens on schedule | Labs plan | active |
| L41 | 29 Virtual labs | 50 Lab board | Both | Up: submission, task results, auto-submit, interruption. Down: feedback, score change, retry, resolution | Submit, time up, lab lost; trainer saves | Labs plan | active |
| L42 | 29 Virtual labs | 50 Lab board | Both | Up: live status (practice or assessment, tasks passed, idle, time left). Down: message, extend, stop with note, read-only view the student can see | Session events; trainer action | Labs plan | active |
| L43 | 29 Virtual labs | 47 Usage and billing, 50 Lab board | One way | Practice minutes (quota, billed) and assessment minutes (`lab_minutes_assessment`, not billed); failed launches | Every session end | Labs plan | active |
| L45 | 50 Lab board (track published) | 29 Virtual labs (track catalogue) | One way | A published project track and its milestones appear in the catalogue, with lock reasons from L48 | Track published (seed or trainer) | Real-world labs spec v1.6 | planned |
| L46 | 29 Virtual labs (milestone check) | 50 Lab board | One way | Milestone task results, best score, completion per student and batch | Check button; milestone completed | Real-world labs spec v1.6 | planned |
| L47 | 29 Virtual labs (graded milestones) | 39 Placement readiness (L34) | One way | Graded milestone scores join lab assessment scores in the readiness input | Nightly readiness job | Real-world labs spec v1.6 | planned |
| L48 | Trainer batch settings (Labs, Calendar) | 29 Virtual labs (track catalogue) | One way | Batch semester, term dates, early unlocks and GitHub publish setting decide what a student can start | Trainer saves; batch promoted | Real-world labs spec v1.6 | planned |
| L49 | 29 Virtual labs (completed track) | Student portfolio, GitHub | One way | A completed track's repo is published to the student's own GitHub after a secret scan | Student clicks Publish | Real-world labs spec v1.6 | planned |

Extended by the labs plan: L08 also carries extra lab time and multi-node lab requests; L34 adds lab assessment scores (practice never counts); L35 adds lab assessment averages and lab hours as aggregates.

## 4. Per-screen links

Arrows: → sends to, ← receives from, ↔ both ways. Every screen also has L39 (bell → 44; report-a-problem → 49) and L38 (sensitive actions → 48), which are not repeated below.

### Student

- **11 My courses** (S6): ← 46 · L12 curriculum by semester and track · → 12 · L33 progress feeds skill bars
- **12 Student dashboard** (built): ← 01 · L01 · ↔ 13 · L02 · ← L34 readiness · ← 42 · L29 upcoming · ← 11 · L33
- **23 Practice tests** (built): ← 22 · L13 tests down, results back · → L34 readiness input
- **24 Coding Lab** (built): ← 22 · L13 problems and trainer notes · ← 46 · L37 problem bank · → L34 readiness input
- **25 AI Study Buddy** (built, S10): → 14, 13 · L21 AI usage counts · ← 47 · L36 AI-call quota and daily cap
- **26 Certificates** (built): ↔ 43 · L10 proof up, decision down · → 27 · L32 · → 28 · L35 counts and proof status only. *Release rule: verified only after trainer approval.*
- **29 Virtual labs** (built; Linux and Docker & K8s workspace and lab assessments in the labs plan v1.6): ↔ 43 · L08 Cyber Range access, extra lab time · ← 47 · L36 lab-hour quota · ← 50 · L40 · ↔ 50 · L41, L42 · → 47, 50 · L43
- **30 Sprint board** (built): ↔ 31 · L14 · → L34 readiness input
- **32 Portfolio** (built): → 33 · L15 public projects · → 48 · L38 consent for a public portfolio
- **34 Discussions** (built): ↔ 35 · L18 moderation · ← 41 · L30 announcements · ← 42 · L29 placement posts
- **36 Mock interviews** (built): ↔ 37 · L16 · → L34 readiness input

### Trainer

- **04 Batches** (S3): ↔ 03 · L24 structure down, roster changes up
- **05 Schedule** (S4): → 08 · L11 trainer saves schedule directly; assigned students see sessions
- **07 Live classroom** (built): ↔ 08 · L04 · → 09 · L06 Present at 75%
- **09 Attendance** (S4): ← 07 · L06 · ↔ 10 · L07 · → L34 readiness input. *Release rule: leave changes attendance only after approval.*
- **13 Trainer dashboard** (built): ↔ 12 · L02 · → 15 · L03 · ← 25 · L21 · ← L34
- **14 At-risk students** (built): ← 25 · L21 · ← L34 · → 18, 15 · L31 parent call and alert
- **21 Reports** (built): → 16 · L22 approved monthly card. *Release rule: card released only after trainer approval.*
- **22 Assessments** (built): ↔ 24, 23 · L13 · ← 46 · L37 question and problem banks
- **31 Code reviews** (built): ↔ 30 · L14 submissions in (trainer's own batches only), review result out. A card reaches Code Review only by Submit for review; a decision is final until the student resubmits.
- **35 Message Hub** (built): ↔ 18 · L19 · ↔ 34 · L18 · retired coordinator chat L20
- **37 Mock interviews** (built, `/trainer/interviews`): ↔ 36 · L16 · ← 38 · L17
- **43 Approvals** (built: leave, Cyber Range access and certificate proofs): ↔ 29 · L08 · ↔ 10 · L09 · ↔ 26 · L10. Every decision → 44 and 48.
- **50 Lab board** (labs plan v1.6, `/trainer/labs`; today's live table and exercise progress are built): → 29 · L40 lab assessments · ↔ 29 · L41 results, retry · ↔ 29 · L42 live status, message, extend, stop, view · ← 29 · L43 lab minutes · ↔ 43 · L08 lab requests. *Release rule 5.*

### Parent

- **10 Attendance** (S5): ↔ 09 · L07 · ↔ 43 · L09
- **15 Parent overview** (built): ← 01 · L01 · ← 13 · L03 · ← 14 · L31 · ← 41 · L30 · ← L34
- **16 Progress reports** (built): ← 21 · L22
- **17 Events** (built): ↔ 42 · L05 invitations down, RSVP up
- **18 Message trainer** (built): ↔ 35 · L19 · ← 14 · L31
- **27 Certificates** (built): ← 26 · L32 read-only
- **33 Projects and portfolio** (built): ← 32 · L15
- **40 Feedback survey** (built): ↔ IREP surveys · L26

### College

- **19 Overview** receives enrollment and readiness aggregates through L34 and L35.
- **39 Placement Readiness** shows readiness for affiliated students through L34 and L35.
- **Recruitment Requests** lets the college review and forward requests to consenting students.

The former 06 timetable redirects to Overview. L11 runs directly from trainer to student. College billing, settings, imports, reports, events, surveys and chat are unavailable to college accounts. L20 remains in the table as a tested prohibition.

### Admin (IREP staff)

College administration starts at `/admin/colleges/[collegeId]`. Staff select a college explicitly. Personal records, imports, roster decisions and mock drives require a logged support session for that staff member and college.

- **02 Accounts and settings** handles invitations, account access and verified birth dates. L27 uses self-service privacy requests and staff review.
- **03 Branches and batches** receives L25 and handles L24 alongside platform Training management.
- **20 MoU reports** receives usage through L23 and aggregates through L35.
- **28 Certifications** displays L35 aggregates. Named holders require a support session.
- **38 Mock drives** connects events to trainer interviews through L29 and L17.
- **40 Surveys** exchanges parent feedback through L26.
- **41 Announcements** sends L30 to students and parents.
- **42 Events** handles L05 invitations and responses and distributes L29 events.
- **45 Colleges and MoU terms** (S2): ← 01 · L01 · → 03 · L25
- **46 Content library** (S6): → 11 · L12 · → 22, 24, 44 · L37
- **47 Usage and billing** (quotas S12; billing S16 at `/admin/billing`): → 20 · L23 · → 29, 25, 08 · L36
- **48 Audit and consent** (S2): ↔ student and parent privacy · L27 · ← every sensitive action · L38
- **49 Support desk** (built): ← every screen · L39 · → 44 · L28

### Shared

- **01 Sign-in** (built): → 12, 13, 15, 19, 45 · L01
- **44 Notification centre** (S3): ← every screen · L39 · ← 49 · L28 · ← 46 · L37 templates

## 5. Rules the links must obey

### 5.1 Release rules

All four run through the trainer (screens 21 and 43):

1. A parent's monthly card is released only after the trainer approves it (21).
2. A Cyber Range session starts only after the trainer approves access (43).
3. A leave request changes attendance only after the trainer approves it (43).
4. An external certificate shows as verified only after the trainer approves the proof (43).
5. A lab assessment reaches students only after the trainer publishes it and its open time arrives (50, L40). A score change, retry or interruption resolution takes effect only after the trainer saves it (L41). Extra lab time and multi-node labs start only after approval (43, L08).

### 5.2 Who can message whom

Enforced in one function, `can_message` (see `apps/api/services/chat_policy.py`).

| Pair | Allowed | Where |
| --- | --- | --- |
| Student ↔ student, one to one | No | — |
| Student groups | Yes, moderated by trainers | 34 |
| Trainer ↔ parent, one to one | Yes, with Tamil–English translation | 35, 18 |
| Trainer ↔ college coordinator | No | L20 retired |
| Announcements | Trainer → batches and parents; IREP staff → placement groups and parents | 35, 41 |
| Trainer ↔ student, one to one | No (recommended; decision needed): use groups and review comments | — |
| Parent ↔ college, direct | No (recommended; decision needed): route through the trainer | — |
| Parent ↔ student | No (decision needed) | — |
| Admin → anyone | System notices and scoped announcements | 44, 41 |

### 5.3 Notification and audit events

Every approval, release and removal writes an audit entry (48, via `services/audit.record_audit`) and sends a notification (44). Under the Master Plan both are written through the outbox in the same transaction as the change.

| Event | Audit | Notify | Recipient | Screen |
| --- | --- | --- | --- | --- |
| `leave.requested` | yes | yes | trainer | 10 → 43 |
| `leave.decided` | yes | yes | parent | 43 |
| `lab_access.requested` | yes | yes | trainer | 29 → 43 |
| `lab_access.decided` | yes | yes | student | 43 |
| `certificate_proof.submitted` | yes | yes | trainer | 26 → 43 |
| `certificate_proof.decided` | yes | yes | student | 43 |
| `monthly_card.released` | yes | yes | parent | 21 |
| `at_risk.flagged` | yes | yes | trainer | 14 |
| `at_risk.parent_call` | yes | yes | parent | 14 → 18, 15 |
| `message.reported` | yes | yes | moderators | 34 → 35 |
| `message.removed` / `member.muted` | yes | yes | sender | 35 |
| `announcement.posted` | yes | yes | audience | 35, 41 |
| `schedule.change_decided` | yes | yes | trainer, students | 05 → 08 |
| `event.published` | yes | yes | audience | 42 |
| `event.rsvp` | yes | no | — | 17 |
| `survey.published` | yes | yes | parents | IREP → 40 |
| `data_request.created` / `data_request.completed` | yes | yes | authorized requester and staff | L27 |
| `support.ticket_replied` | no | yes | requester | 49 → 44 |
| `consent.recorded` | yes | no | — | 48 |
| `consent.requested` (a minor asks for an optional purpose; S16) | yes | yes | linked parents | student privacy → parent consent |
| `data_request.created` (self-service by a parent or an adult student; S16) | yes | yes | IREP staff (deletion: super admin), college admins | parent consent, student privacy → 48 |
| `student.dob_set` (IREP records a verified date of birth) | yes | no | — | 03 |
| `college.created` | yes | yes | first college admin | 45 |
| `invoice.issued` | yes | yes | college admins | 47 |
| `invoice.generated` / `invoice.paid` / `invoice.voided` / `billing.credit_added` | yes | no | — | 47 |
| `interview.slot_cancelled` | yes | yes (if booked) | student | 37 → 36 |
| `interview.submit` | yes | yes | student | 37 → 36 |
| `interview.recording_added` | yes | no | — | 37 |
| `drive.created` | yes | no | — | 42 → 38 |
| `drive.round_added` / `drive.round_removed` | yes | no | — | 38 |
| `drive.published` | yes | yes | round trainers, the batch's students | 38 → 37, 36 |
| `drive.shortlist_published` | yes | yes | shortlisted students | 38 |
| `lab_assessment.published` | yes | yes | the batch's students | 50 → 29 |
| `lab_assessment.submitted` (manual or auto) | yes | no | — | 29 → 50 |
| `lab_assessment.interrupted` | yes | yes | trainer | 29 → 50 |
| `lab_assessment.resolved` / `lab_assessment.retry` / `lab_submission.overridden` | yes | yes | student | 50 → 29 |
| `lab.extend` (trainer adds time; practice or assessment) | yes | yes | student | 50 → 29 |
| `lab.stop_by_trainer` | yes | yes | student | 50 → 29 |
| `lab.view` (start, end) / `lab.view_request` | yes | yes | student | 50 → 29 |
| `live.recording_start` / `live.recording_stop` (trainer presses Record or Stop; LiveKit, plan v1.2 PR 6-7) | yes | no | — | 07 |
| `live.recording_ready` (recorder finished and the file fits the college's storage, L36) | no | yes | the batch's students | 07 → 08 |
| `live.recording_failed` (recorder failed or aborted; also "not kept" when over the storage quota) | no | yes | trainer who started it | 07 |
| `lab.file_transfer` (names and sizes only) | yes | no | — | 29 |

Event names are derived from the flows in the source document. Confirm any new ones in the PR that adds them.

### 5.4 Who sees what

| Data | Student | Parent | Trainer | College | Admin |
| --- | --- | --- | --- | --- | --- |
| Readiness and scores | Own | Own child | Assigned batches | Aggregates and bands | Support access, logged |
| Attendance | Own | Own child | Assigned batches | Averages | Support access, logged |
| Code and test details | Own | Summary only | Assigned batches | No | No |
| Trainer private notes | No | No | Yes | No | No |
| Chats | Own groups | Own threads | Own threads and groups | Own threads | No |
| Certificates | Own | Own child | Assigned batches | Counts and proof status; who holds which earned certificate (name, register no, title, issuer, date; no proof files or notes; each read audited; decision D1, 27 Nov 2026) | No |
| Consent and audit | Own consent | Own consent | No | Export requests | Full audit trail |
| Lab assessment score | Own, with task details | Own child, one line, after consent | Assigned batches, full detail | Averages by batch or branch | Support access, logged |
| Practice lab activity | Own | No | Assigned batches: live status and minutes | Total hours | Support access, logged |
| Lab files | Own | No | Submitted assessment files of assigned batches | No | No |
| Trainer views of a student's lab | Own list (`/student/privacy`) | No | Own views | No | Audit (48) |

- **45 IREP college administration**: ↔ student profile · L44 profile change requests (staff review only).
