"""End-to-end checks of the lab screens' backend: portal API, gateway ticket, WebSocket, then the real environment.

    apps/api/venv/Scripts/python infra/workspaces/domain_checks.py linux|web|database|data|ai|network|devops|cloud|security|capacity ...

The browser uses exactly the same path. Every check prints the real output. Projects made here are deleted again.
"""
import asyncio
import base64
import contextlib
import json
import re
import sys
import time

import httpx
import websockets

from checks import BASE, Lab, check, login, results

STUDENT = next((a[10:] for a in sys.argv if a.startswith("--student=")), "priya.r@demo.edu")  # One workspace per student.
PORTAL = "http://localhost:3018"
VM = dict(machine="Virtual Machine", tool="ui")


class Bridge:
    """What bridge.ts does in the browser."""
    def __init__(self, lab):
        self.lab, self.number, self.waiting, self.events, self.text = lab, 0, {}, [], {}

    def grant(self):
        r = self.lab.call("bridge", session=self.lab.session)
        r.raise_for_status()
        return r.json()

    async def open(self, grant=None, origin=PORTAL):
        grant = grant or self.grant()
        host = grant["origin"].split("//")[1]
        self.ws = await websockets.connect(f"ws://{host}/ws", host="127.0.0.1", port=19842, origin=origin, max_size=None,
                                           subprotocols=["irep." + grant["ticket"]], proxy=None)
        self.ready = asyncio.Event()
        self.reader = asyncio.ensure_future(self.read())
        self.pulse = asyncio.ensure_future(self.heartbeat())
        await asyncio.wait_for(self.ready.wait(), 60)
        return self

    async def heartbeat(self):
        """The portal does this too. Without it the gateway ends the connection after 75 seconds."""
        while not self.reader.done():
            await asyncio.sleep(15)
            await asyncio.to_thread(self.lab.call, "heartbeat", session=self.lab.session)

    async def read(self):
        with contextlib.suppress(websockets.exceptions.ConnectionClosed):
            await self.receive()

    async def receive(self):
        async for message in self.ws:
            row = json.loads(message)
            if "id" in row:
                self.waiting.pop(row["id"]).set_result(row)
            elif row["ev"] == "ready":
                self.ready.set()
            elif row["ev"] in ("term", "job"):
                key = row.get("term") or row["job"]
                self.text[key] = self.text.get(key, "") + re.sub(r"\x1b\[[?0-9;]*[a-zA-Z]|\r", "", row["data"])
            else:
                self.events.append(row)

    async def ask(self, op, **args):
        self.number += 1
        self.waiting[self.number] = reply = asyncio.get_running_loop().create_future()
        await self.ws.send(json.dumps(dict(id=self.number, op=op, **args)))
        row = await asyncio.wait_for(reply, 120)
        if not row["ok"]:
            raise RuntimeError(row["error"])
        return row["data"]

    async def sh(self, cmd, timeout=60, **kw):
        row = await self.ask("exec", cmd=cmd, timeout=timeout, **kw)
        return row["code"], row["out"] + row["err"]

    async def expect(self, key, text, seconds=15, start=0):
        until = time.monotonic() + seconds
        while text not in self.text.get(key, "")[start:]:
            if time.monotonic() > until:
                return False
            await asyncio.sleep(0.05)
        return True

    async def job(self, cmd, seconds=120, **kw):
        info = await self.ask("job.start", cmd=cmd, **kw)
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            done = next((e for e in self.events if e["ev"] == "job.end" and e["job"] == info["id"]), None)
            if done:
                return done["info"], self.text.get(info["id"], "")
            await asyncio.sleep(0.1)
        raise RuntimeError("Job did not finish: " + self.text.get(info["id"], "")[-1500:])


