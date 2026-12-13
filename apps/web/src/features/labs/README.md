# Virtual Labs frontend (Linux Sandbox, Docker & Kubernetes)

Plan: IREP Labs Frontend Implementation Plan v1.5, re-planned on 2026-12-12. Contract:
`apps/web/contracts/labs.openapi.yaml` (REST) and `labs.ws.md` (WebSocket). Lab screens are English only
(text in `src/components/labs/copy.ts`).

## Layout

| Folder | What |
|---|---|
| `api/` | `types.gen.ts` (generated, do not edit), `schemas.ts` (zod for every response and event), `client.ts`, `endpoints.ts` (one function per endpoint), `queries.ts`, `mutations.ts` |
| `transport/` | Terminal transports: JupyterHub (terminado) and agent sockets with reconnect; `createTerminalTransport(grant)` picks one (`mock://` goes to the mock machine) |
| `mocks/events.ts` | Session events worked out from the mock database each second: state, resources, trainer message, idle warning, time warnings, auto-submit |
| `mocks/transport.ts` | `MockTransport`: terminals on the mock machine, one shell per terminal for the session |
| `mocks/` | MSW handlers for every endpoint, fixtures, in-memory state with a mock clock, presets, bad-network mode (`chaos.ts`), zip writer |
| `mocks/batch.ts` | The trainer's batch as the UI reference shows it: 30 students, live rows, results, requests, usage |
| `mocks/machine/` | The mock lab machine behind every mock session: filesystem with permissions, a bash subset, Linux commands, Docker, a k3s-like cluster, check evaluators, terminal line discipline |
| `components/common/` | Lab dialog, toast, maintenance strip, button styles, error boundary |
| `components/student/` | S1 Virtual Labs (`VirtualLabsHome`: assigned assessments, practice labs, launch dialogs) |
| `components/workspace/` | The lab itself: `SessionScreen` (route `/student/labs/sessions/[id]`), S2 `LaunchProgress`, S3 `Workspace` (top bar, `FilePanel`, xterm `LabTerminal`, Monaco `FileEditor`, status bar), end cards |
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

## Working with it

```bash
NEXT_PUBLIC_USE_MOCKS=true pnpm dev      # mocks on; pick a preset in the "Lab mocks" panel or add ?mock=<id>
                                         # bad network: tick it in the panel, or ?chaos=1&chaosSeed=<n> (same seed, same drops)
pnpm test:unit                           # contract, mock and preset tests
pnpm run labs:types                      # after changing the contract (CI fails if stale)
pnpm build && node scripts/labs-bundle-check.mjs
```

Changing the contract: edit the YAML, run `pnpm run labs:types`, update `schemas.ts` (the compile-time test in
`api/contract-types.test.ts` fails until they agree), add or update the mock handler (`mocks/handlers.test.ts`
fails for a missing one), and give every new error code a preset (`mocks/presets.test.ts`).

The mock machine: files, users, services, containers and pods are real state, so a student's work in the terminal
changes what the file tree, the cluster view and the assessment checks see. It understands a subset of bash
(no loops, conditions or functions; full-screen tools such as `vim` print a hint). The real checker service runs
the same check types inside the lab; `mocks/machine/machine.test.ts` shows each one failing before the work and
passing after it.
