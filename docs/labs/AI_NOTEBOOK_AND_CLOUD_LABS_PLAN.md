# AI Notebook and Cloud labs: frontend plan (v1.5 framework)

**Status:** draft, 2026-12-14. Nothing in this plan is built yet. Decisions (section 3): D1 (English only) and D6
(sanitised HTML, no JavaScript) are decided; D2–D5 go ahead with the recommendation unless the owner overrules them.

**What this plan does.** It moves the two remaining server labs, **AI Notebook** and **Cloud**, into the v1.5 Virtual
Labs framework that Linux Sandbox and Docker & K8s already use. Today they are older cards on `/student/labs`:
AI Notebook is a JupyterHub `ai-cpu` profile that opens JupyterLab in a new tab, and Cloud Sandbox is a link to
the college's AWS Academy Learner Lab. After this plan, both get the same journey as the other two labs, from end
to end:

```
S1 card ─▶ S2 launch ─▶ S3 workspace (practice)          T1 live board (read-only view)
   │                                                      T2 builder (tasks + automatic checks, test run)
   └─▶ S5 intro ─▶ S6 workspace + task panel ─▶ S7 result ─▶ T3 results ─▶ readiness (L34)
```

**Read first:** `LABS_UI_IMPLEMENTATION_PLAN.md` (screens S1–S7 and T1–T5, the build steps, and the visual pass),
`apps/web/src/features/labs/README.md` (frontend rules) and `UNIFIED_LAB_SERVER_PLAN.md` (the lab server).
This plan reuses those screens. It only says what changes for the two new kinds.

---

## 1. Real-world products this plan borrows from

Each lab borrows from products students will meet at work. We copy what works in them, not their look.

| Product | What we take | What we leave out |
|---|---|---|
| **Google Colab** | One notebook with a cell toolbar. A RAM and disk meter in the top bar. "Restart runtime" after running out of memory. Runtime disconnects after idling. Variables panel. | GPUs, Drive mounting, sharing. GPUs stay on Kaggle and Colab (`README.md`). |
| **Kaggle Notebooks and competitions** | Datasets attached read-only in `/datasets`. **Hidden test set**: the student submits `predictions.csv` and gets a score against labels they never see. | Public leaderboards, internet access. |
| **nbgrader** (university course tool) | Autograded tasks. Hidden tests run in a fresh kernel after "Restart and run all", so a notebook that only works out of order fails. | The nbgrader file format. Tasks stay in our own builder. |
| **Google Cloud Skills Boost (Qwiklabs)** | A timer at the top. A left panel with instructions and **"Check my progress"** per task. A temporary account with copyable credentials. "End lab" destroys everything. | Real Google Cloud projects in v1 (see D3). |
| **AWS Academy Learner Lab** | A budget meter ("$3.20 of $50 used"). The session stops itself and resources are kept between sessions. | Its LMS. The existing link-out stays as a separate "Real AWS" card. |
| **LocalStack / moto** | An AWS-compatible API that runs **inside the lab machine**. It needs no internet, costs nothing and resets cleanly. | Paid LocalStack features. |
| **Infracost** | An *estimated* monthly cost for what the student created ("This would cost ₹2,140/month on real AWS"). It teaches cost awareness without spending money. | |

---

## 2. Two worked examples (used for the design, the mocks, the seed and the e2e)

As with Linux and Docker, the mock data, the seed and the Playwright specs all follow these two stories, so every
screen has real content and every number can be checked.

### 2.1 AI Notebook: "SMS spam filter" (inspired by Kaggle competitions and nbgrader)

*The story.* Spam SMS is a problem every Indian student knows. The trainer Arun Kumar sets a 60-minute
assessment for the "AI & DS · Sem 5 Batch". Priya R builds a classifier. Her score comes partly from automatic
checks on her notebook and partly from a hidden test set, as on Kaggle.

- **Dataset** (`/datasets/sms-spam/`, read-only): `train.csv` (4,457 rows: `label`, `text`) and `test.csv`
  (1,115 rows: `id`, `text`, no labels). The hidden labels stay on the checker. Source: the UCI SMS Spam
  Collection. **Check its licence before seeding.** If it does not fit, use a generated set of English and
  Tanglish messages with the same columns.
- **Practice lab** (before the assessment): a starter notebook `getting-started.ipynb` that loads the data with
  pandas, plots the class balance, and trains a TF-IDF plus Naive Bayes baseline.
- **Assessment "Build a spam filter"**: 4 tasks, 50 points, 60 minutes, 3 checks.

  | # | Task | Points | Check type | What the checker does |
  |---|---|---|---|---|
  | 1 | Load `train.csv` into `df` and drop duplicate rows | 10 | `nb_variable` | Runs the notebook in a fresh kernel and checks that `df` has the row count of the de-duplicated `train.csv` (worked out by the checker from the seeded file, never typed into the task) and `df.duplicated().sum() == 0` |
  | 2 | Plot the class balance | 10 | `nb_output_type` | The cell tagged `balance` (or any cell) shows an `image/png` output |
  | 3 | Train a model and save it as `model.joblib` | 10 | `file_exists` | `~/model.joblib` exists and is less than 50 MB |
  | 4 | Write `predictions.csv` for `test.csv`, with F1 of 0.90 or more on spam | 20 | `nb_metric` | Scores `predictions.csv` (`id,label`) against the hidden labels. Full points at F1 ≥ 0.90, nothing below 0.80, linear in between. The student sees "F1 0.87: needs 0.90", never the labels. |

- **Moments the design must show** (they become presets in section 6):
  - the kernel dies from running out of memory (a 4 GB limit and `CountVectorizer` on bigrams)
  - a cell runs for 40 s with a progress spinner and an elapsed time
  - task 1 fails in the check because `df` was only defined in a cell the student deleted ("fresh kernel" lesson)
  - auto-submit when time runs out, with the notebook graded as saved

### 2.2 Cloud: "Fix the leaky bucket, then ship the fest site" (inspired by Qwiklabs and real S3 data leaks)

*The story.* Public S3 buckets that leak personal data are a common real-world incident. The college's tech fest
"Techzon 2027" needs a website. In practice, the student deploys the site. In the assessment, the student finds and
fixes a bucket that exposes student records.

- **Environment:** the Linux workspace with `aws` CLI v2, Terraform and Python, all pointed at an AWS API that runs
  inside the lab machine (region `ap-south-1`, account `000000000000`). The credentials are lab-only test keys.
- **Practice lab "Ship the fest site"** (guided, no marks): create bucket `techzon-2027-site`, turn on static
  website hosting, upload `site/`, add a DynamoDB table `registrations`, and add a Lambda `register` behind a function
  URL. The Console tab shows each resource as it appears. The cost card shows "≈ ₹180/month on real AWS".
- **Assessment "Fix the leaky bucket"**: 4 tasks, 50 points, 45 minutes, 3 checks. The trainer's setup script
  creates bucket `irep-college-records` with a public-read policy, an object `students-2026.csv` (fake data) and an
  IAM user `intern` with `AdministratorAccess`.

  | # | Task | Points | Check type |
  |---|---|---|---|
  | 1 | Block all public access on `irep-college-records` | 15 | `aws_s3_public_access_blocked` |
  | 2 | Turn on versioning and default encryption (SSE-S3) | 10 | `aws_s3_bucket_setting` (`versioning=Enabled`, `encryption=AES256`) |
  | 3 | Replace `intern`'s admin access with read-only access to this one bucket | 15 | `aws_iam_user_policy` (no `AdministratorAccess`; `s3:GetObject` allowed on the bucket ARN only; tested with a simulated call) |
  | 4 | Add a lifecycle rule that moves objects to `GLACIER` after 30 days | 10 | `aws_s3_lifecycle_rule` |

