import {test,expect} from "@playwright/test";
import {loginAs,bearer} from "./helpers/auth";

test("college is limited to monitoring and recruitment",async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  const {token}=await loginAs(page,"college");
  await page.goto("/college");
  const sidebar=page.getByTestId("desktop-sidebar");
  await expect(sidebar.getByRole("link",{name:"Overview",exact:true})).toBeVisible();
  await expect(sidebar.getByRole("link",{name:"Placement Readiness",exact:true})).toBeVisible();
  await expect(sidebar.getByRole("link",{name:"Recruitment requests",exact:true})).toBeVisible();
  await expect(sidebar.locator('a[href^="/college"]')).toHaveCount(3);
  await sidebar.getByRole("link",{name:"Placement Readiness",exact:true}).click();
  await expect(page.getByTestId("readiness-summary")).toBeVisible();
  await sidebar.getByRole("link",{name:"Recruitment requests",exact:true}).click();
  await expect(page).toHaveURL(/\/college\/recruitment$/);
  for(const route of ["structure","certifications","events","drives","timetable","moderation","messages","surveys","reports","billing","settings"]){
    await page.goto("/college/"+route);
    await expect(page).toHaveURL(/\/college$/);
  }
  const api=process.env.PLAYWRIGHT_API_URL||"http://localhost:8000/api/v1";
  expect((await page.request.get(api+"/college/readiness",{headers:bearer(token)})).status()).toBe(200);
  expect((await page.request.post(api+"/college/reports/generate",{headers:bearer(token),data:{report_type:"progress"}})).status()).toBe(403);
  expect((await page.request.get(api+"/college/reports",{headers:bearer(token)})).status()).toBe(403);
});