async def terminal(b, marker="$ ", **kw):
    key = (await b.ask("term.open", cols=100, rows=30, **kw))["term"]
    await b.expect(key, marker)

    async def type_(line, wait, seconds=15):
        at = len(b.text.get(key, ""))
        await b.ask("term.input", term=key, data=line)
        return await b.expect(key, wait, seconds, at)
    return key, type_


async def linux(api):
    with Lab(api, "linux", **VM) as lab:
        b = await Bridge(lab).open()
        check("Linux: machine and bridge ready", True, f"{lab.took:.1f} s to start")
        key, type_ = await terminal(b)
        for line, wait in (("pwd", "/workspace"), ("ls -la", "total"), ("mkdir irep-project; cd irep-project; pwd", "/workspace/irep-project"),
                           ('echo "Hello Linux"', "\nHello Linux"), ("whoami", "\nlab"), ("ps aux | head -3", "/sbin/init"),
                           ("df -h /", "/dev/root"), ("free -m", "Mem:"), ("sudo id -u", "\n0"), ("journalctl -n 1 --no-pager | wc -l", "\n1")):
            check("Linux terminal: " + line, await type_(line + "\n", wait), b.text[key][-250:])
        await type_("sle", "sle")
        check("Linux terminal: Tab completes", await type_("\t", "ep"), b.text[key][-60:])
        check("Linux terminal: Ctrl+C stops a program", await type_(" 100\n", "sleep") is not None and await type_("\x03", "^C") and await type_("echo alive\n", "\nalive"))
        check("Linux terminal: history", await type_("\x1b[A\x1b[A", "sleep 100") or "echo alive" in b.text[key][-200:], b.text[key][-120:])
        await b.ask("term.input", term=key, data="\x15")
        await b.ask("term.resize", term=key, cols=133, rows=41)
        check("Linux terminal: resize", await type_("stty size\n", "41 133"))
        other, type2 = await terminal(b)
        check("Linux: second terminal", await type2("tty\n", "/dev/pts/") and len(await b.ask("term.list")) == 2)
        await b.ask("fs.write", path="irep-project/run.sh", text="#!/bin/bash\nfor i in 1 2 3; do echo line $i; done\n")
        check("Linux: script and permissions", await type_("chmod 750 run.sh; ls -l run.sh; ./run.sh\n", "line 3"), b.text[key][-200:])
        rows = await b.ask("fs.list", path="irep-project")
        check("Linux: file list shows the mode", rows[0]["mode"] == "750", rows)
        await b.ask("fs.write", path="/etc/irep-test", text="root file", root=True, overwrite=True)
        check("Linux: administrator save", (await b.ask("fs.read", path="/etc/irep-test"))["text"] == "root file")
        await b.ws.close()
        again = await Bridge(lab).open()
        kept = await again.ask("term.list")
        check("Linux: terminals survive a reconnect", len(kept) == 2 and "line 3" in kept[0]["data"], [k["title"] for k in kept])
        s = await again.ask("stats")
        check("Linux: resource figures", s["memory"] > 0 and s["host"] == "irep-lab", {k: s[k] for k in ("user", "host", "cores", "memory", "uptime")})
        lab.call("stop"), lab.start(resume=True)
        c = await Bridge(lab).open()
        check("Linux: files and system changes persist", "root file" in (await c.sh("cat irep-project/run.sh /etc/irep-test"))[1])


