/**
 * zod schemas for every labs response and WebSocket message (contracts/labs.openapi.yaml, labs.ws.md).
 *
 * The client parses every response with these. `contract-types.test.ts` checks at compile time that each
 * schema and its generated OpenAPI type accept exactly the same values, so the two cannot drift.
 *
 * AssessmentForStudent and its tasks are strict: a response that carries check or setup scripts
 * (or any field the contract does not list) is rejected, so scripts can never reach a student's screen.
 */
import { z } from "zod";

const dateTime = z.iso.datetime({ offset: true });

export const LabKind = z.enum(["linux", "docker_k8s", "ai_notebook", "cloud"]);
export const SessionMode = z.enum(["practice", "assessment", "preview"]);
export const SessionState = z.enum(["requested", "entitled", "queued", "spawning", "running", "idle", "stopping", "stopped", "failed"]);
export const FailReason = z.enum(["not_entitled", "quota", "queue_timeout", "spawn_error", "host_lost", "admin_kill", "labs_unavailable"]);
export const EndReason = z.enum(["user_stop", "idle", "max_age", "time_up", "submitted", "trainer_stop", ...FailReason.options]);
export const ErrorCode = z.enum([
  "NOT_ENTITLED", "QUOTA_EXHAUSTED", "LABS_UNAVAILABLE", "RATE_LIMITED", "SESSION_NOT_FOUND", "NOT_FOUND",
  "ASSESSMENT_NOT_OPEN", "ASSESSMENT_CLOSED", "ALREADY_SUBMITTED", "SELF_CHECKS_EXHAUSTED",
  "FILE_TOO_LARGE", "HOME_QUOTA_FULL", "TRANSFER_DISABLED_IN_ASSESSMENT", "CONFLICT",
  "PRACTICE_RUNNING", "VIEW_REQUEST_NEEDED", "ATTEMPT_INTERRUPTED", "SPECTATE_READONLY_UNAVAILABLE",
  "TRACK_LOCKED",
]);

export const ErrorBody = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
    retryAfterSec: z.number().int().optional(),
    activeSessionId: z.string().optional(),
  }),
});

const hhmm = z.string().regex(/^\d{2}:\d{2}$/);

export const PracticeEnv = z.object({
  kind: LabKind,
  title: z.string(),
  summary: z.string(),
  tracks: z.array(z.string()),
  spec: z.object({
    os: z.string(), vcpu: z.number(), memMb: z.number().int(), diskLimitMb: z.number().int(),
    sessionMaxMin: z.number().int(), idleStopAfterMin: z.number().int(),
    kernel: z.string().optional(),
    datasets: z.array(z.object({ name: z.string(), sizeMb: z.number() })).optional(),
    cloud: z.object({ provider: z.enum(["emulator"]), region: z.string(), services: z.array(z.string()) }).optional(),
  }),
  minSemester: z.number().int(),
  locked: z.boolean(),
  lockMessage: z.string().optional(),
  homeUsedMb: z.number(),
  homeLimitMb: z.number(),
  lastUsedAt: dateTime.optional(),
  activeSessionId: z.string().optional(),
  availableHours: z.object({ from: hhmm, to: hhmm }).optional(),
});

export const LabUsage = z.object({
  weekly: z.object({ usedMin: z.number().int().min(0), limitMin: z.number().int().min(0), resetsAt: dateTime }),
  month: z.object({ practiceMin: z.number().int().min(0), assessmentMin: z.number().int().min(0) }),
});

export const Resources = z.object({
  cpuPct: z.number(), memMb: z.number(), memLimitMb: z.number(), diskMb: z.number(), diskLimitMb: z.number(),
  kernelMemMb: z.number().optional(),
  cloudResourceCount: z.number().int().optional(),
});

