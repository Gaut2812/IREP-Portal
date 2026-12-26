import { expect, test } from "@playwright/test";

const portal = process.env.IREP_V2_E2E_PORTAL;
const api = process.env.IREP_V2_E2E_API;
const password = process.env.IREP_V2_E2E_PASSWORD;
test.skip(!portal || !api || !password, "Requires an isolated, seeded V2 preview.");

test("a request notifies the routed college and protects the recipient's inbox", async ({ page }) => {
  const signIn = async (role: string, identifier: string) => {
    const response = await page.request.post(api + "/auth/login", {
      data: { role, identifier, password },
    });
    expect(response.ok()).toBeTruthy();
    return { Authorization: "Bearer " + (await response.json()).access_token };
  };
  const student = await signIn("student", "v2_student_a@example.invalid");
  const employer = await signIn("v2_employer", "smoke-employer@example.invalid");
  const college = await signIn("v2_college_viewer", "v2_college_a@example.invalid");
  const otherCollege = await signIn("v2_college_viewer", "v2_college_b@example.invalid");
  const base = api + "/v2";
  const share = await page.request.post(base + "/student/recruitment-profile/share", {
    headers: student, data: { skills: "Data analysis fixture", consent: true },
  });
  expect(share.ok()).toBeTruthy();
  try {
    const discovery = await page.request.get(base + "/employer/candidates", { headers: employer });
    const candidate = (await discovery.json()).items.find(({ skills }: { skills: string }) => skills === "Data analysis fixture");
    expect(candidate).toBeTruthy();
    const request = await page.request.post(base + "/employer/requests", {
      headers: employer,
      data: { candidate_id: candidate.candidate_id, job_title: "Intern", message: "Synthetic test fixture" },
    });
    expect(request.status()).toBe(201);
    const inbox = await page.request.get(base + "/notifications", { headers: college });
    const notification = (await inbox.json()).items.find(
      ({ read, title }: { read: boolean; title: string }) => !read && title === "New recruitment request",
    );
    expect(notification).toBeTruthy();
    const markPath = base + "/notifications/" + notification.id + "/read";
    expect((await page.request.post(markPath, { headers: otherCollege })).status()).toBe(404);

    await page.goto(portal + "?screen=44");
    await page.getByLabel("Role").selectOption("v2_college_viewer");
    await page.getByLabel("Password").fill(password!);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const item = page.getByRole("article").filter({
      has: page.getByRole("button", { name: "Mark as read" }),
      hasText: "New recruitment request",
    }).first();
    await item.getByRole("button", { name: "Mark as read" }).click();
    await expect.poll(async () => {
      const refreshed = await page.request.get(base + "/notifications", { headers: college });
      return (await refreshed.json()).items.find(({ id }: { id: string }) => id === notification.id)?.read;
    }).toBe(true);
    await page.getByRole("link", { name: "Open screen" }).first().click();
    await expect(page).toHaveURL(/screen=58$/);
  } finally {
    await page.request.post(base + "/student/recruitment-profile/revoke", { headers: student, data: {} });
  }
});
