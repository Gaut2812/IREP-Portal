# IREP Virtual Labs — Real-World Practice Feature Spec v1.7

**Document version:** v1.7 · 15 December 2026
**Author role:** Senior researcher + senior software engineer review
**Audience:** Claude Code (build instructions) and the IREP developers
**Input:** "Virtual Labs: features today and what intermediate students still need" (AIDART, 15 Dec 2026), branch `feat/labs-v15-m0`, `docs/labs/`, and IREP_Labs_Frontend_Implementation_Plan_v1.5

| Version | Date | Change |
|---|---|---|
| v1.0 | 2026-12-15 | First version: gap analysis, 14 features, 8 real-world project tracks, contracts, milestones |
| v1.1 | 2026-12-15 | Closed the 5 open questions (section 11 is now Decisions D1–D5); added F15 GitHub publish, team formation, LLM model policy, track unlock rules; CSE LLM track T9 |
| v1.2 | 2026-12-15 | Colleges have no role in the portal: section 12 now makes GitHub publishing and the term calendar **trainer controls** per batch, with API, data and UI |
| v1.3 | 2026-12-15 | Added section 13 and F16: build plan to host all 6 labs on the OCI Always Free tier (2 OCPU / 12 GB Arm), with capacity limits, network design, Terraform/Ansible layout and milestones O1–O8 |
| v1.4 | 2026-12-15 | Added section 14: scope of the first IREP release (Labs v1) for 50 students — what is in, what waits, hosting for a full class, go-live gates |
| v1.5 | 2026-12-15 | Decision: **no college server**. OCI Always Free is used only for a **college demo**; production moves to **AWS** later; AI Notebook (GPU) runs on AWS and is **not in the demo**. Added section 15 (demo build plan, missing items, AWS readiness); 14.4 updated |
| v1.6 | 2026-12-15 | Repo review: section 0.1 maps every name to the repo and resolves 15 conflicts with `CLAUDE.md` (R1–R15) and 12 contradictions inside the spec (S1–S12); decisions D6–D10 adopted; AI Notebook runs on **CPU** in the demo and v1 (GPU only for v1.1 deep learning and LLM work); Woodpecker replaced by Forgejo Actions everywhere; college-server wording removed. **Section 0.1 overrides any other section.** |
| v1.7 | 2026-12-15 | Owner: **the OCI server runs IREP for real students** (pilot), not only a demo (D11). Sign-in on it is **Keycloak**, tuned to ~0.75 GB (D9). Docker & Kubernetes uses **one shared k3s cluster per host with a namespace per student** instead of a cluster per student, so it fits in ~1 GB and no demo scene is dropped (D10). D6–D8 confirmed. |

---

## 0. How to use this file (instructions for Claude Code)

1. Read the whole file before writing code. Then read `docs/labs/` and the current code on `feat/labs-v15-m0`.
2. **Follow the existing repo.** Next.js (App Router) + TypeScript strict, FastAPI, Postgres, Valkey, Celery, JupyterHub 5.5 + DockerSpawner, Keycloak OIDC, MSW mocks, zod, react-query, zustand. Where this spec conflicts with repo conventions, follow the repo and note it in the PR.
3. **Build phase by phase** (section 0.3; it replaces the order of sections 9 and 14.6). Each phase has a gate; do not start the next until it passes. One branch and PR per work item: `feat/labs-rw-<phase>-<slug>`.
4. **Pilot rule: free and open source only.** Every tool added must have an OSI-approved licence and run on our own lab hosts (OCI for the demo, AWS for production) with no paid licence. Pin the latest stable version at build time and record it in `docs/labs/versions.md`.
5. **Never add keystroke logging, screen recording or behavioural monitoring** (DPDP Act; students may be under 18). Grading reads *end state* (files, services, git history, metrics), never what the student typed.
6. **Language:** English only on lab screens as listed in D8 (section 0.2). Every other new page follows `CLAUDE.md` rule 9 (`en.json` + `ta.json`).
7. Keep the **API contract first**: update `apps/web/contracts/labs.openapi.yaml` and `labs.ws.md` before UI or backend code; regenerate with `pnpm run labs:types`, then `packages/api-client` (`npm run generate`).
8. Where this spec is unclear, choose the simplest option that keeps the contract stable and leave `# TODO(spec):` / `// TODO(spec):`.

## 0.1 Repo mapping and rule fixes (v1.6; overrides every other section)

The rest of this file was written before a check against the code. Where any section below disagrees with this one, **this section wins**. "R" items come from `CLAUDE.md` and the code; "S" items fix contradictions inside the spec.

### Names: spec term → repo term

