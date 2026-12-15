/**
 * AI Notebook practice, end to end on the mock layer (docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md step N3):
 * the starter notebook of §2.1 runs in real Python (Pyodide in a Web Worker, loaded from jsDelivr, so this needs
 * the network): pandas reads the read-only dataset, matplotlib draws the class balance, scikit-learn trains the
 * baseline, and a model saved by a cell appears in the file panel. Output safety (D6) is checked on a real kernel.
 *
 * Step N4: the Datasets and Variables panels, the RAM bar, "Open in JupyterLab", pip's note in the terminal, and the
 * states of plan §5.3 from their presets (out of memory, file changed in JupyterLab, connection drop, slow cell).
 *
 * Step N5: the "Build a spam filter" assessment (§2.1, §5.4): checks run the saved notebook in a fresh kernel, so a
 * cell deleted after it ran fails task 1 with its message; the finished notebook scores 50/50.
 *
 *   pnpm exec playwright test -c playwright.labs.config.ts labs-notebook
 */
import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "./helpers/auth";

/** Launches AI Notebook practice with a mock preset and waits for Python. */
async function launchNotebook(page: Page, preset: string) {
  await loginAs(page, "student");
  await page.goto(`/student/labs?mock=${preset}`);
  await expect(page.getByText("Loading…")).toHaveCount(0, { timeout: 30_000 });
  await page.getByTestId("launch-ai_notebook").click();
  await expect(page).toHaveURL(/\/student\/labs\/sessions\//, { timeout: 15_000 });
  const nb = page.getByTestId("notebook");
  await expect(nb).toHaveAttribute("data-kernel", "idle", { timeout: 30_000 });
  return { nb, cells: page.getByTestId("nb-cell") };
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => { errors.push(`dialog: ${d.message()}`); void d.dismiss(); });
  return errors;
}

