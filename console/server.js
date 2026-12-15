// server.js - the Atum Console.
//
// A small, dependency free control panel for the Atum instances in this
// namespace. It talks to the Kubernetes API with the pod's service account
// token; every permission it has is namespace scoped.
//
// The API server accepts YAML request bodies, so the instance template is
// split on document separators and posted as-is - no YAML parser needed.
//
//   GET    /healthz
//   GET    /api/state              instances, secrets and policy in one call
//   POST   /api/instances           {name, model?, password?}   -> create
//   DELETE /api/instances/:name                                -> destroy
//   GET    /api/instances/:name/logs                           -> pod logs
//   GET    /api/secrets                                          -> names only
//   PUT    /api/secrets/:name       {value, hosts, header, ...} -> set
//   DELETE /api/secrets/:name                                  -> remove
//   GET    /api/models                                           -> known models
//
// Static files are served from ./public.

import { createServer, request } from "node:http";
import {
  readFileSync,
  existsSync,
  statSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { gunzipSync, createGunzip } from "node:zlib";
import { join, extname } from "node:path";
import { randomBytes, createHash, createPrivateKey } from "node:crypto";
import { spawn } from "node:child_process";
import { connect as netConnect } from "node:net";
import {
  DEFAULT_MEMORY,
  appHost as appHostIn,
  appName,
  memoryLimit,
  render,
  usageBytes,
  usageMillicores,
} from "./units.js";
import { issue, newCa } from "./sshca.js";
import { createV1, hashToken, errorEnvelope } from "./v1.js";
// Flat, not ./lib/: the published payload puts every module beside server.js.
import { usageRange } from "./history-store.js";
import { parseUsageRange } from "./usage-range.js";
import { createMcp, MCP_PATH } from "./mcp.js";
import {
  SESSION_COOKIE,
  createLoginThrottle,
  isPublicPath,
  parseCookies,
  sessionCookie,
  sessionUser,
  sessionValue,
  validCredentials,
  verifySession,
  sessionName,
  userSessionValue,
} from "./auth.js";
import { loginAttempt, logoutAttempt } from "./login.js";
import {
  authorize,
  invalidInstanceName,
  ROUTE_CAPABILITIES,
} from "./access.js";
import { actorKey, sessionOwnedBy } from "./terminal-owner.js";
import { versionInfo } from "./versions.js";
import { adminCaller } from "./admin-auth.js";
import { ragRoutes } from "./rag-routes.js";
import { historyRoutes } from "./history-routes.js";
import { endDestroy, startHistoryLoop, syncBeforeDestroy } from "./history-sync.js";
import {
  authenticate,
  createUser,
  deleteUser,
  getUser,
  listTokens,
  listUsers,
  readTokens,
  readUsers,
  touchToken,
  updateUser,
} from "./accounts.js";
import {
  ROLE_NAMES,
  capabilitiesOf,
  isRole,
  lastAdminProblem,
  roleCan,
} from "./users.js";
import { workspaceLocation, workspacePath } from "./workspace-path.js";
import { FILE_POLICY, SECURITY_HEADERS } from "./headers.js";
import { transition } from "./health.js";

import {
  PORT,
  NAMESPACE,
  BASE_DOMAIN,
  CONSOLE_PASSWORD,
  CONSOLE_USER,
  CONSOLE_VERSION,
  ACCESS_LOG,
  PUBLIC_DIR,
  SSH_USER,
  CONSOLE_HOST,
  CONSOLE_SCHEME,
  k8s,
  getDeployment,
  readJson,
  send,
  auditLines,
  auditLog,
  AUDIT_LIMIT,
  readAudit,
  audit,
  newestCachedVersion,
  cachedVersions,
  INSTANCE_PREFIX,
} from "./core.js";
import {
  PROVIDER_PRESETS,
  listProviders,
  saveProvider,
  testProvider,
  refreshProvider,
  refreshAllProviders,
  listSecrets,
  readPolicy,
  readSecretValues,
  setSecret,
} from "./providers.js";
import { podMetrics } from "./metrics.js";
import {
  readSshKey,
  ensureSshCa,
  appHost,
  readWebPorts,
  exposePort,
  unexposePort,
  callerInstance,
  streamFromInstance,
  instanceOrigin,
  instancePassword,
  instanceAuthHeader,
  instanceRequest,
  ensureSession,
  listInstances,
  waitForInstance,
  instanceModel,
  instanceProviders,
  instanceExists,
  latestSession,
  setLastSession,
  instanceUsage,
  usageSummary,
  createInstance,
  duplicateInstance,
  destroyInstance,
  hibernateInstance,
  wakeInstance,
  upgradeInstance,
  instanceIsAsleep,
  asleepError,
  instanceLogs,
  writeSshConfig,
} from "./instances.js";






// --- api tokens -------------------------------------------------------------
// Named, scoped tokens for the v1 API, hashed at rest. A token cannot create
// another token: that needs the console's own password.
async function readApiTokens() {
  try {
    const secret = await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/atum-api-tokens`);
    const raw = Buffer.from(secret.data?.["tokens.json"] || "", "base64").toString("utf8");
    const tokens = raw ? JSON.parse(raw) : {};
    // A token minted by an mcp.sh that was killed must not live forever.
    const now = Date.now();
    let changed = false;
    for (const [name, entry] of Object.entries(tokens)) {
      const expires = entry?.expires ? Date.parse(entry.expires) : NaN;
      if (Number.isFinite(expires) && expires <= now) {
        delete tokens[name];
        changed = true;
      }
    }
    if (changed) await writeApiTokens(tokens).catch(() => {});
    return tokens;
  } catch {
    return {};
  }
}

async function writeApiTokens(tokens) {
  const secret = {
    apiVersion: "v1",
    kind: "Secret",
    metadata: { name: "atum-api-tokens", namespace: NAMESPACE },
    type: "Opaque",
    data: { "tokens.json": Buffer.from(JSON.stringify(tokens), "utf8").toString("base64") },
  };
  await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/atum-api-tokens`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(secret),
  }).catch(async (err) => {
    if (err.status !== 404) throw err;
    await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(secret),
    });
  });
}

// --- the ssh config --------------------------------------------------------
// One plain SSH entry per instance, named after it. The entry exists exactly
// as long as the instance does - destroying the instance removes it.


// What a secret is allowed to reach, for the trail. The value never is.
function listHosts(body) {
  const hosts = Array.isArray(body?.hosts) ? body.hosts : [];
  return hosts.length ? `${hosts.length} host(s)` : "no hosts";
}

// --- pairing ---------------------------------------------------------------
// The instance exposes itself through a remote tunnel for as long as it
// runs: the container runs "opencode pair --remote" next to the server, so
// the tunnel lives in the instance's own pod and dies with it.
//


async function pairState(name) {
  const dep = await getDeployment(name).catch(() => null);
  const container = (dep?.spec?.template?.spec?.containers || []).find(
    (c) => c.name === "opencode",
  );
  const exposed =
    (container?.env || []).find((e) => e.name === "ATUM_EXPOSE")?.value === "true";

  const pods = await k8s(
    `/api/v1/namespaces/${NAMESPACE}/pods?labelSelector=app.kubernetes.io/instance%3D${name}`,
  ).catch(() => null);
  // The newest pod, so a rolling replacement does not show the old log.
  const pod = (pods?.items || [])
    .slice()
    .sort((a, b) =>
      String(a.metadata.creationTimestamp).localeCompare(
        String(b.metadata.creationTimestamp),
      ),
    )
    .pop();
  let output = "";
  if (pod) {
    const logs = await k8s(
      `/api/v1/namespaces/${NAMESPACE}/pods/${pod.metadata.name}/log?container=opencode&tailLines=400`,
    ).catch(() => "");
    output = typeof logs === "string" ? logs : logs?.raw || "";
  }
  const url = (output.match(/https:\/\/\S*opentunnel\S*/) || [])[0] || null;
  return {
    exposed,
    output,
    url,
    state: !exposed ? "off" : url ? "ready" : "starting",
  };
}

