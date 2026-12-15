// core.js - what every other module needs: the configuration, the cluster
// client, the two http helpers, the template, and the audit log.
//
// Nothing here knows about instances or providers, so it can be imported
// anywhere without a cycle.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

export const PORT = parseInt(process.env.PORT || "8080", 10);
// A line per request, off by default: the audit trail already records what
// changed, and a control plane's log should be quiet unless asked. Set
// ACCESS_LOG=1 when an operator needs to see traffic.
export const ACCESS_LOG = process.env.ACCESS_LOG === "1";
export const NAMESPACE = process.env.NAMESPACE || "atum";
// Every per-instance Kubernetes object is named with this prefix.
// One constant, so producers and consumers cannot drift apart.
export const INSTANCE_PREFIX = "atum-";
export const BASE_DOMAIN = process.env.BASE_DOMAIN || "";
export const INGRESS_CLASS = process.env.INGRESS_CLASS || "";
// What the instances run. The stock node image installs sshd and tmux at
// start; a prebuilt one already has them (see scripts/build-image.sh).
export const INSTANCE_IMAGE = process.env.INSTANCE_IMAGE || "";
export const NODE_IMAGE = process.env.NODE_IMAGE || "node:26.13.0-alpine";
export const NPM_REGISTRY = process.env.NPM_REGISTRY || "https://registry.npmjs.org";
export const CACHE_PVC = process.env.CACHE_PVC || "atum-bin-cache";
export const STORAGE_CLASS = process.env.STORAGE_CLASS || "";
export const CONSOLE_SERVICE = process.env.ATUM_CONSOLE_SERVICE || "atum-console";
export const EXPOSE = process.env.ATUM_EXPOSE || "false";
export const CONSOLE_PASSWORD = process.env.CONSOLE_PASSWORD || "";
export const CONSOLE_USER = process.env.CONSOLE_USER || "atum";
export const CONSOLE_VERSION = process.env.CONSOLE_VERSION || "";
export const TOKEN_FILE = process.env.TOKEN_FILE || "/var/run/secrets/kubernetes.io/serviceaccount/token";
export const TEMPLATE_FILE = process.env.TEMPLATE_FILE || "/etc/atum-template/manifests.yaml";
export const PUBLIC_DIR = process.env.PUBLIC_DIR || "/app/public";

export const K8S_HOST = process.env.KUBERNETES_SERVICE_HOST || "";
export const K8S_PORT = process.env.KUBERNETES_SERVICE_PORT || "443";
export const K8S_API = process.env.K8S_API || (K8S_HOST ? `https://${K8S_HOST}:${K8S_PORT}` : "");
export const SSH_USER = process.env.SSH_USER || "";
// The pages of the apps are served on a host of their own, so a page in the
// browser panel has a real origin and cannot reach the console's own api.
// The console's host is the only one that may frame them.
export const CONSOLE_HOST = process.env.ATUM_CONSOLE_HOST || "";
// What the ingress actually serves. Kept separate from the host so the api
// reference and the links it hands out say https when there is a certificate.
export const CONSOLE_SCHEME = process.env.ATUM_CONSOLE_SCHEME === "https" ? "https" : "http";

// --- the instance runtime --------------------------------------------------
// Every instance is an OpenCode server. There is no terminal-harness branch.

// The service account token, read once.
let token = "";
try {
  token = readFileSync(TOKEN_FILE, "utf8").trim();
} catch {
  token = "";
}

// The cluster call every route depends on. Without a timeout a stalled API
// server would hold a console request open forever - there is no socket
// timeout by default - and /api/state would never answer.
export const K8S_TIMEOUT_MS = Number(process.env.K8S_TIMEOUT_MS || 20000);