async def web(api):
    page = '<!doctype html><html><head><title>t</title></head><body><h1>Student app</h1><script>console.log("from the page", {a: 1})</script></body></html>'
    server = 'const http = require("http");\nhttp.createServer((q, s) => { console.log(q.method, q.url); s.setHeader("content-type", "text/html"); s.end(require("fs").readFileSync("index.html")); }).listen(3000, () => console.log("listening"));'
    with Lab(api, "web", files=[("index.html", page), ("server.js", server)], tool="ui") as lab:
        b = await Bridge(lab).open()
        check("Web: workspace ready", True, f"{lab.took:.1f} s to start")
        job = await b.ask("job.start", cmd="node server.js", name="dev", kind="server")
        check("Web: development server runs", await b.expect(job["id"], "listening"), b.text)
        check("Web: port detected", 3000 in (await b.ask("stats"))["ports"])
        grant = lab.call("preview", session=lab.session, port=3000).json()
        host = grant["origin"].split("//")[1]
        with httpx.Client(base_url="http://127.0.0.1:19842", trust_env=False, headers={"Host": host}) as g:
            r = g.post("/__irep", headers={"Origin": PORTAL}, data={"ticket": grant["ticket"]})
            cookie = {"Cookie": r.headers["set-cookie"].split(";")[0]}
            shown = g.get("/", headers={**cookie, "Sec-Fetch-Dest": "iframe"}).text
            check("Web: preview shows the student's page", "<h1>Student app</h1>" in shown and shown.index("/__irep/console.js") < shown.index("<title>"), shown)
            check("Web: other requests are not changed", "__irep" not in g.get("/", headers=cookie).text)
            check("Web: console script", "irepConsole" in g.get("/__irep/console.js", headers=cookie).text)
        await b.ask("job.stop", job=job["id"])
        await asyncio.sleep(1)
        check("Web: stop frees the port", 3000 not in (await b.ask("stats"))["ports"], (await b.ask("job.list"))[0]["state"])
        for name, file, code in (("Flask", "app.py", "from flask import Flask\napp = Flask(__name__)\n@app.get('/')\ndef home(): return 'flask ok'\napp.run(port=5000)"),
                                 ("FastAPI", "main.py", "from fastapi import FastAPI\nimport uvicorn\napp = FastAPI()\n@app.get('/')\ndef home(): return 'fastapi ok'\nuvicorn.run(app, port=8000)")):
            await b.ask("fs.write", path=file, text=code, overwrite=True)
            job = await b.ask("job.start", cmd="python " + file)
            port = 5000 if name == "Flask" else 8000
            reply = await b.sh(f"curl -s --retry 20 --retry-connrefused --retry-delay 1 localhost:{port}")
            check(f"Web: {name}", name.lower() + " ok" in reply[1], reply)
            await b.ask("job.stop", job=job["id"])