// Turn the exposure on or off, and roll the pod so it takes effect. A roll
// also hands out a fresh pairing code.
async function setPairing(name, enabled) {
  const dep = await getDeployment(name);
  const spec = dep.spec;
  const container = (spec.template.spec.containers || []).find((c) => c.name === "opencode");
  if (!container) throw new Error("the instance has no opencode container");
  container.env = (container.env || []).filter((e) => e.name !== "ATUM_EXPOSE");
  container.env.push({ name: "ATUM_EXPOSE", value: enabled ? "true" : "false" });

  await k8s(`/apis/apps/v1/namespaces/${NAMESPACE}/deployments/${INSTANCE_PREFIX}${name}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...dep, spec }),
  });

  // Roll the pod so the new setting, and a fresh pairing code, take effect.
  const pods = await k8s(
    `/api/v1/namespaces/${NAMESPACE}/pods?labelSelector=app.kubernetes.io/instance%3D${name}`,
  ).catch(() => null);
  for (const pod of pods?.items || []) {
    await k8s(`/api/v1/namespaces/${NAMESPACE}/pods/${pod.metadata.name}`, {
      method: "DELETE",
    }).catch(() => {});
  }
  return { name, exposed: enabled };
}

// --- terminals --------------------------------------------------------------
// A real shell inside the instance, using the OpenCode server's own PTY.
//
// The console holds a websocket to the instance and relays it to the browser
// over server sent events; the browser posts keystrokes back. Node has a
// websocket client built in, and no origin header is sent, so the instance
// does not need to allow the console's origin.
const terminals = new Map();

// Set on SIGTERM. The pod keeps serving the requests it already has, but says
// not-ready so nothing new is routed to it.
let draining = false;

// The last health state seen per instance, so a transition is recorded once
// rather than on every poll. In memory: after a rollout the first poll seeds
// it and records nothing, which is the right behaviour - a redeploy is not an
// instance event.
const lastHealth = new Map();

// The newest version on the node, cached for a minute. It only changes when a
// seeder runs, and /api/state is polled.
let newestCached = { at: 0, version: null };

async function newestCachedCached() {
  if (Date.now() - newestCached.at < 60_000) return newestCached.version;
  const v = await newestCachedVersion().catch(() => null);
  newestCached = { at: Date.now(), version: v };
  return v;
}

function noteHealthTransitions(instances) {
  for (const row of instances || []) {
    const change = transition(lastHealth.get(row.name), row.health);
    lastHealth.set(row.name, row.health);
    if (!change) continue;
    // Only the changes worth reading. "starting" is noise: every create and
    // every restart passes through it.
    if (change.to === "starting") continue;
    audit(`instance.health.${change.to}`, change.reason, {
      target: row.name,
      status: change.to === "ok" ? "ok" : "attention",
    });
  }
  const live = new Set((instances || []).map((r) => r.name));
  for (const name of lastHealth.keys()) if (!live.has(name)) lastHealth.delete(name);
}

// A browser that crashes (or a tab that is killed) never sends the DELETE, and
// a PTY plus its websocket would then live inside the instance until the
// console restarts. Nothing watches a terminal with no listener, so a session
// with no client for this long is closed. Verified: three terminals started
// and never deleted stayed open, each holding a shell in the pod.
// A minute without a listener is an abandoned terminal: the panel holds the
// stream open for as long as the page is open and deletes the session on
// unmount, so a clean close is already handled by the DELETE.
const TERMINAL_IDLE_MS = Number(process.env.TERMINAL_IDLE_MS || 60 * 1000);

function terminalTouched(session) {
  if (session) session.lastSeen = Date.now();
}

function reapIdleTerminals() {
  const now = Date.now();
  for (const [id, session] of [...terminals.entries()]) {
    if (session.clients.size > 0) continue;
    if (now - (session.lastSeen || 0) < TERMINAL_IDLE_MS) continue;
    terminalStop(id).catch(() => {});
  }
}


function instanceBase(name) {
  return `http://${INSTANCE_PREFIX}${name}.${NAMESPACE}.svc.cluster.local:4096`;
}

// The instance's pty frames start with a nul when they carry a control
// message instead of terminal output: {"cursor":n} and friends. Split the
// two apart so the terminal only ever sees real output.
function splitControl(text) {
  if (!text.startsWith("\u0000")) return { control: null, output: text };
  const body = text.slice(1);
  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end === -1) return { control: null, output: text };
  let control = null;
  try {
    control = JSON.parse(body.slice(0, end));
  } catch {
    return { control: null, output: text };
  }
  return { control, output: body.slice(end) };
}

async function terminalStart(name, size, actor) {
  const openedBy = actorKey(actor);
  if (!openedBy) {
    throw Object.assign(new Error("a terminal needs an authenticated opener"), {
      status: 401,
    });
  }
  const password = await instancePassword(name);
  if (!password) throw new Error("no password for that instance");
  const auth = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;

  const base = instanceBase(name);
  const location = "/workspace";
  const loc = encodeURIComponent(location);

  // A shell in the workspace.
  const ptyRes = await fetch(`${base}/api/pty`, {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json" },
    body: JSON.stringify({ directory: location }),
  });
  const pty = (await ptyRes.json())?.data;
  if (!pty?.id) throw new Error("the instance did not open a terminal");

  // A one time ticket for the websocket. It is bound to the location, so the
  // same location has to travel with the websocket as well.
  const tokenRes = await fetch(`${base}/api/pty/${pty.id}/connect-token?location[directory]=${loc}`, {
    method: "POST",
    headers: { authorization: auth, "x-atum-ticket": "1" },
  });
  if (!tokenRes.ok) throw new Error("the instance refused the terminal ticket");
  const ticket = (await tokenRes.json())?.data?.ticket;

  // OpenCode sizes the pty with a PUT, not at creation, so the size arrives
  // just after the pty exists. Without it the TUI thinks it is 80x24 forever:
  // a full-screen layout is then drawn for the wrong width and wraps.
  const applySize = async (cols, rows) => {
    if (!Number.isFinite(cols) || !Number.isFinite(rows) || cols < 1 || rows < 1) return;
    await fetch(`${base}/api/pty/${pty.id}`, {
      method: "PUT",
      headers: { authorization: auth, "content-type": "application/json" },
      body: JSON.stringify({ size: { cols: Math.floor(cols), rows: Math.floor(rows) } }),
    }).catch(() => {});
  };
  await applySize(size?.cols, size?.rows);

  const id = `t_${Math.random().toString(36).slice(2, 10)}`;
  const session = {
    id,
    name,
    // The opener is part of the session, not a separate map: a session id
    // alone must never be enough to type into or close someone's shell.
    openedBy,
    ptyID: pty.id,
    base,
    auth,
    ws: null,
    buffer: [],
    clients: new Set(),
    lastSeen: Date.now(),
    size: {
      cols: Math.max(1, Math.floor(Number(size?.cols) || 0)) || null,
      rows: Math.max(1, Math.floor(Number(size?.rows) || 0)) || null,
    },
    applySize,
  };
  terminals.set(id, session);

  const wsUrl = `${base.replace(/^http/, "ws")}/api/pty/${pty.id}/connect?location[directory]=${loc}&ticket=${encodeURIComponent(ticket)}`;
  try {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers: { authorization: auth } });
      session.ws = ws;
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error("the terminal could not connect")));
      ws.addEventListener("close", () => {
        for (const client of session.clients) {
          try {
            client.write("event: close\ndata: \n\n");
            client.end();
          } catch {}
        }
        session.clients.clear();
        terminals.delete(id);
      });
      ws.addEventListener("message", (e) => {
        // The frames arrive as blobs, which need reading asynchronously.
        const raw = e.data;
        const handle = (text) => {
          if (!text) return;
          // A frame that starts with a nul is a control message, not output:
          // the instance sends {"cursor":n} that way. It must never reach the
          // terminal, or the browser paints it as text.
          const { control, output } = splitControl(text);
          if (control) {
            for (const client of session.clients) {
              try {
                client.write(`event: control\ndata: ${JSON.stringify(control)}\n\n`);
              } catch {}
            }
          }
          if (!output) return;
          session.buffer.push(output);
          if (session.buffer.length > 500) session.buffer.shift();
          for (const client of session.clients) {
            try {
              client.write(`data: ${JSON.stringify(output)}\n\n`);
            } catch {}
          }
        };
        if (typeof raw === "string") handle(raw);
        else if (raw && typeof raw.text === "function") raw.text().then(handle).catch(() => {});
        else if (raw) handle(Buffer.from(raw).toString("utf8"));
      });
    });
  } catch (err) {
    // The terminal never opened, so the shell it created must be closed here.
    // Otherwise the failure leaves a PTY running in the instance with nothing
    // attached to it.
    await terminalStop(id).catch(() => {});
    throw err;
  }

  return { session: id, ptyID: pty.id, title: pty.title || "Terminal" };
}

