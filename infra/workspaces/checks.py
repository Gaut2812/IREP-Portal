"""End-to-end checks against the running workspace stack, through the portal API (never the manager directly).

    apps/api/venv/Scripts/python infra/workspaces/checks.py [core packages web ml isolation deep gpu limits load ...]

Each check prints PASS or FAIL with the real output. Uses the demo students, and deletes the projects it creates.
Student commands run with "docker exec" in the student's own container, with that container's own limits.
"""
import argparse
import concurrent.futures
import hashlib
import io
import json
import os
import re
import statistics
import subprocess
import sys
import time
import uuid
import zipfile

import httpx

API = os.environ.get("IREP_API", "http://localhost:8018/api/v1")
BASE = "/dev/labs/workspaces"
results = []


def login(identifier="priya.r@demo.edu", role="student"):
    r = httpx.post(API + "/auth/login", json=dict(role=role, identifier=identifier, password="password123"), timeout=30)
    r.raise_for_status()
    return httpx.Client(base_url=API, headers={"Authorization": "Bearer " + r.json()["access_token"]}, timeout=125)


def check(name, ok, evidence=""):
    text = str(evidence).strip()
    results.append(dict(check=name, ok=bool(ok), evidence=text[-1500:]))
    print(("PASS " if ok else "FAIL ") + name + ("\n     " + text[-900:].replace("\n", "\n     ") if text else ""), flush=True)
    return ok


class Lab:
    """One student's workspace, opened like the portal does it."""

    def __init__(self, api, profile="python", files=(), tool="code", machine="CPU Standard", project=None):
        self.api, self.project = api, project or "check-" + uuid.uuid4().hex[:12]
        self.options = dict(profile=profile, tool=tool, machine=machine)
        self.files = [dict(path=p, text=t) for p, t in files]

    def call(self, action, **data):
        return self.api.post(f"{BASE}/{action}", json=dict(project=self.project, **data))

    def start(self, **extra):
        began = time.monotonic()
        r = self.call("start", **{**self.options, "files": self.files, **extra})
        self.took = time.monotonic() - began
        if r.status_code != 200:
            raise RuntimeError(r.text)
        self.grant = r.json()
        self.session = self.grant["session"]["session"]
        self.box = "irep-ws-" + self.session
        return self

    @property
    def vm(self):
        return self.options["machine"] == "Virtual Machine"

    def sh(self, command, stdin="", timeout=90):
        shell = ["irep-exec"] if self.vm else ["bash", "-c"]  # irep-exec logs in to the guest.
        r = subprocess.run(["docker", "exec", "-i", self.box, *shell, command], input=stdin.encode(),
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout)
        return r.returncode, r.stdout.decode(errors="replace")

    def write(self, path, text):
        self.sh(f'mkdir -p "$(dirname {path})"; cat > {path}', text)

    def __enter__(self):
        return self.start()

    def __exit__(self, *_):
        self.call("delete")


def core(api):
    with Lab(api, files=[("main.py", 'print("HI")')]) as lab:
        def run(path, text, stdin="", args=""):
            lab.write(path, text)
            return lab.sh(f"irep-run {path} {args}", stdin)
        code, out = lab.sh("irep-run main.py")
        check("Basic Python print", code == 0 and out.startswith("HI"), out)
        code, out = run("sum.py", "print(21 * 2, 7 / 2, 2 ** 10)")
        check("Arithmetic", "42 3.5 1024" in out, out)
        code, out = run("ask.py", 'name = input("Name? ")\nprint("Hello", name)', "Kavya\n")
        check("Interactive input()", "Hello Kavya" in out, out)
        code, out = run("bad.py", 'print("x"')
        check("Syntax error", code == 1 and "SyntaxError" in out, out)
        code, out = run("args.py", "import sys; print(sys.argv[1:])", args='--epochs 5 "a b"')
        check("Command-line arguments", "['--epochs', '5', 'a b']" in out, out)
        lab.write("loop.py", "while True: pass")
        code, out = lab.sh("timeout -s TERM 2 irep-run loop.py; sleep .5; pgrep -fc 'python -u /workspace/loop.py'")
        check("Infinite loop can be stopped", out.strip().endswith("0"), out)
        lab.write("student-project/utils.py", 'def greet():\n    return "IREP Virtual Lab is working"\n')
        lab.write("student-project/data/sample.csv", "name,score\nKavya,81\nMira,93\n")
        code, out = run("student-project/main.py", "from utils import greet\n\nprint(greet())")
        check("Multi-file import from a nested folder", "IREP Virtual Lab is working" in out, out)
        lab.write("student-project/tools/__init__.py", "")
        lab.write("student-project/tools/base.py", "VALUE = 'relative import ok'")
        code, out = run("student-project/tools/run.py", "from .base import VALUE; print(VALUE)")
        check("Relative and package import", "relative import ok" in out, out)
        code, out = run("student-project/io.py", "import csv, pathlib; here = pathlib.Path(__file__).parent; rows = list(csv.DictReader(open(here/'data/sample.csv')))\n"
                        "(here/'outputs').mkdir(exist_ok=True); (here/'outputs/total.txt').write_text(str(sum(int(r['score']) for r in rows))); print(rows)")
        check("CSV reading and file writing", lab.sh("cat student-project/outputs/total.txt")[1] == "174", out)
        for path, text, want in [
            ("app.js", "console.log('node', 6 * 7)", "node 42"),
            ("app.ts", "const n: number = 42; console.log('ts', n)", "ts 42"),
            ("c/main.c", '#include <stdio.h>\nint main(void) { puts("c 42"); }', "c 42"),
            ("a.cpp", '#include <iostream>\nint main() { std::cout << "cpp " << 42; }', "cpp 42"),
            ("java/Main.java", 'public class Main { public static void main(String[] a) { System.out.println("java 42"); } }', "java 42"),
            ("q.sql", "create table if not exists t(a); insert into t values(42); select 'sql', a from t limit 1;", "42"),
            ("s.sh", 'echo "bash $((6 * 7))"', "bash 42"),
        ]:
            code, out = run(path, text)
            check("Run " + path, code == 0 and want in out, out)
        code, out = run("err.c", "int main(void) { return y; }")
        check("Compilation error is shown", code == 1 and "undeclared" in out, out)
        code, out = run("a.rb", "puts 1")
        check("Missing runtime is reported", code == 127 and "No runtime" in out, out)
        code, out = lab.sh("git init -q g && cd g && git status -s -b && pwd")
        check("git and nested directories", code == 0 and "/workspace/g" in out, out)
        lab.sh("rm bad.py")
        paths = {f["path"] for f in lab.call("snapshot").json()["files"]}
        check("File creation and deletion", "ask.py" in paths and "bad.py" not in paths, sorted(paths)[:8])
        big = lab.sh("head -c 40000000 /dev/urandom > student-project/outputs/big.bin; sha256sum < student-project/outputs/big.bin")[1]
        r = lab.call("export")
        with zipfile.ZipFile(io.BytesIO(r.content)) as z:
            same = hashlib.sha256(z.read("student-project/outputs/big.bin")).hexdigest() in big
            check("ZIP download with a 40 MB file", same and z.testzip() is None and not any(".venv" in n for n in z.namelist()),
                  f"{len(z.namelist())} entries, {len(r.content)} bytes")
        lab.call("stop")
        lab.start(resume=True, files=[])
        check("Files survive stop and a new container", lab.sh("irep-run main.py")[1].startswith("HI"), f"restart took {lab.took:.1f} s")


