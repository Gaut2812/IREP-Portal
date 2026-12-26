import { expect, test, type FrameLocator, type Page } from "@playwright/test";
import { loginAs } from "./helpers/auth";

/** Real workspace execution through the UI. Needs the stack from scripts/start-irep.ps1 (see docs/VIRTUAL_LAB_FUNCTIONALITY_REPORT.md). */
test.skip(process.env.IREP_LOCAL_CHECK !== "1", "Requires the local workspace services");
test.use({ trace: "off", actionTimeout: 15000, viewport: { width: 1440, height: 900 } });
test.setTimeout(150000);
const api = (process.env.PLAYWRIGHT_API_URL || "http://localhost:8018/api/v1") + "/dev/labs/workspaces";
const shot = (page: Page, name: string) =>
  page.screenshot({ path: "../../docs/verification/virtual-lab/exec-" + name + ".png" });

async function workspace(page: Page, identifier = "priya.r@demo.edu", lab = "py") {
  const { token } = await loginAs(page, "student", { identifier });
  const headers = { Authorization: "Bearer " + token };
  const post = (action: string, data: object = {}) => page.request.post(api + "/" + action, { headers, data, timeout: 60000 });
  const active = (await (await page.request.get(api, { headers })).json()).active;
  if (active) await post("stop", { project: active.project });
  page.on("response", (r) => {
    if (/localhost:19842/.test(r.url()) && r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname.slice(0, 100));
  });
  page.on("requestfailed", (r) => {
    if (/localhost:19842/.test(r.url())) console.log(r.failure()?.errorText, new URL(r.url()).pathname.slice(0, 100));
  });
  await page.goto("/student/labs");
  await page.getByTestId("lab-" + lab).getByRole("button", { name: "New project" }).click();
  await page.getByLabel("Project name").fill("Execution check");
  const next = page.getByRole("dialog").getByRole("button", { name: "Next" });
  for (let i = 0; i < 5; i++) await next.click();
  await page.getByText("Create & open").click();
  await page.waitForURL("**/labs/projects/*");
  const project = page.url().split("/").at(-1)!;
  const ide = page.frameLocator('iframe[title="OpenVSCode Server"]');
  await expect(ide.locator(".monaco-workbench")).toBeVisible({ timeout: 45000 });
  await expect(ide.getByRole("treeitem", { name: "main.py" })).toBeVisible({ timeout: 30000 });
  return { project, ide, post };
}
async function write(page: Page, ide: FrameLocator, text: string) {
  await ide.locator(".monaco-editor .view-lines").first().click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await page.keyboard.insertText(text);
}
async function newFile(page: Page, ide: FrameLocator, name: string, text: string) {
  await ide.locator(".explorer-folders-view .monaco-list").first().click({ position: { x: 100, y: 250 } });
  await ide.getByRole("button", { name: /New File/ }).first().click();
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
  await expect(ide.getByRole("tab", { name: new RegExp(name.split("/").at(-1)!) })).toBeVisible();
  await write(page, ide, text);
}
const runButton = (ide: FrameLocator) => ide.getByRole("button", { name: /^Run File/ }).first();
const output = (ide: FrameLocator) => ide.locator(".integrated-terminal .xterm-rows").last();

test("A student creates main.py, clicks Run and sees HI", async ({ page }) => {
  const { ide, post, project } = await workspace(page);
  try {
    // Start from nothing: remove the starter file, then create main.py by hand.
    await ide.getByRole("treeitem", { name: "main.py" }).click();
    await page.keyboard.press("Delete");
    const confirm = ide.getByRole("button", { name: /^(Delete|Move to Trash)/ }).last();
    await confirm.click({ timeout: 4000 }).catch(() => {});
    await expect(ide.getByRole("treeitem", { name: "main.py" })).toHaveCount(0);
    await newFile(page, ide, "main.py", 'print("HI")');
    await runButton(ide).click();
    await expect(output(ide)).toContainText("HI", { timeout: 20000 });
    await expect(output(ide)).toContainText("main.py exited with code 0");
    await shot(page, "hi");
    const files = (await (await post("snapshot", { project })).json()).files;
    expect(files.find((f: { path: string }) => f.path === "main.py").text).toBe('print("HI")');
  } catch (e) {
    await shot(page, "hi-failed");
    throw e;
  } finally {
    await post("delete", { project });
  }
});