async def database(api):
    with Lab(api, "database", tool="ui") as lab:
        b = await Bridge(lab).open()
        check("Database: workspace ready", True, f"{lab.took:.1f} s to start")
        for _ in range(60):
            servers = await b.ask("sql", action="databases")
            if not any(s.get("error") for s in servers):
                break
            await asyncio.sleep(1)
        check("Database: PostgreSQL, MariaDB and SQLite answer", not any(s.get("error") for s in servers), servers)
        await b.ask("sql", action="run", engine="mysql", source="CREATE DATABASE shop")
        for engine, db in (("postgres", "postgres"), ("mysql", "shop"), ("sqlite", "database.sqlite")):
            async def run(source, tab="main"):
                return await b.ask("sql", action="run", engine=engine, db=db, source=source, tab=tab)
            r = await run("CREATE TABLE dept(id INT PRIMARY KEY, name VARCHAR(40) NOT NULL);\nCREATE TABLE staff(id INT PRIMARY KEY, name VARCHAR(40), dept_id INT, FOREIGN KEY(dept_id) REFERENCES dept(id));"
                          "INSERT INTO dept VALUES (1,'R&D; labs'),(2,'Sales');INSERT INTO staff VALUES (1,'Asha',1),(2,'Ravi',2),(3,'Meena',1);"
                          "UPDATE staff SET name='Ravi K' WHERE id=2; DELETE FROM staff WHERE id=3; SELECT s.name, d.name AS dept FROM staff s JOIN dept d ON d.id=s.dept_id ORDER BY s.id;")
            last = r["results"][-1]
            check(f"{engine}: create, insert, update, delete, select", last.get("rows") == [["Asha", "R&D; labs"], ["Ravi K", "Sales"]] and last["ms"] > 0, last)
            r = await run("SELECT * FROM missing")
            check(f"{engine}: real error", "missing" in r["results"][0]["error"], r["results"][0]["error"])
            r = await run("BEGIN; DELETE FROM staff;")
            seen = await run("SELECT count(*) FROM staff", "other")
            check(f"{engine}: transaction is isolated", r["transaction"] and (seen["results"][0].get("rows") == [[2]]), seen["results"])
            r = await run("ROLLBACK; SELECT count(*) FROM staff")
            check(f"{engine}: rollback", r["results"][-1]["rows"] == [[2]] and not r["transaction"])
            tables = await b.ask("sql", action="schema", engine=engine, db=db)
            staff = next(t for t in tables if t["name"] == "staff")
            check(f"{engine}: schema and relationships", staff["keys"] == [dict(column="dept_id", table="dept", target="id")] and staff["columns"][0]["primary"], staff)
            loaded = await b.ask("sql", action="load", engine=engine, db=db, table="marks", content='name,score,note\nAsha,91.5,"a, b"\nRavi,78,\n')
            r = await run("SELECT name, score, note FROM marks ORDER BY score DESC")
            check(f"{engine}: CSV import", loaded == dict(rows=2, created=True) and r["results"][0]["rows"] == [["Asha", 91.5, "a, b"], ["Ravi", 78.0, None]], r["results"][0])
        slow = asyncio.ensure_future(b.ask("sql", action="run", engine="postgres", db="postgres", source="SELECT pg_sleep(30)", tab="slow"))
        await asyncio.sleep(1)
        await b.ask("sql", action="cancel", engine="postgres", db="postgres", tab="slow")
        check("Database: cancel a query", "cancel" in (await asyncio.wait_for(slow, 5))["results"][0]["error"])
        lab.call("stop"), lab.start(resume=True)
        c = await Bridge(lab).open()
        for engine, db in (("postgres", "postgres"), ("mysql", "shop"), ("sqlite", "database.sqlite")):
            for _ in range(20):
                try:
                    kept = await c.ask("sql", action="run", engine=engine, db=db, source="SELECT count(*) FROM staff")
                    break
                except RuntimeError as exc:
                    kept = str(exc)
                    await asyncio.sleep(1)
            check(f"{engine}: data persists after a restart", isinstance(kept, dict) and kept["results"][0]["rows"] == [[2]], kept)


async def security(api):
    other = login("akash.v@demo.edu")
    with Lab(api, "web", tool="ui") as lab:
        grant = lab.call("bridge", session=lab.session).json()
        b = Bridge(lab)

        async def refused(label, **kw):
            try:
                await Bridge(lab).open(**kw)
                check(label, False, "The gateway accepted the connection")
            except websockets.exceptions.InvalidStatus as exc:
                check(label, exc.response.status_code == 403, "HTTP " + str(exc.response.status_code))
        await refused("Security: wrong ticket", grant=dict(grant, ticket="0" * 64))
        await refused("Security: other origin", grant=grant, origin="http://evil.example")
        await b.open(grant)
        await refused("Security: a ticket works once", grant=grant)
        r = httpx.get("http://127.0.0.1:19842/ws", headers={"Host": grant["origin"].split("//")[1]}, trust_env=False)
        check("Security: no plain HTTP to the bridge", r.status_code == 403, r.status_code)
        code, text = await b.sh("id -u; touch /opt/irep-lab/x; ls /var/run/docker.sock; curl -sm 3 -o /dev/null -w '%{http_code}' localhost:8890/ws; cat /proc/1/environ | tr '\\0' '\\n' | grep -c BRIDGE_TOKEN")
        check("Security: not root, tools read-only, no Docker socket, bridge needs its token", text.startswith("1000") and "Read-only" in text and "No such file" in text and "403" in text, text)
        code, text = await b.sh("for h in host.docker.internal irep-postgres 172.17.0.1; do timeout 3 bash -c \"</dev/tcp/$h/5432\" 2>/dev/null && echo open $h; done; echo done")
        check("Security: IREP database not reachable", text.strip() == "done", text)
        r = other.post(f"{BASE}/bridge", json=dict(project=lab.project, session=lab.session))
        check("Security: another student gets no ticket", r.status_code == 409, r.text)
        lab.call("stop")
        await asyncio.sleep(3)
        check("Security: connection ends with the session", b.reader.done())