def packages(api):
    with Lab(api, files=[("requirements.txt", "humanize==4.9.0\n")]) as lab:
        code, out = lab.sh("pip install -r requirements.txt 2>&1 | tail -2 && python -c 'import humanize; print(humanize.intcomma(1234567), humanize.__file__)'")
        check("pip install from requirements.txt", "1,234,567" in out and "/workspace/.venv/" in out, out)
        code, out = lab.sh("pip install numpy 2>&1 | tail -1; python -c 'import numpy as np; a = np.array([10, 20, 30]); print(a.mean())'")
        check("pip install numpy", out.strip().endswith("20.0"), out)
        code, out = lab.sh("pip install no-such-package-irep-xyz 2>&1 | tail -2")
        check("Unknown package gives a proper error", "No matching distribution" in out, out)
        code, out = lab.sh("mkdir -p n && cd n && npm init -y >/dev/null && npm install left-pad 2>&1 | tail -3; node -e \"console.log(require('left-pad')('7',3,'0'))\"")
        check("npm install", out.strip().endswith("007"), out)
        lab.call("restart", **lab.options, files=[])
        lab.start(resume=True, files=[])
        code, out = lab.sh("python -c 'import humanize, numpy; print(humanize.__version__, numpy.__version__)'")
        check("Packages survive container recreation", code == 0 and "4.9.0" in out, out)
        code, out = lab.sh("python -m venv other && other/bin/python -c 'import sys; print(sys.prefix)'; IREP_PYTHON=/workspace/other/bin/python irep-run <(echo) 2>/dev/null; echo 'import sys; print(sys.prefix)' > p.py; IREP_PYTHON=/workspace/other/bin/python irep-run p.py")
        check("Second virtual environment and interpreter choice", out.count("/workspace/other") >= 2, out)


def preview(lab, port):
    r = lab.call("preview", session=lab.session, port=port)
    if r.status_code != 200:
        return r.status_code, r.text, {}
    origin, ticket = r.json()["origin"], r.json()["ticket"]
    host = origin.split("//")[1]
    portal = os.environ.get("IREP_PORTAL_ORIGIN", "http://localhost:3018")
    with httpx.Client(base_url="http://127.0.0.1:19842", trust_env=False, timeout=60) as gate:
        grant = gate.post("/__irep", headers={"Host": host, "Origin": portal}, data={"ticket": ticket})
        cookie = grant.headers["set-cookie"].split(";")[0]
        page = gate.get("/", headers={"Host": host, "Cookie": cookie})
        denied = gate.get("/", headers={"Host": host})
        return page.status_code, page.text, dict(denied=denied.status_code)


def web(api):
    def serve(lab, name, command, port, want, wait=45):
        lab.sh(f"nohup {command} > /tmp/app.log 2>&1 &")
        end = time.monotonic() + wait
        while True:
            status, text, extra = preview(lab, port)
            if status == 200 and want in text or time.monotonic() > end:
                break
            time.sleep(1)
        found = lab.call("status", session=lab.session).json().get("ports", [])
        check("Preview " + name, status == 200 and want in text and extra.get("denied") == 403 and port in found,
              f"HTTP {status}, ports {found}, without cookie {extra.get('denied')}\n{text[:160] if status == 200 else text + lab.sh('tail -5 /tmp/app.log')[1]}")
        lab.sh("fuser -k %d/tcp || pkill -f -- '%s'" % (port, command.split()[-1]))
        time.sleep(1)
    with Lab(api, "web") as lab:
        lab.write("site/index.html", "<h1>static ok</h1>")
        serve(lab, "HTML (Run button)", "irep-run site/index.html", 3000, "static ok")
        lab.write("srv.js", "require('express')().get('/', (q, r) => r.send('express ok')).listen(3000, '127.0.0.1')")
        serve(lab, "Node.js and Express", "node srv.js", 3000, "express ok")
        lab.write("fl.py", "from flask import Flask\napp = Flask(__name__)\n@app.get('/')\ndef home(): return 'flask ok'\napp.run(port=5000)")
        serve(lab, "Flask on its default loopback address", "python fl.py", 5000, "flask ok")
        lab.write("api.py", "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/')\ndef home(): return {'fastapi': 'ok'}")
        serve(lab, "FastAPI", "uvicorn --port 8000 api:app", 8000, '"fastapi":"ok"')
        lab.write("react/index.html", '<div id="root"></div><script type="module" src="/main.jsx"></script>')
        lab.write("react/main.jsx", "import { createRoot } from 'react-dom/client'; createRoot(document.getElementById('root')).render(<h1>react ok</h1>)")
        serve(lab, "React with Vite", "vite react", 5173, "main.jsx")
        lab.write("nx/app/page.js", "export default function Page() { return <h1>next ok</h1> }")
        lab.write("nx/app/layout.js", "export default function L({ children }) { return <html><body>{children}</body></html> }")
        code, out = lab.sh("cd nx && npm init -y >/dev/null && npm install --no-fund next react react-dom 2>&1 | tail -6")
        check("npm install in the web workspace", code == 0 and "added" in out, out)
        serve(lab, "Next.js", "npx --prefix nx next dev nx", 3000, "next ok", 80)



def ml(api):
    train = """
import numpy as np, pandas as pd, matplotlib.pyplot as plt, joblib, cv2
from sklearn.datasets import load_iris
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import train_test_split
data = load_iris(as_frame=True).frame
data.to_csv('data/iris.csv', index=False)
frame = pd.read_csv('data/iris.csv')
X, y = frame.drop(columns='target'), frame.target
a, b, c, d = train_test_split(X, y, random_state=0)
model = LogisticRegression(max_iter=500).fit(a, c)
print('accuracy', round(model.score(b, d), 3))
joblib.dump(model, 'models/iris.joblib')
plt.scatter(X.iloc[:, 0], X.iloc[:, 1], c=y); plt.savefig('outputs/plot.png')
print('image', cv2.imread('outputs/plot.png').shape)
"""
    with Lab(api, "notebook", files=[("train.py", train), ("predict.py",
             "import joblib, pandas as pd\nm = joblib.load('models/iris.joblib')\nprint('prediction', m.predict(pd.DataFrame([[5.1,3.5,1.4,0.2]], columns=m.feature_names_in_)))")]) as lab:
        lab.sh("mkdir -p data models outputs")
        code, out = lab.sh("irep-run train.py")
        check("scikit-learn training, CSV, chart and OpenCV image", re.search(r"accuracy (0\.9|1\.0)", out) and "image (480, 640, 3)" in out, out)
        lab.call("stop")
        lab.start(resume=True, files=[])
        code, out = lab.sh("ls -l models outputs; irep-run predict.py")
        check("Saved model reloads after restart and predicts", "prediction [0]" in out, out)
        lab.write("st.py", "import streamlit as st\nst.write('streamlit ok')")
        lab.sh("nohup streamlit run st.py --server.headless true --server.port 8501 > /tmp/app.log 2>&1 &")
        time.sleep(8)
        status, text, _ = preview(lab, 8501)
        check("Preview Streamlit", status == 200 and "streamlit" in text.lower(), f"HTTP {status} {text[:120]}")


