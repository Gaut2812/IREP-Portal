/** Pure helpers for the LiveKit stage (screen 07), kept apart so they can be unit-tested without a browser. */

export interface StageMember {
  identity: string;
  role: "trainer" | "student";
  hasScreen: boolean;
}

/** Main view order (LiveKit build plan B9): a shared screen, then the person the trainer spotlighted, then the
 *  trainer. A spotlighted person who is not connected falls back to the trainer. */
export function pickMain<M extends StageMember>(people: M[], spotlightId?: string | null): { who: M; screen: boolean } | null {
  const sharing = people.find((p) => p.hasScreen);
  if (sharing) return { who: sharing, screen: true };
  const spot = spotlightId ? people.find((p) => p.identity === spotlightId) : undefined;
  if (spot) return { who: spot, screen: false };
  const trainer = people.find((p) => p.role === "trainer");
  return trainer ? { who: trainer, screen: false } : null;
}

/** The message key for a camera, microphone or screen error (DOMException names from getUserMedia). */
export function mediaErrorKey(err: unknown): string {
  const name = (err as { name?: string } | undefined)?.name;
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") return "live_class.lk_media_denied";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") return "live_class.lk_no_device";
  if (name === "NotReadableError" || name === "TrackStartError") return "live_class.lk_device_in_use";
  return "live_class.action_failed";
}

/** Screen share needs getDisplayMedia; most phone browsers do not have it, so the button is hidden there. */
export function canShareScreen(nav: { mediaDevices?: { getDisplayMedia?: unknown } } | undefined): boolean {
  return typeof nav?.mediaDevices?.getDisplayMedia === "function";
}
