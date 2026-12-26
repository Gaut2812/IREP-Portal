"""Builds a student's network in the student's own virtual machine, out of Linux network namespaces. Runs as root there.

Every device is a namespace, every cable a veth pair, every switch a Linux bridge. Packets really travel: routing, ARP,
DNS, HTTP and firewall rules are handled by the kernel and by real servers, not computed by the browser.

    net.py apply < topology.json     net.py status     net.py down     net.py diagnose < {"from": "pc1", "to": "10.0.2.10"}
    net.py dhcp INTERFACE            in a device: ask for an address
"""
import fcntl
import hashlib
import ipaddress
import json
import os
import re
import shutil
import signal
import socket
import struct
import subprocess
import sys
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

STATE = Path("/run/irep-net.json")
CONFIG = Path("/etc/netns")
KINDS = {"host", "server", "router", "switch", "firewall"}


class Failed(Exception):
    """A message for the student."""


def fail(message):
    raise Failed(message)


def run(*args, ns=None, stdin=None, check=True):
    done = subprocess.run([*(["ip", "netns", "exec", ns] if ns else []), *map(str, args)], input=stdin, capture_output=True, text=True)
    if check and done.returncode:
        fail(f"{ns[4:] + ': ' if ns else ''}{' '.join(map(str, args))}\n{done.stderr.strip()}")
    return done.stdout


def names():
    return [line.split()[0] for line in run("ip", "netns", "list").splitlines() if line.startswith("lab-")]


def down():
    for ns in names():
        for pid in run("ip", "netns", "pids", ns, check=False).split():
            try:
                os.kill(int(pid), signal.SIGKILL)
            except ProcessLookupError:
                pass
        run("ip", "netns", "del", ns, check=False)
        shutil.rmtree(CONFIG / ns, ignore_errors=True)
    stale()
    for name in ("irepa", "irepb"):  # Half a cable, when an earlier build was cut off.
        run("ip", "link", "del", name, check=False)
    STATE.unlink(missing_ok=True)


def stale():
    """After a restart of the machine the namespaces are gone, but the folders with their settings are still on the disk.
    Only folders with the prefix of this program are touched, never those of irep-net or of the student."""
    live = set(names())
    for folder in CONFIG.glob("lab-*") if CONFIG.is_dir() else []:
        if folder.name not in live and re.fullmatch(r"lab-[a-z][a-z0-9-]{0,9}", folder.name) and not folder.is_symlink():
            shutil.rmtree(folder, ignore_errors=True)


def vlan(text):
    """A switch port: "10" is an access port, "trunk" carries every VLAN with its tag, "trunk 10,20" only these."""
    if not re.fullmatch(r"\d{1,4}|trunk( \d{1,4}(, ?\d{1,4})*)?", text):
        fail(f"VLAN “{text}”: write a number, trunk, or trunk 10,20.")
    ids = [int(x) for x in re.findall(r"\d+", text)]
    if any(not 0 < x < 4095 for x in ids):
        fail("A VLAN number is from 1 to 4094.")
    return text.startswith("trunk"), ids


