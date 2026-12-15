# Virtual Labs UI: implementation plan (design pass)

Source of truth for look, flow and behaviour: `IREP Virtual Labs UI.pdf` (14 pages, 2026-12-12). This plan
continues the v1.5 frontend plan (`LABS_FRONTEND_PLAN.md`) and replaces its remaining steps (M1–M10). Steps 1
(contract and scaffolding) and 2 (mock lab machine) are done; see `apps/web/src/features/labs/README.md`.

"Exact design" means the screens match the reference in layout, text, states, colours (through our tokens) and
behaviour. The pink page background in the PDF is the artboard, not the app: screens keep `bg-canvas`.

## 1. Screen map

| # | Reference page | Route | Who |
|---|---|---|---|
| S1 | p2 Virtual Labs | `/student/labs` | student |
| S2 | p3 Launch progress | `/student/labs/sessions/[id]` while not `running` | student |
| S3 | p4 / p5 Practice workspace (Linux / Docker & K8s) | `/student/labs/sessions/[id]` when `running` | student |
| S4 | p6 States and dialogs | overlays on S2, S3, S6 | student |
| S5 | p7 Assessment intro | `/student/labs/assessments/[id]` before start | student |
| S6 | p8 Assessment workspace | `/student/labs/assessments/[id]` in progress | student |
| S7 | p9 Result | `/student/labs/assessments/[id]/result` | student |
| T1 | p10 Lab board: Live sessions | `/trainer/labs` (tab `live`) | trainer |
| T2 | p11 Lab board: Assessments + builder | `/trainer/labs?tab=assessments`, `…&edit=<id|new>` | trainer |
| T3 | p12 Results | `/trainer/labs?tab=assessments&results=<id>` | trainer |
| T4 | p13 Access requests | `/trainer/labs?tab=requests` | trainer |
| T5 | p14 Usage | `/trainer/labs?tab=usage` | trainer |

The tab and panel live in the URL, so Back, reload and links from notifications work. The flow map (p1) is the
navigation test: every arrow on it is one Playwright step (section 7).

## 2. Design conflicts and decisions (decided 2026-12-12: all four recommendations accepted)

1. **Monthly vs weekly time.** p2 shows "This month: Lab time 689 of 3600 min" and p3 "lab time left 2,911 min"
   (3600 − 689), which is a monthly limit. Agreed rule: the only limit is 240 min a week, and "This month" is a
   display total. p6 and p14 use the weekly limit. **Recommendation:** p2 header "This month: 689 min of lab time
   · This week: 78 of 240 min"; p3 step text "Semester 5 · 162 min left this week".
2. **Other labs on `/student/labs`.** The current page also lists the browser labs (SQL, Python and others from
   the older labs API). The reference shows only Linux, Docker & K8s and Cyber Range, with filter chips that
   imply more cards. **Recommendation:** keep every existing lab card in the "Practise anytime" grid, redrawn in
   the new card design and filtered by the same chips. Linux and Docker & K8s come from the v1.5 contract; the
   others come from the existing API unchanged.
3. **What happens to the current `/trainer/labs` content** (browser-lab sessions, exercise pass rates). The
   reference has exactly four tabs. **Recommendation:** browser-lab sessions become rows in Live sessions (Lab
   column "SQL Lab" and so on, "View" stays the existing spectate link); exercise pass rates move under Usage.
   No fifth tab.
4. **Viewing a practice lab.** p10 shows "View" for Rahul P, who is practising. Privacy decision 4 (live viewing
   of minors) is still open with the client. **Until it is settled:** in an assessment or a class session, View
   opens the read-only view at once; in practice, the button reads "Ask to view" and sends a view request that
   the student accepts (contract already has it).

## 3. Contract additions (one PR, before S1)

All additive. Each one gets a zod schema, a mock handler, a preset where it adds an error or state, and a
backend issue. Names follow the existing contract.

| Need on screen | Addition |
|---|---|
| p2 filter chips | `PracticeEnv.tracks: string[]` |
| p2 Cyber Range card, p6 "Ask trainer for more time" | `GET /me/lab-requests`, `POST /me/lab-requests {type, reason, extraMin?}` (notify trainer via outbox; 409 if one is pending) |
| p3 right card | `PracticeEnv.spec {os, vcpu, memMb, homeLimitMb, diskLimitMb, sessionMaxMin, idleStopAfterMin}` |
| p3 steps | `LabSession.server` ("Chennai-1"), `LabSession.queueWaitedSec`, `LabSession.homeRestoreMb`; stages come from the existing WS `progress` event |
| p3 "Notify me when ready" | `POST /lab-sessions/{id}/notify-when-ready` (portal notification, outbox, idempotent) |
| p6 idle warning | WS `{t:'idle_warning', idleMin, stopsAt}` at 15 min idle; any keystroke or `POST /lab-sessions/{id}/keepalive` clears it |
| p6 "You stopped it at 3:40 PM after 1 h 12 min" | `LabSession.endedAt`; "stopped by trainer" quote in `LabSession.endNote` |
| p6 maintenance banner | `GET /labs/status → {maintenance?: {until, message}}`, polled every 60 s on lab pages |
| p2 assigned cards | list items gain `submittedAt`, `tasksPassed`, `tasksTotal`, `hasFeedback` |
| p7 "AI & DS · Sem 5 Batch", "one attempt" | `AssessmentForStudent.batchName`, `attemptsAllowed` |
| p8 "Passed in last check" after reload | `AssessmentForStudent.lastCheck: TaskResult[]` |
| p9 "46 of 60 min used", feedback author and time | `SubmissionResult.minutesUsed`, `feedbackBy`, `feedbackAt` |
| p10 "+15 min for all" | none: the existing broadcast already takes `addMinutes` |
| p11 task 1 "user=ravi home=/home/ravi" | `user_exists` gains optional `home` param |
| p12 "Remind" | `POST /trainer/assessments/{id}/remind {studentIds}` |
| p12 task names in pass-rate bars | joined from `AssessmentDef.tasks` (no change) |
| p13 card details | `LabRequest.meta {vcpu?, memGb?, durationMin?, weeklyUsedMin?, weeklyLimitMin?, rulesSigned?, parentCoSigned?, minor?}`, `decidedAt`, `extraMin`; PATCH body gains `extraMin` |
| p13 "Approve selected" | client sends one PATCH per card (each with its own validity); no bulk endpoint |
| p14 tiles and chart | `BatchUsage.monthHours`, `peak {count, date}`, `launches`; `perDay[] {date, linuxHours, dockerHours}`; `byStudent[].weeklyUsedMin`, `weeklyLimitMin`, `requestOpen` |

