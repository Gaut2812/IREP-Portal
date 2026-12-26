"""Fixed, short-lived, offline exercise containers for Monaco."""
import json
from time import monotonic

from docker.types import LogConfig

RUN = """
import json, os, pathlib, subprocess, sqlite3
job = json.loads(os.environ.pop("EXERCISE"))
lang, code = job["language"], job["source"]
if lang == "SQL":
    db = sqlite3.connect("/workspace/practice.sqlite3")
    db.execute("CREATE TABLE IF NOT EXISTS employees(id INTEGER PRIMARY KEY, name, department, salary)")
    db.executemany("INSERT OR IGNORE INTO employees VALUES(?,?,?,?)",
                   [(1,"Kavya","Engineering",74000),(2,"Ishaan","Sales",60000),(3,"Mira","Engineering",85000)])
    db.commit()
    db.setlimit(sqlite3.SQLITE_LIMIT_ATTACHED, 0)
    db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 65536)
    db.execute("PRAGMA max_page_count=4096")
    result = db.execute(code)
    rows = [[col[0] for col in result.description]] if result.description else []
    rows.extend([[str(value)[:256] for value in row] for row in result.fetchmany(100)])
    db.commit()
    print(json.dumps(dict(rows=rows,text="SQLite · up to 100 rows")))
else:
    name, cmd = {
        "Python": ("solution.py", "python solution.py"),
        "JavaScript": ("solution.js", "node solution.js"),
        "Java": ("Main.java", "java Main.java"),
        "C": ("main.c", "gcc main.c -o app && ./app"),
        "C++": ("main.cpp", "g++ main.cpp -o app && ./app"),
    }[lang]
    pathlib.Path(name).write_text(code)
    raise SystemExit(subprocess.run(["sh","-c",cmd],input=job["stdin"].encode()).returncode)
"""


def run(client, store, req):
    start = monotonic()
    language = req["language"]
    payload = json.dumps({key: req[key] for key in ("language", "source", "stdin")}, ensure_ascii=False)
    if len(payload.encode()) > 100000:
        raise ValueError("Exercise exceeds 100 KB")
    volumes = {}
    if language == "SQL":
        volumes[store.name] = {"bind": "/workspace", "mode": "rw"}
    c = client.containers.run(
        "irep-project-python:2",
        command=["timeout", "-k", "1", "6", "python", "-I", "-c", RUN],
        user="1000:1000", working_dir="/tmp", detach=True, init=True,
        environment={"EXERCISE": payload}, network_mode="none", read_only=True,
        tmpfs={"/tmp": "rw,exec,size=64m,nosuid,nodev,mode=1777"}, volumes=volumes,
        mem_limit="512m", memswap_limit="512m", pids_limit=64, nano_cpus=10**9,
        cap_drop=["ALL"], security_opt=["no-new-privileges:true"],
        log_config=LogConfig(type="json-file", config={"max-size": "128k", "max-file": "1"}))
    try:
        failed = c.wait(timeout=10)["StatusCode"] != 0
        output = c.logs()[:65536].decode(errors="replace")
        result = dict(text=output or ("Timeout or runtime failure" if failed else "No output"), error=failed)
        if not failed and language == "SQL":
            result = json.loads(output)
        return dict(result, duration=round((monotonic()-start)*1000))
    finally:
        c.remove(force=True)


