// @vitest-environment jsdom
/** Decision 4: a practice lab is viewed only after the student says yes. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { labsApi } from "../../api/endpoints";
import { ViewingBanner, ViewRequestDialog } from "./Viewing";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const inAMinute = () => new Date(Date.now() + 60_000).toISOString();

describe("ViewRequestDialog", () => {
  it("sends the student's yes", () => {
    const respond = vi.spyOn(labsApi, "respondToViewRequest").mockResolvedValue(undefined as never);
    const onDone = vi.fn();
    render(<ViewRequestDialog requestId="vr-1" trainerName="Ms Lakshmi" expiresAt={inAMinute()} skewMs={0} onDone={onDone} />);
    expect(screen.getByTestId("view-request-dialog").textContent).toContain("Ms Lakshmi");
    fireEvent.click(screen.getByTestId("view-allow"));
    expect(respond).toHaveBeenCalledWith("vr-1", true);
    expect(onDone).toHaveBeenCalled();
  });

  it("sends a no on Decline", () => {
    const respond = vi.spyOn(labsApi, "respondToViewRequest").mockResolvedValue(undefined as never);
    render(<ViewRequestDialog requestId="vr-2" trainerName="Ms Lakshmi" expiresAt={inAMinute()} skewMs={0} onDone={vi.fn()} />);
    fireEvent.click(screen.getByTestId("view-decline"));
    expect(respond).toHaveBeenCalledWith("vr-2", false);
  });

  it("closes by itself once the request has expired, without answering", () => {
    const respond = vi.spyOn(labsApi, "respondToViewRequest");
    const onDone = vi.fn();
    render(<ViewRequestDialog requestId="vr-3" trainerName="Ms Lakshmi" expiresAt={new Date(Date.now() - 1000).toISOString()} skewMs={0} onDone={onDone} />);
    expect(onDone).toHaveBeenCalled();
    expect(respond).not.toHaveBeenCalled();
  });
});

it("ViewingBanner names the trainer", () => {
  render(<ViewingBanner trainerName="Ms Lakshmi" startedAt={new Date().toISOString()} />);
  expect(screen.getByTestId("viewing-banner").textContent).toContain("Ms Lakshmi");
});