- **Moments the design must show:**
  - the Console tab with the bucket marked "Public" in red, which turns green after the fix
  - a wrong policy JSON, with the error from the `aws` CLI in the terminal
  - "Check my progress" turning task 1 green, as on Qwiklabs
  - the cost card going up when the student creates something expensive by mistake (a NAT gateway shows
    "≈ ₹3,434/month: on real AWS this is the line item that surprises people"; ap-south-1 price, see step C1 notes)

---

## 3. Decisions

D1 and D6 were decided by the owner on 2026-12-14. For D2–D5 the plan goes ahead with the recommendation below.
The owner can still overrule any of them before the step in the last column starts.

| # | Question | Decision | Status | Needed by |
|---|---|---|---|---|
| D1 | **Language.** CLAUDE.md rule 9 made only the Linux and Docker & K8s lab screens English only. Do AI Notebook and Cloud follow them? | **English only.** The exception now covers AI Notebook and Cloud too (CLAUDE.md rule 9 is updated). Their text goes in `components/labs/copy.ts`, not in `locales/`, and their lab API errors have no `message_ta`. The S1 cards for these labs are English as well, as for Linux and Docker. | **Decided** (owner, 2026-12-14) | Step N1 |
| D2 | **Notebook UI.** Embed JupyterLab in an iframe, or build our own notebook on the Jupyter protocol? | **Build our own** Colab-style notebook for both practice and assessments. Keep **"Open in JupyterLab"** in practice only, for students who need extensions or JupyterLab's file browser. Why: an iframe cannot show the task panel, the trainer cannot view it read-only, it cannot be mocked, and it needs a token in the URL. | Recommended; plan proceeds | Step N2 |
| D3 | **Cloud backend.** Real cloud accounts, or an AWS-compatible emulator inside the lab machine? | **Emulator first: moto server** (Apache-2.0). Consider LocalStack only after checking its current licence and whether it needs an auth token. The emulator costs nothing, keeps the lab network `internal: true` (rule 2 of the server plan) and resets cleanly. ~~Keep AWS Academy as a separate "Real AWS" card.~~ **Owner, 2026-12-14: one cloud card.** Cloud Lab is the only cloud launcher on S1; the older "Cloud Sandbox" card (AWS Academy link-out) shows only where the contract does not serve Cloud Lab. Managed real accounts (AWS Organizations sub-accounts with guardrail policies and a nightly clean-up) come in a later phase, because they need money, an AWS contract and a security review. | Recommended; plan proceeds | Step C1 |
| D4 | **Weekly limit.** Do the new labs share the 240 min/week practice limit? | **Yes: one limit for every server lab.** The emulator uses CPU time just as Linux does. The "Real AWS" card keeps its `cloud_credits` meter. | Recommended; plan proceeds | Step N1 |
| D5 | **Readiness (L34).** Which component do the new assessment scores feed? | Cloud → `cloud`, inside the same third that Linux and Docker scores already use. AI Notebook → `track` ("AI & Data Science track"), as a third of that component. Practice never counts. | Recommended; plan proceeds | API slice A6 |
| D6 | **Rich output safety.** Notebooks can produce HTML and JavaScript (pandas tables, plotly). | **Sanitise HTML; never run JavaScript.** Show `text/plain`, `image/png`, `image/jpeg`, `image/svg+xml` (sanitised) and `text/html` (sanitised with DOMPurify: tables and simple tags only). Never run `application/javascript`, widget output or any script, in practice, in assessments or in the trainer's view. For anything else, show "This output type is not shown in the lab. Open in JupyterLab to see it" (practice), or a plain note in assessments. | **Decided** (owner, 2026-12-14) | Step N3 |

---

## 4. Contract additions (one PR before any screen, as step 3 did for Linux and Docker)

All of them are additive. Each one gets a zod schema, an MSW handler, a preset where it adds a state or an error,
and a backend issue. `pnpm run labs:types` regenerates the types.

### 4.1 Shared

| Change | Why |
|---|---|
| `LabKind` gains `ai_notebook` and `cloud` | Every list, filter and builder tile |
| `PracticeEnv.spec` gains optional `kernel` ("Python 3.12 · scikit-learn 1.6"), `datasets[] {name, sizeMb}`, `cloud {provider: 'emulator', region, services[]}` | The S2 "Your AI Notebook" and "Your Cloud lab" cards |
| `LabSession` gains optional `notebook {defaultPath}` and `cloud {region, accountId, consoleReady}` | S3 opens the right first tab |
| `progress` WS event: new stage names `starting_kernel`, `mounting_datasets`, `starting_cloud`, `applying_setup` | S2 steps per kind (section 5.2) |
| `BatchUsage.perDay[]` gains `notebookHours`, `cloudHours`; usage tiles count every kind | T5 chart |
| `CheckType` gains `nb_variable`, `nb_output_type`, `nb_metric`, `nb_runs_clean`, `aws_s3_bucket_exists`, `aws_s3_public_access_blocked`, `aws_s3_bucket_setting`, `aws_s3_lifecycle_rule`, `aws_iam_user_policy`, `aws_lambda_invoke`, `aws_dynamodb_table`, `aws_resource_count` | T2 builder and the check templates |
| `GET /assessment-check-templates?kind=` already exists; it returns the new types with their parameters | Builder |

`file_exists`, `file_contains`, `http_ok` and `script` keep working on both new kinds.

### 4.2 AI Notebook

| Endpoint or event | Purpose |
|---|---|
| `POST /lab-sessions/{id}/kernels` → `KernelGrant {kernelId, adapter: jupyterhub\|agent, wsUrl, ticket?, token?, expiresIn}` | Like `TerminalGrant`. Optional `kernelId` re-attaches after a reload. |
| `POST /lab-sessions/{id}/kernels/{kid}/restart` and `/interrupt` | Toolbar actions. They also work when the socket is down. |
| `DELETE /lab-sessions/{id}/kernels/{kid}` | Shut down |
| Kernel socket: **Jupyter messaging protocol 5.3**, JSON frames over WebSocket (`execute_request`, `execute_reply`, `stream`, `display_data`, `execute_result`, `error`, `status`, `complete_request`, `inspect_request`) | Adds `labs.ws.md` §5. The jupyterhub path is the real Jupyter Server kernel channel. The agent path wraps the same messages after the ticket hello. |
| Files API: `.ipynb` gets its own limit of **10 MB** (other files stay at 1 MB); `PUT …/files` accepts `ifMatch` (sha256) and returns 409 `CONFLICT` | Notebooks with images are larger than 1 MB. The JupyterLab tab may edit the same file. |
| `GET /lab-sessions/{id}/variables?kernelId=` → `[{name, type, shape?, preview}]` | Variables panel. The agent runs a fixed inspector snippet; nothing comes from the client. |
| `GET /lab-sessions/{id}/datasets` → `[{name, path, files[], sizeMb, readOnly: true}]` | Datasets panel |
| `GET /trainer/lab-sessions/{id}/notebook?path=` → notebook JSON, outputs included, read-only | T1 read-only view: polled every 5 s, decision 4 rules apply |
| `resources` event gains `kernelMemMb` | The RAM bar turns amber at 80 % and red at 95 %, as in Colab |
| New WS event `{t:'kernel_died', kernelId, reason:'oom'\|'crash'}` | The out-of-memory card |

