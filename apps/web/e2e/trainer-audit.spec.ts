import { expect, test } from "@playwright/test";

const modules = [
  ["", "dashboard"], ["batches", "batches"], ["courses", "batches"],
  ["schedule", "schedule"], ["attendance", "attendance/sessions"], ["approvals", "approvals"],
  ["assessments", "assessments"], ["interviews", "interviews"], ["projects", "projects"],
  ["reviews", "reviews"], ["at-risk", "at-risk"], ["labs", "labs"],
  ["reports", "reports"], ["messages", "threads"],
];

test("Arun signs in and uses the fourteen English trainer modules", async ({ page }) => {
  test.setTimeout(250_000);
  await page.goto("/login");
  await page.getByTestId("role-trainer").click();
  await page.getByTestId("login-identifier").fill("arun.k@demo.edu");
  await page.getByTestId("login-password").fill("invalid-password");
  const denied = page.waitForResponse(r => r.url().endsWith("/auth/login"));
  await page.getByTestId("login-submit").click();
  expect((await denied).status()).toBe(401);
  await page.getByTestId("login-password").fill("password123");
  await page.getByTestId("login-submit").click();
  await expect(page).toHaveURL(/\/trainer$/);
  await page.reload();
  await expect(page.getByTestId("trainer-kpis")).toBeVisible();
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text().slice(0, 120)); });
  page.on("response", r => { if (r.status() >= 400) errors.push(r.status() + " " + new URL(r.url()).pathname); });
  for (const [path, endpoint] of modules) {
    const calls: string[] = [];
    const capture = (res: import("@playwright/test").Response) => {
      const path = new URL(res.url()).pathname;
      if (path.includes("/api/")) calls.push(path);
    };
    page.on("response", capture);
    const data = page.waitForResponse(r => r.url().includes("/api/") && (new URL(r.url()).pathname.endsWith("/trainer/" + endpoint) ||
        (path === "labs" && r.url().includes("/trainer/lab-board/live")))
      && r.request().method() === "GET", {timeout: 12000}).catch(() => null);
    await page.goto("/trainer" + (path ? "/" + path : ""));
    const res = await data;
    page.off("response", capture);
    expect.soft(res?.ok(), path + " received " + calls.join(",")).toBeTruthy();
    const payload = await res?.json();
    const title = page.getByRole("heading", { level: 1 }).first()   /* in the top bar, or in the page header on Assessments */;
    await expect.soft(title).toBeVisible();
    await expect.soft(page.locator("html")).toHaveAttribute("lang", "en");
    console.log(path || "dashboard", await title.textContent(), payload && Object.keys(payload).slice(0,8));
    if (!path && payload) {
      console.log("KPI", JSON.stringify(payload.kpis));
      expect(payload.trainer.name).toBe("Arun Kumar");
      await expect(page.getByTestId("trainer-kpis")).toContainText(String(payload.kpis.active_batches.students));
    }
    if (path === "batches" && payload?.batches?.length)
      await expect(page.getByText(payload.batches[0].name, {exact:true}).first()).toBeVisible();
    for (const width of [390, 1280]) {
      await page.setViewportSize({width, height: 844});
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const layout = await page.evaluate(() => ({
        over: document.documentElement.scrollWidth - innerWidth,
        nested: document.documentElement.scrollHeight > innerHeight + 2 &&
          Array.from(document.querySelectorAll("main")).some(m => m.scrollHeight > m.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(m).overflowY))
      }));
      expect.soft(layout.over, path + " width " + width).toBeLessThanOrEqual(1);
      expect.soft(layout.nested, path + " double scroll").toBeFalsy();
    }
  }
  expect.soft(errors).toEqual([]);
  await page.goto("/admin");
  await expect(page.getByText(/Access restricted/i)).toBeVisible();
  await page.goto("/trainer");
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await page.getByTestId("sign-out").click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/trainer");
  await expect(page).toHaveURL(/\/login/);
});
