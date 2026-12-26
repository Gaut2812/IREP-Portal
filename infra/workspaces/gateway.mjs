import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
import net from "node:net";
import { Transform } from "node:stream";
const portal = process.env.PORTAL;
// The lab domain. Every screen and preview has its own host name below it, so that student programs share nothing.
const labs = process.env.LAB_ORIGIN || "http://localhost:19842";
const local = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/, secure = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$/;
if (!(local.test(portal) && local.test(labs)) && !(secure.test(portal) && secure.test(labs)))
  throw Error("PORTAL and LAB_ORIGIN must both be local addresses, or both https addresses");
const scheme = labs.split("//")[0], suffix = "." + labs.split("//")[1];
const lab = (host = "") => host.endsWith(suffix) && /^[abp][a-f0-9]{32}$/.test(host.slice(0, -suffix.length));
const sessions = new Map();
const spent = new Map(); // Bridge tickets that were used, until they expire.
function route(req) {
  const host = req.headers.host;
  if (
    !lab(host) ||
    !req.url.startsWith("/") ||
    req.url.startsWith("//")
  )
    return;
  try {
    const r = JSON.parse(
      fs.readFileSync("/routes/" + host.split(".")[0], "utf8"),
    );
    if (Date.now() >= r.until * 1000) return;
    return { ...r, host };
  } catch {
    return;
  }
}
/** The portal's own lab screens open one WebSocket per ticket. No cookie is involved. */
function bridged(req, r) {
  const ticket = req.headers["sec-websocket-protocol"]?.match(/^irep\.([a-f0-9]{64})$/)?.[1];
  const until = ticket && Object.hasOwn(r?.tickets ?? {}, ticket) ? r.tickets[ticket] * 1000 : 0;
  if (req.headers.origin !== portal || req.url !== "/ws" || Date.now() > until || spent.has(ticket)) return false;
  spent.set(ticket, until);
  return true;
}
function authorized(req, r) {
  if (!r || sessions.get(r.host)?.session !== r.session) return false;
  const origin = req.headers.origin;
  if (origin && origin !== scheme + "//" + r.host) return false;
  if (!origin && (req.headers.upgrade || !["GET", "HEAD"].includes(req.method)))
    return false;
  return req.headers.cookie
    ?.split(/;\s*/)
    .includes("__Host-irep=" + sessions.get(r.host).secret);
}
function target(req, r) {
  const headers = {
    host: r.host,
    "x-forwarded-proto": scheme.slice(0, -1),
    "x-forwarded-host": r.host,
  };
  for (const k of [
    "content-type",
    "accept",
    "accept-encoding",
    "accept-language",
    "content-length",
    "range",
    "user-agent",
    "origin",
    "if-none-match",
    "if-modified-since",
    "sec-websocket-key",
    "sec-websocket-version",
    "sec-websocket-protocol",
    "sec-websocket-extensions",
  ]) {
    if (req.headers[k]) headers[k] = req.headers[k];
  }
  if (r.token) headers.authorization = "token " + r.token;
  return {
    host: r.ip,
    port: r.port,
    method: req.method,
    path: req.url,
    headers,
    // An application port is reached through the workspace's own relay, which wants to know the port first.
    ...(r.app ? { createConnection: () => { const s = net.connect(r.port, r.ip); s.write("PORT " + r.app + "\n"); return s; } } : { agent: false }),
  };
}
/** Runs in the student's own page inside the preview, and reports its console to the portal around it. */
const consoleRelay = `(() => {
  const send = (level, args) => {
    const text = args.map((a) => {
      if (typeof a === "string") return a;
      if (a instanceof Error) return a.stack || String(a);
      try { return JSON.stringify(a) ?? String(a); } catch { return String(a); }
    }).join(" ").slice(0, 5000);
    parent.postMessage({ irepConsole: { level, text } }, ${JSON.stringify(portal)});
  };
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    const real = console[level];
    console[level] = (...args) => { real.apply(console, args); send(level, args); };
  }
  addEventListener("error", (e) => send("error", [e.message ? e.message + " (" + (e.filename || "").replace(location.origin, "") + ":" + e.lineno + ")" : "Could not load " + (e.target.src || e.target.href)]), true);
  addEventListener("unhandledrejection", (e) => send("error", ["Unhandled promise rejection:", e.reason]));
  parent.postMessage({ irepConsole: { level: "page", text: location.pathname + location.search } }, ${JSON.stringify(portal)});
})();`;
/** Adds the script right after <head>, or after the doctype when a page has no head. Works on a stream. */
function withConsole() {
  const tag = Buffer.from('<script src="/__irep/console.js"></script>');
  let held = Buffer.alloc(0);
  let done = false;
  const place = (last) => {
    const text = held.toString("latin1");
    const at = text.match(/<head(\s[^>]*)?>/i) ?? ((last || held.length > 8192) && (text.match(/<!doctype[^>]*>/i) ?? { index: 0, 0: "" }));
    if (!at) return;
    done = true;
    const cut = at.index + at[0].length;
    return Buffer.concat([held.subarray(0, cut), tag, held.subarray(cut)]);
  };
  return new Transform({
    transform(chunk, _, next) {
      if (done) return next(null, chunk);
      held = Buffer.concat([held, chunk]);
      next(null, place(false));
    },
    flush(next) {
      next(null, done ? undefined : place(true));
    },
  });
}
function watch(req, socket) {
  const timer = setInterval(() => {
    if (!route(req)) socket.destroy();
  }, 2000);
  socket.once("close", () => clearInterval(timer));
}
const server = http.createServer(async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "frame-ancestors 'self' " +
      portal +
      "; " +
      (req.headers.host?.startsWith("p")
        ? "connect-src 'self' " + (scheme === "https:" ? "wss://" : "ws://") + req.headers.host + "; form-action 'self'"
        : ""),
  );
  if (req.headers.host === "127.0.0.1:19842" && req.url === "/health")
    return res.end("OK");
  const r = route(req);
  const deny = () => {
    res.writeHead(403);
    res.end("Workspace access expired. Reconnect from IREP.");
  };
  if (!r || r.tickets) return deny();
  if (req.url === "/__irep" && req.method === "POST") {
    if (
      req.headers.origin !== portal ||
      Number(req.headers["content-length"]) > 256
    )
      return deny();
    let body = "";
    try {
      for await (const b of req) {
        body += b;
        if (body.length > 256) return deny();
      }
    } catch {
      return deny();
    }
    if (
      sessions.get(r.host)?.ticket === r.ticket ||
      Date.now() > r.grant * 1000 ||
      new URLSearchParams(body).get("ticket") !== r.ticket
    )
      return deny();
    const secret = crypto.randomBytes(32).toString("hex");
    // The host name is stable per project, so a page refresh keeps editor state. Each ticket still works once.
    sessions.set(r.host, { secret, ticket: r.ticket, session: r.session });
    res.writeHead(303, {
      "Set-Cookie":
        "__Host-irep=" +
        secret +
        "; HttpOnly; Secure; SameSite=None; Partitioned; Path=/",
      location: r.path,
    });
    return res.end();
  }
  if (!authorized(req, r)) return deny();
  const page = r.host.startsWith("p") && req.headers["sec-fetch-dest"] === "iframe";
  if (r.host.startsWith("p") && req.url === "/__irep/console.js")
    return res.writeHead(200, { "content-type": "text/javascript" }).end(consoleRelay);
  const options = target(req, r);
  if (page) delete options.headers["accept-encoding"]; // The page is changed below.
  const upstream = http.request(options, (answer) => {
    const h = {};
    for (const key of [
      "content-type",
      "content-length",
      "content-encoding",
      "content-disposition",
      "content-range",
      "accept-ranges",
      "etag",
      "last-modified",
      "vary",
      "cross-origin-opener-policy",
      "cross-origin-embedder-policy",
      "cross-origin-resource-policy",
      "x-content-type-options",
    ])
      if (answer.headers[key]) h[key] = answer.headers[key];
    const loc = answer.headers.location;
    if (loc) {
      try {
        const url = new URL(loc, scheme + "//" + r.host + req.url);
        if (url.origin !== scheme + "//" + r.host || url.searchParams.has("token"))
          return deny();
        h.location = url.href;
      } catch {
        return deny();
      }
    }
    const csp = answer.headers["content-security-policy"];
    if (typeof csp === "string")
      res.appendHeader(
        "Content-Security-Policy",
        csp.replace(
          /frame-ancestors[^;]*/gi,
          "frame-ancestors 'self' " + portal,
        ),
      );
    if (page && /^text\/html/.test(h["content-type"]) && !h["content-encoding"]) {
      delete h["content-length"];
      delete h.etag;
      res.writeHead(answer.statusCode, h);
      return answer.pipe(withConsole()).pipe(res);
    }
    res.writeHead(answer.statusCode, h);
    answer.pipe(res);
  });
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end("Service unavailable. Retry inside IREP.");
  });
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
});
server.on("upgrade", (req, socket, head) => {
  socket.on("error", () => socket.destroy());
  const r = route(req);
  if (!(r?.tickets ? bridged(req, r) : authorized(req, r)) || req.headers.upgrade?.toLowerCase() !== "websocket")
    return socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  const opts = target(req, r);
  Object.assign(opts.headers, { connection: "Upgrade", upgrade: "websocket" });
  const client = http.request(opts);
  client.on("upgrade", (res, peer, buf) => {
    const lines = [
      "HTTP/1.1 101 Switching Protocols",
      "Connection: Upgrade",
      "Upgrade: websocket",
    ];
    for (const key of [
      "sec-websocket-accept",
      "sec-websocket-protocol",
      "sec-websocket-extensions",
    ])
      if (res.headers[key]) lines.push(key + ": " + res.headers[key]);
    socket.write(lines.join("\r\n") + "\r\n\r\n");
    peer.write(head);
    socket.write(buf);
    watch(req, socket);
    socket.on("close", () => peer.destroy());
    peer.on("error", () => socket.destroy());
    peer.on("close", () => socket.destroy());
    peer.pipe(socket).pipe(peer);
  });
  client
    .on("response", () => socket.destroy())
    .on("error", () => socket.destroy())
    .end();
});
setInterval(() => {
  for (const [ticket, until] of spent) if (Date.now() > until) spent.delete(ticket);
  for (const host of sessions.keys())
    if (!route({ headers: { host }, url: "/" })) sessions.delete(host);
}, 30000);
server.listen(19842);