### 4.3 Cloud

| Endpoint or event | Purpose |
|---|---|
| `GET /lab-sessions/{id}/cloud/resources` → `CloudResource[] {service, type, id, name, region, status, flags[] ('public','unencrypted','admin_access','no_versioning'), createdAt, details}` | Console tab. Read from the emulator's API by the agent. |
| `GET /lab-sessions/{id}/cloud/credentials` → `{accessKeyId, secretAccessKey, region, endpointUrl, consoleNote}` | Credentials panel. The values are emulator keys and are still shown masked, as Qwiklabs does: the habit matters. Assessments show them too. |
| `GET /lab-sessions/{id}/cloud/cost` → `{monthlyInr, lines[] {resource, monthlyInr, note?}, priceDate}` | Cost card. The prices are a static table from the AWS price list for `ap-south-1`, dated. It is a teaching estimate and is labelled so. |
| `POST /lab-sessions/{id}/cloud/reset` | "Delete everything I made" (practice only, with a confirmation) |
| `resources` event gains `cloudResourceCount` | Tab badge |

---

## 5. Screens

No PDF reference exists for these two labs. **Step N0** is a design pass: mid-fidelity frames of 5.3 and 5.5 in
the existing tokens, reviewed by the owner before the code steps. The sketches below are the brief for it.

### 5.1 S1 Virtual Labs: two cards change

- **AI Notebook** card (track chip "AI & Data Science", semester chip "Sem 2+"): "Python notebooks with pandas,
  scikit-learn and matplotlib. 2 vCPU · 4 GB RAM. Datasets ready in /datasets." The footer shows the home folder and
  Launch, as on the other cards. This card replaces the old one from the legacy API.
- **Cloud** card: "AWS-style cloud inside your lab: S3, IAM, Lambda, DynamoDB. Nothing to pay, nothing leaks."
  Footer: Launch.
- ~~**Real AWS** card~~ (dropped by the owner on 2026-12-14: Cloud Lab and the Cloud Sandbox are one lab, so S1 has
  one cloud card). The older `lab_cloud` card is hidden while the contract serves Cloud Lab, as `lab_ai_notebook` is
  for AI Notebook.
- Assigned assessments of the new kinds appear in "Assigned by your trainer" without changes. The card shows the kind
  chip.

### 5.2 S2 Launch progress: steps per kind

| Kind | Steps |
|---|---|
| AI Notebook | Checking access · Waiting in queue · Starting your machine · **Mounting datasets** ("sms-spam · 0.5 MB, read-only") · **Starting Python kernel** ("Python 3.12 · scikit-learn 1.6") · Ready |
| Cloud | Checking access · Waiting in queue · Starting your machine · **Starting your cloud** ("ap-south-1 · S3, IAM, Lambda, DynamoDB") · **Applying setup** (assessments only, "Your trainer's starting state") · Ready |

The right card "Your AI Notebook" or "Your Cloud lab" reads from `spec` (5.1 fields plus `kernel`, `datasets`, `cloud`).

### 5.3 S3 AI Notebook workspace (practice)

```
┌ ← Virtual Labs  AI Notebook  [Running] [Practice · anytime]          RAM ▓▓▓▓▓░ 2.9/4 GB  Disk 0.4/2 GB ┐
│ Stops at 3:39 PM · 1 h 52 min left · idle stop after 20 min       [Extend +30] [Restart kernel] [Stop] │
├──────────────┬────────────────────────────────────────────────────────────────────────────────────────┤
│ FILES        │ getting-started.ipynb ●  │ Terminal 1 │ +        [▶ Run all] [■ Interrupt] [Open in JupyterLab ↗] │
│  notebooks/  │ ┌─────────────────────────────────────────────────────────────────────────────────┐ │
│  model.joblib│ │ [3] ✓ 1.2s  df = pd.read_csv("/datasets/sms-spam/train.csv")                    │ │
│ DATASETS     │ │             df.shape   →  (4457, 2)                                             │ │
│  sms-spam 🔒 │ ├─────────────────────────────────────────────────────────────────────────────────┤ │
│ VARIABLES    │ │ [*] ⏱ 38s  model.fit(X_train, y_train)                                          │ │
│  df  DataFrame (4135, 2)  ├─────────────────────────────────────────────────────────────────────┤ │
│  model  MultinomialNB     │ ## Class balance   (markdown cell, rendered)                         │ │
├──────────────┴────────────────────────────────────────────────────────────────────────────────────────┤
│ ● Kernel idle · Python 3.12 · 2 vCPU · 4 GB       Shift+Enter run · Ctrl+M B new cell · Esc command mode │
└───────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Left panel** (same width and style as `FilePanel`): Files (the existing tree; a `.ipynb` file opens in the
  notebook, other files in Monaco), **Datasets** (read-only, lock icon, "Copy path" on each file) and **Variables**
  (refreshed after each execution finishes; name, type, shape, short preview; nothing is fetched while a cell is
  running).
- **Notebook** (`components/notebook/`):
  - Cells: code and Markdown. Toolbar per cell on hover: run, move up or down, delete, change type.
  - Run state per cell: `[ ]` not run, `[*]` with elapsed time while running or queued, `[n]` with ✓ and duration,
    or a red mark after an error.
  - Keyboard: Jupyter's (Shift+Enter, Ctrl+Enter, Alt+Enter; command mode with A, B, DD, M, Y). The keymap is
    shown in "?".
  - **Editors:** one Monaco instance for the focused cell. Other cells show `monaco.editor.colorize` HTML, so 60
    cells do not create 60 editors (Colab's way). Python completion and hover come from the kernel
    (`complete_request`, `inspect_request`).
  - **Outputs:** streams with ANSI colours (the small parser that xterm already needs is reused, not a new
    package); images; tracebacks folded to the last frame with "Show full traceback"; long outputs cut at 2,000
    lines with "Show all". HTML follows D6.
  - Markdown cells use the existing `MiniMarkdown` plus KaTeX, loaded only when a cell contains `$`.
  - Autosave 2 s after the last change and after each execution, with `ifMatch`. On 409 the dialog "This notebook
    changed in JupyterLab. Keep mine / Load theirs".
- **Terminal tab:** the existing `LabTerminal` (for `pip list`, `ls /datasets`). There is no internet, so
  `pip install` prints the lab's note: "Packages come from the lab's mirror. Ask your trainer to add one."
- **Kernel states** (an S4-style component driven by kernel status):

  | Trigger | UI |
  |---|---|
  | `kernel_died` oom | Card over the notebook: "Your notebook ran out of memory (4 GB). Variables are gone; your code is saved." Restart kernel, Restart and run all, and a tip: "Try fewer features or `dtype=float32`." |
  | Socket drop | The existing reconnect strip, with the text "Kernel connection lost, reconnecting… running cells keep running." |
  | Kernel busy longer than 60 s | The status bar turns amber: "Still running cell 7 (1 min 12 s)", with Interrupt |
  | Idle warning | The existing "Still there?" dialog. A running cell counts as activity (CPU, as in `lab_metering`). |

### 5.4 S6 AI Notebook assessment

- The S6 layout: task panel on the left with the brief and 4 task cards, "Check my work", and "Checks left 2 of 3".
- Before a check, the client saves the notebook. The checker **runs a copy in a fresh kernel** (nbgrader style) with
  a time limit (5 min). The task card shows the result per task, for example "Not yet: `df` is not defined when the
  notebook runs from the top. Did you delete a cell?"
- A banner explains this the first time: "Checks run your saved notebook from top to bottom in a fresh kernel."
- "Open in JupyterLab", Download and Upload are hidden (transfer is off in assessments, as for Linux).
- Datasets stay mounted. The hidden labels are never in the lab machine. `nb_metric` scoring runs on the checker.

### 5.5 S3 Cloud workspace (practice)

```
┌ ← Virtual Labs  Cloud lab  [Running] [Practice]   ap-south-1 · 7 resources · ≈ ₹180/month    [Reset cloud] [Stop] ┐
├──────────────┬───────────────────────────────────────────────────────────────────────────────────────┤
│ FILES        │ Terminal 1 │ main.tf │ + ┊ Console ⑦ │ Credentials │ Cost                                │
│  site/       │ ┌ Console ─────────────────────────────────────────────────────────────────────────┐ │
│  main.tf     │ │ S3 (2)   techzon-2027-site   Website on · Public ⚠                               │ │
│              │ │          irep-college-records  Public ✕  Unencrypted ✕    → "What's wrong?"        │ │
│              │ │ IAM (1)  intern               AdministratorAccess ⚠                              │ │
│              │ │ Lambda   register             python3.12 · URL                                   │ │
│              │ │ DynamoDB registrations        0 items                                            │ │
│              │ └──────────────────────────────────────────────────────────────────────────────────┘ │
├──────────────┴───────────────────────────────────────────────────────────────────────────────────────┤
│ ● Connected · 38 ms · Ubuntu 24.04 · aws-cli 2 · terraform 1.10                                          │
└──────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- The S3 shell, with three fixed tabs after the divider (the same pattern as YAML, Cluster and Logs for Docker):
  - **Console:** a grouped list of `CloudResource` by service, with flag chips (red `chip-red` for `public` and
    `admin_access`, amber for `no_versioning` and `unencrypted`). "What's wrong?" opens a short explanation per
    flag. It refreshes every 5 s while visible, and at once after a terminal command ends (the agent sends a
    `cloud_changed` hint in the `resources` event). It is read-only: changes happen in the terminal or Terraform,
    because that is the skill being taught.
  - **Credentials:** Access key, Secret (masked, Show and Copy), Region, Endpoint. "These keys work only inside this
    lab." Copying a key shows a toast: "Never paste real keys into chats or code."
  - **Cost:** the total "≈ ₹180/month on real AWS", then one line per resource and a note on each costly line. The
    price list date is in the footer, with "Estimate for learning; real bills differ".
