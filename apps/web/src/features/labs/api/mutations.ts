/**
 * Write hooks for lab screens. Start calls take the idempotency key in their variables, so a retry of the
 * same intent (React Query retry, double click) reuses the key and the server starts one lab, not two.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { labsApi } from "./endpoints";
import { labsKeys } from "./queries";
import type { LabKind, LabSession, NewLabRequest } from "./schemas";

export function useStartPractice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { kind: LabKind; idempotencyKey: string; stopActive?: boolean }) =>
      labsApi.startPractice({ kind: v.kind, stopActive: v.stopActive ?? false }, v.idempotencyKey),
    onSuccess: (s) => onSessionChanged(qc, s),
  });
}

export function useStartAssessment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { assessmentId: string; idempotencyKey: string; stopActive?: boolean }) =>
      labsApi.startAssessment(v.assessmentId, v.idempotencyKey, v.stopActive ?? false),
    onSuccess: (s) => {
      onSessionChanged(qc, s);
      qc.invalidateQueries({ queryKey: labsKeys.myAssessments() });
    },
  });
}

export function useCreateLabRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NewLabRequest) => labsApi.createLabRequest(body),
    onSettled: () => qc.invalidateQueries({ queryKey: labsKeys.myLabRequests() }),
  });
}

export function useStopSession() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (sessionId: string) => labsApi.stopSession(sessionId), onSuccess: (s) => onSessionChanged(qc, s) });
}

export function useExtendSession() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (sessionId: string) => labsApi.extend(sessionId), onSuccess: (s) => onSessionChanged(qc, s) });
}

export function useResetMachine() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) => labsApi.reset(sessionId),
    onSuccess: (_d, sessionId) => qc.invalidateQueries({ queryKey: labsKeys.session(sessionId) }),
  });
}

/** Reset cloud (practice, plan §5.5): every cloud resource goes; the home folder stays. */
export function useResetCloud() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) => labsApi.resetCloud(sessionId),
    onSuccess: (_d, sessionId) => qc.invalidateQueries({ queryKey: labsKeys.session(sessionId) }),
  });
}

function onSessionChanged(qc: ReturnType<typeof useQueryClient>, s: LabSession) {
  qc.setQueryData(labsKeys.session(s.sessionId), s);
  qc.invalidateQueries({ queryKey: labsKeys.activeSessions() });
  qc.invalidateQueries({ queryKey: labsKeys.practiceEnvs() });
  qc.invalidateQueries({ queryKey: labsKeys.usage() });
}