export async function k8s(path, options = {}) {
  if (!K8S_API) throw new Error("no kubernetes api available");
  const res = await fetch(`${K8S_API}${path}`, {
    ...options,
    signal: options.signal || AbortSignal.timeout(K8S_TIMEOUT_MS),
    headers: {
      authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text };
  }
  if (!res.ok) {
    const message = body?.message || `HTTP ${res.status}`;
    const error = new Error(message);
    error.status = res.status;
    error.body = body;
    throw error;
  }
  return body;
}

export function k8sYaml(path, method, yaml) {
  return k8s(path, {
    method,
    headers: { "content-type": "application/yaml" },
    body: yaml,
  });
}

export function readTemplate() {
  try {
    return readFileSync(TEMPLATE_FILE, "utf8");
  } catch {
    return "";
  }
}

export function splitDocuments(yaml) {
  return yaml
    .split(/^---\s*$/m)
    .map((doc) => doc.trim())
    .filter((doc) => doc && !doc.startsWith("#"));
}

export async function chooseNodePort(taken = []) {
  const min = parseInt(process.env.NODE_PORT_MIN || "31000", 10);
  const max = parseInt(process.env.NODE_PORT_MAX || "31099", 10);
  const services = await k8s(`/api/v1/namespaces/${NAMESPACE}/services`).catch(() => null);
  const used = new Set(taken);
  for (const svc of services?.items || []) {
    for (const port of svc.spec?.ports || []) {
      if (port.nodePort) used.add(port.nodePort);
    }
  }
  for (let port = min; port <= max; port++) {
    if (!used.has(port)) return port;
  }
  return null;
}

export async function getDeployment(name) {
  return k8s(`/apis/apps/v1/namespaces/${NAMESPACE}/deployments/${INSTANCE_PREFIX}${name}`);
}

export function webServiceName(name) {
  return `${INSTANCE_PREFIX}${name}-web`;
}

// The largest body the console will accept. Nothing it accepts is close to
// this: a create spec, a prompt, a provider record. Without a cap, one huge
// body is buffered whole and takes the pod down with OOMKilled - verified with
// a 200 MB request. The limit is deliberately generous and enforced on bytes,
// not on the parsed object.
export const MAX_BODY_BYTES = 1024 * 1024;

export async function readJson(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      throw Object.assign(
        new Error(`the request body is larger than ${MAX_BODY_BYTES} bytes`),
        { status: 413, code: "too_large" },
      );
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export function send(res, status, body, headers = {}) {
  const payload = body === undefined ? "" : JSON.stringify(body);
  const head = res.req?.method === "HEAD" || status === 204 || status === 304;
  const acceptsGzip = /\bgzip\b/.test(
    String(res.req?.headers?.["accept-encoding"] || ""),
  );
  const compress = payload.length >= 1024 && acceptsGzip;
  const encoded = compress ? gzipSync(payload) : Buffer.from(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": encoded.length,
    // A control plane must never be served from a shared cache: a stale
    // /api/state would show instances that are already gone. Callers that
    // have a validator (the v1 list) override this per response.
    "cache-control": "no-store",
    ...(compress ? { "content-encoding": "gzip", vary: "accept-encoding" } : {}),
    ...headers,
  });
  if (head) return res.end();
  res.end(encoded);
}

// --- the audit trail ---------------------------------------------------------
// Every action that changes something, or hands out a credential, is recorded
// here and in the pod's own log. A ring in memory is only half of it: the
// console restarts on every rollout, and the trail must outlive that, so the
// newest events are also written to a Secret in the namespace.
//
// A record is an object, not a line, because the page has to filter and group
// it. The line in the pod log stays flat and greppable.
export const AUDIT_LIMIT = 500;
export const AUDIT_SECRET = "atum-audit";

export const auditLog = [];

function actorOf(actor) {
  if (!actor) return CONSOLE_USER;
  if (typeof actor === "string") return actor;
  if (actor.name) return actor.name;
  return CONSOLE_USER;
}

// `action` is a short verb-ish key ("instance.create"), `detail` is a sentence,
// and everything optional is left out of the record rather than set to null.
export function audit(action, detail = "", extra = {}) {
  const record = {
    at: new Date().toISOString(),
    actor: actorOf(extra.actor),
    action,
    detail: detail || action,
    ...(extra.target ? { target: extra.target } : {}),
    ...(extra.status ? { status: extra.status } : {}),
    ...(extra.via ? { via: extra.via } : {}),
  };
  // The flat line keeps kubectl logs useful and greppable, in the same shape
  // as before so existing readers do not break.
  const suffix = record.target ? ` [${record.target}]` : "";
  const flat = `${record.at}  ${record.actor}  ${record.action}${suffix}  ${record.detail}`;
  console.log(`audit: ${flat}`);

  auditLog.unshift(record);
  if (auditLog.length > AUDIT_LIMIT) auditLog.length = AUDIT_LIMIT;

  // Not awaited: an action must not fail because its audit write did. The
  // next write carries any event that this one loses.
  queueAuditWrite();
  return record;
}

export function auditLines() {
  return auditLog.map((r) => {
    const suffix = r.target ? ` [${r.target}]` : "";
    return `${r.at}  ${r.actor}  ${r.action}${suffix}  ${r.detail}`;
  });
}

// Writes are coalesced: a burst of actions must not become a burst of writes.
let auditWrite = null;
let auditDirty = false;

function queueAuditWrite() {
  auditDirty = true;
  if (auditWrite) return;
  auditWrite = setTimeout(async () => {
    auditWrite = null;
    if (!auditDirty) return;
    auditDirty = false;
    try {
      await writeAudit();
    } catch {
      // A cluster that is briefly unreachable must not lose the trail twice:
      // the next action schedules another write that includes these events.
      auditDirty = true;
    }
  }, 1000);
  auditWrite.unref?.();
}

export async function writeAudit() {
  const secret = {
    apiVersion: "v1",
    kind: "Secret",
    metadata: { name: AUDIT_SECRET, namespace: NAMESPACE },
    type: "Opaque",
    data: { "events.json": Buffer.from(JSON.stringify(auditLog), "utf8").toString("base64") },
  };
  await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/${AUDIT_SECRET}`, {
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
  return auditLog;
}

// Load the trail back on boot, newest first. A missing secret is a fresh
// install, not an error.
export async function readAudit() {
  try {
    const secret = await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/${AUDIT_SECRET}`);
    const raw = Buffer.from(secret.data?.["events.json"] || "", "base64").toString("utf8");
    if (!raw) return [];
    const events = JSON.parse(raw);
    return Array.isArray(events) ? events.slice(0, AUDIT_LIMIT) : [];
  } catch {
    return [];
  }
}

