"use client";

/** OpenVidu Meet inside the live classroom: the person's own member link (fixed name, own secret) in an iframe.
 *  The API never hands out a shared room link (services/openvidu.py). */
interface OpenViduStageProps {
  roomUrl: string;
  waitingText: string;
  title: string;
}

export default function OpenViduStage({ roomUrl, waitingText, title }: OpenViduStageProps) {
  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden rounded-card bg-ink border border-ink-soft" data-testid="openvidu-stage">
      {!roomUrl ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <p className="text-sm text-subtle">{waitingText}</p>
        </div>
      ) : (
        <iframe
          src={roomUrl}
          title={title}
          allow="camera; microphone; display-capture; fullscreen; autoplay; compute-pressure"
          allowFullScreen
          referrerPolicy="no-referrer"
          className="w-full flex-1 min-h-[500px] border-0"
          data-testid="openvidu-frame"
        />
      )}
    </div>
  );
}
