export interface ClassRecording {
  id: string | null;
  title: string;
  description: string | null;
  status: string;
  duration_seconds: number | null;
  published: boolean;
  published_at?: string | null;
  recorded_on?: string | null;
  viewed?: boolean;
  completed?: boolean;
  position_seconds?: number;
}

export interface SyllabusSession {
  id: string;
  title: string;
  trainer: string;
  starts_at: string;
  status: string;
  recordings: ClassRecording[];
}

export interface SyllabusEntry {
  id: string;
  title: string;
  position: number;
}

export interface Syllabus {
  group: string;
  program: string;
  modules: (SyllabusEntry & { topics: (SyllabusEntry & { status: string; sessions: SyllabusSession[] })[] })[];
}

export const recordingStatus: Record<string, string> = {
  recording: "Recording",
  processing: "Processing",
  ready: "Available",
  unpublished: "Awaiting publication",
  failed: "Failed",
  over_quota: "Storage limit reached",
};

export function sessionDate(value: string) {
  return new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

export function recordingDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (minutes >= 60) {
    return [Math.floor(minutes / 60), String(minutes % 60).padStart(2, "0"), String(remainder).padStart(2, "0")].join(":");
  }
  return minutes ? `${minutes}:${String(remainder).padStart(2, "0")}` : `${remainder} sec`;
}