def valid(topology):
    devices, links = topology.get("devices", []), topology.get("links", [])
    if len(devices) > 30 or len(links) > 60:
        fail("The limit is 30 devices and 60 cables.")
    seen, used = {}, {}
    for d in devices:
        if not re.fullmatch(r"[a-z][a-z0-9-]{0,9}", d.get("name", "")):
            fail(f"Device name “{d.get('name')}”: use up to 10 small letters, digits or -, starting with a letter.")
        if d["name"] in seen or d.get("kind") not in KINDS:
            fail(f"Device “{d['name']}” exists twice or has an unknown type.")
        seen[d["name"]] = d
        for r in d.get("routes", []):
            try:
                ipaddress.ip_network(r["to"] if r["to"] != "default" else "0.0.0.0/0")
                ipaddress.ip_address(r["via"])
            except ValueError as exc:
                fail(f"{d['name']}: route {r.get('to')} via {r.get('via')}: {exc}")
        for r in d.get("rules", []):
            if r.get("action") not in ("accept", "drop") or r.get("proto") not in ("any", "tcp", "udp", "icmp"):
                fail(f"{d['name']}: unknown firewall rule")
            for field in ("from", "to"):
                if r.get(field):
                    try:
                        ipaddress.ip_network(r[field], strict=False)
                    except ValueError as exc:
                        fail(f"{d['name']}: firewall rule: {exc}")
            if r.get("port") and (r["proto"] not in ("tcp", "udp") or not 0 < int(r["port"]) < 65536):
                fail(f"{d['name']}: a port needs TCP or UDP and a number from 1 to 65535")
        if d.get("dns"):
            try:
                ipaddress.ip_address(d["dns"])
            except ValueError as exc:
                fail(f"{d['name']}: DNS server: {exc}")
        for r in d.get("records", []):
            if not re.fullmatch(r"[A-Za-z0-9.-]{1,100}", r.get("name", "")):
                fail(f"{d['name']}: invalid DNS name")
            try:
                ipaddress.ip_address(r["address"])
            except ValueError as exc:
                fail(f"{d['name']}: DNS record: {exc}")
        for v in d.get("vlans", []):
            if not str(v.get("id", "")).isdigit() or not 0 < int(v["id"]) < 4095:
                fail(f"{d['name']}: a VLAN number is from 1 to 4094.")
            try:
                ipaddress.ip_interface(v.get("address") or "")
            except ValueError as exc:
                fail(f"{d['name']}: VLAN {v['id']}: {exc}")
        if len({(v.get("port"), int(v["id"])) for v in d.get("vlans", [])}) != len(d.get("vlans", [])):
            fail(f"{d['name']}: the same VLAN is there twice.")
        for r in d.get("dhcp", []):
            try:
                low, high = ipaddress.IPv4Address(r.get("start") or ""), ipaddress.IPv4Address(r.get("end") or "")
                for field in ("router", "dns"):
                    if r.get(field):
                        ipaddress.IPv4Address(r[field])
            except ValueError as exc:
                fail(f"{d['name']}: DHCP range: {exc}")
            if low > high:
                fail(f"{d['name']}: the DHCP range starts after its end.")
    for link in links:
        for end in (link["a"], link["b"]):
            device = seen.get(end["device"]) or fail(f"A cable leads to an unknown device: {end['device']}")
            if not re.fullmatch(r"[a-z][a-z0-9]{0,9}", end["port"]) or (end["device"], end["port"]) in used:
                fail(f"{end['device']}: interface {end['port']} is used twice or has an invalid name.")
            used[end["device"], end["port"]] = 1
            if end.get("vlan"):
                if device["kind"] != "switch":
                    fail(f"{end['device']}: only a switch port has a VLAN. On other devices add a VLAN interface.")
                vlan(end["vlan"])
            if end.get("address") == "dhcp" and device["kind"] != "switch":
                continue
            if end.get("address"):
                if device["kind"] == "switch":
                    fail(f"{end['device']}: a switch port has no IP address.")
                try:
                    ipaddress.ip_interface(end["address"])
                except ValueError as exc:
                    fail(f"{end['device']} {end['port']}: {exc}")
                if "/" not in end["address"]:
                    fail(f"{end['device']} {end['port']}: add the subnet, for example {end['address']}/24")
    for d in devices:
        for v in d.get("vlans", []):
            if (d["name"], v.get("port")) not in used:
                fail(f"{d['name']}: VLAN {v['id']} needs an interface with a cable.")
    return devices, links, seen


def rules(device):
    lines = []
    for r in device.get("rules", []):
        parts = [f"ip saddr {ipaddress.ip_network(r['from'], strict=False)}" if r.get("from") else "",
                 f"ip daddr {ipaddress.ip_network(r['to'], strict=False)}" if r.get("to") else "",
                 f"{r['proto']} dport {int(r['port'])}" if r.get("port") else "" if r["proto"] == "any" else f"meta l4proto {r['proto']}"]
        lines.append(" ".join(p for p in parts if p) + " counter " + r["action"])
    policy = "drop" if device.get("policy") == "drop" else "accept"
    return ("table inet lab {\n chain forward {\n type filter hook forward priority 0; policy " + policy + ";\n"
            "ct state established,related accept\n" + "\n".join(lines) + "\n }\n}\n")