export async function latestVersion() {
  try {
    const res = await fetch(`${NPM_REGISTRY}/@opencode/cli/latest`);
    const body = await res.json();
    if (body?.version) return body.version;
  } catch {}
  // The registry cannot be reached. The node still has the versions it
  // cached, so the newest of those will do.
  const cached = await newestCachedVersion();
  if (cached) return cached;
  throw new Error(`the opencode registry (${NPM_REGISTRY}) cannot be reached`);
}

// Every version seeded on the node, oldest first.
//
// The Job's TARGET_VERSION is the record, not its name: a Job is named
// `atum-cache-2-1-2b` for a version 2.1.2, because Kubernetes appends a
// suffix and older seeders truncated differently. Parsing the name lost most
// versions - it reported two of six - so the env var is read instead, with the
// name kept only as a fallback for a Job that predates it.
export async function cachedVersions() {
  const jobs = await k8s(
    `/apis/batch/v1/namespaces/${NAMESPACE}/jobs?labelSelector=app.kubernetes.io/part-of%3Datum`,
  ).catch(() => null);

  const versions = [];
  for (const job of jobs?.items || []) {
    // A Job that failed for good did not seed anything.
    if ((job.status?.failed || 0) >= 3 && !job.status?.succeeded) continue;
    const env = (job.spec?.template?.spec?.containers || [])[0]?.env || [];
    const target = env.find((e) => e.name === "TARGET_VERSION")?.value;
    const version = target || versionFromJobName(job.metadata?.name);
    if (version && !versions.includes(version)) versions.push(version);
  }

  versions.sort((a, b) => {
    const pa = String(a).split(".").map((n) => Number(n) || 0);
    const pb = String(b).split(".").map((n) => Number(n) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const diff = (pa[i] || 0) - (pb[i] || 0);
      if (diff !== 0) return diff;
    }
    return 0;
  });
  return versions;
}

// `atum-cache-2-1-2b` -> "2.1.2". Only a fallback: the last segment may
// carry a suffix that is not part of the version, so this guesses.
function versionFromJobName(name) {
  const raw = String(name || "").replace(/^atum-cache-/, "");
  if (!raw) return "";
  const parts = raw.split("-");
  if (parts.length < 2) return "";
  const nums = parts.map((p) => {
    const m = /^(\d+)/.exec(p);
    return m ? m[1] : "";
  });
  if (nums.some((n) => !n)) return "";
  return nums.join(".");
}

export async function newestCachedVersion() {
  const versions = await cachedVersions();
  return versions.length ? versions[versions.length - 1] : null;
}

