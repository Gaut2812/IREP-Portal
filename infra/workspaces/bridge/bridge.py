"""One WebSocket per browser tab, relayed to the worker that runs in the student's container or virtual machine.

Only the gateway can reach this port, and only with the token of this session: the gateway adds it after it has checked
the one-use ticket and the portal origin. The token matters in machine labs, where the guest can reach this container.
"""
import asyncio
import base64
import hashlib
import hmac
import json
import os
import signal
import struct
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOKEN = os.environ.pop("BRIDGE_TOKEN")
VM = os.path.exists("/usr/local/bin/irep-vm")
LIMIT = 48 * 1024 * 1024
SHARED = ("worker.py", "net.py")
# The cloud machine starts Moto through cloud.py, which remembers the student's networks, servers and users. Only a change restarts it.
CLOUD = r"""
test -x /opt/moto/bin/python || exit 0
cat > ~/.irep/cloud.new
unit=/etc/systemd/system/irep-moto.service.d/irep.conf
want="[Unit]
RequiresMountsFor=/workspace
[Service]
ExecStart=
ExecStart=/opt/moto/bin/python -u $HOME/.irep/cloud.py
TimeoutStopSec=20"
grep -qs "services irep-users" ~/.aws/config || printf '\n[services irep-users]\ns3 =\n  endpoint_url = http://localhost:8334\n  addressing_style = path\n' >> ~/.aws/config
cmp -s ~/.irep/cloud.new ~/.irep/cloud.py && [ "$(cat $unit 2>/dev/null)" = "$want" ] && exit 0
mv ~/.irep/cloud.new ~/.irep/cloud.py
sudo mkdir -p ${unit%/*} && echo "$want" | sudo tee $unit > /dev/null && sudo systemctl daemon-reload && sudo systemctl restart irep-moto
"""
DOOR, SOCKS = 8891, 8892
PRIVATE = {22, 2222, 8888, 8890, DOOR, SOCKS, 18999}  # The editor and these services have their own, stricter way in.
asked = {}  # Questions of this program itself to the worker.
clients = {}
worker = None


