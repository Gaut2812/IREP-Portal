/** Future server seam. UI file content stays separate from server handles. */
import type { Assignment, Entry, Lab, Project, ProjectInfo, Snapshot, Machine, Policy } from "./model";
import type { Execution, Metrics, Phase, Result, RuntimeEvent, Usage } from "./runtime";
import type { Nb } from "../notebook/nbformat";
import type { Board } from "./services";

export type Versioned<T> = { value: T; etag: string };
export type AllocationRequest = { projectId: string; machine: string; requestId: string };
export type RuntimeHandle = { id: string; phase: Phase; expiresAt: string | null; queuePosition: number | null };
export type FileInfo = Pick<Entry, "path" | "folder"> & { size: number; version: string };
export interface LabService {
  available(): Promise<Lab[]>;
  configure(lab: Lab): Promise<Lab>;
}
export interface RemoteProjectService {
  list(cursor?: string): Promise<{ rows: ProjectInfo[]; next?: string }>;
  create(
    input: Pick<Project, "name" | "description" | "lab" | "mode" | "tech" | "runtime" | "assignment">,
    requestId: string,
  ): Promise<ProjectInfo>;
  open(id: string): Promise<Versioned<ProjectInfo>>;
  update(
    id: string,
    fields: Partial<Pick<Project, "name" | "description" | "archived" | "runtime">>,
    etag: string,
  ): Promise<Versioned<ProjectInfo>>;
}
export interface FileService {
  list(project: string, folder: string): Promise<FileInfo[]>;
  read(project: string, path: string, signal: AbortSignal): Promise<Versioned<Entry>>;
  write(project: string, file: Entry, etag: string | null): Promise<FileInfo>;
  move(project: string, from: string, to: string, etag: string): Promise<FileInfo>;
  remove(project: string, path: string, etag: string): Promise<void>;
}
export interface NotebookService {
  read(project: string, path: string): Promise<Versioned<Nb>>;
  save(project: string, path: string, nb: Nb, etag: string): Promise<Versioned<Nb>>;
}
export interface ResourceService {
  availability(): Promise<Machine[]>;
  quota(): Promise<{ policy: Policy; usage: Usage; resetAt: string | null }>;
  usage(runtimeId: string): Promise<Metrics>;
  extraTime(minutes: number, reason: string): Promise<{ requestId: string }>;
}
export interface AllocationService {
  request(input: AllocationRequest): Promise<RuntimeHandle>;
  get(id: string): Promise<RuntimeHandle>;
  stop(id: string): Promise<RuntimeHandle>;
  restart(id: string): Promise<RuntimeHandle>;
  subscribe(id: string, after: number, onEvent: (sequence: number, event: RuntimeEvent) => void): () => void;
}
export interface ExecutionService {
  execute(runtimeId: string, request: Execution, signal: AbortSignal): Promise<{ id: string }>;
  result(id: string): Promise<Result>;
  interrupt(id: string): Promise<void>;
}
export interface LabAssignmentService {
  list(): Promise<Board>;
  publish(brief: Omit<Assignment, "id" | "trainer" | "sample">, starterVersions: FileInfo[]): Promise<Assignment>;
}
export interface SubmissionService {
  submit(project: string, versions: FileInfo[], description: string, outcomes: string): Promise<Snapshot>;
  history(project: string): Promise<Snapshot[]>;
  review(
    id: string,
    feedback: string,
    marks: number,
    decision: "Approved" | "Changes requested" | "Completed",
  ): Promise<Snapshot>;
}
