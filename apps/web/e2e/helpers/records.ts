import { expect, test as base } from "@playwright/test";
import { bearer, loginAs } from "./auth";

const api = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";

export const test = base.extend<{ records: (collegeId?: string) => Promise<void> }>({
  records: async ({ browser }, provide) => {
    const admin = await browser.newPage();
    const sessions: string[] = [];
    const { token } = await loginAs(admin, "super");
    const headers = bearer(token);
    try {
      await provide(async (collegeId = "col_demo_001") => {
        const response = await admin.request.post(`${api}/admin/support-sessions`, {
          headers, data: { college_id: collegeId, staff_user_id: "usr_irep_staff_01", minutes: 15, reason: "Browser verification of scoped staff access" },
        });
        expect(response.status()).toBe(201);
        sessions.push((await response.json()).id);
      });
    } finally {
      for (const id of sessions) {
        expect((await admin.request.post(`${api}/admin/support-sessions/${id}/end`, { headers })).ok()).toBeTruthy();
      }
      await admin.close();
    }
  },
});