export const LabSession = z.object({
  sessionId: z.string(),
  kind: LabKind,
  mode: SessionMode,
  assessmentId: z.string().optional(),
  attemptId: z.string().optional(),
  state: SessionState,
  failReason: FailReason.optional(),
  endReason: EndReason.optional(),
  queuePosition: z.number().int().optional(),
  queueEtaSec: z.number().int().optional(),
  startedAt: dateTime.optional(),
  expiresAt: dateTime.optional(),
  deadlineAt: dateTime.optional(),
  idleStopAfterMin: z.number().int().nullable(),
  canExtend: z.boolean(),
  resources: Resources.optional(),
  terminals: z.array(z.object({ terminalId: z.string(), name: z.string() })),
  server: z.string().optional(),
  queueWaitedSec: z.number().int().optional(),
  homeRestoreMb: z.number().optional(),
  endedAt: dateTime.optional(),
  endNote: z.string().optional(),
  endedBy: z.string().optional(),
  trainerMessage: z.object({ from: z.string(), text: z.string(), at: dateTime }).optional(),
  serverNow: dateTime,
  eventsTicket: z.string().optional(),
  notebook: z.object({ defaultPath: z.string(), jupyterLab: z.boolean().optional() }).optional(),
  cloud: z.object({ region: z.string(), accountId: z.string(), consoleReady: z.boolean() }).optional(),
});

export const TerminalGrant = z.object({
  terminalId: z.string(),
  adapter: z.enum(["jupyterhub", "agent"]),
  wsUrl: z.string(),
  terminalName: z.string().optional(),
  ticket: z.string().optional(),
  token: z.string().optional(),
  expiresIn: z.number().int(),
});

// ---------------------------------------------------------------- AI Notebook and Cloud (plan AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §4)
export const KernelGrant = z.object({
  kernelId: z.string(),
  adapter: z.enum(["jupyterhub", "agent"]),
  wsUrl: z.string(),
  ticket: z.string().optional(),
  token: z.string().optional(),
  expiresIn: z.number().int(),
});
export const JupyterLabLink = z.object({ url: z.string(), expiresIn: z.number().int() });
export const NotebookVariable = z.object({
  name: z.string(), type: z.string(), shape: z.string().optional(), preview: z.string().max(200),
});
export const Dataset = z.object({
  name: z.string(),
  path: z.string(),
  files: z.array(z.object({ name: z.string(), sizeBytes: z.number().int() })),
  sizeMb: z.number(),
  readOnly: z.literal(true),
});
export const NotebookCell = z.object({
  id: z.string().optional(),
  cell_type: z.enum(["code", "markdown", "raw"]),
  source: z.union([z.string(), z.array(z.string())]),
  metadata: z.record(z.string(), z.unknown()).optional(),
  execution_count: z.number().int().nullable().optional(),
  outputs: z.array(z.record(z.string(), z.unknown())).optional(),
});
export const Notebook = z.object({
  nbformat: z.number().int(),
  nbformat_minor: z.number().int(),
  metadata: z.record(z.string(), z.unknown()),
  cells: z.array(NotebookCell),
});
export const CloudResourceFlag = z.enum(["public", "admin_access", "unencrypted", "no_versioning", "no_lifecycle", "costly"]);
export const CloudResource = z.object({
  service: z.enum(["s3", "iam", "lambda", "dynamodb", "ec2", "vpc"]),
  type: z.string(),
  id: z.string(),
  name: z.string(),
  region: z.string(),
  status: z.string(),
  flags: z.array(CloudResourceFlag),
  createdAt: dateTime,
  details: z.record(z.string(), z.string()).optional(),
});
export const CloudCredentials = z.object({
  accessKeyId: z.string(),
  secretAccessKey: z.string(),
  region: z.string(),
  endpointUrl: z.string(),
  consoleNote: z.string().optional(),
});
export const CloudCost = z.object({
  monthlyInr: z.number(),
  lines: z.array(z.object({ resource: z.string(), monthlyInr: z.number(), note: z.string().optional() })),
  priceDate: z.iso.date(),
});

export const TreeEntry = z.object({
  name: z.string(), type: z.enum(["file", "dir"]), sizeBytes: z.number().int(), mtime: dateTime.optional(),
});
export const Tree = z.object({ entries: z.array(TreeEntry) });

export const UploadBatchResult = z.object({
  saved: z.number().int(),
  skipped: z.array(z.object({ path: z.string(), reason: z.enum(["clash", "too_large", "blocked_type", "outside_home", "quota"]) })),
});

export const DownloadLink = z.object({ url: z.string(), expiresAt: dateTime });

export const Changes = z.object({
  files: z.array(z.object({ path: z.string(), sizeBytes: z.number().int(), mtime: dateTime, sha256: z.string() })),
});

