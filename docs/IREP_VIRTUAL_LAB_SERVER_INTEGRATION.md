# Running the demo and integrating servers (simulation reference)

> These notes describe the earlier browser simulation. Live projects now use a separate local Docker provider by default. See the [current setup](IREP_VIRTUAL_LAB_SETUP.md), [workspace contracts and security](IREP_WORKSPACE_SECURITY.md) and [current completion table](IREP_VIRTUAL_LAB_TEST_REPORT.md). To reproduce the simulation walkthrough, select GPU demo on the lab dashboard.

## Local demo on Windows

Use the repository's existing environments and the demo accounts in the [root README](../README.md). No new dependencies, database schema changes or cloud resources are required. The following commands create a new disposable SQLite database to avoid altering an existing database. Run from the repository root, with the existing Python environment activated, or substitute the interpreter path used for this checkout below.

```powershell
Set-Location apps/api
$env:ENVIRONMENT = "development"
$db = Join-Path $env:TEMP ("irep-lab-demo-" + [guid]::NewGuid().ToString() + ".db")
$env:DATABASE_URL = "sqlite:///" + $db.Replace("\", "/")
.\.venv-v2\Scripts\python.exe -m alembic upgrade head
.\.venv-v2\Scripts\python.exe -m seed.run_seed
.\.venv-v2\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
```

Only run the seed command on the newly created database. For an already configured local demo, use its normal startup procedure. Keep one API worker running across the entire presentation. Reloading the API resets the in-memory exchange. Files saved on the student device persist across server restarts. An assignment ID from a previous process cannot receive another submission.

In another PowerShell terminal from the repository root, with the existing web dependencies installed, run the following.

```powershell
Set-Location apps/web
$env:NEXT_PUBLIC_API_URL = "http://localhost:8000/api/v1"
node scripts/prepare-browser-assets.mjs
node node_modules/next/dist/bin/next dev
```

The normal `pnpm dev` script also prepares browser assets. This checkout had Node and the pnpm dependency tree installed but no pnpm executable on PATH. For an optimized local presentation, substitute `node node_modules/next/dist/bin/next build` followed by `node node_modules/next/dist/bin/next start`. Open [the portal](http://localhost:3000). Keep the same origin and browser profile to retain drafts and demo configuration. Follow the [role walkthrough](IREP_VIRTUAL_LAB_ARCHITECTURE.md).

## Replacing simulation

1. **Keep the two lab paths distinct.** Preserve the existing real practice, session, approval and assessment operations. Bind the interfaces in `apps/web/src/features/labs/projects/contracts.ts` to production services using the portal's typed API client and schema validation. Retire the development exchange for shared work. Authorize every action from the verified user, current batch membership, tenant ownership and active assignment. Never infer rights from local settings or project metadata.
2. **Persist work before enabling execution.** Store projects, immutable revisions, memberships, grants, usage ledgers and reviews in durable transactional storage. Keep large blobs in scoped object storage with short-lived upload grants, checksum and size verification, content scanning, retention and deletion rules. Bound request bodies at the gateway. Enforce path containment, prevent symlink escapes, quarantine archives and reject unsafe extraction. Handle ETag conflicts and offline edits explicitly. Migrate local drafts only after user consent.
3. **Add a control plane.** The API should validate requests and enqueue work. A worker can allocate a per-user container or microVM with isolated disk, memory, CPU, GPU and network limits. Use short-lived credentials and deny access to host sockets, internal databases, cloud metadata, the portal origin and other users. Provide a dedicated disposable database for each SQL workspace. Do not run submissions on FastAPI.
4. **Implement the remote adapter.** `runtime.ts` currently exports a `MockRuntimeAdapter`. `RemoteRuntimeAdapter` intentionally reports unavailable and sends no requests. Implement asynchronous allocation and execution clients from `contracts.ts`. Have `useRuntime.ts` send connect, restart, cancel, stop and interrupt commands through them. Subscribe to authenticated server events, reduce them to the existing session and output views, and unsubscribe on switch/unmount. Local ticks may animate estimates only. Do not silently fall back to fabricated output after a provider failure. Replace the factory binding only after a capability check and staged integration tests.
5. **Provide isolated execution.** Broker Jupyter kernel channels and authenticated terminal streams through the existing lab transports where compatible. Bind each execution to the authorized project revision, runtime lease and cell ID. Limit output size, frequency, duration and accepted MIME types. Keep notebook HTML sanitized and math untrusted. Serve dynamic application previews on separate sandbox origins with no portal cookies, narrowly scoped routing, CSP and validated message origins. Never enable scripts in the portal's local preview.
6. **Enforce resource policy.** The scheduler must track GPU availability, fair queue position, quotas, time zones, resets, concurrent allocations, idle deadlines, lease expiry, restarts, orphan cleanup and accounting. Apply student exceptions before batch policy and global defaults. Use authoritative timestamps and idempotent events for charging and for the 30, 15, 5 and 1 minute warnings. Verify capacity on each allocation. A browser timer is never a billing source.
7. **Complete the academic workflow.** Use the existing notification/outbox service for publication and review events, with recipient scope checked again at delivery. Freeze all submitted file versions atomically. Keep official evaluations auditable and use only the established readiness evidence service after approval, verified execution and evaluation. Exclude all demo records, sample artifacts and client-supplied metrics. Do not add a new score formula.
8. **Release gates.** Exercise wrong-user and reassigned-batch denials, revoked leases, replay and resume, quota boundaries, large uploads, workspace teardown, preview isolation, accessibility, load limits and monitoring. Run provider integration, failover and cost reconciliation tests on staging before enabling real administration or execution. No cloud infrastructure has been provisioned by this change.
