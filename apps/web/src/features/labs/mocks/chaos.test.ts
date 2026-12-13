/** Bad-network mode: repeatable delays and drops, surfaced to screens as LabsNetworkError. */
import { describe, expect, it } from "vitest";
import { LabsApiError, LabsNetworkError } from "../api/client";
import { labsApi } from "../api/endpoints";
import { nextChaos, resetChaos, setChaos } from "./chaos";

describe("chaos", () => {
  it("is off by default", () => {
    expect(nextChaos()).toEqual({ delayMs: 0, drop: false });
  });

  it("repeats the same sequence for the same seed", () => {
    const run = () => { resetChaos(); setChaos({ enabled: true, seed: 7, minDelayMs: 0, maxDelayMs: 0 }); return Array.from({ length: 50 }, nextChaos); };
    expect(run()).toEqual(run());
    resetChaos();
  });

  it("turns a dropped connection into LabsNetworkError, not an API error", async () => {
    setChaos({ enabled: true, minDelayMs: 0, maxDelayMs: 0, dropRate: 1 });
    const err = await labsApi.practiceEnvs().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LabsNetworkError);
    expect(err).not.toBeInstanceOf(LabsApiError);
    resetChaos();
    await expect(labsApi.practiceEnvs()).resolves.toBeTruthy();
  });
});