export const ClusterObject = z.object({
  kind: z.string(),
  name: z.string(),
  namespace: z.string(),
  status: z.string().optional(),
  labels: z.record(z.string(), z.string()).optional(),
  selector: z.record(z.string(), z.string()).optional(),
  owner: z.string().optional(),
  replicas: z.number().int().optional(),
  readyReplicas: z.number().int().optional(),
  image: z.string().optional(),
  ports: z.array(z.object({ port: z.number().int(), nodePort: z.number().int().optional(), protocol: z.string().optional() })).optional(),
  backends: z.array(z.string()).optional(),
  probes: z.array(z.enum(["readiness", "liveness", "startup"])).optional(),
});
export const ClusterEvent = z.object({
  type: z.enum(["Normal", "Warning"]), reason: z.string(), message: z.string(), object: z.string(), at: dateTime,
});
export const Cluster = z.object({
  nodes: z.array(ClusterObject),
  pods: z.array(ClusterObject),
  deployments: z.array(ClusterObject),
  replicaSets: z.array(ClusterObject),
  services: z.array(ClusterObject),
  ingresses: z.array(ClusterObject),
  events: z.array(ClusterEvent),
});

export const YamlValidation = z.object({
  ok: z.boolean(),
  errors: z.array(z.object({ line: z.number().int(), message: z.string() })),
});
export const Logs = z.object({ lines: z.array(z.string()) });

export const StudentAssessmentState = z.enum(["upcoming", "open", "in_progress", "interrupted", "submitted", "graded", "missed"]);
export const StudentTask = z.strictObject({
  taskId: z.string(), ordinal: z.number().int(), textMd: z.string(), points: z.number(),
});
/** A metric check's value (nb_metric): "F1 0.87: needs 0.90". */
export const TaskMetric = z.object({ name: z.string(), value: z.number(), target: z.number() });
export const TaskResult = z.object({
  taskId: z.string(), status: z.enum(["pass", "fail", "error", "not_checked"]), message: z.string().optional(), points: z.number(),
  metric: TaskMetric.optional(),
});
export const AssessmentForStudent = z.strictObject({
  assessmentId: z.string(),
  title: z.string(),
  kind: LabKind,
  setBy: z.string(),
  briefMd: z.string(),
  opensAt: dateTime,
  closesAt: dateTime,
  timeLimitMin: z.number().int(),
  totalPoints: z.number(),
  selfChecksAllowed: z.number().int(),
  selfChecksUsed: z.number().int(),
  tasks: z.array(StudentTask),
  state: StudentAssessmentState,
  sessionId: z.string().optional(),
  deadlineAt: dateTime.optional(),
  score: z.number().optional(),
  batchName: z.string().optional(),
  attemptsAllowed: z.number().int().min(1).optional(),
  lastCheck: z.array(TaskResult).optional(),
  submittedAt: dateTime.optional(),
  tasksPassed: z.number().int().optional(),
  hasFeedback: z.boolean().optional(),
  serverNow: dateTime,
});

export const SelfCheckResult = z.object({ tasks: z.array(TaskResult), selfChecksUsed: z.number().int() });
export const TestRunChecks = z.object({ tasks: z.array(TaskResult) });
export const SubmissionResult = z.object({
  submissionId: z.string(),
  submittedAt: dateTime,
  auto: z.boolean(),
  score: z.number(),
  totalPoints: z.number(),
  tasks: z.array(TaskResult),
  trainerFeedback: z.string().optional(),
  feedbackBy: z.string().optional(),
  feedbackAt: dateTime.optional(),
  minutesUsed: z.number().int().optional(),
  timeLimitMin: z.number().int().optional(),
  overriddenBy: z.string().optional(),
});

export const LabReadinessInput = z.object({
  studentId: z.string(),
  gradedCount: z.number().int(),
  avgPct: z.number().nullable().optional(),
  includedInReadiness: z.literal(true),
});

export const Batch = z.object({ batchId: z.string(), name: z.string() });