Computed on the client, not added: filter counts on p10, the four tiles on p12, the "Task 4 was hard" note,
CSV export, "Decided this week" counts.

## 4. Mock data and machine changes (so the mock reproduces the reference)

- **Reference data** (done in step 3). The default mock data is the reference's: Priya R, Arun Kumar, the
  "AI & DS · Sem 5 Batch" of 30 (Karthik V, Divya M, Rahul P, Vignesh A with "Lab server lost", Yamini L,
  Sneha T at 240 of 240, and 23 more), the three assigned assessments, the results on p12, the requests on p13
  and the usage on p14 (`mocks/batch.ts`, `mocks/fixtures.ts`). The preset `assessment-in-progress` is the
  moment of p8 and p10: Priya 38 min into "Deploy and expose a web app", 2 of 4 passed, 2 checks left, 24 live
  sessions. `mocks/design.test.ts` checks every number.
- **Where the reference disagrees with itself**, the mock keeps what is drawn and computes the rest:
  - p11 says 9 of 30 submitted with an average of 41, while p12 (same assessment) says 24 of 30 and 38. The mock
    follows p12; the list shows the counts its results give.
  - p12's pass-rate bars (96, 88, 54, 38 %) give an average of about 32, not 38. The bars are kept, so the
    average tile shows the computed value.
  - p2 says "5 tasks" for "Users, groups and permissions", while the builder (p11) shows 4 tasks worth 50 points.
    The mock uses the builder's 4 tasks.
  - The dates are not one calendar (13 Dec 2026 is a Sunday, not a Saturday). Dates come from the mock clock;
    the window "Today 10 AM – 5 PM" is used when the clock is inside it.
- **Practice homes:** Linux gets `projects/backup.sh`, `projects/users.csv`, `practice.sh`, `notes.md`, `.bashrc`;
  Docker & K8s gets `shop-app/{Dockerfile, app.py, requirements.txt}`, `k8s/{deploy.yaml, service.yaml}`,
  `notes.md`. Hostnames are `irep-linux` and `irep-k8s`.
- **Machine additions**, so every command on p4, p5, p8 and p10 gives the shown output:
  - `cat /etc/os-release | head -2`
  - `practice.sh` prints the backup lines
  - `systemctl status cron --no-pager` with coloured "active (running)"
  - `docker build` in BuildKit style ("[+] Building 8.2s (9/9) FINISHED")
  - an image built from `shop-app` answers `GET /health` with `{"status": "ok"}` on its `EXPOSE`d port
  - `kubectl apply -f <directory>`
  - `kubectl get svc` shows the `kubernetes` ClusterIP service
  - `sudo -l -U <user>` reads `/etc/sudoers.d/*`, for the p11 task 4 script
  - `user_exists` checks `home`
  - also added while doing this: `$(...)` command substitution, `date +FORMAT`, `tar`, `du`, `cut`, `tee`,
    `find`, `ls -d`, setgid and sticky bits in `ls -l`, and sudo following `/etc/sudoers.d` rules
  - the reference's transcripts are tests (`mocks/machine/machine.test.ts`, "UI reference transcripts")

## 5. Screen specifications

Shared: `labsCopy` holds all text (English only, per CLAUDE.md rule 9). Lucide icons. Kit components from
`components/ui`. Status chips: `chip-blue` (kind), `chip-green` (Open now, Ready, Running, Submitted),
`chip-amber` (Track access, Extra lab time), `chip-red` (Cybersecurity, Lab server lost, Cyber Range), violet
(`bg-violet-soft text-violet`) for Assessment and Graded. The primary action is `bg-action` (green); Stop and
Stop lab are `bg-danger`; secondary buttons are outlined `border-brand text-brand`.

### S1 Virtual Labs (p2)
- Header: title, plus the right-aligned time line (decision 1).
- **Assigned by your trainer**, with a red count badge of open plus in-progress assessments. Three cards per row,
  scrolling horizontally on small screens. Card by state:

  | State | Chip | Body line | Button |
  |---|---|---|---|
  | open | "Open now" (green) | "Closes today, 5:00 PM" (amber when today) | Start assessment (action). The card gets an `action` border |
  | in_progress | "In progress" | "38 min left" | Continue |
  | upcoming | "Upcoming" (grey) | "Opens Sat 13 Dec, 10:00 AM" | "Not open yet" (disabled) |
  | interrupted | "Lab server lost" (red) | "Your trainer will give a retry or grade your last check." | none |
  | graded | "Graded · 42 / 50" (violet) | "Submitted 29 Nov · 4 of 5 tasks passed · trainer feedback added" | View result (outlined) |
  | missed | "Missed" | "Closed 29 Nov" | none |

