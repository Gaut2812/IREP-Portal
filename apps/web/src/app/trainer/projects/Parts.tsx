import { statuses, type Project } from "./model";

export function Progress({ value }: { value: number }) {
  return (
    <div
      className="h-2 w-full bg-slate-100 rounded-full overflow-hidden"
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
    active: "text-blue-700 bg-blue-50",
    review: "text-amber-800 bg-amber-50",
    completed: "text-teal-800 bg-teal-50",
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
          className={`grid place-items-center rounded-full size-8 ring-2 ring-white text-caption font-semibold ${["bg-blue-100 text-blue-800", "bg-teal-100 text-teal-800", "bg-violet-100 text-violet-800", "bg-orange-100 text-orange-900"][i % 4]}`}
        >
          {m.initials}
        </span>
      ))}
      {p.members.length > 5 && (
        <span className="rounded-full bg-slate-100 text-slate-700 ring-2 ring-white p-2 text-xs">
          +{p.members.length - 5}
        </span>
      )}
    </div>
  );
}
