/** Every endpoint in the contract has a mock handler, and every handler belongs to the contract. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { LABS_API_BASE } from "../lib/env";
import { handlers } from "./handlers";

const contractPath = fileURLToPath(new URL("../../../../contracts/labs.openapi.yaml", import.meta.url));
const contract = parse(readFileSync(contractPath, "utf8")) as { paths: Record<string, Record<string, unknown>> };
const METHODS = ["get", "post", "put", "patch", "delete"];

const fromContract = Object.entries(contract.paths).flatMap(([path, ops]) =>
  Object.keys(ops).filter((m) => METHODS.includes(m)).map((m) => `${m.toUpperCase()} ${LABS_API_BASE}${path.replace(/\{(\w+)\}/g, ":$1")}`));

// MSW names params after the handler, not the contract; compare with params blanked.
const norm = (s: string) => s.replace(/:\w+/g, ":p");
const fromMocks = handlers.map((h) => {
  const info = h.info as { method: string; path: string };
  return `${info.method} ${info.path}`;
});

describe("mock handlers cover the contract", () => {
  it("has a handler for every contract endpoint", () => {
    const mocked = new Set(fromMocks.map(norm));
    expect(fromContract.filter((e) => !mocked.has(norm(e)))).toEqual([]);
  });
  it("has no handler outside the contract", () => {
    const known = new Set(fromContract.map(norm));
    expect(fromMocks.filter((e) => !known.has(norm(e)))).toEqual([]);
  });
});
