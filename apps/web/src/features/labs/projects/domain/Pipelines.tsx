"use client";
import { useMemo, useState } from "react";
import { Play } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { cn } from "@/lib/cn";
import { q, useAction, useLab, useLoad, type Job } from "./bridge";
import { clock, Grid, Head, jobTone, Log, plain, Tool, useJob, useJobs, Wrong } from "./kit";

type ActLine = { jobID?: string; job?: string; stage?: string; step?: string; stepResult?: string; jobResult?: string; msg?: string };
/** One job of a pipeline, read from the output of act or gitlab-ci-local. */
export type Stage = { name: string; stage?: string; result: string; steps: { name: string; result: string }[]; log: string[] };

const github = `name: CI
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Check the code
        run: node -e "console.log('tests passed', 6 * 7)"
  package:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - name: Package
        run: mkdir -p out && date > out/build.txt && cat out/build.txt
`;
const gitlab = `stages: [test, build]
check:
  stage: test
  script:
    - echo "tests passed $((6 * 7))"
package:
  stage: build
  image: alpine:3.22
  script:
    - mkdir -p out && date > out/build.txt && cat out/build.txt
  artifacts:
    paths: [out/]
`;
const GITLAB = ".gitlab-ci.yml", version = "4.79.1", sum = "ed61487afc8ff7a4dd1402e9c8fb1735295ae15018404cd89619120cf9188fa2";
/** gitlab-ci-local is fetched once for each project, and only the file with the known checksum is used. */
const runGitlab = `G=~/.irep/bin/gitlab-ci-local-${version}; if [ ! -x $G ]; then echo "Fetching gitlab-ci-local ${version} (81 MB, only the first time)"; T=$(mktemp -d) && mkdir -p ~/.irep/bin && curl -sSfL --retry 2 -m 300 -o $T/g.tgz https://github.com/firecow/gitlab-ci-local/releases/download/${version}/gitlab-ci-local-linux-amd64.tar.gz && echo "${sum}  $T/g.tgz" | sha256sum -c --quiet && tar xzf $T/g.tgz -C $T && mv $T/gitlab-ci-local $G; rm -rf $T; fi; $G`;