// A terminal in the console outlives the pod unless it is closed; this is
// called when an instance is destroyed.
async function closeTerminalsFor(name) {
  for (const [id, session] of [...terminals.entries()]) {
    if (session.name !== name) continue;
    await terminalStop(id).catch(() => {});
  }
}

// The one lookup. A request always passes a guard (the {name} in the path and
// the authenticated actor); the internal lifecycle calls pass none, because
// they run after the instance is gone or while the server is shutting down.
function terminalFor(id, guard) {
  const session = terminals.get(String(id || ""));
  return sessionOwnedBy(session, guard) ? session : null;
}

function terminalWrite(id, data, guard) {
  const session = terminalFor(id, guard);
  if (!session || !session.ws) return false;
  terminalTouched(session);
  session.ws.send(data);
  return true;
}

// Does the instance keep its session history in a volume of its own? Then
// its sessions survive the pod being replaced; if the data is an emptyDir,
// they do not.
async function instanceIsPersistent(name) {
  const dep = await getDeployment(name).catch(() => null);
  const data = (dep?.spec?.template?.spec?.volumes || []).find((v) => v.name === "data");
  return Boolean(data?.persistentVolumeClaim);
}

async function terminalStop(id, guard) {
  const session = terminalFor(id, guard);
  if (!session) return { stopped: false };
  try {
    session.abort?.abort();
  } catch {}
  try {
    session.ws?.close();
  } catch {}
  try {
    await fetch(`${session.base}/api/pty/${session.ptyID}`, {
      method: "DELETE",
      headers: { authorization: session.auth },
    });
  } catch {}
  terminals.delete(id);
  return { stopped: true };
}

// --- versions and caching ---------------------------------------------------

// The newest version that is already on the node. The cache jobs are named
// after the version they seed.

// How busy the namespace is: the cpu and the memory the instances are
// using. The node's own totals are cluster scoped, and the console is not
// allowed to read those.
async function systemUsage() {
  let cpuMillicores = 0;
  let memoryBytes = 0;
  let pods = 0;
  const metrics = await podMetrics();
  for (const pod of metrics.items || []) {
    pods += 1;
    for (const c of pod.containers || []) {
      cpuMillicores += usageMillicores(c.usage?.cpu);
      memoryBytes += usageBytes(c.usage?.memory);
    }
  }
  return { cpuMillicores, memoryBytes, pods };
}


// --- helpers ----------------------------------------------------------------



// Creation posts to the collection, not to the named resource.


const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

// The payload is published gzipped and base64 encoded, because a bundle
// contains raw control bytes that YAML refuses and it is three times smaller
// that way. Decode it on the way out.
const decoded = new Map();
const packedPayloads = new Map();

// The gzip bytes and their etag. Serving the payload compressed is three
// times less to send, and the etag turns a repeat request into a 304.
function packedPayload(file) {
  if (packedPayloads.has(file)) return packedPayloads.get(file);
  let out = null;
  try {
    const raw = readFileSync(file, "utf8").replace(/\s+/g, "");
    const gzip = Buffer.from(raw, "base64");
    gunzipSync(gzip); // it must actually be gzip, not a truncated write
    out = {
      gzip,
      etag: `"${createHash("sha256").update(gzip).digest("hex").slice(0, 32)}"`,
    };
  } catch {
    out = null;
  }
  packedPayloads.set(file, out);
  return out;
}

function decodePayload(file) {
  if (decoded.has(file)) return decoded.get(file);
  let out = null;
  try {
    const raw = readFileSync(file, "utf8").replace(/\s+/g, "");
    out = gunzipSync(Buffer.from(raw, "base64"));
  } catch {
    out = null;
  }
  decoded.set(file, out);
  return out;
}

function serveUi(req, res, file, packed) {
  const type = MIME[extname(file)] || "application/octet-stream";
  const etag = packed.etag;
  const common = { etag, "cache-control": "no-cache", vary: "accept-encoding" };

  if (String(req.headers["if-none-match"] || "") === etag) {
    res.writeHead(304, common);
    return res.end();
  }

  // Every browser sends this; a client that does not gets the plain bytes.
  if (/\bgzip\b/.test(String(req.headers["accept-encoding"] || ""))) {
    res.writeHead(200, {
      ...common,
      "content-type": type,
      "content-encoding": "gzip",
      "content-length": packed.gzip.length,
    });
    return res.end(packed.gzip);
  }

  const body = decodePayload(`${file}.gz.b64`);
  if (!body) {
    res.writeHead(500);
    return res.end("the payload could not be read");
  }
  res.writeHead(200, { ...common, "content-type": type, "content-length": body.length });
  return res.end(body);
}

function serveStatic(req, res, pathname) {
  let rel = pathname === "/" ? "/index.html" : pathname;
  const file = join(PUBLIC_DIR, rel);

  // The gzipped, base64 encoded payload.
  const packed = packedPayload(`${file}.gz.b64`);
  if (packed) return serveUi(req, res, file, packed);

  if (!existsSync(file) || !statSync(file).isFile()) {
    // The shell's window is the only client route. Answering every missing
    // path with index.html made a missing bundle a 200, and a normalised
    // traversal under /i/ got the app shell instead of a 404. Both are bugs a
    // permissive SPA fallback hides; only the route the SPA actually owns gets
    // the HTML.
    if (!/^\/shell\/[a-z0-9]([-a-z0-9]*[a-z0-9])?\/?$/.test(pathname)) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      return res.end("not found");
    }
    const fallback = join(PUBLIC_DIR, "index.html");
    // The image ships the packed payload (.gz.b64) and a symlink, not always a
    // plain index.html. Trying the plain file first made the SPA fallback
    // answer 404 for every route that is not a real asset - /shell/<name> was
    // the first one to need it.
    const packedIndex = packedPayload(`${fallback}.gz.b64`);
    if (packedIndex) return serveUi(req, res, fallback, packedIndex);
    if (!existsSync(fallback)) {
      res.writeHead(404);
      return res.end("not found");
    }
    const body = readFileSync(fallback);
    res.writeHead(200, { "content-type": MIME[".html"] });
    return res.end(body);
  }
  const body = readFileSync(file);
  res.writeHead(200, {
    "content-type": MIME[extname(file)] || "application/octet-stream",
    "content-length": body.length,
    "cache-control": "no-cache",
  });
  res.end(body);
}

// The console password, or an admin session. v1's token routes take this
// rather than a bare "is this Basic": an admin who is signed in to the page
// should be able to manage tokens without re-sending the password. When no
// console password is configured, the Basic path is closed rather than open;
// see lib/admin-auth.js.
async function consoleAdmin(req) {
  const authorization = String(req.headers.authorization || "");
  // A Basic header is the break-glass credential, matched against the
  // configured password. Asking the user store too would quietly widen this
  // door to every stored account.
  const sessionActor = authorization.startsWith("Basic ")
    ? null
    : await resolveActor(req).catch(() => null);
  return adminCaller({
    authorization,
    password: CONSOLE_PASSWORD,
    user: CONSOLE_USER,
    validCredentials,
    sessionActor,
  });
}

// Who is calling, for the browser API.
//
// Three credentials reach this door and they all reduce to the same actor:
//   * a session cookie, which names a user from the store;
//   * HTTP Basic, which is the user store or the break-glass env account;
//   * the legacy session value, which is the break-glass account.
//
// The break-glass account is `CONSOLE_USER` with the env password, and it is
// always an admin. It exists so a damaged user store cannot lock you out, so it
// must not be removable from the UI either.
async function resolveActor(req) {
  const header = req.headers.authorization || "";
  if (header.startsWith("Basic ")) {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const idx = decoded.indexOf(":");
    if (idx < 0) return null;
    const name = decoded.slice(0, idx);
    const password = decoded.slice(idx + 1);
    if (
      CONSOLE_PASSWORD &&
      validCredentials(name, password, CONSOLE_USER, CONSOLE_PASSWORD)
    ) {
      return { kind: "user", name: CONSOLE_USER, role: "admin", via: "break-glass" };
    }
    const user = await authenticate(name, password).catch(() => null);
    return user ? { kind: "user", name: user.name, role: user.role, via: "basic" } : null;
  }

  const cookies = parseCookies(req.headers.cookie);
  const value = cookies[SESSION_COOKIE];
  if (!value) return null;

  // A session for a user in the store. The name is read from the cookie only to
  // know *which* record to fetch; it is not trusted until the signature is
  // checked, and that check is what `sessionUser` does.
  const named = sessionName(value);
  if (named) {
    const user = await getUser(named).catch(() => null);
    // Re-read per request on purpose: a user disabled a second ago must stop
    // working now, not when their session expires.
    const ok = user ? sessionUser(value, () => user) : null;
    if (ok) return { kind: "user", name: ok.name, role: ok.role, via: "session" };
  }

  // The legacy value: the break-glass account.
  if (CONSOLE_PASSWORD && verifySession(value, CONSOLE_USER, CONSOLE_PASSWORD)) {
    return { kind: "user", name: CONSOLE_USER, role: "admin", via: "break-glass" };
  }
  return null;
}


