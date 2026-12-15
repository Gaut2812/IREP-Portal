/**
 * Labs visual pass (plan §7). One test per page of "IREP Virtual Labs UI.pdf": open the screen on the mock layer,
 * assert the reference's visible text, and save docs/labs/reference/actual/pNN.png for a person to compare with
 * pNN.png (docs/labs/reference/compare.html). No pixel diff: font rendering differs.
 *
 * Needs a mocks-on web server: run with `-c playwright.labs.config.ts` (the default config ignores this file).
 * Text that differs from the reference on purpose (decisions in plan §2) is noted where it is asserted.
 */
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { loginAs } from "./helpers/auth";

const OUT = join(__dirname, "..", "..", "..", "docs", "labs", "reference", "actual");
mkdirSync(OUT, { recursive: true });

async function shot(page: Page, n: number | string, fullPage = false) {
  await page.waitForLoadState("networkidle").catch(() => {});
  // the mock preset pill and Next's dev indicator are not part of the design
  await page.addStyleTag({ content: '[data-testid="mock-dev-panel"], nextjs-portal { display: none !important; }' });
  await page.screenshot({ path: join(OUT, `p${typeof n === "number" ? String(n).padStart(2, "0") : n}.png`), fullPage });
}

/** Opens a lab route with a mock preset (the mock layer reads `?mock=`). */
async function open(page: Page, path: string, preset = "happy") {
  await page.goto(`${path}${path.includes("?") ? "&" : "?"}mock=${preset}`);
  await expect(page.getByText("Loading…")).toHaveCount(0, { timeout: 30_000 });
}

/** Text inside xterm's DOM rows. */
const terminalText = (page: Page) => page.locator(".xterm-rows").first();

async function typeInTerminal(page: Page, line: string) {
  await page.locator(".xterm-helper-textarea").first().focus();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}

/** Workspace rail (UI reference p5): Dashboard, Coding Lab, Virtual Labs, Discussions, and a chevron for the rest. */
async function expectShortRail(page: Page) {
  const rail = page.getByTestId("desktop-sidebar");
  await expect(rail.getByRole("link")).toHaveCount(4);
  for (const name of ["Dashboard", "Coding Lab", "Virtual Labs", "Discussions"]) await expect(rail.getByRole("link", { name })).toBeVisible();
  await expect(page.getByTestId("sidebar-user")).toHaveCount(0);
}

