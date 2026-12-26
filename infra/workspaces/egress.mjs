// The only way out of a workspace: approved hosts, chosen per environment by the manager.
//   3128  HTTPS tunnels (CONNECT 443) and plain HTTP downloads, for apt whose packages are signed
//   53    DNS that answers for approved names only, so that DNS cannot carry data out either
import dgram from "node:dgram";
import dns from "node:dns/promises";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";

const perClient = Number(process.env.CONNECTIONS || 96);
const open = new Map();
const plain = (ip) => ip.replace(/^::ffff:/, "");
/** /routes/egress-<address> is written by the manager before a workspace starts. Without it nothing is allowed. */
function approved(client, host) {
  try {
    const rules = JSON.parse(fs.readFileSync("/routes/egress-" + plain(client), "utf8"));
    return rules.some((rule) => (rule.startsWith("*.") ? host.endsWith(rule.slice(1)) : host === rule));
  } catch {
    return false;
  }
}
const blocked = new net.BlockList();
for (const [ip, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
]) blocked.addSubnet(ip, bits);
/** Connect to an approved name. It must never lead back into a private network. If one address does not answer, try the next. */
async function dial(host, port) {
  const found = (await dns.resolve4(host)).filter((a) => !blocked.check(a));
  for (const ip of found.slice(0, 4)) {
    const socket = await new Promise((done) => {
      const attempt = net.connect(port, ip);
      const failed = () => (attempt.destroy(), done());
      attempt.setTimeout(3000, failed);
      attempt.once("error", failed);
      attempt.once("connect", () => {
        attempt.setTimeout(0);
        attempt.off("timeout", failed);
        attempt.off("error", failed);
        done(attempt);
      });
    });
    if (socket) return socket;
    console.log("NO ANSWER", host.slice(0, 120), ip);
  }
  throw Error("No address answers");
}
function admit(client, socket) {
  if ((open.get(client) ?? 0) >= perClient) return false;
  open.set(client, (open.get(client) ?? 0) + 1);
  socket.once("close", () => {
    const left = open.get(client) - 1;
    if (left) open.set(client, left);
    else open.delete(client);
  });
  return true;
}

const server = http.createServer(async (req, res) => {
  if (req.url === "/health") return res.end("OK");
  const refuse = (status, text) => res.writeHead(status, { "Content-Type": "text/plain" }).end(text + "\n");
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return refuse(400, "Use this address as a proxy.");
  }
  const client = req.socket.remoteAddress;
  if (url.protocol !== "http:" || (url.port && url.port !== "80") || !["GET", "HEAD"].includes(req.method) || !approved(client, url.hostname)) {
    console.log("DENY", plain(client), req.method, url.hostname.slice(0, 120));
    return refuse(403, "Host not approved by IREP for this lab.");
  }
  try {
    const headers = { ...req.headers, host: url.host, connection: "close" };
    delete headers["proxy-connection"];
    const link = await dial(url.hostname, 80);
    const upstream = http.request({ createConnection: () => link, method: req.method, path: url.pathname + url.search, headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    upstream.setTimeout(60000, () => upstream.destroy());
    upstream.on("error", () => (res.headersSent ? res.destroy() : refuse(502, "Host unreachable.")));
    res.on("close", () => upstream.destroy());
    upstream.end();
  } catch {
    refuse(502, "Host unreachable.");
  }
});
server.on("connect", async (req, socket, head) => {
  const client = socket.remoteAddress;
  const refuse = (status, reason) => socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`);
  socket.on("error", () => socket.destroy());
  const [host, port] = req.url.toLowerCase().split(":");
  if (port !== "443" || !approved(client, host)) {
    console.log("DENY", plain(client), req.url.slice(0, 120));
    return refuse(403, "Host not approved by IREP");
  }
  if (!admit(client, socket)) return refuse(429, "Too many connections");
  try {
    const upstream = await dial(host, 443);
    upstream.setTimeout(120000, () => upstream.destroy());
    upstream.on("error", () => socket.destroy());
    upstream.on("close", () => socket.destroy());
    socket.on("close", () => upstream.destroy());
    if (socket.destroyed) return upstream.destroy();
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    upstream.write(head);
    upstream.pipe(socket).pipe(upstream);
  } catch {
    refuse(502, "Host unreachable");
  }
});
server.listen(3128);

const resolver = dgram.createSocket("udp4");
resolver.on("message", async (query, from) => {
  try {
    // One question: 12 byte header, labels, type, class.
    let at = 12;
    const labels = [];
    while (query[at]) {
      labels.push(query.toString("latin1", at + 1, at + 1 + query[at]));
      at += query[at] + 1;
    }
    const question = query.subarray(12, at + 5);
    const type = query.readUInt16BE(at + 1);
    const name = labels.join(".").toLowerCase();
    let answers = [];
    let code = 0;
    if (!approved(from.address, name)) code = 5; // REFUSED
    else if (type === 1) answers = (await dns.resolve4(name)).filter((a) => !blocked.check(a));
    const header = Buffer.alloc(12);
    query.copy(header, 0, 0, 2);
    header.writeUInt16BE(0x8180 | code, 2);
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(answers.length, 6);
    const records = answers.map((a) => Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, ...a.split(".").map(Number)]));
    resolver.send(Buffer.concat([header, question, ...records]), from.port, from.address);
  } catch {
    const reply = Buffer.from(query);
    if (reply.length < 12) return;
    reply.writeUInt16BE(0x8182, 2); // SERVFAIL
    resolver.send(reply, from.port, from.address);
  }
});
resolver.on("error", (e) => console.error("DNS", e.message));
resolver.bind(53);