export const AttemptState = z.enum(["in_progress", "interrupted", "submitted", "graded"]);
export const LiveRow = z.object({
  studentId: z.string(),
  name: z.string(),
  sessionId: z.string(),
  kind: LabKind,
  mode: SessionMode,
  assessmentTitle: z.string().optional(),
  attemptId: z.string().optional(),
  attemptState: AttemptState.optional(),
  tasksPassed: z.number().int().optional(),
  tasksTotal: z.number().int().optional(),
  score: z.number().optional(),
  totalPoints: z.number().optional(),
  state: SessionState,
  failReason: FailReason.optional(),
  idleMin: z.number().int(),
  leftMin: z.number().int(),
  beingViewed: z.boolean().optional(),
});

export const SpectateLink = z.object({
  linkId: z.string(),
  adapter: z.enum(["jupyterhub", "agent"]),
  wsUrl: z.string(),
  terminalName: z.string().optional(),
  ticket: z.string().optional(),
  token: z.string().optional(),
  expiresAt: dateTime,
  readOnly: z.literal(true),
});
export const ViewRequest = z.object({
  requestId: z.string(),
  status: z.enum(["pending", "accepted", "declined", "expired"]),
  linkId: z.string().optional(),
  link: SpectateLink.optional(),
});
export const Attempt = z.object({
  attemptId: z.string(),
  state: AttemptState,
  resolution: z.enum(["retry", "grade_last_check"]).optional(),
  deadlineAt: dateTime.optional(),
});

export const AssessmentStatus = z.enum(["draft", "scheduled", "open", "closed"]);
export const AssessmentSummary = z.object({
  assessmentId: z.string(),
  title: z.string(),
  kind: LabKind,
  opensAt: dateTime,
  closesAt: dateTime,
  status: AssessmentStatus,
  submitted: z.number().int(),
  total: z.number().int(),
  avgScore: z.number().nullable().optional(),
  tasks: z.number().int(),
  points: z.number(),
  timeLimitMin: z.number().int(),
});

export const CheckType = z.enum([
  "script", "user_exists", "user_in_group", "file_exists", "file_contains", "file_permissions",
  "service_running", "service_enabled", "port_listening", "http_ok", "docker_image_exists",
  "docker_container_running", "k8s_deployment_replicas", "k8s_deployment_image", "k8s_service_port", "k8s_probe_present",
  "nb_variable", "nb_output_type", "nb_metric", "nb_runs_clean",
  "aws_s3_bucket_exists", "aws_s3_public_access_blocked", "aws_s3_bucket_setting", "aws_s3_lifecycle_rule",
  "aws_iam_user_policy", "aws_lambda_invoke", "aws_dynamodb_table", "aws_resource_count",
]);
export const AssessmentTaskDef = z.object({
  taskId: z.string().optional(),
  ordinal: z.number().int(),
  textMd: z.string(),
  points: z.number().min(0),
  check: z.object({
    type: CheckType,
    params: z.record(z.string(), z.string()),
    script: z.string().optional(),
    timeoutSec: z.number().int().min(1).max(120).optional(),
  }),
  failMessage: z.string(),
});
export const AssessmentDef = z.object({
  assessmentId: z.string().optional(),
  title: z.string(),
  kind: LabKind,
  batchIds: z.array(z.string()),
  briefMd: z.string(),
  setupScript: z.string().optional(),
  opensAt: dateTime,
  closesAt: dateTime,
  timeLimitMin: z.number().int().min(1),
  selfChecksAllowed: z.number().int().min(0).max(5),
  tasks: z.array(AssessmentTaskDef),
  status: AssessmentStatus,
  lastTestRunOk: z.boolean().optional(),
});

export const StudentResultRow = z.object({
  studentId: z.string(),
  name: z.string(),
  state: StudentAssessmentState,
  submissionId: z.string().optional(),
  submittedAt: dateTime.optional(),
  auto: z.boolean().optional(),
  score: z.number().optional(),
  tasks: z.array(TaskResult),
  feedback: z.string().optional(),
});
export const AssessmentResults = z.object({
  byStudent: z.array(StudentResultRow),
  byTask: z.array(z.object({ taskId: z.string(), passRate: z.number().min(0).max(1) })),
});

export const CheckTemplate = z.object({
  type: CheckType,
  label: z.string(),
  params: z.array(z.object({ name: z.string(), label: z.string(), example: z.string() })),
});

