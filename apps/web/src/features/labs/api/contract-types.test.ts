/**
 * The zod schemas and the types generated from contracts/labs.openapi.yaml must accept exactly the same values.
 * These checks run at compile time (`tsc --noEmit`): if a schema drifts, the matching line stops compiling.
 */
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import * as S from "./schemas";
import type { components } from "./types.gen";

type Gen = components["schemas"];
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const same = <A, B>(ok: Same<A, B>) => ok;
type I<T extends z.ZodType> = z.infer<T>;

describe("zod schemas match the OpenAPI contract", () => {
  it("every schema has the same shape as its generated type", () => {
    const results = [
      same<I<typeof S.LabKind>, Gen["LabKind"]>(true),
      same<I<typeof S.SessionMode>, Gen["SessionMode"]>(true),
      same<I<typeof S.SessionState>, Gen["SessionState"]>(true),
      same<I<typeof S.FailReason>, Gen["FailReason"]>(true),
      same<I<typeof S.EndReason>, Gen["EndReason"]>(true),
      same<I<typeof S.ErrorCode>, Gen["ErrorCode"]>(true),
      same<I<typeof S.ErrorBody>, Gen["Error"]>(true),
      same<I<typeof S.PracticeEnv>, Gen["PracticeEnv"]>(true),
      same<I<typeof S.LabUsage>, Gen["LabUsage"]>(true),
      same<I<typeof S.Resources>, Gen["Resources"]>(true),
      same<I<typeof S.LabSession>, Gen["LabSession"]>(true),
      same<I<typeof S.TerminalGrant>, Gen["TerminalGrant"]>(true),
      same<I<typeof S.Tree>, Gen["Tree"]>(true),
      same<I<typeof S.UploadBatchResult>, Gen["UploadBatchResult"]>(true),
      same<I<typeof S.DownloadLink>, Gen["DownloadLink"]>(true),
      same<I<typeof S.Changes>, Gen["Changes"]>(true),
      same<I<typeof S.Cluster>, Gen["Cluster"]>(true),
      same<I<typeof S.YamlValidation>, Gen["YamlValidation"]>(true),
      same<I<typeof S.AssessmentForStudent>, Gen["AssessmentForStudent"]>(true),
      same<I<typeof S.TaskResult>, Gen["TaskResult"]>(true),
      same<I<typeof S.TaskMetric>, Gen["TaskMetric"]>(true),
      same<I<typeof S.SelfCheckResult>, Gen["SelfCheckResult"]>(true),
      same<I<typeof S.SubmissionResult>, Gen["SubmissionResult"]>(true),
      same<I<typeof S.LabReadinessInput>, Gen["LabReadinessInput"]>(true),
      same<I<typeof S.Batch>, Gen["Batch"]>(true),
      same<I<typeof S.LiveRow>, Gen["LiveRow"]>(true),
      same<I<typeof S.SpectateLink>, Gen["SpectateLink"]>(true),
      same<I<typeof S.ViewRequest>, Gen["ViewRequest"]>(true),
      same<I<typeof S.Attempt>, Gen["Attempt"]>(true),
      same<I<typeof S.AssessmentSummary>, Gen["AssessmentSummary"]>(true),
      same<I<typeof S.AssessmentDef>, Gen["AssessmentDef"]>(true),
      same<I<typeof S.AssessmentResults>, Gen["AssessmentResults"]>(true),
      same<I<typeof S.CheckTemplate>, Gen["CheckTemplate"]>(true),
      same<I<typeof S.LabRequest>, Gen["LabRequest"]>(true),
      same<I<typeof S.BatchUsage>, Gen["BatchUsage"]>(true),
      same<I<typeof S.NewLabRequest>, Gen["NewLabRequest"]>(true),
      same<I<typeof S.LabsStatus>, Gen["LabsStatus"]>(true),
      same<I<typeof S.KernelGrant>, Gen["KernelGrant"]>(true),
      same<I<typeof S.NotebookVariable>, Gen["NotebookVariable"]>(true),
      same<I<typeof S.JupyterLabLink>, Gen["JupyterLabLink"]>(true),
      same<I<typeof S.Dataset>, Gen["Dataset"]>(true),
      same<I<typeof S.Notebook>, Gen["Notebook"]>(true),
      same<I<typeof S.CloudResourceFlag>, Gen["CloudResourceFlag"]>(true),
      same<I<typeof S.CloudResource>, Gen["CloudResource"]>(true),
      same<I<typeof S.CloudCredentials>, Gen["CloudCredentials"]>(true),
      same<I<typeof S.CloudCost>, Gen["CloudCost"]>(true),
      same<I<typeof S.TrackLabKind>, Gen["TrackLabKind"]>(true),
      same<I<typeof S.TrackLevel>, Gen["TrackLevel"]>(true),
      same<I<typeof S.TrackEnrolmentState>, Gen["TrackEnrolmentState"]>(true),
      same<I<typeof S.TrackSummary>, Gen["TrackSummary"]>(true),
      same<I<typeof S.TrackMilestone>, Gen["TrackMilestone"]>(true),
      same<I<typeof S.TrackDetail>, Gen["TrackDetail"]>(true),
      same<I<typeof S.TrackEnrolment>, Gen["TrackEnrolment"]>(true),
    ];
    expect(results.every(Boolean)).toBe(true);
  });
});
