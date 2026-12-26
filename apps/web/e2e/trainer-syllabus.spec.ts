import { expect, test } from "@playwright/test";
import { bearer, loginAs } from "./helpers/auth";

const api = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";

test("a trainer schedules a program topic and a cross-college learner sees it in Courses", async ({ browser }) => {
  const trainer = await browser.newPage();
  const student = await browser.newPage();
  const guest = await browser.newPage();
  try {
    const { token } = await loginAs(trainer, "trainer");
    const groups = await trainer.request.get(`${api}/trainer/batches`, { headers: bearer(token) });
    expect(groups.ok()).toBeTruthy();
    const group = (await groups.json()).batches.find((row: { program: string }) => row.program === "Fictional Engineering Foundations");
    expect(group?.id).toBeTruthy();
    await trainer.goto("/trainer/courses");
    const selector = trainer.getByRole("combobox", { name: "Learning group", exact: true });
    await selector.selectOption(group.id);
    await expect(trainer.getByRole("heading", { name: group.program, exact: true })).toBeVisible();
    await expect(trainer.getByLabel("Module name")).toHaveCount(0);
    const run = Date.now().toString().slice(-7);
    const module = `Engineering workshops ${run}`;
    const topic = `Designing an interface ${run}`;
    const button = (name:string) => trainer.getByRole("button",{name,exact:true});
    const dialog = trainer.getByRole("dialog");
    const edit = async (kind:"Topic"|"Module", title:string, action="Add") => {
      await button(action+" "+kind).first().click();
      await dialog.getByLabel(kind+" name").fill(title);
      await button("Save "+kind).click();
      await expect(dialog).toHaveCount(0);
      await expect(trainer.getByRole("heading",{name:title,exact:true})).toBeVisible();
    };
    await edit("Module","Introduction "+run);
    await edit("Module",module,"Edit");
    await edit("Module","Practice "+run);
    await button("Move Practice "+run+" up").click();
    await expect(trainer.getByTestId("module-row").first()).toContainText("Practice "+run);
    await trainer.getByTestId("module-row").filter({hasText:module}).locator("button[aria-pressed]").click();
    await edit("Topic","Foundations "+run);
    await edit("Topic",topic,"Edit");
    await edit("Topic","Review "+run);
    await button("Move Review "+run+" up").click();
    await expect(trainer.getByTestId("topic-row").first()).toContainText("Review "+run);
    await button("Add Topic").click();
    await dialog.getByLabel("Topic name").fill("Duplicate");
    await dialog.getByLabel("Order").fill("1");
    await button("Save Topic").click();
    await expect(dialog.getByRole("alert")).toContainText("in use");
    await button("Cancel").click();
    const link = trainer.getByTestId("topic-row").filter({hasText:topic}).getByRole("link",{name:"Schedule Class"});
    await link.click();
    await expect(trainer.getByRole("combobox", { name: "Syllabus topic" })).toHaveValue(/.+/);
    await expect(trainer.getByTestId("proposal-title")).toHaveValue(topic);
    const date = new Date();
    date.setDate(date.getDate() + 10 + Number(run) % 80);
    const localDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    await trainer.getByTestId("proposal-date").fill(localDate);
    await trainer.getByTestId("proposal-reason").fill("Program workshop linked to this syllabus topic");
    await trainer.getByTestId("proposal-send").click();
    await expect(trainer.getByTestId("proposal-sent")).toBeVisible();

    await trainer.goto("/trainer/courses?batch="+group.id);
    await trainer.getByTestId("module-row").filter({hasText:module}).locator("button[aria-pressed]").click();
    await expect(trainer.getByTestId("topic-row").filter({hasText:topic})).toContainText("Scheduled");
    await expect(trainer.getByRole("progressbar",{name:"Teaching completion"})).toHaveAttribute("aria-valuenow","0");
    await trainer.screenshot({path:test.info().outputPath("curriculum.png"),fullPage:true});
    await trainer.setViewportSize({width:390,height:844});
    expect(await trainer.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await trainer.screenshot({path:test.info().outputPath("curriculum-mobile.png"),fullPage:true});
    await loginAs(student, "student", { identifier: "learner.harbour@demo.invalid" });
    await student.goto("/student/courses");
    await expect(student.getByRole("heading", { name: topic, exact: true })).toBeVisible();
    await expect(student.getByRole("region", { name: "Program syllabus" })).toContainText("Arun Kumar");
    await expect(student.getByRole("button", { name: "Watch Recording" })).toHaveCount(0);

    await loginAs(guest, "student");
    await guest.goto("/student/courses");
    await expect(guest.getByTestId("course-cards")).toBeVisible();
    await expect(guest.getByRole("heading", { name: topic, exact: true })).toHaveCount(0);
  } finally {
    await Promise.all([trainer.close(), student.close(), guest.close()]);
  }
});

test("course drafts stay group-scoped and expose lesson preview and download", async ({page})=>{
  await loginAs(page,"trainer");
  await page.goto("/trainer/courses/library");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const dialog=page.getByRole("dialog");
  await expect(page.getByRole("tab",{name:"Content Library"})).toHaveAttribute("aria-selected","true");
  const title="Practice guide "+Date.now();
  await button("Create course").click();
  await dialog.getByLabel("Course title").fill(title);
  await dialog.getByLabel("Description").fill("Write down the requirements before coding.");
  await dialog.getByLabel("Skill").selectOption({index:1});
  await button("Create draft").click();
  await button("Add lesson").click();
  await dialog.getByLabel("Lesson title").fill("Problem statement");
  await dialog.getByLabel("Lesson content").fill("List the constraints.");
  await dialog.getByRole("button",{name:"Add lesson"}).click();
  await expect(dialog).toContainText("List the constraints.");
  const downloaded=page.waitForEvent("download");
  await button("Download text").click();
  expect((await downloaded).suggestedFilename()).toMatch(/\.txt$/);
  await page.keyboard.press("Escape");
  const row=page.getByRole("article").filter({hasText:title});
  await row.getByRole("button",{name:"Edit",exact:true}).click();
  await dialog.getByLabel("Course title").fill(title+" revised");
  await button("Save changes").click();
  await expect(dialog).toContainText(title+" revised");
  await page.keyboard.press("Escape");
  await row.getByRole("button",{name:"Delete"}).click();
  await dialog.getByRole("button",{name:"Delete draft"}).click();
  await expect(row).toHaveCount(0);
});

test("withdrawing a group recording removes it from My Courses and publishing restores it",async({page,browser})=>{
  test.skip(!process.env.PLAYWRIGHT_ISOLATED_SERVERS && !process.env.CI,"Isolated test database only");
  await loginAs(page,"trainer");
  const student=await browser.newPage();
  try {
    await loginAs(student,"student");
    await page.goto("/trainer/courses");
    await page.getByRole("combobox",{name:"Learning group",exact:true}).selectOption("bat_aids_s5_aids");
    await page.getByRole("tab",{name:"Class Recordings"}).click();
    const first=page.getByRole("article").first();
    await expect(first).toContainText("Published");
    const title="Class replay "+Date.now();
    const dialog=page.getByRole("dialog");
    await first.getByRole("button",{name:"Edit details"}).click();
    await dialog.getByLabel("Recording title").fill(title);
    await dialog.getByRole("button",{name:"Save details"}).click();
    await expect(first).toContainText(title);
    await first.getByRole("button",{name:"Preview"}).click();
    await expect(dialog.locator("video")).toHaveAttribute("src",/trainer-replay/);
    await page.keyboard.press("Escape");
    const change=async(name:string)=>{
      await first.getByRole("button",{name,exact:true}).click();
      await dialog.getByRole("button",{name,exact:true}).click();
      await expect(first).toContainText(name==="Publish"?"Published":"Draft");
    };
    await change("Unpublish");
    await student.goto("/student/courses");
    const search=student.getByRole("searchbox",{name:"Search recordings"});
    await search.fill(title);
    await expect(student.getByText("No recordings match your search and filters.")).toBeVisible();
    await change("Publish");
    await student.reload();
    await search.fill(title);
    await expect(student.getByText(title,{exact:true}).first()).toBeVisible();
    await page.getByRole("combobox",{name:"Learning group",exact:true}).selectOption("batch_fictional_foundations");
    await expect(page.getByRole("heading",{name:"Fictional Engineering Foundations"})).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);
  } finally {await student.close();}
});