export const LabRequest = z.object({
  requestId: z.string(),
  studentId: z.string(),
  name: z.string(),
  type: z.enum(["extra_time", "multi_node", "cyber_range"]),
  detail: z.string().optional(),
  status: z.enum(["pending", "approved", "denied"]),
  createdAt: dateTime,
  decidedAt: dateTime.optional(),
  expiresAt: dateTime.optional(),
  extraMin: z.number().int().optional(),
  note: z.string().optional(),
  meta: z.object({
    vcpu: z.number().optional(), memGb: z.number().optional(), durationMin: z.number().int().optional(),
    weeklyUsedMin: z.number().int().optional(), weeklyLimitMin: z.number().int().optional(),
    rulesSigned: z.boolean().optional(), minor: z.boolean().optional(), parentCoSigned: z.boolean().optional(),
  }).optional(),
});

export const NewLabRequest = z.object({
  type: z.enum(["extra_time", "multi_node", "cyber_range"]),
  reason: z.string().min(1).max(300),
  extraMin: z.number().int().min(15).max(600).optional(),
});

export const LabsStatus = z.object({
  maintenance: z.object({ until: dateTime, message: z.string() }).optional(),
});

export const BatchUsage = z.object({
  byStudent: z.array(z.object({
    studentId: z.string(), name: z.string(), practiceMin: z.number().int(), assessmentMin: z.number().int(),
    weeklyUsedMin: z.number().int(), weeklyLimitMin: z.number().int(), requestOpen: z.boolean(),
  })),
  perDay: z.array(z.object({
    date: z.iso.date(), linuxHours: z.number(), dockerHours: z.number(), notebookHours: z.number().optional(), cloudHours: z.number().optional(),
  })),
  failedLaunches: z.number().int(),
  launches: z.number().int(),
  monthHours: z.number(),
  peak: z.object({ count: z.number().int(), date: z.iso.date() }),
});

// ---------------------------------------------------------------- session events (labs.ws.md §1)
export const SessionEvent = z.discriminatedUnion("t", [
  z.object({ t: z.literal("state"), session: LabSession }),
  z.object({
    t: z.literal("progress"),
    stage: z.enum(["checking_access", "queued", "starting", "preparing", "mounting_datasets", "starting_kernel", "starting_cloud", "applying_setup", "ready"]),
    detail: z.string().optional(),
  }),
  z.object({ t: z.literal("timer"), expiresAt: dateTime }),
  z.object({
    t: z.literal("resources"), cpuPct: z.number(), memMb: z.number(), diskMb: z.number(),
    kernelMemMb: z.number().optional(), cloudResourceCount: z.number().int().optional(), cloudChanged: z.boolean().optional(),
  }),
  z.object({ t: z.literal("trainer_message"), from: z.string(), text: z.string() }),
  z.object({ t: z.literal("deadline_extended"), deadlineAt: dateTime, addedMin: z.number().int(), by: z.enum(["trainer", "outage"]), trainerName: z.string().optional() }),
  z.object({ t: z.literal("attempt_interrupted"), reason: z.literal("host_lost") }),
  z.object({ t: z.literal("spectate_started"), trainerName: z.string(), linkId: z.string(), startedAt: dateTime }),
  z.object({ t: z.literal("spectate_ended"), linkId: z.string() }),
  z.object({ t: z.literal("view_request"), requestId: z.string(), trainerName: z.string(), note: z.string().optional(), expiresAt: dateTime }),
  z.object({ t: z.literal("broadcast"), from: z.string(), text: z.string().optional(), addMinutes: z.number().int().optional() }),
  z.object({ t: z.literal("auto_submit_warning"), secondsLeft: z.number().int() }),
  z.object({ t: z.literal("submitted"), result: SubmissionResult, auto: z.boolean() }),
  z.object({ t: z.literal("notice"), level: z.enum(["info", "warn", "error"]), message: z.string() }),
  z.object({ t: z.literal("idle_warning"), idleMin: z.number().int(), stopsAt: dateTime }),
  z.object({ t: z.literal("kernel_died"), kernelId: z.string(), reason: z.enum(["oom", "crash"]) }),
]);