test("AI Notebook practice: the starter notebook runs end to end", async ({ page }) => {
  test.setTimeout(300_000);   // Pyodide, pandas, matplotlib and scikit-learn download on the first run
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => { errors.push(`dialog: ${d.message()}`); void d.dismiss(); });

  await loginAs(page, "student");
  await page.goto("/student/labs?mock=happy");
  await expect(page.getByText("Loading…")).toHaveCount(0, { timeout: 30_000 });
  await page.getByTestId("launch-ai_notebook").click();
  await expect(page).toHaveURL(/\/student\/labs\/sessions\//, { timeout: 15_000 });

  // the practice lab opens its starter notebook first (plan §5.3)
  const nb = page.getByTestId("notebook");
  await expect(nb).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("tab", { name: /getting-started\.ipynb/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Getting started: SMS spam" })).toBeVisible();
  await expect(nb).toHaveAttribute("data-kernel", "idle", { timeout: 30_000 });
  await expect(page.getByTestId("lab-status-bar")).toContainText("Python ready");

  const cells = page.getByTestId("nb-cell");
  /** Monaco loads on first use: type only once the cell's editor has the focus. */
  const editing = (i: number) => expect(cells.nth(i).locator(".monaco-editor")).toHaveClass(/\bfocused\b/, { timeout: 30_000 });
  await page.getByTestId("nb-run-all").click();
  await expect(cells.nth(1)).toHaveAttribute("data-status", "ok", { timeout: 180_000 });
  await expect(cells.nth(1).getByTestId("nb-outputs")).toContainText("(500, 2)");
  await expect(cells.nth(1).getByTestId("nb-count")).toHaveText("[1]");
  await expect(cells.nth(2)).toHaveAttribute("data-status", "ok", { timeout: 120_000 });
  await expect(cells.nth(2).getByTestId("nb-image")).toBeVisible();   // matplotlib's bar chart, as image/png
  await expect(cells.nth(3)).toHaveAttribute("data-status", "ok", { timeout: 180_000 });
  await expect(cells.nth(3).getByTestId("nb-outputs")).toContainText("MultinomialNB");
  await expect(page.getByTestId("nb-save-state")).toHaveText("All changes saved", { timeout: 10_000 });

  // N4: the Variables panel lists what the cells made; Datasets are read-only with Copy path; RAM is a bar
  const vars = page.getByTestId("nb-variables");
  await expect(vars.getByRole("listitem", { name: "df: DataFrame" })).toContainText("(500, 2)");
  await expect(vars.getByRole("listitem", { name: "model: Pipeline" })).toBeVisible();
  await expect(vars).not.toContainText("pd");   // modules are left out
  const datasets = page.getByTestId("nb-datasets");
  await expect(datasets).toContainText("sms-spam");
  await expect(datasets).toContainText("Read-only");
  await datasets.getByRole("button", { name: "Copy the path of train.csv" }).click();
  await expect(page.getByText("Path copied: /datasets/sms-spam/train.csv")).toBeVisible();
  await expect(page.getByTestId("lab-ram")).toHaveAttribute("data-tone", "ok");
  await expect(page.getByTestId("lab-ram").getByRole("meter")).toBeVisible();

  // "Open in JupyterLab" opens a new tab (in mocks, a page that says where JupyterLab would be)
  const popup = page.waitForEvent("popup");
  await page.getByTestId("nb-open-jupyterlab").click();
  const lab = await popup;
  await expect(lab.getByRole("heading", { name: "JupyterLab" })).toBeVisible();
  await expect(lab.locator("body")).toContainText("notebooks/getting-started.ipynb");
  await lab.close();

  // a new cell saves the model to the home folder: the file panel shows it (assessment task 3 in §2.1)
  await page.getByTestId("nb-add-code-end").click();
  await expect(cells).toHaveCount(5);
  await editing(4);
  await page.keyboard.type("import joblib\njoblib.dump(model, '../model.joblib')");
  await page.keyboard.press("Shift+Enter");
  await expect(cells.nth(4)).toHaveAttribute("data-status", "ok", { timeout: 120_000 });
  await expect(cells.nth(4).getByTestId("nb-outputs")).toContainText("model.joblib");
  await expect(page.getByRole("treeitem", { name: /model\.joblib/ })).toBeVisible({ timeout: 10_000 });

  // a mistake shows the error (one-liners: Monaco indents as Playwright types)
  await expect(cells).toHaveCount(6);   // Shift+Enter on the last cell added one, in edit mode
  await editing(5);
  await page.keyboard.type("int('spam')");
  await page.keyboard.press("Control+Enter");
  await expect(cells.nth(5)).toHaveAttribute("data-status", "error", { timeout: 30_000 });
  await expect(cells.nth(5).getByTestId("nb-error")).toContainText("ValueError: invalid literal for int() with base 10: 'spam'");

  // D6 on the real kernel: an object's _repr_html_ is shown sanitised; its script and onerror never run
  await page.keyboard.press("Escape");
  await page.keyboard.press("b");
  await page.keyboard.press("Enter");
  await editing(6);
  await page.keyboard.type(`type('Evil', (), {'_repr_html_': lambda self: '<b>bold</b><img src=x onerror="alert(1)"><script>alert(2)</script>'})()`);
  await page.keyboard.press("Control+Enter");
  const evil = cells.nth(6);
  await expect(evil).toHaveAttribute("data-status", "ok", { timeout: 30_000 });
  const html = evil.getByTestId("nb-html");
  await expect(html).toContainText("bold");
  expect(await html.innerHTML()).toBe("<b>bold</b>");   // the img lost its address and is dropped; the script never arrives

  // completion comes from the kernel, on Tab as in Jupyter (no popup while typing)
  await page.keyboard.press("Escape");
  await page.keyboard.press("b");
  await page.keyboard.press("Enter");
  await editing(7);
  await page.keyboard.type("df.sha");
  await expect(page.locator(".suggest-widget")).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(page.locator(".suggest-widget .monaco-list-row").first()).toContainText("df.shape", { timeout: 15_000 });
  await page.keyboard.press("Tab");   // accept
  await page.keyboard.press("Control+Enter");
  await expect(cells.nth(7).getByTestId("nb-outputs")).toContainText("(500, 2)", { timeout: 30_000 });

  // the terminal: no internet, so pip install says where packages come from
  await page.getByRole("tab", { name: /Terminal 1/ }).click();
  await page.locator(".xterm-helper-textarea").first().focus();
  await page.keyboard.type("pip install torch");
  await page.keyboard.press("Enter");
  await expect(page.locator(".xterm-rows").first()).toContainText("lab's mirror", { timeout: 15_000 });

  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});

test("AI Notebook: a cell too big for the lab shows the out-of-memory card; restart brings Python back", async ({ page }) => {
  test.setTimeout(300_000);
  const errors = watchErrors(page);
  const { nb, cells } = await launchNotebook(page, "notebook-oom");
  await expect(page.getByTestId("lab-ram")).toContainText("/ 1.5 GB");
  await page.getByTestId("nb-run-all").click();
  await expect(cells.nth(3)).toHaveAttribute("data-status", "ok", { timeout: 240_000 });
  console.log("RAM after the starter cells:", await page.getByTestId("lab-ram").textContent());
  const card = page.getByTestId("nb-kernel-died");
  await expect(card).toHaveAttribute("data-reason", "oom", { timeout: 60_000 });
  await expect(card).toContainText("Your notebook ran out of memory (1.5 GB)");
  await expect(nb).toHaveAttribute("data-kernel", "dead");
  await expect(page.getByTestId("lab-status-bar")).toContainText("Python stopped");
  await card.getByTestId("nb-died-restart").click();
  await expect(nb).toHaveAttribute("data-kernel", "idle", { timeout: 30_000 });
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId("nb-variables")).toContainText("Run a cell to see its variables here.");
  expect(errors).toEqual([]);
});

test("AI Notebook: a notebook changed in JupyterLab asks before overwriting; Load theirs shows their version", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  const { cells } = await launchNotebook(page, "notebook-file-changed");
  await cells.nth(0).dblclick();   // edit the text cell: the autosave meets JupyterLab's newer file
  await expect(cells.nth(0).locator(".monaco-editor")).toHaveClass(/\bfocused\b/, { timeout: 30_000 });
  await page.keyboard.type(" Edited here.");
  const dialog = page.getByTestId("nb-conflict");
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(dialog).toContainText("This notebook changed in JupyterLab");
  await dialog.getByTestId("nb-load-theirs").click();
  await expect(dialog).toHaveCount(0);
  await expect(cells.nth(0)).toContainText("Note added in JupyterLab.");
  await expect(page.getByTestId("nb-save-state")).toHaveText("All changes saved");
  expect(errors).toEqual([]);
});

