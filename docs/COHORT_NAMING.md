# IREP cohort naming

The existing batch IDs, route paths and database schema remain authoritative. No V2 environment is required. Existing assignments, grades, attendance, department and college affiliations are not changed.

## Original local demo database
From `apps/api` using the original virtual environment and .env:

1. Stop the local API and take a consistent backup of the original database.
2. Run `python -m seed.rename_demo_cohorts` to preview (read-only).
3. Check the identities and counts, then run `python -m seed.rename_demo_cohorts --apply`.
4. Restart the API and web app. Do not run the legacy full seed to rename cohorts.

The command targets six canonical demo IDs only and refuses unexpected owners, names, academic years or conflicting references. It skips absent records and updates the corresponding cached Student.batch_name fields. It is idempotent and uses the existing local-development database guard. Other legacy/custom batches are untouched. A fresh demo seed retains historical test-fixture names until this command is run. No production data migration is performed.

| Old | New | Reference |
| --- | --- | --- |
| IT-A | IREP Cohort 01 | IREP-2026-C01 |
| AI&DS | IREP Cohort 02 | IREP-2026-C02 |
| CSE-A | IREP Cohort 03 | IREP-2026-C03 |
| CSE-B | IREP Cohort 04 | IREP-2026-C04 |
| Cyber | IREP Cohort 05 | IREP-2026-C05 |
| DEMO-FND | IREP Cohort 06 | IREP-2026-C06 |

## New program cohorts

The existing IREP staff create-batch API accepts the existing two name fields. The admin form defaults both to `IREP Cohort`, which requests automatic server-side numbering for the academic year. A write lock on the reserved training branch serializes numbering across programs. The first six 2026–27 numbers are reserved for the original demo groups. Custom names remain supported for compatibility. The reference is derived from the canonical short name and academic year, not from the trainer's department or the array position. Existing display strings that come from Batch.name, Batch.short_name or Student.batch_name follow the renamed records; historical notification text and independently named groups are not rewritten.