const MODELS = [
  "opencode/big-pickle",
  "opencode/beam-free",
  "opencode/deepseek-v4.1-flash-free",
  "opencode/glm-5.3-flash-free",
  "opencode/longcat-2.5-preview-free",
  "opencode/mimo-v2.6-flash-free",
  "opencode/minimax-m3.1-flash-free",
  "opencode/nemotron-3-ultra-free",
  "opencode/nemotron-3.5-lightning-free",
  "opencode/nemotron-3.5-super-vl-free",
];

// The public API: the same functions the UI uses, behind bearer tokens.
const CONSOLE_BASE = `${CONSOLE_SCHEME}://${CONSOLE_HOST || `console.${BASE_DOMAIN}`}`;

const v1 = createV1({
  send,
  readJson,
  consoleAdmin,
  readTokens: readApiTokens,
  writeTokens: writeApiTokens,
  audit,
  auditLog: async () => auditLines(),
  auditRecords: async () => auditLog,
  touchToken,
  cachedVersions,
  listInstances,
  createInstance,
  waitForInstance,
  destroyInstance,
  hibernateInstance,
  wakeInstance,
  upgradeInstance,
  closeTerminalsFor,
  ragRoutes,
  historyRoutes,
  syncBeforeDestroy,
  instanceModel,
  instanceProviders,
  instanceExists,
  latestSession,
  setLastSession,
  listProviders,
  instanceLogs,
  instanceRequest,
  exposePort,
  unexposePort,
  // The instance's own api, for the proxy. JSON in, JSON out.
  instanceUsage,
  usageSummary,
  instanceJson: async (name, rest, method, body) =>
    instanceRequest(name, rest, {
      method,
      ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
    }),
  version: CONSOLE_VERSION || "dev",
  baseUrl: CONSOLE_BASE,
});

// The same tools over Streamable HTTP, for a client that does not run
// anything locally. It shares the token store and the v1 calls with the rest.
const mcp = createMcp({
  readTokens: readApiTokens,
  hashToken,
  version: CONSOLE_VERSION || "dev",
  baseUrl: CONSOLE_BASE,
  audit,
  port: PORT,
});

