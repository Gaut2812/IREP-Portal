import { expect } from "@playwright/test";
import { test } from "./helpers/records";
import { loginAs } from "./helpers/auth";

/** Screen 03 · Branches and batches. Spec: docs/screens/03-branches-and-batches.md */
const API = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";

test.describe("Screen 03: Branches and batches (/college/structure)", () => {
  test("IREP staff sets up branches, batches and imports students", { tag: "@L25" }, async ({ page, records }) => {
    // screen 45 (staff) creates the college and its first admin
    const staff = await (await page.request.post(`${API}/auth/login`, { data: { role: "admin", identifier: "staff@irep.demo", password: "password123" } })).json();
    const H = { Authorization: `Bearer ${staff.access_token}` };
    const code = `W${Date.now().toString(36).slice(-6).toUpperCase()}`;
    const col = await (await page.request.post(`${API}/admin/colleges`, { headers: H, data: { name: "Web Structure College", code, city: "Vellore", state: "Tamil Nadu" } })).json();
    const email = `first.admin.${code.toLowerCase()}@college.example`;
    const admin = await (await page.request.post(`${API}/admin/colleges/${col.id}/admins`, { headers: H, data: { name: "Dr. First Admin", email } })).json();

    await page.goto("/login");
    await page.getByTestId("role-college").click();
    await page.getByTestId("login-identifier").fill(email);
    const token = String(admin.invite_link).split("#token=")[1];               // Phase 5: accept the invitation first
    const password = "FirstAdmin2026-ok";
    expect((await page.request.post(`${API}/auth/invitations/accept`, { data: { token, password } })).ok()).toBeTruthy();
    await page.getByTestId("login-password").fill(password);
    await page.getByTestId("login-submit").click();
    await page.waitForURL("**/college");

    await page.goto("/college/structure");
    await expect(page).toHaveURL(/\/college$/);
    await records(col.id);
    await loginAs(page, "admin");
    await page.goto(`/admin/colleges/${col.id}/structure`);
    await expect(page.getByTestId("structure-empty")).toBeVisible();
    await page.getByTestId("branch-name").fill("Information Technology");
    await page.getByTestId("branch-code").fill("IT");
    await page.getByTestId("branch-save").click();
    await expect(page.getByTestId("branch-IT")).toBeVisible();
    await page.getByTestId("batch-name").fill("IT-A");
    await page.getByTestId("batch-semester").selectOption("3");
    await page.getByTestId("batch-save").click();
    await expect(page.getByTestId("batch-IT-A")).toContainText("3");

    const tag = code.toLowerCase();
    const csv = "register_no,name,email,phone,branch_code,batch,semester,parent_name,parent_phone\n" +
      `R${tag}1,Kavin M,kavin.${tag}@stu.example,,IT,IT-A,3,,\n` +
      `R${tag}2,Lavanya P,lavanya.${tag}@stu.example,,IT,IT-A,4,,\n`;            // wrong semester
    await page.getByTestId("import-file").setInputFiles({ name: "students.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.getByTestId("import-check").click();
    await expect(page.getByTestId("import-errors")).toContainText("does not match batch IT-A");
    await expect(page.getByTestId("import-run")).toBeDisabled();

    const fixed = csv.replace(",IT,IT-A,4,", ",IT,IT-A,3,");
    await page.getByTestId("import-file").setInputFiles({ name: "students.csv", mimeType: "text/csv", buffer: Buffer.from(fixed) });
    await page.getByTestId("import-check").click();
    await expect(page.getByTestId("import-result")).toContainText("2 new");
    await page.getByTestId("import-run").click();
    await expect(page.getByTestId("import-result")).toContainText("Imported");
    await expect(page.getByTestId("count-students")).toHaveText("2");
    await expect(page.getByTestId("batch-IT-A").getByTestId("batch-students")).toHaveText("2");
  });

  test("shows the demo college structure and remains English with a legacy Tamil preference", async ({ page }) => {
    const { token } = await loginAs(page, "admin", { lang: "ta" });
    const response = await page.request.get(`${API}/admin/colleges/col_demo_001`, { headers: { Authorization: `Bearer ${token}` } });
    expect(response.ok()).toBeTruthy();
    const { college } = await response.json();
    await page.goto("/admin/colleges/col_demo_001/structure");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByTestId("count-students")).toHaveText(String(college.students));
    await expect(page.getByTestId("import-check")).toContainText("Check file");
  });

  test("blocks the trainer role", async ({ page }) => {
    await loginAs(page, "trainer");
    await page.goto("/admin/colleges/col_demo_001/structure");
    await expect(page.getByTestId("import-section")).toHaveCount(0);
    await expect(page.getByText(/Access restricted/i)).toBeVisible();
  });
});
