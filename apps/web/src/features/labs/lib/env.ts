import { API_BASE } from "@/lib/api";

/**
 * Labs settings read at build time.
 *
 * NEXT_PUBLIC_USE_MOCKS=true answers every labs call from MSW (src/features/labs/mocks). Next inlines the value,
 * so a production build without it drops the mock layer entirely (`scripts/labs-bundle-check.mjs` verifies).
 * Components never read this flag: only the API client, the transports and LabsProviders do.
 */
export const USE_MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS === "true";

/**
 * The v1.5 lab screens (Linux and Docker & K8s from the labs contract). On with mocks; on against a real API
 * once it serves /api/v1/labs (NEXT_PUBLIC_LABS_V15=true). Off: the existing screens stay as they are.
 */
export const LABS_V15 = USE_MOCKS || process.env.NEXT_PUBLIC_LABS_V15 === "true";

/** The labs contract is mounted under /labs (contracts/labs.openapi.yaml explains why). */
export const LABS_API_BASE = (process.env.NEXT_PUBLIC_LABS_API_URL || `${API_BASE}/labs`).replace(/\/$/, "");
export const LABS_WS_BASE = LABS_API_BASE.replace(/^http/, "ws");

/**
 * Viewing a student's lab (6.11 rule 6). Until the privacy and legal review is done, viewing is allowed
 * only during assessments and class time, and outside class time the trainer must ask.
 */
export const SPECTATE_MODE = "class_and_assessment" as const;
