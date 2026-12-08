import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A run-scoped, private cache, not a persistent session or a production auth bypass.
// Playwright workers inherit this environment variable, including replacement workers.
export default function globalSetup() {
  const dir = mkdtempSync(join(tmpdir(), "irep-e2e-auth-"));
  process.env.IREP_E2E_AUTH_CACHE = dir;
  return () => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.IREP_E2E_AUTH_CACHE;
  };
}
