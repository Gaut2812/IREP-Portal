import { expect, test } from "@playwright/test";

const portal = process.env.IREP_V2_E2E_PORTAL;
const api = process.env.IREP_V2_E2E_API;
const password = process.env.IREP_V2_E2E_PASSWORD;

test.skip(!portal || !api || !password, "Requires an isolated, seeded V2 preview.");

test("V2 discovery, candidate details and shortlist honor roles and consent", async ({ page }) => {
  const origin = portal!;
  const endpoint = api!;
  const student = await page.request.post(endpoint + "/auth/login", {
    data: { role: "student", identifier: "v2_student_a@example.invalid", password },
  });
  expect(student.ok()).toBeTruthy();
  const studentHeaders = { Authorization: "Bearer " + (await student.json()).access_token };
  const share = await page.request.post(endpoint + "/v2/student/recruitment-profile/share", {
    headers: studentHeaders,
    data: { skills: "Python and SQL", consent: true },
  });
  expect(share.ok()).toBeTruthy();

  try {
    await page.goto(origin + "?screen=61");
    await page.getByLabel("Role").selectOption("v2_employer");
    await page.getByLabel("Email").fill("smoke-employer@example.invalid");
    await page.getByLabel("Password").fill(password!);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("button", { name: "View profile" }).click();
    await expect(page).toHaveURL(/screen=62&candidate=v2cand_/);
    await expect(page.getByText("Python and SQL", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Add to shortlist" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Candidate added" })).toBeVisible();
    await page.getByRole("button", { name: "Shortlist", exact: true }).click();
    await expect(page).toHaveURL(/screen=63$/);
    await page.getByLabel("Private notes").fill("Reviewed by the employer");
    await page.getByRole("button", { name: "Save notes" }).click();
    await expect(page.getByLabel("Private notes")).toHaveValue("Reviewed by the employer");
    await page.goBack();
    await expect(page).toHaveURL(/screen=62&candidate=v2cand_/);
    await page.goForward();
    await expect(page.getByLabel("Private notes")).toHaveValue("Reviewed by the employer");

    const forbidden = await page.request.get(endpoint + "/v2/employer/shortlist", { headers: studentHeaders });
    expect(forbidden.status()).toBe(403);
    const revoke = await page.request.post(endpoint + "/v2/student/recruitment-profile/revoke", {
      headers: studentHeaders,
      data: {},
    });
    expect(revoke.ok()).toBeTruthy();
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(page.getByText("No shared candidates on this page.")).toBeVisible();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await page.goto(origin + "?screen=63");
    await page.getByLabel("Role").selectOption("student");
    await page.getByLabel("Password").fill(password!);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Screen unavailable" })).toBeVisible();
  } finally {
    await page.request.post(endpoint + "/v2/student/recruitment-profile/revoke", {
      headers: studentHeaders,
      data: {},
    });
  }
});