/** Type in the focused terminal as one paste, so a late editor notification cannot steal single keys. */
async function type(ide: FrameLocator, text: string, enter = true) {
  const input = ide.locator(".integrated-terminal .xterm-helper-textarea").last();
  await input.focus();
  await input.evaluate((target, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, text);
  await ide.locator("body").evaluate(() => new Promise((done) => setTimeout(done, 400))); // The editor pastes asynchronously.
  if (enter) await input.press("Enter");
}
async function terminal(page: Page, ide: FrameLocator) {
  await ide.locator(".explorer-folders-view .monaco-list").first().click({ position: { x: 100, y: 250 } });
  await page.keyboard.press("Control+Shift+Backquote");
  await expect(output(ide)).toContainText("lab:", { timeout: 25000 });
}

test("Input, errors and the Stop button", async ({ page }) => {
  const { ide, post, project } = await workspace(page, "uma.s@demo.edu");
  try {
    await ide.getByRole("treeitem", { name: "main.py" }).dblclick();
    await write(page, ide, 'name = input("Name? ")\nprint("Hello", name)');
    await runButton(ide).click();
    await expect(output(ide)).toContainText("Name?", { timeout: 20000 });
    await type(ide, "Kavya");
    await expect(output(ide)).toContainText("Hello Kavya");
    await shot(page, "input");
    await write(page, ide, 'value = = "x"');
    await runButton(ide).click();
    await expect(output(ide)).toContainText("SyntaxError", { timeout: 20000 });
    await expect(output(ide)).toContainText("exited with code 1");
    await shot(page, "error");
    await write(page, ide, 'print("looping", flush=True)\nwhile True: pass');
    await runButton(ide).click();
    await expect(output(ide)).toContainText("looping", { timeout: 20000 });
    await ide.getByRole("button", { name: /^Stop Running Program/ }).first().click();
    await expect(ide.getByText(/Run · /)).toBeVisible({ timeout: 10000 });
    // The next run proves that the endless program no longer holds the terminal.
    await write(page, ide, 'print("after stop")');
    await runButton(ide).click();
    await expect(output(ide)).toContainText("after stop", { timeout: 20000 });
  } catch (e) {
    await shot(page, "input-failed");
    throw e;
  } finally {
    await post("delete", { project });
  }
});

test("Terminal keys, second terminal, page refresh and network loss", async ({ page, context }) => {
  const { ide, post, project } = await workspace(page, "vijay.r@demo.edu");
  try {
    await terminal(page, ide);
    await type(ide, "mkdir -p project_one && cd project_one && pwd && tty && stty size");
    await expect(output(ide)).toContainText("/workspace/project_one");
    await expect(output(ide)).toContainText("/dev/pts/");
    await type(ide, "sleep 300");
    await page.waitForTimeout(1000);
    await page.keyboard.press("Control+c");
    await page.waitForTimeout(500);
    await type(ide, "echo code=$?");
    await expect(output(ide)).toContainText("code=130");
    await type(ide, "cd /workspace/proj", false);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await type(ide, "clear; echo at:$PWD");
    await expect(output(ide)).toContainText("at:/workspace/project_one");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(output(ide)).toContainText("cd /workspace/project_one");
    await page.keyboard.press("Control+c");
    await type(ide, "KEEP=before-refresh; echo saved > note.txt");
    await page.waitForTimeout(1500);

    await page.reload();
    await expect(ide.locator(".monaco-workbench")).toBeVisible({ timeout: 45000 });
    await expect(ide.getByRole("treeitem", { name: "project_one" })).toBeVisible({ timeout: 30000 });
    await expect(output(ide)).toContainText("lab:", { timeout: 30000 });
    await type(ide, "clear; echo same:$KEEP; cat note.txt");
    await expect(output(ide)).toContainText("same:before-refresh", { timeout: 15000 });
    await shot(page, "refresh");

    await context.setOffline(true);
    await page.waitForTimeout(20000);
    await context.setOffline(false);
    await type(ide, "clear; echo online:$KEEP");
    await expect(output(ide)).toContainText("online:before-refresh", { timeout: 40000 });
    await terminal(page, ide);
    await type(ide, "echo second:[$KEEP]");
    await expect(output(ide)).toContainText("second:[]");
    await shot(page, "terminals");
  } catch (e) {
    await shot(page, "terminal-failed");
    throw e;
  } finally {
    await post("delete", { project });
  }
});

test("Explorer operations, search, ZIP download and preview", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { ide, post, project } = await workspace(page, "akash.v@demo.edu");
  const paths = async () =>
    ((await (await post("snapshot", { project })).json()).files as { path: string }[]).map((f) => f.path);
  try {
    await newFile(page, ide, "site/index.html", "<h1>IREP preview works</h1>");
    await expect.poll(paths, { timeout: 20000 }).toContain("site/index.html");
    await runButton(ide).click();
    await expect(output(ide)).toContainText("Serving /workspace/site", { timeout: 20000 });
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(
      page.frameLocator('iframe[title="Application preview"]').getByText("IREP preview works"),
    ).toBeVisible({ timeout: 15000 });
    await shot(page, "preview");
    await page.getByTitle("Close preview").click();

    const file = ide.getByRole("treeitem", { name: "main.py" });
    await file.click({ button: "right" });
    await ide.getByRole("menuitem", { name: /^Rename/ }).hover();
    await page.keyboard.press("Enter"); // The editor ignores a click that follows the opening of a menu at once.
    await expect(ide.locator(".explorer-item input")).toBeVisible();
    await page.keyboard.press("Control+a");
    await page.keyboard.type("renamed.py");
    await page.keyboard.press("Enter");
    await expect.poll(paths, { timeout: 20000 }).toContain("renamed.py");
    await ide.getByRole("treeitem", { name: "renamed.py" }).click();
    await page.keyboard.press("Control+c");
    await page.waitForTimeout(500); // The browser writes the clipboard asynchronously.
    await page.keyboard.press("Control+v");
    await expect.poll(async () => (await paths()).filter((p) => p.startsWith("renamed")).length, { timeout: 20000 }).toBe(2);
    expect(await paths()).not.toContain("main.py");
    await page.keyboard.press("Control+Shift+f");
    await page.keyboard.type("preview works");
    await expect(ide.locator(".search-view").getByText("index.html")).toBeVisible({ timeout: 15000 });
    await shot(page, "search");
    const download = page.waitForEvent("download");
    await page.getByTitle("Download project as ZIP").click();
    expect((await download).suggestedFilename()).toBe("Execution check.zip");
  } catch (e) {
    await shot(page, "files-failed");
    throw e;
  } finally {
    await post("delete", { project });
  }
});

