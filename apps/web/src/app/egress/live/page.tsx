"use client";

// The class recording's layout (plan v1.2 PR 7, D4). LiveKit Egress opens this page in its own browser with
// ?url=...&token=... and records what it shows and plays. It shows only the trainer's shared screen (large, with
// the trainer's camera in a corner) or the trainer's camera full-screen, and plays only the trainer's audio.
// Student tracks are never subscribed, so no student face, voice or name reaches the file. No chat, no names, no
// portal API call: the token in the query is all it has. Without one it shows nothing.

import { useEffect, useRef, useState } from "react";
import EgressHelper from "@livekit/egress-sdk";
import { Room, RoomEvent, Track, type RemoteParticipant, type RemoteTrackPublication } from "livekit-client";
import { allowedSids, pickRecorded, type RecParticipant, type RecordedPick, type Source } from "@/components/live/recordingLayout";

const EMPTY: RecordedPick = { screen: null, camera: null, audio: [], layout: "empty" };

function snapshot(room: Room): RecParticipant[] {
  return Array.from(room.remoteParticipants.values()).map((p: RemoteParticipant) => ({
    identity: p.identity,
    metadata: p.metadata,
    publications: Array.from(p.trackPublications.values()).map((pub) => ({
      sid: pub.trackSid, source: pub.source as Source, muted: pub.isMuted,
    })),
  }));
}

function publication(room: Room, identity: string, sid: string): RemoteTrackPublication | undefined {
  return room.remoteParticipants.get(identity)?.trackPublications.get(sid);
}

export default function RecordingTemplatePage() {
  const [room, setRoom] = useState<Room | null>(null);
  const [pick, setPick] = useState<RecordedPick>(EMPTY);
  const [version, setVersion] = useState(0);          // bumps when a subscribed track arrives, to attach it
  const screenRef = useRef<HTMLVideoElement>(null);
  const cameraRef = useRef<HTMLVideoElement>(null);
  const audioBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const url = EgressHelper.getLiveKitURL();
    const token = EgressHelper.getAccessToken();
    if (!url || !token) return;                        // nothing without the recorder's token
    const r = new Room({ adaptiveStream: false, dynacast: false });
    let started = false;
    let stopped = false;
    const startOnce = () => { if (!started && !stopped) { started = true; EgressHelper.startRecording(); } };

    const update = () => {
      const next = pickRecorded(snapshot(r));
      const allowed = allowedSids(next);
      // subscribe to the trainer's chosen tracks only; drop anything else
      r.remoteParticipants.forEach((p) => p.trackPublications.forEach((pub) => {
        const want = allowed.has(pub.trackSid);
        if (pub.isSubscribed !== want) pub.setSubscribed(want);
      }));
      setPick(next);
      setVersion((v) => v + 1);
      if (next.layout !== "empty") startOnce();
    };

    const events = [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.ParticipantMetadataChanged,
      RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed,
      RoomEvent.TrackMuted, RoomEvent.TrackUnmuted] as const;
    events.forEach((e) => r.on(e, update));

    r.connect(url, token, { autoSubscribe: false }).then(() => {
      if (stopped) return;
      EgressHelper.setRoom(r);
      setRoom(r);
      update();
      // the trainer may not be sharing yet: record the (dark) layout rather than wait without end
      window.setTimeout(startOnce, 5000);
    }).catch(() => { /* a bad or expired token: the recorder reports the failure, the page stays empty */ });

    return () => {
      stopped = true;
      events.forEach((e) => r.off(e, update));
      r.disconnect();
    };
  }, []);

  // attach the picked tracks to their elements once they are subscribed
  useEffect(() => {
    if (!room) return;
    const attach = (ref: HTMLMediaElement | null, at: { identity: string; sid: string } | null) => {
      if (!ref) return;
      const track = at ? publication(room, at.identity, at.sid)?.track : undefined;
      if (track) track.attach(ref);
      else ref.srcObject = null;
    };
    attach(screenRef.current, pick.screen);
    attach(cameraRef.current, pick.camera);
    const box = audioBox.current;
    if (box) {
      box.replaceChildren();
      for (const a of pick.audio) {
        const track = publication(room, a.identity, a.sid)?.track;
        if (track && track.kind === Track.Kind.Audio) box.appendChild(track.attach());
      }
    }
  }, [room, pick, version]);

  return (
    <main className="fixed inset-0 bg-black overflow-hidden" data-testid="recording-template" data-layout={pick.layout}>
      <video ref={screenRef} autoPlay playsInline muted
        className={pick.layout === "screen" ? "absolute inset-0 w-full h-full object-contain" : "hidden"} data-testid="rec-screen" />
      <video ref={cameraRef} autoPlay playsInline muted
        className={pick.layout === "screen" && pick.camera ? "absolute bottom-4 right-4 w-1/5 aspect-video object-cover rounded-tile border border-ink-soft"
          : pick.layout === "camera" ? "absolute inset-0 w-full h-full object-contain" : "hidden"} data-testid="rec-camera" />
      <div ref={audioBox} hidden />
    </main>
  );
}
