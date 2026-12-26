import { expect, test } from "@playwright/test";

const portal = process.env.IREP_V2_E2E_PORTAL;
const api = process.env.IREP_V2_E2E_API;
const password = process.env.IREP_V2_E2E_PASSWORD;
test.skip(!portal || !api || !password, "Requires an isolated, seeded V2 preview.");

test("a full batch waitlists a student without interrupting their current enrollment", async ({ page }) => {
  const signIn = async (role: string, identifier: string) => {
    const response = await page.request.post(api + "/auth/login", {
      data: { role, identifier, password },
    });
    expect(response.ok()).toBeTruthy();
    return { Authorization: "Bearer " + (await response.json()).access_token };
  };
  const admin = await signIn("irep_admin", "v2_admin@example.invalid");
  const student = await signIn("student", "v2_student_b@example.invalid");
  const base = api + "/v2";
  const affiliations = await page.request.get(base + "/admin/affiliations", { headers: admin });
  for (const applicant of (await affiliations.json()).items) {
    if (["v2_student_a", "v2_student_b"].includes(applicant.user_id) && applicant.status === "pending") {
      const review = await page.request.post(base + "/admin/affiliations/" + applicant.user_id + "/review", {
        headers: admin,
        data: { decision: "verified", reason: "Synthetic test fixture" },
      });
      expect(review.ok()).toBeTruthy();
    }
  }
  async function createBatch() {
    const result = await page.request.post(base + "/admin/batches", {
      headers: admin, data: { program: "AI and Data Science", capacity: 1 },
    });
    expect(result.ok()).toBeTruthy();
    const { id } = await result.json();
    const assignment = await page.request.post(base + "/admin/batches/" + id + "/trainers", {
      headers: admin, data: { trainer_id: "v2_trainer" },
    });
    expect(assignment.ok()).toBeTruthy();
    return id as string;
  }
  const source = await createBatch();
  const target = await createBatch();
  const allocate = (batchId: string, studentId: string) => page.request.post(
    base + "/admin/batches/" + batchId + "/enrollments",
    { headers: admin, data: { student_id: studentId, transfer: true } },
  );
  expect((await allocate(source, "v2_student_b")).ok()).toBeTruthy();
  expect((await allocate(target, "v2_student_a")).ok()).toBeTruthy();

  await page.goto(portal + "?screen=69");
  await page.getByLabel("Password").fill(password!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByLabel("Training batch").selectOption(target);
  await page.getByLabel("Verified student").selectOption("v2_student_b");
  await page.getByText("Transfer from an existing batch if needed").click();
  await page.getByText("Add to waitlist if full").click();
  await page.getByRole("button", { name: "Allocate student", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "waitlisted" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Batch waitlist" })).toBeVisible();
  expect(await (await page.request.get(base + "/student/onboarding", { headers: student })).json())
    .toMatchObject({ batch_id: source, learning_enabled: true, waitlist: { batch_id: target } });

  expect((await allocate(await createBatch(), "v2_student_a")).ok()).toBeTruthy();
  expect((await allocate(target, "v2_student_b")).ok()).toBeTruthy();
  expect(await (await page.request.get(base + "/student/onboarding", { headers: student })).json())
    .toMatchObject({ batch_id: target, learning_enabled: true, waitlist: null });
  await page.getByRole("button", { name: "Refresh portal" }).click();
  const history = page.getByRole("heading", { name: "Recent transfers" }).locator("..");
  await expect(history.getByRole("row").filter({ hasText: source })).toContainText(target);
});