test("AI Notebook: the kernel connection drops while a cell runs; it reconnects and the cell finishes", async ({ page }) => {
  test.setTimeout(300_000);
  const errors = watchErrors(page);
  const { nb, cells } = await launchNotebook(page, "notebook-connection-drop");
  await page.getByTestId("nb-run-all").click();
  await expect(page.getByTestId("nb-reconnecting")).toContainText("Kernel connection lost, reconnecting… running cells keep running.", { timeout: 30_000 });
  await expect(page.getByTestId("nb-reconnecting")).toHaveCount(0, { timeout: 60_000 });
  await expect(cells.nth(3)).toHaveAttribute("data-status", "ok", { timeout: 240_000 });
  await expect(nb).toHaveAttribute("data-kernel", "idle");
  expect(errors).toEqual([]);
});

test("AI Notebook: a cell running over a minute turns the status bar amber; Interrupt stops it", async ({ page }) => {
  test.setTimeout(300_000);
  const errors = watchErrors(page);
  await page.clock.install();   // time flows as usual; fastForward skips the minute
  const { cells } = await launchNotebook(page, "notebook-kernel-slow");
  await page.getByTestId("nb-run-all").click();
  const slow = cells.nth(4);
  await expect(slow).toHaveAttribute("data-status", "running", { timeout: 240_000 });
  await expect(page.getByTestId("nb-slow-cell")).toHaveCount(0);
  await page.clock.fastForward("01:05");
  await expect(page.getByTestId("nb-slow-cell")).toContainText(/Still running cell 5 \(1 min \d+ s\)/);
  await page.getByTestId("nb-slow-interrupt").click();
  await expect(slow).toHaveAttribute("data-status", "error", { timeout: 30_000 });
  await expect(slow.getByTestId("nb-error")).toContainText("KeyboardInterrupt");
  await expect(page.getByTestId("nb-slow-cell")).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** Opens the spam filter assessment's workspace from its intro page and waits for Python. */
async function openSpamAssessment(page: Page, preset: string) {
  await loginAs(page, "student");
  await page.goto(`/student/labs/assessments/asm-spam-filter?mock=${preset}`);
  await expect(page.getByTestId("assessment-intro")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId(preset === "notebook-assessment" ? "intro-start" : "intro-continue").click();
  await expect(page).toHaveURL(/\/student\/labs\/sessions\//, { timeout: 15_000 });
  await expect(page.getByTestId("assessment-workspace")).toBeVisible({ timeout: 30_000 });
  const nb = page.getByTestId("notebook");
  await expect(nb).toHaveAttribute("data-kernel", "idle", { timeout: 30_000 });
  return { nb, cells: page.getByTestId("nb-cell") };
}

test("AI Notebook assessment: a deleted cell fails task 1, the finished notebook scores 50/50", async ({ page }) => {
  test.setTimeout(600_000);   // real Python: the notebook in the tab, then each check's fresh kernel
  const errors = watchErrors(page);
  const { cells } = await openSpamAssessment(page, "notebook-assessment");

  // S6 for notebooks: spam.ipynb first, the kind line, the banner, Datasets kept, no JupyterLab
  await expect(page.getByRole("tab", { name: /spam\.ipynb/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("assessment-workspace")).toContainText("AI Notebook · Python 3.12");
  await expect(page.getByTestId("nb-check-banner")).toContainText("Checks run your saved notebook from top to bottom in a fresh kernel.");
  await expect(page.getByTestId("nb-datasets")).toContainText("sms-spam");
  await expect(page.getByTestId("nb-open-jupyterlab")).toHaveCount(0);
  await expect(page.getByTestId("checks-left")).toHaveText("Checks left: 3 of 3");

  const editing = (i: number) => expect(cells.nth(i).locator(".monaco-editor")).toHaveClass(/\bfocused\b/, { timeout: 30_000 });
  /** Replaces cell i's code (clicking its code opens the editor) and runs it with Shift+Enter. */
  const run = async (i: number, code: string, timeout = 180_000) => {
    await cells.nth(i).locator(".bg-term-bg").first().click();
    await editing(i);
    await page.keyboard.press("Control+a");
    await page.keyboard.type(code);
    await page.keyboard.press("Shift+Enter");
    await expect(cells.nth(i)).toHaveAttribute("data-status", "ok", { timeout });
  };

  // the starter has the brief and `import pandas as pd`; load, de-duplicate, then delete the loading cell
  await cells.nth(1).getByTestId("nb-run-cell").click();
  await expect(cells.nth(1)).toHaveAttribute("data-status", "ok", { timeout: 180_000 });
  await page.getByTestId("nb-add-code-end").click();
  await run(2, "df = pd.read_csv('/datasets/sms-spam/train.csv')");
  await run(3, "df = df.drop_duplicates(); df.shape");
  await expect(cells.nth(3).getByTestId("nb-outputs")).toContainText("(480, 2)");
  await page.keyboard.press("Escape");
  await cells.nth(2).click({ position: { x: 4, y: 4 } });
  await cells.nth(2).getByTestId("nb-delete-cell").click();
  await expect(cells).toHaveCount(4);   // brief, import, dedupe, the empty new cell (Check saves it first)

  await page.getByTestId("check-work").click();
  await expect(page.getByTestId("check-work")).toHaveText("Running your notebook…");
  const t1 = page.getByTestId("task-t1");
  await expect(t1).toHaveAttribute("data-status", "fail", { timeout: 240_000 });
  await expect(t1.getByTestId("task-message")).toHaveText("Not yet: df is not defined when the notebook runs from the top. Did you delete a cell?");
  await expect(page.getByTestId("checks-left")).toHaveText("Checks left: 2 of 3");

  // fix it: load inside the dedupe cell, then the chart, the model and the predictions (one-liners: Monaco indents)
  await run(2, "df = pd.read_csv('/datasets/sms-spam/train.csv').drop_duplicates(); df.shape");
  await expect(cells.nth(2).getByTestId("nb-outputs")).toContainText("(480, 2)");
  await run(3, "df['label'].value_counts().plot(kind='bar', title='Class balance')");
  await expect(cells.nth(3).getByTestId("nb-image")).toBeVisible();
  await run(4, "from sklearn.feature_extraction.text import TfidfVectorizer; from sklearn.naive_bayes import MultinomialNB; from sklearn.pipeline import make_pipeline; import joblib");
  await run(5, "model = make_pipeline(TfidfVectorizer(), MultinomialNB()).fit(df['text'], df['label']); joblib.dump(model, 'model.joblib')");
  await run(6, "test = pd.read_csv('/datasets/sms-spam/test.csv'); pd.DataFrame({'id': test['id'], 'label': model.predict(test['text'])}).to_csv('predictions.csv', index=False)");

  await page.getByTestId("check-work").click();
  for (const t of ["t1", "t2", "t3", "t4"]) {
    await expect(page.getByTestId(`task-${t}`)).toHaveAttribute("data-status", "pass", { timeout: 240_000 });
  }
  await expect(page.getByTestId("checks-left")).toHaveText("Checks left: 1 of 3");

  await page.getByTestId("submit-open").click();
  await page.getByTestId("submit-confirm").click();
  await expect(page).toHaveURL(/\/assessments\/asm-spam-filter\/result/, { timeout: 240_000 });
  await expect(page.getByTestId("result-task-t4").getByTestId("result-points")).toHaveText("F1 1.00 · 20 / 20");
  await expect(page.locator("body")).toContainText("50");
  for (const t of ["t1", "t2", "t3", "t4"]) await expect(page.getByTestId(`result-task-${t}`)).toBeVisible();
  expect(errors).toEqual([]);
});

test("AI Notebook assessment: 2 of 4 passed, 38 minutes left", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  const { cells } = await openSpamAssessment(page, "notebook-assessment-38min");
  await expect(page.getByTestId("assessment-timer")).toContainText(/^3[78]:\d{2} left/);
  await expect(page.getByTestId("checks-left")).toHaveText("Checks left: 2 of 3");
  await expect(page.getByTestId("task-t1")).toHaveAttribute("data-status", "pass");
  await expect(page.getByTestId("task-t2")).toHaveAttribute("data-status", "pass");
  await expect(page.getByTestId("task-t3")).toHaveAttribute("data-status", "not_checked");
  await expect(page.getByTestId("task-t4")).toHaveAttribute("data-status", "not_checked");
  await expect(cells).toHaveCount(3);
  await expect(cells.nth(1)).toContainText("drop_duplicates");
  expect(errors).toEqual([]);
});
