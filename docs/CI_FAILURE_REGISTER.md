# PR 12 failure register

[Run 99](https://github.com/Gaut2812/IREP-Portal/actions/runs/49498135192) tested `da07c12`. The same 43 API tests failed on both engines. Each appears once below. The 32 Chromium failures and 11 gate IDs follow. Results are from the corrected local suites. GitHub uploads the browser JSON summary. Local Chromium traces supplied the request, response and page evidence. See [verification and release constraints](../IMPLEMENTATION_STATUS.md#pr-12-verification) for commands and totals.

Class numbers follow the investigation brief. 1 denotes application logic, 2 retired expectations, 3 incomplete ownership transfer, 4 invalid fixtures, 5 tenant authorization, 6 migrations, 7 unavailable providers, 8 isolation or timing, 9 generated contracts and 10 documentation. The primary cause is recorded per test. The earlier class 9 failure was fixed before run 99. Neither engine failed migration in run 99.

## API

A missing key typically came from indexing a denial response as a success payload. The college guard correctly returned HTTP 403 before these handlers ran. IREP operations now validate the staff bearer, database account and selected college. Individual records additionally require an audited, unexpired support session. Test changes retain the original functional assertion under the authorized actor unless a retirement is explicitly indicated.

| Original test | Module | Error | Root cause | Class | Fix and replacement assertion | Verification |
| --- | --- | --- | --- | --- | --- | --- |
| `test_antivirus.py::test_recording_and_student_import_are_scanned_too` | Antivirus | assert (403 == 422) | College import blocked before scanning | 3 | Use scoped import and require scanner rejection | Both pass |
| `test_phase1_deletes.py::test_college_deletes_a_draft_event_but_not_a_published_one` | Events | KeyError: 'id' | College deletion removed | 3 | Staff delete drafts and cannot delete published events | Both pass |
| `test_phase1_deletes.py::test_college_deletes_a_generated_report` | MoU | KeyError: 'report' | Report creation denied | 3 | Staff generate and delete the stored report | Both pass |
| `test_phase4_college_parent.py::test_parent_changes_the_reply_and_the_reason_reaches_the_college_without_a_name` | Events | HTTP 403 response | College cannot invite | 3 | Staff publish and receive anonymous changes to parent replies | Both pass |
| `test_phase4_college_parent.py::test_replies_close_at_the_deadline` | Events | HTTP 403 response | Invitation setup denied | 3 | Publish under staff and refuse late replies | Both pass |
| `test_phase4_college_parent.py::test_deadline_must_be_before_the_start` | Events | AssertionError: assert 403 == 422 | Guard preceded date checks | 3 | Validate deadline before event start as staff | Both pass |
| `test_phase4_college_parent.py::test_college_sees_who_holds_which_certificate` | Certificates | assert 403 == 200 | Named holders are private | 3 | Search and filter under a support session | Both pass |
| `test_phase4_college_parent.py::test_certificate_holders_guards` | Certificates | assert (403 == 200) | Holder view lost its owner | 3 | Require session and enforce the selected college | Both pass |
| `test_s16_dpdp.py::test_college_records_date_of_birth` | Privacy | assert (403 == 200) | College cannot record DOB | 3 | Validate DOB and audit the scoped staff write | Both pass |
| `test_s16_dpdp.py::test_import_validates_the_dob_column` | Import | KeyError: 'summary' | Import denied before preview | 3 | Check invalid dates in a supported dry run | Both pass |
| `test_screen_02_settings.py::test_add_a_placement_officer_who_signs_in_to_the_college_ui` | Accounts | assert 403 == 201 | College cannot grant roles | 3 | Staff invite a placement officer and verify limited sign-in | Both pass |
| `test_screen_02_settings.py::test_invite_trainer_and_map_to_batch` | Accounts | assert 403 == 201 | Trainer setup lacked an owner | 3 | Staff invite a trainer and allocate a batch | Both pass |
| `test_screen_02_settings.py::test_deactivation_rules_and_sign_in` | Accounts | AssertionError: assert 403 == 409 | Deactivation blocked before lifecycle checks | 3 | Deactivate and restore under staff, verify login | Both pass |
| `test_screen_02_settings.py::test_last_admin_cannot_be_deactivated` | Accounts | KeyError: 'invite_link' | College cannot invite another admin | 3 | Create the second admin as staff and protect the last one | Both pass |
| `test_screen_02_settings.py::test_branding_validation` | Branding | HTTP 403 response | College cannot edit settings | 3 | Staff validate URL and retention bounds | Both pass |
| `test_screen_02_settings.py::test_student_search_is_tenant_scoped` | Privacy | KeyError: 'students' | College cannot search students | 3 | Require audited search and verify tenant exclusion | Both pass |
| `test_screen_03_structure.py::test_first_admin_sets_up_a_new_college` | Directory | HTTP 403 response | First college login no longer manages structure | 3 | Staff create departments and batches and import students | Both pass |
| `test_screen_03_structure.py::test_reimport_updates_and_reports_row_errors` | Import | KeyError: 'id' | Branch creation denied | 3 | Staff reimport rows and verify updates and errors | Both pass |
| `test_screen_03_structure.py::test_branches_batches_and_trainers` | Allocation | KeyError: 'id' | Missing staff branch and batch operations | 3 | Verify mappings and removals under scoped staff | Both pass |
| `test_screen_03_structure.py::test_promote_moves_batch_and_students` | Progression | KeyError: 'id' | Promotion setup denied | 3 | Staff promote the batch and check member semesters | Both pass |
| `test_screen_03_structure.py::test_demo_college_structure_matches_the_cohort` | Directory | KeyError: 'students_total' | College structure unavailable | 3 | Staff check the seeded cohort aggregates | Both pass |
| `test_screen_04_trainer_batches.py::test_structure_down_and_roster_changes_up` | Roster | KeyError: 'id' | Submission returned 410 and review had no owner | 3 | Assigned trainer requests a move, scoped staff approve and access changes | Both pass |
| `test_screen_04_trainer_batches.py::test_rejection_needs_a_reason` | Roster | KeyError: 'id' | Submission and review unavailable | 3 | Check reason, rejection and prevention of a second decision | Both pass |
| `test_screen_21_16_20_49.py::test_mou_report_carries_terms_and_aggregates_only` | Reports | KeyError: 'report' | College report retired from UI | 3 | Staff verify MoU terms and aggregate-only report | Both pass |
| `test_screen_26_27_28_certificates.py::test_college_sees_counts_only` | Certificates | KeyError: 'totals' | College certification module removed | 3 | Staff verify aggregate counts without private data | Both pass |
| `test_screen_34_moderation_s10.py::test_college_terms_block_or_flag_to_the_moderation_queue` | Safety | AssertionError: assert 403 == 201 | College cannot change moderation terms | 3 | Staff set terms and check blocking and flag queue | Both pass |
| `test_screen_37_38_39.py::test_a_drive_event_on_42_creates_its_drive_on_38` | Drives | KeyError: 'id' | College event creation denied | 3 | IREP event creates the linked drive | Both pass |
| `test_screen_37_38_39.py::test_publishing_a_drive_puts_interview_slots_on_the_trainers_37` | Drives | KeyError: 'id' | Drive setup denied | 3 | Staff publish and verify trainer interview slots | Both pass |
| `test_screen_37_38_39.py::test_results_are_scores_only_and_the_shortlist_is_published_once` | Drives | KeyError: 'shortlisted' | College lacked shortlist access | 3 | Authorized staff see scores only and publish once | Both pass |
| `test_screen_37_38_39.py::test_drives_guard_role_and_college` | Drives | AssertionError: assert 403 == 404 | Guard prevented tenant checks | 3 | Test supported staff, invalid scope and role denial | Both pass |
| `test_screen_37_38_39.py::test_drive_in_tamil` | Drives | KeyError: 'title' | College publication denied | 3 | Check legacy API translations under scoped staff and keep the staff portal English | Both pass |
| `test_screen_41_40.py::test_college_and_trainer_chat` | Chat | KeyError: 'trainers' | College to trainer messaging retired | 2 | Reject both directions and check persisted thread state | Both pass |
| `test_screen_41_40.py::test_announcement_reaches_the_group_students_and_parents` | Broadcast | HTTP 403 response | College sender forbidden | 3 | Staff publish to students and parents and verify group delivery | Both pass |
| `test_screen_41_40.py::test_large_audiences_are_split_into_chunks` | Broadcast | KeyError: 'recipients' | College sender forbidden | 3 | Check actual chunking and delivery under staff | Both pass |
| `test_screen_41_40.py::test_survey_goes_out_and_aggregates_come_back` | Surveys | KeyError: 'id' | Publishing owner missing | 3 | Staff publish, parent replies and staff see aggregates | Both pass |
| `test_screen_41_40.py::test_college_sets_its_aws_academy_link` | Labs | AssertionError: assert 403 == 422 | College settings removed | 3 | Staff set a validated AWS Academy URL | Both pass |
| `test_screen_42_17_14.py::test_invitations_go_down_and_rsvp_counts_come_up` | Events | HTTP 403 response | No authorized event publisher | 3 | Staff invite and count parent RSVPs | Both pass |
| `test_screen_42_17_14.py::test_event_validation_and_guards` | Events | AssertionError: assert 403 == 422 | Guard intercepted invalid dates | 3 | Validate inputs and refuse unauthorized actors | Both pass |
| `test_screen_42_17_14.py::test_a_published_drive_reaches_the_dashboard_and_the_placement_group` | Events | HTTP 403 response | College cannot publish | 3 | Verify staff publication in dashboard and placement group | Both pass |
| `test_screen_47_quotas.py::test_mou_report_carries_usage_figures` | Usage | KeyError: 'report' | Report generation denied | 3 | Check metered usage in staff MoU output | Both pass |
| `test_super_admin.py::test_one_parent_with_several_children_and_consent_recorded` | Consent | KeyError: 'imported' | College import blocked before linking | 3 | Verify one parent, multiple children and consent evidence | Both pass |
| `test_super_admin.py::test_parent_data_without_consent_is_not_saved` | Consent | KeyError: 'can_import' | Import denied before validation | 3 | Refuse unconsented parent data and verify storage | Both pass |
| `test_super_admin.py::test_parents_stay_inside_their_college_and_emails_are_not_hijacked` | Consent | KeyError: 'imported' | Import denied before tenant checks | 3 | Exercise email conflicts and isolate parent links | Both pass |

## Chromium

The file and test titles identify the original assertions. Staff pages use `/admin/colleges/[collegeId]/…`. The old college routes redirect to Overview. Parent language coverage is retained. Successful provider contracts run solely in the isolated test server.

| Original test | Module | Error | Root cause | Class | Fix and replacement assertion | Verification |
| --- | --- | --- | --- | --- | --- | --- |
| `college: a draft event can be edited and deleted; a published one only cancelled` | `phase1-deletes.spec.ts` | locator.fill timed out | College redirect replaced the expected management screen | 3 | Edit and delete drafts as staff, cancel published events | Pass |
| `college: a generated MoU report can be deleted` | `phase1-deletes.spec.ts` | Test timeout | College redirect replaced the expected management screen | 3 | Generate and delete a report as staff | Pass |
| `lists holders with names and filters by search` | `phase4-college-parent.spec.ts` | expect(locator).toBeVisible() failed | College redirect replaced the expected management screen | 3 | Search named holders with a support session | Pass |
| `college certifications remain English` | `phase4-college-parent.spec.ts` | expect(locator).toBeVisible() failed | College redirect replaced the expected management screen | 3 | Check English in the staff certification view | Pass |
| `/college/structure explains itself` | `phase4-college-parent.spec.ts` | expect(locator).toBeVisible() failed | College redirect replaced the expected management screen | 3 | Check staff structure guidance | Pass |
| `/college/drives explains itself` | `phase4-college-parent.spec.ts` | expect(locator).toBeVisible() failed | College redirect replaced the expected management screen | 3 | Check staff drive guidance | Pass |
| `/college/timetable explains itself` | `phase4-college-parent.spec.ts` | expect(locator).toBeVisible() failed | College scheduling is retired | 2 | Verify redirect and absence of timetable controls | Pass |
| `add a placement officer who then signs in to the college UI` | `screen02-settings.spec.ts` | locator.fill timed out | College redirect replaced the expected management screen | 3 | Invite and sign in a limited placement officer | Pass |
| `an invitation can be revoked and sent again` | `screen02-settings.spec.ts` | locator.fill timed out | College redirect replaced the expected management screen | 3 | Revoke and resend as IREP staff | Pass |
| `college settings remain English` | `screen02-settings.spec.ts` | expect(locator).toBeVisible() failed | College redirect replaced the expected management screen | 3 | Keep staff settings English with a legacy preference | Pass |
| `the first admin of a new college sets up branches, batches and imports students @L25` | `screen03-structure.spec.ts` | expect(locator).toBeVisible() failed | College redirect replaced the expected management screen | 3 | Create affiliation and structure as staff and verify supported import | Pass |
| `shows the demo college structure and remains English with a legacy Tamil preference` | `screen03-structure.spec.ts` | expect(locator).toHaveText(expected) failed | College redirect replaced the expected management screen | 3 | Verify staff cohort view and English locale | Pass |
| `roster, student profile, private note, roster request rejected by the college @L24` | `screen04-trainer-batches.spec.ts` | locator.selectOption timed out | Trainer request removed and review stranded | 3 | Submit as an assigned trainer and reject in staff review with a reason | Pass |
| `the trainer shows the check-in code and a student checks in with it` | `screen09-attendance.spec.ts` | locator.click timed out | Schedule creation can conflict with seeded classes | 8 | Use a separate current check-in session, verify its window and submit the actual displayed code | Pass |
| `the college generates and downloads a report` | `screen21-16-20-49-reports-support.spec.ts` | expect(locator).toBeVisible() failed | College redirect replaced the expected management screen | 3 | Generate and download from IREP reports | Pass |
| `should submit code and display 18 / 18 hidden tests passed` | `screen24-coding.spec.ts` | expect(locator).toBeVisible() failed | Unconfigured execution was refused | 7 | Verify refusal without Judge0 and safe display of a controlled contract result | Pass |
| `a student asks and gets a hint; the daily count goes down` | `screen25-34-buddy-moderation.spec.ts` | Test timeout | No configured model | 7 | Verify unavailable refusal and a controlled hint with allowance change | Pass |
| `the college adds and removes a word` | `screen25-34-buddy-moderation.spec.ts` | locator.click timed out | College redirect replaced the expected management screen | 3 | Manage terms from staff moderation | Pass |
| `a practice chat quizzes me; answers take thumbs; chats rename and delete` | `screen25b-study-buddy-chats.spec.ts` | Test timeout | No configured model | 7 | Use the Buddy test adapter to check quiz, rating, rename and delete | Pass |
| `a failed submission links to Study Buddy, which explains it in a new chat` | `screen25b-study-buddy-chats.spec.ts` | expect(locator).toBeVisible() failed | Missing grading and AI providers | 7 | Use controlled failed evaluation and Buddy contracts and isolated authentication | Pass |
| `the college sees counts only` | `screen26-27-28-certificates.spec.ts` | expect(locator).not.toHaveText(expected) failed | Named details need a separate permission | 3 | Verify aggregates only without a support session | Pass |
| `renders the board, moves a card by drag and by menu, blocks Done without an approved PR, shares a stand-up` | `screen30-sprint-board.spec.ts` | expect(locator).toContainText(expected) failed | Prior tasks changed fixed totals | 8 | Recompute points and percentages from the returned task columns and check permissions | Pass |
| `a teammate's move and a trainer approval show up live` | `screen30-sprint-board.spec.ts` | expect(locator).toHaveText(expected) failed | Fixed card counts depended on earlier writes | 8 | Assert the live change relative to the initial count and show trainer feedback | Pass |
| `threads, per-thread messages, translate, reply, moderation and broadcast` | `screen35-message-hub.spec.ts` | locator.click timed out | Trainer translation control retired | 2 | Require English-only trainer controls and retain thread, reply, moderation and broadcast checks | Pass |
| `a drive event on 42 becomes a drive; publishing puts interview slots on the trainer's 37 @L29 @L17` | `screen37-38-39-interviews-drives-readiness.spec.ts` | locator.fill timed out | College redirect replaced the expected management screen | 3 | Staff publish and trainer sees slots | Pass |
| `results show scores only and the shortlist is published` | `screen37-38-39-interviews-drives-readiness.spec.ts` | locator.click timed out | College redirect replaced the expected management screen | 3 | Publish scores and shortlist under logged access | Pass |
| `remains English with a legacy Tamil preference` | `screen37-38-39-interviews-drives-readiness.spec.ts` | expect(locator).toBeVisible() failed | College redirect replaced the expected management screen | 3 | Verify staff drive view stays English | Pass |
| `the college chats with a trainer @L20` | `screen41-40-messages-surveys.spec.ts` | locator.selectOption timed out | Private college chat retired | 2 | Verify redirect, absent controls and direct POST denial | Pass |
| `an announcement reaches parents' overview @L30` | `screen41-40-messages-surveys.spec.ts` | locator.click timed out | College redirect replaced the expected management screen | 3 | Verify staff announcement on parent overview | Pass |
| `a survey goes out and a parent answers it @L26` | `screen41-40-messages-surveys.spec.ts` | locator.fill timed out | College redirect replaced the expected management screen | 3 | Staff publish and parent responds | Pass |
| `the college invites parents and their RSVPs come back as counts @L05` | `screen42-17-14-events-at-risk.spec.ts` | locator.click timed out | College redirect replaced the expected management screen | 3 | Staff publish and count parent responses | Pass |
| `a parent call reaches the parent's overview @L31` | `screen42-17-14-events-at-risk.spec.ts` | locator.click timed out | Seeded flag referenced a former assignment | 4 | Seed the flag for a current assignment and verify parent delivery | Pass |

## Interconnect

The gate checks actual outcomes. A missing pass or any failed test blocks active and retired rows. L27 had already recovered in run 99. The retirement of L20 preserves its ID and adds mandatory denial coverage.

| ID | Relationship | Error | Root cause | Class | Fix and replacement assertion | Verification |
| --- | --- | --- | --- | --- | --- | --- |
| L05 | IREP events and parent RSVP | Missing pass and 3 failed tags | Old ownership contract | 10 | Update endpoints and verify linked outcomes | Pass |
| L17 | IREP drives and trainer slots | Missing pass and 2 failed tags | Old ownership contract | 10 | Update endpoints and verify linked outcomes | Pass |
| L20 | Retired college and trainer chat | Missing pass and 2 failed tags | Old ownership contract | 10 | Require denial tests on retired link | Pass |
| L23 | Metered usage in staff reports | Missing pass and 1 failed tag | Old ownership contract | 10 | Update endpoints and verify linked outcomes | Pass |
| L24 | Trainer requests and staff review | Missing pass and 2 failed tags | Old ownership contract | 10 | Update endpoints and verify linked outcomes | Pass |
| L25 | Staff directory and imports | Missing pass and 2 failed tags | Old ownership contract | 10 | Update endpoints and verify linked outcomes | Pass |
| L26 | Staff surveys and parent answers | Missing pass and 2 failed tags | Old ownership contract | 10 | Update endpoints and verify linked outcomes | Pass |
| L29 | IREP drive events and publication | Missing pass and 3 failed tags | Old ownership contract | 10 | Update endpoints and verify linked outcomes | Pass |
| L30 | Staff announcements and delivery | Missing pass and 2 failed tags | Old ownership contract | 10 | Update endpoints and verify linked outcomes | Pass |
| L31 | Assigned trainer and linked parent | 1 failed tag | Former student assignment | 4 | Use active roster membership | Pass |
| L35 | Readiness monitoring and staff aggregates | 2 failed tags | Old ownership contract | 10 | Update endpoints and verify linked outcomes | Pass |

## Other findings during verification

- Local Chromium traces showed failed jsDelivr requests for Monaco and PGlite. Serve the pinned distributions locally. Verify editing, file handling, real browser SQL, exercise scoring and trainer stop. These were local dependency failures in addition to the run 99 list.
- The support audit test counted earlier sessions. Filter by the session under test. Align the parent locale catalogs for the added controls.
- Both invitation APIs exposed student delivery details outside support. Restrict lists and actions and verify denied requests preserve the original token and account. Add an authenticated student access toggle and queue Keycloak enablement changes.
- Concurrent submissions for one roster position must result in one pending request. Recheck assignments at review. Reject stale trainer mappings without changing the student.
- Imported students start unevaluated. Enrollment updates discussion membership. Cross-college program moves remain in Training management.
- A reused disposable seed aged past the ten-minute online window. Reading group messages also updated presence during the first render. Establish presence first and verify badges, online counts and helpers against the group APIs. Verify both directions of the group conversation in a new login.
- The migration guard refuses populated SQLite databases with an empty revision. The synthetic refusal and versioned upgrade tests do not establish compatibility with an unavailable original database.
- Both LiveKit browser checks were infrastructure skips in run 99. An additional local run exposed a retired Tamil expectation in `screen07-livekit.spec.ts` (class 2). Use an isolated class and assert English, real webhook attendance and moderation. Both cases passed against the local server.