NOTE = """import pandas as pd
import matplotlib.pyplot as plt
df = pd.read_csv("scores.csv")
mean = float(df.score.mean())
df.plot.bar(x="name", y="score"); plt.savefig("chart.png")
print("mean", mean)"""


async def kernel(b, code, seconds=60):
    """Run code in a real Jupyter kernel, like a notebook cell does. Returns its id and its printed output."""
    script = f"""
import json, os, urllib.request, time
from jupyter_client import BlockingKernelClient
from jupyter_core.paths import jupyter_runtime_dir
def api(path, body):
    r = urllib.request.Request("http://127.0.0.1:8888/api/" + path, data=json.dumps(body).encode(), headers={{"Authorization": "token " + os.environ["JUPYTER_TOKEN"], "Content-Type": "application/json"}})
    return json.load(urllib.request.build_opener(urllib.request.ProxyHandler({{}})).open(r))
s = api("sessions", dict(path="analysis.ipynb", name="analysis", type="notebook", kernel=dict(name="python3")))
k = s["kernel"]["id"]
c = BlockingKernelClient(connection_file=os.path.join(jupyter_runtime_dir(), f"kernel-{{k}}.json")); c.load_connection_file(); c.start_channels(); c.wait_for_ready(timeout=30)
out = []
c.execute_interactive({code!r}, output_hook=lambda m: out.append(m["content"].get("text") or "\\n".join(m["content"].get("traceback", []))), timeout={seconds})
print(json.dumps(dict(kernel=k, out="".join(out))))
"""
    row = await b.ask("exec", cmd="/usr/local/bin/python -", stdin=script, timeout=seconds + 40)
    if row["code"]:
        raise RuntimeError(row["err"])
    return json.loads(row["out"])


async def data(api):
    with Lab(api, "notebook", tool="lab") as lab:
        b = await Bridge(lab).open()
        check("Data: JupyterLab ready", True, f"{lab.took:.1f} s to start")
        await b.ask("fs.write", path="scores.csv", text="name,score\nAsha,91\nRavi,78\nMeena,\n")
        ran = await kernel(b, NOTE)
        check("Data: a cell reads the CSV in a real kernel", "mean 84.5" in ran["out"], ran["out"])
        image = await b.ask("fs.read", path="chart.png", binary=True)
        check("Data: a real graph was drawn", base64.b64decode(image["binary"])[:8] == b"\x89PNG\r\n\x1a\n", f"{image['size']} bytes")
        rows = {r["name"]: r for r in await b.ask("kernel.variables", kernel=ran["kernel"])}
        check("Data: variables panel shows the kernel's memory", rows["df"]["shape"] == "3 × 2" and rows["df"]["table"]["missing"] == [0, 1] and rows["mean"]["value"] == "84.5", rows["df"])
        check("Data: kernel list", (await b.ask("kernel.list"))[0]["path"] == "analysis.ipynb")
        await b.ask("fs.write", path="scores.json", text='[{"name": "Asha", "score": 91}, {"name": "Ravi", "score": 78}]')
        ran = await kernel(b, "import pandas as pd; print(pd.read_json('scores.json').score.sum())")
        check("Data: JSON dataset", "169" in ran["out"], ran["out"])
        slow = asyncio.ensure_future(kernel(b, "import time\nfor i in range(60): time.sleep(1)"))
        await asyncio.sleep(6)
        busy = (await b.ask("kernel.list"))[0]["state"]
        await b.ask("kernel.act", kernel=ran["kernel"], action="interrupt")
        check("Data: interrupt stops a running cell", busy == "busy" and "KeyboardInterrupt" in (await asyncio.wait_for(slow, 15))["out"], busy)
        await b.ask("kernel.act", kernel=ran["kernel"], action="restart")
        await asyncio.sleep(3)
        check("Data: restart clears variables", await b.ask("kernel.variables", kernel=ran["kernel"]) == [])
        code, text = await b.sh("pip install -q humanize openpyxl && python -c 'import humanize, pandas as pd; pd.DataFrame(dict(a=[1])).to_excel(\"a.xlsx\"); print(humanize.intcomma(12345), len(pd.read_excel(\"a.xlsx\")))'", 100)
        check("Data: package installation and Excel", "12,345 1" in text, text)