test("A project opens from another browser with its files", async ({ page, browser }) => {
  const identifier = "raghav.m@demo.edu";
  const { ide, post, project } = await workspace(page, identifier);
  try {
    await newFile(page, ide, "notes.txt", "written in the first browser");
    await expect
      .poll(async () => JSON.stringify((await (await post("snapshot", { project })).json()).files), { timeout: 20000 })
      .toContain("written in the first browser");
    await page.getByRole("button", { name: "Stop Workspace" }).click();
    await expect(page.getByText("Stopped · Execution check")).toBeVisible({ timeout: 30000 });
    const second = await (await browser.newContext()).newPage(); // No cookies, no local storage, no local project list.
    await loginAs(second, "student", { identifier });
    await second.goto("/student/labs");
    await second.locator(`a[href$="/labs/projects/${project}"]`).first().click({ timeout: 30000 });
    const again = second.frameLocator('iframe[title="OpenVSCode Server"]');
    await again.getByRole("treeitem", { name: "notes.txt" }).click({ timeout: 60000 });
    await expect(again.locator(".monaco-editor .view-lines").first()).toContainText("first browser");
    await shot(second, "second-browser");
  } catch (e) {
    await shot(page, "second-failed");
    throw e;
  } finally {
    await post("delete", { project });
  }
});

