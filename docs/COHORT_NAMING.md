# IREP learning group naming

The existing batch IDs, route paths and database schema remain authoritative. No V2 environment is required. Existing assignments, grades, attendance, department and college affiliations are not changed.

## Original local demo database

The trainer dashboard and learning group screens already display the new names for the six legacy demo IDs. The optional command also updates stored names used by older screens and exports.
From `apps/api` using the original virtual environment and .env:

1. Stop the local API and take a consistent backup of the original database.
2. Run `python -m seed.rename_demo_cohorts` to preview (read-only).
3. Check the identities and counts, then run `python -m seed.rename_demo_cohorts --apply`.
4. Restart the API and web app. Do not run the legacy full seed to rename cohorts.

The command targets six canonical demo IDs only and refuses unexpected owners, names, academic years or conflicting references. It skips absent records and updates the corresponding cached Student.batch_name fields. It is idempotent and uses the existing local-development database guard. Other legacy/custom batches are untouched. A fresh demo seed retains historical test-fixture names until this command is run. No production data migration is performed.

| Old | New | Reference |
| --- | --- | --- |
| IT-A | IREP Learning Group 01 | IREP-LG-2026-001 |
| AI&DS | IREP Learning Group 02 | IREP-LG-2026-002 |
| CSE-A | IREP Learning Group 03 | IREP-LG-2026-003 |
| CSE-B | IREP Learning Group 04 | IREP-LG-2026-004 |
| Cyber | IREP Learning Group 05 | IREP-LG-2026-005 |
| DEMO-FND | IREP Learning Group 06 | IREP-LG-2026-006 |

## New program learning groups

The staff creation form defaults both name fields to `IREP Learning Group` for automatic numbering by academic year. A database lock serializes numbering across programs. The first six numbers for 2026–27 are reserved for the original demo groups. Custom names remain supported and use their stable group IDs as references. The admin can link an existing group to a program while preserving its roster, trainer assignments and academic affiliations.