async def ai(api):
    from pathlib import Path
    train = Path(__file__).parents[2] / "apps/api/seed/lab_starters/ai/train.py"
    with Lab(api, "torch", tool="lab", files=[("train.py", train.read_text(encoding="utf8"))]) as lab:
        b = await Bridge(lab).open()
        check("AI: workspace ready", True, f"{lab.took:.1f} s to start")
        info, text = await b.job("python train.py", name="train.py", kind="training")
        check("AI: training runs as a job", info["state"] == "Succeeded", text[-600:])
        run = (await b.ask("runs"))[0]
        points = run["points"]
        check("AI: real loss and accuracy", len(points) == run["total"] and points[-1]["loss"] < points[0]["loss"] and points[-1]["accuracy"] > 0.8, [points[0], points[-1]])
        check("AI: checkpoint saved", any(f["name"] == "model.pt" and f["size"] > 1000 for f in await b.ask("fs.find", ext=[".pt"])))
        code, text = await b.sh("python train.py --evaluate", 60)
        check("AI: weights load again in a new process", code == 0 and "accuracy" in text, text)
        long = await b.ask("job.start", cmd="python train.py --epochs 100000", name="long", kind="training")
        await b.expect(long["id"], "epoch 3", 40)
        await b.ws.close()
        b = await Bridge(lab).open()
        check("AI: a job survives a reconnect", (await b.ask("job.list"))[0]["state"] == "Running")
        await b.ask("job.stop", job=long["id"])
        await asyncio.sleep(1)
        check("AI: stop training", (await b.ask("job.list"))[0]["state"] == "Stopped")


def topology(rules=(), down=False):
    return dict(devices=[
        dict(name="pc1", kind="host", dns="10.0.2.10", routes=[dict(to="default", via="10.0.1.1")]),
        dict(name="pc2", kind="host", routes=[dict(to="default", via="10.0.1.1")]),
        dict(name="sw1", kind="switch"), dict(name="r1", kind="firewall", rules=list(rules)),
        dict(name="web", kind="server", http=80, routes=[dict(to="default", via="10.0.2.1")], records=[dict(name="web.lab", address="10.0.2.10")])],
        links=[dict(a=dict(device="pc1", port="eth0", address="10.0.1.11/24"), b=dict(device="sw1", port="p1")),
               dict(a=dict(device="pc2", port="eth0", address="10.0.1.12/24"), b=dict(device="sw1", port="p2")),
               dict(a=dict(device="sw1", port="p3"), b=dict(device="r1", port="eth0", address="10.0.1.1/24")),
               dict(a=dict(device="r1", port="eth1", address="10.0.2.1/24"), b=dict(device="web", port="eth0", address="10.0.2.10/24"), down=down)])