TORCH = """
import torch
device = 'cuda' if torch.cuda.is_available() else 'cpu'
print('cuda', torch.cuda.is_available(), torch.cuda.get_device_name(0) if device == 'cuda' else '')
torch.manual_seed(0)
x = torch.linspace(-1, 1, 256, device=device).unsqueeze(1); y = x ** 2
net = torch.nn.Sequential(torch.nn.Linear(1, 32), torch.nn.Tanh(), torch.nn.Linear(32, 1)).to(device)
opt = torch.optim.Adam(net.parameters(), 0.02)
for step in range(400):
    loss = ((net(x) - y) ** 2).mean(); opt.zero_grad(); loss.backward(); opt.step()
torch.save(net.state_dict(), 'model.pt'); net.load_state_dict(torch.load('model.pt'))
print('loss', loss.item(), 'f(0.5)', net(torch.tensor([[0.5]], device=device)).item())
"""


def deep(api):
    with Lab(api, "torch", files=[("t.py", TORCH)]) as lab:
        code, out = lab.sh("irep-run t.py")
        value = re.search(r"f\(0\.5\) ([\d.]+)", out)
        check("PyTorch training, saving and inference on CPU", value and abs(float(value[1]) - .25) < .05 and "cuda False" in out, out)
        lab.write("hf.py", "from transformers import BertConfig, BertForSequenceClassification\nimport torch\nm = BertForSequenceClassification(BertConfig(hidden_size=32, num_hidden_layers=1, num_attention_heads=2, intermediate_size=64))\nprint('transformers', m(torch.tensor([[1, 2, 3]])).logits.shape)")
        code, out = lab.sh("irep-run hf.py")
        check("Hugging Face Transformers model runs", "torch.Size([1, 2])" in out, out)
    with Lab(api, "tensorflow", files=[("t.py", "import numpy as np, tensorflow as tf\ntf.random.set_seed(0)\nx = np.linspace(-1, 1, 200)[:, None]\nm = tf.keras.Sequential([tf.keras.Input((1,)), tf.keras.layers.Dense(1)])\nm.compile(tf.keras.optimizers.Adam(.1), 'mse'); m.fit(x, 3 * x + 1, epochs=30, verbose=0)\nm.save('m.keras'); print('prediction', tf.keras.models.load_model('m.keras').predict(np.array([[2.0]]), verbose=0))")]) as lab:
        code, out = lab.sh("irep-run t.py")
        value = re.search(r"prediction \[\[([\d.]+)", out)
        check("TensorFlow training, saving and inference", value and abs(float(value[1]) - 7) < .3, out)


def gpu(api):
    with Lab(api, "torch", files=[("t.py", TORCH)], machine="GPU Standard") as lab:
        code, out = lab.sh("irep-run t.py; nvidia-smi --query-gpu=name,memory.used,memory.total --format=csv,noheader")
        value = re.search(r"f\(0\.5\) ([\d.]+)", out)
        check("PyTorch training on the GPU", value and "cuda True" in out, out)
        other = login("learner.harbour@demo.invalid")
        try:
            Lab(other, "torch", machine="GPU Standard").start()
            check("One student at a time on the GPU", False)
        except RuntimeError as exc:
            check("One student at a time on the GPU", "in use" in str(exc), exc)
        with Lab(other, "python") as cpu:
            check("A CPU workspace cannot see the GPU", cpu.sh("ls /dev/nvidia* /dev/dxg; command -v nvidia-smi")[0] != 0)


def isolation(api):
    other, admin = login("learner.harbour@demo.invalid"), login("staff@irep.demo", "admin")
    trainer = login("arun.k@demo.edu", "trainer")
    with Lab(api, files=[("secret.txt", "first student")]) as one, Lab(other, project=one.project, files=[("mine.txt", "second")]) as two:
        check("Two students run at the same time", one.box != two.box, f"{one.took:.1f} s and {two.took:.1f} s to start")
        check("Same project id, separate files", two.sh("ls")[1].split() == ["mine.txt"], two.sh("ls -A")[1])
        ip = one.sh("hostname -i")[1].strip()
        check("No network path to another workspace", two.sh(f"timeout 4 bash -c '</dev/tcp/{ip}/8888'")[0] != 0, f"target {ip}")
        r = two.call("status", session=one.session)
        check("Another student's session is refused", r.status_code == 409, r.text)
        one.sh("nohup sleep 98765 >/dev/null 2>&1 &")
        find = "cat /proc/[0-9]*/cmdline | tr '\\0' ' ' | grep -c 'sleep [9]8765'"
        check("Processes are private", (one.sh(find)[1].strip(), two.sh(find)[1].strip()) == ("1", "0"), two.sh("ps -eo user,args | head -5")[1])
        host = one.grant["origin"].split("//")[1]
        with httpx.Client(base_url="http://127.0.0.1:19842", trust_env=False) as gate:
            head = {"Host": host}
            check("Editor and terminal refuse a request without the cookie", gate.get("/", headers=head).status_code == 403)
            ws = {**head, "Origin": one.grant["origin"], "Connection": "Upgrade", "Upgrade": "websocket",
                  "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ=="}
            check("Terminal WebSocket refuses a request without the cookie", gate.get("/", headers=ws).status_code == 403)
            form = {"ticket": one.grant["ticket"]}
            check("Ticket refused from a foreign origin", gate.post("/__irep", headers={**head, "Origin": "http://evil.example"}, data=form).status_code == 403)
            good = {**head, "Origin": os.environ.get("IREP_PORTAL_ORIGIN", "http://localhost:3018")}
            first, again = (gate.post("/__irep", headers=good, data=form).status_code for _ in range(2))
            check("Ticket works exactly once", (first, again) == (303, 403), (first, again))
        for name, r, want in [
            ("no token", httpx.post(API + BASE + "/start", json={"project": "x"}), 401),
            ("trainer role", trainer.post(BASE + "/start", json={"project": "x"}), 403),
            ("student on the admin report", api.get(BASE + "/admin"), 403),
            ("manager without key", httpx.post("http://127.0.0.1:19841/", json={"action": "overview"}), 403),
        ]:
            check("Refused: " + name, r.status_code == want, r.status_code)
        info = json.loads(subprocess.check_output(["docker", "inspect", one.box]))[0]
        h = info["HostConfig"]
        check("Container is unprivileged and locked down", not h["Privileged"] and h["CapDrop"] == ["ALL"] and h["ReadonlyRootfs"]
              and "no-new-privileges:true" in h["SecurityOpt"] and info["Config"]["User"] == "1000:1000" and not h["PortBindings"]
              and all(m["Type"] == "volume" for m in info["Mounts"]),
              [m["Destination"] + "=" + m["Type"] for m in info["Mounts"]])
        code, out = one.sh("id -u; ls /var/run/docker.sock; touch /etc/x; grep CapEff /proc/self/status; env | grep -iE 'KEY|SECRET|DATABASE|PASSWORD' | grep -v ^GPG_KEY=")  # GPG_KEY: public id of the Python release signer
        check("No root, Docker socket, host write or secrets", out.startswith("1000") and "No such file" in out and "Read-only" in out
              and "0000000000000000" in out and "KEY=" not in out, out)
        code, out = one.sh("curl -sS -m 6 https://example.com 2>&1; curl -sS -m 4 --noproxy '*' https://1.1.1.1 2>&1; curl -sS -m 4 http://host.docker.internal:8018/health 2>&1; "
                           "curl -s -o /dev/null -w '%{http_code}' -m 10 https://pypi.org/simple/six/")
        check("Network: only approved hosts are reachable", "403" in out and out.endswith("200") and "healthy" not in out, out)
        code, out = one.sh("curl -sS -m 5 -x http://irep-lab-egress:3128 -p http://irep-lab-gateway:19842/health 2>&1; curl -sS -m 5 http://irep-workspaces-manager-1:19841/health 2>&1")
        check("The proxy does not lead to internal services", "OK" not in out, out)
        code, out = one.sh("python - <<'E'\nx = []\nwhile True: x.append(bytearray(50_000_000))\nE\necho code=$?")
        check("Memory limit", "code=137" in out and one.sh("echo alive")[1] == "alive\n", out)
        code, out = one.sh("python - <<'E'\nimport subprocess\np = []\ntry:\n    while len(p) < 3000: p.append(subprocess.Popen(['sleep', '20']))\nexcept OSError as e: print('stopped at', len(p), e)\nfor q in p: q.kill()\nE")
        check("Process limit", "stopped at" in out, out)
        code, out = one.sh("cat /sys/fs/cgroup/cpu.max; ulimit -f; cat /sys/fs/cgroup/memory.max")
        check("CPU, memory and file-size limits are set", out.split()[0] == "200000" and str(2 * 2**30) in out, out)
        report = admin.get(BASE + "/admin").json()
        check("Admin sees both sessions", report["used"] == 2 and len(report["sessions"]) == 2, report["used"])
        admin.post(f"{BASE}/admin/{one.session}/stop")
        r = one.call("status", session=one.session)
        check("Admin can stop a session, the student sees why", r.status_code == 409 and "Admin stopped" in r.text, r.text)
        left = subprocess.check_output(["docker", "ps", "-aq", "--filter", "name=" + one.box]) + subprocess.check_output(
            ["docker", "network", "ls", "-q", "--filter", "name=" + one.box])
        check("Stopped container and network are removed", not left)
        check("The other student keeps working", two.sh("echo ok")[1] == "ok\n")