- `.tf` files get Monaco's HCL highlighting (Monaco ships an `hcl` grammar, so no grammar of our own; see step C2 notes).
- **Reset cloud** (practice only, with a confirmation) deletes every cloud resource and keeps the home folder.

### 5.6 S6 Cloud assessment

- The Qwiklabs-style task panel. Each task card has its own **"Check task"** button, as well as the overall "Check
  my work". Both use the same pool of checks ("Checks left 2 of 3"). **Recommendation:** one shared pool, so the
  rule stays the same as for Linux.
- The Console tab stays (it shows state, not answers). The Cost tab is hidden in assessments.
- Setup runs before Ready (S2 "Applying setup"), so the leaky bucket already exists when the student opens the lab.

### 5.7 S7 Result

No change. The score ring, the task rows, and the check message on failed rows. `nb_metric` rows show the value:
"F1 0.87 · 14 / 20".

### 5.8 Trainer: Lab board

| Tab | Change |
|---|---|
| T1 Live | The Lab column shows "AI Notebook" or "Cloud". Doing: "Assessment · 2 / 4 tasks", plus "RAM 3.6 / 4 GB" in amber at 90 %. **View** opens the read-only view: for a notebook, the notebook renderer in read-only mode on the polled notebook (no kernel, no editor); for cloud, the spectate terminal plus a read-only Console. Decision 4 rules are unchanged ("Ask to view" for practice). |
| T2 Builder | Four environment tiles. The check templates come from `?kind=`. The notebook builder has **"Attach dataset"** (choose from the college's dataset list; hidden-label files are uploaded separately and never mounted). The cloud builder's setup step has a Terraform or shell box in mono. The **test run** opens the trainer's own preview lab of that kind, as for Linux. |
| T3 Results | Per-task bars as now. Notebook submissions add "Open notebook" (read-only renderer on the saved submission). Cloud submissions add the Console snapshot taken at submit. |
| T5 Usage | Two more series in the chart (`notebookHours`, `cloudHours`). The tiles count every kind. |

---

## 6. Mock layer (so every screen runs with `NEXT_PUBLIC_USE_MOCKS=true`)

| Piece | Plan |
|---|---|
| **Mock kernel** | **Pyodide in a Web Worker** that speaks the same Jupyter messages as the real kernel. Mocks then run real Python with pandas, scikit-learn and matplotlib (all ship with Pyodide), and the SMS spam notebook works end to end in the browser. It is loaded from the pinned Pyodide version only in mock builds (`@irep/labs-mock-layer`), so `labs-bundle-check.mjs` keeps it out of production. |
| Mock datasets | A small copy of `sms-spam` (500 rows) in mock fixtures, served at `/datasets/...` in the worker's file system |
| Out of memory | A preset `notebook-oom` makes the worker raise `kernel_died` when a cell asks for more than a threshold, so the card in 5.3 can be tested |
| **Mock cloud** | An in-memory AWS emulator in `mocks/machine/cloud.ts`: S3 buckets, objects, policies, public access block, versioning, encryption, lifecycle; IAM users and policies (with a tiny policy evaluator for the `aws_iam_user_policy` check); DynamoDB tables; Lambda (stored, invoke returns a fixed handler reply). The mock bash gains an `aws` subset (`s3 mb/ls/cp/sync/website`, `s3api put-*/get-*`, `iam create-user/attach-user-policy/put-user-policy/detach-user-policy`, `dynamodb create-table/put-item/scan`, `lambda create-function/invoke`) and `terraform plan/apply` for the resource types in 2.2 |
| Check evaluators | Each new check type has an evaluator over the mock state. `machine.test.ts` shows each one failing before the work and passing after it, as for the existing 16 types. |
| Presets | `notebook-practice`, `notebook-assessment-38min` (Priya, 2 of 4 tasks passed), `notebook-oom`, `notebook-kernel-slow`, `notebook-file-changed`, `cloud-practice`, `cloud-assessment-leaky` (the setup state), `cloud-assessment-fixed` (all checks pass), `cloud-expensive` (NAT gateway on the cost card) |
| Reference data | The batch in `mocks/batch.ts` gains notebook and cloud rows on T1 and T5 that match the stories in section 2. `design.test.ts` checks the numbers. |

---

## 7. Backend slices the frontend depends on (person's review: labs and infra)

The frontend is built on mocks first and then switched to the real API slice by slice, as Linux and Docker were.
For each slice: tests against the contract (`tests/labs_contract.py`), outbox for side effects, audit on grading
and trainer actions, 404 across colleges.

| Slice | API work | Fake for development |
|---|---|---|
| A1 | `LabKind` values, catalogue rows, S1 and S2 reads, weekly limit across kinds (D4) | — |
| A2 | Kernel grants, restart, interrupt, variables, datasets, `.ipynb` limit and `ifMatch` | **The fake agent never runs student Python on the API host** (rule 10). It is a *replay kernel*: it answers `execute_request` for the seeded notebooks' cells from recorded outputs and answers other code with "The development lab only replays the demo notebook." Real execution needs `LAB_ADAPTER=jupyterhub` with the `ai-cpu` profile. |
| A3 | Notebook checks: fresh-kernel run on the lab machine with a time limit; `nb_metric` scored by the checker against hidden labels stored with `services/storage` (never mounted) | The replay kernel returns recorded check results for the seeded notebook |
| A4 | Cloud: the emulator in the lab image (`infra/labs`, D3), `cloud/resources`, `credentials`, `cost`, `reset`; AWS checks run by the agent against the emulator | `services/lab_agent_fake/cloud.py`, the same in-memory model as the mock, in Python. It is a model of state, not a shell, so no untrusted code runs. |
| A5 | Trainer: notebook read-only view, results "Open notebook", Console snapshot at submit, usage series | — |
| A6 | Readiness: new kinds feed the components chosen in D5 | — |

Infra (not frontend, listed so it is not forgotten): the `ai-cpu` image gains `joblib` and a read-only
`/datasets` mount, plus a package mirror on the internal network. The cloud profile adds moto server (or
LocalStack after D3) to the unified image on port 4566, bound to localhost inside the container. Both need the
unified-image disk budget checked (`UNIFIED_LAB_SERVER_PLAN.md` §1.3).

---

## 8. Build order

Each step ends with the usual check list: vitest, `tsc --noEmit`, eslint, `ui_codemod.py --check`, `pnpm build`,
`labs-bundle-check.mjs`, and that step's Playwright specs.

| Step | Scope | Done when |
|---|---|---|
| N0 | Design frames for 5.3, 5.5, 5.6 and T1 view; owner review; owner confirms or overrules D2–D5 | Frames approved; decisions written into this plan and into `docs/screens/29-50-virtual-labs-and-lab-board.md` |
| N1 (done 2026-12-14) | Contract (section 4), zod schemas, MSW handlers, presets, `copy.ts` strings, S1 cards, S2 steps per kind | Contract tests pass; S1 shows four server-lab cards plus Real AWS; S2 shows the new steps in presets |
| N2 (done 2026-12-14) | Notebook core: Jupyter message client (`transport/kernel.ts`, reconnect, ticket hello), Pyodide mock kernel, cell model (`.ipynb` v4 read and write, round trip keeps unknown metadata) | Unit tests: messages in order, interrupt, restart, `.ipynb` round trip on a real Colab and a real Kaggle notebook |
| N3 (done 2026-12-14) | Notebook UI: cells, Monaco focus editor and colourised others, outputs (D6 renderer), Markdown with lazy KaTeX, keyboard, autosave with `ifMatch` | The section 2.1 practice notebook runs end to end in mocks; output sanitiser tests (script tags, `onerror`, `javascript:` URLs stripped) |
| N4 (done 2026-12-14) | Notebook side panels (Datasets, Variables), kernel states (OOM, slow, reconnect), resource bar, "Open in JupyterLab" | Every state in 5.3 reachable from a preset |
| N5 (done 2026-12-14) | Notebook assessment (S6 variant), checks and result rows with metric values | Priya's assessment scores 50/50 in mocks; the "deleted cell" failure shows its message |
| C1 (done 2026-12-14) | Cloud mock emulator plus `aws` and `terraform` subsets, check evaluators | Every command in section 2.2 gives realistic output; every AWS check fails before and passes after |
| C2 (done 2026-12-14) | Cloud workspace: Console, Credentials, Cost tabs, HCL highlighting, Reset cloud | The fest-site practice in 2.2 works end to end in mocks; the bucket chip turns from red to green after the fix |
| C3 | Cloud assessment: per-task "Check task", setup state | "Fix the leaky bucket" scores 50/50 in mocks; checks are shared from one pool |
| T | Trainer board changes (5.8): Live view for both kinds, builder tiles, templates, dataset attach, results, usage | The builder test run of each worked example passes; read-only views have no input path (test) |
| API | Switch each piece from mocks to the real API as slices A1–A6 land; extend `e2e/labs-v15-api.spec.ts` | The two worked examples pass on the real API (replay kernel and fake cloud), tagged @L40–@L43 and @L34 |

Step N1 notes (2026-12-14):
- Contract: everything in section 4, marked "nbc" in the YAML. Two changes from section 4 as first written: a stale
  `ifMatch` save returns the existing 409 `CONFLICT` (not a new `FILE_CHANGED` code), and the trainer's notebook view
  refuses a practice lab with 409 `VIEW_REQUEST_NEEDED`, as spectate links do. `GET /assessment-check-templates`
  gained `?kind=`; the builder now asks for the chosen lab's checks.
- Mocks: two more practice labs (AI Notebook: 2 vCPU · 4 GB, sms-spam; Cloud Lab: 1 vCPU · 1 GB, ap-south-1), a mock
  machine per kind with the starter files of section 2 and read-only `/datasets`, handlers for every new path
  (kernels are tracked but run nothing until N2; the cloud is empty until C1), templates per kind. The new check
  types report "could not check" in the mocks until N5 and C1. Tests: `mocks/notebook-cloud.test.ts`, plus S1 and
  S2 cases in `VirtualLabsHome.test.tsx` and `SessionScreen.test.tsx`.
- S1: AI Notebook and Cloud Lab cards from the contract. The old `lab_ai_notebook` card is hidden once the contract
  serves AI Notebook; the AWS Academy card (`lab_cloud`) stayed, with a "Real AWS" chip beside Cloud Lab
  (since 2026-12-14 it is hidden too: one cloud card).
- S2: AI Notebook shows home folder (or task setup), Mounting datasets, Starting Python kernel; Cloud shows home
  folder, Starting your cloud (assessments: Starting your cloud, Applying setup). The spec card adds Kernel,
  Datasets and Cloud rows and a reset note per kind. Cloud resources live only while the lab runs; the Terraform
  files in ~/ are kept (the S2 note says so).
- Not done in N1, by design: the real API does not serve the new kinds yet (slice A1), so with mocks off S1 still
  shows the older AI Notebook card from `/student/labs`. The notebook and cloud workspaces are N2–N5 and C1–C3;
  until then both kinds open the Linux workspace.

Step N2 notes (2026-12-14):
- Cell model `notebook/nbformat.ts`: reads and writes `.ipynb` v4 as nbformat does (sorted keys, indent 1, multi-line
  strings split into lines, cell ids only where the file had them or the minor version is 5 or later). Unknown
  notebook, cell and output fields and unknown output types are kept. Tested byte for byte against a Python
  reimplementation of nbformat's writer on a real Colab notebook (googlecolab/colabtools) and a real Kaggle Learn
  notebook (Kaggle/learntools), both Apache-2.0 (`notebook/fixtures/NOTICE.md`), plus a synthetic Kaggle-run file
  with images, attachments and an unknown output type. Also: stream joining and `\r`/backspace handling as Jupyter shows it.
- Messages `notebook/messages.ts`: zod for the content of every message the client reads; an unknown or malformed
  message is dropped, never thrown.
- Client `transport/kernel.ts`: `KernelClient` over three wires (Jupyter Server channel with `session_id` and token;
  lab agent with the `hello`/`ready` ticket exchange; the mock kernel for `mock://` grants, mocks builds only). A cell
  settles after both `execute_reply` and idle. On a dropped socket it re-grants and reconnects with the same client
  session, so a running cell's outputs still arrive; 4401/4403/4404 fail at once; 8 tries with backoff. Restart and
  interrupt are REST. `input()` gets an empty answer and a notice (no stdin box in v1).
- Mock kernel `mocks/kernel/`: the kernel side of the protocol as ipykernel behaves (busy/idle around each request,
  sequential queue, `stop_on_error`, execution counts, buffering for a detached session). In the browser cells run in
  Pyodide 0.26.4 in a Web Worker started from a Blob URL (Turbopack copies a `new URL("./x.ts", import.meta.url)`
  worker raw instead of compiling it). Interrupt raises KeyboardInterrupt when the page is cross-origin isolated;
  otherwise the kernel restarts to stop the cell and says so. The Python helper (`python-helper.ts`) gives IPython's
  behaviour where students notice it (last expression, `;`, rich reprs, `display()`, matplotlib figures, short
  tracebacks, completion and inspection) and is tested in CPython.
- Tests: `notebook/nbformat.test.ts`, `transport/kernel.test.ts` (messages in order, queue, stop_on_error, interrupt
  both ways, restart, reconnect, permanent close, kernel death, wires on a fake WebSocket),
  `mocks/kernel/pyodide.test.ts`, `mocks/kernel/python-helper.test.ts`, and an end-to-end case in
  `mocks/notebook-cloud.test.ts` (grant from the mock API, cells, REST restart, shutdown).
- Left for N3/N4: the Variables panel (the mock still returns none), and the notebook UI itself; nothing on screen
  uses the client yet. Not checked in a browser: Pyodide loading from jsDelivr (needs the network; first N3 task).

Step N3 notes (2026-12-14):
- Screen: `components/notebook/` (Notebook, Cell, CellEditor, Outputs, NbMarkdown, useKernel). AI Notebook practice
  opens `notebook.defaultPath` as the first tab; any `.ipynb` in an AI Notebook lab opens as a notebook, with "Open as
  text" when the file does not parse. The status bar shows the kernel and the notebook keys while a notebook tab is
  active. The notebook sits on the dark lab pane, like the terminal and the editor.
- Editing: one Monaco editor for the selected cell (it grows with the code); other cells show
  `monaco.editor.colorize` HTML. Kernel completion and hover help through Monaco providers keyed by cell model.
  Completion opens on Tab after a name or a dot, as in Jupyter, never while typing, so Enter always starts a new line.
  The editor is uncontrolled (Monaco holds the text while the cell is edited; a load or a type change remounts it),
  because a controlled value lagged fast typing and wrote stale text back. Monaco's own unhandled "Canceled"
  rejections (its word highlighter, when an editor closes within its delay, as on Shift+Enter) are ignored, as VS
  Code does (`workspace/monaco.tsx`). Jupyter's keys: Shift/Ctrl/Alt+Enter; command mode A, B, DD, Z, M, Y, J/K or arrows, Enter, II, ?, and Ctrl+S.
  The rules live in a pure reducer (`notebook/model.ts`).
- Outputs (D6): `notebook/sanitize.ts` (DOMPurify, loaded on the first HTML output) keeps tables and simple tags and
  drops scripts, handlers, `class`/`id`/`style` (no fake overlays with portal CSS), forms, frames, remote images and
  non-http links. SVG is shown as an `<img>` data URL. Widget, Plotly, Bokeh, Vega and JavaScript outputs show the
  practice or assessment note. An image left without an address is removed. scikit-learn's estimator diagram needs
  its own stylesheet, so its `text/plain` is shown instead (`notebook/display.ts`). ANSI colours have theme tokens (`--color-ansi-*`); text cut at 2,000 lines;
  tracebacks fold to the last frame. Tested against 30 known XSS payloads (`notebook/sanitize.test.ts`).
- Markdown: react-markdown (already a dependency; it builds elements, so raw HTML is dropped) instead of
  `MiniMarkdown`, which has no headings, tables or code blocks. KaTeX, remark-math and rehype-katex load only when a
  cell has a `$`. Attachments (`attachment:x.png`) and inline image data are shown.
- Saving: 2 s after the last change and right after each cell ends, with `ifMatch` (sha256 of the version loaded or
  last saved). A 409 `CONFLICT` opens "This notebook changed in JupyterLab: Keep mine / Load theirs". Failed saves
  retry every 10 s.
- Mocks: the mock kernel copies the lab machine's home folder and `/datasets` into Pyodide's file system, starts in
  the notebook's folder, and copies files that cells write or delete back to the machine after each cell, so
  `model.joblib` shows in the file panel. Files edited in the editor reach Python after a kernel restart. Pyodide
  only loads packages that `import` statements name, so numpy, pandas, matplotlib and scikit-learn are loaded when
  the kernel starts (`PRELOADED_PACKAGES`; `df.plot` needs matplotlib without importing it). The mock SMS CSVs now
  quote messages that contain commas.
- New dependencies: dompurify (MPL-2.0 or Apache-2.0), katex (MIT), remark-math and rehype-katex (MIT); esbuild (dev,
  MIT) builds Monaco's YAML worker into `public/monaco/yaml.worker.js`.
- Tests: `notebook/display.test.ts` (ANSI, MIME choice, cutting, folding, model), `notebook/sanitize.test.ts`,
  `components/notebook/Notebook.test.tsx` (open, run all, errors, Shift+Enter, command keys, D6, restart, interrupt,
  conflict, not a notebook), `NbMarkdown.test.tsx`, and Playwright `e2e/labs-notebook.spec.ts` (the §2.1 starter
  notebook on real Pyodide in Chromium: pandas, matplotlib, scikit-learn, `model.joblib` in the file panel, a
  traceback, D6 on a real `_repr_html_`, and Tab completion from the kernel). Handlers read state through refs that
  layout effects update, so a click right after "Python ready" never finds the kernel missing. Vitest runs on half
  the cores with a 3 s `findBy` timeout (`vitest.config.mts`, `test/setup.ts`), so the jsdom suites do not time out
  under load.
- Left for N4: Datasets and Variables panels, OOM and slow-kernel cards, the resource bar, "Open in JupyterLab", and
  the `notebook-*` presets. The assessment workspace still opens terminals (N5).

Step N4 notes (2026-12-14):
- Contract: `POST /lab-sessions/{id}/jupyterlab-link` → `JupyterLabLink {url, expiresIn}` (one-time token, at most
  60 s, never logged; 403 `TRANSFER_DISABLED_IN_ASSESSMENT` in an assessment, as for downloads; 404 where the lab
  has no JupyterLab) and `LabSession.notebook.jupyterLab` (the lab offers it: the jupyterhub adapter, practice).
  Section 4.2 did not say how the link is made; a URL in `LabSession` would have carried the token for its whole life.
- Left panel: Files, then **Datasets** (read-only with a lock, size, "Copy path" per file) and **Variables** (name,
  type, shape, a one-line preview; asked for after each cell ends, after a restart and after a death, never while a
  cell runs: the old list stays with "Updates when the cell ends"). The panel follows the notebook on screen, or the
  last one shown while a terminal is in front. Modules, functions, classes and `_names` are left out.
- Kernel states: **out of memory** (`kernel_died` oom: "Your notebook ran out of memory (4 GB)", variables gone, code
  saved, the tip, Restart kernel / Restart and run all); a socket that says `dead` before the lab says why shows the
  **crash** card, which turns into the out-of-memory card when `kernel_died` arrives. **Reconnect**: the strip
  "Kernel connection lost, reconnecting… running cells keep running." (N3). **Slow cell**: after 60 s the status bar
  turns amber, "Still running cell 7 (1 min 12 s)", with Interrupt. **Idle**: a running cell counts as activity.
- Resources: the AI Notebook's RAM is a bar (lab memory against its limit; amber from 80 %, red from 95 %), fed by
  `resources.kernelMemMb` in the events.
- "Open in JupyterLab" (practice, D2): the tab opens at once (so popup blockers allow it), the notebook is saved,
  then the tab goes to the link.
- Terminal: `pip list` shows the lab image's packages; `pip install` of anything new says "No internet in the lab.
  Packages come from the lab's mirror. Ask your trainer to add one."
- Mocks: the kernel's memory is Pyodide's real WebAssembly memory (it never shrinks; a restart frees it). A cell that
  raises MemoryError, or leaves the lab at its limit, kills the kernel as a cgroup would: no reply, status `dead`,
  then `kernel_died` on the events socket. Variables come from a fixed inspector in the Python helper.
- Presets (group "notebook" in the dev panel): `notebook-oom` (a 1.5 GB lab; the starter ends with a 640 MB cell),
  `notebook-kernel-slow` (a training loop of about 80 s), `notebook-connection-drop` (the kernel socket drops 1.5 s
  into the first cell and refuses two reconnects), `notebook-file-changed` (JupyterLab saved first: the next save
  gets 409). `notebook-practice` is the `happy` preset; `notebook-assessment-38min` comes with N5.
- Fixes found on the way: a cell run from the editor runs the editor's text (Monaco's changes reach React a little
  later, so fast typing then Shift+Enter could run a line short); a cell stopped by restarting the kernel shows as
  failed, with its KeyboardInterrupt; the notebook lab's file panel note no longer talks about containers.