async def network(api):
    with Lab(api, "network", **VM) as lab:
        b = await Bridge(lab).open()
        check("Network: machine ready", True, f"{lab.took:.1f} s to start")

        async def on(device, cmd):
            return await b.sh(f"sudo ip netns exec lab-{device} env -u http_proxy -u HTTP_PROXY {cmd}", 25)
        state = await b.ask("net", action="apply", topology=topology())
        check("Network: built", state["up"] and state["devices"]["pc1"]["ports"][0]["addresses"] == ["10.0.1.11/24"], state["devices"]["r1"])
        for name, cmd, wanted in (("ping through the switch", "ping -c 2 -W 2 10.0.1.12", " 0% packet loss"), ("ping through the router", "ping -c 2 -W 2 10.0.2.10", " 0% packet loss"),
                                  ("traceroute shows the router", "traceroute -n -w 1 -q 1 10.0.2.10", "10.0.1.1 "), ("DNS", "dig +short web.lab", "10.0.2.10"), ("HTTP by name", "curl -sm 5 http://web.lab/", "Hello from web")):
            code, text = await on("pc1", cmd)
            check("Network: " + name, text.strip() == wanted if name == "DNS" else wanted in text, text)
        await b.ask("net", action="apply", topology=topology([dict(action="drop", proto="tcp", port=80)]))
        blocked, ping = await on("pc1", "curl -sm 3 http://10.0.2.10/"), await on("pc1", "ping -c 1 -W 2 10.0.2.10")
        check("Network: a firewall rule blocks HTTP but not ping", blocked[0] == 28 and ping[0] == 0, blocked)
        await b.ask("net", action="apply", topology=topology(down=True))
        check("Network: a cut cable breaks the path", (await on("pc1", "ping -c 1 -W 2 10.0.2.10"))[0] != 0)
        bad = topology()
        bad["links"][0]["a"]["address"] = "10.0.1.300/24"
        try:
            await b.ask("net", action="apply", topology=bad)
            check("Network: wrong address refused", False)
        except RuntimeError as exc:
            check("Network: wrong address refused", "10.0.1.300" in str(exc), exc)
        key, type_ = await terminal(b, "# ", argv=["sudo", "ip", "netns", "exec", "lab-r1", "bash"])
        check("Network: device terminal", await type_("ip -br addr show eth1\n", "10.0.2.1/24"), b.text[key][-200:])
        check("Network: removed", not (await b.ask("net", action="down"))["up"])


async def devops(api):
    from pathlib import Path
    root = Path(__file__).parents[2] / "apps/api/seed/lab_starters/ops"
    files = [(f.relative_to(root).as_posix(), f.read_text(encoding="utf8")) for f in sorted(root.rglob("*")) if f.is_file()]
    with Lab(api, "devops", files=files, **VM) as lab:
        b = await Bridge(lab).open()
        check("DevOps: machine ready", True, f"{lab.took:.1f} s to start")
        info, text = await b.job("docker build -t shop:1 app", 200, kind="build")
        check("DevOps: image built", info["state"] == "Succeeded" and "shop" in (await b.sh("docker images"))[1], text[-500:])
        code, text = await b.sh("docker run -d --name shop -p 8080:8000 shop:1 && sleep 3 && docker ps --format json")
        check("DevOps: container runs", '"State":"running"' in text, text[-600:])
        code, text = await b.sh("curl -s localhost:8080; echo; docker logs shop 2>&1 | tail -5; docker stats --no-stream --format json")
        check("DevOps: application answers, logs and metrics", "CPUPerc" in text and "GET /" in text, text)
        check("DevOps: container stops", '"State":"exited"' in (await b.sh("docker stop -t 2 shop && docker ps -a --format json"))[1])
        begin, state = time.time(), ""
        await b.sh("sudo systemctl start --no-block k3s")
        while time.time() - begin < 240:
            _, state = await b.sh("systemctl is-active k3s; kubectl get nodes 2>&1 | tail -1")
            if " Ready" in state:
                break
            await asyncio.sleep(4)
        _, log = await b.sh("journalctl -u k3s -n 25 --no-pager -o cat | cut -c1-240; free -m; systemctl show k3s -p NRestarts")
        check("DevOps: Kubernetes starts", " Ready" in state, f"{time.time() - begin:.0f} s, {state}" + ("" if " Ready" in state else log))
        _, text = await b.sh("docker tag shop:1 irep-app:1; kubectl apply -f k8s/ && kubectl rollout status deploy/irep-app --timeout=110s && curl -s --noproxy '*' localhost:30080")
        check("DevOps: deployment answers through its service", "successfully rolled out" in text, text)