def percentile(values, q):
    return sorted(values)[min(len(values) - 1, int(len(values) * q))]


def commands(lab, rows):
    """Run each command for real. The expected text must be in its output."""
    for name, command, expected in rows:
        code, out = lab.sh("cd /workspace; " + command, timeout=280)
        check(name, code == 0 and re.search(expected, out, re.S), f"$ {command}\n{out}")


def linux(api):
    with Lab(api, "linux", machine="Virtual Machine", files=[("lab.sh", '#!/bin/bash\necho "IREP Linux Lab is working"\n')]) as lab:
        print(f"     started in {lab.took:.1f} s")
        commands(lab, [
            ("Real Ubuntu machine with its own kernel and systemd", ". /etc/os-release; echo $PRETTY_NAME; uname -r; ps -p 1 -o comm=; systemctl is-system-running; systemctl --failed --no-legend", r"Ubuntu 24.04.*generic.*systemd\s+running"),
            ("Files and folders", 'mkdir -p project && cd project && pwd && touch main.py && echo "Hello Linux" && cat main.py && ls -la', r"/workspace/project.*Hello Linux.*main.py"),
            ("Permissions and ownership", "cd project; chmod 755 main.py; stat -c '%a %U' main.py; sudo chown root:root main.py; stat -c '%a %U' main.py; sudo chown lab:lab main.py", r"755 lab\s+755 root"),
            ("Permission is enforced", "sudo install -m 600 /dev/null /root/secret; cat /root/secret 2>&1; echo code=$?", r"Permission denied.*code=1"),
            ("Processes", "whoami; ps aux | head -3; top -bn1 | head -5; sleep 100 & kill $!; echo killed", r"lab.*USER.*load average.*killed"),
            ("Storage, memory and network", "df -h /; free -m; ip addr show eth0; curl --version | head -1", r"/dev/(?:root|vda).*Mem:.*inet 10\..*curl 8"),
            ("Shell script", "chmod +x lab.sh && ./lab.sh", r"IREP Linux Lab is working"),
            ("Users and groups", "sudo useradd -m asha; sudo groupadd -f devs; sudo usermod -aG devs asha; id asha; echo 'asha:Secret-91' | sudo chpasswd; sudo -u asha whoami; sudo userdel -r asha 2>/dev/null; id asha 2>&1 || true", r"devs.*asha.*no such user"),
            ("Install a package with apt", "sudo apt-get update -qq 2>&1 | tail -3; sudo apt-get install -y -qq cowsay >/dev/null 2>&1; dpkg -s cowsay | grep Status; /usr/games/cowsay IREP", r"install ok installed.*IREP"),
            ("Create and control a systemd service", "printf '[Service]\\nExecStart=/usr/bin/python3 -m http.server 8099 -d /workspace\\n[Install]\\nWantedBy=multi-user.target\\n' | sudo tee /etc/systemd/system/site.service >/dev/null; sudo systemctl daemon-reload; sudo systemctl enable --now site 2>&1; sleep 1; systemctl is-active site; curl -s --noproxy '*' localhost:8099/lab.sh | tail -1", r"active.*IREP Linux Lab"),
            ("Logs", "logger -t irep-check hello-journal; sleep 1; journalctl -t irep-check -n 1 --no-pager; sudo grep -c hello-journal /var/log/syslog", r"hello-journal.*1"),
            ("Scheduled task", "(crontab -l 2>/dev/null; echo '* * * * * date >> /workspace/cron.txt') | crontab -; crontab -l; for i in $(seq 65); do [ -s cron.txt ] && break; sleep 1; done; cat cron.txt; crontab -r", r"cron.txt.*20\d\d"),
            ("SSH client and server", "[ -e ~/.ssh/id_ed25519 ] || ssh-keygen -q -t ed25519 -N '' -f ~/.ssh/id_ed25519; cat ~/.ssh/id_ed25519.pub >> ~/.ssh/authorized_keys; ssh -o StrictHostKeyChecking=no localhost 'echo over ssh as $(whoami)' 2>/dev/null", r"over ssh as lab"),
            ("Firewall", "sudo ufw allow 22/tcp >/dev/null; sudo ufw allow 8888/tcp >/dev/null; sudo ufw allow 10000:50000/tcp >/dev/null; sudo ufw --force enable; sudo ufw status | head -8; sudo ufw --force disable", r"Status: active.*22/tcp"),
        ])
        first = lab.box
        lab.call("stop")
        lab.start()
        _, out = lab.sh("cat /workspace/project/main.py; ls /workspace; dpkg -s cowsay | grep Status; systemctl is-active site; cat /proc/uptime")
        check("Files, packages and services survive stop and start", "lab.sh" in out and "installed" in out and "active" in out and lab.box != first,
              f"restarted in {lab.took:.1f} s\n{out}")
        r = lab.call("snapshot")
        check("Project files reach the portal", any(f["path"] == "lab.sh" and "IREP Linux" in f["text"] for f in r.json().get("files") or []), r.text[:300])


