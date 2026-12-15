# Virtual Labs frontend (Linux Sandbox, Docker & Kubernetes, AI Notebook, Cloud Lab)

Plan: IREP Labs Frontend Implementation Plan v1.5, re-planned on 2026-12-12; AI Notebook and Cloud Lab in
`docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md` (steps N1–N5 done: contract, mocks, S1 cards, S2 steps; notebook core; the notebook editor; side panels, kernel
states, RAM bar and "Open in JupyterLab"; the notebook assessment with fresh-kernel checks, on mocks). Contract:
`apps/web/contracts/labs.openapi.yaml` (REST) and `labs.ws.md` (WebSocket). Lab screens are English only
(text in `src/components/labs/copy.ts`).

## Layout

| Folder | What |
|---|---|
| `notebook/` | `.ipynb` v4 model (`nbformat.ts`, round trip keeps unknown fields), Jupyter message schemas (`messages.ts`), the editor's reducer (`model.ts`), output rules (`display.ts`, `ansi.ts`) and the D6 sanitiser (`sanitize.ts`) |
| `components/notebook/` | The AI Notebook editor: cells, one Monaco for the selected cell, outputs, Markdown with lazy KaTeX, autosave with `ifMatch`, the out-of-memory and crash cards, "Open in JupyterLab"; `NotebookSide.tsx` has the Datasets and Variables sections under the file tree |
| `transport/kernel.ts` | `KernelClient`: Jupyter messaging over the Jupyter Server, lab agent or mock wire; reconnect keeps the session |
| `mocks/kernel/` | Mock kernel (ipykernel's behaviour) running cells in Pyodide in a Web Worker; tests use `ScriptedExecutor` |
| `api/` | `types.gen.ts` (generated, do not edit), `schemas.ts` (zod for every response and event), `client.ts`, `endpoints.ts` (one function per endpoint), `queries.ts`, `mutations.ts` |
| `transport/` | Terminal transports: JupyterHub (terminado) and agent sockets with reconnect; `createTerminalTransport(grant)` picks one (`mock://` goes to the mock machine) |
| `mocks/events.ts` | Session events worked out from the mock database each second: state, resources, trainer message, idle warning, time warnings, auto-submit |
| `mocks/transport.ts` | `MockTransport`: terminals on the mock machine, one shell per terminal for the session |
| `mocks/` | MSW handlers for every endpoint, fixtures, in-memory state with a mock clock, presets, bad-network mode (`chaos.ts`), zip writer |
| `mocks/batch.ts` | The trainer's batch as the UI reference shows it: 30 students, live rows, results, requests, usage |
| `mocks/machine/` | The mock lab machine behind every mock session: filesystem with permissions, a bash subset, Linux commands, Docker, a k3s-like cluster, an AWS emulator with `aws` and `terraform` subsets (`cloud.ts`, `commands-cloud.ts`, `terraform.ts`), check evaluators, terminal line discipline |
| `components/common/` | Lab dialog, toast, maintenance strip, button styles, error boundary |
| `components/student/` | S1 Virtual Labs (`VirtualLabsHome`: assigned assessments, practice labs, launch dialogs) |
| `components/workspace/` | The lab itself: `SessionScreen` (route `/student/labs/sessions/[id]`), S2 `LaunchProgress`, S3 `Workspace` (top bar, `FilePanel`, xterm `LabTerminal`, Monaco `FileEditor`, status bar), Docker tabs (`YamlTab`, `ClusterTab`, `LogsTab`), Cloud tabs (`CloudTabs`), end cards |
| `components/assessment/` | S5 `AssessmentIntro`, S6 `TaskPanel` (the workspace runs in assessment mode), S7 `AssessmentResult` |
| `components/trainer/` | Screen 50 Lab board (`LabBoard`, route `/trainer/labs`): T1 `LiveTab` with the read-only `SpectateTerminal`, T2 `AssessmentsTab` and `Builder` (test-run sheet), T3 `ResultsView`, T4 `RequestsTab`, T5 `UsageTab` |
| `transport/spectate.ts` | The trainer's read-only view: no send path; unavailable unless read-only is confirmed |
| `components/dev/` | `MockDevPanel` |
| `lib/` | `env.ts` (`USE_MOCKS`, `LABS_V15`), India-time formatting, routes, `useNow` |
| `LabsProviders.tsx` | Wrap every lab route: React Query, mock start-up, dev panel, error boundary |

## Rules

- Screens call `labsApi` or the hooks, never `fetch`. Every response is parsed with zod; a mismatch throws `LabsContractError`.
  One exception: S1 also shows the portal's other labs (cloud, notebooks, cyber range) from the existing
  `/student/labs` API through `fetchApi` (decision 2); the contract's Linux and Docker cards replace the old ones there.
- `/student/labs` renders the v1.5 page only when `LABS_V15` is on (mocks, or `NEXT_PUBLIC_LABS_V15=true`);
  otherwise the old page (`components/labs/LegacyVirtualLabs.tsx`), which the screen 29 e2e covers.
- `AssessmentForStudent` is parsed strictly: a response carrying check or setup scripts is rejected.
- Components never read `NEXT_PUBLIC_USE_MOCKS`. Mock code is reached only through `@irep/labs-mock-layer`, which
  `next.config.ts` points at an empty stub unless the build has mocks on.
- Network failures (no answer at all) throw `LabsNetworkError`; HTTP errors throw `LabsApiError`. Screens show them differently.
- Never log terminal data. No keystroke analytics or recording.
- Never log notebook code or outputs.
- Notebook output never runs JavaScript (decision D6): HTML goes through `notebook/sanitize.ts`, SVG is shown as an
  image, script-driven outputs show a note. Do not add `dangerouslySetInnerHTML` for notebook content anywhere else.
- AI Notebook opens its notebook in the workspace, in practice and in its assessment (steps N3–N5). Cloud Lab adds the
  Console, Credentials and Cost tabs and Reset cloud to the workspace (step C2, `CloudTabs.tsx`); its assessment
  (per-task "Check task") and `cloud-*` presets are step C3. The `nb_*` and `aws_*` checks run in the mocks.

## Working with it

```bash
NEXT_PUBLIC_USE_MOCKS=true pnpm dev      # mocks on; pick a preset in the "Lab mocks" panel or add ?mock=<id>
                                         # bad network: tick it in the panel, or ?chaos=1&chaosSeed=<n> (same seed, same drops)
pnpm test:unit                           # contract, mock and preset tests
pnpm run labs:types                      # after changing the contract (CI fails if stale)
pnpm build && node scripts/labs-bundle-check.mjs
pnpm exec playwright test -c playwright.labs-api.config.ts   # the v1.5 screens on the real API (mocks off), @L40–@L43
```

Changing the contract: edit the YAML, run `pnpm run labs:types`, update `schemas.ts` (the compile-time test in
`api/contract-types.test.ts` fails until they agree), add or update the mock handler (`mocks/handlers.test.ts`
fails for a missing one), and give every new error code a preset (`mocks/presets.test.ts`).

The mock machine: files, users, services, containers and pods are real state, so a student's work in the terminal
changes what the file tree, the cluster view and the assessment checks see. It understands a subset of bash
(no loops, conditions or functions; full-screen tools such as `vim` print a hint). The real checker service runs
the same check types inside the lab; `mocks/machine/machine.test.ts` (and `cloud.test.ts` for the `aws_*` checks)
shows each one failing before the work and passing after it.