test("Breakpoints, completion, error highlighting, formatting, find and undo", async ({ page }) => {
  const { ide, post, project } = await workspace(page, "madhan.s@demo.edu");
  const lines = ide.locator(".monaco-editor .view-lines").first();
  const command = async (name: string) => {
    await page.keyboard.press("F1");
    await page.keyboard.insertText(name);
    await ide.getByRole("option", { name: new RegExp(name) }).first().click();
  };
  try {
    await ide.getByRole("treeitem", { name: "main.py" }).dblclick();
    await write(page, ide, "import math\nvalue = 6 * 7\nprint(value)");
    await expect(ide.locator(".squiggly-warning").first()).toBeAttached({ timeout: 30000 }); // Language tools are ready.
    await expect(ide.getByText("Activating Extensions...")).toBeHidden({ timeout: 30000 });
    await page.keyboard.press("F9"); // Breakpoint on the last line.
    await expect(ide.locator(".codicon-debug-breakpoint").first()).toBeVisible();
    await command("Python Debugger: Debug Python File");
    await expect(ide.locator(".debug-toolbar")).toBeVisible({ timeout: 40000 });
    await expect(ide.locator(".debug-top-stack-frame-line").first()).toBeAttached({ timeout: 30000 });
    await expect(ide.getByRole("treeitem", { name: /^value.*42/ })).toBeVisible({ timeout: 15000 });
    await shot(page, "debug");
    await page.keyboard.press("F5");
    await expect(ide.locator(".debug-toolbar")).toBeHidden({ timeout: 20000 });

    await lines.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\nmath.sq");
    await expect(ide.locator(".suggest-widget").getByText("sqrt", { exact: true }).first()).toBeVisible({ timeout: 20000 });
    await page.keyboard.press("Escape");
    await write(page, ide, "x   =  undefined_name");
    await expect(ide.locator(".squiggly-error, .squiggly-warning").first()).toBeAttached({ timeout: 25000 });
    await command("Format Document");
    await expect(lines).toHaveText(/^x\s=\sundefined_name/, { timeout: 20000 });
    await page.keyboard.press("Control+z");
    await expect(lines).toHaveText(/^x\s{3}=\s{2}undefined_name/);
    await page.keyboard.press("Control+f");
    await expect(ide.locator(".find-widget.visible")).toBeVisible();
    await shot(page, "editor");
  } catch (e) {
    await shot(page, "editor-failed");
    throw e;
  } finally {
    await post("delete", { project });
  }
});

test("Upload through the Explorer and terminal resizing", async ({ page }) => {
  const { ide, post, project } = await workspace(page, "gokul.l@demo.edu");
  try {
    await ide.locator(".explorer-folders-view .monaco-list").first().click({ button: "right", position: { x: 100, y: 250 } });
    const upload = ide.getByRole("menuitem", { name: /^Upload/ });
    await upload.hover();
    await page.waitForTimeout(500); // The editor ignores a click that follows the opening of a menu at once.
    const chooser = page.waitForEvent("filechooser");
    await upload.click();
    await (await chooser).setFiles({ name: "marks.csv", mimeType: "text/csv", buffer: Buffer.from("name,mark\nKavya,91\n") });
    await expect(ide.getByRole("treeitem", { name: "marks.csv" })).toBeVisible({ timeout: 20000 });
    await terminal(page, ide);
    await type(ide, "clear; cat marks.csv; echo cols:$(tput cols):");
    await expect(output(ide)).toContainText("Kavya,91");
    const columns = async () => Number((await output(ide).innerText()).replace(/\s/g, " ").match(/cols:(\d+):/)?.[1] ?? 0);
    await expect.poll(columns).toBeGreaterThan(20);
    const wide = await columns();
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.waitForTimeout(1000);
    await type(ide, "clear; echo cols:$(tput cols):");
    await expect.poll(async () => { const now = await columns(); return now > 0 && now < wide; }).toBe(true);
    await shot(page, "upload");
  } catch (e) {
    await shot(page, "upload-failed");
    throw e;
  } finally {
    await post("delete", { project });
  }
});
