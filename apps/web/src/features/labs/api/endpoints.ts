/**
 * One function per endpoint in contracts/labs.openapi.yaml. Request bodies are typed from the generated
 * OpenAPI types; responses are parsed with the zod schemas.
 */
import { z } from "zod";
import { labsBlob, labsCommand, labsRequest, labsText } from "./client";
import * as S from "./schemas";
import type { components, paths } from "./types.gen";

type Body<P extends keyof paths, M extends "post" | "put" | "patch"> =
  paths[P][M] extends { requestBody?: { content: { "application/json": infer B } } } ? B : never;

const enc = encodeURIComponent;
const sess = (id: string) => `/lab-sessions/${enc(id)}`;
const asmt = (id: string) => `/assessments/${enc(id)}`;
const trainerAsmt = (id: string) => `/trainer/assessments/${enc(id)}`;

export const labsApi = {
  // ---------------------------------------------------------------- student: practice
  practiceEnvs: () => labsRequest(z.array(S.PracticeEnv), "/me/practice-envs"),
  usage: () => labsRequest(S.LabUsage, "/me/lab-usage"),
  status: () => labsRequest(S.LabsStatus, "/status"),
  myLabRequests: () => labsRequest(z.array(S.LabRequest), "/me/lab-requests"),
  createLabRequest: (body: S.NewLabRequest) => labsRequest(S.LabRequest, "/me/lab-requests", { method: "POST", body }),
  startPractice: (body: Body<"/lab-sessions", "post">, idempotencyKey: string) =>
    labsRequest(S.LabSession, "/lab-sessions", { method: "POST", body, idempotencyKey }),
  activeSessions: () => labsRequest(z.array(S.LabSession), "/lab-sessions/active"),
  session: (id: string) => labsRequest(S.LabSession, sess(id)),
  stopSession: (id: string) => labsRequest(S.LabSession, sess(id), { method: "DELETE" }),
  notifyWhenReady: (id: string) => labsCommand(`${sess(id)}/notify-when-ready`, { method: "POST" }),
  keepAlive: (id: string) => labsCommand(`${sess(id)}/keepalive`, { method: "POST" }),
  extend: (id: string) => labsRequest(S.LabSession, `${sess(id)}/extend`, { method: "POST", body: { minutes: 30 } }),
  reset: (id: string) => labsCommand(`${sess(id)}/reset`, { method: "POST" }),
  openTerminal: (id: string, o: { name?: string; terminalId?: string } = {}) => labsRequest(S.TerminalGrant, `${sess(id)}/terminals`, { method: "POST", body: o }),
  closeTerminal: (id: string, terminalId: string) => labsCommand(`${sess(id)}/terminals/${enc(terminalId)}`, { method: "DELETE" }),
  tree: (id: string, path = "") => labsRequest(S.Tree, `${sess(id)}/tree`, { query: { path } }),
  readFile: (id: string, path: string) => labsText(`${sess(id)}/files`, { query: { path } }),
  /** With `ifMatch` (sha256 of the loaded version) a file changed elsewhere is refused with 409 CONFLICT. */
  writeFile: (id: string, path: string, content: string, ifMatch?: string) =>
    labsCommand(`${sess(id)}/files`, { method: "PUT", query: { path, ifMatch }, body: content }),
  upload: (id: string, path: string, form: FormData) => labsCommand(`${sess(id)}/upload`, { method: "POST", query: { path }, body: form }),
  uploadBatch: (id: string, path: string, form: FormData) =>
    labsRequest(S.UploadBatchResult, `${sess(id)}/upload-batch`, { method: "POST", query: { path }, body: form }),
  downloadHome: (id: string) => labsBlob(`${sess(id)}/download`),
  downloadFile: (id: string, path: string) => labsBlob(`${sess(id)}/download-file`, { query: { path } }),
  downloadFolder: (id: string, path: string) => labsBlob(`${sess(id)}/download-folder`, { query: { path } }),
  downloadLink: (id: string, body: components["schemas"]["DownloadLinkRequest"]) =>
    labsRequest(S.DownloadLink, `${sess(id)}/download-links`, { method: "POST", body }),
  changes: (id: string, since?: string) => labsRequest(S.Changes, `${sess(id)}/changes`, { query: { since } }),
  savedHome: (kind: S.LabKind) => labsBlob("/me/home-folder/download", { query: { kind } }),
  savedHomeLink: (kind: S.LabKind) => labsRequest(S.DownloadLink, "/me/home-folder/download-links", { method: "POST", body: { kind } }),
  cluster: (id: string, namespace?: string) => labsRequest(S.Cluster, `${sess(id)}/cluster`, { query: { namespace } }),
  validateYaml: (id: string, yaml: string) => labsRequest(S.YamlValidation, `${sess(id)}/yaml/validate`, { method: "POST", body: { yaml } }),
  logs: (id: string, pod: string, container?: string, tail?: number) =>
    labsRequest(S.Logs, `${sess(id)}/logs`, { query: { pod, container, tail } }),

  // ---------------------------------------------------------------- student: AI Notebook
  openKernel: (id: string, o: { kernelId?: string; notebookPath?: string } = {}) => labsRequest(S.KernelGrant, `${sess(id)}/kernels`, { method: "POST", body: o }),
  shutdownKernel: (id: string, kernelId: string) => labsCommand(`${sess(id)}/kernels/${enc(kernelId)}`, { method: "DELETE" }),
  restartKernel: (id: string, kernelId: string) => labsCommand(`${sess(id)}/kernels/${enc(kernelId)}/restart`, { method: "POST" }),
  interruptKernel: (id: string, kernelId: string) => labsCommand(`${sess(id)}/kernels/${enc(kernelId)}/interrupt`, { method: "POST" }),
  variables: (id: string, kernelId: string) => labsRequest(z.array(S.NotebookVariable), `${sess(id)}/variables`, { query: { kernelId } }),
  datasets: (id: string) => labsRequest(z.array(S.Dataset), `${sess(id)}/datasets`),
  jupyterLabLink: (id: string, path?: string) => labsRequest(S.JupyterLabLink, `${sess(id)}/jupyterlab-link`, { method: "POST", body: { path } }),

  // ---------------------------------------------------------------- student: Cloud
  cloudResources: (id: string) => labsRequest(z.array(S.CloudResource), `${sess(id)}/cloud/resources`),
  cloudCredentials: (id: string) => labsRequest(S.CloudCredentials, `${sess(id)}/cloud/credentials`),
  cloudCost: (id: string) => labsRequest(S.CloudCost, `${sess(id)}/cloud/cost`),
  resetCloud: (id: string) => labsCommand(`${sess(id)}/cloud/reset`, { method: "POST" }),

  // ---------------------------------------------------------------- student: project tracks (REAL_WORLD_LABS_SPEC.md F4)
  tracks: () => labsRequest(z.array(S.TrackSummary), "/tracks"),
  track: (slug: string) => labsRequest(S.TrackDetail, `/tracks/${enc(slug)}`),
  enrolInTrack: (slug: string) => labsRequest(S.TrackEnrolment, `/tracks/${enc(slug)}/enrol`, { method: "POST" }),

  // ---------------------------------------------------------------- student: assessments
  myAssessments: () => labsRequest(z.array(S.AssessmentForStudent), "/me/assessments"),
  assessment: (id: string) => labsRequest(S.AssessmentForStudent, asmt(id)),
  startAssessment: (id: string, idempotencyKey: string, stopActive = false) =>
    labsRequest(S.LabSession, `${asmt(id)}/start`, { method: "POST", body: { stopActive }, idempotencyKey }),
  selfCheck: (id: string) => labsRequest(S.SelfCheckResult, `${asmt(id)}/self-check`, { method: "POST" }),
  submit: (id: string) => labsRequest(S.SubmissionResult, `${asmt(id)}/submit`, { method: "POST" }),
  myResult: (id: string) => labsRequest(S.SubmissionResult, `${asmt(id)}/my-result`),
  respondToViewRequest: (requestId: string, accept: boolean) =>
    labsCommand(`/view-requests/${enc(requestId)}/respond`, { method: "POST", body: { accept } }),

  // ---------------------------------------------------------------- readiness (L34)
  labReadinessInput: (studentId: string) => labsRequest(S.LabReadinessInput, `/students/${enc(studentId)}/lab-readiness-input`),

  // ---------------------------------------------------------------- trainer: Lab board (screen 50)
  batches: () => labsRequest(z.array(S.Batch), "/trainer/batches"),
  live: (batchId?: string) => labsRequest(z.array(S.LiveRow), "/trainer/lab-board/live", { query: { batchId } }),
  spectate: (sessionId: string) => labsRequest(S.SpectateLink, `${sess(sessionId)}/spectate-links`, { method: "POST", body: { mode: "read_only" } }),
  endSpectate: (sessionId: string, linkId: string) => labsCommand(`${sess(sessionId)}/spectate-links/${enc(linkId)}`, { method: "DELETE" }),
  askToView: (sessionId: string, note?: string) => labsRequest(S.ViewRequest, `${sess(sessionId)}/view-requests`, { method: "POST", body: { note } }),
  viewRequest: (sessionId: string, requestId: string) => labsRequest(S.ViewRequest, `${sess(sessionId)}/view-requests/${enc(requestId)}`),
  message: (sessionId: string, text: string) => labsCommand(`${sess(sessionId)}/message`, { method: "POST", body: { text } }),
  extendByTrainer: (sessionId: string, minutes: number, reason?: string) =>
    labsRequest(S.LabSession, `${sess(sessionId)}/extend-by-trainer`, { method: "POST", body: { minutes, reason } }),
  stopByTrainer: (sessionId: string, note?: string) => labsCommand(`${sess(sessionId)}/stop-by-trainer`, { method: "POST", body: { note } }),
  resolveAttempt: (attemptId: string, body: components["schemas"]["ResolveAttemptRequest"]) =>
    labsRequest(S.Attempt, `/trainer/attempts/${enc(attemptId)}/resolve`, { method: "POST", body }),
  broadcast: (batchId: string, body: Body<"/trainer/batches/{batchId}/broadcast", "post">) =>
    labsCommand(`/trainer/batches/${enc(batchId)}/broadcast`, { method: "POST", body }),
  trainerAssessments: (batchId?: string) => labsRequest(z.array(S.AssessmentSummary), "/trainer/assessments", { query: { batchId } }),
  createAssessment: (def: S.AssessmentDef) => labsRequest(S.AssessmentDef, "/trainer/assessments", { method: "POST", body: def }),
  assessmentDef: (id: string) => labsRequest(S.AssessmentDef, trainerAsmt(id)),
  updateAssessment: (id: string, def: S.AssessmentDef) => labsRequest(S.AssessmentDef, trainerAsmt(id), { method: "PUT", body: def }),
  startTestRun: (id: string) => labsRequest(S.LabSession, `${trainerAsmt(id)}/test-run`, { method: "POST" }),
  runTestChecks: (id: string) => labsRequest(S.TestRunChecks, `${trainerAsmt(id)}/test-run/checks`, { method: "POST" }),
  publish: (id: string) => labsRequest(S.AssessmentDef, `${trainerAsmt(id)}/publish`, { method: "POST" }),
  results: (id: string) => labsRequest(S.AssessmentResults, `${trainerAsmt(id)}/results`),
  remind: (id: string, studentIds: string[]) => labsCommand(`${trainerAsmt(id)}/remind`, { method: "POST", body: { studentIds } }),
  grantRetry: (id: string, studentId: string) => labsCommand(`${trainerAsmt(id)}/retry`, { method: "POST", body: { studentId } }),
  updateSubmission: (submissionId: string, body: Body<"/trainer/submissions/{submissionId}", "patch">) =>
    labsRequest(S.SubmissionResult, `/trainer/submissions/${enc(submissionId)}`, { method: "PATCH", body }),
  submissionFiles: (submissionId: string) => labsBlob(`/trainer/submissions/${enc(submissionId)}/files`),
  checkTemplates: (kind?: S.LabKind) => labsRequest(z.array(S.CheckTemplate), "/assessment-check-templates", { query: { kind } }),
  viewNotebook: (sessionId: string, path: string) => labsRequest(S.Notebook, `/trainer/lab-sessions/${enc(sessionId)}/notebook`, { query: { path } }),
  labRequests: (status?: "pending" | "approved" | "denied") => labsRequest(z.array(S.LabRequest), "/trainer/lab-requests", { query: { status } }),
  decideLabRequest: (id: string, body: Body<"/trainer/lab-requests/{requestId}", "patch">) =>
    labsRequest(S.LabRequest, `/trainer/lab-requests/${enc(id)}`, { method: "PATCH", body }),
  batchUsage: (batchId?: string) => labsRequest(S.BatchUsage, "/trainer/lab-board/usage", { query: { batchId } }),
};