- **Practise anytime**: the intro line, filter chips ("All labs" plus tracks), then cards with an icon tile, title,
  summary, a semester chip, a status chip, and a footer.
  - Footer left: "Home folder 0.4 / 2 GB"; "Last used: today" when used today; "Running now" when
    `activeSessionId` is set.
  - Footer button: Launch (play icon); Open when running; Request (lock icon) for request-only labs, turning into
    "Requested" while pending.
- Launch while another lab runs: the 409 `PRACTICE_RUNNING` dialog "Stop it and launch this one". Launch at the
  weekly limit: the "Weekly lab time used up" card (S4).

### S2 Launch progress (p3)
- Back link "← Virtual Labs". Left card: "Starting Linux Sandbox", sub line, five steps.
  - Steps: Checking access, Waiting in queue, Starting your machine, Loading your home folder, Ready.
  - Step marks: done = green tick in `success-soft`; current = blue spinner ring with a blue title; next = grey
    ring.
  - Each step has a detail line from the session and the `progress` events: "Waited 18 s · Saturday labs are
    busy", "Ubuntu 24.04 on lab server Chennai-1", "0.4 GB saved from last time".
- Footer: Cancel (stops the session, back to S1), "Notify me when ready" (becomes "We'll notify you"),
  "Open lab (when ready)" (disabled until `running`; then it reads "Open lab").
- When the lab becomes ready, the page turns into S3 if the tab is visible; otherwise it shows Ready, and the
  notification links straight to S3.
- Right card "Your Linux Sandbox" lists System, Size, Home folder, Session, Idle stop from `spec`, then the
  reset note.
- Queue position over 1: the "You are #12 in the queue · about 3 min." strip (S4).

