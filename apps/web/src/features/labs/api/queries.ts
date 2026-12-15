/**
 * React Query keys and read hooks for lab screens. Mutations live in mutations.ts.
 * Later milestones add hooks here as screens need them; keep every key under `labsKeys`.
 */
import { useQuery } from "@tanstack/react-query";
import { labsApi } from "./endpoints";
import type * as S from "./schemas";

export const labsKeys = {
  all: ["labs"] as const,
  practiceEnvs: () => [...labsKeys.all, "practice-envs"] as const,
  usage: () => [...labsKeys.all, "usage"] as const,
  status: () => [...labsKeys.all, "status"] as const,
  myLabRequests: () => [...labsKeys.all, "my-lab-requests"] as const,
  activeSessions: () => [...labsKeys.all, "sessions", "active"] as const,
  session: (id: string) => [...labsKeys.all, "sessions", id] as const,
  tree: (id: string, path = "") => [...labsKeys.all, "sessions", id, "tree", path] as const,
  file: (id: string, path: string) => [...labsKeys.all, "sessions", id, "file", path] as const,
  datasets: (id: string) => [...labsKeys.all, "sessions", id, "datasets"] as const,
  /** Everything read from the lab's cloud: invalidated together when the cloud changes (plan §5.5). */
  cloud: (id: string) => [...labsKeys.all, "sessions", id, "cloud"] as const,
  cloudResources: (id: string) => [...labsKeys.all, "sessions", id, "cloud", "resources"] as const,
  cloudCost: (id: string) => [...labsKeys.all, "sessions", id, "cloud", "cost"] as const,
  cloudCredentials: (id: string) => [...labsKeys.all, "sessions", id, "cloud", "credentials"] as const,
  variables: (id: string, kernelId: string, version: number) => [...labsKeys.all, "sessions", id, "variables", kernelId, version] as const,
  myAssessments: () => [...labsKeys.all, "my-assessments"] as const,
  assessment: (id: string) => [...labsKeys.all, "assessments", id] as const,
  myResult: (id: string) => [...labsKeys.all, "assessments", id, "result"] as const,
  batches: () => [...labsKeys.all, "trainer", "batches"] as const,
  live: (batchId?: string) => [...labsKeys.all, "trainer", "live", batchId ?? "all"] as const,
  trainerAssessments: (batchId?: string) => [...labsKeys.all, "trainer", "assessments", batchId ?? "all"] as const,
  assessmentDef: (id: string) => [...labsKeys.all, "trainer", "assessment-def", id] as const,
  results: (id: string) => [...labsKeys.all, "trainer", "results", id] as const,
  checkTemplates: (kind?: S.LabKind) => [...labsKeys.all, "check-templates", kind ?? "all"] as const,
  labRequests: (status?: string) => [...labsKeys.all, "trainer", "lab-requests", status ?? "all"] as const,
  batchUsage: (batchId?: string) => [...labsKeys.all, "trainer", "usage", batchId ?? "all"] as const,
};

export const usePracticeEnvs = () => useQuery({ queryKey: labsKeys.practiceEnvs(), queryFn: labsApi.practiceEnvs });
export const useLabUsage = () => useQuery({ queryKey: labsKeys.usage(), queryFn: labsApi.usage });
/** Maintenance notice; lab pages poll it every 60 s. */
export const useLabsStatus = () => useQuery({ queryKey: labsKeys.status(), queryFn: labsApi.status, refetchInterval: 60_000 });
export const useMyLabRequests = () => useQuery({ queryKey: labsKeys.myLabRequests(), queryFn: labsApi.myLabRequests });
export const useActiveSessions = () => useQuery({ queryKey: labsKeys.activeSessions(), queryFn: labsApi.activeSessions });
export const useMyAssessments = () => useQuery({ queryKey: labsKeys.myAssessments(), queryFn: labsApi.myAssessments });
export const useAssessment = (id: string) => useQuery({ queryKey: labsKeys.assessment(id), queryFn: () => labsApi.assessment(id), enabled: !!id });
export const useMyResult = (id: string) => useQuery({ queryKey: labsKeys.myResult(id), queryFn: () => labsApi.myResult(id) });
export const useTrainerBatches = () => useQuery({ queryKey: labsKeys.batches(), queryFn: labsApi.batches });

/** Session state. `pollMs` is the fallback when the events socket is down (5 s per the contract). */
export const useLabSession = (id: string, pollMs: number | false = false) =>
  useQuery({ queryKey: labsKeys.session(id), queryFn: () => labsApi.session(id), refetchInterval: pollMs });

/** One folder of the lab's home (path relative to ~). Refreshed every 10 s so files made in the terminal appear. */
export const useTree = (id: string, path = "", enabled = true) =>
  useQuery({ queryKey: labsKeys.tree(id, path), queryFn: () => labsApi.tree(id, path), enabled, refetchInterval: 10_000 });

// ---------------------------------------------------------------- trainer: Lab board (screen 50)
/** Live rows refresh every 10 s and on focus (plan T1). */
export const useLiveRows = (batchId?: string) =>
  useQuery({ queryKey: labsKeys.live(batchId), queryFn: () => labsApi.live(batchId), refetchInterval: 10_000, refetchOnWindowFocus: true });
export const useTrainerAssessments = (batchId?: string) =>
  useQuery({ queryKey: labsKeys.trainerAssessments(batchId), queryFn: () => labsApi.trainerAssessments(batchId) });
export const useAssessmentDef = (id: string) =>
  useQuery({ queryKey: labsKeys.assessmentDef(id), queryFn: () => labsApi.assessmentDef(id), enabled: !!id && id !== "new" });
export const useResults = (id: string) => useQuery({ queryKey: labsKeys.results(id), queryFn: () => labsApi.results(id), enabled: !!id });
export const useCheckTemplates = (kind?: S.LabKind) =>
  useQuery({ queryKey: labsKeys.checkTemplates(kind), queryFn: () => labsApi.checkTemplates(kind), staleTime: Infinity });
export const useLabRequests = (status?: "pending" | "approved" | "denied") =>
  useQuery({ queryKey: labsKeys.labRequests(status), queryFn: () => labsApi.labRequests(status) });
export const useBatchUsage = (batchId?: string) => useQuery({ queryKey: labsKeys.batchUsage(batchId), queryFn: () => labsApi.batchUsage(batchId) });
