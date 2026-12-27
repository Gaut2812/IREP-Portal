// What the class recording shows (plan v1.2 D4, PR 7): the trainer's voice, camera and shared screen only.
// Students are never picked: no face, voice or name of a student reaches the recorder.

export type Source = "camera" | "microphone" | "screen_share" | "screen_share_audio" | "unknown";

export interface RecPublication {
  sid: string;
  source: Source;
  muted?: boolean;
}

export interface RecParticipant {
  identity: string;
  metadata?: string;          // our join token's JSON: {"role": "trainer" | "student", "initials": "..."}
  publications: RecPublication[];
}

export interface RecordedPick {
  screen: { identity: string; sid: string } | null;
  camera: { identity: string; sid: string } | null;
  audio: { identity: string; sid: string }[];
  layout: "screen" | "camera" | "empty";       // screen large with the camera in a corner, camera full-screen, or nothing
}

export function isTrainer(p: Pick<RecParticipant, "metadata">): boolean {
  try { return JSON.parse(p.metadata || "{}").role === "trainer"; } catch { return false; }
}

/** The tracks the recorder subscribes to: every other track stays unsubscribed, so it is never even downloaded. */
export function pickRecorded(participants: RecParticipant[]): RecordedPick {
  const trainers = participants.filter(isTrainer).sort((a, b) => a.identity.localeCompare(b.identity));
  const live = (p: RecParticipant, s: Source) => p.publications.find((x) => x.source === s && !x.muted);
  let screen: RecordedPick["screen"] = null;
  let camera: RecordedPick["camera"] = null;
  const sharer = trainers.find((p) => live(p, "screen_share"));
  if (sharer) screen = { identity: sharer.identity, sid: live(sharer, "screen_share")!.sid };
  // the camera of the trainer who shares, else of the first trainer with a camera on
  const cam = (sharer && live(sharer, "camera") ? sharer : trainers.find((p) => live(p, "camera"))) || null;
  if (cam) camera = { identity: cam.identity, sid: live(cam, "camera")!.sid };
  const audio = trainers.flatMap((p) => p.publications
    .filter((x) => x.source === "microphone" || x.source === "screen_share_audio")
    .map((x) => ({ identity: p.identity, sid: x.sid })));
  return { screen, camera, audio, layout: screen ? "screen" : camera ? "camera" : "empty" };
}

/** Every track the recorder may subscribe to: a set of publication sids. */
export function allowedSids(pick: RecordedPick): Set<string> {
  return new Set([pick.screen?.sid, pick.camera?.sid, ...pick.audio.map((a) => a.sid)].filter(Boolean) as string[]);
}
