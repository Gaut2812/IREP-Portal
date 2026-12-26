import { describe, expect, it } from "vitest";
import { canShareScreen, mediaErrorKey, pickMain } from "./stageLayout";

const trainer = { identity: "usr_arun_01", role: "trainer" as const, hasScreen: false };
const priya = { identity: "usr_priya_01", role: "student" as const, hasScreen: false };
const kavin = { identity: "usr_kavin_01", role: "student" as const, hasScreen: false };

describe("main view order (B9): screen share, then spotlight, then trainer", () => {
  it("shows the trainer by default", () => {
    expect(pickMain([priya, trainer, kavin], null)).toEqual({ who: trainer, screen: false });
  });
  it("shows the spotlighted person instead of the trainer", () => {
    expect(pickMain([priya, trainer, kavin], "usr_kavin_01")).toEqual({ who: kavin, screen: false });
  });
  it("keeps a shared screen above the spotlight", () => {
    const sharing = { ...priya, hasScreen: true };
    expect(pickMain([sharing, trainer, kavin], "usr_kavin_01")).toEqual({ who: sharing, screen: true });
  });
  it("falls back to the trainer when the spotlighted person is not connected", () => {
    expect(pickMain([priya, trainer], "usr_gone")).toEqual({ who: trainer, screen: false });
  });
  it("is empty before anyone who can lead has joined", () => {
    expect(pickMain([priya], null)).toBeNull();
  });
});

describe("clear media errors", () => {
  it.each([
    ["NotAllowedError", "live_class.lk_media_denied"],
    ["SecurityError", "live_class.lk_media_denied"],
    ["NotFoundError", "live_class.lk_no_device"],
    ["OverconstrainedError", "live_class.lk_no_device"],
    ["NotReadableError", "live_class.lk_device_in_use"],
    ["AbortError", "live_class.action_failed"],
  ])("%s -> %s", (name, key) => {
    expect(mediaErrorKey({ name })).toBe(key);
  });
  it("handles errors without a name", () => {
    expect(mediaErrorKey(undefined)).toBe("live_class.action_failed");
  });
});

describe("screen share needs getDisplayMedia (most phones have none)", () => {
  it("is offered when the browser can capture the screen", () => {
    expect(canShareScreen({ mediaDevices: { getDisplayMedia: () => undefined } })).toBe(true);
  });
  it("is hidden otherwise", () => {
    expect(canShareScreen({ mediaDevices: {} })).toBe(false);
    expect(canShareScreen(undefined)).toBe(false);
  });
});