// The seeder Job, separated from the cluster call so the env can be tested.
// PROTECT_VERSIONS carries every version a running instance is pinned to; the
// installer refuses to prune those, or an old instance cannot start again.
export function cacheSeedJob(version, protect = []) {
  const protectedVersions = [...new Set([version, ...protect].filter(Boolean))];
  const jobName = `atum-cache-${version.replace(/\./g, "-")}`;
  const jobManifest = {
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: {
      name: jobName,
      namespace: NAMESPACE,
      labels: { "app.kubernetes.io/part-of": "atum" },
    },
    spec: {
      backoffLimit: 3,
      ttlSecondsAfterFinished: 604800,
      template: {
        metadata: { labels: { "app.kubernetes.io/part-of": "atum" } },
        spec: {
          restartPolicy: "OnFailure",
          securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000 },
          containers: [
            {
              name: "seeder",
              image: NODE_IMAGE,
              imagePullPolicy: "IfNotPresent",
              command: ["node", "/app/install.mjs"],
              env: [
                { name: "CACHE_DIR", value: "/cache" },
                { name: "NPM_REGISTRY", value: NPM_REGISTRY },
                { name: "TARGET_VERSION", value: version },
                // Versions the running instances are pinned to must never be
                // pruned, or a restart of an older instance cannot start.
                { name: "PROTECT_VERSIONS", value: protectedVersions.join(",") },
              ],
              volumeMounts: [
                { name: "cache", mountPath: "/cache" },
                { name: "code", mountPath: "/app", readOnly: true },
              ],
            },
          ],
          volumes: [
            { name: "cache", persistentVolumeClaim: { claimName: CACHE_PVC } },
            { name: "code", configMap: { name: "atum-installer", defaultMode: 0o444 } },
          ],
        },
      },
    },
  };
  return { jobName, jobManifest };
}

export async function ensureCachedVersion(version, { protect = [] } = {}) {
  const { jobName, jobManifest } = cacheSeedJob(version, protect);
  const job = await k8s(`/apis/batch/v1/namespaces/${NAMESPACE}/jobs/${jobName}`).catch(() => null);
  if (job?.status?.succeeded) return;
  if (job) {
    await k8s(`/apis/batch/v1/namespaces/${NAMESPACE}/jobs/${jobName}`, { method: "DELETE" }).catch(() => {});
  }
  await k8s(`/apis/batch/v1/namespaces/${NAMESPACE}/jobs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(jobManifest),
  });

  // Wait for the seeder, so the instance can start immediately afterwards.
  const deadline = Date.now() + 900000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    const current = await k8s(`/apis/batch/v1/namespaces/${NAMESPACE}/jobs/${jobName}`).catch(() => null);
    if (current?.status?.succeeded) return;
    // A Job that has given up says so at once: BackoffLimitExceeded means it
    // will never succeed, so waiting out the budget only makes the caller
    // wait 15 minutes for news that was already there.
    const gaveUp = (current?.status?.conditions || []).some(
      (c) => c.type === "Failed" && c.status === "True",
    );
    if (gaveUp) {
      // Leave nothing behind for the next attempt to trip over.
      await k8s(`/apis/batch/v1/namespaces/${NAMESPACE}/jobs/${jobName}`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ propagationPolicy: "Background" }),
      }).catch(() => {});
      throw new Error(`the binary cache seeder could not fetch ${version}`);
    }
    if ((current?.status?.failed || 0) >= 3) {
      throw new Error("the binary cache seeder failed");
    }
  }
  throw new Error("timed out seeding the binary cache");
}

export function kindOf(doc) {
  const m = doc.match(/^kind:\s*(\S+)/m);
  return m ? m[1] : "";
}

export function nameOf(doc) {
  const m = doc.match(/^metadata:\s*\n(?:.*\n)*?\s+name:\s*(\S+)/m);
  return m ? m[1] : "";
}

export function apiPath(kind, name) {
  switch (kind) {
    case "Secret":
      return `/api/v1/namespaces/${NAMESPACE}/secrets/${name}`;
    case "ConfigMap":
      return `/api/v1/namespaces/${NAMESPACE}/configmaps/${name}`;
    case "Service":
      return `/api/v1/namespaces/${NAMESPACE}/services/${name}`;
    case "Ingress":
      return `/apis/networking.k8s.io/v1/namespaces/${NAMESPACE}/ingresses/${name}`;
    case "Deployment":
      return `/apis/apps/v1/namespaces/${NAMESPACE}/deployments/${name}`;
    case "PersistentVolumeClaim":
      return `/api/v1/namespaces/${NAMESPACE}/persistentvolumeclaims/${name}`;
    default:
      return null;
  }
}

export function collectionPath(kind) {
  switch (kind) {
    case "Secret":
      return `/api/v1/namespaces/${NAMESPACE}/secrets`;
    case "ConfigMap":
      return `/api/v1/namespaces/${NAMESPACE}/configmaps`;
    case "Service":
      return `/api/v1/namespaces/${NAMESPACE}/services`;
    case "Ingress":
      return `/apis/networking.k8s.io/v1/namespaces/${NAMESPACE}/ingresses`;
    case "Deployment":
      return `/apis/apps/v1/namespaces/${NAMESPACE}/deployments`;
    default:
      return null;
  }
}

export async function sha256(text) {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