const loginThrottle = createLoginThrottle();
const secureCookie = CONSOLE_SCHEME === "https";

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const path = url.pathname;

  // The headers every response carries. Set here rather than in send() so the
  // raw writeHead sites - static files, the 302, the streams - get them too.
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(key, value);

  // One line per request, so an operator can answer "what happened" without
  // the audit trail's verbs. `finish` (not `close`) is what makes a long
  // stream - the shell, the MCP endpoint - report once, when it ends.
  const startedAt = process.hrtime.bigint();
  res.on("finish", () => {
    if (!ACCESS_LOG) return;
    const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
    console.log(
      `${req.method} ${path} ${res.statusCode} ${ms.toFixed(1)}ms`,
    );
  });

  try {
    // Liveness only: "the process is up". Deliberately separate from
    // /healthz, because a draining pod is not ready but is very much alive;
    // pointing liveness at the readiness answer would restart it mid-drain.
    if (path === "/livez") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true }));
    }

    if (path === "/healthz") {
      // Two states, one endpoint. It turns 200 the moment the process can
      // answer, which is what liveness needs; a draining pod reports itself
      // not-ready so the ingress stops sending to it before the kubelet's
      // grace period runs out.
      const ok = !draining;
      res.writeHead(ok ? 200 : 503, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok, draining }));
    }

    // MCP has its own transport, auth and error shape. It is not part of the
    // console's /api/ surface and does not use its session cookie.
    if (path === MCP_PATH) {
      return mcp(req, res);
    }

    // The PWA shell and its metadata are public so Chrome and iOS can install
    // the app before a session exists. They contain no cluster data.
    if ((req.method === "GET" || req.method === "HEAD") && isPublicPath(path)) {
      return serveStatic(req, res, path);
    }

    // A name that is not a DNS label cannot be a Kubernetes object or a host.
    // Refuse it before it is interpolated into a Secret path or a cluster URL;
    // a percent-encoded `/`, `@` or `#` would otherwise change what is read.
    const badInstance = invalidInstanceName(path);
    if (badInstance !== null) {
      return send(res, 400, {
        error: `invalid instance name '${String(badInstance).slice(0, 60)}'`,
      });
    }

    // The console's own api is only for the console's own pages. A page
    // on the app host - a page an agent wrote - must not be able to drive
    // it, even with a session.
    if (path.startsWith("/api/")) {
      const from = String(req.headers.origin || "");
      if (from) {
        const scheme = String(req.headers["x-forwarded-proto"] || "http")
          .split(",")[0]
          .trim();
        const allowed = [
          `${scheme}://${req.headers.host || ""}`,
          CONSOLE_HOST ? `${scheme}://${CONSOLE_HOST}` : "",
        ].filter(Boolean);
        if (!allowed.includes(from)) {
          res.writeHead(403, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: "this api is not for other origins" }));
        }
      }
    }

    if (path === "/api/login" && req.method === "POST") {
      const body = await readJson(req);
      const client = req.socket.remoteAddress || "unknown";

      // Throttle first, and throttle the *client*, so a wrong username and a
      // wrong password cost the same.
      if (!loginThrottle.allowed(client)) {
        return send(res, 429, { error: "too many login attempts; try again in a minute" });
      }

      const name = String(body.username || "");
      const password = String(body.password || "");

      // The break-glass account, when the password is configured.
      if (
        CONSOLE_PASSWORD &&
        validCredentials(name, password, CONSOLE_USER, CONSOLE_PASSWORD)
      ) {
        loginThrottle.clear(client);
        audit("auth.login", "signed in", { actor: name, via: "break-glass" });
        res.setHeader(
          "set-cookie",
          sessionCookie(sessionValue(CONSOLE_USER, CONSOLE_PASSWORD), { secure: secureCookie }),
        );
        return send(res, 200, { ok: true, user: CONSOLE_USER, role: "admin" });
      }

      // A user from the store.
      const user = await authenticate(name, password).catch(() => null);
      if (!user) {
        loginThrottle.fail(client);
        audit("auth.login.failed", `refused a sign in from ${client}`, {
          actor: name || "anonymous",
          status: "denied",
        });
        // One message for both wrong username and wrong password.
        return send(res, 401, { error: "invalid username or password" });
      }

      loginThrottle.clear(client);
      audit("auth.login", "signed in", { actor: user.name, via: "console" });
      res.setHeader(
        "set-cookie",
        sessionCookie(userSessionValue(user.name, user.hash), { secure: secureCookie }),
      );
      return send(res, 200, { ok: true, user: user.name, role: user.role });
    }

    if (path === "/api/logout" && req.method === "POST") {
      const result = logoutAttempt({ secure: secureCookie, audit });
      if (result.cookie) res.setHeader("set-cookie", result.cookie);
      return send(res, result.status, result.body);
    }

    // An instance may publish its own ports with its own token - and nothing
    // else. The token is the one it was created with.
    const caller = /^\/api\/instances\/[^/]+\/ports(\/\d+)?$/.test(path)
      ? await callerInstance(req)
      : null;

    // The public API authenticates with its own bearer tokens. `/api/v1` is
    // the canonical discovery path and `/api/v1/` is kept as an alias; both
    // go to the same handler, so their authorization cannot differ.
    if (path === "/api/v1" || path.startsWith("/api/v1/")) {
      if (await v1(req, res)) return undefined;
      return undefined;
    }

    // Who is this, and may they do this? One check for every browser route,
    // driven by the capability table in access.js - so a new route cannot be
    // added without an entry, and the three doors cannot drift apart.
    const actor = caller ? { kind: "token", name: "instance", role: "agent" } : await resolveActor(req);
    if (!caller) {
      const verdict = authorize(ROUTE_CAPABILITIES, req.method, path, actor, {
        // A path the table does not know is a 404 to the caller. If a signed-in
        // caller found one, it is worth an administrator's attention: a route
        // may have shipped without a rule. The caller learns nothing from it.
        onUnregistered: ({ method, path: missing, actor: who }) => {
          if (who) audit("route.unregistered", `${method} ${missing}`, { actor: who.name });
        },
      });
      if (!verdict.ok) {
        if (verdict.status === 401) {
          // No WWW-Authenticate: the app's own fetch must get a JSON 401 and
          // show the login form, not a browser Basic-auth dialog.
          res.writeHead(401, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: "authentication required" }));
        }
        audit("auth.denied", `${req.method} ${path}`, {
          actor: actor?.name || "anonymous",
          status: String(verdict.status),
        });
        return send(
          res,
          verdict.status,
          {
            error: verdict.reason,
            ...(actor ? { role: actor.role, capability: verdict.capability || "" } : {}),
          },
          verdict.allow ? { allow: verdict.allow.join(", ") } : {},
        );
      }
    }

    if (path === "/api/state" && req.method === "GET") {
      const [instances, policy, values, system] = await Promise.all([
        listInstances(),
        readPolicy(),
        readSecretValues(),
        systemUsage(),
      ]);
      const [secretState, providers] = await Promise.all([
        listSecrets(policy, values),
        listProviders(policy, values),
      ]);
      // Keep the ssh aliases in step, but do not make the dashboard wait for
      // a filesystem write.
      writeSshConfig(instances).catch(() => {});
      // The polled endpoint is where a state change is first seen. Record it,
      // so "when did this break" is answerable from the trail rather than only
      // from a screenshot someone happened to take.
      noteHealthTransitions(instances);
      // What a fresh instance would get, so the page can say an instance is
      // behind it. Cached: /api/state is polled and this changes only when a
      // seeder runs.
      const newest = await newestCachedCached();
      return send(res, 200, {
        newestVersion: newest,
        instances,
        secrets: secretState.secrets,
        policy,
        providers,
        // One list of presets, the console's own. The ui does not keep a copy.
        presets: PROVIDER_PRESETS,
        namespace: NAMESPACE,
        // The instance's own api, for the proxy. JSON in, JSON out.
  instanceUsage,
  usageSummary,
  instanceJson: async (name, rest, method, body) =>
    instanceRequest(name, rest, {
      method,
      ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
    }),
  version: CONSOLE_VERSION || "dev",
        baseDomain: BASE_DOMAIN,
        // When this was read, so the console can say so instead of asking
        // again every five seconds.
        refreshedAt: new Date().toISOString(),
        system,
        sshUser: SSH_USER,
        models: MODELS,
      });
    }

    // The cpu/ram counter only. Cheap enough to poll: one metrics call, no
    // deployments, no services. The rest of the page stays a snapshot.
    if (path === "/api/system" && req.method === "GET") {
      return send(res, 200, { system: await systemUsage(), at: new Date().toISOString() });
    }

    // What an instance could be moved to, and what is in use. The page offers
    // this in the upgrade dialog; the CLI and MCP read the v1 twin.
    if (path === "/api/versions" && req.method === "GET") {
      return send(res, 200, await versionInfo({ cachedVersions, listInstances }));
    }

    // --- memory ---------------------------------------------------------------
    // Put, read, search and delete, over one flat store with tags. The same
    // handler serves /api/rag/* and /api/v1/rag/*.
    if (path.startsWith("/api/rag/")) {
      const answered = await ragRoutes(req, res, url, path.slice("/api/rag".length), {
        actor,
        audit,
      });
      if (answered !== false) return answered;
    }

    // --- session history ------------------------------------------------------
    // The archive of what every instance's sessions said, kept after the
    // sandbox is gone. The same handler serves /api/v1/history/*.
    if (path.startsWith("/api/history/")) {
      const answered = await historyRoutes(req, res, url, path.slice("/api/history".length), {
        audit,
      });
      if (answered !== false) return answered;
    }

    // --- users ---------------------------------------------------------------
    // The people who may sign in. Every route here is behind `users:manage`,
    // which only an admin holds, and the last admin cannot be removed.
    if (path === "/api/users" && req.method === "GET") {
      return send(res, 200, {
        users: await listUsers(),
        // The page needs to know the break-glass account exists and cannot be
        // edited here, or it will look like a missing user.
        breakGlass: CONSOLE_PASSWORD ? CONSOLE_USER : null,
      });
    }

    if (path === "/api/users" && req.method === "POST") {
      const body = await readJson(req);
      const created = await createUser({
        name: String(body.name || ""),
        password: String(body.password || ""),
        role: String(body.role || "operator"),
      });
      audit("user.create", created.role, { actor: actor?.name, target: created.name });
      return send(res, 201, created);
    }

    const userMatch = path.match(/^\/api\/users\/([^/]+)$/);
    if (userMatch && req.method === "PUT") {
      const name = decodeURIComponent(userMatch[1]);
      const body = await readJson(req);
      const users = await readUsers();
      // Guard the last admin before the write, so a refusal changes nothing.
      const problem = lastAdminProblem(users, {
        demoting: body.role !== undefined && body.role !== "admin" ? name : undefined,
        disabling: body.disabled ? name : undefined,
      });
      if (problem) throw Object.assign(new Error(problem), { status: 409 });
      const updated = await updateUser(name, {
        role: body.role,
        password: body.password,
        disabled: body.disabled,
      });
      audit("user.update", updated.role + (updated.disabled ? " (disabled)" : ""), {
        actor: actor?.name,
        target: name,
      });
      return send(res, 200, updated);
    }
    if (userMatch && req.method === "DELETE") {
      const name = decodeURIComponent(userMatch[1]);
      const problem = lastAdminProblem(await readUsers(), { removing: name });
      if (problem) throw Object.assign(new Error(problem), { status: 409 });
      const result = await deleteUser(name);
      audit("user.delete", "removed", { actor: actor?.name, target: name });
      return send(res, 200, result);
    }

    // --- tokens --------------------------------------------------------------
    // Minting a token used to need the console password over v1 and had no UI
    // at all. It is now a first-class route, and a token records its owner, its
    // role and an optional instance allowlist.
    if (path === "/api/tokens" && req.method === "GET") {
      return send(res, 200, { tokens: await listTokens() });
    }

    if (path === "/api/tokens" && req.method === "POST") {
      const body = await readJson(req);
      const name = String(body.name || "").trim();
      if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(name)) {
        throw Object.assign(
          new Error("the token name must be 2-40 lowercase letters, digits or dashes"),
          { status: 400 },
        );
      }
      const tokens = await readTokens();
      if (tokens[name]) throw Object.assign(new Error(`'${name}' already exists`), { status: 409 });

      // A token may act as any role up to its owner's, so an admin can mint a
      // narrow agent token but an operator cannot mint an admin one.
      const role = String(body.role || (actor?.role ?? "agent"));
      if (!isRole(role)) {
        throw Object.assign(
          new Error(`role must be one of: ${ROLE_NAMES.join(", ")}`),
          { status: 400 },
        );
      }
      const wider = capabilitiesOf(role).filter((c) => !roleCan(actor?.role, c));
      if (wider.length) {
        throw Object.assign(
          new Error(`your role (${actor?.role}) cannot mint a token that may ${wider.join(", ")}`),
          { status: 403 },
        );
      }

      const instances = Array.isArray(body.instances)
        ? body.instances.map((v) => String(v || "").trim()).filter(Boolean)
        : [];
      const ttl = Math.min(Math.max(Number(body.ttlSeconds) || 0, 0), 30 * 24 * 60 * 60);
      const token = `atum_${randomBytes(24).toString("hex")}`;
      tokens[name] = {
        hash: hashToken(token),
        owner: actor?.name || CONSOLE_USER,
        role,
        instances,
        created: new Date().toISOString(),
        ...(ttl ? { expires: new Date(Date.now() + ttl * 1000).toISOString() } : {}),
      };
      await writeApiTokens(tokens);
      audit("token.create", `${role}${instances.length ? ` on ${instances.join(",")}` : ""}`, {
        actor: actor?.name,
        target: name,
      });
      return send(res, 201, {
        name,
        token,
        role,
        instances,
        note: "shown once - store it now",
      });
    }

    const tokenMatch = path.match(/^\/api\/tokens\/([^/]+)$/);
    if (tokenMatch && req.method === "DELETE") {
      const name = decodeURIComponent(tokenMatch[1]);
      const tokens = await readTokens();
      if (!tokens[name]) throw Object.assign(new Error("no such token"), { status: 404 });
      delete tokens[name];
      await writeApiTokens(tokens);
      audit("token.revoke", "revoked", { actor: actor?.name, target: name });
      return send(res, 200, { name, revoked: true });
    }

    // Who am I? The page asks once, and renders from the answer.
    if (path === "/api/me" && req.method === "GET") {
      return send(res, 200, {
        name: actor?.name || "",
        role: actor?.role || "",
        via: actor?.via || "",
        capabilities: capabilitiesOf(actor?.role),
        breakGlass: actor?.via === "break-glass",
      });
    }

    if (path === "/api/audit" && req.method === "GET") {
      // `events` stays the flat lines it always was; `records` is the same
      // trail with the actor, the action and the target split apart.
      return send(res, 200, {
        events: auditLines(),
        records: auditLog,
        limit: AUDIT_LIMIT,
      });
    }

    // Token consumption: what each instance spent, and the total across them.
    // The archive is passed in as the durable half: a destroyed instance still
    // answers through it, which a live-only reader cannot do.
    if (path === "/api/usage" && req.method === "GET") {
      const range = parseUsageRange(url.searchParams);
      return send(
        res,
        200,
        await usageSummary({
          ...range,
          force: url.searchParams.get("refresh") === "1",
          readArchive: usageRange,
        }),
      );
    }

    if (path === "/api/version" && req.method === "GET") {
      return send(res, 200, { version: CONSOLE_VERSION || "dev" });
    }

    if (path === "/api/models" && req.method === "GET") {
      return send(res, 200, { models: MODELS });
    }

    if (path === "/api/instances" && req.method === "POST") {
      const body = await readJson(req);
      const { waitSeconds, ...spec } = body;
      const result = await createInstance(spec);
      audit("instance.create", result.host, {
        target: result.name,
        detail:
          `${spec.model || "default model"}${spec.persistent ? ", persistent" : ""}` +
          `${result.memoryEnabled ? ", memory" : ""}${result.archiveEnabled ? ", archived" : ", unarchived"}`,
      });
      const wait = Math.min(Math.max(Number(waitSeconds) || 0, 0), 30);
      if (wait > 0) {
        const { instance, seconds, timedOut } = await waitForInstance(result.name, wait);
        return send(res, 201, {
          ...result,
          ...(instance || {}),
          wait: { seconds, timedOut },
        });
      }
      return send(res, 201, result);
    }

    const instanceMatch = path.match(/^\/api\/instances\/([^/]+)$/);
    if (instanceMatch && req.method === "DELETE") {
      const name = decodeURIComponent(instanceMatch[1]);
      await closeTerminalsFor(name);
      // The last chance to copy this instance's history before it goes. Best
      // effort with a timeout: destroy must never wait on the archive.
      let result;
      try {
        await syncBeforeDestroy(name);
        result = await destroyInstance(name);
      } finally {
        // The engine is held off from the mark until the deployment is gone:
        // a sync in that window would call upsertSeen and set destroyed back
        // to 0, which is how seven destroyed instances still read as alive.
        endDestroy(name);
      }
      audit("instance.destroy", name, { target: name });
      return send(res, 200, result);
    }

    const logsMatch = path.match(/^\/api\/instances\/([^/]+)\/logs$/);
    if (logsMatch && req.method === "GET") {
      // The tail is clamped the same way v1 clamps it: the page asks for a
      // few hundred lines and an unbounded tail would stream the whole log.
      const tail = Math.min(Math.max(Number(url.searchParams.get("tail")) || 300, 1), 2000);
      const result = await instanceLogs(decodeURIComponent(logsMatch[1]), tail);
      return send(res, 200, result);
    }

    // The ports of an instance that the console publishes. The console is the
    // only way to reach them, so the page never leaves the namespace.
    const portsMatch = path.match(/^\/api\/instances\/([^/]+)\/ports$/);
    if (portsMatch && req.method === "GET") {
      const name = decodeURIComponent(portsMatch[1]);
      const ports = await readWebPorts(name);
      return send(res, 200, {
        name,
        ports: ports.map((p) => ({ ...p, url: `http://${appHost(name, p.label)}` })),
      });
    }
    if (portsMatch && req.method === "POST") {
      const body = await readJson(req);
      const name = decodeURIComponent(portsMatch[1]);
      const port = parseInt(body.port, 10);
      // The name of the app: "blog" gives blog.<instance>.<domain>.
      const result = await exposePort(
        name,
        port,
        String(body.name || body.label || "").slice(0, 40),
      );
      audit("instance.expose", `port ${port}`, { target: name });
      return send(res, 200, result);
    }
    const portMatch = path.match(/^\/api\/instances\/([^/]+)\/ports\/(\d+)$/);
    if (portMatch && req.method === "DELETE") {
      const name = decodeURIComponent(portMatch[1]);
      const result = await unexposePort(name, parseInt(portMatch[2], 10));
      audit("instance.unexpose", `port ${portMatch[2]}`, { target: name });
      return send(res, 200, result);
    }

    // The workspace of an instance, as a file tree. The instance's own file
    // api does the reading; the console never touches the disk.
    const workspaceListMatch = path.match(/^\/api\/instances\/([^/]+)\/workspace$/);
    if (workspaceListMatch && req.method === "GET") {
      const name = decodeURIComponent(workspaceListMatch[1]);
      // A path the user typed must not climb out of the workspace.
      const dir = workspacePath(url.searchParams.get("path"));
      const location = workspaceLocation(dir);
      const result = await instanceRequest(
        name,
        `/api/fs/list?location%5Bdirectory%5D=${encodeURIComponent(location)}`,
      );
      return send(res, 200, { path: dir, entries: result?.data || [] });
    }

    const hibernateMatch = path.match(/^\/api\/instances\/([^/]+)\/hibernate$/);
    if (hibernateMatch && req.method === "POST") {
      const name = decodeURIComponent(hibernateMatch[1]);
      try {
        const result = await hibernateInstance(name, {
          closeTerminals: () => closeTerminalsFor(name),
        });
        audit("instance.hibernate", name, { target: name });
        return send(res, 200, result);
      } catch (err) {
        // An attempt that was refused is still an attempt: record it, with the
        // reason, before handing the refusal back.
        audit("instance.hibernate.refused", err.message || "refused", {
          target: name,
          status: String(err.status || 500),
        });
        throw err;
      }
    }

    const wakeMatch = path.match(/^\/api\/instances\/([^/]+)\/wake$/);
    if (wakeMatch && req.method === "POST") {
      const name = decodeURIComponent(wakeMatch[1]);
      const result = await wakeInstance(name);
      audit("instance.wake", name, { target: name });
      return send(res, 200, result);
    }

    const upgradeMatch = path.match(/^\/api\/instances\/([^/]+)\/upgrade$/);
    if (upgradeMatch && req.method === "POST") {
      const name = decodeURIComponent(upgradeMatch[1]);
      const body = await readJson(req);
      try {
        const result = await upgradeInstance(name, {
          version: body.version,
          waitSeconds: body.waitSeconds,
          closeTerminals: () => closeTerminalsFor(name),
        });
        audit("instance.upgrade", `${result.from} -> ${result.to}`, {
          target: name,
        });
        return send(res, 200, result);
      } catch (err) {
        audit("instance.upgrade.failed", err.message, {
          target: name,
          status: String(err.status || 500),
        });
        throw err;
      }
    }

    const restartMatch = path.match(/^\/api\/instances\/([^/]+)\/restart$/);
    if (restartMatch && req.method === "POST") {
      const name = decodeURIComponent(restartMatch[1]);
      // The pod is replaced. The session history lives in the instance's data
      // directory: an emptyDir goes with the pod, a volume of its own stays.
      const pods = await k8s(
        `/api/v1/namespaces/${NAMESPACE}/pods?labelSelector=app.kubernetes.io/instance%3D${name}`,
      );
      let count = 0;
      for (const pod of pods.items || []) {
        await k8s(`/api/v1/namespaces/${NAMESPACE}/pods/${pod.metadata.name}`, {
          method: "DELETE",
        }).catch(() => {});
        count++;
      }
      const sessions = (await instanceIsPersistent(name)) ? "kept" : "lost";
      audit("instance.restart", `${count} pod(s), sessions ${sessions}`, { target: name });
      return send(res, 200, {
        name,
        restarted: count,
        sessions,
      });
    }


    // Open an instance in the browser, already signed in.
    //
    // OpenCode has a native pairing flow: POST /api/pair returns a short
    // lived code, and a browser that visits /auth/connect/<code> gets a
    // session cookie and a redirect into the app. The console asks for the
    // code on the instance's behalf and redirects the browser there, so the
    // user never sees a password prompt and no password ends up in a URL.
    const openMatch = path.match(/^\/i\/([^/]+)\/open$/);
    if (openMatch && req.method === "GET") {
      const name = decodeURIComponent(openMatch[1]);
      const secret = await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/${INSTANCE_PREFIX}${name}-auth`);
      const password = Buffer.from(secret.data?.password || "", "base64").toString("utf8");
      const ingress = await k8s(
        `/apis/networking.k8s.io/v1/namespaces/${NAMESPACE}/ingresses/${INSTANCE_PREFIX}${name}`,
      );
      const host = ingress?.spec?.rules?.[0]?.host || `${name}.${BASE_DOMAIN}`;

      // Make sure there is a session waiting, so the app opens onto one.
      await ensureSession(name);

      const pair = await fetch(`${instanceOrigin(name)}/api/pair`, {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
        },
      });
      if (!pair.ok) {
        return send(res, 502, { error: "the instance did not issue a pairing code" });
      }
      const { code } = await pair.json();

      // A browser gets redirected and comes back with a session cookie. A
      // agent asking for JSON gets the session token directly.
      if (String(req.headers.accept || "").includes("application/json")) {
        const exchange = await fetch(`${instanceOrigin(name)}/auth/connect/${code}`, {
          headers: { accept: "application/json" },
        });
        const body = await exchange.json();
        return send(res, 200, {
          name,
          url: `http://${host}`,
          host,
          token: body.token,
          username: "opencode",
          password,
        });
      }

      res.writeHead(302, { location: `http://${host}/auth/connect/${code}` });
      return res.end();
    }

    // The tab-title page. The console hosts the instance in a frame, so the
    // browser tab can be named after the instance instead of "OpenCode".
    // One file that opens a shell: the key, the port and the ssh line, so
    // nobody has to chmod anything. It is the easy way in, and the longer-lived
    // one - the certificate is the default.
    const scriptMatch = path.match(/^\/api\/instances\/([^/]+)\/connect$/);
    if (scriptMatch && req.method === "GET") {
      const name = decodeURIComponent(scriptMatch[1]);
      if (await instanceIsAsleep(name)) throw asleepError(name);
      const ssh = await readSshKey(name);
      const service = await k8s(`/api/v1/namespaces/${NAMESPACE}/services/${INSTANCE_PREFIX}${name}`).catch(() => null);
      const sshPort = (service?.spec?.ports || []).find((p) => p.name === "ssh")?.nodePort;
      if (!sshPort) return send(res, 404, { error: "this instance has no ssh port" });
      const key = ssh.privateKey.trimEnd();
      const script = `#!/bin/sh
# Connect to the Atum sandbox instance '${name}'.
#
#   sh ${INSTANCE_PREFIX}${name}.sh              a shell in the container
#   sh ${INSTANCE_PREFIX}${name}.sh tmux attach  or one command, and out
#
# The key is written to a private temporary file and removed on exit. It is a
# long-lived credential for this one disposable container - delete this file
# when you are done with it.
set -eu

KEY="$(mktemp "\${TMPDIR:-/tmp}/${INSTANCE_PREFIX}${name}.XXXXXX")"
cleanup() { rm -f "$KEY"; }
trap cleanup EXIT

cat > "$KEY" <<'ATUM_KEY'
${key}
ATUM_KEY
chmod 600 "$KEY"

ssh -i "$KEY" -p ${sshPort} \\
    -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR \\
    "root@${BASE_DOMAIN}" "$@"
`;
      audit("credential.ssh-config", "connect script downloaded", { target: name });
      res.writeHead(200, {
        "content-type": "application/x-sh; charset=utf-8",
        "content-disposition": `attachment; filename="${INSTANCE_PREFIX}${name}.sh"`,
        "cache-control": "no-store",
      });
      return res.end(script);
    }

    // A file from the instance's workspace. The instance's own file api reads
    // it; the console never touches the disk.
    const proxyFileMatch = path.match(/^\/i\/([^/]+)\/workspace(\/.*)?$/);
    if (proxyFileMatch && (req.method === "GET" || req.method === "HEAD")) {
      // Both the name and the path may carry a malformed escape, and
      // `workspacePath` throws when a path climbs out. Either is the caller's
      // mistake, so it is a 400 - not an unhandled throw reported as a 500.
      let name, file;
      try {
        name = decodeURIComponent(proxyFileMatch[1]);
        file = workspacePath(decodeURIComponent(proxyFileMatch[2] || "/"), { rooted: true });
      } catch {
        return send(res, 400, { error: "that path is not inside the workspace" });
      }
      if (!file) return send(res, 404, { error: "no file given" });
      const download = url.searchParams.get("download") === "1";
      // OpenCode's own file api, through the console's credentials.
      const encoded = file.split("/").map(encodeURIComponent).join("/");
      const target = `${instanceOrigin(name)}/api/fs/read/${encoded}?location%5Bdirectory%5D=%2Fworkspace`;
      const responseHeaders = {};
      if (download) {
        const filename = (file.split("/").pop() || "download").replace(/["\\\r\n]/g, "");
        responseHeaders["content-disposition"] = `attachment; filename="${filename}"`;
      }
      // The instance decides the Content-Type; the console decides the
      // policy. Trusting the instance's headers here would make the file route
      // a way to run instance content on the console's own origin, and the
      // console runs that instance's shell.
      return streamFromInstance(req, res, target, {
        authorization: await instanceAuthHeader(name),
        "content-security-policy": FILE_POLICY,
        "x-content-type-options": "nosniff",
        ...responseHeaders,
      });
    }

    // Pairing: the instance exposes itself through a remote tunnel for as
    // long as it runs. The console reads the QR out of the container's log.
    const pairMatch = path.match(/^\/api\/instances\/([^/]+)\/pair$/);
    if (pairMatch && req.method === "POST") {
      const name = decodeURIComponent(pairMatch[1]);
      const result = await setPairing(name, true);
      audit("instance.pair", "remote tunnel on", { target: name });
      return send(res, 200, result);
    }
    if (pairMatch && req.method === "DELETE") {
      const name = decodeURIComponent(pairMatch[1]);
      const result = await setPairing(name, false);
      audit("instance.pair", "remote tunnel off", { target: name });
      return send(res, 200, result);
    }
    if (pairMatch && req.method === "GET") {
      const name = decodeURIComponent(pairMatch[1]);
      return send(res, 200, await pairState(name));
    }

    // A terminal inside the instance.
    const terminalStartMatch = path.match(/^\/api\/instances\/([^/]+)\/terminal$/);
    if (terminalStartMatch && req.method === "POST") {
      const startName = decodeURIComponent(terminalStartMatch[1]);
      if (await instanceIsAsleep(startName)) throw asleepError(startName);
      const startBody = await readJson(req);
      const result = await terminalStart(
        startName,
        {
          cols: Number(startBody.cols) || 0,
          rows: Number(startBody.rows) || 0,
        },
        actor,
      );
      audit("instance.shell", "opened a shell", { target: startName });
      return send(res, 200, result);
    }
    if (terminalStartMatch && req.method === "DELETE") {
      const name = decodeURIComponent(terminalStartMatch[1]);
      const body = await readJson(req);
      const result = await terminalStop(body.session, { name, actor });
      // A session that belongs to someone else is the same answer as one that
      // does not exist, so the id cannot be probed.
      if (!result.stopped) return send(res, 404, { error: "no such terminal" });
      return send(res, 200, result);
    }
    if (terminalStartMatch && req.method === "GET") {
      const name = decodeURIComponent(terminalStartMatch[1]);
      const session = url.searchParams.get("session");
      const state = terminalFor(session, { name, actor });
      if (!state) return send(res, 404, { error: "no such terminal" });

      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-store, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      });
      // Anything that arrived before the browser connected.
      for (const chunk of state.buffer) {
        res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      }
      terminalTouched(state);
      state.clients.add(res);
      req.on("close", () => {
        state.clients.delete(res);
        terminalTouched(state);
      });
      return;
    }

    const terminalInputMatch = path.match(/^\/api\/instances\/([^/]+)\/terminal\/input$/);
    if (terminalInputMatch && req.method === "POST") {
      const name = decodeURIComponent(terminalInputMatch[1]);
      const body = await readJson(req);
      if (!terminalWrite(body.session, body.data ?? "", { name, actor })) {
        return send(res, 404, { error: "no such terminal" });
      }
      return send(res, 200, { ok: true });
    }

    // The browser's terminal was resized. The instance has to know, or a
    // full-screen TUI keeps drawing for the old width.
    const terminalResizeMatch = path.match(/^\/api\/instances\/([^/]+)\/terminal\/resize$/);
    if (terminalResizeMatch && req.method === "POST") {
      const name = decodeURIComponent(terminalResizeMatch[1]);
      const body = await readJson(req);
      const state = terminalFor(body.session, { name, actor });
      if (!state) return send(res, 404, { error: "no such terminal" });
      terminalTouched(state);
      await state.applySize(Number(body.cols), Number(body.rows));
      state.size = { cols: Number(body.cols) || null, rows: Number(body.rows) || null };
      return send(res, 200, { ok: true });
    }

    // The SSH key, for download.
    // A short-lived certificate for this instance. The private key that goes
    // with it is ephemeral and the certificate expires; nothing long-lived is
    // handed out, and the CA that signed it never leaves the server.
    const certMatch = path.match(/^\/api\/instances\/([^/]+)\/ssh-cert$/);
    if (certMatch && req.method === "POST") {
      const name = decodeURIComponent(certMatch[1]);
      if (await instanceIsAsleep(name)) throw asleepError(name);
      const ca = await ensureSshCa();
      const issued = issue(ca.privateKey, ca.publicKey, {
        id: `${name}-${randomBytes(4).toString("hex")}`,
        principals: ["root"],
        seconds: 600,
      });
      const service = await k8s(
        `/api/v1/namespaces/${NAMESPACE}/services/${INSTANCE_PREFIX}${name}`,
      ).catch(() => null);
      const sshPort = (service?.spec?.ports || []).find((p) => p.name === "ssh")?.nodePort;
      if (!sshPort) return send(res, 404, { error: "this instance has no ssh port" });
      audit("credential.ssh-cert", "valid 10m", { target: name });
      return send(res, 200, {
        user: "root",
        host: BASE_DOMAIN,
        port: sshPort,
        privateKey: issued.privateKey,
        certificate: issued.certificate,
        expires: issued.expires,
      });
    }

    const keyMatch = path.match(/^\/api\/instances\/([^/]+)\/ssh-key$/);
    if (keyMatch && req.method === "GET") {
      const name = decodeURIComponent(keyMatch[1]);
      const ssh = await readSshKey(name);
      audit("credential.ssh-key", "static key downloaded", { target: name });
      res.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename="${INSTANCE_PREFIX}${name}.key"`,
      });
      return res.end(ssh.privateKey);
    }

    // Duplicate an instance.
    const duplicateMatch = path.match(/^\/api\/instances\/([^/]+)\/duplicate$/);
    if (duplicateMatch && req.method === "POST") {
      const body = await readJson(req);
      const result = await duplicateInstance(
        decodeURIComponent(duplicateMatch[1]),
        body.name,
      );
      return send(res, 201, result);
    }

    if (path === "/api/secrets" && req.method === "GET") {
      return send(res, 200, await listSecrets());
    }

    if (path === "/api/providers" && req.method === "GET") {
      return send(res, 200, { providers: await listProviders(), presets: PROVIDER_PRESETS });
    }

    if (path === "/api/providers/test" && req.method === "POST") {
      const body = await readJson(req);
      return send(res, 200, await testProvider(body));
    }

    if (path === "/api/providers/refresh" && req.method === "POST") {
      return send(res, 200, { results: await refreshAllProviders() });
    }

    const providerRefreshMatch = path.match(/^\/api\/providers\/([^/]+)\/refresh$/);
    if (providerRefreshMatch && req.method === "POST") {
      const result = await refreshProvider(decodeURIComponent(providerRefreshMatch[1]));
      audit("provider.refresh", decodeURIComponent(providerRefreshMatch[1]), {
        target: decodeURIComponent(providerRefreshMatch[1]),
      });
      return send(res, 200, result);
    }

    const providerMatch = path.match(/^\/api\/providers\/([^/]+)$/);
    if (providerMatch && req.method === "PUT") {
      const body = await readJson(req);
      const result = await saveProvider(decodeURIComponent(providerMatch[1]), body);
      audit("provider.save", decodeURIComponent(providerMatch[1]), {
        target: decodeURIComponent(providerMatch[1]),
      });
      return send(res, 200, result);
    }
    if (providerMatch && req.method === "DELETE") {
      await readJson(req);
      const result = await saveProvider(decodeURIComponent(providerMatch[1]), { delete: true });
      audit("provider.delete", decodeURIComponent(providerMatch[1]), {
        target: decodeURIComponent(providerMatch[1]),
      });
      return send(res, 200, result);
    }

    const secretMatch = path.match(/^\/api\/secrets\/([^/]+)$/);
    if (secretMatch && req.method === "PUT") {
      const body = await readJson(req);
      const result = await setSecret(decodeURIComponent(secretMatch[1]), body);
      // The value is never in the trail: only that the key changed.
      audit("secret.write", `set (${listHosts(body)})`, {
        target: decodeURIComponent(secretMatch[1]),
      });
      return send(res, 200, result);
    }
    if (secretMatch && req.method === "DELETE") {
      await readJson(req);
      const result = await setSecret(decodeURIComponent(secretMatch[1]), { delete: true });
      audit("secret.delete", "removed", {
        target: decodeURIComponent(secretMatch[1]),
      });
      return send(res, 200, result);
    }

    if (path.startsWith("/api/")) {
      return send(res, 404, { error: "not found" });
    }

    return serveStatic(req, res, path);
  } catch (err) {
    const status = err.status || 500;
    if (/^\/api\/v1(?:\/|$|\?)/.test(String(req.url || ""))) {
      return send(res, status, { error: errorEnvelope(status, err.message || "internal error") });
    }
    return send(res, status, { error: err.message || "internal error" });
  }
});


// A stray rejection must not take the control plane down. Node's default is to
// exit, and a console that dies because one background write failed is a
// console nobody can use to fix it. The failure is logged loudly instead, and
// the health endpoint still answers, so a restart is a deliberate choice.
process.on("unhandledRejection", (reason) => {
  console.error(`unhandled rejection: ${reason?.stack || reason}`);
});
process.on("uncaughtException", (err) => {
  console.error(`uncaught exception: ${err?.stack || err}`);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`opencode console listening on 0.0.0.0:${PORT}`);
  console.log(`namespace: ${NAMESPACE}  base domain: ${BASE_DOMAIN}`);
  // The trail is kept in a Secret, so a rollout must not start it over.
  readAudit()
    .then((events) => {
      if (!events.length) return;
      auditLog.splice(0, auditLog.length, ...events);
      console.log(`audit: restored ${events.length} event(s)`);
    })
    .catch(() => {});
});

// Sweep terminals whose page is gone. Checked at a fraction of the idle
// window, so a session is reaped within one interval of going idle.
const terminalSweep = setInterval(reapIdleTerminals, Math.max(1000, TERMINAL_IDLE_MS / 4));
terminalSweep.unref?.();

// The session archive keeps itself current: subscribe to event streams, poll
// the fallbacks, and reconcile once a minute. Unref'd like the sweep - the
// console serves even if the archive is slow to warm up.
startHistoryLoop();

// Shut down quickly on a rollout, instead of waiting out the grace period.
// Shut down promptly on a rollout. A terminal is a server sent event stream
// that never goes idle, so server.close() would wait for it forever: say
// goodbye to the shells first, then shed the rest.
let shuttingDown = false;
async function shutdown(why) {
  if (shuttingDown) return;
  shuttingDown = true;
  draining = true;
  console.log(`${why}: draining ${terminals.size} terminal(s)`);
  // Give the endpoints controller a moment to notice the 503 before the
  // listener closes, so in-flight requests finish on this pod instead of
  // racing the removal.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await Promise.all([...terminals.keys()].map((id) => terminalStop(id).catch(() => {})));
  server.close(() => process.exit(0));
  // A stream that is still open must not hold the pod past the grace period.
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