async function startPractice(page: Page, kind: "linux" | "docker_k8s", preset = "happy") {
  await open(page, "/student/labs", preset);
  await page.getByTestId(`launch-${kind}`).click();
  // Docker & K8s asks for the lab rules the first time
  if (await page.getByTestId("aup-accept").isVisible().catch(() => false)) {
    await page.getByTestId("aup-accept").check();
    await page.getByTestId("aup-submit").click();
  }
  await expect(page).toHaveURL(/\/student\/labs\/sessions\//, { timeout: 15_000 });
}

test.describe("student screens (p2–p9)", () => {
  test.beforeEach(async ({ page }) => { await loginAs(page, "student"); });

  test("p02 Virtual Labs", async ({ page }) => {
    await open(page, "/student/labs");
    const body = page.getByTestId("virtual-labs-v15");
    // Header differs on purpose (decision 1): "This month: N min · This week: X of 240 min".
    await expect(page.getByTestId("labs-usage")).toContainText("This week");
    await expect(body).toContainText("Assigned by your trainer");
    await expect(body).toContainText("Deploy and expose a web app");
    await expect(body).toContainText("Set by Arun Kumar · 4 tasks · 50 points");
    await expect(body).toContainText("Set by Arun Kumar · 5 tasks · 50 points · 45");
    await expect(body).toContainText("Not open yet");
    await expect(body).toContainText("Graded · 42 / 50");
    await expect(page.getByTestId("start-assessment")).toBeVisible();
    // one cloud card: Cloud Lab; the older "Cloud Sandbox" card is hidden while Cloud Lab is served (owner, 2026-12-14)
    await expect(page.getByTestId("practice-cloud")).toBeVisible();
    await expect(page.getByTestId("lab-lab_ai_notebook")).toHaveCount(0);
    await expect(page.getByTestId("lab-lab_cloud")).toHaveCount(0);
    await shot(page, 2);
  });

  test("p03 Launch progress", async ({ page }) => {
    await startPractice(page, "linux", "queue");
    const p = page.getByTestId("launch-progress");
    await expect(p).toContainText("Starting Linux Sandbox");
    for (const step of ["Checking access", "Waiting in queue", "Starting your machine", "Loading your home folder", "Ready"]) {
      await expect(p).toContainText(step);
    }
    await expect(page.getByTestId("launch-notify")).toBeVisible();
    // the reference shows the machine starting, after the queue
    await expect(page.getByTestId("launch-step-2")).toHaveAttribute("data-mark", "current", { timeout: 20_000 });
    await expect(page.getByTestId("launch-step-1")).toContainText(/Waited \d+ s/);
    await expect(page.getByTestId("launch-spec")).toContainText("Everything outside your home folder resets when the lab stops.");
    await expect(page.getByTestId("desktop-sidebar")).toHaveAttribute("data-collapsed", "false");   // portal frame while starting
    await shot(page, 3);
  });

  test("p04 Practice workspace (Linux)", async ({ page }) => {
    await startPractice(page, "linux");
    await expect(page.getByTestId("lab-status-bar")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Practice · anytime, no tasks")).toBeVisible();
    await expect(page.getByTestId("lab-extend")).toContainText("Extend +30 min");
    await expect(terminalText(page)).toContainText("priya@irep-linux", { timeout: 15_000 });
    await typeInTerminal(page, "cat /etc/os-release | head -2");
    await expect(terminalText(page)).toContainText('PRETTY_NAME="Ubuntu 24.04.1 LTS"');
    await typeInTerminal(page, "chmod +x practice.sh && ./practice.sh");
    await expect(terminalText(page)).toContainText("Done: 3 files, 12 KB");
    await expectShortRail(page);
    await expect(page.getByRole("treeitem", { name: /projects\// })).toBeVisible();
    await expect(page.getByText("backup.sh")).toBeVisible();
    await shot(page, 4);
  });

  test("p05 Practice workspace (Docker & Kubernetes)", async ({ page }) => {
    await startPractice(page, "docker_k8s");
    await expect(page.getByTestId("lab-status-bar")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Docker & Kubernetes Lab")).toBeVisible();
    for (const t of ["YAML", "Cluster", "Logs"]) await expect(page.getByRole("tab", { name: t })).toBeVisible();
    await expect(page.getByRole("treeitem", { name: /shop-app\// })).toBeVisible();
    await expect(page.getByText("Dockerfile").first()).toBeVisible();
    await expect(page.getByText("Home folder kept. Images, containers and the cluster reset when the lab stops.")).toBeVisible();
    await expect(page.getByTestId("lab-status-bar")).toContainText("Ctrl+Shift+Esc leave terminal");
    // the reference's terminal session, run from ~/shop-app
    await expect(terminalText(page)).toContainText("priya@", { timeout: 15_000 });
    await typeInTerminal(page, "cd shop-app");
    await typeInTerminal(page, "docker build -t shop-app:v1 .");
    await expect(terminalText(page)).toContainText("naming to docker.io/library/shop-app:v1");
    await typeInTerminal(page, "docker run -d -p 8080:5000 --name shop shop-app:v1");
    await typeInTerminal(page, "curl -s localhost:8080/health");
    await expect(terminalText(page)).toContainText('{"status": "ok"}');
    await typeInTerminal(page, "kubectl apply -f ../k8s/");
    await expect(terminalText(page)).toContainText("service/shop created");
    await typeInTerminal(page, "kubectl get pods");
    await expect(terminalText(page)).toContainText(/shop-[0-9a-f]+-[0-9a-z]{5}/);
    await expectShortRail(page);
    await shot(page, 5);
    // the chevron opens every section and closes them again
    await page.getByTestId("rail-more").click();
    await expect(page.getByTestId("desktop-sidebar").getByRole("link")).toHaveCount(13);
    await page.getByTestId("rail-more").click();
    await expect(page.getByTestId("desktop-sidebar").getByRole("link")).toHaveCount(4);
  });

  test("p05b Cluster tab after kubectl apply", async ({ page }) => {
    await startPractice(page, "docker_k8s");
    await expect(terminalText(page)).toContainText("priya@", { timeout: 20_000 });
    await typeInTerminal(page, "kubectl apply -f ~/k8s/");
    await expect(terminalText(page)).toContainText("service/shop created");
    await page.getByRole("tab", { name: "Cluster" }).click();
    await expect(page.getByTestId("k8s-Deployment/shop")).toBeVisible({ timeout: 10_000 });
  });

  test("p05c YAML tab: the Kubernetes schema worker runs and flags a wrong type", async ({ page }) => {
    // monaco-yaml's worker is pre-bundled into /monaco/yaml.worker.js (scripts/prepare-browser-assets.mjs); Turbopack would
    // ship it unbundled and it would fail to start.
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const worker = page.waitForEvent("worker", { predicate: (w) => w.url().endsWith("/monaco/yaml.worker.js"), timeout: 30_000 });
    await startPractice(page, "docker_k8s");
    await page.getByRole("tab", { name: "YAML" }).click();
    await expect(page.getByTestId("yaml-tab")).toBeVisible();
    await worker;
    type Mon = { editor: { getModels(): { uri: { scheme: string }; setValue(v: string): void }[]; getModelMarkers(f: { owner: string }): { message: string }[] } };
    await page.evaluate(() => {
      const m = (window as unknown as { monaco: Mon }).monaco.editor.getModels().find((x) => x.uri.scheme === "lab")!;
      m.setValue("apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: shop\nspec:\n  replicas: lots\n");
    });
    await expect.poll(
      () => page.evaluate(() => (window as unknown as { monaco: Mon }).monaco.editor.getModelMarkers({ owner: "yaml" }).map((x) => x.message).join(" | ")),
      { timeout: 15_000 },
    ).toMatch(/integer/i);
    expect(errors).toEqual([]);
  });

  test("p06 Lab states: idle warning", async ({ page }) => {
    await startPractice(page, "linux", "idle-warning");
    await expect(page.getByText("Still there?")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("idle-here")).toContainText("I'm here");
    await expect(page.getByTestId("idle-stop")).toContainText("Stop now");
    await expect(page.getByTestId("idle-dialog")).toContainText(/Nothing has happened for 15 minutes\. Your lab stops in \d:\d\d to free space for others\./);
    await shot(page, 6);
  });

  test("p06b Lab states: stopped", async ({ page }) => {
    await startPractice(page, "linux");
    await expect(terminalText(page)).toContainText("priya@irep-linux", { timeout: 20_000 });
    await page.getByTestId("lab-stop").click();
    await page.getByTestId("stop-confirm").click();
    const card = page.getByTestId("lab-ended");
    await expect(card).toContainText("Lab stopped");
    await expect(card).toContainText(/You stopped it at .+\. Your home folder \(.+\) is saved for next time\./);
    for (const b of ["Download files", "Virtual Labs", "Start again"]) await expect(card.getByText(b, { exact: true })).toBeVisible();
    await shot(page, "06b");
  });

  test("p06c Lab states: stopped by trainer", async ({ page }) => {
    await startPractice(page, "linux", "trainer-stop");
    const card = page.getByTestId("lab-ended");
    await expect(card).toContainText("Stopped by trainer", { timeout: 30_000 });
    await expect(card).toContainText("Arun Kumar stopped your lab");
    await expect(card.getByText("Back to Virtual Labs")).toBeVisible();
    await shot(page, "06c");
  });

  // The rest of the p6 sheet, one screenshot each (actual/p06d … p06k).
  test("p06d Lab states: reconnecting", async ({ page }) => {
    await startPractice(page, "linux", "terminal-drop");
    await expect(page.getByTestId("reconnect-strip")).toContainText("Reconnecting… your work is safe. Try 3 of 8.", { timeout: 30_000 });
    await shot(page, "06d");
  });

  test("p06e Lab states: weekly time used up", async ({ page }) => {
    await open(page, "/student/labs", "weekly-limit-reached");
    await page.getByTestId("launch-linux").click();
    const d = page.getByTestId("weekly-limit-dialog");
    await expect(d).toContainText("Weekly lab time used up");
    await expect(d).toContainText(/You used 240 of 240 minutes this week\. It resets .+\. Assigned assessments still open\./);
    await expect(page.getByTestId("ask-more-time")).toBeVisible();
    await expect(d.getByRole("button")).toHaveCount(2);   // the × and one action, as in the reference
    await shot(page, "06e");
  });

  test("p06f Lab states: trainer message", async ({ page }) => {
    await startPractice(page, "linux", "trainer-message");
    await expect(page.getByTestId("trainer-message")).toContainText("Arun Kumar", { timeout: 20_000 });
    await expect(terminalText(page)).toContainText("priya@irep-linux", { timeout: 15_000 });
    await shot(page, "06f");
  });

  test("p06g Lab states: maintenance", async ({ page }) => {
    await open(page, "/student/labs", "labs-unavailable");
    await expect(page.getByTestId("labs-maintenance")).toContainText(/Labs are under maintenance until .+\. Everything else in the portal works\./);
    await shot(page, "06g");
  });

  test("p06h Lab states: queue", async ({ page }) => {
    await startPractice(page, "linux", "queue");
    await expect(page.getByTestId("queue-strip")).toContainText(/You are #\d+ in the queue · about .+\. We'll notify you\./, { timeout: 10_000 });
    await shot(page, "06h");
  });

  test("p06i Lab states: submit for grading, no checks left", async ({ page }) => {
    await open(page, "/student/labs", "self-checks-exhausted");
    await page.getByTestId("continue-assessment").click();
    await page.getByTestId("intro-continue").click();
    await expect(page.getByTestId("task-panel")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("No checks left. You can still work and submit.")).toBeVisible();
    await page.getByTestId("submit-open").click();
    await expect(page.getByText("Submit for grading?")).toBeVisible();
    await expect(page.getByTestId("submit-unfinished")).toHaveText("Tasks 1, 2, 3 and 4 have not been checked yet. ");
    await expect(page.getByText("Keep working")).toBeVisible();
    await shot(page, "06i");
  });

  test("p06l Lab states: 5 minutes left", async ({ page }) => {
    await open(page, "/student/labs/assessments/asm-deploy-web", "assessment-5-min-left");
    await page.getByTestId("intro-start").click();
    await expect(terminalText(page)).toContainText("priya@irep-k8s", { timeout: 20_000 });
    await expect(page.getByText("5 minutes left. Your work is submitted automatically at 0:00.")).toBeVisible({ timeout: 20_000 });
    await shot(page, "06l");
  });

  test("p06j Lab states: 1 minute left, then time up", async ({ page }) => {
    await open(page, "/student/labs/assessments/asm-deploy-web", "assessment-time-up");
    await page.getByTestId("intro-start").click();
    await expect(terminalText(page)).toContainText("priya@irep-k8s", { timeout: 20_000 });
    await expect(page.getByText("1 minute left.")).toBeVisible({ timeout: 20_000 });
    await shot(page, "06j");
    const card = page.getByTestId("time-up");
    await expect(card).toContainText("Time is up. Your work was submitted.", { timeout: 60_000 });
    await expect(card).toContainText(/Graded on the lab as it was at .+: \d+ of 50\./);
    await shot(page, "06k");
    await page.getByTestId("see-result").click();
    await expect(page).toHaveURL(/\/result/);
    await expect(page.getByTestId("assessment-result")).toBeVisible();
  });

  test("p07 Assessment intro", async ({ page }) => {
    await open(page, "/student/labs/assessments/asm-deploy-web");
    const intro = page.getByTestId("assessment-intro");
    await expect(intro).toContainText("Deploy and expose a web app");
    await expect(intro).toContainText("Set by Arun Kumar · AI & DS · Sem 5 Batch");
    await expect(intro).toContainText("Tasks · 50 points");
    await expect(intro).toContainText("Create a Deployment named web using nginx:1.27");
    await expect(page.getByTestId("intro-start")).toBeVisible();
    await shot(page, 7);
  });

  test("p08 Assessment workspace (mid-assessment)", async ({ page }) => {
    await open(page, "/student/labs", "assessment-in-progress");
    await page.getByTestId("continue-assessment").click();
    await page.getByTestId("intro-continue").click();
    await expect(page.getByTestId("task-panel")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("assessment-timer")).toContainText(/3[78]:\d{2} left/);
    await expect(page.getByTestId("task-panel")).toContainText("Passed in last check");
    await expect(page.getByTestId("task-panel")).toContainText("Not yet: no Service named web found");
    await expect(page.getByTestId("task-panel")).toContainText("Not checked yet");
    await expect(page.getByTestId("submit-open")).toContainText("Submit for grading");
    // focus mode: the rail keeps only Virtual Labs while the assessment runs
    await expect(page.getByTestId("desktop-sidebar").getByRole("link")).toHaveCount(1);
    await expect(page.getByTestId("sidebar-user")).toHaveCount(0);
    await shot(page, 8);
  });

  test("p09 Result", async ({ page }) => {
    // The mock's graded assessment is Shell scripting basics (42 / 50); p9 shows Deploy at 35 / 50.
    await open(page, "/student/labs/assessments/asm-shell-basics/result");
    const r = page.getByTestId("assessment-result");
    await expect(r).toContainText("Graded");
    await expect(r).toContainText("of 50");
    await expect(page.getByTestId("result-line")).toContainText(/tasks passed/);
    await expect(page.getByTestId("result-feedback")).toContainText("Trainer feedback");
    await shot(page, 9);
  });
});

test.describe("trainer Lab board (p10–p14)", () => {
  test.beforeEach(async ({ page }) => { await loginAs(page, "trainer"); });

  test("p10 Live sessions with the read-only view", async ({ page }) => {
    await open(page, "/trainer/labs", "assessment-in-progress");
    const board = page.getByTestId("lab-board-v15");
    await expect(page.getByTestId("board-tab-live")).toContainText(/Live sessions · \d+/);
    for (const t of ["+15 min for all", "Message all", "Lab server lost", "Give retry", "2 / 4 tasks"]) await expect(board).toContainText(t);
    await expect(board).toContainText(/In assessment · \d+/);
    await board.getByRole("row", { name: /Priya R/ }).getByRole("button", { name: "View" }).click();
    await expect(board).toContainText("View only");
    await expect(board).toContainText("Live view only. Nothing is recorded.");
    await expect(board).toContainText("Message to Priya");
    await shot(page, 10);
  });

  test("p11 Assessments and builder", async ({ page }) => {
    await open(page, "/trainer/labs?tab=assessments&edit=asm-users-groups");
    const table = page.getByTestId("assessments-table");
    await expect(table).toContainText("4 tasks · 50 pts · 60 min");
    await expect(table).toContainText("Docker & K8s");
    // the mock keeps the reference's window between 10:00 and 16:30 IST, and centres it on now at other hours
    const ist = new Date(Date.now() + 5.5 * 3600_000), minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    await expect(table).toContainText(minutes >= 600 && minutes < 990 ? /Today 10 AM – 5 PM/ : /Today \d{1,2}(:\d\d)? [AP]M – /);
    await expect(table).toContainText("Scheduled");
    const builder = page.getByTestId("builder");
    for (const t of ["Test it in a lab", "Save draft", "Publish to batch", "Linux Sandbox", "Docker & Kubernetes", "Checks before submit",
      "Setup before the student starts (optional)", "+ Add task", "Check: User exists", "user=ravi"]) {
      await expect(builder).toContainText(t);
    }
    await shot(page, 11, true);
  });

  test("p12 Results", async ({ page }) => {
    await open(page, "/trainer/labs?tab=assessments&results=asm-deploy-web");
    const v = page.getByTestId("results-view");
    for (const t of ["Deploy and expose a web app · Results", "Export CSV", "Auto-submitted (time up)", "Not started",
      "1. Deployment web", "2. 3 replicas", "3. NodePort 30080", "4. Readiness probe", "was hard for most of the batch", "By student"]) {
      await expect(v).toContainText(t);
    }
    await expect(v).toContainText(/\d+ of 30/);
    await expect(v).toContainText(/\d+ of 50/);
    await shot(page, 12);
    await v.getByTestId("feedback").first().click();
    await expect(page.getByTestId("feedback-dialog")).toContainText("/ 50 (reason needed)");
  });

  test("p13 Access requests", async ({ page }) => {
    await open(page, "/trainer/labs?tab=requests");
    const r = page.getByTestId("requests-tab");
    for (const t of ["Students ask for labs or limits beyond their semester. Every decision is logged and the student is notified.",
      "Multi-node cluster", "Uses 2 vCPU · 5 GB for up to 90 min · asked 10 min ago", "Extra lab time",
      "Used 240 of 240 min this week · asked 1 h ago", "Cyber Range", "Rules signed ✓ · Parent co-signed ✓ (under 18) · asked yesterday",
      "Decided this week: 7 approved · 1 denied", "View history"]) {
      await expect(r).toContainText(t);
    }
    await expect(page.getByTestId("requests-count")).toHaveText("3");
    await shot(page, 13);
  });

  test("p14 Usage", async ({ page }) => {
    await open(page, "/trainer/labs?tab=usage");
    const u = page.getByTestId("usage-tab");
    for (const t of ["Lab hours this month", "412 h", "Average per student", "Most at once (Sat)", "26", "Failed launches", "0.6%",
      "Lab hours by day · last 7 days", "Weekly time by student", "request open", "Students with 0 min in 2 weeks also appear in At-Risk Students."]) {
      await expect(u).toContainText(t);
    }
    await shot(page, 14);
  });
});

test.describe("flow pass (p1)", () => {
  test("student practice: launch, work, stop, start again", async ({ page }) => {
    await loginAs(page, "student");
    await startPractice(page, "linux");
    await expect(terminalText(page)).toContainText("priya@irep-linux", { timeout: 20_000 });
    await page.getByTestId("lab-stop").click();
    await page.getByTestId("stop-confirm").click();
    await expect(page.getByTestId("lab-ended")).toContainText("Your lab has stopped");
    await expect(page.getByTestId("ended-again")).toBeVisible();
  });

  test("student assessment: intro, start, check, submit, result", async ({ page }) => {
    await loginAs(page, "student");
    await open(page, "/student/labs/assessments/asm-deploy-web");
    await page.getByTestId("intro-start").click();
    await expect(page.getByTestId("task-panel")).toBeVisible({ timeout: 20_000 });
    await expect(terminalText(page)).toContainText("$", { timeout: 15_000 });
    await typeInTerminal(page, "kubectl create deployment web --image=nginx:1.27 --replicas=3");
    await page.getByTestId("check-work").click();
    await expect(page.getByTestId("checks-left")).toContainText("2 of 3");
    await page.getByTestId("submit-open").click();
    await page.getByTestId("submit-confirm").click();
    await expect(page).toHaveURL(/\/result$/, { timeout: 15_000 });
    await expect(page.getByTestId("assessment-result")).toBeVisible();
  });

  test("trainer: assessments, results, back; requests; usage", async ({ page }) => {
    await loginAs(page, "trainer");
    await open(page, "/trainer/labs");
    await page.getByTestId("board-tab-assessments").click();
    await page.getByTestId("assessment-row-asm-deploy-web").getByTestId("open-results").click();
    await expect(page.getByTestId("results-view")).toBeVisible();
    await page.getByTestId("results-back").click();
    await expect(page.getByTestId("assessments-table")).toBeVisible();
    await page.getByTestId("board-tab-requests").click();
    await page.getByTestId("request-req-rahul").getByTestId("approve").click();
    await expect(page.getByTestId("lab-toast")).toContainText("Approved for Rahul P.");
    await page.getByTestId("board-tab-usage").click();
    await expect(page.getByTestId("usage-tab")).toBeVisible();
  });
});
