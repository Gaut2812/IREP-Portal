
"use client";

interface OpenViduStageProps {
    roomUrl: string;
}

export default function OpenViduStage({
    roomUrl,
}: OpenViduStageProps) {
    return (
        <div
            className="flex-1 flex flex-col min-h-0 
                 overflow-hidden rounded-card 
                 bg-[#0B0F19] border border-[#2D3748]"
            data-testid="openvidu-stage"
        >
            {!roomUrl ? (
                <div className="flex-1 flex items-center 
                        justify-center p-6">
                    <p className="text-sm text-gray-400">
                        Waiting for the classroom meeting link...
                    </p>
                </div>
            ) : (
                <iframe
                    src={roomUrl}
                    title="IREP Live Classroom"
                    allow="camera; microphone; display-capture; fullscreen; autoplay; compute-pressure;"
                    allowFullScreen
                    className="w-full flex-1 min-h-[500px] border-0"
                />
            )}
        </div>
    );
}
