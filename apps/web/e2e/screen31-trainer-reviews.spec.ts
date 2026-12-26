import { test, expect } from "@playwright/test";
import { loginAs } from "./helpers/auth";

test("scoped queue, demo checks, revision diff and approval", async ({ page }, info) => {
  await loginAs(page, "trainer", { lang: "ta" });
  await page.goto("/trainer/reviews");
  await expect(page.getByRole("heading", { name: "Trainer Code Reviews" })).toBeVisible();
  await expect(page.getByRole("row", { name: /#39 Demo/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath("queue.png") });
  await page.getByRole("button", { name: "How code review works" }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByLabel("Student name").fill("Priya");
  await page.getByLabel("Submission title").fill("booking");
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByLabel("All teams").selectOption({ label: "Team Phoenix" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("link", { name: "Review", exact: true }).click();
  await expect(page.getByText("services/booking_service.py").first()).toBeVisible();
  await expect(page.getByTestId("code-diff")).toContainText("BookingNotFoundException");
  await page.getByRole("button", { name: "Side by side" }).click();
  await page.getByLabel("Full screen", { exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByLabel("Exit full screen").click();
  await page.getByRole("button", { name: "Unified" }).click();
  await page.screenshot({ path: info.outputPath("workspace.png") });
  await page.getByRole("button", { name: "Automated Checks", exact: true }).click();
  await expect(page.getByText("14/14 passed")).toBeVisible();
  await expect(page.getByText("Not Run").first()).toBeVisible();
  await page.getByRole("button", { name: "Approve", exact: true }).first().click();
  await page.getByRole("button", { name: "Approve review" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Enter feedback" })).toContainText("Enter feedback");
  await page.getByLabel("General feedback").fill("Validated booking and tests.");
  await page.getByLabel("Review score").fill("81");
  await page.getByRole("button", { name: "Approve review" }).click();
  await expect(page.getByText(/Review approved/)).toBeVisible();
  await page.getByRole("link", { name: "Back to Reviews" }).click();
  await expect(page.getByLabel("Student name")).toHaveValue("Priya");
  await expect(page.getByLabel("Submission title")).toHaveValue("booking");
  await expect(page.locator("tbody tr")).toContainText("Approved");
});

test("student submits code, receives comments and revises the same task", async ({ page, browser }) => {
  test.skip(!process.env.PLAYWRIGHT_ISOLATED_SERVERS && !process.env.CI, "Disposable demo accounts only");
  test.setTimeout(75000);
  await loginAs(page, "student");
  await page.goto("/student/projects/board");
  await page.getByTestId("card-task_04").getByRole("button", { name: "Submit code" }).click();
  await page.getByLabel("File name").fill("booking.py");
  await page.getByLabel("Source code").fill("def book():\n    return 0");
  await page.getByRole("button", { name: "Send for code review" }).click();
  await expect(page.getByText("IREP submission", { exact: false }).first()).toBeVisible();
  const trainer = await browser.newPage();
  await loginAs(trainer, "trainer");
  await trainer.goto("/trainer/reviews");
  await trainer
    .locator("tbody tr")
    .filter({ hasText: "IREP submission" })
    .first()
    .getByRole("link", { name: "Review" })
    .click();
  await trainer.getByRole("button", { name: "Comment on new line 2" }).click();
  await trainer.getByLabel("Comment on line 2").fill("Return the booking id.");
  await trainer.getByRole("button", { name: "Post comment" }).click();
  await expect(trainer.getByText("Return the booking id.")).toBeVisible();
  await trainer.getByRole("button", { name: "Request Changes", exact: true }).first().click();
  await trainer.getByLabel("General feedback").fill("Return the saved identifier");
  await trainer.getByRole("button", { name: "Save draft" }).click();
  await expect(trainer.getByText("Private draft saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Return the booking id.")).toBeVisible();
  await expect(page.getByText("Return the saved identifier")).toHaveCount(0);
  await trainer.getByRole("button", { name: "Send revision request" }).click();
  await expect(trainer.getByText(/Student notified/)).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Submit corrected code" }).click();
  await page.getByLabel("Source code").fill("def book():\n    return booking.id");
  await page.getByRole("button", { name: "Send for code review" }).click();
  await expect(page.getByTestId("code-diff")).toContainText("booking.id");
  await trainer.reload();
  await expect(trainer.getByTestId("code-diff")).toContainText("booking.id");
  await trainer.getByRole("button", { name: "Approve", exact: true }).first().click();
  await trainer.getByLabel("General feedback").fill("Identifier handling looks correct.");
  await trainer.getByLabel("Code correctness").selectOption("5");
  await trainer.getByRole("button", { name: "Approve review" }).click();
  await expect(trainer.getByText("Review approved.")).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Code correctness.*5\/5/)).toBeVisible();
  await page.getByRole("link", { name: "Back to Sprint Board" }).click();
  await expect(page.getByTestId("col-done").getByTestId("card-task_04")).toBeVisible();
  await trainer.close();
});
