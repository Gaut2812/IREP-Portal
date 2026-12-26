# IREP administration dashboard delivery record

19 December 2026 · [Trainer integration evidence](IREP_TRAINER_INTEGRATION_TEST_REPORT.md) · [Student audit](IREP_STUDENT_FUNCTIONAL_AUDIT.md)

## Navigation and data

The existing administration dashboard links to searchable directories with record views. The baseline totals below were queried on an isolated demo database before the browser tests created any extra records.

| Card | Baseline | Directory | Detail evidence |
| --- | ---: | --- | --- |
| Students | 614 | `/admin/training/students` | Student identity, account, training assignment, attendance, readiness breakdown, assessment, coding, projects and interviews |
| Trainers | 4 | `/admin/training/trainers` | Programs, batches, assigned learners, class schedule and training progress |
| Training programs | 1 | `/admin/training/programs` | Description, schedule, syllabus, assigned staff and enrollment |
| Program batches | 1 | `/admin/training/batches` | Assigned trainers, capacity, enrolled students, dates and assessment data |

The admin total counts registered accounts. Trainer dashboards count learners in current assigned groups. Only one seeded batch has an explicit ProgramBatch record. Five other legacy learning groups under Arun were left unchanged. The platform manages training allocation independently of the student's college.

## Implementation summary

- Dashboard and directories are in `apps/web/src/app/admin/page.tsx`, `admin/training/page.tsx`, `admin/training/[...directory]/page.tsx`, `admin/training/[...directory]/records.tsx` and `admin/student-applications/page.tsx` under the web app.
- The server uses `apps/api/routers/training_administration.py`, `apps/api/services/training_directory.py`, `apps/api/services/training_scope.py` and `apps/api/models/schema.py`. The API schema and generated TypeScript definitions were updated.
- Under `/api/v1/admin/training`, staff use GET `/overview`, `/directory-options`, `/directory/{kind}` and `/directory/{kind}/{record_id}`. Program and batch planning use PUT `/programs/{program_id}/details` and `/batches/{batch_id}/dates`. The existing program creation and assignment routes remain in use.
- Migration `0051_training_directory` adds optional program and batch dates, program description and an optional program reference on applications. Existing assignments and missing dates were preserved. The subsequent trainer migration `0052_attendance_register` is a separate change.

## Verification

All eight `apps/api/tests/test_training_directory.py` cases passed. They reconcile database totals, distinguish zero from an unevaluated profile, validate program preference and dates, and deny staff-only paths to student, trainer and college roles. All three Chrome cases in `apps/web/e2e/admin-directory.spec.ts` passed on the final build. They cover four dashboard cards, directories, detail and enrollment views, search, combined student filters, paging, return navigation and saving planning data on an isolated test program. Production data was untouched. The broader portal still requires the external checks listed in the trainer report.
