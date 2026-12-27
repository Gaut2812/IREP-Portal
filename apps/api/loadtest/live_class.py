"""Live classroom load test (plan v1.2 PR 3): 60 students in one class with chat, a poll and open WebSockets.

Run against a local or staging API (never production without a maintenance window), with a class that is
on today's timetable and the trainer able to start it:

    venv/Scripts/python loadtest/live_class.py --base http://localhost:8000/api/v1 --session <session id> \\
        --students 60 --accounts a@demo.edu,b@demo.edu,... --seconds 60

Each virtual student behaves like the classroom page (components/live/liveSync.ts): it holds a WebSocket on
/ws/live/{id}, refetches GET /live/{id} once 300-800 ms after a burst of messages, and polls every 20 s.
Phase 1 (--seconds): the class chats at --chats-per-min (students picked at random); the trainer opens a poll
and every student votes once within 10 s. Phase 2 (--probes): only the trainer chats, every 2 s, and each
socket's first "chat" message after a probe is timed from before the POST. With REALTIME_ADAPTER=valkey and
two API processes, the sockets are spread over both.

Exits 1 when GET /live/{id} p95 is over --p95-ms (500), any request fails (4xx other than a repeat vote's 409,
5xx, network), a socket fails, or delivery p95 is over --deliver-ms (1000).

Virtual students take turns on the --accounts logins (password123). The demo batch bat_aids_s5_aids has 50
students (priya.r@demo.edu, sneha.n@demo.edu, ...); with fewer accounts than students, repeat votes get 409.
"""
import argparse
import asyncio
import json
import random
import statistics
import sys
import time
from collections import defaultdict

import httpx
import websockets

TRAINER = ("trainer", "arun.k@demo.edu", "password123")
POLL_OPEN_S = 20.0


async def login(client: httpx.AsyncClient, role: str, ident: str, pw: str) -> str:
    r = await client.post("/auth/login", json={"role": role, "identifier": ident, "password": pw})
    r.raise_for_status()
    return r.json()["access_token"]


def pct(values, p):
    if not values:
        return 0.0
    values = sorted(values)
    return values[min(len(values) - 1, int(round(p / 100 * (len(values) - 1))))]


class Stats:
    def __init__(self):
        self.samples = defaultdict(list)
        self.errors = defaultdict(int)

    async def call(self, client, method, label, path, token, ok_codes=(), **kw):
        t0 = time.perf_counter()
        try:
            r = await client.request(method, path, headers={"Authorization": f"Bearer {token}"}, **kw)
            ok = r.status_code < 400 or r.status_code in ok_codes
        except httpx.HTTPError:
            r, ok = None, False
        self.samples[label].append((time.perf_counter() - t0) * 1000)
        if not ok:
            self.errors[label] += 1
        return r


async def student(client, stats, ws_base, sid, token, inbox, ready, stop, failures, rng):
    """One classroom page: socket hints -> one spread-out refetch; poll every 20 s."""
    get = lambda: stats.call(client, "GET", "GET /live/{id}", f"/live/{sid}", token)
    pending = None
    try:
        async with websockets.connect(f"{ws_base}/ws/live/{sid}?token={token}", open_timeout=15, ping_interval=None) as ws:
            ready.set()
            next_poll = time.monotonic() + rng.uniform(0, POLL_OPEN_S)        # pages opened at different moments
            while not stop.is_set():
                try:
                    raw = await asyncio.wait_for(ws.recv(), 0.2)
                    try:
                        inbox.append((time.monotonic(), json.loads(raw).get("type")))
                    except ValueError:
                        pass
                    if pending is None or pending.done():
                        async def later(delay):
                            await asyncio.sleep(delay)
                            await get()
                        pending = asyncio.create_task(later(0.3 + rng.random() * 0.5))
                        next_poll = time.monotonic() + POLL_OPEN_S
                except asyncio.TimeoutError:
                    pass
                if time.monotonic() >= next_poll:
                    next_poll = time.monotonic() + POLL_OPEN_S
                    await get()
    except Exception as e:                     # refused, closed by the server
        failures.append(type(e).__name__)
        ready.set()
    if pending is not None:
        await asyncio.gather(pending, return_exceptions=True)