class Client:
    def __init__(self, reader, writer):
        self.reader, self.writer, self.lock = reader, writer, asyncio.Lock()

    async def send(self, data, kind=1):
        size = len(data)
        head = bytes([0x80 | kind]) + (bytes([size]) if size < 126 else b"\x7e" + struct.pack("!H", size) if size < 65536
                                       else b"\x7f" + struct.pack("!Q", size))
        async with self.lock:
            self.writer.write(head + data)
            await asyncio.wait_for(self.writer.drain(), 20)  # A dead browser must not hold up the others.

    async def message(self):
        """The next complete text message, or None at the end."""
        parts, total = [], 0
        while True:
            first, second = await self.reader.readexactly(2)
            size, kind = second & 127, first & 15
            if size == 126:
                size, = struct.unpack("!H", await self.reader.readexactly(2))
            elif size == 127:
                size, = struct.unpack("!Q", await self.reader.readexactly(8))
            total += size
            if not second & 128 or total > LIMIT:
                return None
            mask = await self.reader.readexactly(4)
            data = await self.reader.readexactly(size)
            data = (int.from_bytes(data, "big") ^ int.from_bytes((mask * (size // 4 + 1))[:size], "big")).to_bytes(size, "big")
            if kind == 8:
                return None
            if kind == 9:
                await self.send(data, 10)
            elif kind in (0, 1):
                parts.append(data)
                if first & 128:
                    return b"".join(parts)


async def connect(reader, writer):
    try:
        head = (await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 10)).decode("latin1").split("\r\n")
        fields = {k.lower(): v.strip() for k, _, v in (line.partition(":") for line in head[1:]) if k}
        if not hmac.compare_digest(fields.get("authorization", "").encode(), b"token " + TOKEN.encode()):
            writer.write(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
            return
        accept = base64.b64encode(hashlib.sha1((fields["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest())
        protocol = fields.get("sec-websocket-protocol", "")
        writer.write(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "
                     + accept + (b"\r\nSec-WebSocket-Protocol: " + protocol.encode() if protocol else b"") + b"\r\n\r\n")
        client, key = Client(reader, writer), os.urandom(4).hex()
        clients[key] = client
        try:
            if ready.is_set():
                await client.send(b'{"ev":"ready"}')
            while (data := await client.message()) is not None:
                req = json.loads(data)
                if "id" in req:
                    req["id"] = f"{key}:{req['id']}"
                await asyncio.wait_for(ready.wait(), 90)
                worker.stdin.write(json.dumps(req).encode() + b"\n")
                await worker.stdin.drain()
        finally:
            clients.pop(key, None)
    except (OSError, ValueError, KeyError, asyncio.IncompleteReadError, asyncio.TimeoutError, asyncio.LimitOverrunError):
        pass
    finally:
        writer.close()


async def deliver(client, data):
    try:
        await client.send(data)
    except (OSError, asyncio.TimeoutError):
        client.writer.close()


async def relay():
    while line := await worker.stdout.readline():
        row = json.loads(line)
        if "id" in row:
            key, _, row["id"] = row["id"].partition(":")
            row["id"] = int(row["id"])
            if key == "door":
                if row["id"] in asked:
                    asked.pop(row["id"]).set_result(row.get("data"))
                continue
            targets, line = [clients[key]] if key in clients else [], json.dumps(row).encode()
        else:
            if row["ev"] == "ready":
                ready.set()
            targets = list(clients.values())
        await asyncio.gather(*(deliver(c, line.strip()) for c in targets))


async def guest(command, data=None):
    process = await asyncio.create_subprocess_exec("irep-exec", command, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.DEVNULL,
                                                   stderr=asyncio.subprocess.DEVNULL)
    await process.communicate(data)
    return process.returncode


async def pipe(reader, writer):
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
        writer.write_eof()  # One direction may end before the other.
    except (OSError, RuntimeError):
        writer.close()


async def dial(port):
    """Connect to a program on the loopback address of the container or, through ssh, of the virtual machine."""
    if not VM:
        for host in ("127.0.0.1", "::1"):
            try:
                return await asyncio.open_connection(host, port)
            except OSError:
                pass
        raise ConnectionRefusedError
    for name in (b"127.0.0.1", b"::1"):
        reader, writer = await asyncio.open_connection("127.0.0.1", SOCKS)
        try:
            writer.write(b"\x05\x01\x00")
            await reader.readexactly(2)
            writer.write(b"\x05\x01\x00\x03" + bytes([len(name)]) + name + struct.pack("!H", port))
            answer = await reader.readexactly(4)
            await reader.readexactly({1: 4, 4: 16}.get(answer[3]) or (await reader.readexactly(1))[0])
            await reader.readexactly(2)
            if answer[1] == 0:
                return reader, writer
        except asyncio.IncompleteReadError:
            pass
        writer.close()
    raise ConnectionRefusedError


async def door(reader, writer):
    """The way from the preview gateway to any port the student's programs use. First line: PORT n, TEST n or LIST."""
    try:
        verb, _, rest = (await asyncio.wait_for(reader.readline(), 10)).decode("ascii").strip().partition(" ")
        if verb == "LIST":
            key = max(asked, default=0) + 1
            asked[key] = asyncio.get_running_loop().create_future()
            try:
                if ready.is_set():
                    worker.stdin.write(json.dumps(dict(id=f"door:{key}", op="ports")).encode() + b"\n")
                    writer.write(json.dumps(await asyncio.wait_for(asked[key], 5)).encode())
            finally:
                asked.pop(key, None)
            return
        port = int(rest)
        if verb not in ("PORT", "TEST") or not 1 <= port <= 65535 or port in PRIVATE:
            return
        up_reader, up_writer = await asyncio.wait_for(dial(port), 8)
        if verb == "TEST":
            writer.write(b"yes")
            up_writer.close()
        else:
            try:
                await asyncio.gather(pipe(reader, up_writer), pipe(up_reader, writer))
            finally:
                up_writer.close()
    except (OSError, ValueError, asyncio.TimeoutError):
        pass
    finally:
        writer.close()


async def tunnel():
    """One ssh connection that reaches every port of the machine. The machine's image needs no change for a new port."""
    while True:
        process = await asyncio.create_subprocess_exec(
            "ssh", "-N", "-q", "-i", "/tmp/key", "-p", "2222", "-D", f"127.0.0.1:{SOCKS}", "-o", "StrictHostKeyChecking=no", "-o", "ConnectTimeout=5",
            "-o", "UserKnownHostsFile=/dev/null", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15", "lab@127.0.0.1",
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
        await process.wait()
        await asyncio.sleep(1)


async def supervise():
    global worker
    while True:
        pipes = dict(stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, limit=64 * 1024 * 1024)
        if VM:
            copied = all([await guest(f"mkdir -p ~/.irep && cat > ~/.irep/{name}", (HERE / name).read_bytes()) == 0 for name in SHARED])
            if not copied:  # Still starting.
                await asyncio.sleep(1)
                continue
            await guest(CLOUD, (HERE / "cloud.py").read_bytes())
            worker = await asyncio.create_subprocess_exec("irep-exec", "cd /workspace && exec python3 -u ~/.irep/worker.py", **pipes)
        else:
            worker = await asyncio.create_subprocess_exec("/usr/local/bin/python", "-u", str(HERE / "worker.py"), cwd="/workspace", **pipes)
        await relay()
        ready.clear()
        await worker.wait()
        for client in list(clients.values()):  # They connect again and see that the terminals are gone.
            client.writer.close()
        await asyncio.sleep(1)


async def main():
    global ready
    ready = asyncio.Event()
    server = await asyncio.start_server(connect, "0.0.0.0", 8890, limit=1024 * 1024)
    asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, lambda: os._exit(0))
    entrance = await asyncio.start_server(door, "0.0.0.0", DOOR, limit=1024)
    await asyncio.gather(server.serve_forever(), entrance.serve_forever(), supervise(), *([tunnel()] if VM else []))


asyncio.run(main())
