"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarClock, CheckCircle2, ClipboardList, History, TrendingUp } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { Button, Card, StatTile, Table, Td, Th, THead, Tr, deltaTone } from "@/components/ui";
import { ApiError, fetchApi } from "@/lib/api";
import { Appointments, Status } from "./Appointments";
import { Performance, ReportDrawer } from "./Evaluation";
import { dateLabel, type Overview } from "./model";

function Summary({ data }: { data: Overview }) {
  const { latest, completed, improvement, upcoming } = data.summary;
  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 max-sm:[&>div]:p-3 [&_svg]:shrink-0 [&_svg]:text-brand" data-testid="interview-summary">
    <StatTile label={<span className="flex items-center gap-2"><CheckCircle2 size={16} />Completed</span>} value={completed}
      valueTestId="completed-count" hint={`${data.trend.length} scored`} />
    <StatTile label={<span className="flex items-center gap-2"><ClipboardList size={16} />Latest score</span>} tone="brand"
      valueTestId="overall" value={latest == null ? "—" : <>{latest.toFixed(1)} <span className="text-sm text-muted">/ {data.max_score}</span></>}
      hint={latest == null ? "Awaiting evaluation" : "Last evaluation"} />
    <StatTile label={<span className="flex items-center gap-2"><TrendingUp size={16} />Improvement</span>} tone={deltaTone(improvement)}
      valueTestId="score-change" value={improvement == null ? "—" : `${improvement > 0 ? "+" : ""}${improvement.toFixed(1)}`}
      hint={improvement == null ? "Needs two scores" : "Points vs. previous"} />
    <StatTile label={<span className="flex items-center gap-2"><CalendarClock size={16} />Upcoming</span>} value={upcoming}
      valueTestId="upcoming-count" hint={upcoming ? dateLabel(data.my_bookings[0].starts_at) : "No bookings"} />
  </div>;
}

function InterviewHistory({ data }: { data: Overview }) {
  const [selected, view] = useState<string>();
  const [limit, show] = useState(8);
  return <Card data-testid="interview-history" padded={false} className="overflow-hidden">
    <h2 className="flex items-center gap-2 px-5 py-4 text-base font-semibold text-ink"><History size={18} className="text-brand" />Interview history</h2>
    {!data.history.length ? <p className="px-5 pb-5 text-sm text-muted">Past interviews and published reports will appear here.</p> : <>
      <Table aria-label="Interview history" className="max-xl:block max-xl:[&_thead]:sr-only max-xl:[&_tbody]:block max-xl:[&_td]:p-0 xl:[&_td]:px-3 xl:[&_th]:px-3">
        <THead><tr>
          <Th>Interview</Th><Th>Interviewer</Th><Th>Date</Th><Th>Type</Th><Th>Score</Th><Th>Status</Th><Th align="right">Report</Th>
        </tr></THead>
        <tbody>
          {data.history.slice(0, limit).map(row => <Tr key={row.id} data-testid={`history-${row.id}`}
            className="max-xl:grid max-xl:grid-cols-[minmax(0,1fr)_auto] max-xl:items-center max-xl:gap-2 max-xl:px-5 max-xl:py-3 max-xl:text-label">
            <Td className="font-semibold">{row.title}</Td>
            <Td className="max-xl:col-start-1 max-xl:row-start-2 max-xl:text-muted">{row.trainer}</Td>
            <Td className="whitespace-nowrap max-xl:col-start-2 max-xl:row-start-2 max-xl:text-right max-xl:text-muted">{dateLabel(row.starts_at)}</Td>
            <Td className="max-xl:col-start-1 max-xl:row-start-3">{row.type_label}</Td>
            <Td className="font-semibold tabular-nums max-xl:col-start-2 max-xl:row-start-3 max-xl:text-right">{row.overall == null ? "—" : `${row.overall.toFixed(1)}/${data.max_score}`}</Td>
            <Td className="max-xl:col-start-2 max-xl:row-start-1 max-xl:text-right"><Status status={row.status} /></Td>
            <Td align="right" className="max-xl:col-span-2">{row.has_report && <Button variant="secondary" size="sm" className="text-brand"
              onClick={() => view(row.id)}>View Report</Button>}</Td>
          </Tr>)}
        </tbody>
      </Table>
      {limit < data.history.length && <Button variant="ghost" className="m-2 text-brand" onClick={() => show(limit + 8)}>Show earlier interviews</Button>}
    </>}
    {selected && <ReportDrawer id={selected} close={() => view(undefined)} />}
  </Card>;
}

function Interviews() {
  const [data, setData] = useState<Overview>();
  const [error, fail] = useState("");
  const [notice, notify] = useState("");
  const version = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++version.current;
    try {
      const result = await fetchApi<Overview>("/student/interviews?lang=en");
      if (request === version.current) { setData(result); fail(""); }
    } catch (e) {
      if (request === version.current) fail(e instanceof ApiError ? e.detail : "Could not refresh interviews.");
    }
  }, []);
  useEffect(() => {
    const update = () => { if (!document.hidden) void refresh(); };
    update();
    const timer = setInterval(update, 10000);
    document.addEventListener("visibilitychange", update);
    return () => { version.current++; clearInterval(timer); document.removeEventListener("visibilitychange", update); };
  }, [refresh]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  return <div className="mx-auto max-w-7xl space-y-4 text-ink">
    {error && <Card role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm text-danger">
      {error}<Button variant="secondary" onClick={refresh}>Retry</Button>
    </Card>}
    {!data && !error && <Card role="status" className="text-sm text-muted">Loading interviews…</Card>}
    {data && <>
      <Summary data={data} />
      {notice && <div role="status" className="rounded-tile bg-success-soft px-4 py-2 text-sm text-success" data-testid="toast">{notice}</div>}
      <Appointments data={data} refresh={refresh} notify={notify} />
      <Performance data={data} />
      <InterviewHistory data={data} />
    </>}
  </div>;
}

export default function MockInterviewsPage() {
  return <RoleGuard allowedRoles={["student"]}><AppShell pageTitle="Mock Interviews"><Interviews /></AppShell></RoleGuard>;
}