- Tests: `mocks/notebook-n4.test.ts` (variables, memory, the kill and restart, each preset, the link, pip, idle),
  `components/notebook/NotebookN4.test.tsx` (cards, status to the workspace, JupyterLab, both sections, slow bar,
  RAM tones), the helper's inspector in CPython, and four more Playwright cases in `e2e/labs-notebook.spec.ts` on
  real Pyodide (out of memory and restart, Load theirs, connection drop, the amber bar with `page.clock`).
- Route budget: the session route went from 191.5 to 194.1 KB gzipped (the panels load with the workspace; the
  notebook itself stays lazy).
- Left for N5: the notebook assessment (S6 variant), its checks and the `notebook-assessment-38min` preset.

Step N5 notes (2026-12-14):
- Contract: `TaskResult.metric {name, value, target}` (optional; set by `nb_metric`). The task row reads
  "F1 0.87: needs 0.90" and the S7 row "F1 0.87 · 14 / 20". Points between `zero` and `pass` are linear and a
  partial score is still a `fail`. `nb_variable` takes an optional `rowsOf` (a dataset file): `{rows}` in the
  expression is its number of different rows, worked out by the checker. `file_exists` takes an optional `maxMb`.
  `nb_metric` takes an optional `notebook` (the notebook that writes the file, run first).