def network(api):
    with Lab(api, "network", machine="Virtual Machine") as lab:
        print(f"     started in {lab.took:.1f} s")
        serve = ("for i in 1 2; do irep-net run web$i sh -c 'mkdir -p /tmp/$0; echo hello from $0 > /tmp/$0/index.html; cd /tmp/$0; "
                 "nohup python3 -m http.server 80 >/dev/null 2>&1 &' web$i; done; for i in 1 2; do for n in $(seq 20); do irep-net run client curl -s -o /dev/null http://web$i.lab && break; sleep .5; done; done; ")
        commands(lab, [
            ("Tools are installed", "for t in ping curl wget dig nslookup traceroute ip ss nginx haproxy tcpdump nmap iperf3 openssl; do sudo which $t || exit 1; done", r"openssl"),
            ("Virtual network with routed subnets", "irep-net up; irep-net status; irep-net run client ip route", r"client.*10.10.1.10.*lb.*10.10.2.20.*default via 10.10.1.1"),
            ("Ping and traceroute cross the router", "irep-net run client ping -c 2 10.10.2.11; irep-net run client traceroute -n 10.10.2.11", r" 0% packet loss.*1  10.10.1.1.*2  10.10.2.11"),
            ("DNS server answers dig and nslookup", "irep-net run client dig +short web1.lab; irep-net run client nslookup web2.lab", r"10.10.2.11.*Address: 10.10.2.12"),
            ("Client and server over TCP, by name", serve + "irep-net run client curl -s http://web1.lab; irep-net run web1 ss -ltn", r"hello from web1.*:80 "),
            ("UDP client and server", "irep-net run web1 sh -c 'timeout 4 nc -u -l 5353 > /tmp/udp & sleep 1'; echo datagram | irep-net run client nc -u -w1 web1.lab 5353; cat /tmp/udp", r"datagram"),
            ("Load balancer shares requests", "printf 'defaults\n mode http\n timeout connect 2s\n timeout client 5s\n timeout server 5s\nfrontend f\n bind :80\n default_backend b\nbackend b\n balance roundrobin\n server a 10.10.2.11:80 check\n server b 10.10.2.12:80 check\n' > lb.cfg; irep-net run lb haproxy -D -f /workspace/lb.cfg; sleep 1; for i in 1 2 3 4; do irep-net run client curl -s http://lb.lab; done | sort | uniq -c", r"2 hello from web1\s+2 hello from web2"),
            ("Reverse proxy with HTTPS", "openssl req -x509 -newkey rsa:2048 -nodes -days 7 -subj /CN=lb.lab -keyout k.pem -out c.pem 2>/dev/null; printf 'pid /tmp/ng.pid; events {} http { access_log off; server { listen 443 ssl; ssl_certificate /workspace/c.pem; ssl_certificate_key /workspace/k.pem; location / { proxy_pass http://10.10.2.12; } } }' > ng.conf; irep-net run lb nginx -c /workspace/ng.conf >/dev/null 2>&1; sleep 1; irep-net run client curl -sv --cacert c.pem https://lb.lab 2>&1 | grep -E 'SSL connection|hello'", r"TLSv1.3.*hello from web2"),
            ("Firewall blocks one port on the router", "irep-net run router iptables -A FORWARD -p tcp -d 10.10.2.11 --dport 80 -j DROP; irep-net run client curl -s -m 2 http://web1.lab; echo code=$?; irep-net run client curl -s http://web2.lab; irep-net run router iptables -L FORWARD -v -n | tail -1; irep-net run router iptables -F", r"code=28\s+hello from web2.*DROP"),
            ("Packet capture", "sudo ip netns exec router timeout 3 tcpdump -n -i eth0 -c 2 icmp 2>/dev/null & sleep 1; irep-net run client ping -c 1 web1.lab >/dev/null; wait", r"echo request.*echo reply"),
            ("HTTP to an approved Internet site", "curl -sI https://example.com | head -1; curl -sI http://example.com | head -1; dig +short example.com | head -1", r"200.*200.*\d+\.\d+"),
            ("Other Internet sites are blocked", "curl -sS -m 5 https://www.wikipedia.org 2>&1; dig +time=2 +tries=1 www.wikipedia.org | grep status; curl -sS -m 3 --noproxy '*' http://1.1.1.1 2>&1; true", r"403.*(REFUSED|SERVFAIL).*(timed out|Couldn't connect|Failed to connect)"),
            ("The network can be removed", "irep-net down; ip netns list | wc -l", r"removed.*0"),
        ])


COMPOSE = """services:
  web:
    build: .
    ports: ["8000:8000"]
    environment: { REDIS: cache }
    depends_on: [cache]
  cache:
    image: redis:7-alpine
"""
SITE = """import os, socket
from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        with socket.create_connection((os.environ.get("REDIS", "localhost"), 6379), 2) as s:
            s.sendall(b"INCR hits\\r\\n")
            hits = s.recv(64).decode().strip(":\\r\\n")
        self.send_response(200); self.end_headers(); self.wfile.write(f"IREP DevOps visit {hits}\\n".encode())
    def log_message(self, *a): print("GET", self.path, flush=True)
HTTPServer(("", 8000), H).serve_forever()
"""
DEPLOY = """apiVersion: apps/v1
kind: Deployment
metadata: { name: hello }
spec:
  replicas: 2
  selector: { matchLabels: { app: hello } }
  template:
    metadata: { labels: { app: hello } }
    spec:
      containers:
        - { name: hello, image: "irep-hello:1", imagePullPolicy: Never, ports: [{ containerPort: 8000 }] }
---
apiVersion: v1
kind: Service
metadata: { name: hello }
spec: { type: NodePort, selector: { app: hello }, ports: [{ port: 8000, nodePort: 30080 }] }
"""
PIPELINE = """name: ci
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: echo "2 + 2 = $((2 + 2))"
      - run: node -e "console.log('node', process.version)"
"""
MAIN_TF = """terraform {
  required_providers { local = { source = "hashicorp/local" } }
}
resource "local_file" "note" {
  filename = "${path.module}/note.txt"
  content  = "made by terraform"
}
"""
PLAY = """- hosts: localhost
  connection: local
  become: true
  tasks:
    - ansible.builtin.copy: { dest: /etc/irep-motd, content: "configured by ansible\\n" }
    - ansible.builtin.service: { name: nginx, state: started }
"""


