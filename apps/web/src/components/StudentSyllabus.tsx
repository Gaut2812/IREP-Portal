"use client";

import { BookOpen, ChevronDown, Video } from "lucide-react";
import { Badge, Card, CardHeader } from "@/components/ui";
import { sessionDate, type Syllabus } from "@/lib/syllabus";

export function StudentSyllabus({ data }: { data: Syllabus }) {
  const topics = data.modules.flatMap(m => m.topics);
  const covered = topics.filter(t => t.status === "Completed").length;
  const current = data.modules.find(m => m.topics.some(t => t.status === "Upcoming")) ?? data.modules[0];
  return <Card aria-label="Program syllabus">
    <CardHeader title={<span className="flex gap-2 items-center"><BookOpen size={19} className="text-brand" />Training syllabus</span>}
      subtitle={topics.length ? `${covered} of ${topics.length} ${topics.length === 1 ? "topic" : "topics"} covered in class` : undefined} />
    {!data.modules.length && <p className="text-label text-muted">Your trainer hasn’t added any modules yet.</p>}
    <div className="space-y-2">
      {data.modules.map(module => <details key={module.id} open={module === current}
        className="group rounded-tile border border-line">
        <summary className="cursor-pointer flex gap-3 items-center p-3 group-open:bg-brand-soft rounded-tile">
          <span className="text-brand font-semibold text-label tabular">{String(module.position).padStart(2, "0")}</span>
          <span className="flex-1 text-sm font-semibold"><span className="sr-only">Module </span>{module.title}</span>
          <span className="text-caption text-muted">{module.topics.length} {module.topics.length === 1 ? "topic" : "topics"}</span>
          <ChevronDown className="group-open:rotate-180 text-muted shrink-0" size={17} />
        </summary>
        {!module.topics.length && <p className="text-label text-muted p-3">Topics will appear here when your trainer adds them.</p>}
        {module.topics.map(topic => <div key={topic.id} className="border-t border-line-soft p-3 space-y-2">
          <div className="flex gap-2 items-center flex-wrap justify-between">
            <h3 className="text-sm font-medium">{topic.title}</h3>
            <Badge tone={topic.status === "Completed" ? "success" : topic.status === "Upcoming" ? "brand" : "neutral"}>{topic.status}</Badge>
          </div>
          {topic.sessions.map(session => <div key={session.id} className="text-label text-muted">
            {session.title !== topic.title && <p className="text-ink-soft">{session.title}</p>}
            <p>{session.trainer} · {sessionDate(session.starts_at)}</p>
            {!!session.recordings.length && <p className="flex gap-1 items-center mt-1 text-brand">
              <Video size={15} />{session.recordings.length} {session.recordings.length === 1 ? "recording" : "recordings"} available
            </p>}
          </div>)}
        </div>)}
      </details>)}
    </div>
  </Card>;
}