- Checker (A3's behaviour, in mocks `mocks/machine/notebook-checks.ts`): each notebook named by the checks runs once,
  top to bottom, in a fresh kernel, with a 5 min limit. A failing cell does not stop the run
  (`nbconvert --allow-errors`), so later tasks can still pass; `nb_runs_clean` is the check for a clean run. Files
  the run writes land in the lab's home folder, as when the checker runs on the lab machine, so the other check
  types (task 3's `file_exists ~/model.joblib`) run after it and see them. A `NameError` in `nb_variable` gives "`df`
  is not defined when the notebook runs from the top. Did you delete a cell?". A missing, unreadable or too slow
  notebook gives its own message. One self-check at a time (409 `CONFLICT` while one runs). Submit and the auto-submit
  at 0:00 share one grading run, of the saved notebook.
- Dataset (§6): generated, not a copy of the public set: 500 training rows (20 exact duplicates, 20% spam) and 100
  test rows, English and Tanglish, from a seeded generator (`mocks/machine/sms-data.ts`). The test labels live only in
  the checker's module and never reach the lab machine. A TF-IDF + naive Bayes baseline scores F1 1.00 on them.
- S6: the notebook tab opens first; the bar says "AI Notebook · Python 3.12"; the banner "Checks run your saved
  notebook from top to bottom in a fresh kernel." shows until the student closes it once (per browser). "Check my
  work" and Submit save every open notebook first; if that fails, a toast says the check uses the last saved copy.
  The button reads "Running your notebook…" while the check runs. Datasets and Variables sit under the tasks.
  "Open in JupyterLab" is practice only, and upload and download stay off. Check messages render `code`.
- Presets: `notebook-assessment` (the assessment is open) and `notebook-assessment-38min` (Priya: tasks 1 and 2 passed
  at her first check, 38 min left, the two cells in `spam.ipynb`). The assessment appears only with the
  `notebook-*` presets: the default list stays the UI reference's three.
- Tests: `mocks/notebook-n5.test.ts` (the dataset, fail-before and pass-after for each check type, metric scoring and
  partial points, the run limit, the API flow to 50/50, the preset) and
  `components/assessment/NotebookAssessment.test.tsx` (banner, save before the check, code in messages, S7 metric
  row). Two Playwright cases in `e2e/labs-notebook.spec.ts` on real Pyodide: the deleted cell fails task 1 with its
  message, then the fixed notebook passes all four tasks and scores 50/50; and the 38-minute preset.
- Route budget: the session route is 194.7 KB gzipped (was 194.1).

Step C1 notes (2026-12-14):
- Emulator (in mocks `mocks/machine/cloud.ts`, the stand-in for moto in D3): S3, IAM, DynamoDB, Lambda (Python
  handlers whose reply is a literal `return {...}`), EC2 VPC, subnets and NAT gateways, STS. Region ap-south-1,
  account 000000000000, ids deterministic. New buckets follow the AWS defaults since April 2023: all four public
  access block settings on and ACLs off (`BucketOwnerEnforced`). So a public bucket policy fails with `AccessDenied`
  until `delete-public-access-block`, and `put-bucket-acl` fails with `AccessControlListNotSupported`. This is what
  students meet on real AWS, and the fest-site practice teaches it. Policy JSON is checked as IAM checks it
  (`MalformedPolicyDocument`, missing `Principal`, a resource outside the bucket). Explicit deny wins in
  `simulate-principal-policy`.
- `aws` (`mocks/machine/commands-cloud.ts`): the `s3` commands (`ls`, `mb`, `rb`, `cp`, `sync`, `mv`, `rm`,
  `website`) and the `s3api`, `iam`, `dynamodb`, `lambda`, `ec2` and `sts` operations that sections 2.2 and 5.5 use.
  - Parameters: `file://` and `fileb://`, shorthand and JSON.
  - Output: 4-space JSON, `--query` (simple paths) and `--output text`.
  - Errors: as aws-cli 2 prints them ("An error occurred (Code) when calling the Op operation: …"), exit code 254;
    usage errors exit 252.
  - Anything outside the subset says which operations this lab supports.
  - `zip` writes stored entries for `lambda create-function --zip-file`.
  - `curl` reaches the website endpoint (`<bucket>.s3-website.ap-south-1.localhost:4566`) and function URLs.
- `terraform` (`mocks/machine/terraform.ts`): `init`, `validate`, `fmt`, `plan`, `apply`, `destroy`, `output`,
  `state list` and `show`, on an HCL parser and evaluator.
  - The parser and evaluator cover interpolation, heredocs, references, `jsonencode`, `file` and `filemd5`,
    `var.` and `local.`.
  - Resource types: 20 `aws_*` types, listed in `KINDS`.
  - Plan output follows Terraform 1.10: `+`, `~`, `-/+` and `# forces replacement`, `(known after apply)`, and
    "No changes".
  - Errors use Terraform's boxes, with the source line.
  - The state lives in `terraform.tfstate`, and a refresh plans again what was deleted outside Terraform
    (Reset cloud).
  - Approval needs `-auto-approve` or a typed `yes`.
  - Other `aws_*` types say "Resource type not available in this lab".
- Checks: the eight `aws_*` types run against the emulator; `aws_iam_user_policy` simulates `allow` on the
  assessment's object, and also checks that the user cannot read another bucket or write. Tests in
  `mocks/machine/cloud.test.ts`: the fest-site commands with their output, the leaky-bucket setup with each check
  failing before the fix and passing after (by CLI and by Terraform), and the Terraform error boxes.
- Cost card (`PRICES` in `cloud.ts`, prices as of 2026-12-01, ₹84 to the dollar): the fest site is ₹180/month
  (website bucket ₹94, table ₹60, function ₹25, plus storage). The NAT gateway is $0.056/h in ap-south-1, so
  730 h comes to ₹3,434/month, not the ₹2,700 first written in section 2.2 (that figure used the us-east-1 price).
  The handlers serve `/cloud/resources`, `/cloud/cost` and practice reset from the machine's cloud.
- Left for C2 and C3: the Console, Credentials and Cost tabs, HCL highlighting, the Reset cloud button, the
  assessment and the four `cloud-*` presets.

Step C2 notes (2026-12-14):
- Tabs (`components/workspace/CloudTabs.tsx`, loaded on first open): Console and Credentials in practice and
  assessments, Cost in practice only (`toolsFor` in `Workspace.tsx`). The Console tab carries the resource count from
  the `resources` event.
- Console: resources grouped S3, IAM, Lambda, DynamoDB, EC2, VPC. A bucket always shows a public-access chip: red
  "Public" or green "Not public". That makes the fix visible, not just the problem. `admin_access` is red;
  `unencrypted`, `no_versioning`, `no_lifecycle` and `costly` are amber. "What's wrong?" opens one line per flag.
  The panel is light (`bg-surface`), like a cloud console, and is read-only.
- Refresh: every 5 s while shown, and at once when a command changes the cloud. The mock events stream compares the
  cloud's resources every second and sends `resources` with `cloudChanged: true` (contract `labs.ws.md`);
  `useSessionEvents` then invalidates `labsKeys.cloud(id)` (Console, Cost and the bar's summary).
- Credentials: the secret is masked until Show; Copy says "Copied. Never paste real keys into chats or code.". The
  note reads "These keys work only inside this lab." plus the real-AWS habit.
- Cost: the total, one line per resource, lines of ₹1,000 or more in amber with their note, and the price date in
  the footer.
- Practice bar: "ap-south-1 · N resources · ≈ ₹X/month" in place of the CPU, RAM and disk line. "Reset cloud" (with
  a confirmation that says the Terraform files stay) replaces "Reset machine". After it, `terraform apply`
  creates everything again. The status bar names aws-cli 2 and Terraform 1.10 from the environment's spec.
- HCL: `.tf`, `.tfvars` and `.hcl` open with Monaco's own `hcl` grammar (in `/monaco/vs` already). `.tfstate` opens
  as JSON. The file panel footer has a Cloud line.
- Tests: `components/workspace/CloudWorkspace.test.tsx` covers the tabs per mode, the red to green chip after a
  command, masked keys and copy, the ₹180 and NAT costs, Reset cloud and the helpers. `e2e/labs-cloud.spec.ts`
  (in `playwright.labs.config.ts`) runs "Ship the fest site" typed in the terminal: the bucket, sync and website;
  the malformed policy error, then the public policy (red chip); the table, function and function URL; ₹180, then
  ₹3,614 with the NAT gateway; blocking public access again (green); the credentials; the highlighted `main.tf`;
  and Reset cloud. It saves screenshots at each moment (`c2-*.png` in its test output).
- Left for C3: the assessment (per-task "Check task", one shared pool of checks) and the four `cloud-*` presets.

**Estimate:** N0 about 3 days (design, with the owner's review), N1–N5 about 12 days, C1–C3 about 9 days, T about
4 days. API switches run alongside, as the backend slices land.

---

## 9. Budgets and tests

- **Route budget:** the notebook workspace loads Monaco lazily (already split), DOMPurify (about 20 KB) and KaTeX
  only on demand. Target: the workspace route stays under the current lab route budget in
  `scripts/labs-bundle-check.mjs`. Pyodide and the mock cloud never reach a production build (the check already
  fails on mock code).
- **Unit tests:** message client, `.ipynb` round trip, output sanitiser, every new check evaluator, cost table,
  presets per state.
- **Playwright (mocks, `playwright.labs.config.ts`):** for each worked example, practice from S1 to S3 and back,
  and assessment from S5 to S6 to S7; the OOM card; the file-changed dialog; the leaky-bucket fix; the trainer's
  read-only view.
- **Playwright (real API, `playwright.labs-api.config.ts`):** the same two flows on the replay kernel and the fake
  cloud.
- **Locale:** none for these screens (D1: English only). The S1 page's non-lab text keeps its existing locale tests.

## 10. Risks

| Risk | What we do |
|---|---|
| Rich notebook output runs script in the portal's origin (XSS) | D6 (decided): sanitise HTML and never run JavaScript, with tests for known payloads. If interactive charts are wanted later, they need an output iframe on a separate sandbox origin and a new owner decision. |
| A 4 GB kernel is too small for real ML work | The OOM card teaches the limit. GPU and large work go to Kaggle and Colab (the card links to them). Multi-node style "more memory" requests can reuse `lab_requests` later. |
| Students rely on cell order that only works in their session | Fresh-kernel checks plus the first-time banner (5.4), as nbgrader does |
| The emulator behaves differently from real AWS | Checks test the state the lesson is about (public access, policies), not edge cases. AWS Academy stays reachable only where Cloud Lab is not served (one cloud card, owner 2026-12-14). The fidelity gaps found in testing are listed in the lab notes. |
| LocalStack licence or sign-in changes | D3 chooses moto by default. The emulator sits behind the agent, so switching changes no frontend code. |
| Mocks (Pyodide) hide real kernel failures | The same rule as v1.5 risk 4: the real-API Playwright run on the replay kernel, plus one manual run on a real `ai-cpu` hub before the pilot. |
| The trainer's notebook view shows a minor's work in practice | Decision 4 applies unchanged ("Ask to view" in practice). |