def devops(api):
    files = [("app/Dockerfile", "FROM python:3.12-alpine\nRUN pip install --no-cache-dir six\nCOPY app.py .\nCMD [\"python\", \"app.py\"]\n"),
             ("app/app.py", SITE), ("app/compose.yaml", COMPOSE), ("k8s/hello.yaml", DEPLOY), ("tf/main.tf", MAIN_TF), ("play.yml", PLAY),
             ("hello/Dockerfile", 'FROM python:3.12-alpine\nRUN echo "hello from kubernetes" > index.html\nCMD ["python", "-m", "http.server", "8000"]\n'),
             ("ci/.github/workflows/ci.yml", PIPELINE)]
    with Lab(api, "devops", machine="Virtual Machine", files=files) as lab:
        print(f"     started in {lab.took:.1f} s")
        commands(lab, [
            ("Tool versions", "git --version; docker --version; docker compose version; kubectl version --client; terraform version; tofu version; ansible --version | head -1; gh --version | head -1; act --version; nginx -v 2>&1",
             r"git version.*Docker version.*Compose version.*Client Version.*Terraform v.*OpenTofu v.*ansible.*gh version.*act version.*nginx"),
            ("Docker belongs to this machine only", "docker info --format '{{.Name}} {{.KernelVersion}} containers={{.Containers}}'; uname -r", r"irep-lab .*generic containers=0"),
            ("Run a container", "docker run --rm hello-world | head -3", r"Hello from Docker"),
            ("Build an image, with a package from PyPI", "cd app; docker build -q -t irep-app . && docker image ls irep-app", r"sha256:.*irep-app"),
            ("Docker Compose with two services", "cd app; docker compose up -d --quiet-pull 2>&1 | tail -3; sleep 3; curl -s --noproxy '*' localhost:8000; curl -s --noproxy '*' localhost:8000; docker compose ps --format '{{.Service}} {{.State}}'; docker compose logs web | tail -1", r"visit 1\s+IREP DevOps visit 2.*running.*GET /"),
        ])
        status, text, extra = preview(lab, 8000)
        check("The deployed application opens in the portal preview", status == 200 and "IREP DevOps visit" in text and extra["denied"] == 403, f"{status} {text} {extra}")
        commands(lab, [
            ("Compose removes everything", "cd app; docker compose down 2>&1 | tail -2; docker ps -q | wc -l", r"\b0\s*$"),
            ("Kubernetes starts", "sudo systemctl start k3s; for i in $(seq 60); do kubectl get nodes 2>/dev/null | grep -q ' Ready' && break; sleep 2; done; kubectl get nodes", r" Ready "),
            ("Kubernetes deployment and service", "docker build -q -t irep-hello:1 hello; kubectl apply -f k8s/hello.yaml; kubectl rollout status deploy/hello --timeout=150s; kubectl get pods -o wide; sleep 1; curl -s --noproxy '*' -m 5 localhost:30080", r"successfully rolled out.*hello from kubernetes"),
            ("Kubernetes scaling, logs and self-healing", "kubectl scale deploy/hello --replicas=3; kubectl rollout status deploy/hello --timeout=60s; kubectl logs -l app=hello --tail=20 | grep GET; kubectl delete $(kubectl get pod -l app=hello -o name | head -1); kubectl rollout status deploy/hello --timeout=60s; kubectl get deploy hello; kubectl delete -f k8s/hello.yaml", r"GET /.*3/3.*deleted"),
            ("Terraform init, validate, apply, destroy", "cd tf; terraform init -no-color | tail -8 | head -2; terraform validate -no-color; terraform apply -auto-approve -no-color | tail -1; cat note.txt; echo; terraform destroy -auto-approve -no-color | tail -1", r"configuration is valid.*1 added.*made by terraform.*1 destroyed"),
            ("OpenTofu validate", "mkdir -p tofu; cp tf/main.tf tofu; cd tofu; tofu init -no-color | tail -3 | head -1; tofu validate -no-color", r"configuration is valid"),
            ("Ansible playbook changes the system", "ansible-playbook play.yml 2>&1 | tail -3; cat /etc/irep-motd; systemctl is-active nginx; curl -s --noproxy '*' localhost | grep -o 'Welcome to nginx' | head -1", r"changed=2.*failed=0.*configured by ansible.*active.*Welcome"),
            ("Git branches and merge", "git config --global user.name Lab; git config --global user.email lab@example.com; git init -q -b main r; cd r; echo 1 > a; git add a; git commit -qm one; git switch -qc feature; echo 2 >> a; git commit -qam two; git switch -q main; git merge --no-ff -m merge feature; git log --oneline --graph", r"two"),
            ("Clone from GitHub", "git clone -q --depth 1 https://github.com/octocat/Hello-World hw; git -C hw log --oneline | head -1", r"[0-9a-f]{7} "),
            ("GitHub Actions workflow runs locally with act", "cd ci; git init -q; act push --pull=false 2>&1 | grep -E '\| |Job'", r"2 \+ 2 = 4.*node v.*Job succeeded"),
        ])


def monitoring(api):
    """Jenkins, Prometheus and Grafana, as the starter project of the DevOps lab runs them."""
    folder = os.path.join(os.path.dirname(__file__), "../../apps/api/seed/lab_starters/ops")
    files = [(os.path.relpath(os.path.join(base, name), folder).replace(os.sep, "/"), open(os.path.join(base, name), encoding="utf8").read())
             for base, _, names in os.walk(folder) for name in names]
    with Lab(api, "devops", machine="Virtual Machine", files=files) as lab:
        commands(lab, [
            ("Prometheus and Grafana collect real metrics", "docker compose --profile monitoring up -d --quiet-pull 2>&1 | tail -4; for i in $(seq 60); do curl -s --noproxy '*' 'localhost:9090/api/v1/query?query=up' | grep -q '\"1\"' && curl -sf --noproxy '*' localhost:3000/api/health >/dev/null && break; sleep 2; done; curl -s --noproxy '*' 'localhost:9090/api/v1/query?query=up'; curl -s --noproxy '*' localhost:3000/api/health; curl -s --noproxy '*' localhost:3000/api/datasources/uid/prometheus/health", r'"success".*"1".*"database": ?"ok".*OK'),
            ("Jenkins builds a job", "docker compose --profile monitoring down 2>&1 | tail -1; docker compose --profile jenkins up -d --quiet-pull 2>&1 | tail -3; for i in $(seq 90); do curl -sf --noproxy '*' localhost:8080/job/demo/lastBuild/api/json | grep -q '\"result\":\"SUCCESS\"' && break; sleep 2; done; curl -s --noproxy '*' localhost:8080/job/demo/lastBuild/consoleText | tail -8", r"Finished: SUCCESS"),
        ])


CLOUD_TF = """terraform {
  required_providers { aws = { source = "hashicorp/aws", version = "~> 6.0" } }
}
provider "aws" { s3_use_path_style = true }
resource "aws_vpc" "lab" { cidr_block = "10.20.0.0/16" }
resource "aws_subnet" "web" {
  vpc_id     = aws_vpc.lab.id
  cidr_block = "10.20.1.0/24"
}
resource "aws_security_group" "web" {
  name   = "web"
  vpc_id = aws_vpc.lab.id
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_instance" "web" {
  ami                    = "ami-12c6146b"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.web.id
  vpc_security_group_ids = [aws_security_group.web.id]
}
resource "aws_s3_bucket" "site" { bucket = "irep-tf-site" }
output "instance" { value = aws_instance.web.id }
"""