def serve(ns, *args):
    env = {k: v for k, v in os.environ.items() if "proxy" not in k.lower()}
    return subprocess.Popen(["ip", "netns", "exec", ns, *args], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            start_new_session=True, env=env)


def leases(name):
    return Path(f"/run/irep-dhcp-{name}.leases")


def dhcp(interface):
    """A small DHCP client (RFC 2131). Runs inside a device: DISCOVER, OFFER, REQUEST, ACK are real packets. A lease outlives the session."""
    mac = bytes.fromhex(Path(f"/sys/class/net/{interface}/address").read_text().strip().replace(":", ""))
    call = os.urandom(4)
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, interface.encode())
    s.bind(("", 68))
    s.settimeout(1.5)
    name = Path("/etc/hostname").read_text().strip().encode()[:30]

    def ask(kind, extra=b""):
        packet = struct.pack("!BBBB4sHH4s4s4s4s16s64s128s4s", 1, 1, 6, 0, call, 0, 0x8000, b"", b"", b"", b"", mac, b"", b"", b"\x63\x82\x53\x63")
        s.sendto(packet + bytes((53, 1, kind)) + extra + bytes((55, 4, 1, 3, 6, 51, 12, len(name))) + name + b"\xff", ("255.255.255.255", 67))
        while True:
            answer = s.recv(2048)
            if answer[:1] != b"\x02" or answer[4:8] != call:
                continue
            options, at = {}, 240
            while at < len(answer) and answer[at] != 255:
                if answer[at]:
                    options[answer[at]] = answer[at + 2:at + 2 + answer[at + 1]]
                    at += 1 + answer[at + 1]
                at += 1
            if options.get(53) == b"\x06":
                fail("The DHCP server refused the address.")
            if options.get(53) == bytes((kind + 1 if kind == 1 else 5,)):
                return answer[16:20], options

    # Without an address, the kernel takes every answer for a false sender and drops it. This check pauses while asking.
    checks = {f: f.read_text() for f in (Path("/proc/sys/net/ipv4/conf", x, "rp_filter") for x in ("all", interface))}
    try:
        for f in checks:
            f.write_text("0")
        for _ in range(3):
            try:
                address, options = ask(1)
                address, options = ask(3, bytes((50, 4)) + address + (bytes((54, 4)) + options[54] if 54 in options else b""))
                break
            except TimeoutError:
                continue
        else:
            fail(f"{interface}: no DHCP server answered")
    finally:
        for f, value in checks.items():
            f.write_text(value)
    own = f"{socket.inet_ntoa(address)}/{ipaddress.ip_network('0.0.0.0/' + socket.inet_ntoa(options[1])).prefixlen}"
    run("ip", "addr", "flush", "dev", interface)
    run("ip", "addr", "add", own, "dev", interface)
    if 3 in options:
        run("ip", "route", "replace", "default", "via", socket.inet_ntoa(options[3][:4]))
    if 6 in options and not Path("/etc/resolv.conf").read_text().strip():
        Path("/etc/resolv.conf").write_text(f"nameserver {socket.inet_ntoa(options[6][:4])}\noptions timeout:2 attempts:1\n")
    return dict(address=own, router=socket.inet_ntoa(options[3][:4]) if 3 in options else None)


def apply(topology):
    """Build the whole network, or leave none behind. A network that is up already is built again."""
    devices, links, seen = valid(topology)
    down()
    try:
        return build(topology, devices, links, seen)
    except BaseException:
        down()
        raise