export function readAct(text: string): Stage[] {
  const found = new Map<string, Stage>();
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) continue;
    let r: ActLine;
    try { r = JSON.parse(line) as ActLine; } catch { continue; } // The last line may be half there.
    if (!r.jobID) continue;
    const s = found.get(r.jobID) ?? { name: r.jobID, result: "Running", steps: [], log: [] };
    found.set(r.jobID, s);
    if (r.msg) s.log.push(r.msg.trimEnd());
    if (r.step && (r.stage === "Main" || !r.stage)) {
      const step = s.steps.find((x) => x.name === r.step);
      if (!step) s.steps.push({ name: r.step, result: r.stepResult ?? "running" });
      else if (r.stepResult) step.result = r.stepResult;
    }
    if (r.jobResult) s.result = r.jobResult === "success" ? "Succeeded" : "Failed";
  }
  return [...found.values()];
}
export function readGitlab(text: string): Stage[] {
  const found = new Map<string, Stage>();
  for (const line of text.split("\n")) {
    const begun = line.match(/^(.+?)\s+starting (.+) \((.+)\)$/);
    if (begun) found.set(begun[1], { name: begun[1], stage: begun[3], result: "Running", steps: [], log: [] });
    const end = line.match(/^\s(PASS|WARN|FAIL)\s+(.+?)(\s{2,}.*)?\s*$/);
    if (end && found.has(end[2])) found.get(end[2])!.result = { PASS: "Succeeded", WARN: "Failed, allowed", FAIL: "Failed" }[end[1]]!;
    // The longest name that fits: "test" and "test unit" may both be jobs.
    const own = [...found.values()].filter((s) => line.startsWith(s.name + " ")).sort((a, b) => b.name.length - a.name.length)[0];
    if (!own) continue;
    const words = line.slice(own.name.length).trimStart();
    own.log.push(words);
    if (words.startsWith("$ ")) {
      own.steps.forEach((s) => { if (s.result === "running") s.result = "success"; });
      own.steps.push({ name: words.slice(2), result: "running" });
    }
    const done = words.match(/^finished in .*?(WARN|FAIL)?\s*(\d+)?\s*$/);
    if (done) {
      own.result = done[1] ? (done[1] === "WARN" ? "Failed, allowed" : "Failed") : "Succeeded";
      const last = own.steps.at(-1);
      if (last?.result === "running") last.result = done[1] ? "failure" : "success";
    }
  }
  return [...found.values()];
}
const reasons: [RegExp, string][] = [
  [/no space left/i, "The disk of the machine is full. Remove unused images and containers."],
  [/pull access denied|manifest unknown|not found: manifest|repository does not exist/i, "The image name or tag does not exist, or needs a sign-in. Check it on the registry."],
  [/command not found|executable file not found|exit(?:ed)? (?:code|status) 127|FAIL 127/i, "A program in the script is not in the job's image. Install it first, or use an image that has it."],
  [/permission denied/i, "A file is not executable, or the job's user may not use it. Try chmod +x."],
  [/ECONNREFUSED|connection refused/i, "The job reached no server at that address. Start the service in the job, or wait for it."],
  [/yaml|schema|did not find expected|mapping values/i, "The pipeline file is not valid. Check the line in the message, and the indentation."],
  [/could not resolve|i\/o timeout|proxyconnect|Forbidden.*CONNECT|403.*proxy/i, "The machine reaches approved addresses only. Use an approved registry or package source."],
];
/** What failed, its last own lines, and a hint only when the output matches a known cause. */
function Why({ stages, text }: { stages: Stage[]; text: string }) {
  const bad = stages.filter((s) => s.result === "Failed" || s.result === "Running"), part = bad[0]?.log ?? text.split("\n");
  const last = part.map((l) => l.replace(/^[>|]\s*/, "").trim()).filter((l) => l && !/^(finished in|🏁|Cleaning up)/.test(l)).slice(-6);
  const hint = reasons.find(([r]) => r.test(bad.length ? part.join("\n") : text))?.[1];
  return (
    <section aria-label="Why it failed" className="mt-3 rounded-card border border-danger bg-surface p-3 text-label">
      <h3 className="font-semibold text-danger">{bad.length ? `Failed in ${bad.map((s) => s.name + (s.steps.find((x) => x.result === "failure") ? " › " + s.steps.find((x) => x.result === "failure")!.name : "")).join(", ")}` : "The pipeline did not start"}</h3>
      <pre className="mt-1 whitespace-pre-wrap font-mono text-caption">{last.join("\n")}</pre>
      {hint && <p className="mt-1">{hint}</p>}
    </section>
  );
}
const length = (j: Job) => (j.end ? (j.end - j.start < 90 ? (j.end - j.start).toFixed(1) + " s" : Math.round((j.end - j.start) / 60) + " min") : "—");

