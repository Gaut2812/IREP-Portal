import { statuses, type Project } from "./model";

export function Progress({ value }: { value: number }) {
  return (
    <div
      className="h-2 w-full bg-surface-2 rounded-full overflow-hidden"
      role="progressbar"
      aria-label="Completion"
      aria-valuenow={value}
    >
      <div className="h-full rounded-full bg-teal-vivid" style={{ width: value + "%" }} />
    </div>
  );
}

export function Status({ project: p }: { project: Project }) {
  const colors = {
    active: "text-[var(--tr-text)] bg-[var(--tr-soft)]",
    review: "text-warning bg-warning-soft",
    completed: "text-[var(--tr-text)] bg-[var(--tr-soft)]",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full whitespace-nowrap ${colors[p.status]}`}
    >
      <span className="size-1.5 rounded-full bg-current" />
      {statuses[p.status]}
    </span>
  );
}

export function Avatars({ project: p }: { project: Project }) {
  return (
    <div className="flex -space-x-1.5 items-center">
      {p.members.slice(0, 5).map((m, i) => (
        <span
          key={m.student_id}
          title={m.name}
          aria-label={m.name}
          className={`grid place-items-center rounded-full size-8 ring-2 ring-white text-caption font-semibold ${["bg-[var(--tr-soft)] text-[var(--tr-text)]", "bg-[var(--tr-soft)] text-[var(--tr-text)]", "bg-violet-soft text-violet", "bg-warning-soft text-warning"][i % 4]}`}
        >
          {m.initials}
        </span>
      ))}
      {p.members.length > 5 && (
        <span className="rounded-full bg-surface-2 text-ink-soft ring-2 ring-white p-2 text-xs">
          +{p.members.length - 5}
        </span>
      )}
    </div>
  );
}