def build(topology, devices, links, seen):
    warnings = []
    for d in devices:
        ns = "lab-" + d["name"]
        run("ip", "netns", "add", ns)
        run("ip", "link", "set", "lo", "up", ns=ns)
        folder = CONFIG / ns
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "resolv.conf").write_text(f"nameserver {d['dns']}\noptions timeout:2 attempts:1\n" if d.get("dns") else "")
        (folder / "hostname").write_text(d["name"] + "\n")
        if d["kind"] == "switch":
            run("ip", "link", "add", "br0", "type", "bridge", ns=ns)
            run("ip", "link", "set", "br0", "up", ns=ns)
        if d["kind"] in ("router", "firewall"):
            run("sysctl", "-qw", "net.ipv4.ip_forward=1", ns=ns)
    tagged = {end["device"] for link in links for end in (link["a"], link["b"]) if end.get("vlan")}
    for name in tagged:
        run("ip", "link", "set", "br0", "type", "bridge", "vlan_filtering", "1", ns="lab-" + name)
    for link in links:
        a, b = link["a"], link["b"]
        # Made with free names first: "eth0" already exists on the machine itself.
        run("ip", "link", "add", "irepa", "type", "veth", "peer", "name", "irepb")
        for name, end in (("irepa", a), ("irepb", b)):
            ns = "lab-" + end["device"]
            # An own address per port. The system would derive it from the temporary name, the same one for every cable.
            mac = "02:" + ":".join(re.findall("..", hashlib.sha256(f"{ns}/{end['port']}".encode()).hexdigest()[:10]))
            run("ip", "link", "set", name, "address", mac)
            run("ip", "link", "set", name, "netns", ns, "name", end["port"])
            if seen[end["device"]]["kind"] == "switch":
                run("ip", "link", "set", end["port"], "master", "br0", ns=ns)
                if end["device"] in tagged:
                    trunk, ids = vlan(end.get("vlan") or "1")
                    if ids != [1]:
                        run("bridge", "vlan", "del", "dev", end["port"], "vid", "1", ns=ns)
                    for x in ids if ids else ["2-4094"]:
                        run("bridge", "vlan", "add", "dev", end["port"], "vid", x, *([] if trunk else ["pvid", "untagged"]), ns=ns)
                    if trunk and not ids:  # The native VLAN, without a tag, as on most switches.
                        run("bridge", "vlan", "add", "dev", end["port"], "vid", "1", "pvid", "untagged", ns=ns)
            elif end.get("address") and end["address"] != "dhcp":
                run("ip", "addr", "add", end["address"], "dev", end["port"], ns=ns)
            run("ip", "link", "set", end["port"], "up", ns=ns)
    for d in devices:
        ns = "lab-" + d["name"]
        for v in d.get("vlans", []):  # "Router on a stick": one cable, one interface for each VLAN.
            name = f"{v['port']}.{int(v['id'])}"
            run("ip", "link", "add", "link", v["port"], "name", name, "type", "vlan", "id", int(v["id"]), ns=ns)
            run("ip", "addr", "add", v["address"], "dev", name, ns=ns)
            run("ip", "link", "set", name, "up", ns=ns)
        if d["kind"] == "firewall":
            run("nft", "-f", "-", ns=ns, stdin=rules(d))
        if d.get("http"):
            page = Path("/run/irep-www", d["name"])
            page.mkdir(parents=True, exist_ok=True)
            (page / "index.html").write_text(f"Hello from {d['name']}\n")
            serve(ns, "python3", "-m", "http.server", str(int(d["http"])), "-d", str(page))
        if d.get("records") or d.get("dhcp"):
            leases(d["name"]).unlink(missing_ok=True)
            own = serve(ns, "dnsmasq", "--keep-in-foreground", "--conf-file=/dev/null", "--pid-file=", "--no-hosts", "--no-resolv", "--user=root",
                        *(f"--host-record={r['name']},{r['address']}" for r in d.get("records", [])),
                        *(["--dhcp-authoritative", "--no-ping", f"--dhcp-leasefile={leases(d['name'])}"] if d.get("dhcp") else []),
                        *(x for i, r in enumerate(d.get("dhcp", [])) for x in (
                            f"--dhcp-range=set:n{i},{r['start']},{r['end']},12h",
                            f"--dhcp-option=tag:n{i},3" + ("," + r["router"] if r.get("router") else ""),
                            f"--dhcp-option=tag:n{i},6" + ("," + r["dns"] if r.get("dns") else ""))))
            time.sleep(0.2)
            if own.poll() is not None:
                warnings.append(f"{d['name']}: the DNS and DHCP server did not start. Check its addresses and ranges.")
    down_links = {(e["device"], e["port"]) for link in links if link.get("down") for e in (link["a"], link["b"])}
    asking = [e for link in links for e in (link["a"], link["b"]) if e.get("address") == "dhcp" and (e["device"], e["port"]) not in down_links]
    if asking:
        time.sleep(0.4)
        with ThreadPoolExecutor(8) as pool:
            done = pool.map(lambda e: subprocess.run(["ip", "netns", "exec", "lab-" + e["device"], "python3", __file__, "dhcp", e["port"]], capture_output=True, text=True), asking)
            warnings += [f"{e['device']}: {d.stderr.strip()}" for e, d in zip(asking, done) if d.returncode]
    for d in devices:
        ns = "lab-" + d["name"]
        for r in d.get("routes", []):
            # As on a real device, a route that cannot work yet does not stop the rest of the network.
            done = subprocess.run(["ip", "netns", "exec", ns, "ip", "route", "replace", r["to"], "via", r["via"]], capture_output=True, text=True)
            if done.returncode:
                warnings.append(f"{d['name']}: route {r['to']} via {r['via']} is not active. {done.stderr.strip().removeprefix('Error: ')}")
    for link in links:  # Last, because routes need a connected cable when they are added.
        if link.get("down"):
            for end in (link["a"], link["b"]):
                run("ip", "link", "set", end["port"], "down", ns="lab-" + end["device"])
    STATE.write_text(json.dumps(topology))
    time.sleep(0.6)  # Servers and bridge ports need a moment.
    return dict(status(), warnings=warnings)