| Spec says | Use in the repo |
|---|---|
| `/v1/tracks`, `/v1/enrolments/...`, `/v1/hosts/...`, `/v1/slots` | `/api/v1/labs/tracks`, `/api/v1/labs/enrolments/...`, `/api/v1/labs/hosts/...`, `/api/v1/labs/slots` (labs contract `servers.url` is `/api/v1/labs`) |
| `/v1/trainer/batches/{id}/lab-settings`, `/promote` | `/api/v1/labs/trainer/batches/{batchId}/lab-settings` and `.../promote` (labs contract, trainer tag) |
| `/v1/portfolio/...` | `/api/v1/labs/portfolio/...` |
| `/v1/team-projects/...` | `/api/v1/labs/team-projects/...` |
| `app/labs/forge/base.py`, `forgejo.py` | `apps/api/services/forge.py` (protocol + factory), `apps/api/services/forge_forgejo.py`, `apps/api/services/forge_fake.py` |
| `app/labs/checks/<type>.py` | `apps/api/services/lab_checks/<type>.py`; dispatch from the existing checker path in `services/labs_portal.py` / `services/lab_agent.py` |
| `labs/images/` | `infra/labs/images/` (exists: `linux`, `docker-k8s`, `fullstack`, `ai-cpu`) |
| `labs/profiles/*.yaml` | `infra/labs/profiles/*.yaml`, read by `infra/labs/hub/jupyterhub_config.py` |
| `labs/content/tracks/<slug>/track.yaml` | `apps/api/seed/tracks/<slug>/track.yaml` (+ starter repo under `apps/api/seed/tracks/<slug>/starter/`) |
| `labs/tests/integration/` | `apps/api/tests/integration_labs/` (opt-in, `LABS_IT=1`) |
| `NEXT_PUBLIC_LABS_MOCKS` | `NEXT_PUBLIC_USE_MOCKS` |
| `IREP_MODE=demo` | `ENVIRONMENT=demo` (exists, `infra/demo`) |
| `labs.github_publish`, `labs.simulator_fallback` flags | New keys `github_publish` and `labs_simulator_fallback` in the per-college feature switches of screen 45 (`PUT /api/v1/admin/colleges/{id}/features`, `SUPER`, audited as `college.features_changed`) |
| `batch_lab_settings.current_semester` | `Batch.semester` and `Student.semester` (both exist). Unlock checks read `Student.semester`, as the lab cards already do (`labs_portal.lock_reason`); "Promote batch" updates the batch and its students together, and a trainer's one-student correction changes only `Student.semester`. New table holds only `term_start`, `term_end`, `github_publish` |
| "programme" CSE / AI&DS (D5) | `Student.track` (exists; the lab cards' `allowed_tracks` check uses it). Values: `Software Engineering`, `AI & Data Science`, `Cloud & DevOps` |
| "6 labs" incl. Full-Stack | Add `fullstack` to the contract's `LabKind` (today `linux, docker_k8s, ai_notebook, cloud`) |
| Cyber Range "lab 6" | Stays on its own path (`infra/cyber-range`, `CYBER_RANGE_HUB_URL`, trainer approval, rule 6); not a `LabKind` |
| Terraform (`infra/oci-free/terraform/`) | **OpenTofu** in `infra/oci-free/tofu/` (Terraform's BSL licence is not OSI; same HCL). Spike scripts in `infra/oci-free/scripts/`; compose sizing in `infra/oci-free/compose/oci.override.yml` (used with `infra/prod`) |
| ClamAV image `clamav/clamav` | `clamav/clamav-debian` on arm64 (the Alpine image has no arm64 build; `docs/labs/arm64-check.md`) |
| `ops alert email` in DM8 | `OPS_ALERT_EMAIL` env var; never a literal address in code or docs |

### R: rules from `CLAUDE.md` that every item must follow

| # | Rule | What it means for this spec |
|---|---|---|
| R1 | Tenancy (rule 1) | Every new table extends `TenantModel` (`college_id`). Queries filter by the token's `college_id`; another college's row is **404**. IREP-authored tracks are seeded per college by the seed loader (deterministic ids `trk_<college>_<slug>`), not shared rows. |
| R2 | Ids (rule 2) | Enrolments, progress, team members and ratings store `students.id`, resolved from `current_user.sub` via `core/tenant.py`. Trainers are `trainers.id`. |
| R3 | Outbox (rule 3) | No Forgejo, registry, GitHub, Ollama or moto call inside a request. Events: `forge.ensure_user` (first lab launch), `forge.fork_template` (enrol), `forge.team_repo` (team lock), `forge.member_sync` (team change), `github.publish` (publish click), `registry.gc` (nightly), `labs.host_reset` (demo reset). Handlers are idempotent (check-then-create). The enrolment row is `provisioning` until the handler sets `repo_url`. |
| R4 | Audit (rule 4) | `record_audit()` in the same transaction for: `track.unlock_override`, `batch.promote`, `batch.lab_settings_changed`, `team.locked`, `team.member_moved`, `github.publish`, `github.unlink`, `track.published`, `demo.reset`. |
| R5 | Notifications (rule 5) | Milestone unlocked, team locked, publish finished/failed, slot reminder: `notify_user()` (in-app now, email/SMS via outbox; quiet hours). |
| R6 | Release rules (rule 6) | Cyber Range access still needs trainer approval. Graded milestones release scores only after the trainer's existing lab-assessment release path. |
| R7 | Visibility (rule 8) | College admins see aggregate track completion per batch only; never repos, postmortems, peer ratings or trainer notes. |
| R8 | i18n (rule 9) | See D8. API errors on English-only screens carry no `message_ta`; all other new endpoints do. |
| R9 | Adapters (rule 10) | New adapters, fake by default, refused in production by `core/production.problems()` unless named in `ALLOW_DEMO_ADAPTERS`: `FORGE_ADAPTER` (`fake`/`forgejo`), `REGISTRY_ADAPTER` (`fake`/`distribution`), `GITHUB_PUBLISH_ADAPTER` (`fake`/`github`), `LAB_LLM_ADAPTER` (`fake`/`ollama`), `CLOUD_EMULATOR` (`fake`/`moto`). |
| R10 | Schema (rule 11) | `models/schema.py` + one Alembic revision per PR; named FKs; `alembic check` on SQLite and PostgreSQL. |
| R11 | Seeds (rule 12) | Tracks, demo accounts and demo batch load from YAML with fixed ids and dates relative to today; re-run restores the demo (DM2 uses the seed). |
| R12 | Identity (rule 13) | `AUTH_PROVIDER=keycloak` on the OCI server (D9), as `core/production.problems()` already requires. Forgejo signs in through Keycloak OIDC. GitHub OAuth tokens are stored encrypted and never enter a lab container. |
| R13 | Links (definition of done) | New links in `docs/INTERCONNECT.md`, `planned` until both ends exist, then `active` with tagged tests: **L45** track published → 29 catalogue; **L46** milestone results → 50 Lab board; **L47** track scores → L34 readiness; **L48** batch lab settings → 29 catalogue lock reasons; **L49** publish to GitHub → portfolio. |
| R14 | Needs review | Auth (GitHub OAuth, Forgejo OIDC client), labs, `infra/` (OCI, AWS, Ansible), migrations that drop data. |
| R15 | Generated types | After route or model changes: `openapi.json`, `packages/api-client` regenerated; CI fails if stale. |

### S: contradictions inside this spec, resolved

| # | Sections | Resolution |
|---|---|---|
| S1 | 15.1 vs F11, 13.3, 14.2 | **AI Notebook runs on CPU** (`infra/labs/images/ai-cpu`, 3 GB on OCI, 4 GB on AWS) in the demo and v1. T6 M1–4 and T8 are scikit-learn and need no GPU. A GPU profile (`ai-gpu`) is designed now and enabled in v1.1 for the CNN and LLM work only. In the demo the AI card is live but capped at 1 presenter session. |
| S2 | 0.4, 7, 13.1, 14.4 vs 15.1 | No college servers. **The OCI A1 is the pilot server** for real students (D11): portal, Keycloak and labs on one host, classes in booked slots. AWS ap-south-1 is the scale-out step when the measured peak (§14.7) is more than the A1 can take. |
| S3 | 13.2 vs 15.2 | Portal and labs on the A1, as 15.2 lays out, but with the production stack (`infra/prod`: Keycloak, backups, `ENVIRONMENT=production`), not `infra/demo`. Demos to colleges use a seeded demo college on the same server (DM1) or a recording; never real student data on screen. |
| S4 | F3, F5, F9, G5 vs D1 | CI is **Forgejo Actions** everywhere; `ci_pipeline_green` reads the Forgejo Actions API. Woodpecker is a documented fallback only. |
| S5 | 7 vs 13.3 vs 15.2 | RAM numbers are estimates until measured. Phase P0 measures them on an A1 and writes `docs/labs/capacity.md`; `infra/labs/profiles/oci-demo.yaml` takes the measured values. |
| S6 | F6 vs Linux 512 MB | code-server only in `fullstack` and `docker_k8s` profiles. Linux keeps terminal + Files panel. |
| S7 | D5 | Programme = `Student.track` (see names table). A track lists its allowed track values in `audience`. |
| S8 | F4 | Practice milestones count against the 240 min/week practice quota and are billed (L43). A graded milestone runs as a lab assessment (not billed, `lab_minutes_assessment`). Track scores feed L34 (weight set in `services/readiness.py`, default same as lab assessments). Hints: allowed in practice at no cost; **off** in graded milestones. |
| S9 | 13.1, 13.7 | OCI limits and arm64 support are unverified: phase P0 checks the tenancy's Limits page and runs the arm64 list (`docs/labs/arm64-check.md`) before any OCI build. |
| S10 | 14.2 "simulator off" | Off for students in production only. MSW mocks and the practice simulator stay for development, Playwright and the labs visual pass. |
| S11 | 5, 14.2 | T1 M4 (Compose) uses the `docker_k8s` profile; AWS sizing counts it. For Sem 2–3 batches T1 M4 is skipped (14.2). |
| S12 | whole spec | Content needs an owner: one content owner, one track per week from week 4, each milestone with a reference solution **and** a second, different passing solution (false-fail guard). G7 is the gate. |

## 0.2 Decisions added in v1.6

| # | Decision |
|---|---|
| D6 | **AI Notebook on CPU** for the pilot and v1 (S1), confirmed by the owner. GPU only for v1.1 deep learning and LLM tracks. |
| D7 | **"Colleges have no role" applies to lab settings only**, confirmed. College screens (02, 38, 39, 47) stay. Colleges hold no lab settings; they see aggregate lab and track numbers only (R7). Section 12's title is read as "no college role in lab settings". |
| D8 | Confirmed. **English only** on: the four existing lab screens, the new `fullstack` lab, the workspace (incl. IDE tab and milestone panel), lab assessments, track catalogue and track page, Lab board 50. Text goes in `apps/web/src/components/labs/copy.ts`. **Bilingual** (en + ta): trainer batch settings (Labs, Calendar tabs), team pages, GitHub link/publish in Profile, lead form, `/netcheck`. |
| D9 | **Keycloak on the A1, tuned for one small host** (owner asked for the best option). Real students and IREP staff sign in on this server, so rule 13 applies: Keycloak is required in production, and staff need its two-factor sign-in; local sign-in is not allowed there. Settings in the OCI compose override: `mem_limit: 768m` (the JVM takes ~70% as heap by default), `KC_CACHE=local` (one node, no cluster traffic), the realm in the portal's PostgreSQL (`keycloak` database, as `infra/prod` already does), health checks on. Budget 0.75 GB instead of the 0.7 GB + separate DB the v1.5 table assumed. Options rejected: local sign-in (breaks rule 13 and staff 2FA); Keycloak on the AMD Micro (1/8 OCPU: start-up of minutes and slow sign-ins, and the Micro is reserved for the Cyber Range). Fallback if P0 measures more than 0.9 GB: lower `mem_limit` to 640m and cap lab seats by the difference; never drop Keycloak. |
| D10 | **One shared k3s cluster per host, a namespace per student** (owner asked for the best option), replacing a full cluster (dockerd + kind) inside every Docker & K8s session. Memory per session falls from 2.5–6 GB to about **1 GB** (Sysbox container with its own dockerd for `docker build/run/compose` + a namespace in the shared k3s), so every demo scene stays and 4 such sessions fit at once. How: k3s server on the A1 with `--disable traefik,servicelb,metrics-server` (~0.6 GB, counted in shared services); at session start the portal creates namespace `lab-<student>` with RBAC (Role bound to the student only), ResourceQuota (1 CPU, 768 Mi, 10 pods, 2 PVCs), LimitRange and a default-deny NetworkPolicy; the session gets a kubeconfig scoped to that namespace; images come from the shared registry (`registry.lab.irep`). The checker reads `k8s_*` objects in the student's namespace. Cluster-level work (nodes, multi-node, cluster admin) uses the existing multi-node request (screen 50 approval) and gets a full k3s-in-Sysbox cluster for that session only, booked in a slot. Namespaces are deleted at session end for assessments and kept (quota-limited) for practice. |
| D11 | **The OCI server is the pilot server** (owner, 2026-12-15): it runs the portal and labs for real students, not only demos. Consequences: production config (`ENVIRONMENT=production`, Keycloak, `NOTIFY_ADAPTER=live`), go-live gates G1–G9 apply on OCI before the first student, nightly backups leave the host (Object Storage), classes run in booked slots (§13.5) because only about 4–8 sessions fit at once, depending on the lab mix, and the tenancy is upgraded to Pay As You Go with a ₹1 budget alert (§13.8) so idle reclaim cannot take the server down. AWS remains the scale-out path. |

## 0.3 Build phases (replaces the order in sections 9 and 14.6)

| Phase | Weeks | Work | Gate |
|---|---|---|---|
| P0 Spec and spikes | 1 | This v1.6; contract and models for tracks (no behaviour yet); arm64 check list and RAM measurements on an A1 | `arm64-check.md`, `capacity.md` written; contract, migration and tests green |
| P1 OCI pilot host | 2–3 | `infra/oci-free` Terraform (O1) + Ansible (O2); multi-arch images; hub profiles from `infra/labs/profiles/oci.yaml` with measured limits; the `infra/prod` stack (portal, Keycloak tuned per D9, Postgres, Valkey, Caddy) on the A1; shared k3s with namespace-per-student (D10); host memory ledger + queue + slot booking (§13.5) | Linux, Full-Stack, Docker & K8s start from the portal on the A1 with mocks off and Keycloak sign-in; a student namespace cannot see another's; egress blocked, mirrors reachable; 1-hour mixed test without OOM |
| P2 Track features | 4–5 | Forge adapter + Forgejo (Keycloak OIDC) + registry + mirrors; `fullstack` kind and IDE tab; track engine core; checks for demo scenes 2–6; demo college seed and reset (DM1–DM4), DM7–DM9, DM12 | Two rehearsals from the runbook by two people; demo-college reset < 3 min without touching real colleges |
| P3 v1 build | 6–11 | `lab_hosts` (the A1 first; AWS module later); slice A1 (AI Notebook CPU, Cloud on moto); 15 v1 checks; D5 unlocks, term dates, promote, overrides; content T2, T1 M1–4, T8, T6 M1–4; L45–L48 | G7 test runs pass; pytest, Playwright, `alembic check`, link gate green |
| P4 Go-live on OCI | 12–13 | G1–G9 on the A1 (load test at the real booked-slot size, not 50 at once) | All pass; first batch starts in booked slots |
| P5 v1.1+ | after data | F7–F15 ranked by §14.7 measurements | — |

---

## 1. Verdict: is the current lab enough for real-world work?

**No.** The four labs are good *beginner sandboxes*, but a student cannot yet practise the way a CSE or AI & DS engineer works on a real job. The AIDART review lists the missing commands; this review adds the missing *ways of working*.

### 1.1 What is already strong (keep it)
- Platform: quotas, persistent home, assessments with setup scripts, self-checks, auto-submit, trainer board, spectate, scores feeding placement readiness.
- Kubernetes basics (deploy, scale, expose, probes, rollout) and Cloud storage security (S3 + IAM + Terraform) are at a useful level.
- AI Notebook grades on a hidden test set with a fresh-kernel run — the right model for honest grading.

### 1.2 Gaps the AIDART review lists (summary)
- Simulator blocks real bash (no loops/if/functions), no sed/awk, no networking, no logs, no storage.
- Docker stops at single containers; no Compose, volumes, networks, registry; K8s lacks Secrets, PVCs, Jobs, HPA, RBAC, `exec`.
- AI Notebook: one dataset, one problem type, no pipelines, tuning or deep learning; mocks only.
- Cloud: no EC2/VPC/ELB/SQS/SNS/CloudWatch; mocks only.
- Only 5 assessments + 1 guided practice; no skill path; no multi-machine scenarios; real lab machines not deployed.

### 1.3 Gaps the review does *not* mention (critical for real-world readiness)

| # | Missing way of working | Why it matters in a real job | Real tool students should use |
|---|---|---|---|
| G1 | **Git workflow** — `git` is only a hint in the simulator | Every CSE/AI-DS engineer uses git every day: branch, commit, merge, rebase, pull request, conflict | git + self-hosted **Forgejo/Gitea** |
| G2 | **Real IDE** | Work happens in VS Code, not a bare terminal | **code-server** (Open VSX) — already in the stack doc as the Full-Stack Workspace |
| G3 | **Databases & SQL** | Almost every project has a DB; AI-DS work starts with SQL | PostgreSQL, SQLite, DuckDB, pgvector |
| G4 | **Testing** | Interviews and jobs expect unit/API tests | pytest, Jest/Vitest, Postman-style API tests (Bruno/Hurl) |
| G5 | **CI/CD** | "Push → test → build → deploy" is the daily loop | **Forgejo Actions** + local registry |
| G6 | **Observability** | Debugging production = logs + metrics + dashboards | Prometheus, Grafana, Loki |
| G7 | **APIs & services** | Students must build and call REST APIs | FastAPI, Node/Express, Spring Boot, nginx |
| G8 | **ML engineering (MLOps)** | AI-DS jobs need model tracking, serving and monitoring, not only notebooks | MLflow, FastAPI model serving, DVC, Streamlit |
| G9 | **LLM / RAG basics** | Most AI-DS projects in 2026 touch LLMs | Ollama (tiny CPU model), Chroma or pgvector, LangChain-style code |
| G10 | **Project continuity** | Real work is a multi-week project, not a 60-min isolated task | **Project Tracks** (F4) spanning milestones and labs |
| G11 | **Teamwork** | Code review, PRs, issues | Forgejo PRs, issues, review comments |
| G12 | **Portfolio evidence** | Recruiters ask "show me what you built" | Export repo + README + screenshots to the IREP Portfolio |

**Conclusion:** The fix is not only more simulator commands. Students need (a) the real machines deployed, (b) a small set of real industry tools wired into the labs, and (c) **multi-milestone real-world projects** graded on end state.

---

## 2. Design principles

1. **Real tools, not imitations.** The simulator stays only as a fallback (F14). Primary practice runs on real Ubuntu/JupyterHub/k3s containers.
2. **Project first.** Every intermediate feature must be used by at least one Project Track (section 5).
3. **Grade end state, automatically.** Every milestone has machine checks (section 6). Trainer review is optional, not required.
4. **Fits the pilot box.** Respect per-session limits (Linux 1 vCPU/512 MB; Docker&K8s 2 vCPU/3 GB; AI Notebook 4 GB; CPU only). Heavy shared services (Forgejo, registry, CI runner, MLflow, Grafana) run **once per lab host**, not per student.
5. **Break-and-fix is first-class.** Industry work is mostly debugging; each track includes at least one failure scenario.
6. **Offline-capable.** Package mirrors, container registry, datasets, Helm charts and model weights are served locally; labs must work with no internet egress.

---

## 3. Feature list

Priority: **P0** = needed for any real-world practice; **P1** = needed for intermediate tracks; **P2** = polish/scale.

| ID | Feature | Priority | Labs | Closes |
|---|---|---|---|---|
| F1 | Deploy real lab runtime (JupyterHub terminal path, Sysbox, k3s/kind) | P0 | All | Review gaps, simulator limits |
| F2 | Serve AI Notebook and Cloud from the API (slice A1) | P0 | AI, Cloud | Mocks only |
| F3 | Shared dev services per lab host: Forgejo (git), container registry, package mirrors | P0 | All | G1, G11, registry gap |
| F4 | **Project Track engine** (multi-milestone projects across labs) | P0 | All | G10, skill path |
| F5 | New check types (git, http, sql, logs, firewall, cron, k8s, metrics, ci) | P0 | All | Grading gaps |
| F6 | code-server IDE workspace attached to the same lab container | P0 | Linux, Docker&K8s, AI | G2 |
| F7 | Break-and-fix scenario engine (fault injection + recovery check) | P1 | Linux, Docker&K8s, Cloud | Troubleshooting gaps |
| F8 | Multi-machine scenarios (2–3 containers on a private network) | P1 | Linux, Docker&K8s | SSH, networking, clustering |
| F9 | CI/CD runner (Forgejo Actions) wired to Forgejo + registry + k3s | P1 | Docker&K8s | G5 |
| F10 | Observability pack (Prometheus, Grafana, Loki) per student namespace or shared | P1 | Docker&K8s, Linux | G6, logs gap |
| F11 | AI/DS expansion: datasets, MLflow, model serving, CPU PyTorch, tiny LLM + RAG | P1 | AI Notebook | G8, G9, dataset gaps |
| F12 | Cloud expansion on moto server: EC2, VPC, ELB, SQS, SNS, CloudWatch Logs, IAM roles; Terraform modules | P1 | Cloud | Cloud gaps |
| F13 | Skill path + progress + portfolio export | P2 | All | Skill path, G12 |
| F15 | GitHub Publish from the portal (D2) | P2 | All | G12 |
| F16 | OCI Always Free lab host mode (section 13) | P1 | All 6 | Zero-cost hosting for staging and small batches |
| F14 | Simulator upgrades (bash control flow, sed/awk, compose) as fallback when real lab is busy | P2 | Linux, Docker | Review item 3 |

---

## 4. Feature specifications

### F1 — Real lab runtime (P0)
**Goal:** Students work on real Ubuntu 24.04 with full bash, systemd, Docker, k3s/kind — no simulator.

- Use the JupyterHub path already designed in Frontend Plan v1.5 §11.1 (DockerSpawner, `sysbox-runc`, idle culler, `concurrent_spawn_limit≈10`).
- Images (build in `labs/images/`):
  - `irep-lab-linux`: Ubuntu 24.04 + systemd + tmux + vim/nano/less/htop/man + git + python3 + sed/awk/jq/xargs + iproute2/iputils/dnsutils/ufw/nftables + openssh + nginx + cron + logrotate + lvm2 (loop devices only).
  - `irep-lab-devops`: linux image + dockerd + docker compose plugin + k3s or kind + kubectl + helm + buildah + trivy (offline DB).
  - `irep-lab-ai`: Python 3.12 + current stack + PyTorch CPU + mlflow client + duckdb + sqlalchemy + psycopg + fastapi + uvicorn + streamlit + chromadb + ollama client + pytest.
  - `irep-lab-fullstack`: code-server + Node LTS + Java 21 + Maven + Python + Postgres client.
- Pre-pull images; `pull_policy="never"`.
- Terminal: JupyterLab terminal; trainer spectate via read-only ttyd/tmux.
- Simulator stays behind a feature flag `labs.simulator_fallback` (F14).

**Acceptance:** A student opens Linux lab and runs a `for` loop, `systemctl restart nginx`, `journalctl -u nginx`, `ss -tlnp`; Docker&K8s lab runs `docker compose up`, `kubectl exec`, `helm install` from the local chart repo.

### F2 — Serve AI Notebook and Cloud from the API (P0)
Implement slice A1 as already planned. The UI already works on mocks (`NEXT_PUBLIC_USE_MOCKS=true`); A1 adds the API routes and server checks so it works with mocks off. Mocks stay for development and tests (S10). **Acceptance:** both labs start, save and grade with mocks disabled.

### F3 — Shared dev services per lab host (P0)
One instance per lab host, on the lab-only network, reachable from student containers by fixed DNS names:

| Service | DNS name | Tool (OSS) | Purpose |
|---|---|---|---|
| Git forge | `git.lab.irep` | **Forgejo** (GPL-3.0) | Repos, PRs, issues, code review, webhooks |
| Container registry | `registry.lab.irep` | **Distribution / registry:2** (Apache-2.0) | build → tag → push → deploy |
| CI | `ci.lab.irep` | **Forgejo Actions** runner (D1); Woodpecker CI fallback | Pipelines |
| PyPI mirror | `pypi.lab.irep` | devpi or bandersnatch (MIT) | Offline pip |
| npm mirror | `npm.lab.irep` | Verdaccio (MIT) | Offline npm |
| apt mirror | `apt.lab.irep` | apt-cacher-ng (BSD-4) | Offline apt |
| Helm charts | `charts.lab.irep` | ChartMuseum (Apache-2.0) | Offline `helm install` |
| Datasets | `/datasets` (read-only mount) | — | Shared datasets |
| Model weights | `models.lab.irep` | Ollama model store / static files | Tiny LLMs |

- Forgejo accounts are created by the portal API through the Forgejo admin API on first lab launch, mapped 1:1 to the Keycloak user (Forgejo supports OIDC sign-in; use Keycloak).
- Each student gets an org per batch (`batch-<id>`) so trainers can see all repos; repos are private by default.
- Registry namespaces: `registry.lab.irep/<username>/<image>`; quota 2 GB per student; nightly Celery job garbage-collects images older than 30 days.

**Acceptance:** student runs `git clone http://git.lab.irep/<user>/hello.git`, commits, pushes; opens a PR in the Forgejo UI; builds and pushes an image to the registry and deploys it on k3s.

### F4 — Project Track engine (P0)
**Goal:** Real-world projects that span several weeks, several milestones and possibly several labs, graded automatically per milestone.

Concepts:
- **Track** = one real-world project (e.g. "Campus Event Booking Platform"). Has a brief, a target role (Backend, DevOps, Data Analyst, ML Engineer, SRE, Cloud), level (Beginner/Intermediate/Advanced), and an ordered list of milestones.
- **Milestone** = a deliverable with a lab, setup script, starter repo (Forgejo template), tasks, checks, hints, and estimated time. Milestones unlock in order.
- **Starter repo** = template repo in Forgejo (`irep-templates/<track>`); on enrolment the API forks it into the student's namespace.
- **Evidence** = what the student keeps: repo, commit history, README, dashboard screenshot, metric scores → exported to Portfolio (F13).

Data model (add; keep v1.5 assessment tables):
```
tracks(id, slug, title, role, level, brief_md, est_hours, status, version, created_by)
track_milestones(id, track_id, ordinal, title, lab_kind, brief_md, setup_script,
                 starter_ref, est_minutes, unlock_rule jsonb)
milestone_tasks(id, milestone_id, ordinal, text_md, points, check_type,
                check_params jsonb, check_script, timeout_sec, fail_message,
                hints jsonb)      -- hints: [{level, text_md}], reveal costs 0 points in practice
track_enrolments(id, track_id, user_id, batch_id, repo_url, started_at, state)
milestone_progress(id, enrolment_id, milestone_id, state, best_score,
                   last_checked_at, completed_at)
```
API (add to `contracts/labs.openapi.yaml`):
```
GET  /v1/tracks?role=&level=&lab=
GET  /v1/tracks/{slug}
POST /v1/tracks/{slug}/enrol                 -> creates fork + enrolment
GET  /v1/enrolments/{id}
POST /v1/enrolments/{id}/milestones/{mid}/start   -> starts lab session with setup script
POST /v1/enrolments/{id}/milestones/{mid}/check   -> runs all task checks, returns results
POST /v1/enrolments/{id}/milestones/{mid}/hint    -> reveals next hint
```
UI:
- `/labs/tracks` catalogue (filters: role, level, lab, track: CSE / AI & DS).
- Track page: brief, milestone timeline, progress, "Open lab" button.
- Workspace: existing split view (instructions | terminal/IDE/notebook) plus a **Milestone panel** with tasks, Check button, hints, and links to Forgejo repo / Grafana / MLflow when relevant.
- Trainer: track builder reusing the assessment builder (test-run before publish); batch progress heatmap.

Tracks can also be used as **graded assessments**: an assessment may reference one milestone (reuse timer, auto-submit, overrides).

**Acceptance:** a trainer publishes a 3-milestone track; a student enrols, the starter repo is forked, milestone 1 checks pass, milestone 2 unlocks, progress persists across sessions.

### F5 — New check types (P0)
All checks run through the checker service (Plan v1.5 §11.2: `docker exec … bash -s`, scripts on stdin, never written into the container). Each new type is a **parameterised script generator** on the API side, so trainers fill params instead of writing bash.

| check_type | Params (jsonb) | Pass when |
|---|---|---|
| `git_commits` | repo, branch, min_commits, message_regex? | branch exists with ≥N commits (non-merge) |
| `git_branch_merged` | repo, source, target | source merged into target (merge or PR merged in Forgejo API) |
| `git_pr_exists` | repo, state (open/merged), min_reviews? | Forgejo API reports PR |
| `git_file_in_repo` | repo, ref, path, contains_regex? | file exists at ref |
| `http_check` | url, method, status, body_regex?, json_path?, expected? | response matches |
| `api_test_suite` | repo, command (`pytest -q`, `npx vitest run`, `hurl --test`) | exit code 0; parse pass/fail counts for partial points |
| `sql_query` | dsn, query, expected_rows? / expected_scalar? | result matches |
| `log_contains` | source (`journal:<unit>` or file path), regex, since? | match found |
| `firewall_rule` | tool (ufw/nft), port, proto, action | rule present and active |
| `cron_entry` | user, schedule_regex, command_regex | entry exists |
| `port_open_from` | from_container, host, port | TCP connect succeeds (multi-machine) |
| `ssh_key_auth` | from, to, user | `ssh -o BatchMode=yes` succeeds |
| `compose_service` | project, service, state, healthy? | `docker compose ps` state |
| `image_in_registry` | repo, tag | registry API returns manifest |
| `k8s_object` | kind, name, namespace, json_path, expected | `kubectl get -o json` matches |
| `k8s_pod_ready` | selector, namespace, min_ready | pods Running+Ready |
| `k8s_secret_mounted` | deployment, secret | volume or envFrom references secret |
| `k8s_pvc_bound` | name, namespace | phase=Bound |
| `k8s_rollout_history` | deployment, min_revisions | history length |
| `ci_pipeline_green` | repo, branch | last Forgejo Actions run on the branch succeeded |
| `prom_query` | promql, op, value | Prometheus result satisfies op |
| `grafana_dashboard` | uid_or_title | dashboard exists |
| `mlflow_run` | experiment, metric, op, value | best run metric satisfies |
| `model_endpoint` | url, payload, expected_schema, max_latency_ms | prediction returned in time |
| `hidden_metric` | (extend existing) metric ∈ {f1, accuracy, rmse, mae, r2, roc_auc, silhouette, map@k} | score ≥ threshold; partial band |
| `notebook_chart` | title_regex or chart kind | named chart in outputs |
| `terraform_no_drift` | dir | `terraform plan -detailed-exitcode` == 0 |
| `aws_resource` (moto) | service, query, expected | moto API matches |

Rules: every check returns `{status, message, points, evidence?}`; timeout default 20 s; messages tell the student *what* is wrong, never the answer.

### F6 — code-server IDE (P0)
- Add an "IDE" tab in the workspace next to Terminal, served from the same container (one process per session, memory ≤ 300 MB; disable for Linux beginner profile if over budget).
- Pre-install Open VSX extensions: Python, Jupyter, ESLint, Prettier, YAML, Docker, GitLens-style git graph (OSS alternative), REST client.
- Settings sync off; telemetry off.

### F7 — Break-and-fix engine (P1)
- A **fault** = setup script that breaks a working system + a recovery check.
- Fault library (ship ≥ 12): Linux — service fails on bad config, disk full (`fallocate` in a loop-mounted volume), wrong web-root permissions, cron job with wrong PATH, port already in use, DNS misconfigured in `/etc/hosts`; Docker&K8s — CrashLoopBackOff (bad env), ImagePullBackOff (wrong tag), Service selector mismatch, Pending pod (requests too high), failing readiness probe, PVC unbound; Cloud — public bucket, over-broad IAM, Lambda missing permission.
- Optional "incident ticket" UI: alert text, timeline, student writes a short **postmortem** (Markdown, saved to repo; trainer-reviewed, not auto-graded).
- Grading: recovery check + "root cause" multiple-choice (auto-graded).

### F8 — Multi-machine scenarios (P1)
- Session can request a **scenario topology**: 2–3 containers on a private Docker network (`web`, `db`, `client`), same student, one terminal tab per node.
- Resource budget: total ≤ the profile's limit (e.g. Linux 3 × 256 MB).
- Enables: SSH keys between machines, nginx reverse proxy to an app server, Postgres on a separate host with firewall, NFS share, simple load balancing with HAProxy, k3s 1 server + 1 agent.
- API: `topology` field on milestone/assessment (`single` | named template).

### F9 — CI/CD (P1)
- Forgejo Actions runner per lab host (D1), jobs in Docker via Sysbox with resource caps (1 vCPU, 1 GB, 10 min per run, 20 runs/day/student).
- Workflows live in `.forgejo/workflows/*.yml`; a run can push to `registry.lab.irep` and deploy to the student's k3s namespace with a scoped kubeconfig secret.
- Starter `.woodpecker.yml` examples: lint → test → build → scan (trivy) → push → deploy.

### F10 — Observability (P1)
- Shared Prometheus + Loki + Grafana per lab host, multi-tenant by label `student=<id>`; Grafana org per batch, student sees only their folder.
- Student apps expose `/metrics` (prometheus client); k3s namespaces are scraped via annotations.
- Promtail/Alloy agent in devops image ships container logs.
- Teaches: write a PromQL query, build a dashboard, set an alert rule, find an error in Loki.

### F11 — AI & DS expansion (P1)
**Datasets** (read-only `/datasets`, open licences, documented in `datasets/README.md` with source and licence):
| Dataset | Problem | Notes |
|---|---|---|
| sms-spam (existing) | text classification | keep |
| house prices (e.g. Ames-style) | regression, missing values | RMSE |
| telecom customer churn | imbalanced tabular | ROC-AUC, pipeline |
| retail sales | time series forecasting | MAE, backtesting |
| student marks / mall customers | clustering | silhouette |
| messy CSV + small Postgres DB (orders, customers) | cleaning + SQL | sql_query checks |
| small image set (e.g. MNIST/Fashion-MNIST subset) | CNN intro, CPU | accuracy |
| college handbook PDFs (IREP-authored, synthetic) | RAG | answer-quality check |

Use only datasets whose licence allows redistribution; verify each before shipping.

**Tools:**
- **SQL:** DuckDB in notebook; per-student schema on lab Postgres (already in stack doc).
- **MLflow** tracking server per lab host (Apache-2.0), experiment per student; check `mlflow_run`.
- **Model serving:** student wraps the model in FastAPI inside the AI container, exposed through JupyterHub proxy at `/user/<name>/proxy/8000/`; check `model_endpoint`.
- **Streamlit** demo app via the same proxy.
- **PyTorch CPU profile** (4 GB) with tiny image dataset.
- **Tiny LLM + RAG:** shared **Ollama** service on the lab host with a ≤1 B-parameter instruct model and a small embedding model pre-pulled; Chroma (embedded) or pgvector. Rate limit per student. No external LLM APIs in pilot.
- **DVC** (Apache-2.0) with a local remote for data versioning (Advanced).
- **Guided notebooks** with per-step hints (reuse Cloud "Ship the fest site" pattern).

### F12 — Cloud expansion (P1)
- Keep zero-cost: **moto server** (Apache-2.0) as the AWS emulator; Terraform AWS provider pointed at moto endpoints.
- Add services: EC2 (instances, SGs, key pairs, AMIs), VPC (VPC, subnets, route tables, IGW, NAT), ELBv2 + target groups, Auto Scaling groups, IAM roles + `sts assume-role` + instance profiles, SQS, SNS, CloudWatch Logs + alarms, API Gateway (basic), RDS (describe/create metadata only).
- Console tab: render VPC diagram (subnets, routes, instances) from moto state.
- Terraform: variables files, local modules, outputs between modules, `terraform_no_drift` check. Remote state via a local S3 (moto) backend.
- **Honesty note in UI:** "Emulated AWS — API-compatible for learning; some behaviours differ from real AWS." The Real AWS track stays deferred (2026-12-14 decision).

### F13 — Skill path, progress, portfolio (P2)
- Skill path per lab and per role: ordered tracks/milestones Beginner → Intermediate → Advanced; progress ring per student; trainer heatmap per batch.
- Skills map: each task tagged with skills (`git.branching`, `k8s.secrets`, `ml.pipeline`…). Placement readiness (L34) reads skill coverage, not only scores.
- **Portfolio export:** one click publishes a track's evidence (README, architecture diagram, metrics, repo link — Forgejo repo can be mirrored to the student's own GitHub by the student) to the IREP Portfolio page.

### F14 — Simulator fallback upgrades (P2)
Only when the real lab is at capacity: bash `for/while/if/case/functions`, `sed`, `awk`, `xargs`, `ln`, `kill`, `journalctl`, `ss`, `ip`, `ping`; `docker compose up/down/ps/logs`, `docker volume`, `docker network`. Banner: "Simulated machine — some commands behave differently. Real lab available in ~N min."

---

## 5. Real-world Project Tracks (content pack v1)

Each track below is a real project of the kind CSE and AI & DS graduates build in their first job. Milestones list the **real tools** and the **checks** (F5) that grade them. Ship tracks as data (`labs/content/tracks/<slug>/track.yaml` + starter repo), not code.

### CSE / Software Engineering

#### T1 — Campus Event Booking Platform (Role: Backend → DevOps · Intermediate · ~20 h)
Tools: git + Forgejo, code-server, FastAPI (or Spring Boot / Express variant), PostgreSQL, pytest, Docker, Docker Compose, nginx, Forgejo Actions, k3s, Helm, Prometheus/Grafana.
| # | Milestone | Lab | Checks |
|---|---|---|---|
| 1 | Clone starter, create `feature/events-api` branch, REST CRUD for events | Full-Stack | `git_commits`, `http_check` GET/POST /events |
| 2 | Postgres schema + migrations (Alembic), seat booking with transaction to stop double booking | Full-Stack | `sql_query` (constraint exists), `api_test_suite` (concurrency test) |
| 3 | Tests ≥ 15 passing; open PR, merge after review | Full-Stack | `api_test_suite`, `git_pr_exists` merged |
| 4 | Dockerfile (multi-stage, non-root) + Compose (api + db + nginx, volume) | Docker&K8s | `compose_service` healthy, `http_check` via nginx |
| 5 | CI: test → build → push to registry | Docker&K8s | `ci_pipeline_green`, `image_in_registry` |
| 6 | Deploy to k3s with Helm: Secret for DB password, PVC, readiness probe, HPA | Docker&K8s | `k8s_secret_mounted`, `k8s_pvc_bound`, `k8s_pod_ready`, `k8s_object` HPA |
| 7 | `/metrics` + Grafana dashboard (requests, p95 latency) | Docker&K8s | `prom_query`, `grafana_dashboard` |
| 8 | Break-and-fix: bad image tag rolls out → `rollout undo` | Docker&K8s | `k8s_rollout_history`, `k8s_pod_ready` |

#### T2 — Linux Server Admin: Host a College Website (Role: SysAdmin/SRE · Beginner→Intermediate · ~8 h)
Tools: bash, systemd, nginx, ufw, ssh, cron, logrotate, journalctl, awk/sed.
Milestones: users & groups with setgid web dir → nginx site + TLS (self-signed) → ufw allow 22/80/443 only → SSH key login from `client` node (F8), password login off → backup script with rotation + error handling in cron → log-analysis script (top IPs, 4xx/5xx counts with awk) → break-and-fix: disk full + nginx fails on bad config.
Checks: `file_permissions`, `service running`, `firewall_rule`, `ssh_key_auth`, `cron_entry`, `log_contains`, `http_check`, custom output check of the analysis script against a seeded log.

#### T3 — On-Call Incident Simulator (Role: SRE · Intermediate · ~4 h)
Three incidents on a running T1-like stack: CrashLoopBackOff from missing env, Service selector mismatch, memory-limit OOMKill. Student uses `kubectl describe/logs/exec`, Grafana, Loki; writes a postmortem in the repo.
Checks: recovery (`k8s_pod_ready`, `http_check`), root-cause quiz, `git_file_in_repo postmortem.md`.

#### T4 — Team Project with Code Review (Role: Full-Stack · Intermediate · ~10 h, 2–4 students)
Shared Forgejo repo for a batch team: issues, branches per feature, PR with ≥1 review, resolve a merge conflict, protected `main`, CI must pass to merge. Stack: React/Next.js frontend + REST API + Postgres.
Checks: `git_pr_exists` (min_reviews=1) per member, `ci_pipeline_green`, `http_check` of deployed app. Per-student contribution read from commit authorship (not keystrokes).

#### T5 — Serverless File Pipeline on (emulated) AWS (Role: Cloud · Intermediate · ~8 h)
Tools: AWS CLI, Terraform (modules + variables), moto: S3 → Lambda → SQS → Lambda → DynamoDB, CloudWatch Logs, IAM least-privilege roles; two-tier VPC with public/private subnets, ALB → 2 EC2 instances.
Checks: `aws_resource` (queue, subscription, roles), `terraform_no_drift`, Lambda log line `log_contains`, SG allows 80 only from ALB.

### AI & Data Science

#### T6 — Customer Churn: Notebook to Production (Role: ML Engineer · Intermediate · ~16 h)
Tools: SQL (Postgres/DuckDB), pandas, scikit-learn Pipeline + ColumnTransformer, cross-validation, GridSearchCV, MLflow, FastAPI, Docker, pytest, Streamlit.
| # | Milestone | Checks |
|---|---|---|
| 1 | Pull data with SQL joins from `orders`/`customers` schema; EDA notebook | `sql_query`, `notebook_chart` (class balance) |
| 2 | Clean messy fields, handle imbalance | notebook variable checks, fresh-kernel run |
| 3 | Pipeline + 5-fold CV + tuning, logged to MLflow | `mlflow_run` roc_auc ≥ 0.80, code check Pipeline used |
| 4 | Hidden-set evaluation + confusion matrix + ROC chart | `hidden_metric` roc_auc, `notebook_chart` |
| 5 | Serve best model with FastAPI `/predict`, pytest for schema | `model_endpoint`, `api_test_suite` |
| 6 | Containerise + Streamlit demo; README with model card | `image_in_registry`, `git_file_in_repo MODEL_CARD.md` |

#### T7 — RAG Assistant over College Documents (Role: AI Engineer · Intermediate · ~10 h)
Tools: Python, text chunking, embeddings, Chroma/pgvector, Ollama tiny model (CPU), FastAPI, Streamlit, simple eval set.
Milestones: ingest PDFs → chunk + embed → retrieval with top-k → prompt with citations → API + UI → evaluate on 20 seeded Q&A (retrieval hit-rate, answer contains key fact).
Checks: `sql_query`/Chroma count of chunks, `http_check` `/ask` returns citations, `hidden_metric` retrieval hit-rate ≥ 0.7, `model_endpoint` latency within limit.

#### T8 — Retail Sales Forecasting & Dashboard (Role: Data Analyst · Beginner→Intermediate · ~8 h)
Tools: SQL (DuckDB), pandas, time-series features, baseline vs gradient boosting, backtesting, Streamlit or Grafana dashboard.
Checks: `sql_query` (monthly revenue view), `hidden_metric` MAE ≤ baseline × 0.9, `notebook_chart`, `http_check` dashboard up.

Optional later tracks: Image classifier with CPU PyTorch (Fashion-MNIST subset), Customer segmentation (silhouette), Data versioning with DVC, Java Spring Boot variant of T1, Cyber Range web-security track (trainer-led only).

---

## 6. Check engine details

- Extend `assessment_tasks.check_type` enum and `milestone_tasks.check_type` with section F5 types; validate `check_params` with a pydantic model per type (`app/labs/checks/<type>.py`), each exposing `build_script(params) -> str` and `parse(result) -> TaskResult`.
- Service-level checks (Forgejo API incl. Actions, registry API, Prometheus API, MLflow API, moto) run **from the checker service host**, not inside the student container; restrict by student scope (username/namespace) so a student cannot satisfy another's check.
- Partial points: `api_test_suite` (pass ratio), `hidden_metric` (band), `prom_query` (none).
- Unit tests for every check type with a fake executor; integration tests in a docker-compose test harness (`labs/tests/integration/`).

---

## 7. Resource and capacity budget (pilot, per lab host)

| Component | Instances | RAM (approx.) |
|---|---|---|
| Forgejo + its Postgres | 1 | 500 MB |
| Registry | 1 | 100 MB |
| Forgejo Actions runner | 1 | 1 GB during a run |
| Prometheus + Loki + Grafana | 1 each | 1.5 GB total |
| MLflow | 1 | 300 MB |
| Ollama + ≤1 B model + embedder | 1 | 1.5–2 GB |
| moto server | 1 | 200 MB |
| Mirrors (devpi, Verdaccio, apt-cacher-ng, ChartMuseum) | 1 each | 500 MB total |
| **Shared total** | | **~6–7 GB** |

Measure on a staging host (Oracle Always Free) before rollout; adjust `active_server_limit` so shared services + student sessions stay under 85% of host RAM. Record results in `docs/labs/capacity.md`.

---

## 8. Security and compliance

- All shared services on the lab-only network; no internet egress from student containers (mirrors only).
- Per-student scoping everywhere: Forgejo private repos, registry namespace, k3s namespace + RBAC + ResourceQuota + NetworkPolicy, Grafana folder, MLflow experiment, moto account id per student.
- Secrets for service tokens injected by the portal at session start, scoped and short-lived; never stored in student repos.
- Forgejo Actions: no privileged jobs; Sysbox runtime; timeouts.
- Ollama: rate limit and max tokens per request; prompt/response not logged beyond aggregate counts.
- No keystroke logging, no screen recording (DPDP). Audit log records only lab start/stop, check runs and grades.
- Licence register `docs/labs/licences.md` listing every tool and dataset with its licence.

---

## 9. Milestones and build order

| M | Scope | Features | Acceptance criteria |
|---|---|---|---|
| M1 | Real runtime live | F1, F2 | Section F1 acceptance passes on staging; all 4 labs run with mocks off; 30 concurrent sessions stable |
| M2 | Dev services | F3, F6 | git clone/push, PR, image push, offline pip/npm/apt/helm all work from a lab container |
| M3 | Track engine + core checks | F4, F5 (git, http, sql, compose, k8s, log, firewall, cron, hidden_metric extensions) | A trainer publishes T2; student completes it end to end; unit + integration tests green |
| M4 | First content pack | T1 (milestones 1–4), T2, T8 | Each milestone checked by a trainer test-run; median completion time recorded |
| M5 | DevOps depth | F9, F10, F7, remaining checks | T1 milestones 5–8 and T3 pass; ≥12 faults in library |
| M6 | AI/DS depth | F11 | T6 and T7 pass on a 4 GB profile; Ollama latency p95 < 15 s for short answers |
| M7 | Cloud depth | F12 | T5 passes; `terraform_no_drift` works; VPC diagram renders |
| M8 | Multi-machine + teams | F8, T4 | SSH/firewall milestones in T2 use real 2-node topology; T4 runs for a 3-person team |
| M9 | Skill path + portfolio | F13 | Student sees path progress; portfolio export shows evidence for a completed track |
| M10 | Simulator fallback | F14 | Fallback banner and commands work when host is at capacity |

After each milestone: update `docs/labs/CHANGELOG.md`, bump this spec's version if scope changed, and summarise built items and `TODO(spec)` items in the PR.

---

## 10. Success metrics (measure from pilot)

- ≥ 70% of students who start an intermediate track finish milestone 3.
- Every intermediate track graded ≥ 90% automatically (trainer override rate < 10%).
- Lab launch failures < 2% on Saturdays.
- Trainers write 0 custom check scripts for shipped tracks.
- Placement readiness: each graduating student has ≥ 2 completed tracks with portfolio evidence.

## 11. Decisions (closes the v1.0 open questions)

Each decision gives the choice, why it was made, and what Claude Code must build. All of them follow the pilot rules: free and open source, no internet access from student containers, DPDP-safe.

### D1 — Git forge: **Forgejo** (confirmed)

**Decision:** Use Forgejo, pinned to its current **LTS** release. Hide the forge behind an adapter so it can be swapped later.

**Why:**
- **Licence fits the pilot rule.** Forgejo is GPL-3.0 and community-governed (Codeberg e.V.). Gitea is MIT but is steered by a company (Gitea Ltd), so a future licence or feature split is a risk.
- **Low switching cost.** Forgejo began as a Gitea fork and keeps a Gitea-compatible REST API. Forgejo Actions uses GitHub Actions-style YAML, which is the syntax students will meet at work.
- **LTS releases** fit the quarterly upgrade cycle already planned for Keycloak.

**Build:**
- `app/labs/forge/base.py` defines a `GitForge` protocol: `ensure_user`, `ensure_org`, `fork_template`, `get_pr`, `list_commits`, `create_webhook`, `mirror_push`. `forgejo.py` is the only implementation. **No other module calls the Forgejo API directly.**
- Sign-in through Keycloak OIDC. Local passwords are disabled. Registration is closed; the portal API creates users.
- Turn on **Forgejo Actions** with one runner per lab host. It replaces Woodpecker in F9, so there is one fewer service to run. Woodpecker stays only as a documented fallback.
- Record the pinned version in `docs/labs/versions.md`. Before each upgrade, run the integration suite on staging.

### D2 — GitHub mirroring: **yes, through a portal-side "Publish to GitHub" button. No egress from labs.**

**Decision:** Student lab containers never reach github.com. Instead, the **portal backend**, which already has internet access, pushes a copy of a finished repo to the student's own GitHub account, but only when the student asks.

**Why:**
- Students get the real portfolio benefit: a public GitHub repo with real commit history to show recruiters.
- Labs stay fully offline, so there are no allow-list holes and no risk of using github.com to leak data or exfiltrate assessment answers.
- Consent is explicit and per repo, which suits DPDP and students who may be under 18.

**Rules:**
| Rule | Detail |
|---|---|
| Who | Any student who links their **own** GitHub account (GitHub OAuth App, scope `public_repo`; `repo` only if they choose to publish privately). Under-18 students: same flow, with a notice that the repo will be public and their name will show in commits. |
| What | Only repos from **completed** practice milestones or tracks. **Assessment repos are blocked until results are released**, then allowed. |
| When | On click only. No automatic sync. Re-publishing pushes the latest `main`. |
| Safety gates before push | 1. Run **gitleaks** (MIT) secret scan; block on findings and show them to the student. 2. Strip the IREP-internal remotes and the CI token files. 3. Check repo size (≤ 100 MB). 4. Rewrite the commit author email to the student's GitHub no-reply address if they choose to. |
| Token handling | The OAuth token is stored encrypted (existing secrets mechanism) and can be revoked from Profile → Connected accounts. It is never sent into a lab container. |
| Audit | Log `user, repo, target, commit sha, time`. No content is logged. |

**Build (adds feature F15 — GitHub Publish, P2, milestone M9):**
- API: `POST /v1/portfolio/github/link` (OAuth start), `DELETE /v1/portfolio/github/link`, `POST /v1/portfolio/repos/{repo}/publish` (body: `{visibility, rewrite_author}`) → Celery job → returns the job id. `GET /v1/portfolio/publish-jobs/{id}`.
- Worker: clone from Forgejo over the internal network → gitleaks → push via HTTPS with the token → create the repo if it is missing, with a README badge "Built in IREP Virtual Labs".
- UI: a **Publish to GitHub** button on a completed track page and in Portfolio, with a status toast and a link to the GitHub repo.
- Feature flag `labs.github_publish` (platform-wide kill switch, IREP admin only). Day to day, the **trainer** turns publishing on or off per batch (section 12).

### D3 — Team formation (T4): **hybrid. Trainer sets the rules, students form teams, the system fills gaps, trainer locks.**

**Decision:** Trainers set up the team project, students choose teammates within a window, and the system finishes the job.

| Step | Who | What happens |
|---|---|---|
| 1. Configure | Trainer | Picks batch, team size (default 3, range 2–4), formation deadline (default 3 days), and optional rule "mix skill levels". |
| 2. Self-form | Students | Create a team or accept an invite inside the batch until the deadline. |
| 3. Auto-fill | System (at deadline) | Places unassigned students into teams that are not full, then forms new teams. If "mix skill levels" is on, it balances by Linux/Git skill score, so each team gets at least one student from the upper half. It never makes a team of 1; leftovers join existing teams (size + 1). |
| 4. Review and lock | Trainer | Drags students between teams, then **locks**. On lock, the API creates a shared Forgejo repo from the template, adds members, and protects `main` (PR + 1 review + green CI to merge). |
| 5. Changes later | Trainer only | Moves a member; the repo access is updated and the move is audited. |

**Why:** Students pick people they can work with, like real teams. The deadline and auto-fill mean no student is left out, and the trainer keeps final control for fairness.

**Grading T4 (no keystroke data, only end state and repo history):**
- **Team score 60%:** milestone checks (deployed app, CI green, tests).
- **Individual score 40%:** from the Forgejo history: merged PRs authored (≥ 1 required), reviews given (≥ 1 required), issues closed, plus a short **peer rating** (1–5, anonymous, 3 questions) at the end. If a student has 0 merged PRs, the trainer is flagged to review.
- Show students their contribution summary, so the grade is transparent.

**Build:** tables `teams(id, project_id, name, locked_at)`, `team_members(team_id, user_id, role)`, `team_invites(...)`, `peer_ratings(...)`; endpoints under `/v1/team-projects/...`; UI pages "Find a team" (student) and "Teams board" (trainer, drag-and-drop).

### D4 — LLM model and audience: **Apache-2.0 tiny models only; open to both AI & DS and CSE, with different tracks.**

**Model policy (pilot):**
| Use | Default | Upgrade if host RAM allows | Rule |
|---|---|---|---|
| Chat/instruct | **Qwen3 0.6B** (Apache-2.0) | Qwen3 1.7B (Apache-2.0) | Licence must be OSI-approved. **Llama and Gemma are excluded** because their licences are custom, not OSI open source. |
| Embeddings | **nomic-embed-text** (Apache-2.0) | — | all-MiniLM-L6-v2 (Apache-2.0) as a lighter option |

- Before shipping, confirm each model's licence on its model card and record it in `docs/labs/licences.md`. If a newer Apache-2.0 or MIT model of the same size is available at build time, it may replace these. Re-run T7's eval set before switching.
- One shared Ollama on each lab host, quantised Q4, with `OLLAMA_NUM_PARALLEL=2` and `OLLAMA_MAX_LOADED_MODELS=2`.
- Limits per student: 30 requests/min, 512 output tokens, 4k context. Ollama is reached only through a small FastAPI proxy (`llm.lab.irep`) that enforces the limits and logs counts, never prompts.
- Grade on retrieval and structure (hit rate, citations present, JSON valid), **not** on the tiny model's answer quality, which varies.

**Audience:**
| Track | Who | Focus |
|---|---|---|
| T7 RAG Assistant | **AI & DS core**, Sem 6 | Chunking, embeddings, retrieval, evaluation |
| **T9 (new) Add an AI feature to an app** | **CSE optional**, Sem 6+ | Call the LLM proxy from the T1 backend: a "summarise event description" endpoint with timeout, retry, caching, a prompt template file and an API test that mocks the LLM. Checks: `http_check`, `api_test_suite` (mocked-LLM test passes), `log_contains` (timeout handled). |

**Why:** LLM integration is now a normal backend task, so CSE students need it too. But they need the engineering side (APIs, failures, tests), not the ML side.

### D5 — Track unlock rules: **semester gate + prerequisite + trainer override**

A track unlocks when **all** of these are true: (1) the student's semester ≥ the track's minimum semester; (2) the student's programme matches the track audience; (3) the prerequisite tracks or milestones are complete. A trainer can **unlock early** for one student or a batch (audited). This matches the existing lab cards, where Linux is Sem 2+, Full-Stack Sem 3+, Docker & K8s and Cloud Sem 5+, and the AI Notebook is tagged AI & DS.

| Track | Audience | Min sem | Prerequisite | Lab gate it respects |
|---|---|---|---|---|
| T2 Linux Server Admin | CSE + AI&DS | **2** | — | Linux Sem 2+ |
| T8 Sales Forecasting & Dashboard | AI&DS (CSE optional) | **3** | Python basics course | AI Notebook |
| T1 milestones 1–3 (API, DB, tests, PR) | CSE (AI&DS optional) | **3** | T2 milestones 1–3 (bash + git basics) | Full-Stack Sem 3+ |
| T1 milestones 4–8 (Docker → K8s → monitoring) | CSE | **5** | T1 milestone 3 | Docker&K8s Sem 5+ |
| T5 Serverless Pipeline (emulated AWS) | CSE + AI&DS | **5** | T2 complete | Cloud Sem 5+ |
| T6 Churn: Notebook to Production | AI&DS | **5** | T8 complete | AI Notebook; milestone 6 needs Docker (Sem 5+) |
| T4 Team Project | CSE (AI&DS mixed teams allowed) | **5** | T1 milestone 5 (CI) | Full-Stack + Docker&K8s |
| T3 On-Call Incident | CSE | **6** | T1 complete | Docker&K8s |
| T7 RAG Assistant | AI&DS | **6** | T6 milestone 3 | AI Notebook |
| T9 AI Feature in an App | CSE optional | **6** | T1 milestone 3 | Full-Stack |

Suggested path by semester: **Sem 2** T2 → **Sem 3–4** T1 (1–3), T8 → **Sem 5** T1 (4–8), T5, T6, T4 → **Sem 6** T3, T7, T9 → **Sem 7** placement revision: redo break-and-fix packs, publish best tracks to GitHub (D2).

**Build:** store as `track.unlock_rule` jsonb, e.g. `{"min_semester":5,"programmes":["CSE"],"requires":[{"track":"t1","milestone":3}]}`. Evaluate it in one server function `can_start(user, track)` used by the API and the catalogue. Locked cards show the reason ("Unlocks in Sem 5", "Finish T1 milestone 3 first"). Add `track_unlock_overrides(user_id|batch_id, track_id, by, reason, at)`.

### Changes these decisions make to earlier sections
- **F3:** "CI — Woodpecker" → **Forgejo Actions runner** (Woodpecker is the fallback).
- **F9:** pipelines are `.forgejo/workflows/*.yml`; the `ci_pipeline_green` check reads the Forgejo Actions API.
- **F11:** the model list follows D4; add the `llm.lab.irep` proxy to the shared services and the capacity table (about 100 MB).
- **F13:** add **F15 GitHub Publish** (D2) to milestone M9.
- **Section 5:** add **T9**; T4 uses D3 team formation and grading.
- **Milestone M8:** includes the D3 team tables and UI.

## 12. Trainer controls (no college role in lab settings)

(v1.6, D7: colleges keep their existing portal screens; they only have no say in lab settings and see aggregates only.) Colleges do not configure the labs. Settings that vary by group are owned by the **trainer of each batch**. The IREP platform admin keeps only platform-wide kill switches. Nothing in this spec waits for input from a college.

### 12.1 GitHub publishing (per batch)
- Batch setting `github_publish`: `on` (default) | `off` | `after_results` (publishing opens only after all assessment results in the batch are released).
- The trainer changes it in **Trainer → Batch settings → Labs**. A change applies straight away. Jobs that are already queued finish; new clicks show "Publishing is turned off for your batch by your trainer."
- The D2 rules still apply in every mode: student opt-in, gitleaks scan, assessment repos blocked until results are released.
- If the platform flag `labs.github_publish` is off, the batch setting is hidden and publishing is off everywhere.

### 12.2 Term calendar (per batch)
- The trainer sets the batch's **current semester** and **term start and end dates** in Trainer → Batch settings → Calendar. Students inherit the semester from their batch; the trainer can correct one student (e.g. a lateral entry).
- `can_start(user, track)` (D5) reads the semester from the batch, not from a college record.
- At term end, the trainer clicks **Promote batch to next semester** (asks for confirmation; audited). The portal reminds the trainer 7 days before the term end date. Promotion is never automatic, so a delayed term never unlocks tracks early.
- Early unlocks stay as in D5 (`track_unlock_overrides`, set by the trainer).

### 12.3 Build
- Table `batch_lab_settings(batch_id PK, github_publish, current_semester, term_start, term_end, updated_by, updated_at)`. Every change is written to the audit log.
- API: `GET/PATCH /v1/trainer/batches/{id}/lab-settings`, `POST /v1/trainer/batches/{id}/promote`. Only the batch's trainers (Keycloak role `trainer` and batch assignment) may call them.
- UI: a **Labs** tab and a **Calendar** tab in the existing trainer batch settings page; the student track catalogue shows the semester and lock reasons from these settings.
- Acceptance: a trainer sets `github_publish=off` and the student's Publish button disappears within one page refresh; promoting a batch from Sem 4 to Sem 5 unlocks the Sem 5 tracks for its students, and the audit log shows who did it.

## 13. Build plan: host all 6 labs on the OCI Always Free tier (F16)

### 13.1 What the free tier can and cannot do (read first)

**Free-tier limits that apply (checked 15 Dec 2026; re-check on the tenancy's Limits page before building):**
| Resource | Always Free amount | Note |
|---|---|---|
| Ampere A1 (Arm, `VM.Standard.A1.Flex`) | **2 OCPU + 12 GB RAM in total** (1,500 OCPU-h / 9,000 GB-h per month) | Halved in 2026 from 4 OCPU / 24 GB. Going over disables **all** A1 instances. |
| AMD Micro (`VM.Standard.E2.1.Micro`) | 2 VMs, each 1/8 OCPU + 1 GB | x86 |
| Block storage | 200 GB in total, **boot volumes included** | each boot volume is about 47–50 GB minimum |
| Object Storage | 10 GB Standard | config and Forgejo backups only |
| Region | home region only | choose **Mumbai or Hyderabad** at sign-up |

**Verdict:**
- **Yes:** all 6 labs can run on the free tier, using the same images and features as the AWS lab hosts.
- **But only about 6–8 sessions at the same time.** That covers staging, trainer preparation, demos, and **one small batch of about 30–40 students using booked time slots**.
- **No:** it cannot carry a full class. Production runs on AWS (S2). The free tier is the **demo host** and the place where every release is proved on staging, using the same code path (`LABS_HOST_PROFILE=oci-free`).

### 13.2 Architecture

```
Students / Trainers
      │ HTTPS
Cloudflare → existing IREP portal host (Next.js + FastAPI + Keycloak + Postgres + Valkey)
      │ WireGuard (UDP 51820) + mTLS
      ▼
OCI home region (Mumbai/Hyderabad) — VCN 10.20.0.0/16
├─ Public subnet 10.20.1.0/24
│   └─ A1 "irep-lab-a1"  2 OCPU / 12 GB / Ubuntu 24.04 arm64
│       ├─ Caddy (443, only for the JupyterHub proxy; Cloudflare-proxied)
│       ├─ WireGuard peer of the portal
│       ├─ JupyterHub 5.5 + DockerSpawner + Sysbox  → labs 1–5
│       ├─ Shared services (docker compose, "shared" profile)
│       └─ checker service (Plan v1.5 §11.2), WireGuard-only
└─ Private subnet 10.20.2.0/24  (route table: NO internet or NAT gateway)
    └─ Micro "irep-cyber-1"  x86 1 GB  → lab 6 Cyber Range targets
```
- (v1.5: for the college demo the portal also runs on the A1 — see section 15.2, which overrides this line.) The portal stays where it is. OCI hosts **labs only**. The GitHub publish worker (D2) stays on the portal host, because labs have no internet egress.
- The A1 runs its **own JupyterHub** ("one hub per host", as at scale). The portal calls it over WireGuard via the adapter `jupyterhub` with `host_id=oci-a1`.
- Only one Micro VM is used. The second Micro is skipped so its 50 GB boot volume can go to lab data (see 13.4).

### 13.3 The 6 labs on the free tier

| # | Lab | Where | Image (arm64 unless noted) | Free-tier session size | Max at once |
|---|---|---|---|---|---|
| 1 | Linux Sandbox | A1, Sysbox container | `irep-lab-linux` | 0.25–1 vCPU, **512 MB**, 1 GB home | 6 |
| 2 | Docker & Kubernetes | A1, Sysbox container (dockerd + k3s inside) | `irep-lab-devops` | 1 vCPU, **2.5 GB** (was 3 GB), 8 GB scratch | **1** |
| 3 | AI Notebook | A1, JupyterLab | `irep-lab-ai` (PyTorch CPU aarch64 wheels) | 1 vCPU, **3 GB** (was 4 GB) | **1** |
| 4 | Cloud Lab | A1: CLI container + shared **moto server** | `irep-lab-cloud` (aws-cli v2, Terraform arm64) | 0.25 vCPU, 384 MB | 4 |
| 5 | Full-Stack Workspace | A1, code-server | `irep-lab-fullstack` | 1 vCPU, **1.5 GB**; schema on the shared lab Postgres | 2 |
| 6 | Cyber Range | **Micro VM**, private subnet, no egress | Juice Shop **or** DVWA (x86; one target at a time) | whole VM, reset each session | **1 class session** (trainer-led) |

**Memory budget on the A1 (12 GB):**
| Item | RAM |
|---|---|
| OS, Docker, Sysbox, Caddy, WireGuard | 0.8 GB |
| JupyterHub hub + proxy + idle culler | 0.4 GB |
| Forgejo (SQLite) + registry + ChartMuseum | 0.4 GB |
| Forgejo Actions runner (1 job at a time, 1 GB cap while running) | 1.0 GB |
| Lab Postgres (Full-Stack schemas + SQL datasets) | 0.3 GB |
| moto server | 0.2 GB |
| MLflow (SQLite backend) | 0.3 GB |
| Ollama + Qwen3 0.6B + nomic-embed-text (`KEEP_ALIVE=10m`, unload when idle) | 1.2 GB |
| Prometheus + Grafana (3-day retention; **Loki off** in free mode, logs via journald/`docker logs`) | 0.6 GB |
| Mirrors: apt-cacher-ng, devpi, Verdaccio | 0.3 GB |
| **Shared total** | **≈ 5.5 GB** |
| **Left for student sessions** (with 0.5 GB safety margin) | **≈ 6.0 GB** |

Example mixes that fit in 6 GB: 1 AI (3) + 1 Full-Stack (1.5) + 3 Linux (1.5); or 1 Docker&K8s (2.5) + 1 Full-Stack (1.5) + 4 Linux (2); or 8 Linux (4) + 4 Cloud (1.5).

CPU: 2 OCPU = 2 Ampere cores, shared using CPU shares (`cpu.weight`). Limit Ollama with systemd `CPUQuota=100%` and the Actions runner with `--cpus=1`, so one job never freezes the terminals.

### 13.4 Storage layout (200 GB)
| Volume | Size | Holds |
|---|---|---|
| A1 boot | 50 GB | OS, Docker images (all lab images ≈ 20–25 GB arm64) |
| A1 data block volume `/srv` | 100 GB | `/srv/homes` (XFS project quota **1 GB per student** in free mode), `/srv/registry` (quota 1 GB per student, GC nightly), `/srv/forgejo`, `/srv/datasets` (read-only), `/srv/models`, `/srv/postgres` |
| Micro boot | 50 GB | Cyber Range targets |

Backups: nightly Celery-triggered job on the portal pulls `forgejo dump` + configs over WireGuard and writes them to OCI **Object Storage** (≤ 10 GB, keep 7 days). **Student home folders are not backed up in free mode**; the UI says so.

### 13.5 Admission control (required: the free tier must never run out of RAM)
- Each profile has a RAM cost (table 13.3). The portal API keeps a **memory ledger per host** in Valkey. A session starts only if `used + cost ≤ 6.0 GB` and the per-lab maximum is not reached. Otherwise the student sees "Lab host is full — you are #N in the queue" or can **book a slot**.
- **Slot booking** (free mode only): trainers open 60-minute slots per lab; each slot reserves its RAM cost. This guarantees class time for one batch.
- Assessments reserve their sessions when the trainer schedules them.
- JupyterHub `active_server_limit=10` and `concurrent_spawn_limit=2` (Arm spawns are slower); idle cull at 20 min (as now).
- API: `GET /v1/hosts/{id}/capacity`, `POST /v1/slots`, `GET /v1/slots?lab=&date=`.

### 13.6 Network and security
- **Security list, public subnet:** inbound TCP 443 only from Cloudflare IP ranges; UDP 51820 only from the portal host IP; SSH 22 only from the admin IP (or use the OCI Bastion service and close 22). Everything else is denied.
- **Private subnet (Cyber Range):** route table without an internet or NAT gateway. Inbound only from the A1's private IP on the target ports. Students reach a target **only** through an authenticated reverse proxy on the A1 (`/cyber/<session>`), opened by the portal after trainer approval (Screen 43). The Cyber VM is reset (target containers recreated from images) after every session.
- **Host firewall:** Oracle's Ubuntu images ship iptables rules; replace them with an nftables ruleset managed by Ansible. **Student containers** sit on a Docker network with no route out. Only the mirror containers (apt-cacher-ng, devpi, Verdaccio) may reach the internet, and only on 443/80.
- Ollama, moto, MLflow, Postgres and Forgejo listen only on the internal Docker network or WireGuard.
- Same rules as section 8: no keystroke logging, per-student scoping everywhere.

### 13.7 Arm64 images
- Build all lab images **multi-arch** (`linux/amd64,linux/arm64`) with `docker buildx`, so the same tags run on college x86 servers and OCI Arm.
- Build arm64 natively on the A1 at night (02:00–05:00 IST, when it is idle) with a Forgejo Actions workflow, or use QEMU in CI if the build fits in time. Push to the A1 registry and pre-pull; `pull_policy="never"`.
- **Check before building (record results in `docs/labs/arm64-check.md`):** Sysbox CE arm64 package for Ubuntu 24.04; k3s arm64; code-server arm64; PyTorch CPU aarch64 wheel for Python 3.12; Ollama arm64; Forgejo and runner arm64; moto; aws-cli v2 aarch64; Terraform arm64. Cyber targets run on the **x86 Micro**, so Juice Shop and DVWA need no Arm images. If any check fails, use the listed fallback: kind instead of k3s inside Sysbox; amd64 build of a tool via `binfmt` only for non-interactive steps.

### 13.8 Oracle account rules that can take the host down
1. **Never go over 2 OCPU / 12 GB of A1 in total.** Terraform validates this (13.9).
2. **Trial expiry (30 days):** if A1 use is over the Always Free limit at that moment, all A1 instances are disabled. Stay inside the limit from day one.
3. **Idle reclaim:** Oracle may stop Always Free instances that stay mostly idle. Keep a light scheduled job (nightly image build, mirror refresh) and alert on instance state.
4. **Recommended:** upgrade the tenancy to **Pay As You Go** and keep only Always Free resources, with an OCI **Budget alert at ₹1**. This avoids trial and idle-reclaim surprises, and any accidental paid resource is caught at once. (Confirm current PAYG free allowances on the Limits page.)
5. "Out of host capacity" when creating the A1: retry in another availability domain or later. Terraform must be re-runnable safely.

### 13.9 Repository layout for Claude Code
```
infra/oci-free/
  terraform/            # OCI provider; VCN, subnets, route tables, security lists, A1, Micro, block volume, bucket, budget
    variables.tf        # validation: a1_ocpus <= 2, a1_memory_gb <= 12, total boot+block <= 200
    main.tf  outputs.tf  terraform.tfvars.example
  ansible/
    site.yml            # roles below, idempotent
    roles/{base,nftables,wireguard,docker,sysbox,caddy,jupyterhub,shared_services,checker,node_exporter,cyber_target}
  compose/shared.yml    # Forgejo, runner, registry, chartmuseum, postgres, moto, mlflow, ollama, llm-proxy, prometheus, grafana, mirrors
  jupyterhub/jupyterhub_config.py   # profiles from labs/profiles/oci-free.yaml
labs/profiles/oci-free.yaml         # RAM/CPU/disk per lab, max-at-once, shared budget
docs/labs/runbook-oci-free.md       # create, upgrade, backup, restore, rotate WireGuard keys, recover after reclaim
```
Secrets (OCI API key, WireGuard keys, service tokens) come from environment or OCI Vault; never commit them. `terraform.tfvars` and the Ansible inventory are git-ignored.

### 13.10 Milestones (OCI track — runs alongside M1–M10)
| M | Scope | Acceptance criteria |
|---|---|---|
| **O1** | Terraform: VCN, subnets, A1 2/12, Micro, 100 GB block volume, bucket, budget alert | `terraform apply` from scratch succeeds; plan with 3 OCPU fails validation; private subnet has no internet route |
| **O2** | Ansible base: nftables, WireGuard, Docker, Sysbox, `/srv` mount, XFS quotas | Portal reaches A1 over WireGuard; from a test container `curl https://example.com` **fails** and `curl http://apt.lab.irep` succeeds |
| **O3** | Multi-arch images + arm64 check report | All 5 A1 lab images run on arm64; `docs/labs/arm64-check.md` complete |
| **O4** | JupyterHub + `oci-free` profiles + checker service | Each of labs 1–5 starts from the portal with mocks off; checker runs a check in each |
| **O5** | Shared services (`compose/shared.yml`) within the RAM budget | `docker stats` total for shared services ≤ 5.5 GB under idle + one CI job |
| **O6** | Admission ledger, queue and slot booking | Starting a session past 6.0 GB queues it; a booked slot always starts; no OOM kill over a 2-hour load test |
| **O7** | Cyber Range on the Micro: approval flow, proxy, reset | Trainer approves → student opens Juice Shop through `/cyber/<session>`; Micro has no outbound internet; target is reset after the session |
| **O8** | Load test, backups, runbook | k6/Locust script: 8 mixed sessions for 60 min, p95 terminal echo < 150 ms from Chennai, 0 OOM; backup restore of Forgejo tested; runbook reviewed |

**Done means:** a trainer can run one batch of up to ~40 students on all 6 labs at ₹0 a month, using booked slots, with the same code that runs on the AWS lab hosts.

## 14. First release (Labs v1) for 50 students — scope check

### 14.1 Verdict
- **Features: more than enough.** Sections 3–13 describe 16 features, 9 tracks and 18 milestones. That is a full-year roadmap, not a first release. Building all of it before the first 50 students would delay the launch and leave nothing measured.
- **Not yet enough in three areas**, which the feature list does not cover but a real launch needs:
  1. **Hosting for a whole class at once** (14.4). The OCI free tier alone cannot run 50 students in the same hour.
  2. **Go-live gates** (14.5): DPDP consent, backups, security tests, monitoring, support. Most are in the Stack doc's 11-week plan but are not tied to this spec's release.
  3. **Content that fits the batch.** v1 needs 2 complete tracks per programme, not 9 partly built ones.

**Rule for v1:** ship the smallest set that lets 50 students finish **real projects with real tools, graded automatically**, then decide v1.1 from measured use.

### 14.2 In v1 (must ship)
| Area | v1 scope | From |
|---|---|---|
| Real runtime | Linux, Full-Stack (code-server), AI Notebook (CPU), Docker & K8s (Compose + k3s) on real containers; simulator off | F1, F6 |
| Cloud lab | **Only if** slice A1 is done: existing S3/IAM/Lambda/Terraform content on moto. Otherwise the Cloud card shows "Coming in v1.1" | F2 |
| Cyber Range | **Not in v1** unless the batch is a cybersecurity batch (trainer-led only, as already designed) | — |
| Dev services | Forgejo (+ OIDC), registry, apt/PyPI/npm mirrors. **No** CI runner, ChartMuseum, MLflow, Ollama, Grafana for students | F3 (part) |
| Track engine | Tracks, milestones, tasks, hints, Check button, progress, unlock rule. Tracks are **authored as YAML in the repo**; the trainer track-builder UI waits | F4 (part) |
| Check types | `git_commits`, `git_pr_exists`, `git_file_in_repo`, `http_check`, `api_test_suite`, `sql_query`, `log_contains`, `firewall_rule`, `cron_entry`, `compose_service`, `image_in_registry`, `k8s_pod_ready`, `k8s_object`, `hidden_metric` (+ rmse, mae, roc_auc), `notebook_chart` | F5 (15 of 28) |
| Break-and-fix | No engine. Write **3 faults as plain assessment setup scripts** inside T2 (nginx bad config, disk full, cron PATH) | F7 (light) |
| Trainer controls | Batch semester and term dates; track unlock + early unlock override. GitHub publish stays off | D5, §12.2 |
| Capacity | Memory ledger, queue, slot booking (needed on any single host) | §13.5 |

**v1 content (about 30–40 hours of practice per student):**
| Programme | Track 1 | Track 2 |
|---|---|---|
| CSE | **T2 Linux Server Admin** (single-machine version: SSH milestone uses localhost keys) | **T1 Campus Event Booking, milestones 1–4** (API, Postgres, tests + PR, Docker Compose) |
| AI & DS | **T2 Linux Server Admin** (same) | **T8 Sales Forecasting** and **T6 Churn, milestones 1–4** (SQL → Pipeline + CV → hidden-set ROC-AUC; no serving) |

If the 50 students are from Semester 2–3 only, drop the Docker milestone (T1 M4) and keep D5 gating as written.

### 14.3 Waits for v1.1+ (do not build before launch)
| Item | Why it can wait |
|---|---|
| F7 engine, T3 On-Call | 3 scripted faults cover v1 |
| F8 multi-machine | T2 works on one machine for v1 |
| F9 CI/CD, T1 M5–8 | Needs k3s + runner capacity; add after measuring host load |
| F10 student observability | Ops monitoring (14.5) is enough for v1 |
| F11 MLflow, serving, Ollama, T7, T9 | Highest RAM cost; add after T6 M1–4 works |
| F12 cloud expansion, T5 | Depends on slice A1 |
| F13 skill path, F15 GitHub publish | Value grows after students finish tracks |
| D3 teams, T4 | Run after individual tracks are proven |
| F14 simulator upgrades, F16 trainer track-builder UI | Real runtime replaces the simulator |

### 14.4 Hosting for 50 students (decide before build)
A **whole class at once** is the peak that matters. 50 Linux sessions ≈ 25 GB RAM and 12–16 vCPU in use; a mixed class with Full-Stack/AI sessions ≈ 60–80 GB.

| Option | Peak it handles | Cost | Use when |
|---|---|---|---|
| **A. One college x86 server (16 cores / 64 GB)** + OCI free as staging | Full class of 50 (Linux/Full-Stack); AI and Docker sessions capped at ~15 at once | ₹0 | **Recommended.** Matches the Stack doc's pilot plan |
| B. OCI free tier only (section 13) | ~8 sessions at once | ₹0 | No server available: split the 50 into **5 groups of 10** with booked 60-min slots; assessments run per group, not for the whole class |
| C. OCI paid A1 for class hours only | Sized to the class | Small monthly cost (check the current OCI A1 rate before deciding) | Option A falls through and live full-class sessions are required |

**Decision (v1.5): no college server.** Option A is dropped. OCI free is used only for the **college demo** (section 15). The 50-student release and later stages run on **AWS** (section 15.6); size the AWS hosts from the 14.4 peak figures.

### 14.5 Go-live gates (all must pass before the first student logs in)
| # | Gate | Pass when |
|---|---|---|
| G1 | **DPDP**: privacy notice, consent; **parental consent for under-18 students** (identity-bound, Screen 48); export/delete covers lab data | A deletion request removes a student's lab volumes and Forgejo repos |
| G2 | **AUP** accepted at first lab launch | Launch refused without it |
| G3 | **Hardening + isolation test** (Stack doc baseline) | Escape, egress, metadata-service and host-reach attempts all fail |
| G4 | **Backups**: nightly restic of homes, Forgejo, lab Postgres | One restore drill done and timed |
| G5 | **Monitoring + alerts**: host RAM/CPU/disk, failed spawns, checker errors → trainer/admin alert | Alert received in a test |
| G6 | **Load test** at the real peak (50, or group size for Option B) for 60 min | < 2 failed spawns per 100; no OOM; terminal p95 < 150 ms from Chennai |
| G7 | **Every v1 milestone test-run** by a trainer with a reference solution | All checks pass on the reference; fail messages reviewed |
| G8 | **Support**: student help page, "Report a problem" button (sends session id, not keystrokes), trainer runbook | Trainer completes a dry run using only the runbook |
| G9 | **Feedback**: 3-question survey after each milestone | Survey stored per milestone |

### 14.6 v1 build order (estimate for 2–3 developers using Claude Code: 8–10 weeks)
| Week | Work | Spec refs |
|---|---|---|
| 1–2 | Host(s) online, WireGuard, images (multi-arch), JupyterHub profiles, hardening | F1, O1–O3, G3 |
| 3 | Forgejo + registry + mirrors; code-server | F3 part, F6 |
| 4–5 | Track engine (YAML tracks), 15 check types, ledger/slots | F4 part, F5 part, §13.5 |
| 6–7 | Content: T2, T1 M1–4, T8, T6 M1–4 with reference solutions | §5, G7 |
| 8 | DPDP consent, AUP, backups, monitoring, support page | G1, G2, G4, G5, G8 |
| 9 | Load test, fixes, trainer dry run | G6, G8 |
| 10 | Buffer; launch to the 50 students | — |

### 14.7 What to measure in v1 (to decide v1.1)
- Milestone completion rate and median time per milestone; drop-off point.
- Peak concurrent sessions and RAM per lab (sets real host sizing).
- Check false-fail rate (student correct, check failed) — target < 5%.
- Survey: "felt like real work" score per track.
- Which waiting items (14.3) trainers and students ask for most.

## 15. College demo on OCI Always Free, and the AWS path

### 15.1 Decisions (v1.5)
| Topic | Decision |
|---|---|
| College server | **None.** |
| OCI Always Free | **Demo only**: showing IREP Virtual Labs to colleges (presenter + a few volunteers). Not for teaching batches. |
| Production (50 students and later) | **AWS**, region **ap-south-1 (Mumbai)**. |
| AI Notebook | **v1.6 (D6): CPU.** Shown live in the demo on the `ai-cpu` profile (3 GB, 1 presenter session). GPU work (CNN, LLM) waits for v1.1 on AWS. |
| Cyber Range | Optional in the demo (trainer-led, on the OCI Micro). |

### 15.2 Demo architecture (everything on OCI free)
There is no other portal host, so the **portal runs on the A1 too**.

| Component on the A1 (2 OCPU / 12 GB) | RAM |
|---|---|
| OS, Docker, Sysbox, Caddy, WireGuard (admin only) | 0.8 GB |
| **Portal**: Next.js (production build) + FastAPI + Celery (1 worker) + Postgres + Valkey | 2.0 GB |
| **Keycloak** (`-Xmx512m`) | 0.7 GB |
| JupyterHub hub + proxy | 0.4 GB |
| Demo shared services: Forgejo (SQLite), registry, apt/PyPI/npm mirrors (pre-filled), moto | 0.8 GB |
| Ollama, MLflow, Forgejo runner, Grafana/Prometheus for students | **off** in demo mode |
| Ops monitoring: node-exporter + a tiny Uptime Kuma (or OCI Monitoring alarms) | 0.2 GB |
| **Total platform** | **≈ 4.9 GB** |
| **Left for lab sessions** (0.6 GB margin) | **≈ 6.5 GB** |

Demo capacity: presenter sessions (Linux 0.5 + Full-Stack 1.5 + Docker&K8s 2.5 = 4.5 GB) **plus 4 volunteer Linux sessions** (2 GB). Admission ledger (§13.5) enforces this; profile file `infra/labs/profiles/oci-demo.yaml`.

v1.7 (D9–D11), A1 budget to confirm in P0 (12 GB). The numbers are the hard limits in `infra/oci-free/compose/oci.override.yml` (worst case, not typical use):

| Item | RAM |
|---|---|
| OS, Docker, Sysbox, Caddy, WireGuard | 0.8 GB |
| Portal: PostgreSQL 0.64, Valkey 0.16, API 0.64, Celery worker 0.38 (concurrency 1), beat 0.13, web 0.38, Caddy 0.1 | 2.4 GB |
| ClamAV (uploads are scanned in production; signatures in memory, no concurrent reload) | 1.25 GB |
| Keycloak (`mem_limit: 768m`, `KC_CACHE=local`, D9) | 0.75 GB |
| JupyterHub hub + proxy | 0.4 GB |
| Shared k3s server, traefik/servicelb/metrics-server off (D10) | 0.6 GB |
| Forgejo (SQLite), registry, mirrors, moto | 0.8 GB |
| node-exporter + uptime checks | 0.2 GB |
| **Platform total** | **≈ 7.2 GB** |
| **Lab sessions** (0.5 GB margin) | **≈ 4.3 GB** |

Session costs: Linux 0.5, Cloud 0.4, Docker & K8s 1.0 (D10), Full-Stack 1.5, AI Notebook 3.0 (D6). Example slot mixes: 8 Linux (4.0 GB); 4 Docker & K8s (4.0 GB); 1 AI + 2 Linux (4.0 GB); 1 Full-Stack + 1 Docker & K8s + 3 Linux (4.0 GB). Demo scenes 2–6 fit together (Linux + Full-Stack + Docker & K8s = 3.0 GB, plus 2 Linux volunteers); the AI scene runs on its own. The ledger (§13.5) enforces it. If P0 measures real use well under the limits, lower the limits and raise the seats; ClamAV is the largest single item and is kept because production refuses uploads without it.

The Micro VM hosts the Cyber Range target (private subnet, no egress), as in §13.

### 15.3 What the demo shows (12–15 minutes)
| # | Scene | Lab | What the audience sees |
|---|---|---|---|
| 1 | Student signs in (Keycloak), sees lab cards with semester gating | Portal | Real product, not slides |
| 2 | Linux: fix a broken nginx (scripted fault), press **Check** → green | Linux, T2 | Real bash, systemd, journalctl; auto-grading |
| 3 | Git: branch, commit, push, open a PR in Forgejo | Full-Stack, T1 M1 | Real git workflow |
| 4 | code-server: add an API endpoint, run pytest → **Check** passes | Full-Stack, T1 M2–3 | Real IDE, tests |
| 5 | `docker compose up` (api + db + nginx) → **Check** passes | Docker&K8s, T1 M4 | Real containers |
| 6 | (Optional) `kubectl apply`, scale to 3 → **Check** | Docker&K8s | Real Kubernetes |
| 7 | Trainer board: live tiles, read-only spectate of a volunteer, assessment results | Trainer | Trainer value |
| 8 | (Optional) Cloud: fix the leaky bucket with AWS CLI on moto | Cloud | Zero-cost cloud practice |
| 9 | AI Notebook: run the churn notebook (T6 M1), press **Check** on the hidden-set metric | AI Notebook (CPU) | Real notebook, honest grading |

### 15.4 Missing items for the demo (add to the build)
These are not in sections 3–14 and are needed for a demo that cannot fail in front of a college.

| ID | Item | What to build | Done when |
|---|---|---|---|
| DM1 | **Demo mode** | `ENVIRONMENT=demo` (exists): seeded accounts (1 trainer, 6 students, Software Engineering + AI & Data Science, Sem 5), seeded batch, a "Demo" ribbon, AI Notebook on CPU, heavy services off | Fresh install shows the demo data with one command |
| DM2 | **One-click reset** | Admin button + `make demo-reset`: stop all sessions, restore DB snapshot, reset Forgejo repos, wipe demo homes, re-run setup scripts | Reset finishes in < 3 min and the demo can be run again |
| DM3 | **Pre-warm** | `make demo-warm` 15 min before: pull images, start the presenter's 3 sessions, prime mirrors, run every check once | All scenes start in < 5 s |
| DM4 | **Demo content** | Reference solutions + shortcut scripts for scenes 2–6 (so the presenter can skip typing), and the fault script for scene 2 | Each scene's check passes from the shortcut |
| DM5 | **College network check** | A public page `/netcheck`: tests HTTPS, **WebSocket** (terminal), latency to Mumbai/Hyderabad, and prints the result. Fallback: terminal over **WebSocket on 443 only**; if WebSockets are blocked, presenter switches to a **mobile hotspot** | Run at the college a day before, or on arrival |
| DM6 | **Offline fallback** | Recorded video of the full demo (1080p, captions) stored on the presenter's laptop + slide deck with screenshots | Plays with no internet |
| DM7 | **Domain and TLS** | `demo.irep.<domain>` behind Cloudflare (free) → Caddy; Cloudflare WebSockets on; no raw IPs shown | Opens on a college laptop with no certificate warning |
| DM8 | **Health and uptime** | Uptime check every 5 min on portal, Keycloak, JupyterHub, a test lab spawn (synthetic), alert to the address in `OPS_ALERT_EMAIL`; keeps the A1 busy enough to avoid idle reclaim | Alert received in a test |
| DM9 | **Volunteer access** | Trainer creates 4 one-time demo logins (QR code), valid 2 hours, wiped on reset | A phone scans the QR and opens a Linux lab |
| DM10 | **Data rule for demo** | Only **seeded fake accounts**. No real student data on OCI. DPDP gates (§14.5 G1) are required before real students on AWS, not for the demo | Privacy page states "demo data only" |
| DM11 | **Lead capture** | "Interested? Leave your college contact" form after the demo (name, college, role, email, consent checkbox), stored in portal Postgres, export CSV | Entry visible in admin |
| DM12 | **Demo runbook** | `docs/labs/demo-runbook.md`: T-1 day checks, T-15 min warm-up, scene script with timings, what to do if X fails, reset after | A second person runs the demo using only the runbook |

### 15.5 Demo build order (≈ 3–4 weeks, before the v1 work in 14.6)
| Week | Work |
|---|---|
| 1 | O1–O2 Terraform + Ansible (§13), portal + Keycloak on the A1, DM7 domain/TLS |
| 2 | O3–O4 multi-arch images, JupyterHub `oci-demo` profiles; Linux, Full-Stack, Docker&K8s labs; Forgejo; ledger |
| 3 | Track engine (YAML) + checks needed by scenes 2–6; DM1–DM4 |
| 4 | DM5–DM12; full rehearsal twice; record DM6 video |

### 15.6 AWS readiness (build it now so moving later is a config change)
| Rule | Why | How |
|---|---|---|
| **Multi-arch images** (`amd64` + `arm64`) | OCI A1 is Arm; AWS Graviton is also Arm; GPU instances are x86 | Already in §13.7 |
| **No OCI-specific services in app code** | Avoid a rewrite | Object storage via an S3-compatible client (OCI has an S3-compatible endpoint; AWS S3 later). Secrets via env/Vault adapter. Monitoring via Prometheus, not OCI Monitoring APIs |
| **Terraform split by provider** | Same layout, new provider | `infra/oci-free/` now; `infra/aws/` later with the same module names: `network`, `lab_host`, `storage`, `budget` |
| **Ansible roles provider-neutral** | Same host setup on EC2 | Roles take `cloud: oci|aws` only for disk/NIC names |
| **Host adapter** | Portal talks to "a lab host", not "OCI" | `host_id`, capacity, region in the `hosts` table; JupyterHub adapter unchanged |
| **GPU profile designed now, enabled later** | v1.1 deep learning and LLM tracks need a GPU (D6) | JupyterHub profile `ai-gpu` with `node_selector: gpu=true` and `device_requests`; hidden unless `GPU_ENABLED=true`. On AWS: a separate GPU EC2 host (instance type and cost from the GPU cost guide doc), started only for scheduled AI classes |
| **Data stays in India** | DPDP / CERT-In logs | AWS `ap-south-1` |
| **Cost guard on AWS** | Avoid surprise bills | AWS Budgets alert, auto-stop GPU host when idle 15 min, scheduled start/stop for class hours |

**AWS target for the 50-student release (to size later):** portal + shared services on one general-purpose instance; lab sessions on 1–2 Graviton instances sized from §14.4 (≈ 25 GB RAM for a full Linux class, 60–80 GB for a mixed class); AI Notebook on the CPU profile (a GPU instance only from v1.1, started for scheduled classes); RDS or self-managed Postgres; S3 for backups. Exact instance types and monthly cost go into a separate AWS sizing doc before the move.

### 15.7 Still missing after the demo (needed before real students on AWS)
- All go-live gates in §14.5 (DPDP consent, AUP, hardening test, backups, monitoring, load test at the real peak, trainer test-runs, support, feedback).
- **AWS sizing and cost doc** (instance types, ₹/month, scheduled start/stop).
- **GPU AI Notebook profile tested on AWS** (CUDA image, PyTorch GPU, idle stop, per-student GPU time limit).
- **Migration runbook OCI → AWS** (export Forgejo, DB dump, DNS switch); demo data is not migrated.
