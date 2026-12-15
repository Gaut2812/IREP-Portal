// @vitest-environment jsdom
/**
 * Screen S1 against the mocks (UI reference p2 and the launch dialogs of p6). The clock is fixed at
 * Saturday 12 Dec 2026, 12:00 IST, inside the reference's 10 AM – 5 PM assessment window.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_BASE } from "@/lib/api";
import { resetDb } from "../../mocks/db";
import { type PresetId, setPreset } from "../../mocks/presets";
import { server } from "../../test/setup";
import { VirtualLabsBody, UsageLine } from "./VirtualLabsHome";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/LanguageContext", () => ({ useLanguage: () => ({ t: (k: string) => k, lang: "en" }) }));

const OTHER_LABS = {
  labs: [
    { id: "lab_linux", name: "Linux (old)", category: "Software Engineering", description: "", icon: "terminal", chips: [], footer: "", requires_approval: false, session_minutes: 60, action: "launch", locked: null },
    { id: "lab_cyber_range", name: "Cyber Range", category: "Cybersecurity", description: "Attack and defend.", icon: "shield", chips: [{ label: "Approval", type: "red" }], footer: "Needs approval", requires_approval: true, session_minutes: 60, action: "request", locked: null },
  ],
  active_sessions: [],
  usage: { lab_minutes_used: 0, lab_minutes_quota: 0, cloud_credits_left_pct: 100 },
  queue: { waiting: 0, label: "" },
};

function renderHome(preset: PresetId = "happy") {
  setPreset(preset);
  resetDb();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <UsageLine />
      <VirtualLabsBody />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-12T06:30:00Z"));
  push.mockReset();
  server.use(http.get(`${API_BASE}/student/labs`, () => HttpResponse.json(OTHER_LABS)));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Virtual Labs (S1)", () => {
  it("shows the month total and the weekly limit in the header", async () => {
    renderHome();
    expect((await screen.findByTestId("labs-usage")).textContent).toMatch(/This month:.*min of lab time · This week: 78 of 240 min/);
  });

  it("lists the trainer's assessments in state order, with the reference's lines and buttons", async () => {
    renderHome();
    const open = await screen.findByTestId("assigned-asm-deploy-web");
    expect(screen.getByTestId("assigned-open-count").textContent).toContain("1 open");
    expect(open.textContent).toContain("Open now");
    expect(open.textContent).toMatch(/Set by .* · 4 tasks · \d+ points · \d+ min once you start/);
    expect(open.textContent).toContain("Closes today, 5:00 PM");
    expect(within(open).getByTestId("start-assessment").getAttribute("href")).toBe("/student/labs/assessments/asm-deploy-web");

    const cards = screen.getAllByTestId(/^assigned-asm-/).map((el) => el.dataset.state);
    expect(cards).toEqual(["open", "upcoming", "graded"]);
    const upcoming = screen.getAllByTestId(/^assigned-asm-/)[1];
    expect(upcoming.textContent).toContain("Opens tomorrow, 10:00 AM");
    expect(upcoming.textContent).toContain("Not open yet");
    const graded = screen.getAllByTestId(/^assigned-asm-/)[2];
    expect(graded.textContent).toMatch(/Graded · 42 \/ \d+/);
    expect(graded.textContent).toMatch(/Submitted \d+ \w+ · 4 of 5 tasks passed/);
    expect(within(graded).getByTestId("view-result").getAttribute("href")).toMatch(/\/result$/);
  });

  it("shows the practice labs with the other labs and filters them by track", async () => {
    renderHome();
    const linux = await screen.findByTestId("practice-linux");
    expect(linux.textContent).toContain("Home folder 0.4 / 2 GB");
    expect(screen.getByTestId("practice-docker_k8s").textContent).toContain("Last used: today");
    expect(await screen.findByTestId("lab-lab_cyber_range")).toBeTruthy();
    expect(screen.queryByTestId("lab-lab_linux")).toBeNull();   // the contract's Linux replaces the old card

    fireEvent.click(screen.getByRole("button", { name: "Software Engineering" }));
    expect(screen.getByTestId("practice-linux")).toBeTruthy();
    expect(screen.queryByTestId("practice-docker_k8s")).toBeNull();
    expect(screen.queryByTestId("lab-lab_cyber_range")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All labs" }));
    expect(screen.getByTestId("practice-docker_k8s")).toBeTruthy();
  });

  it("shows AI Notebook and Cloud Lab from the contract, and hides the old notebook and Cloud Sandbox cards: one card per lab", async () => {
    const withOld = {
      ...OTHER_LABS,
      labs: [
        ...OTHER_LABS.labs,
        { id: "lab_ai_notebook", name: "AI Notebook (old)", category: "AI & Data Science", description: "", icon: "cpu", chips: [], footer: "", requires_approval: false, session_minutes: 120, action: "launch", locked: null },
        { id: "lab_cloud", name: "Cloud Sandbox", category: "Cloud & DevOps", description: "AWS Academy Learner Lab.", icon: "cloud", chips: [], footer: "", requires_approval: false, session_minutes: 120, action: "launch", locked: null },
      ],
    };
    server.use(http.get(`${API_BASE}/student/labs`, () => HttpResponse.json(withOld)));
    renderHome();
    const notebook = await screen.findByTestId("practice-ai_notebook");
    expect(notebook.textContent).toContain("AI Notebook");
    expect(notebook.textContent).toContain("Sem 2+");
    expect(screen.getByTestId("practice-cloud").textContent).toContain("Cloud Lab");
    await waitFor(() => expect(screen.getByTestId("lab-lab_cyber_range")).toBeTruthy());   // the other labs have loaded
    expect(screen.queryByTestId("lab-lab_ai_notebook")).toBeNull();   // the contract's AI Notebook replaces the old card
    expect(screen.queryByTestId("lab-lab_cloud")).toBeNull();         // Cloud Lab is the one cloud card (owner, 2026-12-14)

    fireEvent.click(screen.getByRole("button", { name: "AI & Data Science" }));
    expect(screen.getByTestId("practice-ai_notebook")).toBeTruthy();
    expect(screen.queryByTestId("practice-cloud")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cloud & DevOps" }));
    expect(screen.getByTestId("practice-cloud")).toBeTruthy();
    expect(screen.queryByTestId("lab-lab_cloud")).toBeNull();
  });

  it("launches a practice lab and goes to its session", async () => {
    renderHome();
    fireEvent.click(await screen.findByTestId("launch-linux"));
    await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringMatching(/^\/student\/labs\/sessions\/.+/)));
  });

  it("asks the trainer for more time when the week is used up", async () => {
    renderHome("weekly-limit-reached");
    await waitFor(() => expect(screen.getByTestId("labs-usage").textContent).toContain("240 of 240 min"));
    fireEvent.click(await screen.findByTestId("launch-linux"));
    const dialog = await screen.findByTestId("weekly-limit-dialog");
    expect(dialog.textContent).toMatch(/You used 240 of 240 minutes this week\. It resets Monday 6:00 AM\./);
    fireEvent.click(within(dialog).getByTestId("ask-more-time"));
    expect(await within(dialog).findByTestId("request-sent")).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });

  it("offers to stop the running lab before launching another", async () => {
    renderHome("practice-already-running");
    const launch = await screen.findByTestId(/^launch-(linux|docker_k8s)$/);
    fireEvent.click(launch);
    const dialog = await screen.findByTestId("practice-running-dialog");
    expect(within(dialog).getByRole("link", { name: "Go to my running lab" }).getAttribute("href")).toMatch(/^\/student\/labs\/sessions\//);
    fireEvent.click(within(dialog).getByTestId("stop-and-launch"));
    await waitFor(() => expect(push).toHaveBeenCalled());
  });

  it("shows maintenance and turns Launch off", async () => {
    renderHome("labs-unavailable");
    expect((await screen.findByTestId("labs-maintenance")).textContent).toMatch(/Labs are under maintenance until .*\. Everything else in the portal works\./);
    await waitFor(() => expect((screen.getByTestId("launch-linux") as HTMLButtonElement).disabled).toBe(true));
  });
});