### S3 Practice workspace (p4, p5)
- Full-height page. The app sidebar becomes the icon rail (AppShell's `compact` mode, forced for this route).
- **Top bar**:
  - Line 1: "← Virtual Labs", the title, "Running" chip, "Practice · anytime, no tasks" chip.
  - Line 2: "Stops at 3:39 PM · 1 h 52 min left · idle stop after 20 min"; a resource pill (CPU %, RAM used /
    limit, Disk used / limit) from the WS `resources` event; Extend +30 min (hidden when `!canExtend`); Reset
    machine (confirm dialog); Stop (red, confirm).
- **File panel** (`term-chrome`): "HOME · ~/" with New file (+) and Upload icons; a tree with folders first and
  dotfiles dimmed; the open file highlighted; foot note ("Saved on the lab server and backed up nightly" for Linux,
  the reset note for Docker); "Download all (.zip)".
  - Drag-and-drop upload. Linking a local folder only where the browser supports it (Chrome and Edge); other
    browsers get upload and download only.
- **Tab strip**: Terminal 1, Terminal 2 …; open files (Monaco, lazy-loaded); "+" menu (new terminal, open
  file). For Docker & K8s a divider, then the fixed tabs YAML, Cluster, Logs.
- **Status bar**: green dot, "Connected · 42 ms · Ubuntu 24.04 · 1 vCPU · 512 MB" (latency from transport
  pings), and the key hints on the right.

### S4 States and dialogs (p6)
Each one is a component driven by the session events hook, so S3 and S6 behave the same.

| Trigger | UI |
|---|---|
| `idle_warning` | Modal "Still there?" with a live mm:ss countdown to `stopsAt`; buttons Stop now and I'm here (keepalive) |
| `state` stopped, `endReason` user_stop, idle or max_age | Card "Your lab has stopped" with time and duration from `endedAt` and `startedAt`, and home size; Download files, Virtual Labs, Start again |
| `endReason` trainer_stop | Card "Arun Kumar stopped your lab" with the quoted `endNote`; Back to Virtual Labs |
| socket drop | Amber strip over the terminal: "Reconnecting… your work is safe. Try 3 of 8." (backoff 1, 2, 4 … 30 s, 8 tries, then "Can't reach your lab" with Retry) |
| 429 or `quota` | Card "Weekly lab time used up" with used, limit and reset time; "Ask trainer for more time" posts an `extra_time` request, then reads "Request sent" |
| `trainer_message`, `broadcast` | Toast with the blue trainer name and a close button; it stays until closed |
| `/labs/status` maintenance | Red strip "Labs are under maintenance until 2:00 PM. Everything else in the portal works." Launch is disabled |
| `queued` | Strip "You are #12 in the queue · about 3 min. We'll notify you." |
| Assessment: Submit pressed | Modal "Submit for grading?" naming any task not checked or failing; Keep working and Submit now |
| `auto_submit_warning` 300 | Amber strip "5 minutes left. Your work is submitted automatically at 0:00." |
| `auto_submit_warning` 60 | Red strip "1 minute left."; the timer pill turns red |
| checks used up | Grey strip "No checks left. You can still work and submit." |
| `submitted` with `auto` | Card "Time is up. Your work was submitted." "Graded on the lab as it was at 3:55 PM: **20 of 50**." See result |

### S5 Assessment intro (p7)
- Chips Assessment (violet), kind (blue), "Open until 5:00 PM today" (green). Title, "Set by … · batch". The
  brief as Markdown. "Tasks · 50 points" as rows with points on the right; inline code in mono.
- Right card "Before you start": the five rules, with bold values from the data (time limit, checks, attempts).
- Amber late-start note, shown only when `closesAt − now < timeLimit + 60 min`: "Closes at 5:00 PM. Start before
  4:00 PM to get the full hour." When less than the full time remains, the button text changes to
  "Start assessment · 42 min".
- The button calls start, with an idempotency key, and goes to S2 with assessment wording, then to S6.

### S6 Assessment workspace (p8)
- Top bar: Assessment chip, title, "Docker & Kubernetes · k3s v1.37", the timer pill (amber; red at 1 min or
  less) counting to `deadlineAt` using `serverNow` skew, "Work saves automatically", Submit for grading.
- Left panel (fixed width, scrolls):
  - "Set by …" line and the brief.
  - Task cards. pass = green tick and "Passed in last check"; fail = red cross on `danger-faint` with "Not yet:
    <message>"; not checked = grey ring and "Not checked yet"; error = amber "Could not check: your trainer has
    been told".
  - The grading note.
  - Footer: "Checks left: **2 of 3**" and "Check my work" (outlined; disabled while running and at 0).
- Right: the S3 terminal area without upload or download (transfer is off in assessments). Tabs are Terminal 1,
  +, then Files (read-only tree and editor), YAML, Cluster, Logs. Status bar shows resources.

### S7 Result (p9)
- Header card: the score ring (SVG, `action` stroke on a `line` track; the score in kpi text and "of 50"), Graded
  chip, title, "Submitted by you at 3:12 PM · 46 of 60 min used · 3 of 4 tasks passed" ("auto-submitted" when
  auto).
- Actions: "Practise in a free lab" (starts practice of the same kind) and "Back to Virtual Labs".
- Tasks card: one row per task with a tick or cross and "10 / 10"; a failed row is red-tinted with the check
  message. Trainer feedback card only when there is feedback: the text, then "Arun Kumar · today 4:30 PM".
  Inline `code` is rendered.

### T1 Live sessions (p10)
- Page title, batch select (right). Tabs: "Live sessions · 24", Assessments, "Access requests" with a red count,
  Usage.
- Filter chips with counts: All, In assessment, Practice, "Idle 15+ min" (amber). Right side: "+15 min for all"
  (confirm, extend-all) and "Message all" (opens the broadcast box).
- Table: Student (with "Selected" under the name), Lab, Doing, Idle, Left, Actions.

  | Doing | Idle and Left | Action |
  |---|---|---|
  | Assessment chip + "2 / 4 tasks" | Idle in amber at 15 min or more | View |
  | Submitted chip + "50 / 50" | — — | Result (opens T3 on that student) |
  | Practice chip | minutes | View, or "Ask to view" (decision 4) |
  | "Lab server lost" chip | — — | Give retry (dialog: Retry or Grade last check, with the attempt id) |

- **Side panel** when a row is selected:
  - Header: name, "Deploy and expose a web app · 38 min left", "View only" chip.
  - The read-only terminal (spectate transport; it has no input path at all).
  - "Message to Priya" textarea; +15 min, Stop lab (red, confirm with an optional note), Send.
  - Foot: "Live view only. Nothing is recorded."
  - If the read-only stream fails: "Live view unavailable" with no fallback to a writable terminal.
- Refreshes every 10 s, and on focus.

### T2 Assessments and builder (p11)
- Table: Assessment (title, plus "4 tasks · 50 pts · 60 min" under it), Environment, Window (relative: "Today
  10 AM – 5 PM"), Submitted "9 / 30", Average "41 / 50", Status chip (Open green, Scheduled blue, Closed grey,
  Draft grey outline), Actions (Results for open or closed; Edit for draft or scheduled).
- "New lab assessment" (and Edit) card below the table, two columns.
  - Left: Title; Environment as two radio tiles; Opens and Closes (date-time); Time limit; Checks before submit;
    Brief for students; "Setup before the student starts (optional)" in mono.
  - Right: "Tasks and automatic checks · 50 pts" (sum) with "+ Add task".
    - A collapsed task shows "1. Create user `ravi` with home folder", its points, and "Check: User exists" plus
      param chips `user=ravi home=/home/ravi`.
    - The expanded (focused) task has a blue border, a "Check type" select from `/assessment-check-templates`,
      the param fields (or a mono script box for "Custom script (pass = exit 0)"), and "Message shown when it
      fails".
- Header buttons: "Test it in a lab" (starts the preview session in a side sheet with a terminal and "Run all
  checks"), Save draft, Publish to batch.
  - Publish confirms with "Students see it under Assigned from <opens>". If no test run has passed, the dialog
    warns first.
- Validation: points over 0; closes after opens; time limit no longer than the window; each check's required
  params present.

### T3 Results (p12)
- "← All assessments", "<title> · Results", Export CSV (client-side: student, score, one column per task,
  submitted, auto).
- Four tiles: Submitted "24 of 30", Average score "38 of 50", "Auto-submitted (time up)" 3, Not started 6 (amber
  when over 0).
- "Pass rate by task": bars coloured `success` at 70% or more, `warning` from 40 to 69%, `danger` below 40%. The
  note "Task N was hard for most of the batch. Worth covering in the next class." appears for the lowest task
  when it is under 50%.
- "By student": Score, Tasks (✓/✕ per task), Submitted ("3:55 PM · auto" in amber), Action.
  - Feedback: opens the inline form under the table.
  - Give retry: shown for auto-submitted and interrupted attempts.
  - Remind: not started, and the window is open.
- Inline form "Feedback for Priya R": Message; "Change score [35] / 50 (reason needed)". A reason field appears
  when the score changes and is required. Save feedback.

### T4 Access requests (p13)
- Intro line and "Approve selected (n)". Cards: checkbox, name, type chip (Multi-node cluster blue, Extra lab time
  amber, Cyber Range red), the quoted reason, and a meta line built from `meta`.
- Per type, a select on the right:
  - Valid until: End of today, Tomorrow, 7 days, or a fixed date for a dated event ("Sat 13 Dec only").
  - Add: +60, +120 or +240 min this week.
- Deny (optional note) and Approve. After a decision the card leaves with a toast.
- Foot: "Decided this week: 7 approved · 1 denied · View history", where history is the same list filtered to
  decided.

### T5 Usage (p14)
- Tiles: Lab hours this month, Average per student, "Most at once (Sat)", Failed launches "4" plus a small
  "0.6%".
- "Lab hours by day · last 7 days": a Recharts stacked bar (Linux `brand`, Docker & K8s `action`), totals on top,
  the busiest day's label bold, and the legend top right.
- "Weekly time by student": Used and Limit columns. Used is red at or over the limit, with "· request open";
  amber at 0. Foot note about At-Risk Students.

## 6. Build order (replaces the remaining v1.5 steps)

Each step ends with the full check list: vitest, `tsc --noEmit`, eslint, the UI codemod, `pnpm build`, the bundle
check, and that step's Playwright specs.

| Step | Scope | Done when |
|---|---|---|
| 3 (done) | Contract additions (section 3); mock data and machine changes (section 4); `assessment-in-progress` preset | Contract tests and handler coverage pass for every new path; the machine reproduces every terminal transcript in the PDF (a test per page) |
| 4 (code done; visual pass done 2026-12-13) | S1 Virtual Labs, plus S4 pieces it uses (weekly limit card, maintenance strip, running dialog) | p2 matches the reference; all card states covered by presets. Built in `features/labs/components/student` behind `LABS_V15` (off: the old page, `components/labs/LegacyVirtualLabs.tsx`); component tests in `VirtualLabsHome.test.tsx`. Not yet compared with p2 on screen (section 7). One deliberate difference: dialog eyebrows are sentence case, because the UI standard forbids uppercase |
| 5 (code done; visual pass done 2026-12-13) | S2 Launch progress, plus queue strip, notify me, cancel | p3 matches; queue, slow and failed-launch presets |
| 6 (code done; visual pass done 2026-12-13) | Terminal: xterm with the mock transport (TerminalSession, with chaos), the JupyterHub transport, reconnect strip | Typing p4's commands gives p4's output; drop and reconnect in bad-network mode |
| 7 (code done; visual pass done 2026-12-13) | S3 workspace shell: top bar, file panel, tabs, Monaco editor, status bar, upload and download, folder link (Chrome and Edge only) | p4 matches; the workspace route stays in the bundle budget |
| 8 (code done; visual pass done 2026-12-13) | Docker & K8s tools: YAML tab (monaco-yaml + validate), Cluster tab (React Flow), Logs tab | p5 matches |
| 9 (code done; visual pass done 2026-12-13) | S4 remaining practice states (idle, stopped, trainer stop, trainer message) | Every p6 practice card reachable from a preset |
| 10 (code done; visual pass done 2026-12-13) | S5 intro, S6 assessment workspace, submit dialogs and timers, S7 result | p7–p9 match; the time-up path auto-submits in the mock clock |
| 11 (code done; visual pass done 2026-12-13) | T1 Live sessions with the spectate panel, message, extend, stop, retry, +15 for all, message all | p10 matches; spectate has no input path (test) |
| 12 (code done; visual pass done 2026-12-13) | T2 assessments list, builder, test run, publish | p11 matches; a test-run check result comes from the mock machine |
| 13 (code done; visual pass done 2026-12-13) | T3 results, feedback and score change, retry, remind, CSV | p12 matches |
| 14 (code done; visual pass done 2026-12-13; API done, L40–L43 active) | T4 access requests, T5 usage; retire the old `/trainer/labs` content (decision 3) | p13 and p14 match; L40–L43 move to `active` where both ends exist; docs and README screen table updated |

Steps 5–7 notes (2026-12-12): route `/student/labs/sessions/[id]` (`components/workspace/SessionScreen`) polls the
session (1 s starting, 5 s running) instead of the events socket for now; `POST /lab-sessions/{id}/terminals`
gained an optional `terminalId` to reattach after a reload; AppShell has a `workspace` mode (icon rail, tight
padding).

Steps 7–10 notes (2026-12-13): the session screens listen to the events socket (`transport/events.ts`,
`lib/useSessionEvents.ts`; the session carries `eventsTicket`) and poll only while it is down; in mocks the events come
from `mocks/events.ts`. Linking a local folder (`FolderLink`, Chrome and Edge) syncs both ways every 10 s, using the
`/changes` hashes so files do not bounce back. The YAML tab validates on the server and, since 2026-12-13, has Kubernetes
completion, hover and schema hints (monaco-yaml with a compact lab schema, `workspace/k8sSchema.ts`; `yamlLanguage.ts`
is imported when the editor mounts and starts the bundled YAML worker itself, because Monaco 0.55 takes the worker in
`createWebWorker({ worker })` and monaco-yaml's worker manager does not pass one). Routes:
`/student/labs/assessments/[id]` (S5) and `/student/labs/assessments/[id]/result` (S7); S6 is the session route in
assessment mode.

Steps 11–14 notes (2026-12-13): `/trainer/labs` shows the v1.5 board (`components/trainer/LabBoard`) when
`LABS_V15` is on, otherwise `components/labs/LegacyLabBoard.tsx` (the old page, unchanged). Tab, batch, results,
student and builder state live in the URL (`?tab=`, `batch=`, `results=`, `student=`, `edit=`). The old content is
not lost: other portal lab sessions sit under Live sessions and the browser-lab exercise table under Usage
(decision 3). The live view is read-only by construction: `SpectateTransport` has no send method, the agent view
sends only its hello and needs `ready.readOnly === true`, and the Jupyter view sends nothing and gives up if no
output comes within 10 s (`transport/spectate.test.ts`). Practice labs are viewed only after the student accepts
(decision 4). The builder treats a check parameter whose label says "(optional)" as optional. Publishing warns when
no test run has passed since the last save. The board runs on the real API since API slice 7 (L40–L43 active). `/trainer/labs` was 186.6 KB of the 200 KB budget then (82.2 KB of 120 KB since 2026-12-15, measured without Next's own router); the Usage chart (Recharts) is
loaded only when its tab opens.

API slice 1 (2026-12-13): `apps/api/routers/labs_v15.py` (views in `services/labs_portal.py`) serves the contract
at `/api/v1/labs` for what S1 and S5 read: `GET /me/practice-envs`, `/me/lab-usage` (weekly practice minutes from
`lab_sessions`, reset Monday 06:00, limit `LAB_WEEKLY_PRACTICE_MIN`), `/status` (`LABS_MAINTENANCE_UNTIL` and
`_MESSAGE`), `/me/lab-requests` (Cyber Range rows of the L08 queue for now), `/lab-sessions/active`,
`/me/assessments` and `/assessments/{id}`. Errors use the contract's `Error` shape. `tests/test_labs_v15_s1.py`
checks every response against the contract's schemas (`tests/labs_contract.py`).

API slice 2 (2026-12-13, M2): the practice session lifecycle. `POST /lab-sessions` (Idempotency-Key; refusals
`LABS_UNAVAILABLE` 503, `NOT_ENTITLED` and `QUOTA_EXHAUSTED` 403, `RATE_LIMITED` 429 after 5 starts a minute,
`PRACTICE_RUNNING` 409 unless `stopActive`), `GET` and `DELETE /lab-sessions/{id}`, keepalive, extend (+30 min,
once), reset (practice only) and notify-when-ready. The lab-agent is called after commit through outbox events
`labs.start`, `labs.stop`, `labs.reset` and `labs.notify_ready` (idempotent handlers in `services/labs_portal.py`).
Idle (20 min without a keepalive) and max age are applied when the session is read; stopping writes one
`lab_minutes` usage row (L36). Tests: `tests/test_labs_v15_sessions.py`.

API slice 3 (2026-12-13, M3): terminals. A running lab comes with "Terminal 1"; `POST /lab-sessions/{id}/terminals`
opens another or re-grants one (`terminalId`), `DELETE …/terminals/{tid}` closes it. The grant carries a one-minute
ticket (its own signing key, so it never passes as an access token) that goes in the hello frame, never the URL.
With the fake agent the API serves the agent socket itself (`/api/v1/labs/fake-agent/terminal`, labs.ws.md §2;
refused unless `LAB_ADAPTER=fake`): a line-editing shell over the practice home (`services/lab_agent_fake/shell.py`:
ls, cd, cat, echo with redirects, mkdir, touch, rm, chains with `;` and `&&`; never leaves the home folder). The
real agent (§11) will serve its own socket and the API will only issue grants. Checked in a browser against the real
API (mocks off): launch, Terminal 1 connects, typed commands run, latency badge works. Still missing on the real API:
the file tree and editor (M4) and the session events socket. Tests: `tests/test_labs_v15_terminals.py`.

API slice 4 (2026-12-13, M4): the home folder. `tree`, `files` (read and save, 1 MB, 413 `FILE_TOO_LARGE`;
507 `HOME_QUOTA_FULL` past 2 GB), `upload` (10 MB, 409 `CONFLICT` on a clash), `upload-batch` (100 MB and 2,000
files; `onClash` skip by default, replace or keep_both as "name (2).ext"; a `..` segment becomes `_`, as in the
mock), `download`, `download-file`, `download-folder` (zips, empty folders kept), `download-links` and
`/me/home-folder/download-links` (60-second signed URL `GET /api/v1/labs/downloads/{token}`, its own key; redeeming
checks the session again, so a stopped lab or an assessment gets nothing), `changes?since` (sha256 per file; mtimes
are fixed-width UTC so the browser's string compare works; terminal writes count) and `/me/home-folder/download`
(the saved practice home, no lab running). Every path is home-relative; leaving the home folder is 404 `NOT_FOUND`.
Assessments keep the tree and editor but refuse every transfer (403 `TRANSFER_DISABLED_IN_ASSESSMENT`). The fake
keeps bytes that are not UTF-8 (surrogateescape) and keeps mtimes with the saved home. Tests:
`tests/test_labs_v15_files.py`.

API slice 5 (2026-12-13, M6): lab assessments. `POST /assessments/{id}/start` (Idempotency-Key; a fresh home plus
the trainer's setup script; deadline `min(start + time limit, closes_at)` set by the server, rule 2; Continue returns
the running lab; 409 `PRACTICE_RUNNING` unless `stopActive`, `ASSESSMENT_NOT_OPEN`, `ASSESSMENT_CLOSED`,
`ALREADY_SUBMITTED`, `ATTEMPT_INTERRUPTED`; never blocked by the weekly limit), `self-check` (429
`SELF_CHECKS_EXHAUSTED`; the last check comes back as `lastCheck`), `submit` (graded at once from the lab's state;
the lab stops with `endReason: submitted`) and `my-result`. At the deadline the attempt is submitted automatically
(`auto: true`, `endReason: time_up`): on any read, by the development dispatcher's tick (`outbox.on_tick`) and by
Celery beat `irep.labs.auto_submit` every minute. A lost machine interrupts the attempt (rule 3: nothing graded,
`endReason: host_lost`, the trainer is notified, audited); a trainer's retry (`resolution = retry`, set by M8) opens
it again with fresh full time. Students see the trainer's fail message, never the check; a broken check is
`error` with a neutral note. Assessment minutes go to the ledger as `lab_minutes_assessment` (rule 4). The fake
agent evaluates all 16 check types on its state (`services/lab_agent_fake/checks.py`; `script` checks use a small
allow-listed interpreter, never a shell) and gained `chmod`. The session view now also stops a running lab whose
machine is gone (`host_lost`, D6). Tests: `tests/test_labs_v15_assessments.py`.

API slice 6 (2026-12-13, M5 and the M6 gaps): the fake machine gained a system and a cluster
(`services/lab_agent_fake/system.py`, `cluster.py`): users and groups (`useradd`, `usermod -aG`, `id`, `getent`),
`sudo`, `apt`, `systemctl`, owners and modes outside home (`/srv`, `/etc`, with permission checks), and on Docker &
K8s labs `docker`, `kubectl`, `kind` and `helm` over an in-memory cluster (deployments, replica sets, pods,
services with endpoints, namespaces, `apply -f`). `GET /lab-sessions/{id}/cluster` (409 on Linux labs),
`POST /lab-sessions/{id}/yaml/validate` (PyYAML; errors carry the key's line) and `GET /lab-sessions/{id}/logs`
serve the Cluster and YAML tabs. The seeded Docker & K8s assessment now scores 50/50 on the API
(`tests/test_labs_v15_m5.py`). L34: the readiness job reads graded lab assessments (latest graded submission per
assessment, a third of the Cloud & DevOps component, nightly) and `GET /students/{id}/lab-readiness-input` serves
the inputs. L41 (now `active`), trainer side: `GET /trainer/assessments/{id}/results`, `PATCH
/trainer/submissions/{id}` (score change needs a reason; feedback; audited; the student is notified), `POST
/trainer/assessments/{id}/retry` (graded, submitted, missed or interrupted students; a missed student gets a
placeholder interrupted attempt), `POST /trainer/attempts/{id}/resolve` (`retry` or `grade_last_check`), `POST
/trainer/assessments/{id}/remind` and `GET /trainer/submissions/{id}/files` (the home folder kept at submit, via
storage). Only trainers of the assessment's batches (or its author) see it; others get 404. Tests:
`tests/test_labs_v15_trainer.py`.

API slice 7 (2026-12-13, M7–M9; `services/labs_board.py`, migration `0047_lab_board`): the session events socket
`/lab-sessions/{id}/events` (hello with the session's `eventsTicket`, 5 min; events are rows in `lab_session_events`
written in the change's transaction, so any API process can serve the socket; the socket also applies the lab's clock,
sends `resources` every 5 s, `idle_warning` at 15 min idle, `auto_submit_warning` at 300 and 60 s, and closes after the
last state). Live board (L42): `GET /trainer/batches`, `/trainer/lab-board/live`; read-only views of assessments
without asking and of practice labs only after the student allows it (view requests, 60 s; decision 4), served by
the fake agent's view socket from a tap of the terminal output, which never forwards anything the viewer sends; a
lab-agent that cannot promise a read-only view gets 503 `SPECTATE_READONLY_UNAVAILABLE`; message (a one-way notice,
`chat_policy.can_send_lab_notice`), extend, stop (an assessment becomes interrupted), broadcast with +minutes;
audited, student notified. Builder (L40): create, edit (locked once open), a test run on the trainer's own preview
machine (`lab_sessions.trainer_id`, `student_id` NULL; the session and terminal routes accept the trainer for it),
checks with the real reason when a check breaks, publish (each student notified, audited), check templates.
Requests: extra time and multi-node in a new table `lab_requests` (not `lab_approvals`: the L08 screens read every
row there as Cyber Range access), Cyber Range through `lab_approvals` with the L08 rules; approved extra time raises
this week's limit, an approved multi-node lab starts with 3 nodes. Usage (L43) per batch from the sessions; the
ledger keeps assessment minutes apart (`lab_minutes_assessment`, never billed). The beat sweep and the dev tick now
settle every live v1.5 lab; the older culler skips them. Tests: `tests/test_labs_v15_board.py`.

Frontend gaps closed (2026-12-13): `NEXT_PUBLIC_LABS_V15` is a build setting in `infra/` (`LABS_V15`: on in the demo,
off in production until a real lab agent replaces the in-process fake); `e2e/labs-v15-api.spec.ts`
(`playwright.labs-api.config.ts`, a mocks-off `next dev` on :3104, own CI step) drives the board and the workspace on the
real API, tagged @L40–@L43; the YAML tab has schema completion.

Still open: the real lab-agent (`AgentClient`) and its read-only view; JupyterHub terminals for the pilot.

The backend work for each contract addition runs in parallel. Until it lands, those features run only with
mocks on. The real API is switched per step behind `NEXT_PUBLIC_USE_MOCKS=false`, once its endpoints pass the
contract tests.

## 7. How "exact" is checked

1. **Reference images.** Render each PDF page to `docs/labs/reference/pNN.png` (once).
2. **Playwright visual pass.**
   - Each screen spec opens its route with the default mock data (or `?mock=assessment-in-progress` for p8 and p10) at 1389×868 (p4, p5, p8 at the same size;
     p11 full page).
   - It saves a screenshot next to the reference and asserts the reference's visible text.
   - A person compares the two side by side at each step's review. No pixel diff: font rendering differs.
3. **Flow pass.** One spec walks each row of the flow map (p1): practice, assessment, trainer assessments,
   trainer live, trainer other.
4. **Behaviour.** Every row in the S4 table and every card state in S1 and T1 has a preset and a test.
5. **Accessibility.**
   - Dialogs trap focus and Escape closes non-destructive ones.
   - The timer is announced at 5 and 1 minutes (`aria-live="polite"`).
   - Status is never shown by colour alone: tick and cross icons, text labels.
   - The terminal keeps Ctrl+Shift+Esc to leave.

### Visual pass results (2026-12-13)

- Run: `pnpm exec playwright test -c playwright.labs.config.ts` in `apps/web` (27 tests: p2–p14, the p5 Cluster tab, every p6 state and three flows; it
  starts a mocks-on `next dev` on :3101). The default Playwright config ignores this spec. Screenshots land in
  `docs/labs/reference/actual/` (gitignored); open `docs/labs/reference/compare.html` to see each page next to the
  reference. The reference pages were rendered from the PDF into `docs/labs/reference/pNN.png` at 1389 × 868.
- Fixed in this pass:
  - The workspace has no portal top bar on wide screens.
  - Resources read "CPU 9% RAM 210 / 512 MB Disk 0.4 / 2 GB".
  - Folders show as `name/` and top-level folders start open; hidden files are listed last.
  - The mock `tar` pads to tar's 10 KB record, so p4 reads "12 KB".
  - The mock fail message is "no Service named web found".
  - "Users, groups and permissions" has 5 tasks.
  - S6 assessment workspace (p8):
    - focus mode: AppShell `focus` keeps only Virtual Labs in the rail and hides the user block while an assessment
      session is open (the session page reads the mode from the cached session query);
    - chip, title and environment sit on one line;
    - tasks carry ✓/✕/○ status circles;
    - "Set by **Arun Kumar** · … · 50 points", a "Tasks" heading and the reference's grading note;
    - the workspace fills the screen height now that the top bar is gone on wide screens.
  - The Lab board:
    - title and batch sit on one line;
    - T1 has neutral row buttons and the chip row spans the full width;
    - T2 windows read "Today 10 AM – 5 PM" and "Sun 13 Dec, 10 AM – 1 PM", and collapsed tasks show the check
      and its parameters as chips;
    - T3 has short task names ("1. Deployment web"), ✓/✕ marks, "38 of 50" tiles, the feedback form inline and
      "Give retry" for auto-submitted rows;
    - T4 has one card per row, "asked 10 min ago", and extra time defaulting to what the student asked for;
    - T5 has the chart and the weekly table side by side, with "4 0.6%".
  - S2 launch (p3): reference sub-line, step titles in heading size with a detail under every step, Cancel on the
    left, and the spec card as a two-column list ("2 GB, kept", "Up to 2 h", "After 20 min") with the reset note.
  - S4 lab states (p6): the idle dialog reads "Nothing has happened for 15 minutes. Your lab stops in **4:59** to
    free space for others." (countdown inline, no large timer); the end card has an eyebrow ("Lab stopped",
    "Stopped by trainer"), "You stopped it at 3:40 PM after 1 h 12 min. Your home folder (0.4 GB) is saved for
    next time." (the size was shown in GB while the API sends MB), and a trainer stop shows the trainer's name
    (new optional `endedBy` on LabSession in the contract) with only "Back to Virtual Labs".
  - Docker workspace (p5): the spec runs the reference session (build, run, curl /health, apply ../k8s/, get pods);
    footer "Home folder kept. …"; the status bar shows "Ctrl+Shift+Esc leave terminal", which the terminal now
    handles (focus moves to the open tab); the Cluster tab shows "Loading…" before its first answer.
  - Workspace rail (p4/p5): a practice workspace keeps Dashboard, Coding Lab, Virtual Labs and Discussions, with a
    chevron that opens every section (AppShell `workspace`; only the lab session page uses it). An assessment keeps
    only Virtual Labs (`focus`).
  - The rest of p6, one screenshot each (`actual/p06d` … `p06k`): the reconnecting strip has a spinner and the mock
    preset `terminal-drop` now really drops the terminal (back on try 3); the 1-minute strip is light red; the
    submit dialog names unchecked and failing tasks separately ("Task 4 has not been checked yet. After you
    submit, the lab stops and you can't change your work.").
  - Weekly time used up has one action, an outlined "Ask trainer for more time" (the × and Escape still close it).
  - Time up: at 0:00 the student sees "Time is up. Your work was submitted. Graded on the lab as it was at 3:55 PM:
    **20 of 50**." with "See result"; a submit by the student still goes straight to the result.
  - The 5-minute warning has its own screenshot (preset `assessment-5-min-left`).
- Different on purpose:
  - The S1 header (decision 1).
  - The extra lab cards and filter chips (decision 2).
  - "Ask to view" on practice rows (decision 4).
  - The "Link a folder" button.
  - Two extra rules in S5 (file transfer off, trainer may view).
  - p9 uses Shell scripting basics, because the mock's graded assessment is that one.
- Still open (for the person comparing):
  - The portal shell: pink page background and a search bar in the reference top bar. Shared by every screen;
    not to be changed (owner's decision, 2026-12-13).
- Different on purpose (owner agreed, 2026-12-13):
  - p5: the mock prints Docker's full 64-character container id (what `docker run -d` really prints; the
    reference shows 12), and pod ages read 0 s because the screenshot is taken at once.

## 8. Risks carried from v1.5

- Bundle: Monaco, xterm and React Flow load only in workspace routes and only on first use; the bundle check
  guards S1 and T1.
- The folder link works only in Chrome and Edge; other browsers see upload and download without the link
  option.
- Spectate is read-only by construction (separate transport type with no send path), with a test.
- Mocks hide failures: bad-network mode and failure presets run in CI, and every mock response is zod-parsed.
