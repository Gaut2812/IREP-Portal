import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { LABS_API_BASE } from "../lib/env";
import { server } from "../test/setup";
import { LabsApiError, LabsContractError, labsRequest } from "./client";

describe("labs client", () => {
  it("turns a contract error body into LabsApiError with its code", async () => {
    server.use(http.get(`${LABS_API_BASE}/x`, () => HttpResponse.json({ error: { code: "RATE_LIMITED", message: "Slow down", retryAfterSec: 30 } }, { status: 429 })));
    const err = await labsRequest(z.object({}), "/x").catch((e) => e);
    expect(err).toBeInstanceOf(LabsApiError);
    expect(err).toMatchObject({ status: 429, code: "RATE_LIMITED", retryAfterSec: 30 });
  });

  it("keeps the status when the error body is not the contract's", async () => {
    server.use(http.get(`${LABS_API_BASE}/x`, () => new HttpResponse("gateway", { status: 502 })));
    const err = await labsRequest(z.object({}), "/x").catch((e) => e);
    expect(err).toMatchObject({ status: 502, code: undefined });
  });

  it("rejects a response that does not match the contract", async () => {
    server.use(http.get(`${LABS_API_BASE}/x`, () => HttpResponse.json({ n: "not a number" })));
    const err = await labsRequest(z.object({ n: z.number() }), "/x").catch((e) => e);
    expect(err).toBeInstanceOf(LabsContractError);
  });
});