export default function Pipelines() {
  const { bridge } = useLab();
  const { busy, act } = useAction();
  const { jobs, start } = useJobs("pipeline");
  const [picked, setPicked] = useState("");
  const [only, setOnly] = useState("");
  const job = jobs.find((j) => j.id === picked) ?? jobs[0];
  const log = useJob(job?.id);
  const { data: files, error, refresh } = useLoad(async () => (await bridge.run(`ls .github/workflows/*.y*ml ${GITLAB} 2>/dev/null || true`)).split("\n").filter(Boolean), "workflows", 6000);
  const isGitlab = !!job?.cmd.includes("gitlab-ci-local");
  const text = useMemo(() => plain(log.text), [log.text]);
  const stages = useMemo(() => (isGitlab ? readGitlab(text) : readAct(text)), [isGitlab, text]);
  const state = log.info?.state ?? job?.state ?? "";
  const running = jobs.some((j) => j.state === "Running") && state === "Running";
  const add = (path: string, body: string) => act("sample", async () => { await bridge.ask("fs.create", { path, text: body }); refresh(); });
  const run = (f: string) => act("pipeline", async () => {
    await bridge.run("[ -d .git ] || { git init -qb main . && printf '.irep/\\n' >> .gitignore; }");
    setOnly("");
    setPicked((await start(f === GITLAB ? `${runGitlab} --file ${GITLAB}` : `act push --json -W ${q(f)}`, f.split("/").at(-1)!)).id);
  });
  const shown = stages.find((s) => s.name === only);
  const whole = isGitlab ? text : stages.length ? text.split("\n").filter((l) => l.startsWith("{")).map((l) => { try { const r = JSON.parse(l) as ActLine; return (r.job ? `[${r.job}] ` : "") + (r.msg ?? "").trimEnd(); } catch { return ""; } }).join("\n") : text;
  return (
    <>
      <Head title="Pipelines" note="GitHub Actions run with act, GitLab CI with gitlab-ci-local. Both run in your own machine; no account is needed.">
        {files && !files.some((f) => f !== GITLAB) && <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void add(".github/workflows/ci.yml", github)}>Add a sample workflow</Button>}
        {files && !files.includes(GITLAB) && <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void add(GITLAB, gitlab)}>Add a GitLab sample</Button>}
      </Head>
      <Wrong>{error}</Wrong>
      <div className="mb-3 space-y-2">{files?.map((f) => <div key={f} className="flex items-center gap-2 rounded-card border border-line bg-surface p-2 text-label"><Badge tone={f === GITLAB ? "warning" : "brand"}>{f === GITLAB ? "GitLab CI" : "GitHub Actions"}</Badge><span className="mr-auto font-mono">{f}</span>
        <Button size="sm" disabled={!!busy || running} onClick={() => void run(f)}><Play size={13} /> Run pipeline</Button></div>)}</div>
      {job && <>
        <div className="mb-2 flex flex-wrap items-center gap-2 text-label"><select aria-label="Pipeline run" className="h-8 rounded-tile border border-line px-2" value={job.id} onChange={(e) => { setPicked(e.target.value); setOnly(""); }}>{jobs.map((j) => <option key={j.id} value={j.id}>{j.name} · {clock(j.start)} · {j.state}</option>)}</select><Badge tone={jobTone(state)} data-testid="pipeline-state">{state}</Badge>
          {state === "Running" && <Tool className="text-danger" onClick={() => void bridge.ask("job.stop", { job: job.id })}>Stop</Tool>}</div>
        <div className="flex flex-wrap items-stretch gap-3" data-testid="stages">{stages.map((s) => { const now = s.result === "Running" && state !== "Running" ? "Failed" : s.result; return <button type="button" key={s.name} aria-pressed={only === s.name} title={"Show the log of " + s.name} onClick={() => setOnly(only === s.name ? "" : s.name)} className={cn("min-w-52 rounded-card border bg-surface p-3 text-left text-label", only === s.name ? "border-brand" : "border-line")}><p className="mb-1 flex items-center gap-2 font-medium">{s.name}<Badge tone={now === "Failed, allowed" ? "warning" : jobTone(now)}>{now}</Badge></p>
          {s.stage && <p className="text-caption text-muted">Stage {s.stage}</p>}
          {s.steps.map((x, i) => <p key={i} className="max-w-80 truncate"><span className={x.result === "success" ? "text-success" : x.result === "failure" ? "text-danger" : "text-muted"}>{x.result === "success" ? "✓" : x.result === "failure" ? "✗" : "…"}</span> {x.name}</p>)}</button>; })}</div>
        {state === "Failed" && log.text && <Why stages={stages} text={text} />}
        <p className="mt-3 text-label">{shown ? <>Log of {shown.name} <Tool onClick={() => setOnly("")}>Show the whole log</Tool></> : "Whole log. Choose a job above to see only its log."}</p>
        <Log className="mt-1 h-72 rounded-card" text={shown ? shown.log.join("\n") : whole} />
        <h3 className="mb-1 mt-4 font-semibold">History</h3>
        <Grid head={["Run", "Started", "Result", "Exit code", "Duration", ""]} empty="" rows={jobs.map((j) => ({ key: j.id, cells: [j.name, new Date(j.start * 1000).toLocaleString("en-GB"), <Badge key="s" tone={jobTone(j.state)}>{j.state}</Badge>, j.code ?? "—", length(j), <Tool key="o" active={j.id === job.id} onClick={() => { setPicked(j.id); setOnly(""); }}>Open</Tool>] }))} />
      </>}
    </>
  );
}