async def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--base", default="http://localhost:8000/api/v1")
    ap.add_argument("--session", required=True, help="a class on today's timetable for the trainer and the students")
    ap.add_argument("--students", type=int, default=60)
    ap.add_argument("--accounts", default="priya.r@demo.edu", help="comma-separated student logins (password123)")
    ap.add_argument("--seconds", type=int, default=60)
    ap.add_argument("--chats-per-min", type=float, default=15, help="chat messages per minute from the whole class")
    ap.add_argument("--probes", type=int, default=5)
    ap.add_argument("--p95-ms", type=float, default=500)
    ap.add_argument("--deliver-ms", type=float, default=1000)
    args = ap.parse_args()
    sid = args.session
    ws_base = args.base.replace("https://", "wss://").replace("http://", "ws://")

    limits = httpx.Limits(max_connections=args.students + 5, max_keepalive_connections=args.students + 5)
    async with httpx.AsyncClient(base_url=args.base, timeout=30, limits=limits) as client:
        trainer = await login(client, *TRAINER)
        tokens = [await login(client, "student", a.strip(), "password123") for a in args.accounts.split(",") if a.strip()]
        r = await client.post(f"/sessions/{sid}/join", headers={"Authorization": f"Bearer {trainer}"})
        if r.status_code >= 400:
            print(f"the trainer cannot start {sid}: {r.status_code} {r.text[:200]}")
            return 2
        for t in tokens:
            await client.post(f"/sessions/{sid}/join", headers={"Authorization": f"Bearer {t}"})

        stats = Stats()
        stop, failures = asyncio.Event(), []
        inboxes = [[] for _ in range(args.students)]
        readies = [asyncio.Event() for _ in range(args.students)]
        rng = random.Random(7)
        token_of = [tokens[i % len(tokens)] for i in range(args.students)]
        pages = [asyncio.create_task(student(client, stats, ws_base, sid, token_of[i], inboxes[i], readies[i], stop,
                                             failures, random.Random(i)))
                 for i in range(args.students)]
        await asyncio.wait_for(asyncio.gather(*(e.wait() for e in readies)), 60)
        started = time.monotonic()

        # phase 1: poll + votes, and class chat at the given rate
        await stats.call(client, "POST", "POST polls", f"/live/{sid}/polls", trainer,
                         json={"question": "Load test: ready?", "options": ["Yes", "No"]})

        async def vote(i):
            await asyncio.sleep(rng.uniform(0, 10))
            await stats.call(client, "POST", "POST poll/vote", f"/live/{sid}/poll/vote", token_of[i], ok_codes=(409,),
                             json={"option": rng.choice("ab")})
        votes = asyncio.gather(*(vote(i) for i in range(args.students)))
        end = started + args.seconds
        gap = 60.0 / args.chats_per_min if args.chats_per_min > 0 else None
        while gap and time.monotonic() < end:
            await asyncio.sleep(rng.expovariate(1 / gap))
            asyncio.create_task(stats.call(client, "POST", "POST chat", f"/live/{sid}/chat", rng.choice(token_of),
                                           json={"text": "load test hello"}))
        await votes
        await asyncio.sleep(max(0.0, end - time.monotonic()) + 1.5)

        # phase 2: only the trainer's probes, timed at every socket
        delivery = []
        for _ in range(args.probes):
            sent = time.monotonic()
            await stats.call(client, "POST", "POST chat (probe)", f"/live/{sid}/chat", trainer, json={"text": "probe"})
            await asyncio.sleep(2.0)
            for inbox in inboxes:
                got = [at for at, kind in inbox if at >= sent and kind == "chat"]
                delivery.append((min(got) - sent) * 1000 if got else float("inf"))
        elapsed = time.monotonic() - started
        stop.set()
        await asyncio.gather(*pages, return_exceptions=True)

    total = sum(len(v) for v in stats.samples.values())
    failed = sum(stats.errors.values())
    print(f"{args.students} students on {len(tokens)} account(s), {elapsed:.0f}s, {total} requests, "
          f"{total / elapsed:.1f} req/s, errors {failed}")
    print(f"{'request':24} {'n':>6} {'p50':>8} {'p95':>8} {'p99':>8} {'err':>5}")
    for label in sorted(stats.samples):
        v = stats.samples[label]
        print(f"{label:24} {len(v):6d} {statistics.median(v):8.0f} {pct(v, 95):8.0f} {pct(v, 99):8.0f} {stats.errors[label]:5d}")
    get_p95 = pct(stats.samples["GET /live/{id}"], 95)
    missed = sum(1 for d in delivery if d == float("inf"))
    deliver_p95 = pct(delivery, 95)
    print(f"\nsockets: {args.students - len(failures)} open, {len(failures)} failed {sorted(set(failures)) or ''}")
    print(f"delivery of {args.probes} probes x {args.students} sockets: p50 {pct(delivery, 50):.0f} ms, "
          f"p95 {deliver_p95:.0f} ms, missed {missed}")
    ok = get_p95 <= args.p95_ms and failed == 0 and not failures and deliver_p95 <= args.deliver_ms
    print(f"GET /live p95 {get_p95:.0f} ms (limit {args.p95_ms:.0f}), errors {failed}, "
          f"delivery p95 {deliver_p95:.0f} ms (limit {args.deliver_ms:.0f}): {'PASS' if ok else 'FAIL'}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
