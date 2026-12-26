import { expect, test } from "@playwright/test";

const api = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";

test("student signs in, refreshes, opens fourteen modules, and signs out", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  // Without the lab server (CI) its overview answers 503 and the page says so. With it, IREP_LOCAL_CHECK=1 allows no error.
  const labServerOff = (e: string) => process.env.IREP_LOCAL_CHECK !== "1" &&
    (e === "503 /api/v1/virtual-labs/workspaces" || e.startsWith("Failed to load resource: the server responded with a status of 503"));
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text().slice(0, 140)); });
  page.on("response", r => { if (r.status() >= 400) errors.push(r.status() + " " + new URL(r.url()).pathname); });
  await page.goto("/login");
  await page.getByTestId("role-student").click();
  await page.getByTestId("login-identifier").fill("priya.r@demo.edu");
  await page.getByTestId("login-password").fill("password123");
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("student-greeting")).toContainText("Priya");
  await page.reload();
  await expect(page.getByTestId("student-greeting")).toContainText("Priya");
  const modules = [
    ["", "/student/dashboard", "student"],
    ["courses", "/student/courses", "courses"],
    ["coding", "/student/coding/", "title"],
    ["tests", "/student/tests", "tests"],
    ["labs", "/student/labs", "labs"],
    ["projects/board", "/teams/team_phoenix/board", "columns"],
    ["interviews", "/student/interviews", "latest_interview"],
    ["buddy", "/student/buddy", "conversations"],
    ["privacy", "/consent", "purposes"],
    ["certificates", "/student/certificates", "certificates"],
    ["portfolio", "/student/portfolio", "projects"],
    ["live", "/student/live", "week_sessions"],
    ["discussions", "/student/discussions/groups", "groups"],
    ["recruitment", "/recruitment/student/profile", "shared"],
  ] as const;
  for (const [path, endpoint, key] of modules) {
    const response = page.waitForResponse(r => {
      const url = new URL(r.url());
      return r.request().method() === "GET" && url.origin === new URL(api).origin &&
        (path === "coding" ? /\/student\/coding\/(?!resume)[^/]+$/.test(url.pathname) :
          url.pathname.endsWith(endpoint));
    }, { timeout: 25000 });
    await page.goto("/student" + (path ? "/" + path : ""));
    const res = await response;
    expect(res.ok(), path).toBeTruthy();
    const data = await res.json();
    console.log(path || "dashboard", Object.keys(data).join(","), Array.isArray(data[key]) ? data[key].length : typeof data[key]);
    expect.soft(data, path).toHaveProperty(key);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByTestId("top-bar")).toBeVisible();
    if (path === "portfolio") await expect(page.getByRole("heading", { name: data.projects[0].title })).toBeVisible();
    if (path === "recruitment") {
      const card = page.getByTestId("private-recruitment-summary");
      await expect(card).toContainText(data.summary.college);
      await expect(card).toContainText(data.summary.name);
    }
    if (path === "tests") await expect(page.getByText(data.tests[0].title, { exact: true }).first()).toBeVisible();
    if (path === "certificates") await expect(page.getByText(data.certificates[0].title, { exact: true }).first()).toBeVisible();
    if (path === "discussions") await expect(page.getByText(data.groups[0].name, { exact: true }).first()).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1280, height: 850 });
  }
  expect.soft(errors.filter(e => !labServerOff(e))).toEqual([]);
  await page.goto("/admin");
  await expect(page.getByText(/Access restricted/i)).toBeVisible();
  await page.goto("/student");
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await page.getByTestId("sign-out").click();
  await expect(page).toHaveURL(/\/login/);
  expect(await page.evaluate(() => localStorage.getItem("irep_token"))).toBeNull();
  await page.goto("/student");
  await expect(page).toHaveURL(/\/login/);
});

test("student rejects a wrong password and can sign in with a register number", async ({ page }) => {
  await page.goto("/login");
  await page.getByTestId("role-student").click();
  await page.getByTestId("login-identifier").fill("910022104042");
  await page.getByTestId("login-password").fill("bad-password");
  const invalid = page.waitForResponse(r => r.url().startsWith(api + "/auth/") && r.request().method() === "POST");
  await page.getByTestId("login-submit").click();
  expect((await invalid).status()).toBe(401);
  expect(await page.evaluate(() => localStorage.getItem("irep_token"))).toBeNull();
  await page.getByTestId("login-password").fill("password123");
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("student-greeting")).toContainText("Priya");
  await expect(page).toHaveURL(/\/student$/);
});