def cloud(api):
    files = [("tf/main.tf", CLOUD_TF), ("fn/app.py", "def handler(event, context):\n    return {'sum': event['a'] + event['b']}\n")]
    with Lab(api, "cloud", machine="Virtual Machine", files=files) as lab:
        print(f"     started in {lab.took:.1f} s")
        commands(lab, [
            ("Command-line tools", "aws --version; az version -o tsv; gcloud --version 2>/dev/null | head -1; oci --version; terraform version | head -1; tofu version | head -1; ansible --version | head -1; git --version; ssh -V 2>&1", r"aws-cli/2.*2\.94.*Google Cloud SDK.*3\.99.*Terraform.*OpenTofu.*ansible.*git.*OpenSSH"),
            ("Emulated and real services are told apart", "irep-cloud", r"EMULATED by Moto.*REAL S3 server.*EMULATED by Azurite.*Real cloud accounts: none"),
            ("AWS object storage", "echo data > f.txt; aws s3 mb s3://irep-bucket; aws s3 cp f.txt s3://irep-bucket/a/f.txt --no-progress; aws s3 ls s3://irep-bucket --recursive; aws s3 cp s3://irep-bucket/a/f.txt - ; aws s3 presign s3://irep-bucket/a/f.txt | xargs curl -s --noproxy '*'", r"make_bucket.*upload.*a/f.txt.*data\s+data"),
            ("AWS network, firewall and computer (emulated)", "v=$(aws ec2 create-vpc --cidr-block 10.9.0.0/16 --query Vpc.VpcId --output text); s=$(aws ec2 create-subnet --vpc-id $v --cidr-block 10.9.1.0/24 --query Subnet.SubnetId --output text); g=$(aws ec2 create-security-group --group-name w --description w --vpc-id $v --query GroupId --output text); aws ec2 authorize-security-group-ingress --group-id $g --protocol tcp --port 22 --cidr 10.0.0.0/8 --query Return; i=$(aws ec2 run-instances --image-id ami-12c6146b --instance-type t3.micro --subnet-id $s --security-group-ids $g --query 'Instances[0].InstanceId' --output text); aws ec2 describe-instances --instance-ids $i --query 'Reservations[].Instances[].[InstanceId,State.Name,PrivateIpAddress]' --output text; aws ec2 terminate-instances --instance-ids $i --query 'TerminatingInstances[].CurrentState.Name' --output text", r"i-\w+\s+running\s+10\.9\.1\..*(shutting-down|terminated)"),
            ("AWS users and policies (emulated)", "aws iam create-user --user-name asha --query User.Arn; aws iam attach-user-policy --user-name asha --policy-arn arn:aws:iam::aws:policy/ReadOnlyAccess; aws iam list-attached-user-policies --user-name asha --query 'AttachedPolicies[].PolicyName'", r"user/asha\"\s+\[\s+\"ReadOnlyAccess\""),
            ("AWS database (DynamoDB, emulated)", "aws dynamodb create-table --table-name t --key-schema AttributeName=id,KeyType=HASH --attribute-definitions AttributeName=id,AttributeType=S --billing-mode PAY_PER_REQUEST --query TableDescription.TableStatus; aws dynamodb put-item --table-name t --item '{\"id\":{\"S\":\"1\"},\"n\":{\"S\":\"Kavya\"}}'; aws dynamodb get-item --table-name t --key '{\"id\":{\"S\":\"1\"}}' --query Item.n.S", r"ACTIVE.*Kavya"),
            ("AWS load balancer and alarm (emulated)", "s=$(aws ec2 describe-subnets --query 'Subnets[:2].SubnetId' --output text); aws elbv2 create-load-balancer --name lb --subnets $s --query 'LoadBalancers[0].State.Code'; aws cloudwatch put-metric-alarm --alarm-name cpu --metric-name CPUUtilization --namespace AWS/EC2 --statistic Average --period 300 --threshold 80 --comparison-operator GreaterThanThreshold --evaluation-periods 1; aws cloudwatch describe-alarms --query 'MetricAlarms[].AlarmName'", r"(active|provisioning).*cpu"),
            ("AWS Lambda runs the student's code in a container", "cd fn; zip -q ../fn.zip app.py; cd ..; aws iam create-role --role-name fn --assume-role-policy-document '{\"Version\":\"2012-10-17\",\"Statement\":[]}' --query Role.RoleName; aws lambda create-function --function-name add --runtime python3.12 --handler app.handler --role arn:aws:iam::123456789012:role/fn --zip-file fileb://fn.zip --query FunctionName; aws lambda invoke --function-name add --cli-binary-format raw-in-base64-out --payload '{\"a\":2,\"b\":40}' --cli-read-timeout 250 out.json; cat out.json", r'"sum": ?42'),
            ("Terraform creates and destroys cloud resources", "cd tf; terraform init -no-color | grep -i initialized; terraform validate -no-color; terraform apply -auto-approve -no-color | tail -5; aws s3 ls | grep irep-tf; terraform destroy -auto-approve -no-color | tail -1", r"configuration is valid.*5 added.*i-\w+.*irep-tf-site.*5 destroyed"),
            ("Azure Blob Storage (emulated)", "az storage container create -n lab -o tsv; az storage blob upload -c lab -n f.txt -f f.txt --no-progress -o none 2>&1; az storage blob list -c lab --query '[].name' -o tsv; az storage blob download -c lab -n f.txt --no-progress 2>/dev/null | tail -1", r"True.*f\.txt.*data"),
            ("Google Cloud Storage (emulated)", "gcloud storage buckets create gs://irep-gcs 2>&1 | tail -1; gcloud storage cp f.txt gs://irep-gcs/ 2>&1 | tail -1; gcloud storage ls gs://irep-gcs; gcloud storage cat gs://irep-gcs/f.txt", r"gs://irep-gcs/f.txt\s+data"),
            ("Without accounts, real clouds are out of reach", "curl -sS -m 8 https://sts.amazonaws.com 2>&1; curl -sS -m 8 https://management.azure.com 2>&1; curl -sS -m 8 https://compute.googleapis.com 2>&1; oci os ns get 2>&1 | head -2; true", r"403.*403.*403.*(config|Config)"),
        ])


def vmsecurity(api):
    """Two students, each root in their own virtual machine."""
    start = lambda client, name: Lab(client, name, machine="Virtual Machine", files=[("secret.txt", "private")]).start()  # noqa: E731
    one, two = Lab(api), None
    try:
        one = start(api, "linux")
        two = start(login("thamizh.p@demo.edu"), "network")
        spec = json.loads(subprocess.check_output(["docker", "inspect", one.box]))[0]
        host = spec["HostConfig"]
        check("The machine runs in an unprivileged container", not host["Privileged"] and host["CapDrop"] == ["ALL"] and not host["CapAdd"]
              and spec["Config"]["User"] == "1000:1000" and "no-new-privileges:true" in host["SecurityOpt"] and host["ReadonlyRootfs"]
              and [d["PathOnHost"] for d in host["Devices"]] == ["/dev/kvm"], json.dumps({k: host[k] for k in ("Privileged", "CapDrop", "CapAdd", "SecurityOpt", "Devices")}))
        check("No host folder and no Docker socket is mounted", all(m["Type"] == "volume" for m in spec["Mounts"]), [m["Destination"] for m in spec["Mounts"]])
        status = subprocess.check_output(["docker", "exec", one.box, "sh", "-c", "grep -E 'CapEff|NoNewPrivs|Seccomp:' /proc/$(pgrep -o qemu)/status; ls -l /dev/kvm"]).decode()
        check("QEMU itself has no capabilities and runs under seccomp", "0000000000000000" in status and "Seccomp:\t2" in status, status)
        code, out = one.sh("whoami; sudo id -u; ls -a /workspace; ls /var/run/docker.sock 2>&1; systemd-detect-virt")
        check("The student is root in a KVM guest and sees only the own project", "\n0\n" in out and "kvm" in out and "No such file" in out, out)
        peer = json.loads(subprocess.check_output(["docker", "inspect", "-f", "{{json .NetworkSettings.Networks}}", two.box]))[two.box]["IPAddress"]
        manager = json.loads(subprocess.check_output(["docker", "inspect", "-f", "{{json .NetworkSettings.Networks}}", "irep-workspaces-manager-1"]))
        targets = [f"{peer}:8888", f"{peer}:2222", "host.docker.internal:445", "192.168.65.254:8018", "169.254.169.254:80",
                   *[n["IPAddress"] + ":19841" for n in manager.values()], "1.1.1.1:443", "8.8.8.8:53"]
        code, out = one.sh("; ".join(f"sudo timeout 3 bash -c 'echo > /dev/tcp/{t.replace(':', '/')}' 2>/dev/null && echo OPEN {t} || echo closed {t}" for t in targets), timeout=60)
        check("Root in the guest reaches no other student, host, manager or Internet address", out.count("closed") == len(targets), out)
        code, out = one.sh("curl -sS -m 5 https://registry-1.docker.io/v2/ 2>&1; curl -sS -m 5 -x http://irep-lab-egress:3128 http://irep-workspaces-manager-1:19841/health 2>&1; curl -sI -m 20 https://pypi.org/simple/ | head -1")
        check("Approved hosts depend on the environment", "403" in out and "healthy" not in out and " 200" in out, out)
        code, out = one.sh("ln -sf /tmp/key /workspace/link1; ln -sf /etc/hostname /workspace/link2; sudo cat /workspace/link1 2>&1; cat /workspace/link2; sudo ls /workspace/../vm 2>&1; sudo mount -t 9p -o trans=virtio,version=9p2000.L workspace /mnt; sudo ls /mnt/..")
        files = one.call("snapshot").json()["files"]
        check("Links in the shared folder do not lead out of it", "PRIVATE KEY" not in out and not any(f["path"].startswith("link") and "PRIVATE" in f["text"] for f in files), out)
        r = two.api.post(f"{BASE}/verify", json=dict(project=one.project, session=one.session))
        q = two.call("status", session=one.session)
        check("Another student cannot use the session", r.status_code == 422 and q.status_code == 409, f"{r.status_code} {q.status_code} {q.text}")
        two.write("/workspace/mine.txt", "two")
        code, out = one.sh("sudo python3 -c 'x=[]\nwhile True: x.append(bytearray(50_000_000))' 2>&1 | tail -1; free -m | sed -n 2p; for i in $(seq 200); do sleep 5 & done; echo alive", timeout=60)
        check("Using all memory stays inside the guest", "alive" in out and two.sh("cat /workspace/mine.txt")[1] == "two", out)
        code, out = one.sh("sudo dd if=/dev/zero of=/fill bs=1M count=1500 2>&1 | tail -1; sudo rm /fill; sudo sync")
        used = subprocess.check_output(["docker", "exec", one.box, "du", "-sm", "/home/lab/.vm"]).decode()
        check("Deleted data leaves the disk image small enough for the quota", int(used.split()[0]) < 8192, out + used)
    finally:
        names = []
        for lab in (one, two):
            if lab and hasattr(lab, "box"):
                volumes = [m["Name"] for m in json.loads(subprocess.check_output(["docker", "inspect", lab.box]))[0]["Mounts"] if m["Type"] == "volume" and m["Name"] != "irep-lab-tools"]  # shared, read-only
                names.append((lab.box, volumes))
                lab.call("delete")
        left = subprocess.check_output(["docker", "ps", "-a", "--format", "{{.Names}}"]) + subprocess.check_output(["docker", "volume", "ls", "-q"]) + subprocess.check_output(["docker", "network", "ls", "--format", "{{.Name}}"])
        check("Delete removes the machine, its network and its volumes", names and not any(n.encode() in left for box, v in names for n in (box, *v)), f"{len(names)} machines, {sum(len(v) for _, v in names)} volumes")


