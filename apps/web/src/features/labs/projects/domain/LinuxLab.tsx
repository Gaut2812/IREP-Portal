"use client";
import { useState } from "react";
import { Check, Files, GraduationCap, Info, PanelLeft } from "lucide-react";
import { useAction, useLab, useLoad, type Done } from "./bridge";
import { useDocs } from "./docs";
import { Editors, Tree } from "./Files";
import { Bar, mib, Tool } from "./kit";
import Terminals from "./Terminals";

/** Each check runs in the student's machine and looks at its real state. */
const exercises = [
  ["Create a project folder", "Make the folder /workspace/irep-project with a file notes.txt in it.", "test -s /workspace/irep-project/notes.txt"],
  ["Protect a file", "Only the owner may read and write notes.txt.", '[ "$(stat -c %a /workspace/irep-project/notes.txt)" = 600 ]'],
  ["Write a shell script", "irep-project/hello.sh is executable and prints Hello Linux.", '[ "$(/workspace/irep-project/hello.sh)" = "Hello Linux" ]'],
  ["Add a user", "Create the user asha with a home folder.", "id asha && test -d /home/asha"],
  ["Create a group", "Create the group developers and add asha to it.", "id -nG asha | grep -qw developers"],
  ["Install a package", "Install the package tmux from the Ubuntu archive.", "dpkg -s tmux | grep -q 'ok installed'"],
  ["Schedule a job", "Add a cron job for your own user.", "crontab -l | grep -qvE '^\\s*(#|$)'"],
  ["Write a service", "Create and start the systemd service hello.service.", "systemctl is-active hello.service"],
] as const;
const about = `. /etc/os-release; printf 'System\\t%s\\n' "$PRETTY_NAME"; printf 'Kernel\\t%s\\n' "$(uname -r)"; printf 'Processor\\t%s\\n' "$(sed -n 's/^model name.*: //p' /proc/cpuinfo | head -1)"
printf 'Address\\t%s\\n' "$(hostname -I)"; printf 'Running since\\t%s\\n' "$(uptime -s)"; printf 'Processes\\t%s\\n' "$(ps -e --no-headers | wc -l)"; printf 'Packages\\t%s\\n' "$(dpkg-query -f '.\\n' -W | wc -l)"
printf 'Failed services\\t%s\\n' "$(systemctl --failed --no-legend | wc -l)"; printf 'Virtual machine\\t%s\\n' "$(systemd-detect-virt)"`;

function Exercises() {
  const { bridge } = useLab();
  const { busy, act } = useAction();
  const [done, setDone] = useState<Record<number, boolean>>({});
  return (
    <ol className="space-y-2 p-3">
      {exercises.map(([title, task, check], i) => (
        <li key={title} className="rounded-tile border border-term-line p-2">
          <p className="font-medium">{i + 1}. {title}</p>
          <p className="my-1 text-label opacity-80">{task}</p>
          <Tool dark disabled={!!busy} onClick={() => void act(title, async () => {
            const result = await bridge.ask<Done>("exec", { cmd: check, timeout: 20 });
            setDone((d) => ({ ...d, [i]: result.code === 0 }));
          })}>
            <Check size={14} /> {busy === title ? "Checking…" : "Check"}
          </Tool>
          {i in done && <span role="status" className={"ml-2 text-label " + (done[i] ? "text-ansi-green" : "text-ansi-yellow")}>{done[i] ? "Done" : "Not yet"}</span>}
        </li>
      ))}
    </ol>
  );
}
function System() {
  const { bridge, stats } = useLab();
  const { data, error } = useLoad(() => bridge.run(about), "about", 15000);
  return (
    <dl className="space-y-2 p-3 text-label">
      {error && <p role="alert">{error}</p>}
      {(data ?? "").split("\n").filter(Boolean).map((row) => {
        const [name, value] = row.split("\t");
        return <div key={name}><dt className="opacity-70">{name}</dt><dd className="break-words">{value}</dd></div>;
      })}
      {stats?.root_total && <div><dt className="opacity-70">System disk</dt><dd>{mib(stats.root_total - stats.root_free!)} of {mib(stats.root_total)}</dd></div>}
    </dl>
  );
}

export default function LinuxLab() {
  const { bridge, stats, cpu } = useLab();
  const [side, setSide] = useState<"files" | "exercises" | "system" | "">("exercises");
  const [term, setTerm] = useState<string>();
  const docs = useDocs("linux");
  const { data: cwd } = useLoad(() => (term ? bridge.ask<string | null>("term.cwd", { term }) : Promise.resolve(null)), "cwd" + term, 1500);
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-term-bg text-body text-term-text" data-testid="linux-lab">
      <div className="flex min-h-0 flex-1">
        <div className="flex w-10 shrink-0 flex-col items-center gap-1 border-r border-term-line bg-term-chrome py-2">
          {([["exercises", GraduationCap, "Exercises"], ["files", Files, "Files"], ["system", Info, "System information"]] as const).map(([key, Icon, name]) => (
            <Tool dark key={key} title={name} aria-label={name} active={side === key} aria-expanded={side === key} onClick={() => setSide(side === key ? "" : key)}><Icon size={16} /></Tool>
          ))}
        </div>
        {side && (
          <aside className="flex w-72 shrink-0 flex-col overflow-y-auto border-r border-term-line bg-term-chrome">
            <Bar dark><span className="px-1 font-medium">{side === "files" ? "Files" : side === "system" ? "System information" : "Linux exercises"}</span>
              <Tool dark className="ml-auto" title="Hide panel" onClick={() => setSide("")}><PanelLeft size={14} /></Tool></Bar>
            {side === "files" ? <Tree dark active={docs.active} onOpen={(path) => void docs.open(path)} /> : side === "system" ? <System /> : <Exercises />}
          </aside>
        )}
        <div className="min-w-0 flex-1"><Terminals onActive={setTerm} /></div>
        {docs.docs.length > 0 && <div className="flex w-2/5 min-w-0 border-l border-term-line"><Editors docs={docs} theme="vs-dark" /></div>}
      </div>
      <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-term-line bg-term-chrome px-3 text-caption" aria-label="Status bar">
        <span>{stats ? stats.user + "@" + stats.host : "Connecting…"}</span>
        <span className="truncate" data-testid="cwd">{cwd ?? "/workspace"}</span>
        <span className="ml-auto">CPU {cpu.toFixed(0)}%</span>
        {stats && <span>Memory {mib(stats.memory)} of {mib(stats.memory_limit ?? 0)}</span>}
        {stats?.root_free && <span>Disk {mib(stats.root_free)} free</span>}
        <span>Load {stats?.load[0].toFixed(2)}</span>
      </footer>
    </div>
  );
}
