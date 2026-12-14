import {test,expect} from "@playwright/test";
import {loginAs} from "./helpers/auth";

test("employer dashboard reads counts and sidebar selects exactly one route",async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 await loginAs(page,"employer");
 await page.goto("/employer");
 const sidebar=page.getByTestId("desktop-sidebar");
 await expect(page.getByTestId("employer-available")).toBeVisible();
 await expect(page.getByTestId("employer-total-requests")).toBeVisible();
 for(const [label,route] of [["Create request","request"],["Request tracking","requests"],["Talent discovery","candidates"],["Shortlist","shortlist"],["Company profile","company"]]){
   await sidebar.getByRole("link",{name:label,exact:true}).click();
   await expect(page).toHaveURL(new RegExp("/employer/"+route+"$"));
   await expect(sidebar.locator('[aria-current="page"]')).toHaveCount(1);
   await expect(sidebar.getByRole("link",{name:label,exact:true})).toHaveAttribute("aria-current","page");
 }
});
