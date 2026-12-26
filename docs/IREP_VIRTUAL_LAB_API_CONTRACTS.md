# Virtual Lab API contracts (simulation reference)

> These notes describe the earlier browser simulation. Live projects now use a separate local Docker provider by default. See the [current setup](IREP_VIRTUAL_LAB_SETUP.md), [workspace contracts and security](IREP_WORKSPACE_SECURITY.md) and [current completion table](IREP_VIRTUAL_LAB_TEST_REPORT.md). To reproduce the simulation walkthrough, select GPU demo on the lab dashboard.

Paths below are relative to `/api/v1`. The browser uses the existing `fetchApi` authentication and error handling. The project routes use development-only exchange operations for sharing. Existing interactive labs continue using the portal's own contracts in `apps/web/contracts/labs.openapi.yaml` and `apps/web/contracts/labs.ws.md`.

## Existing integrations

| Method and path | Data used |
| --- | --- |
| GET `/student/dashboard?lang=en` | Student ID, track, current training program and group label |
| GET `/student/projects/my-team` | Current team ID for the sprint board |
| GET `/trainer/batches` | Authorized batches, programs, tracks and roster totals |
| GET `/admin/training/programs` | Program names offered in configuration |
| GET `/student/labs` and existing session, approval and assessment operations | Retained in the legacy and v1.5 surfaces. New project demos never call existing grading or execution operations. |

## Temporary exchange

The router is mounted under `/dev/labs/projects` only in the existing development environments. It is excluded from production routing and the public OpenAPI schema. The UI enables exchange for localhost and 127.0.0.1 API addresses or when `NEXT_PUBLIC_LAB_DEMO_EXCHANGE=true` is explicitly set. This flag cannot enable an absent API. Use one API worker. All published briefs, review decisions and submitted copies are lost on restart.

| Method and suffix | Contract |
| --- | --- |
| GET root | Student receives current batch assignments and own progress. Trainer receives owned assignments for currently assigned batches and progress for current roster members. Returns `{batch, assignments, progress}`. No file bytes. |
| POST root | Trainer posts `{batch,title,lab,tech,program,runtime,due,difficulty,instructions,criteria,files}`. The server checks the batch, assigns the owner and returns `{id}`. Dates use YYYY-MM-DD. |
| POST `/{id}/start` | Current student in that batch registers progress and receives `{files}`. Reopening does not reset progress. |
| POST `/{id}/submit` | Student posts `{project,name,description,outcomes,files}`. Returns a server-generated snapshot ID. An initial submission must meet the deadline. A requested revision can follow it. |
| GET `/{id}/{student}/{version}` | Owning trainer with current roster access reads that version, including files. |
| POST `/{id}/{student}/{version}/review` | Author submits `{status,marks,feedback}` for the latest version. Marks range from 0 through 100. Decisions are Under review, Changes requested, Approved and Completed. Only Changes requested reopens submissions. |

Files are arrays with `path` and `text`, optional `folder` or base64 `binary`. The encoded request limit for the demonstration is approximately 5 MiB per publication/submission and 64 MiB of aggregate payload per process. This accounting is an application guard and does not provide transport limits. Responses use FastAPI status codes including 403 for role mismatch, 404 for unavailable records, 409 for invalid state, 413 for oversize content and 422 for validation. Browser metadata and local files are user controlled. Treat them as untrusted.

## Proposed provider integration

These routes are proposals only. Reuse existing lab catalog, session, terminal, kernel and assessment operations wherever semantics match. Keep new persistence separate from the official grade path until evidence is verified.

| Future method and route | Purpose |
| --- | --- |
| GET/POST `/lab-projects`, GET/PATCH `/lab-projects/{id}` | Cursor-based listing, idempotent creation, metadata, version checks and archive |
| GET/POST `/lab-projects/{id}/files` | Scoped path listing and uploads. Store immutable file revisions and require If-Match on edits. Notebook content uses nbformat 4. |
| POST `/runtimes/request`, GET `/runtimes/{id}`, POST `/runtimes/{id}/stop` and `/restart` | Accept a project, machine and idempotency key. Return a runtime handle, state, queue position and lease expiry. |
| GET `/resources/availability`, `/usage`, `/quota`, `/queue` | Server-authoritative capacity, metering, reset instant and student-visible queue details |
| POST `/executions` and `/executions/{id}/interrupt` | Queue a job in an isolated workspace or interrupt an authorized job |
| GET/POST `/lab-assignments`, POST `/lab-submissions`, GET `/lab-submissions/{id}` and POST `/lab-submissions/{id}/review` | Persist published versions, freeze file revision manifests, validate current batch scope and record audit decisions |

The TypeScript interfaces live in `projects/contracts.ts`. The `RuntimeEvent` discriminated union in `projects/runtime.ts` covers execution and notebook output, terminal data, status, GPU and resource metrics, queue changes and training progress. Wrap events with authorized runtime ID, sequence, schema version and server timestamp. Validate before dispatch, deduplicate sequences and recover gaps with a scoped state fetch. Never log code, terminal input, files, tokens or notebook content.
