import { describe, expect, it } from "vitest";
import { allowedSids, pickRecorded, type RecParticipant } from "./recordingLayout";

const T = JSON.stringify({ role: "trainer", initials: "AK" });
const S = JSON.stringify({ role: "student", initials: "PR" });
const trainer = (pubs: RecParticipant["publications"]): RecParticipant => ({ identity: "usr_arun_01", metadata: T, publications: pubs });
const student: RecParticipant = {
  identity: "usr_priya_01", metadata: S,
  publications: [{ sid: "TR_s_cam", source: "camera" }, { sid: "TR_s_mic", source: "microphone" }, { sid: "TR_s_screen", source: "screen_share" }],
};

describe("pickRecorded (D4: trainer only)", () => {
  it("records the trainer's screen large with the camera in a corner, and the trainer's audio", () => {
    const p = pickRecorded([student, trainer([{ sid: "TR_cam", source: "camera" }, { sid: "TR_mic", source: "microphone" },
      { sid: "TR_scr", source: "screen_share" }, { sid: "TR_scra", source: "screen_share_audio" }])]);
    expect(p.layout).toBe("screen");
    expect(p.screen?.sid).toBe("TR_scr");
    expect(p.camera?.sid).toBe("TR_cam");
    expect(p.audio.map((a) => a.sid)).toEqual(["TR_mic", "TR_scra"]);
  });

  it("shows the trainer's camera full-screen when nothing is shared", () => {
    const p = pickRecorded([trainer([{ sid: "TR_cam", source: "camera" }]), student]);
    expect(p.layout).toBe("camera");
    expect(p.screen).toBeNull();
  });

  it("never picks a student's track, even when only students publish", () => {
    const p = pickRecorded([student]);
    expect(p.layout).toBe("empty");
    expect(allowedSids(p).size).toBe(0);
    const withTrainer = allowedSids(pickRecorded([student, trainer([{ sid: "TR_cam", source: "camera" }])]));
    for (const s of student.publications) expect(withTrainer.has(s.sid)).toBe(false);
  });

  it("treats missing or broken metadata as a student", () => {
    const p = pickRecorded([{ identity: "x", metadata: "not json", publications: [{ sid: "A", source: "camera" }] },
      { identity: "y", publications: [{ sid: "B", source: "screen_share" }] }]);
    expect(p.layout).toBe("empty");
  });

  it("skips a muted camera", () => {
    expect(pickRecorded([trainer([{ sid: "TR_cam", source: "camera", muted: true }])]).layout).toBe("empty");
  });
});
