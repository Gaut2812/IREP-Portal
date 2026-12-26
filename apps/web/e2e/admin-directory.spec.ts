import { expect, test } from "@playwright/test";
import { loginAs } from "./helpers/auth";

const api = (process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1") + "/admin/training";
const cases = [
  ["Students", "students", "Readiness breakdown"],
  ["Trainers", "trainers", "Batches and training progress"],
  ["Training programs", "programs", "Syllabus"],
  ["Program batches", "batches", "Assessments"],
] as const;

test("administration cards open matching directories, details and enrollment", async ({ page }) => {
  test.setTimeout(120000);
  const { token } = await loginAs(page, "admin");
  const headers = { Authorization: "Bearer " + token };
  const overview = await (await page.request.get(api + "/overview", { headers })).json();
  for (const [label, kind, heading] of cases) {
    await page.goto("/admin");
    const total = overview[kind === "batches" ? "program_batches" : kind];
    const card = page.getByRole("link").filter({ has: page.getByRole("heading", { name: label, exact: true }) });
    await expect(card.locator("p")).toHaveText(String(total));
    await card.click({ position: { x: 12, y: 12 } });
    await expect(page.getByRole("heading", { name: label + " (" + total + ")" })).toBeVisible();
    const result = await (await page.request.get(api + "/directory/" + kind, { headers })).json();
    expect(result.total).toBe(total);
    const target = result.items.find((item: { enrolled?: number }) => item.enrolled) ?? result.items[0];
    await page.getByRole("link", { name: "View Details for " + target.name, exact: true }).first().click();
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    if (kind !== "students") {
      await expect(page.getByRole("heading", { name: "Enrolled students (" + target.enrolled + ")" })).toBeVisible();
    }
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await page.getByRole("link", { name: "Back to " + label, exact: true }).click();
    await expect(page.getByRole("heading", { name: label + " (" + total + ")" })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole("link", { name: "Back to dashboard", exact: true }).click();
    await expect(page).toHaveURL(/\/admin$/);
  }
});

test("student filters, pagination and return navigation", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto("/admin/training/students");
  await page.getByRole("link", { name: "Next", exact: true }).click();
  await expect(page.getByText(/^21–40 of /)).toBeVisible();
  await page.getByLabel("Search", { exact: true }).fill("learner.harbour@demo.invalid");
  await page.getByRole("combobox", { name: "College" }).selectOption({ label: "Fictional Harbour Engineering College" });
  await page.getByRole("combobox", { name: "Training program" }).selectOption({ label: "Fictional Engineering Foundations" });
  await page.getByRole("combobox", { name: "Batch" }).selectOption({ label: "Batch 006" });
  await page.getByRole("checkbox", { name: "Not yet assessed" }).check();
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Students (1)" })).toBeVisible();
  await page.getByRole("link", { name: /View Details for/ }).click();
  await expect(page.getByText("Not yet assessed", { exact: true }).first()).toBeVisible();
  await page.getByRole("link", { name: "Back to Students", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Students (1)" })).toBeVisible();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(page.getByText(/^1–20 of /)).toBeVisible();
});

test("admin can manage planning details from a newly created program", async ({ page }) => {
  const { token } = await loginAs(page, "admin");
  const headers = { Authorization: "Bearer " + token };
  const title = "Directory workshop " + Date.now();
  const response = await page.request.post(api + "/programs", { headers, data: { name: title, track: "Engineering" } });
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  const path = "/admin/training/programs/" + id;
  await page.goto(path);
  await page.getByRole("link", { name: "Manage program", exact: true }).click();
  await page.getByText("Edit " + title, { exact: true }).click();
  const editor = page.locator("details").filter({ hasText: "Edit " + title });
  await editor.getByLabel("Description").fill("Workshop on data structures");
  await editor.getByLabel("Program start date").fill("2030-01-01");
  await editor.getByLabel("Program end date").fill("2030-01-14");
  await editor.getByRole("button", { name: "Save program details" }).click();
  await expect(page.getByText("Program details saved.")).toBeVisible();
  await page.goto(path);
  await expect(page.getByText("Workshop on data structures")).toBeVisible();
  await expect(page.getByText("14 days")).toBeVisible();
  await expect(page.getByText("No batches assigned.")).toBeVisible();
});