STUDENTS = ["priya.r", "thamizh.p", "vijay.r", "uma.s", "akash.v", "raghav.m", "madhan.s", "gokul.l", "suresh.d", "deepak.s"]


def load(_, count):
    """Real accounts through the portal API. Needs IREP_SEATS >= count when the services are started."""
    with concurrent.futures.ThreadPoolExecutor(count) as pool:
        labs = [Lab(client, files=[("main.py", 'print("HI")')])
                for client in pool.map(login, [name + "@demo.edu" for name in STUDENTS[:count]])]

        def timed(function):
            began = time.monotonic()
            value = function()
            return time.monotonic() - began, value

        try:
            wall, _ = timed(lambda: list(pool.map(lambda lab: lab.start(), labs)))
            runs = list(pool.map(lambda lab: timed(lambda: lab.sh("irep-run main.py")), labs))
            beats = []
            for _ in range(4):
                beats += pool.map(lambda lab: timed(lambda: lab.call("heartbeat", session=lab.session)), labs)
            stats = subprocess.check_output(["docker", "stats", "--no-stream", "--format", "{{.Name}} {{.MemUsage}}"]).decode()
            memory = [float(m[1]) * (1024 if m[2] == "GiB" else 1) for m in re.finditer(r"irep-ws-\S+ ([\d.]+)([MG]iB)", stats)]
            starts, times = [lab.took for lab in labs], [t for t, _ in beats]
            check(f"{count} concurrent workspaces", all(out.startswith("HI") for _, (_, out) in runs) and len(memory) == count
                  and all(r.status_code == 200 for _, r in beats), json.dumps(dict(
                      all_started_s=round(wall, 1), start_median_s=round(statistics.median(starts), 1), start_max_s=round(max(starts), 1),
                      run_median_s=round(statistics.median(t for t, _ in runs), 2), run_max_s=round(max(t for t, _ in runs), 2),
                      heartbeat_median_ms=round(statistics.median(times) * 1000), heartbeat_max_ms=round(max(times) * 1000),
                      memory_each_MiB=round(statistics.mean(memory)), measured=len(memory),
                      heartbeat_codes=sorted({r.status_code for _, r in beats}),
                      wrong_output=[out[-200:] for _, (_, out) in runs if not out.startswith("HI")])))
        finally:
            wall, _ = timed(lambda: list(pool.map(lambda lab: lab.call("delete"), labs)))
            print(f"     cleanup {wall:.1f} s")


def limits(_):
    """Needs short limits when the services are started: IREP_IDLE_SECONDS=40 IREP_SESSION_SECONDS=75 IREP_DISK_MB=400."""
    def ended(lab, action, reason, meanwhile=lambda: None):
        lab.start()
        began = time.monotonic()
        lab.write("keep.txt", "still here")
        meanwhile()
        while time.monotonic() - began < 130:
            r = lab.call(action, session=lab.session)
            if r.status_code != 200:
                break
            time.sleep(4)
        gone = subprocess.run(["docker", "inspect", lab.box], capture_output=True).returncode != 0
        took = time.monotonic() - began
        kept = lab.start().sh("cat keep.txt")[1]
        return r.status_code == 409 and reason in r.text and gone and kept == "still here", f"after {took:.0f} s: {r.text}\nfile after reopening: {kept}"

    idle, expiry, disk = [Lab(login(name + "@demo.edu"), files=[("main.py", "")]) for name in STUDENTS[:3]]
    fill = "for i in 1 2; do head -c 300M /dev/zero > big$i; done"
    jobs = {
        "Idle workspace stops, files stay": lambda: ended(idle, "status", "Idle"),
        "Time limit stops an active workspace, files stay": lambda: ended(expiry, "heartbeat", "Expired"),
        "Storage quota stops the workspace, files stay": lambda: ended(disk, "heartbeat", "Storage quota", lambda: disk.sh(fill)),
    }
    try:
        with concurrent.futures.ThreadPoolExecutor(3) as pool:
            for name, job in {n: pool.submit(j) for n, j in jobs.items()}.items():
                check(name, *job.result())
    finally:
        for lab in (idle, expiry, disk):
            lab.call("delete")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("groups", nargs="*", default=["core", "packages", "web", "ml", "isolation"])
    parser.add_argument("--students", type=int, default=3)
    parser.add_argument("--as", dest="account", default="priya.r@demo.edu")
    parser.add_argument("--json", help="write the evidence to this file")
    options = parser.parse_args()
    for group in options.groups:
        try:
            if group == "load":
                load(None, options.students)
            else:
                globals()[group](login(options.account))
        except Exception as exc:
            check(group + " finished", False, f"{type(exc).__name__}: {exc}")
    if options.json:
        with open(options.json, "w", encoding="utf8") as f:
            json.dump(results, f, indent=1)
    passed = sum(r["ok"] for r in results)
    print(f"{passed} of {len(results)} checks passed")
    sys.exit(passed != len(results))