# --- Coding problems --------------------------------------------------------------------------------------------------
BUILD = {  # file name, build command, run command, factor on the time limit for slow start-up
    "Python": ("solution.py", ["python", "-m", "py_compile", "solution.py"], ["python", "solution.py"], 2),
    "JavaScript": ("solution.js", ["node", "--check", "solution.js"], ["node", "solution.js"], 2),
    "Java": ("Main.java", ["javac", "Main.java"], ["java", "-Xss64m", "-XX:+UseSerialGC", "-cp", ".", "Main"], 2),
    "C": ("main.c", ["gcc", "-O2", "-std=c11", "main.c", "-o", "app", "-lm"], ["./app"], 1),
    "C++": ("main.cpp", ["g++", "-O2", "-std=c++17", "main.cpp", "-o", "app"], ["./app"], 1),
}
OUTPUT = 1024 * 1024
STEP = """
import json, os, resource, signal, subprocess, sys, time
job = json.loads(os.environ.pop("JOB"))
os.chdir("/work")
if "source" in job:
    open(job["file"], "w").write(job["source"])
def limit():
    resource.setrlimit(resource.RLIMIT_FSIZE, (job["output"], job["output"]))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
began = time.monotonic()
with open(".out", "w+b") as out, open(".err", "w+b") as err, open(".in", "w+b") as inp:
    inp.write(job["stdin"].encode()); inp.seek(0)
    p = subprocess.Popen(job["cmd"], stdin=inp, stdout=out, stderr=err, start_new_session=True, preexec_fn=limit)
    late = False
    try:
        p.wait(job["seconds"])
    except subprocess.TimeoutExpired:
        late = True
    ms = round((time.monotonic() - began) * 1000)
    try:  # Everything this program started. The container itself runs as another user.
        os.kill(-1, signal.SIGKILL)
    except OSError:
        pass
    p.wait()
    out.seek(0); err.seek(0)
    print(json.dumps(dict(code=p.returncode, late=late, ms=ms, kb=resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss,
        full=os.fstat(out.fileno()).st_size >= job["output"], out=out.read(job["output"]).decode(errors="replace"), err=err.read(20000).decode(errors="replace"))))
"""


def judge(client, req):
    """Build one program and run it once for each input, without network. Expected answers are not known here, so a
    program cannot find them. Returns what each run printed. The portal compares."""
    file, build, run_, factor = BUILD[req["language"]]
    memory, seconds = min(max(int(req["memory_mb"]), 32), 1024), min(max(int(req["time_ms"]), 100), 10000) * factor / 1000
    if len(req["source"].encode()) > 100000 or len(req["inputs"]) > 40 or any(len(i.encode()) > 100000 for i in req["inputs"]):
        raise ValueError("The program or its input is too large")
    if req["language"] == "Java":
        run_ = [run_[0], f"-Xmx{memory}m", *run_[1:]]
    box = client.containers.run(
        "irep-project-python:2", command=["sleep", "240"], user="1001:1001", detach=True, init=True, working_dir="/work",
        network_mode="none", read_only=True, tmpfs={"/work": "rw,exec,size=64m,nosuid,nodev,mode=1777", "/tmp": "rw,size=32m,nosuid,nodev,mode=1777"},
        mem_limit=f"{max(memory, 256) + 160}m", memswap_limit=f"{max(memory, 256) + 160}m", pids_limit=128, nano_cpus=10**9,
        cap_drop=["ALL"], security_opt=["no-new-privileges:true"], labels={"irep.managed": "local", "irep.judge": "1"},
        log_config=LogConfig(type="none"))

    def step(**job):
        # The environment of one step holds only what that step needs, so a program cannot look up later inputs.
        text = json.dumps(dict(job, output=OUTPUT))
        if len(text) > 130000:  # Linux takes at most 128 KiB in one variable.
            raise ValueError("The program or its input is too large")
        result = box.exec_run(["/usr/local/bin/python", "-I", "-c", STEP], user="1000:1000", demux=True,
                              environment={"JOB": text, "HOME": "/tmp", "TMPDIR": "/tmp"})
        try:
            return json.loads(result.output[0])
        except (TypeError, ValueError):  # The runner itself was ended, for example by the memory limit.
            return dict(code=137, late=False, ms=0, kb=0, full=False, out="", err="Memory limit exceeded")
    try:
        built = step(cmd=build, stdin="", seconds=30, file=file, source=req["source"])
        if built["code"]:
            return dict(built=False, message=(built["err"] or built["out"] or "The program could not be built")[-6000:], runs=[])
        return dict(built=True, message=built["err"][-6000:], runs=[step(cmd=run_, stdin=i, seconds=seconds) for i in req["inputs"]])
    finally:
        box.remove(force=True)