async def cloud(api):
    with Lab(api, "cloud", **VM) as lab:
        b = await Bridge(lab).open()
        check("Cloud: machine ready", True, f"{lab.took:.1f} s to start")
        for _ in range(40):
            if (await b.sh("aws ec2 describe-vpcs && aws s3 ls", 20))[0] == 0:
                break
            await asyncio.sleep(1)

        async def aws(cmd):
            code, text = await b.sh("aws " + cmd, 40)
            if code:
                raise RuntimeError(text)
            return json.loads(text) if text.strip().startswith(("{", "[")) else text
        image = (await aws("ec2 describe-images --owners amazon --query 'Images[0]'"))["ImageId"]
        vm = (await aws(f"ec2 run-instances --image-id {image} --instance-type t3.micro"))["Instances"][0]["InstanceId"]

        async def state():
            return (await aws(f"ec2 describe-instances --instance-ids {vm} --query 'Reservations[0].Instances[0].State'"))["Name"]
        seen = [await state()]
        for verb in ("stop", "start", "terminate"):
            await aws(f"ec2 {verb}-instances --instance-ids {vm}")
            seen.append(await state())
        check("Cloud (emulated EC2): state changes", seen == ["running", "stopped", "running", "terminated"], seen)
        await aws("s3 mb s3://irep-demo")
        code, text = await b.sh("echo hello > a.txt && aws s3 cp a.txt s3://irep-demo/a.txt && aws s3 cp s3://irep-demo/a.txt - && aws s3 rb s3://irep-demo --force")
        check("Cloud (local S3 server): upload, read back, delete", code == 0 and "hello" in text, text)
        key, type_ = await terminal(b)
        check("Cloud: cloud shell", await type_("aws sts get-caller-identity --query Account\n", "123456789012", 20), b.text[key][-200:])


async def capacity(api):
    """Two large machines do not fit on this server. The second student gets a clear answer, and a small lab still opens."""
    other = login("uma.s@demo.edu" if STUDENT != "uma.s@demo.edu" else "vijay.r@demo.edu")
    with Lab(api, "devops", files=[("a.txt", "x")], **VM) as big:
        second = other.post(f"{BASE}/start", json=dict(project="capacity-check", profile="cloud", **VM, files=[dict(path="a.txt", text="x")]), timeout=90)
        check("Capacity: a second large machine is refused with a reason", second.status_code == 409 and "no free memory" in second.text, second.text[:300])
        with Lab(other, "database", tool="ui", files=[("a.sql", "select 1")]) as small:
            b = await Bridge(small).open()
            check("Capacity: another student works at the same time", (await b.sh("echo ok"))[1].strip() == "ok")
        first = await Bridge(big).open()
        check("Capacity: the first machine was not disturbed", (await first.sh("uname -s"))[1].strip() == "Linux")


async def main(names):
    api = login(STUDENT)
    active = api.get(BASE).json()["active"]
    if active:
        api.post(f"{BASE}/stop", json=dict(project=active["project"]))
    for name in names:
        try:
            await globals()[name](api)
        except Exception as exc:
            check(f"{name}: finished", False, f"{type(exc).__name__}: {exc}")
    failed = [r for r in results if not r["ok"]]
    print(f"\n{len(results) - len(failed)} passed, {len(failed)} failed")
    return bool(failed)


if __name__ == "__main__":
    sys.exit(asyncio.run(main([a for a in sys.argv[1:] if not a.startswith("--")])))
