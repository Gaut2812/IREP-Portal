import { test, expect } from "@playwright/test";
import { loginAs } from "./helpers/auth";

const SOLUTION = [
  "class Solution:",
  "    def countComponents(self, n: int, edges: list[list[int]]) -> int:",
  "        parent = list(range(n))",
  "        def find(x):",
  "            while parent[x] != x:",
  "                parent[x] = parent[parent[x]]",
  "                x = parent[x]",
  "            return x",
  "        for a, b in edges:",
  "            parent[find(a)] = find(b)",
  "        return len({find(i) for i in range(n)})",
].join("\n");

test.describe("Screen 24 - Coding Lab (/student/coding/:problemId)", () => {
  test.beforeEach(async ({ page }) => {
    // Set student demo user in localStorage before navigating
    await loginAs(page, "student");
  });

  test("problem and reviewer share the left pane beside the editor and results", async ({ page }) => {
    await page.goto("/student/coding/prob_connected_components");

    await expect(page.getByText("Number of Connected Components in an Undirected Graph")).toBeVisible();
    await expect(page.getByText("Medium")).toBeVisible();
    await expect(page.getByText("Union-Find")).toBeVisible();
    await expect(page.getByText("Week 8 · Pattern drill · 3 of 6 solved")).toBeVisible();

    await expect(page.getByRole("button", { name: /Run/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Submit/i })).toBeVisible();
    await expect(page.getByText("Test Results")).toBeVisible();

    const pane = page.getByTestId("problem-pane");
    await expect(page.getByTestId("ai-reviewer")).toHaveCount(1);
    await expect(pane.getByText("AI Code Reviewer")).toBeVisible();
    const constraints = await pane.getByTestId("problem-constraints").boundingBox();
    const reviewer = await pane.getByTestId("ai-reviewer").boundingBox();
    expect(reviewer!.y).toBeGreaterThanOrEqual(constraints!.y + constraints!.height);
    // before "Analyze Code" the reviewer asks for a run: no canned review that fits only one problem
    await expect(page.getByTestId("review-empty")).toBeVisible();
    await expect(page.getByText("Trainer note")).toBeVisible();
    await expect(page.getByTestId("problem-attribution")).toContainText("Arun K.");
    // the problem list opens from one place only (the switcher), not a second footer button
    await expect(page.getByTestId("browse-problems-footer-button")).toHaveCount(0);
    await expect(page.getByTestId("problem-switcher-button")).toBeVisible();
  });

  test("the workspace stays in view while reading feedback and resizing the lab", async ({ page }) => {
    await page.goto("/student/coding/prob_connected_components");
    const pane = page.getByTestId("problem-pane");
    const workspace = page.getByTestId("coding-workspace");
    const editor = page.getByTestId("editor-area");
    const drawer = page.getByTestId("test-results-drawer");
    const review = page.waitForResponse(r => r.url().endsWith("/prob_connected_components/review"));
    await pane.getByTestId("run-ai-review-button").click();
    const response = await review;
    expect(response.ok()).toBeTruthy();
    const feedback = await response.json();
    await expect(pane.getByTestId("ai-good-practice")).toBeVisible();
    await expect(pane).toContainText(feedback.try_next);
    const stdout = "x".repeat(500);
    await page.route("**/api/v1/student/coding/*/execute", route => route.fulfill({
      json: { status: "Finished", stdout, stderr: "", compile_output: "", runtime_ms: 8, memory_mb: 14, driver: false },
    }));
    await page.getByTestId("tab-terminal").click();
    await page.getByTestId("terminal-stdin").fill("Preserve my input");
    await page.getByTestId("terminal-run").click();
    await expect(page.getByTestId("terminal-stdout")).toHaveText(stdout);
    const monaco = editor.locator(".monaco-editor").first();
    await expect(monaco).toBeVisible();
    for (const [width, height] of [[1440, 900], [1024, 680], [820, 1024], [390, 844], [320, 640], [1280, 720]]) {
      await page.setViewportSize({ width, height });
      const left = (await pane.boundingBox())!;
      const right = (await workspace.boundingBox())!;
      if (width >= 768) {
        expect(right.width / (left.width + right.width)).toBeCloseTo(0.65, 2);
        expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
      } else {
        expect(right.y).toBeGreaterThanOrEqual(left.y + left.height);
      }
      const area = (await editor.boundingBox())!;
      expect(area.height).toBeGreaterThan(60);
      await expect.poll(async () => {
        const box = (await monaco.boundingBox())!;
        return Math.max(Math.abs(box.width - area.width), Math.abs(box.height - area.height));
      }).toBeLessThanOrEqual(1);
      const terminal = (await page.getByTestId("terminal-output").boundingBox())!;
      expect(Math.abs(terminal.width - area.width)).toBeLessThanOrEqual(1);
      expect(right.width - terminal.width).toBeLessThanOrEqual(2);
      expect(terminal.y + terminal.height).toBeLessThanOrEqual(height);
      for (const region of [pane, workspace, drawer, page.getByTestId("terminal-stdout"), page.getByTestId("app-scroll")]) {
        expect(await region.evaluate(el => el.scrollWidth - el.clientWidth), `overflow at ${width}`).toBeLessThanOrEqual(1);
      }
      expect(await page.getByTestId("app-scroll").evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      await pane.evaluate(el => { el.scrollTop = el.scrollHeight; });
      // On the narrowest screen the note is taller than the pane, so its label is above the last scroll position.
      await pane.getByText("Trainer note").scrollIntoViewIfNeeded();
      await expect(pane.getByText("Trainer note")).toBeInViewport();
      expect(await editor.boundingBox()).toEqual(area);
      await pane.evaluate(el => { el.scrollTop = 0; });
    }
    await expect(page.getByTestId("terminal-stdin")).toHaveValue("Preserve my input");
    await expect(page.getByTestId("terminal-stdout")).toHaveText(stdout);
    await expect(pane).toContainText(feedback.try_next);
  });

  test("should allow running sample test cases and receiving runtime metrics", async ({ page }) => {
    await page.goto("/student/coding/prob_connected_components");

    const runBtn = page.getByRole("button", { name: /Run/i });
    await runBtn.click();

    // Verify test results card displays Passed chips and metrics
    await expect(page.getByText(/Sample case 1/i)).toBeVisible();
    await expect(page.getByText(/Runtime/i)).toBeVisible();
    await expect(page.getByText(/Memory/i)).toBeVisible();
  });

  test("the demo runner says it does not execute code", async ({ page }) => {
    await page.goto("/student/coding/prob_connected_components");
    const run = page.waitForResponse((r) => r.url().includes("/coding/prob_connected_components/run"));
    await page.getByRole("button", { name: /Run/i }).click();
    const body = await (await run).json();
    // on a server with a real Judge0 runner there is nothing to announce
    await expect(page.getByTestId("demo-runner-note")).toHaveCount(body.simulated ? 1 : 0);
  });

  test("a code runner that is down or busy is explained, never shown as a wrong answer", async ({ page }) => {
    await page.goto("/student/coding/prob_connected_components");
    await page.route("**/api/v1/student/coding/*/submit", (r) => r.fulfill({
      status: 503, contentType: "application/json", headers: { "Retry-After": "30" },
      body: JSON.stringify({ detail: { code: "runner_unavailable", message: "The code runner is not answering right now. Your code was not judged and no attempt was counted. Try again in a minute.", message_ta: "குறியீடு இயக்கி இப்போது பதிலளிக்கவில்லை." } }),
    }));
    await page.getByTestId("submit-button").click();
    await expect(page.getByText(/code runner is not answering/i)).toBeVisible();
    await expect(page.getByText(/Accepted|Wrong Answer/)).toHaveCount(0);
  });

  test("should unlock progressive AI hints on request", async ({ page }) => {
    await page.goto("/student/coding/prob_connected_components");

    // Hint 1 is shown for free; asking unlocks hint 2 (wait for the page, do not skip)
    const askHintBtn = page.getByTestId("request-hint-button");
    await expect(askHintBtn).toBeVisible();
    await expect(page.getByText(/Hint 1:/i)).toBeVisible();
    await askHintBtn.click();
    await expect(page.getByText(/Hint 2:/i)).toBeVisible();
  });

  test("unconfigured grading refuses a submission without an outcome", async ({ page }) => {
    await page.goto("/student/coding/prob_connected_components");
    const response = page.waitForResponse(r => r.url().endsWith("/prob_connected_components/submit"));
    await page.getByTestId("submit-button").click();
    expect((await response).status()).toBe(503);
    await expect(page.getByText(/configured code execution service/i)).toBeVisible();
    await expect(page.getByTestId("explain-failure")).toHaveCount(0);
    await expect(page.getByText(/Accepted|Wrong Answer/)).toHaveCount(0);
  });

  test("mock Judge0 contract displays the returned result without hidden cases", async ({ page }) => {
    await page.setExtraHTTPHeaders({ "X-Playwright-Providers": "contract" });
    // the starter is now an empty stub, so the solution comes from a saved draft (the editor keeps drafts per problem)
    await page.addInitScript((code) => localStorage.setItem("irep_code:usr_priya_01:prob_connected_components:python", code), SOLUTION);
    await page.goto("/student/coding/prob_connected_components");

    const submitBtn = page.getByRole("button", { name: /Submit/i });
    const result = page.waitForResponse(r => r.url().endsWith("/prob_connected_components/submit"));
    await submitBtn.click();
    const response = await result;
    expect(response.ok()).toBeTruthy();
    const body = await response.json();
    expect(body.status).toBe("Accepted");
    expect(body.tests_passed).toBe(body.tests_total);
    expect(body.cases.length).toBeLessThan(body.tests_total);
    await expect(page.getByText(`${body.tests_total} / ${body.tests_total} hidden tests passed`)).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("result-summary")).toContainText(`${body.tests_total} / ${body.tests_total}`);
  });

  test("a failed submit or hint says so: never Accepted, never an invented hint", async ({ page }) => {
    await page.goto("/student/coding/prob_connected_components");
    await expect(page.getByText(/Hint 1:/i)).toBeVisible();
    await page.route("**/api/v1/student/coding/*/submit", (r) => r.fulfill({ status: 500, body: "boom" }));
    await page.route("**/api/v1/student/coding/*/hint", (r) => r.abort());

    await page.getByTestId("submit-button").click();
    await expect(page.getByText(/could not confirm your submission/i)).toBeVisible();
    await expect(page.getByText(/hidden tests passed/i)).toHaveCount(0);
    await expect(page.getByText(/Accepted/)).toHaveCount(0);

    // earlier specs may already have unlocked hint 2 on the server: the count must simply not move
    const shown = await page.getByText(/^Hint \d+:/).count();
    const askHint = page.getByTestId("request-hint-button");
    if (await askHint.isVisible()) {
      await askHint.click();
      await expect(page.getByTestId("hint-error")).toBeVisible();
      await expect(page.getByText(/^Hint \d+:/)).toHaveCount(shown);
    }
  });

  test("should support Tamil language toggle", async ({ page }) => {
    await page.goto("/student/coding/prob_connected_components");

    // Find and click language toggle
    const langBtn = page.getByText(/தமிழ்/i);
    if (await langBtn.isVisible()) {
      await langBtn.click();
      // Verify Tamil button labels
      await expect(page.getByRole("button", { name: /இயக்கு/i })).toBeVisible();
      await expect(page.getByRole("button", { name: /சமர்ப்பி/i })).toBeVisible();
      await expect(page.getByText(/சோதனை முடிவுகள்/i)).toBeVisible();
    }
  });

  test("should enforce RoleGuard and block parent role", async ({ page }) => {
    // Switch role to parent
    await loginAs(page, "parent");

    await page.goto("/student/coding/prob_connected_components");

    // Should display access restricted banner
    await expect(page.getByText(/Access Restricted/i)).toBeVisible();
    await expect(page.getByRole("link", { name: /Go to my dashboard/i })).toBeVisible();
  });

  test("starts from an empty stub, keeps a draft across reloads, and resets to the stub", async ({ page }) => {
    await page.goto("/student/coding/prob_two_sum");
    const editor = page.locator(".monaco-editor").first();
    await expect(editor).toContainText("def twoSum");
    await expect(editor).toContainText("pass");
    await expect(editor).not.toContainText("seen = {}");                  // the reference answer is never shown

    await page.evaluate(() => localStorage.setItem("irep_code:other:prob_two_sum:python", "# private draft"));
    await page.reload();
    await expect(page.locator(".monaco-editor").first()).toContainText("def twoSum");
    await expect(page.locator(".monaco-editor").first()).not.toContainText("# private draft");
    await page.evaluate(() => localStorage.setItem("irep_code:usr_priya_01:prob_two_sum:python", "# my draft\nclass Solution:\n    pass\n"));
    await page.reload();
    await expect(page.locator(".monaco-editor").first()).toContainText("# my draft");
    await page.getByTestId("reset-code").click();
    await expect(page.locator(".monaco-editor").first()).toContainText("def twoSum");
    expect(await page.evaluate(() => localStorage.getItem("irep_code:usr_priya_01:prob_two_sum:python"))).toBeNull();
  });

  test("the terminal runs on my input and says plainly when no code runner is set up", async ({ page }) => {
    await page.goto("/student/coding/prob_two_sum");
    await page.getByTestId("tab-terminal").click();
    await page.getByTestId("terminal-stdin").fill("2 7 11 15\n9");
    await page.getByTestId("terminal-run").click();
    // CI and local dev use JUDGE0_ADAPTER=fake: nothing runs, and the panel says so (never invented output)
    await expect(page.getByTestId("terminal-status")).toHaveText("Not available");
    await expect(page.getByTestId("terminal-unavailable")).toBeVisible();
  });

  test("Java, C++ and Node.js are terminal-only on a Python-judged problem", async ({ page }) => {
    await page.goto("/student/coding/prob_two_sum");
    await page.getByTestId("language-selector").selectOption("java");
    await expect(page.getByTestId("terminal-stdin")).toBeVisible();        // switched to the terminal
    await expect(page.getByTestId("run-button")).toBeDisabled();
    await expect(page.getByTestId("submit-button")).toBeDisabled();
    await expect(page.locator(".monaco-editor").first()).toContainText("public class Main");
  });

  test("full screen hides the problem pane and restores it on exit", async ({ page }) => {
    await page.goto("/student/coding/prob_two_sum");
    await expect(page.getByText("AI Code Reviewer")).toBeVisible();
    await page.getByTestId("full-screen").click();
    await expect(page.getByTestId("coding-lab")).toHaveAttribute("data-focus", "true");
    await expect(page.getByText("AI Code Reviewer")).toBeHidden();
    await page.getByTestId("full-screen").click();
    await expect(page.getByTestId("coding-lab")).toHaveAttribute("data-focus", "false");
    await expect(page.getByText("AI Code Reviewer")).toBeVisible();
  });

  test.describe("files on my PC", () => {
    // the fallback path (Firefox, Safari): Save downloads, Open uses a file input. Chrome's dialogs cannot be driven headless.
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => {
        delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
        delete (window as unknown as Record<string, unknown>).showOpenFilePicker;
      });
    });

    test("Ctrl+S and the Save button download the code with the problem's file name", async ({ page }) => {
      await page.goto("/student/coding/prob_two_sum");
      await expect(page.getByTestId("save-file")).toBeVisible();
      let download = page.waitForEvent("download");
      await page.getByTestId("save-file").click();
      expect((await download).suggestedFilename()).toBe("two_sum.py");
      await expect(page.getByTestId("file-note")).toContainText("Downloaded two_sum.py");

      await page.locator(".monaco-editor").first().click();
      download = page.waitForEvent("download");
      await page.keyboard.press("Control+s");
      expect((await download).suggestedFilename()).toBe("two_sum.py");
    });

    test("opening a .java file switches the editor to Java with that code", async ({ page }) => {
      await page.goto("/student/coding/prob_two_sum");
      await expect(page.getByTestId("open-file")).toBeVisible();
      const chooser = page.waitForEvent("filechooser");
      await page.getByTestId("open-file").click();
      page.once("dialog", (d) => d.accept());
      await (await chooser).setFiles({
        name: "Main.java", mimeType: "text/plain",
        buffer: Buffer.from('public class Main { public static void main(String[] a) { System.out.println("from my pc"); } }'),
      });
      await expect(page.getByTestId("language-selector")).toHaveValue("java");
      await expect(page.getByTestId("file-note")).toContainText("Opened Main.java");
      await expect(page.locator(".monaco-editor").first()).toContainText("from my pc");
    });

    test("a file that is not code is refused and the editor is unchanged", async ({ page }) => {
      await page.goto("/student/coding/prob_two_sum");
      const chooser = page.waitForEvent("filechooser");
      await page.getByTestId("open-file").click();
      await (await chooser).setFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
      await expect(page.getByTestId("file-note")).toContainText("Open a .py, .java, .cpp or .js file.");
      await expect(page.getByTestId("language-selector")).toHaveValue("python");
    });
  });

  test.describe("a linked file, like a desktop editor (Chrome / Edge)", () => {
    // a stand-in for Chrome's Save as dialog: records how often it opened and what was written
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => {
        const w = window as unknown as Record<string, unknown> & { __picks: number; __writes: string[]; __gone: boolean };
        w.__picks = 0; w.__writes = []; w.__gone = false;
        const handle = (name: string) => ({
          name,
          queryPermission: async () => "granted",
          getFile: async () => new File([w.__writes.at(-1) ?? ""], name),
          createWritable: async () => {
            if (w.__gone) { w.__gone = false; throw Object.assign(new Error("gone"), { name: "NotFoundError" }); }
            let buf = "";
            return { write: async (d: string) => { buf += d; }, close: async () => { w.__writes.push(buf); } };
          },
        });
        w.showSaveFilePicker = async (o: { suggestedName: string }) => { w.__picks += 1; return handle(o.suggestedName); };
        w.showOpenFilePicker = async () => [handle("two_sum.py")];
      });
    });
    const picks = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as { __picks: number }).__picks);
    const writes = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as { __writes: string[] }).__writes);

    test("the first save asks where; later saves write the same file and clear the unsaved dot", async ({ page }) => {
      await page.goto("/student/coding/prob_two_sum");
      await page.getByTestId("save-file").click();
      await expect(page.getByTestId("file-note")).toContainText("Saved to two_sum.py");
      await expect(page.getByTestId("linked-file")).toHaveAttribute("data-unsaved", "false");
      expect(await picks(page)).toBe(1);

      await page.locator(".monaco-editor").first().click();
      await page.keyboard.press("Control+End");
      await page.keyboard.type("\n# my change");
      await expect(page.getByTestId("linked-file")).toHaveAttribute("data-unsaved", "true");
      await expect(page.getByTestId("linked-file")).toContainText("● two_sum.py");

      await page.keyboard.press("Control+s");
      await expect(page.getByTestId("linked-file")).toHaveAttribute("data-unsaved", "false");
      expect(await picks(page)).toBe(1);   // no second dialog
      const w = await writes(page);
      expect(w).toHaveLength(2);
      expect(w[1]).toContain("# my change");

      await page.keyboard.press("Control+Shift+s");   // Save as always asks
      await expect.poll(() => picks(page)).toBe(2);
    });

    test("a linked file that was moved or deleted is saved again through Save as", async ({ page }) => {
      await page.goto("/student/coding/prob_two_sum");
      await page.getByTestId("save-file").click();
      await expect(page.getByTestId("file-note")).toContainText("Saved to");
      await page.evaluate(() => { (window as unknown as { __gone: boolean }).__gone = true; });
      await page.getByTestId("save-file").click();
      await expect.poll(() => picks(page)).toBe(2);
      await expect(page.getByTestId("file-note")).toContainText("Saved to two_sum.py");
    });
  });

  test("full screen, Run and Submit stay inside the editor toolbar on common laptop widths", async ({ page }) => {
    for (const width of [1280, 1366, 1536, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/student/coding/prob_two_sum");
      const bar = await page.getByTestId("editor-toolbar").boundingBox();
      for (const id of ["full-screen", "run-button", "submit-button"]) {
        const box = await page.getByTestId(id).boundingBox();
        expect(bar && box, `${id} at ${width}px`).toBeTruthy();
        expect(box!.x + box!.width, `${id} cut off at ${width}px`).toBeLessThanOrEqual(bar!.x + bar!.width + 1);
      }
    }
  });

  test("editor text size is adjustable and remembered", async ({ page }) => {
    await page.goto("/student/coding/prob_two_sum");
    await expect(page.getByTestId("font-size")).toHaveText("14");
    await page.getByTestId("font-larger").click();
    await page.getByTestId("font-larger").click();
    await expect(page.getByTestId("font-size")).toHaveText("16");
    await page.reload();
    await expect(page.getByTestId("font-size")).toHaveText("16");
  });
});