def status():
    """What the kernel reports now, including changes made by hand in a device terminal."""
    if not STATE.exists():
        return dict(up=False, devices={})
    devices = {}
    for ns in names():
        ports = []
        for row in json.loads(run("ip", "-j", "-s", "addr", ns=ns, check=False) or "[]"):
            if row.get("ifname") in ("lo", None):
                continue
            stats = row.get("stats64") or {}
            ports.append(dict(name=row["ifname"], state=row["operstate"], mac=row.get("address"), rx=stats.get("rx", {}).get("bytes"), tx=stats.get("tx", {}).get("bytes"),
                              addresses=[f"{a['local']}/{a['prefixlen']}" for a in row["addr_info"] if a["family"] == "inet"]))
        if (Path("/etc/netns", ns).exists() and any(p["name"] == "br0" for p in ports)):
            tags = {}
            for row in json.loads(run("bridge", "-j", "vlan", "show", ns=ns, check=False) or "[]"):
                tags[row["ifname"]] = ", ".join(f"{v['vlan']}{'-' + str(v['vlanEnd']) if v.get('vlanEnd') else ''}{'' if 'Egress Untagged' in v.get('flags', []) else ' tagged'}" for v in row["vlans"])
            for p in ports:
                p["vlans"] = tags.get(p["name"], "")
        neighbours = [line.replace(" lladdr", "").strip() for line in run("ip", "neigh", ns=ns, check=False).splitlines()]
        given = [dict(address=x[2], name=x[3], mac=x[1]) for x in map(str.split, leases(ns[4:]).read_text().splitlines()) if len(x) > 3] if leases(ns[4:]).exists() else []
        routes = [r.strip() for r in run("ip", "route", ns=ns, check=False).splitlines()]
        listening = [line.split()[3] for line in run("ss", "-Hltn", ns=ns, check=False).splitlines()]
        devices[ns[4:]] = dict(ports=ports, routes=routes, listening=listening, neighbours=neighbours, leases=given)
    return dict(up=True, devices=devices, topology=json.loads(STATE.read_text()))