// ---------------------------------------------------------------- project tracks (REAL_WORLD_LABS_SPEC.md v1.6, F4)
export const TrackLabKind = z.enum(["linux", "docker_k8s", "ai_notebook", "cloud", "fullstack"]);
export const TrackLevel = z.enum(["beginner", "intermediate", "advanced"]);
export const TrackEnrolmentState = z.enum(["provisioning", "active", "completed"]);
const TrackEnrolmentBrief = z.strictObject({ state: TrackEnrolmentState, completedMilestones: z.number().int() }).nullable();
const trackSummaryFields = {
  slug: z.string(),
  title: z.string(),
  role: z.string(),
  level: TrackLevel,
  estHours: z.number().int(),
  minSemester: z.number().int(),
  milestones: z.number().int(),
  locked: z.boolean(),
  lockReason: z.string().nullable(),
  enrolment: TrackEnrolmentBrief,
};
export const TrackSummary = z.strictObject(trackSummaryFields);
export const TrackMilestone = z.strictObject({
  ordinal: z.number().int(),
  title: z.string(),
  labKind: TrackLabKind,
  estMinutes: z.number().int(),
  tasks: z.number().int(),
  state: z.enum(["locked", "available", "completed"]),
  bestScore: z.number().nullable(),
});
export const TrackDetail = z.strictObject({
  ...trackSummaryFields,
  briefMd: z.string(),
  repoUrl: z.string().nullable(),
  milestoneList: z.array(TrackMilestone),
});
export const TrackEnrolment = z.strictObject({
  enrolmentId: z.string(),
  trackSlug: z.string(),
  state: TrackEnrolmentState,
  repoUrl: z.string().nullable(),
  startedAt: dateTime,
});

export type TrackSummary = z.infer<typeof TrackSummary>;
export type TrackDetail = z.infer<typeof TrackDetail>;
export type TrackEnrolment = z.infer<typeof TrackEnrolment>;

export type LabKind = z.infer<typeof LabKind>;
export type FailReason = z.infer<typeof FailReason>;
export type ErrorCode = z.infer<typeof ErrorCode>;
export type ErrorBody = z.infer<typeof ErrorBody>;
export type PracticeEnv = z.infer<typeof PracticeEnv>;
export type LabUsage = z.infer<typeof LabUsage>;
export type LabSession = z.infer<typeof LabSession>;
export type TerminalGrant = z.infer<typeof TerminalGrant>;
export type Tree = z.infer<typeof Tree>;
export type AssessmentForStudent = z.infer<typeof AssessmentForStudent>;
export type TaskResult = z.infer<typeof TaskResult>;
export type TaskMetric = z.infer<typeof TaskMetric>;
export type SubmissionResult = z.infer<typeof SubmissionResult>;
export type LiveRow = z.infer<typeof LiveRow>;
export type SpectateLink = z.infer<typeof SpectateLink>;
export type ViewRequest = z.infer<typeof ViewRequest>;
export type AssessmentDef = z.infer<typeof AssessmentDef>;
export type AssessmentSummary = z.infer<typeof AssessmentSummary>;
export type SessionEvent = z.infer<typeof SessionEvent>;
export type NewLabRequest = z.infer<typeof NewLabRequest>;
export type LabsStatus = z.infer<typeof LabsStatus>;
export type LabRequest = z.infer<typeof LabRequest>;
export type BatchUsage = z.infer<typeof BatchUsage>;
export type StudentResultRow = z.infer<typeof StudentResultRow>;
export type Cluster = z.infer<typeof Cluster>;
export type ClusterObject = z.infer<typeof ClusterObject>;
export type YamlValidation = z.infer<typeof YamlValidation>;
export type CheckTemplate = z.infer<typeof CheckTemplate>;
export type AssessmentResults = z.infer<typeof AssessmentResults>;
export type AssessmentTaskDef = z.infer<typeof AssessmentTaskDef>;
export type Batch = z.infer<typeof Batch>;
export type KernelGrant = z.infer<typeof KernelGrant>;
export type NotebookVariable = z.infer<typeof NotebookVariable>;
export type JupyterLabLink = z.infer<typeof JupyterLabLink>;
export type Dataset = z.infer<typeof Dataset>;
export type Notebook = z.infer<typeof Notebook>;
export type CloudResource = z.infer<typeof CloudResource>;
export type CloudResourceFlag = z.infer<typeof CloudResourceFlag>;
export type CloudCredentials = z.infer<typeof CloudCredentials>;
export type CloudCost = z.infer<typeof CloudCost>;