def diagnose(start, goal):
    """Follows the way of a packet, step by step, and says what to look at when a step fails. Every answer comes from the devices."""
    live = status()
    if start not in live["devices"]:
        fail("Start the network and choose a device.")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.-]{0,100}", goal or ""):
        fail("Write an address or a name as the destination.")
    ns, steps = "lab-" + start, []

    def step(name, ok, text, advice=""):
        steps.append(dict(name=name, ok=bool(ok), text=text, advice="" if ok else advice))
        return ok

    def ping(where, target):
        return subprocess.run(["ip", "netns", "exec", where, "ping", "-n", "-c", "2", "-i", "0.2", "-W", "1", target], capture_output=True).returncode == 0

    def drops():
        rows = {}
        for d in live["topology"]["devices"]:
            if d["kind"] == "firewall":
                rows[d["name"]] = sum(int(n) for n in re.findall(r"counter packets (\d+) bytes \d+ drop", run("nft", "list", "table", "inet", "lab", ns="lab-" + d["name"], check=False)))
        return rows

    ports = [p for p in live["devices"][start]["ports"] if p["name"] != "br0"]
    if not step("Cable", any(p["state"] == "UP" for p in ports), ", ".join(f"{p['name']} {p['state']}" for p in ports) or "No interface", "Connect the device with a cable, and check that the cable is not switched off."):
        return steps
    if not step("Address", any(p["addresses"] for p in ports), ", ".join(a for p in ports for a in p["addresses"]) or "None", "Give the interface an address such as 10.0.1.5/24, or dhcp when a DHCP server is in the same network."):
        return steps
    target = goal
    try:
        ipaddress.ip_address(goal)
    except ValueError:
        found = [x for x in run("dig", "+short", "+time=1", "+tries=1", goal, ns=ns, check=False).split() if re.fullmatch(r"[\d.]+", x)]
        if not step("Name", found, f"{goal} is {found[0]}" if found else f"{goal} was not found", "Check the DNS server of this device, the record on that server, and that the server can be reached."):
            return steps
        target = found[0]
    way = subprocess.run(["ip", "netns", "exec", ns, "ip", "route", "get", target], capture_output=True, text=True)
    if not step("Route", way.returncode == 0, way.stdout.split("\n")[0].strip() if way.returncode == 0 else f"No route to {target}", f"Add a route on {start}: default via the address of its router."):
        return steps
    via = re.search(r" via (\S+)", way.stdout)
    if via and not step("Gateway", ping(ns, via[1]), f"{via[1]} answers" if ping(ns, via[1]) else f"{via[1]} does not answer", "Check the address of the gateway, its cable, and that both devices are in the same subnet and VLAN."):
        return steps
    before = drops()
    ok = ping(ns, target)
    blocked = [name for name, n in drops().items() if n > before.get(name, 0)]
    advice = "Check the cables, VLANs and routes on the way."
    source = re.search(r" src (\S+)", way.stdout)
    owner = next((n for n, d in live["devices"].items() if any(a.split("/")[0] == target for p in d["ports"] for a in p["addresses"])), None)
    if blocked:
        advice = f"The firewall {', '.join(blocked)} dropped packets of this test. Look at its rules."
    elif not owner:
        advice = f"No device in this network has the address {target}."
    elif source and subprocess.run(["ip", "netns", "exec", "lab-" + owner, "ip", "route", "get", source[1]], capture_output=True).returncode:
        advice = f"{owner} has no route back to {source[1]}. Add a route on {owner}."
    elif any(d["kind"] == "firewall" and d.get("policy") == "drop" for d in live["topology"]["devices"]):
        advice = "A firewall blocks all other traffic. Allow this traffic there."
    step("Destination", ok, f"{target} answers" if ok else f"{target} does not answer", advice)
    return steps


def main(action):
    if action == "diagnose":
        asked = json.load(sys.stdin)
        return dict(steps=diagnose(asked.get("from", ""), asked.get("to", "")))
    if action == "apply":
        return apply(json.load(sys.stdin))
    if action == "down":
        down()
    elif action != "status":
        fail("Use apply, status or down")
    return status()


if __name__ == "__main__":
    if sys.argv[1:2] == ["dhcp"]:  # Started by apply, which holds the lock, or by the student in a device terminal.
        try:
            print(json.dumps(dhcp(sys.argv[2])))
        except (Failed, OSError, IndexError) as exc:
            raise SystemExit(str(exc))
        raise SystemExit
    try:
        with open("/run/irep-net.lock", "w") as lock:  # Two tabs, or a second click: one after the other.
            fcntl.flock(lock, fcntl.LOCK_EX)
            print(json.dumps(main(sys.argv[1])))
    except Failed as exc:
        raise SystemExit(str(exc))
    except Exception:  # The student gets one sentence. The details stay in the machine's journal.
        subprocess.run(["logger", "-t", "irep-net", "-p", "user.err"], input=traceback.format_exc(), text=True)
        raise SystemExit("The network could not be built. Press Apply again. If it fails again, restart the workspace.")
