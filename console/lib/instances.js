// instances.js - the lifecycle: creating one, listing them, publishing its
// apps, its ssh identity, and the http the console makes into it.
//
// Everything that needs the cluster goes through core.js; everything that needs
// a provider's key goes through providers.js.
import { readFileSync, writeFileSync, mkdirSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { randomBytes, createHash, createPrivateKey } from "node:crypto";
import { join } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { request } from "node:http";
import { probeAddress } from "./net.js";
import {
  sha256,
  k8s,
  k8sYaml,
  NAMESPACE,
  BASE_DOMAIN,
  INGRESS_CLASS,
  INSTANCE_IMAGE,
  NODE_IMAGE,
  CACHE_PVC,
  STORAGE_CLASS,
  CONSOLE_SERVICE,
  CONSOLE_USER,
  send,
  EXPOSE,
  SSH_USER,
  readTemplate,
  splitDocuments,
  chooseNodePort,
  webServiceName,
  getDeployment,
  apiPath,
  collectionPath,
  kindOf,
  nameOf,
  ensureCachedVersion,
  cachedVersions,
  latestVersion,
  INSTANCE_PREFIX,
} from "./core.js";
import { allProviderIds, providersBlock, secretGrant } from "./providers.js";
import { podMetrics } from "./metrics.js";
import { upgradeBlocker, upgradePatch, versionDelta } from "./upgrade.js";
import { instanceHealth } from "./health.js";
import {
  HIBERNATED,
  hibernatePatch,
  hibernatedAt,
  hibernationBlocker,
  isHibernated,
  wakePatch,
} from "./hibernate.js";
import {
  DEFAULT_MEMORY,
  appHost as appHostIn,
  appName,
  instanceName,
  memoryLimit,
  render,
  usageBytes,
} from "./units.js";
import { newCa } from "./sshca.js";
import { readTokens, writeTokens } from "./accounts.js";
import { hashToken } from "./v1.js";

// --- ssh keys ---------------------------------------------------------------
// Every instance gets its own key pair. The public key goes into the pod,
// the private key lives in a Secret and can be downloaded from the console.
export async function generateSshKey(name) {
  const dir = mkdtempSync(join(tmpdir(), "atum-ssh-"));
  const priv = join(dir, "key");
  const pub = `${priv}.pub`;
  try {
    execFileSync(
      process.execPath,
      ["/app/sshkeygen.mjs", priv, pub, `${INSTANCE_PREFIX}${name}`],
      { stdio: "pipe" },
    );
    return {
      privateKey: readFileSync(priv, "utf8"),
      publicKey: readFileSync(pub, "utf8"),
    };
  } finally {
    // The key lives in the Secret; the private copy in /tmp must not.
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function readSshKey(name) {
  const secret = await k8s(
    `/api/v1/namespaces/${NAMESPACE}/secrets/${INSTANCE_PREFIX}${name}-ssh`,
  );
  return {
    privateKey: Buffer.from(secret.data?.privateKey || "", "base64").toString("utf8"),
    publicKey: Buffer.from(secret.data?.publicKey || "", "base64").toString("utf8"),
  };
}

// --- ssh certificates -------------------------------------------------------
// One CA for the deployment, its private half only in a Secret. An instance
// trusts it (TrustedUserCAKeys), so a connection can be authorised by a
// certificate that lives for ten minutes instead of a key that lives forever.
export async function ensureSshCa() {
  try {
    const secret = await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/atum-ssh-ca`);
    const privateKey = Buffer.from(secret.data?.privateKey || "", "base64").toString("utf8");
    const publicKey = Buffer.from(secret.data?.publicKey || "", "base64").toString("utf8");
    if (privateKey && publicKey) return { privateKey, publicKey };
  } catch {}
  const ca = newCa();
  const secret = {
    apiVersion: "v1",
    kind: "Secret",
    metadata: { name: "atum-ssh-ca", namespace: NAMESPACE },
    type: "Opaque",
    data: {
      privateKey: Buffer.from(ca.privateKey, "utf8").toString("base64"),
      publicKey: Buffer.from(ca.publicKey, "utf8").toString("base64"),
    },
  };
  // PUT on a named object is an update, not an upsert: create it when absent.
  await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/atum-ssh-ca`, {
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
  console.log("==> ssh certificate authority created");
  return ca;
}

// Who was handed a credential, and when. Kept in memory and logged, because a
// control plane that hands out shell access should be able to say who asked.

// --- instance web ports -----------------------------------------------------
// A port of an instance that the console publishes.
//
// The declared ports live in one ClusterIP service per instance. A NodePort
// service would hand every port a node port as well, and that would put the
// app on the node's address - outside the console's password. A ClusterIP
// service is only reachable from inside the namespace, so the console's
// proxy is the only way out.
//
// The ports the platform itself uses are off limits: the sshd, the OpenCode
// server and the secret broker (which has no inbound auth and can substitute
// secret values). Publishing one of those would hand it to whoever holds the
// console password.
export const PLATFORM_PORTS = new Set([22, 4096, 8081]);

// A published port gets a host of its own, so the app is reached from a real
// browser instead of the console's frame: its own origin, no rewriting, and
// websockets work. The Ingress is the standard object; the class decides who
// serves it - the tailscale operator, traefik, nginx.
export const EXPOSE_CLASS = process.env.ATUM_EXPOSE_CLASS || INGRESS_CLASS || "traefik";
export const EXPOSE_DOMAIN = process.env.ATUM_EXPOSE_DOMAIN || BASE_DOMAIN;


// Every app of an instance gets a name of its own, under the instance:
// blog.demo.<domain>. The port is a setting, not part of the name.
export function appHost(name, app) {
  return appHostIn(name, app, EXPOSE_DOMAIN);
}


// The Ingress that puts one app of one instance on its own host.
export async function writeAppIngress(name, app, port) {
  const body = {
    apiVersion: "networking.k8s.io/v1",
    kind: "Ingress",
    metadata: {
      name: `${INSTANCE_PREFIX}${name}-${app}`,
      namespace: NAMESPACE,
      labels: {
        "app.kubernetes.io/part-of": "atum",
        "app.kubernetes.io/instance": name,
        "atum.dev/port": String(port),
        "atum.dev/app": app,
      },
    },
    spec: {
      ingressClassName: EXPOSE_CLASS,
      // The tailscale operator needs the name it serves in tls.hosts to
      // mint the certificate; other classes ignore it.
      ...(EXPOSE_CLASS === "tailscale"
        ? { tls: [{ hosts: [appHost(name, app)] }] }
        : {}),
      rules: [
        {
          host: appHost(name, app),
          http: {
            paths: [
              {
                path: "/",
                pathType: "Prefix",
                backend: {
                  service: { name: webServiceName(name), port: { number: port } },
                },
              },
            ],
          },
        },
      ],
    },
  };
  const headers = { "content-type": "application/json" };
  const path = `/apis/networking.k8s.io/v1/namespaces/${NAMESPACE}/ingresses/${INSTANCE_PREFIX}${name}-${app}`;
  await k8s(path, { method: "PUT", headers, body: JSON.stringify(body) }).catch(
    async (err) => {
      if (err.status !== 404) throw err;
      await k8s(`/apis/networking.k8s.io/v1/namespaces/${NAMESPACE}/ingresses`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
    },
  );
}

export async function deleteAppIngress(name, app) {
  await k8s(
    `/apis/networking.k8s.io/v1/namespaces/${NAMESPACE}/ingresses/${INSTANCE_PREFIX}${name}-${app}`,
    { method: "DELETE" },
  ).catch(() => {});
}

// The pod the instance runs in, for the probe.
export async function instancePodIp(name) {
  const pods = await k8s(
    `/api/v1/namespaces/${NAMESPACE}/pods?labelSelector=app.kubernetes.io/instance%3D${encodeURIComponent(name)}`,
  ).catch(() => null);
  const pod = (pods?.items || []).find(
    (p) => p.status?.podIP && !p.metadata?.deletionTimestamp,
  );
  return pod?.status?.podIP || "";
}

// Is the app reachable the way an Ingress will reach it - on the pod's own
// address? An app bound to 127.0.0.1 or ::1 is not, and the answer says which.
export async function probePort(name, port) {
  const ip = await instancePodIp(name).catch(() => "");
  const result = { reachable: false, address: ip, detail: "" };
  if (!ip) {
    result.detail = "the instance has no running pod";
    return result;
  }
  const ok = await probeAddress(ip, port).catch(() => false);
  result.reachable = ok;
  if (!ok) {
    result.detail =
      "nothing answers on the pod's own address; an app bound to 127.0.0.1 " +
      "or ::1 is only reachable through the console's tunnel. Start it on " +
      "0.0.0.0 (for example --host 0.0.0.0) to have a host of its own.";
  }
  return result;
}

export async function readWebPorts(name) {
  const svc = await k8s(
    `/api/v1/namespaces/${NAMESPACE}/services/${webServiceName(name)}`,
  ).catch(() => null);
  if (!svc) return [];
  let labels = {};
  try {
    labels = JSON.parse(svc.metadata?.annotations?.["atum.dev/port-labels"] || "{}");
  } catch {
    labels = {};
  }
  return (svc.spec?.ports || []).map((p) => ({
    port: p.port,
    label: labels[String(p.port)] || "",
  }));
}

export async function writeWebPorts(name, ports) {
  const labels = {};
  for (const p of ports) if (p.label) labels[String(p.port)] = p.label;
  const body = {
    apiVersion: "v1",
    kind: "Service",
    metadata: {
      name: webServiceName(name),
      namespace: NAMESPACE,
      labels: {
        "app.kubernetes.io/part-of": "atum",
        "app.kubernetes.io/instance": name,
      },
      annotations: { "atum.dev/port-labels": JSON.stringify(labels) },
    },
    spec: {
      type: "ClusterIP",
      ports: ports.map((p) => ({
        name: `web-${p.port}`,
        port: p.port,
        targetPort: p.port,
      })),
      selector: {
        "app.kubernetes.io/name": "atum-sandbox",
        "app.kubernetes.io/instance": name,
      },
    },
  };
  const headers = { "content-type": "application/json" };
  const path = `/api/v1/namespaces/${NAMESPACE}/services/${webServiceName(name)}`;
  // A service cannot have no ports at all, so the last one takes the service
  // with it.
  if (ports.length === 0) {
    await k8s(path, { method: "DELETE" }).catch((err) => {
      if (err.status !== 404) throw err;
    });
    return;
  }
  try {
    await k8s(path, { method: "PUT", headers, body: JSON.stringify(body) });
  } catch (err) {
    if (err.status !== 404) throw err;
    await k8s(`/api/v1/namespaces/${NAMESPACE}/services`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  }
}

export async function exposePort(name, port, label) {
  const instance = await k8s(
    `/apis/apps/v1/namespaces/${NAMESPACE}/deployments/${INSTANCE_PREFIX}${name}`,
  ).catch(() => null);
  if (!instance) throw Object.assign(new Error("no such instance"), { status: 404 });
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw Object.assign(new Error("the port must be a number between 1 and 65535"), {
      status: 400,
    });
  }
  if (PLATFORM_PORTS.has(port)) {
    throw Object.assign(
      new Error(`port ${port} belongs to the platform and cannot be published`),
      { status: 400 },
    );
  }
  const ports = await readWebPorts(name);
  const existing = ports.find((p) => p.port === port);
  // The app name is unique per instance: two ports cannot answer to one host.
  const asked = label || existing?.label;
  const taken = (value) => ports.some((p) => p.port !== port && p.label === value);
  // No name given: "app", or "app-<port>" when another app already has it.
  const wanted = asked ? appName(asked) : taken("app") ? `app-${port}` : "app";
  const clash = ports.find((p) => p.port !== port && p.label === wanted);
  if (clash) {
    throw Object.assign(
      new Error(`'${wanted}' is already the name of port ${clash.port}`),
      { status: 409 },
    );
  }
  const previous = existing?.label || "";
  if (existing) {
    existing.label = wanted;
  } else {
    ports.push({ port, label: wanted });
  }
  ports.sort((a, b) => a.port - b.port);
  await writeWebPorts(name, ports);
  // The service has to exist before the ingress can point at it.
  await writeAppIngress(name, wanted, port);
  // Renaming an app moves the host; the old Ingress is not overwritten.
  if (previous && previous !== wanted) await deleteAppIngress(name, previous);
  // The service and the host are written already: that is the publish. The
  // probe is advice, so a probe that fails must not turn a live publish into
  // an error the caller would retry.
  const probe = await probePort(name, port).catch((err) => ({
    reachable: false,
    address: "",
    detail: `published, but the probe failed: ${err.message}`,
  }));
  return {
    name,
    created: !existing,
    ports: ports.map((p) => ({ ...p, url: `http://${appHost(name, p.label)}` })),
    url: `http://${appHost(name, wanted)}`,
    app: wanted,
    port,
    probe,
  };
}

export async function unexposePort(name, port) {
  const ports = await readWebPorts(name);
  const gone = ports.find((p) => p.port === port);
  const kept = ports.filter((p) => p.port !== port);
  if (kept.length === ports.length) {
    throw Object.assign(new Error("that port is not published"), { status: 404 });
  }
  await writeWebPorts(name, kept);
  if (gone?.label) await deleteAppIngress(name, gone.label);
  return { name, ports: kept.map((p) => ({ ...p, url: `http://${appHost(name, p.label)}` })) };
}

// A call from inside an instance: the token it was born with is enough to
// publish a port of its own, and of no other instance.
export async function publishToken(name) {
  const secret = await k8s(
    `/api/v1/namespaces/${NAMESPACE}/secrets/${INSTANCE_PREFIX}${name}-token`,
  ).catch(() => null);
  return Buffer.from(secret?.data?.token || "", "base64").toString("utf8");
}

// Which instance is calling, if the call carries an instance token.
export async function callerInstance(req) {
  const header = String(req.headers.authorization || "");
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  const path = String(req.url || "");
  const match = path.match(/^\/api\/instances\/([^/]+)\//);
  if (!match) return null;
  const name = decodeURIComponent(match[1]);
  const expected = await publishToken(name);
  if (!expected || expected !== token) return null;
  return name;
}

// --- memory -----------------------------------------------------------------
// The agent's container holds the server *and* the agent's own tooling: an
// install, a build, a test suite. Their memory is what fills the cgroup, and
// a container that crosses its limit is killed whole - the server dies in the
// middle of a request and the agent sees the call disappear.
//
// So the limit is generous by default, and it can be raised per instance.

// --- the session store ------------------------------------------------------
// The session history lives in the instance's data directory. By default that
// is an emptyDir, which belongs to the pod: a container that is restarted
// keeps it, a pod that is replaced does not. An instance that is meant to
// outlive its pod - a real project, with real work in it - gets a volume of
// its own instead.
export function sessionVolume(name, persistent) {
  if (!persistent) return "          emptyDir: {}";
  return [
    "          persistentVolumeClaim:",
    `            claimName: ${INSTANCE_PREFIX}${name}-data`,
  ].join("\n");
}

// The workspace is the work: the files the agent writes. An emptyDir belongs
// to the pod, so a container that is replaced - by a rollout, an eviction or
// a change of the memory limit - takes the work with it. A persistent
// instance gets a volume of its own.
export function workspaceVolume(name, persistent) {
  if (!persistent) {
    return ["          emptyDir:", "            sizeLimit: 2Gi"].join("\n");
  }
  return [
    "          persistentVolumeClaim:",
    `            claimName: ${INSTANCE_PREFIX}${name}-workspace`,
  ].join("\n");
}

// --- files ------------------------------------------------------------------
// Headers the console sets for itself on a proxied response. The instance is
// the one being proxied, and the console is what the browser trusts.
export const CONSOLE_OWNED_HEADERS = new Set([
  "content-security-policy",
  "content-security-policy-report-only",
  "x-content-type-options",
  "x-frame-options",
  "referrer-policy",
  "permissions-policy",
  "cross-origin-opener-policy",
  "cross-origin-embedder-policy",
  "cross-origin-resource-policy",
  "strict-transport-security",
  "set-cookie",
]);

export const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

// A file from an instance's workspace, streamed from the instance's own file
// api. The console's password stays the only key.
export function streamFromInstance(req, res, target, headers) {
  let url;
  try {
    url = new URL(target);
  } catch {
    return send(res, 400, { error: "bad target" });
  }
  const upstream = request(
    {
      host: url.hostname,
      port: url.port || 80,
      path: url.pathname + url.search,
      method: req.method,
      headers: { ...headers, host: url.host },
    },
    (up) => {
      const out = {};
      for (const [key, value] of Object.entries(up.headers)) {
        if (HOP_BY_HOP.has(key)) continue;
        // The console decides these, not the instance. It runs the code in
        // that instance, so an instance header must not be able to relax the
        // policy on the console's own origin.
        if (CONSOLE_OWNED_HEADERS.has(key.toLowerCase())) continue;
        out[key] = value;
      }
      // The caller's own headers win over anything the instance sent.
      for (const [key, value] of Object.entries(headers || {})) out[key] = value;
      res.writeHead(up.statusCode || 502, out);
      up.pipe(res);
    },
  );
  upstream.setTimeout(30000, () => upstream.destroy(new Error("timeout")));
  upstream.on("error", () => {
    if (res.headersSent) return res.end();
    send(res, 502, { error: "the file could not be read" });
  });
  upstream.end();
  return undefined;
}

// --- talking to an instance -------------------------------------------------

// The console reaches an instance over the cluster DNS.
export function instanceOrigin(name) {
  return `http://${INSTANCE_PREFIX}${name}.${NAMESPACE}.svc.cluster.local:4096`;
}
export async function instancePassword(name) {
  try {
    const secret = await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/${INSTANCE_PREFIX}${name}-auth`);
    return Buffer.from(secret.data?.password || "", "base64").toString("utf8");
  } catch {
    return "";
  }
}

export async function instanceAuthHeader(name) {
  await requireAwake(name);
  const password = await instancePassword(name);
  return `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;
}

export async function instanceRequest(name, path, options = {}) {
  // One guard for every route that needs the pod: the console proxies, the
  // v1 prompt/messages/proxy, and the workspace. A sleeping instance has no
  // pod address, and "fetch failed" is not an answer.
  await requireAwake(name);
  const password = await instancePassword(name);
  const res = await fetch(`${instanceOrigin(name)}${path}`, {
    ...options,
    headers: {
      authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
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
    // Keep the upstream status: a missing workspace path is a 404, not a
    // console fault, and the caller needs the difference.
    const status = res.status >= 400 && res.status < 500 ? res.status : 502;
    throw Object.assign(
      new Error(body?.message || body?.error || `HTTP ${res.status}`),
      { status, upstreamStatus: res.status },
    );
  }
  return body;
}

// Give the instance a project and a session, so it is ready to use the
// moment someone opens it.
export async function setLastSession(name, session) {  if (!session) return;
  await k8s(
    `/apis/apps/v1/namespaces/${NAMESPACE}/deployments/${INSTANCE_PREFIX}${name}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/merge-patch+json" },
      body: JSON.stringify({
        metadata: { annotations: { "atum.dev/last-session": session } },
      }),
    },
  ).catch(() => {});
}

export async function latestSession(name) {
  const body = await instanceRequest(name, "/api/session?limit=1&order=desc").catch(
    () => null,
  );
  const list = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
  const session = list[0];
  return session?.id || session?.data?.id || "";
}

export async function ensureSession(name, title = "Sandbox") {
  try {
    const sessions = await instanceRequest(name, "/api/session");
    const list = Array.isArray(sessions) ? sessions : sessions?.data || [];
    if (list.length > 0) {
      const session = list[0];
      await setLastSession(name, session?.id || session?.data?.id || "");
      return session;
    }
    const created = await instanceRequest(name, "/api/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ directory: "/workspace", title }),
    });
    const session = created?.data || created;
    await setLastSession(name, session?.id || "");
    return session;
  } catch (err) {
    console.error(`ensureSession(${name}) failed: ${err.message}`);
    return null;
  }
}

// Wait for the instance to answer, then seed its first session. Runs in the
// background so creating an instance stays instant.
export function seedSessionWhenReady(name) {
  (async () => {
    const deadline = Date.now() + 180000;
    try {
      while (!cancelled.has(name) && Date.now() < deadline) {
        try {
          const info = await instanceRequest(name, "/api/info");
          if (info) {
            await ensureSession(name);
            return;
          }
        } catch {
          // not up yet
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
    } finally {
      cancelled.delete(name);
    }
  })();
}

// --- instance helpers ------------------------------------------------------
// The last memory sample seen per instance. metrics-server refreshes every
// 15s, so a pod that has just become ready may not be in the list yet; the
// last reading is more useful than a null, and 0 before the first reading.
const lastMemory = new Map();
// Names whose seed loop should stop because the instance is being destroyed.
const cancelled = new Set();

export async function listInstances() {
  // One list per kind, in parallel. Asking the api per instance meant ~7
  // round trips each, which is what made a refresh slow as instances grew.
  const list = (path) => k8s(path).catch(() => ({ items: [] }));
  const [deployments, pods, services, ingresses, secrets, configmaps, metrics] = await Promise.all([
    list(`/apis/apps/v1/namespaces/${NAMESPACE}/deployments?labelSelector=app.kubernetes.io/name%3Datum-sandbox`),
    list(`/api/v1/namespaces/${NAMESPACE}/pods?labelSelector=app.kubernetes.io/name%3Datum-sandbox`),
    list(`/api/v1/namespaces/${NAMESPACE}/services`),
    list(`/apis/networking.k8s.io/v1/namespaces/${NAMESPACE}/ingresses`),
    list(`/api/v1/namespaces/${NAMESPACE}/secrets`),
    list(`/api/v1/namespaces/${NAMESPACE}/configmaps`),
    podMetrics(),
  ]);

  const byInstance = (items, key) => {
    const map = new Map();
    for (const item of items) {
      const name = item.metadata?.labels?.[key];
      if (!name) continue;
      if (!map.has(name)) map.set(name, []);
      map.get(name).push(item);
    }
    return map;
  };
  const podsByInstance = byInstance(pods.items, "app.kubernetes.io/instance");
  const metricsByInstance = byInstance(metrics.items, "app.kubernetes.io/instance");
  const byName = new Map((services.items || []).map((s) => [s.metadata.name, s]));
  const ingressByName = new Map((ingresses.items || []).map((i) => [i.metadata.name, i]));
  const secretByName = new Map((secrets.items || []).map((s) => [s.metadata.name, s]));
  const configByName = new Map((configmaps.items || []).map((c) => [c.metadata.name, c]));

  const result = [];
  for (const dep of deployments.items || []) {
    const instance = dep.metadata.labels?.["app.kubernetes.io/instance"];
    if (!instance) continue;
    const name = dep.metadata.name;

    const instancePods = podsByInstance.get(instance) || [];
    const containerStatuses = instancePods.flatMap((p) => p.status?.containerStatuses || []);
    const lastCrash = containerStatuses.find((c) => c.lastState?.terminated)?.lastState
      ?.terminated;

    const agentContainer = (dep.spec?.template?.spec?.containers || []).find(
      (c) => c.name === "opencode",
    );
    const memoryLimitBytes = agentContainer?.resources?.limits?.memory || null;

    // What it is using right now, or the last sample if metrics-server has
    // not caught up with this pod. 0 is the value before the first sample.
    let memoryUsedBytes = 0;
    const usage = metricsByInstance
      .get(instance)
      ?.flatMap((m) => m.containers || [])
      .find((c) => c.name === "opencode")?.usage?.memory;
    if (usage !== undefined && usage !== null && usage !== "") {
      memoryUsedBytes = usageBytes(usage);
      lastMemory.set(instance, memoryUsedBytes);
    } else {
      memoryUsedBytes = lastMemory.get(instance) ?? 0;
    }

    const password = Buffer.from(
      secretByName.get(`${INSTANCE_PREFIX}${instance}-auth`)?.data?.password || "",
      "base64",
    ).toString("utf8");

    // The version comes from the deployment: talking to the instance for it
    // cost a round trip and told us nothing the pod did not.
    const envOf = (key) => (agentContainer?.env || []).find((e) => e.name === key)?.value || "";
    // Instances created before OPENCODE_VERSION existed carry the version only
    // in the bin volume's subPath, which is the directory mounted at
    // /opt/opencode. Reading both matters: the cache seeder protects the
    // versions this list reports, and a null let it prune a pinned binary.
    const opencodeVersion = pinnedVersion(dep);
    const image = dep.spec?.template?.spec?.containers?.[0]?.image || "";
    let configuredModel = "";
    try {
      configuredModel =
        JSON.parse(configByName.get(`${INSTANCE_PREFIX}${instance}-config`)?.data?.["opencode.json"] || "{}")
          .model || "";
    } catch {}
    const slash = configuredModel.indexOf("/");
    const modelProvider = slash > 0 ? configuredModel.slice(0, slash) : "";
    const modelID = slash > 0 ? configuredModel.slice(slash + 1) : configuredModel;

    const exposed = envOf("ATUM_EXPOSE") === "true";
    const lastSession = dep.metadata?.annotations?.["atum.dev/last-session"] || "";

    const volumes = dep.spec?.template?.spec?.volumes || [];
    const keepsSessions = Boolean(volumes.find((v) => v.name === "data")?.persistentVolumeClaim);
    const keepsFiles = Boolean(volumes.find((v) => v.name === "workspace")?.persistentVolumeClaim);

    const service = byName.get(name);
    const ingress = ingressByName.get(name);
    const host = ingress?.spec?.rules?.[0]?.host || `code.${instance}.${BASE_DOMAIN}`;

    const web = byName.get(webServiceName(instance));
    let portLabels = {};
    try {
      portLabels = JSON.parse(web?.metadata?.annotations?.["atum.dev/port-labels"] || "{}");
    } catch {
      portLabels = {};
    }
    const ports = (web?.spec?.ports || []).map((p) => ({
      port: p.port,
      label: portLabels[String(p.port)] || "",
      url: `http://${appHost(instance, portLabels[String(p.port)] || "")}`,
    }));

    result.push({
      name: instance,
      persistent: keepsSessions && keepsFiles,
      keepsSessions,
      keepsFiles,
      // The two switches, read from the deployment's annotations.
      ...instanceSwitches(dep),
      ready: (dep.status?.readyReplicas || 0) > 0,
      replicas: dep.status?.replicas || 0,
      readyReplicas: dep.status?.readyReplicas || 0,
      restarts: containerStatuses.reduce((sum, c) => sum + (c.restartCount || 0), 0),
      phase: instancePods[0]?.status?.phase || "Unknown",
      memoryLimit: memoryLimitBytes,
      memoryUsed: memoryUsedBytes,
      lastCrash: lastCrash
        ? {
            reason: lastCrash.reason || "Unknown",
            exitCode: lastCrash.exitCode ?? null,
            finishedAt: lastCrash.finishedAt || null,
            oom: lastCrash.reason === "OOMKilled",
          }
        : null,
      // The diagnosis, not just the numbers: the page sorts on this and the
      // audit trail records when it changes.
      health: instanceHealth({
        hibernated: isHibernated(dep),
        ready: (dep.status?.readyReplicas || 0) > 0,
        readyReplicas: dep.status?.readyReplicas || 0,
        replicas: dep.status?.replicas || 0,
        restarts: containerStatuses.reduce((sum, c) => sum + (c.restartCount || 0), 0),
        phase: instancePods[0]?.status?.phase || "Unknown",
        lastCrash: lastCrash
          ? {
              reason: lastCrash.reason || "Unknown",
              exitCode: lastCrash.exitCode ?? null,
              finishedAt: lastCrash.finishedAt || null,
              oom: lastCrash.reason === "OOMKilled",
            }
          : null,
        created: dep.metadata.creationTimestamp,
      }),
      nodePort: service?.spec?.ports?.[0]?.nodePort || null,
      sshPort: (service?.spec?.ports || []).find((p) => p.name === "ssh")?.nodePort || null,
      host,
      url: `http://${host}`,
      username: "opencode",
      password,
      opencodeVersion,
      // `version` is the OpenCode version everywhere; `image` is the container.
      version: opencodeVersion || "",
      image,
      model: configuredModel,
      provider: modelProvider,
      modelID,
      capabilities: null,
      exposed,
      tunnel: exposed,
      published: ports.length > 0,
      lastSession,
      ports,
      created: dep.metadata.creationTimestamp,
      hibernated: isHibernated(dep),
      hibernatedAt: hibernatedAt(dep),
    });
  }
  const names = new Set(result.map((i) => i.name));
  for (const key of lastMemory.keys()) if (!names.has(key)) lastMemory.delete(key);
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

// The model an instance was configured with, as "provider/model". The prompt
// route uses it to refuse a provider/model that does not match the instance.
// The providers an instance's config carries. Empty for an instance made before
// the config listed them all.
export async function instanceProviders(name) {
  const cm = await k8s(
    `/api/v1/namespaces/${NAMESPACE}/configmaps/${INSTANCE_PREFIX}${name}-config`,
  ).catch(() => null);
  try {
    const config = JSON.parse(cm?.data?.["opencode.json"] || "{}");
    const ids = Object.keys(config.providers || {});
    return ids.length ? ids : [];
  } catch {
    return [];
  }
}

export async function instanceModel(name) {
  const cm = await k8s(
    `/api/v1/namespaces/${NAMESPACE}/configmaps/${INSTANCE_PREFIX}${name}-config`,
  ).catch(() => null);
  try {
    return JSON.parse(cm?.data?.["opencode.json"] || "{}").model || "";
  } catch {
    return "";
  }
}

// Block until the deployment has a ready replica, then return the instance
// with its last memory sample. The budget is the caller's; 30s is the cap.
export async function instanceExists(name) {
  try {
    await getDeployment(name);
    return true;
  } catch (err) {
    if (err.status === 404) return false;
    throw err;
  }
}

export async function waitForInstance(name, seconds = 30) {
  const budget = Math.max(0, Math.min(Number(seconds) || 0, 30));
  const started = Date.now();
  let ready = false;

  for (;;) {
    let dep = null;
    try {
      dep = await getDeployment(name);
    } catch (err) {
      if (err.status === 404) return { instance: null, seconds: 0, timedOut: false };
    }
    ready = (dep?.status?.readyReplicas || 0) > 0;
    if (ready || Date.now() - started >= budget * 1000) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  const instance = (await listInstances()).find((i) => i.name === name) || null;
  return {
    instance,
    seconds: Math.round((Date.now() - started) / 1000),
    timedOut: !instance?.ready,
  };
}

// The config that goes into the instance ConfigMap. It is pure so the
// credential boundary can be checked without a cluster: the only key here is
// the broker placeholder, never a provider value.
export function instanceConfig(providerModel, providers) {
  return JSON.stringify(
    {
      $schema: "https://opencode.ai/config.json",
      update: "disable",
      username: "opencode",
      ...(providerModel ? { model: providerModel } : {}),
      ...(Object.keys(providers || {}).length ? { providers: providers || {} } : {}),
    },
    null,
    2,
  );
}

// The template holds the providers block inside a yaml block scalar indented
// by four spaces, so every line carries that indent and the json keeps its own.
export function providersBlockTextFor(providers) {
  const providersJson = Object.keys(providers || {}).length
    ? JSON.stringify(providers, null, 2)
    : "";
  return providersJson
    ? ',\n      "providers": ' +
        providersJson
          .split("\n")
          .map((l, i) => (i === 0 ? l : "      " + l))
          .join("\n")
    : "";
}

// The values the instance template is rendered with. Keep this in one place:
// a placeholder in the template that is missing here becomes a literal
// "{{NAME}}" in the pod, which is how sshd was silently disabled.
export function instanceTemplateValues({
  namespace = NAMESPACE,
  name,
  password,
  model = "",
  providersBlock = "",
  allowedSecrets = "",
  host,
  ingressClass = INGRESS_CLASS || "traefik",
  nodeImage = NODE_IMAGE,
  instanceImage = INSTANCE_IMAGE || NODE_IMAGE,
  binaryVersion = "",
  configHash = "",
  passwordHash = "",
  baseDomain = BASE_DOMAIN,
  cachePvc = CACHE_PVC,
  expose = EXPOSE,
  httpPort = "",
  sshPort = "",
  consoleUrl = consoleServiceUrl(),
  memory = DEFAULT_MEMORY,
  sessionVolume: sessionVolumeDoc = "          emptyDir: {}",
  workspaceVolume: workspaceVolumeDoc = "          emptyDir:\n            sizeLimit: 2Gi",
  ssh = true,
  mcpBlock = "",
  memorySwitch = "false",
  archiveSwitch = "true",
} = {}) {
  return {
    NAMESPACE: namespace,
    NAME: name,
    PASSWORD: password,
    MODEL: model,
    PROVIDERS_BLOCK: providersBlock,
    MCP_BLOCK: mcpBlock,
    MEMORY_SWITCH: memorySwitch,
    ARCHIVE_SWITCH: archiveSwitch,
    ALLOWED_SECRETS: allowedSecrets,
    HOST: host,
    INGRESS_CLASS: ingressClass,
    NODE_IMAGE: nodeImage,
    INSTANCE_IMAGE: instanceImage,
    BINARY_VERSION: binaryVersion,
    CONFIG_HASH: configHash,
    PASSWORD_HASH: passwordHash,
    BASE_DOMAIN: baseDomain,
    CACHE_PVC: cachePvc,
    ATUM_EXPOSE: expose === "false" ? "false" : "true",
    ATUM_SSH: ssh === false ? "false" : "true",
    NODE_PORT: String(httpPort || ""),
    SSH_NODE_PORT: String(sshPort || ""),
    CONSOLE_URL: consoleUrl,
    MEMORY_LIMIT: memory,
    SESSION_VOLUME: sessionVolumeDoc,
    WORKSPACE_VOLUME: workspaceVolumeDoc,
  };
}

// The console's address inside the cluster - what an instance calls when its
// agent uses the memory tools. One definition, so the config and the template
// cannot disagree about where the console is.
export function consoleServiceUrl() {
  return `http://${CONSOLE_SERVICE}.${NAMESPACE}.svc.cluster.local`;
}

// --- the two switches an instance is created with -----------------------------
//
// Memory: the instance's agent gets the console's memory tools, through a token
// of its own that reaches nothing but the memory store.
// Archive: the console's engine replicates this instance's sessions into the
// central archive. Both default to on, and both are recorded on the Deployment
// so the list, the engine and any re-render read one answer.

// The token's name. Prefixed so a leaked listing still says what it is, and
// derived from the instance so the revoke on destroy cannot miss it.
export function memoryTokenName(name) {
  return `sandbox-${name}`;
}

// Mint the sandbox's own token, or replace the one it has. Returns the value
// so the caller can inject it into the config in the same breath.
export async function issueMemoryToken(name) {
  const tokenName = memoryTokenName(name);
  const token = `atum_${randomBytes(24).toString("hex")}`;
  const tokens = await readTokens();
  tokens[tokenName] = {
    hash: hashToken(token),
    owner: CONSOLE_USER,
    role: "sandbox",
    instances: [name],
    created: new Date().toISOString(),
    note: `memory for the '${name}' sandbox`,
  };
  await writeTokens(tokens);
  return { name: tokenName, token };
}

// A destroyed sandbox must not leave a working credential behind.
export async function revokeMemoryToken(name) {
  const tokenName = memoryTokenName(name);
  const tokens = await readTokens();
  if (!tokens[tokenName]) return { name: tokenName, revoked: false };
  delete tokens[tokenName];
  await writeTokens(tokens);
  return { name: tokenName, revoked: true };
}

// The MCP block the instance's opencode.json carries. It launches the stdio
// server from the tools mount, pointed at the console's service. Rendered as
// text because the template splices it into a JSON block scalar, the way the
// providers block is spliced.
export function mcpBlockTextFor(options = {}) {
  // A caller with no arguments is the common case (no memory), so it must answer
  // empty rather than throw on the destructure.
  const { url, token } = options || {};
  if (!url || !token) return "";
  const block = {
    console: {
      type: "local",
      command: ["node", "/opt/atum-tools/console-memory-mcp.mjs"],
      enabled: true,
      environment: { ATUM_CONSOLE: url, ATUM_TOKEN: token },
    },
  };
  const json = JSON.stringify(block, null, 2);
  return `,\n      "mcp": ${json
    .split("\n")
    .map((l, i) => (i === 0 ? l : "      " + l))
    .join("\n")}`;
}

// What was actually stored on the deployment, for the list and a re-render.
export function instanceSwitches(deployment) {
  const annotations = deployment?.metadata?.annotations || {};
  // An instance made before the switches existed has neither annotation: it
  // predates the tools, and it is not archived by the engine's new rule.
  const memory = annotations["atum.dev/memory"];
  const archive = annotations["atum.dev/archive"];
  return {
    memory: memory === undefined ? false : memory === "true",
    archive: archive === undefined ? false : archive === "true",
  };
}

export async function createInstance({
  name,
  model,
  password,
  provider,
  memory,
  persistent,
  ssh,
  secrets,
  // The two switches. Undefined means "the caller did not ask", which is on: a
  // fresh sandbox gets the memory tools and is archived unless told not to.
  // `memory` already means RAM here, so this one is named for what it grants.
  memoryTools = undefined,
  archive = undefined,
}) {
  instanceName(name);
  const existing = await k8s(
    `/apis/apps/v1/namespaces/${NAMESPACE}/deployments/${INSTANCE_PREFIX}${name}`,
  ).catch(() => null);
  if (existing) {
    throw Object.assign(new Error(`instance '${name}' already exists`), { status: 409 });
  }
  lastMemory.delete(name);
  cancelled.delete(name);

  const template = readTemplate();
  if (!template) throw new Error("the instance template is missing");

  // Resolve the newest OpenCode release and make sure the shared cache has it.
  // Every version a running instance is pinned to is protected from pruning:
  // replacing the newest must not make an older instance unstartable.
  const version = await latestVersion();
  const pinned = (await listInstances())
    .map((i) => i.opencodeVersion)
    .filter(Boolean);
  await ensureCachedVersion(version, { protect: pinned });

  const secret = password || randomBytes(18).toString("hex");
  // The instance's own UI lives at code.<name>: <name> itself is for the
  // apps it serves.
  const host = `code.${name}.${BASE_DOMAIN}`;

  // The instance trusts this CA, so a certificate can stand in for a key.
  await ensureSshCa();
  // The instance's own SSH key pair. It is always made (the pod mounts the
  // public half), but an instance created without ssh runs no sshd, so the
  // key opens nothing.
  const sshKeyPair = await generateSshKey(name);

  // A paid provider: the model is "<provider>/<model>" and the instance
  // reaches the endpoint through the broker, so the key stays out of it.
  //
  // The config carries EVERY provider, not only the chosen one, so the model
  // can be switched afterwards without recreating the instance. The chosen
  // provider is put first; the block is an object, but the console's own
  // ordering is what the picker shows.
  const chosen = provider ? [provider] : [];
  const all = await allProviderIds();
  const providerIds = [...new Set([...chosen, ...all])];
  // The model is declared under the provider that will serve it.
  const providers = await providersBlock(providerIds, model);
  const providerModel = provider && model ? `${provider}/${model}` : model;
  // Provider keys are per-instance; named secrets remain available unless a
  // narrower grant was asked for. Existing instances have no list and keep
  // their old "all" behaviour.
  const allowedSecrets = await secretGrant(
    provider,
    Array.isArray(secrets) ? secrets : null,
  );

  // Memory: on unless the caller said off. The token itself is minted inside
  // the rollback range below - it writes to the cluster, and anything between
  // here and there that throws would otherwise leave a live credential for an
  // instance that was never created.
  const wantsMemory = memoryTools !== false;

  const opencodeConfig = instanceConfig(providerModel, providers);
  const configHash = await sha256(opencodeConfig);
  const passwordHash = await sha256(secret);
  // The providers block is spliced into the template's JSON.
  const providersBlockText = providersBlockTextFor(providers);

  // Two node ports: one for the web UI, one for SSH.
  const httpPort = await chooseNodePort();
  const sshPort = await chooseNodePort(httpPort ? [httpPort] : []);

  // Everything that can fail while the pod is being described happens inside
  // the rollback range, so a failure cannot leave a credential behind.
  const created = [];
  let memoryToken = null;
  let documents;
  try {
    memoryToken = wantsMemory ? await issueMemoryToken(name) : null;

    const values = instanceTemplateValues({
      name,
      password: secret,
      model: providerModel || "",
      providersBlock: providersBlockText,
      mcpBlock: memoryToken
        ? mcpBlockTextFor({ url: consoleServiceUrl(), token: memoryToken.token })
        : "",
      memorySwitch: wantsMemory ? "true" : "false",
      archiveSwitch: archive === false ? "false" : "true",
      allowedSecrets: allowedSecrets.join(","),
      host,
      binaryVersion: version,
      configHash,
      passwordHash,
      httpPort,
      sshPort,
      memory: memoryLimit(memory, process.env.ATUM_MEMORY_LIMIT || DEFAULT_MEMORY),
      sessionVolume: sessionVolume(name, persistent),
      workspaceVolume: workspaceVolume(name, persistent),
      ssh,
    });

    documents = splitDocuments(render(template, values));

    // The volumes of a persistent instance: the sessions and the work.
    if (persistent) {
      for (const [suffix, size] of [
        ["data", "2Gi"],
        ["workspace", "8Gi"],
      ]) {
        const claim = `${INSTANCE_PREFIX}${name}-${suffix}`;
        const spec = {
          apiVersion: "v1",
          kind: "PersistentVolumeClaim",
          metadata: { name: claim, namespace: NAMESPACE },
          spec: {
            accessModes: ["ReadWriteOnce"],
            resources: { requests: { storage: size } },
            ...(STORAGE_CLASS ? { storageClassName: STORAGE_CLASS } : {}),
          },
        };
        await k8s(`/api/v1/namespaces/${NAMESPACE}/persistentvolumeclaims/${claim}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(spec),
        }).catch(async () => {
          await k8s(`/api/v1/namespaces/${NAMESPACE}/persistentvolumeclaims`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(spec),
          });
        });
        created.push(`PersistentVolumeClaim/${claim}`);
      }
    }

    // The token the agent publishes ports with. It can do that and nothing
    // else, and only for its own instance.
    await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/${INSTANCE_PREFIX}${name}-token`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        apiVersion: "v1",
        kind: "Secret",
        metadata: { name: `${INSTANCE_PREFIX}${name}-token`, namespace: NAMESPACE },
        type: "Opaque",
        data: { token: Buffer.from(randomBytes(18).toString("hex"), "utf8").toString("base64") },
      }),
    }).catch(async () => {
      await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          apiVersion: "v1",
          kind: "Secret",
          metadata: { name: `${INSTANCE_PREFIX}${name}-token`, namespace: NAMESPACE },
          type: "Opaque",
          data: { token: Buffer.from(randomBytes(18).toString("hex"), "utf8").toString("base64") },
        }),
      });
    });
    created.push(`Secret/${INSTANCE_PREFIX}${name}-token`);

    // The SSH key pair, as a Secret of its own.
    await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/${INSTANCE_PREFIX}${name}-ssh`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        apiVersion: "v1",
        kind: "Secret",
        metadata: { name: `${INSTANCE_PREFIX}${name}-ssh`, namespace: NAMESPACE },
        type: "Opaque",
        data: {
          privateKey: Buffer.from(sshKeyPair.privateKey, "utf8").toString("base64"),
          publicKey: Buffer.from(sshKeyPair.publicKey, "utf8").toString("base64"),
        },
      }),
    }).catch(async () => {
      // It did not exist yet - create it.
      await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          apiVersion: "v1",
          kind: "Secret",
          metadata: { name: `${INSTANCE_PREFIX}${name}-ssh`, namespace: NAMESPACE },
          type: "Opaque",
          data: {
            privateKey: Buffer.from(sshKeyPair.privateKey, "utf8").toString("base64"),
            publicKey: Buffer.from(sshKeyPair.publicKey, "utf8").toString("base64"),
          },
        }),
      });
    });
    created.push(`Secret/${INSTANCE_PREFIX}${name}-ssh`);
    for (const doc of documents) {
      // The node port is assigned by the cluster, so drop the explicit value.
      const cleaned = doc.replace(/^\s*nodePort:\s*$/m, "");
      const kind = kindOf(cleaned);
      const resourceName = nameOf(cleaned);
      const path = collectionPath(kind);
      if (!path) continue;
      await k8sYaml(path, "POST", cleaned);
      created.push(`${kind}/${resourceName}`);
    }
  } catch (err) {
    // Roll back everything this create made, including PVCs and Secrets - and
    // the token, which no sandbox will ever use now.
    if (memoryToken) await revokeMemoryToken(name).catch(() => {});
    for (const item of created) {
      const [k, n] = item.split("/");
      const p = apiPath(k, n);
      if (p) await k8s(p, { method: "DELETE" }).catch(() => {});
    }
    throw err;
  }

  // The instance gets its project and first session as soon as it is up.
  seedSessionWhenReady(name);
  await refreshSshConfig();

  return {
    name,
    host,
    url: `http://${host}`,
    password: secret,
    version,
    image: INSTANCE_IMAGE || NODE_IMAGE,
    model: providerModel || "",
    modelID: provider && model ? model : model || "",
    provider: provider || "",
    // Echo what was actually built, so a caller (and a duplicate) does not have
    // to read it back from the cluster.
    persistent: Boolean(persistent),
    keepsSessions: Boolean(persistent),
    keepsFiles: Boolean(persistent),
    memoryLimit: memoryLimit(memory, process.env.ATUM_MEMORY_LIMIT || DEFAULT_MEMORY),
    // Echo the switches, so the caller does not have to read them back.
    memoryEnabled: wantsMemory,
    archiveEnabled: archive !== false,
    documents: created,
  };
}

// The OpenCode version an instance is pinned to, from whichever field the
// deployment carries. Instances created before OPENCODE_VERSION existed record
// it only in the bin volume's subPath.
export function pinnedVersion(deployment) {
  const spec = deployment?.spec?.template?.spec;
  if (!spec) return null;
  const agent = (spec.containers || []).find((c) => c.name === "opencode") || spec.containers?.[0];
  const env = (agent?.env || []).find((e) => e.name === "OPENCODE_VERSION")?.value;
  if (env) return env;
  const mount = (agent?.volumeMounts || []).find((m) => m.name === "bin");
  if (mount?.subPath) return mount.subPath;
  return null;
}

// What a duplicate must inherit from the Deployment rather than the ConfigMap.
// Memory and the storage mode live here; the model lives in the ConfigMap.
// Dropping them turned a durable 6Gi instance into a disposable default one.
export function inheritedInstanceSettings(deployment) {
  const agent = (deployment?.spec?.template?.spec?.containers || []).find(
    (c) => c.name === "opencode",
  );
  const volumes = deployment?.spec?.template?.spec?.volumes || [];
  // The two switches are part of what a duplicate inherits. Dropping them gave
  // every copy the defaults - memory tools on and archived - so duplicating an
  // instance the operator had deliberately locked down handed the copy a
  // console credential and a place in the archive.
  const { memory: memoryTools, archive } = instanceSwitches(deployment);
  return {
    memory: agent?.resources?.limits?.memory || "",
    persistent: Boolean(
      volumes.find((v) => v.name === "workspace")?.persistentVolumeClaim &&
        volumes.find((v) => v.name === "data")?.persistentVolumeClaim,
    ),
    memoryTools,
    archive,
  };
}

// Duplicate an instance: the same model, memory and storage mode, a new name, a
// new password, and its own project and session.
export async function duplicateInstance(source, name) {
  instanceName(name);
  let model = "";
  let provider = "";
  try {
    const cm = await k8s(
      `/api/v1/namespaces/${NAMESPACE}/configmaps/${INSTANCE_PREFIX}${source}-config`,
    );
    const config = JSON.parse(cm.data?.["opencode.json"] || "{}");
    model = config.model || "";
    // Split "provider/model" back apart, if it was a paid provider.
    const slash = model.indexOf("/");
    if (slash > 0 && Object.keys(config.providers || {}).includes(model.slice(0, slash))) {
      provider = model.slice(0, slash);
      model = model.slice(slash + 1);
    }
  } catch {}

  // Memory, storage and the two switches live on the Deployment, not the
  // ConfigMap.
  let memory = "";
  let persistent = false;
  // Fail closed if the source cannot be read: withholding a credential from a
  // copy is recoverable by re-creating it, handing one out is not.
  let memoryTools = false;
  let archive = false;
  try {
    const dep = await getDeployment(source);
    ({ memory, persistent, memoryTools, archive } = inheritedInstanceSettings(dep));
  } catch {}

  const result = await createInstance({
    name,
    model,
    provider,
    ...(memory ? { memory } : {}),
    ...(persistent ? { persistent: true } : {}),
    // Sent explicitly: the copy of a sandbox without memory tools must not get
    // them because a field was left out.
    memoryTools,
    archive,
  });
  return { ...result, source };
}

// Is the instance asleep? Callers that need a running pod use this to answer
// honestly instead of leaking "fetch failed" from a missing pod IP.
export async function instanceIsAsleep(name, { read = getDeployment } = {}) {
  const dep = await read(name).catch((err) => {
    if (err.status === 404) throw err;
    return null;
  });
  return dep ? isHibernated(dep) : false;
}

// The guard every pod-dependent route shares. Exported so a test can prove the
// refusal happens before any request is attempted.
export async function requireAwake(name, { read = getDeployment } = {}) {
  if (await instanceIsAsleep(name, { read })) throw asleepError(name);
}

// The answer for a route that needs the pod while the instance sleeps.
export function asleepError(name) {
  return Object.assign(
    new Error(`'${name}' is asleep; wake it first`),
    { status: 409, code: "asleep" },
  );
}

// Freeze and wake. Only the replica count and the annotation change, so a
// hibernated instance keeps every object it owns and comes back reading the
// same volumes.
export async function hibernateInstance(name, { closeTerminals } = {}) {
  const dep = await getDeployment(name);
  const blocker = hibernationBlocker(dep);
  if (blocker) {
    throw Object.assign(new Error(blocker), { status: 409 });
  }
  if (isHibernated(dep)) {
    return { name, hibernated: true, changed: false };
  }
  // A shell holds a pty in the pod that is about to go away. Close the ones
  // the console owns first, so the page sees "the terminal closed" instead of
  // a stream that stops answering.
  if (closeTerminals) await closeTerminals(name).catch(() => {});
  await k8s(`/apis/apps/v1/namespaces/${NAMESPACE}/deployments/${INSTANCE_PREFIX}${name}`, {
    method: "PATCH",
    headers: { "content-type": "application/merge-patch+json" },
    body: JSON.stringify(hibernatePatch()),
  });
  return { name, hibernated: true, changed: true };
}

export async function wakeInstance(name) {
  const dep = await getDeployment(name);
  if (!isHibernated(dep)) {
    return { name, hibernated: false, changed: false };
  }
  await k8s(`/apis/apps/v1/namespaces/${NAMESPACE}/deployments/${INSTANCE_PREFIX}${name}`, {
    method: "PATCH",
    headers: { "content-type": "application/merge-patch+json" },
    body: JSON.stringify(wakePatch()),
  });
  return { name, hibernated: false, changed: true };
}

// --- upgrading a running instance -------------------------------------------
// An instance pins its OpenCode binary at creation: the Deployment mounts
// /opt/opencode/<version> from the shared cache. Moving it is a patch of that
// mount and the env var, plus the rollout the pod does anyway.
//
// The risk is not the patch, it is the restart: a version that cannot start
// leaves an instance that was working down. So this waits for the new pod and,
// if it never becomes ready, puts the old version back. The caller gets the
// truth either way rather than a 200 over a broken instance.
export async function upgradeInstance(
  name,
  { version, closeTerminals, waitSeconds = 60 } = {},
) {
  const dep = await getDeployment(name);
  const from = pinnedVersion(dep);
  // No version means "the newest one the node already has". Resolving it here
  // rather than in the caller means every door - page, cli, mcp - behaves the
  // same, and nobody has to ask twice.
  const asked = String(version || "").trim();
  const to = asked || (await cachedVersions()).slice(-1)[0] || "";
  if (!to) {
    throw Object.assign(new Error("no OpenCode version is seeded on this node"), {
      status: 409,
    });
  }

  const blocker = upgradeBlocker({ hibernated: isHibernated(dep), from, to });
  if (blocker) {
    throw Object.assign(new Error(blocker), { status: 409 });
  }

  // The binary must be on the node before the pod asks for it, or the pod
  // starts and fails on a missing mount. Protect every version in use, so
  // seeding the new one cannot prune a sibling's.
  const pinned = (await listInstances()).map((i) => i.opencodeVersion).filter(Boolean);
  await ensureCachedVersion(to, { protect: [...pinned, from].filter(Boolean) });

  // The shells live in the pod that is about to be replaced.
  if (closeTerminals) await closeTerminals(name).catch(() => {});

  // A JSON patch, not a merge patch: a merge patch on a list of containers
  // replaces the entry and drops its image. See upgrade.js.
  const patch = async (v) => {
    const live = await getDeployment(name);
    return k8s(`/apis/apps/v1/namespaces/${NAMESPACE}/deployments/${INSTANCE_PREFIX}${name}`, {
      method: "PATCH",
      headers: { "content-type": "application/json-patch+json" },
      body: JSON.stringify(upgradePatch(live, v)),
    });
  };

  await patch(to);

  const deadline = Date.now() + Math.max(5, Math.min(Number(waitSeconds) || 60, 300)) * 1000;
  let ready = false;
  let current = null;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    current = await getDeployment(name).catch(() => null);
    // Both the rollout and the readiness have to agree: a Deployment can say
    // "updated" while the one pod it has is crash-looping.
    const rolled = (current?.status?.updatedReplicas || 0) > 0;
    if (rolled && (current?.status?.readyReplicas || 0) > 0) {
      ready = true;
      break;
    }
  }

  if (ready) {
    return { name, upgraded: true, from, to, delta: versionDelta(from, to) };
  }

  // It did not come up. Put it back, and say plainly that it was rolled back.
  const restored = await patch(from).then(
    () => true,
    () => false,
  );
  const delta = versionDelta(from, to);
  throw Object.assign(
    new Error(
      `${name} did not become ready on ${to}; ` +
        (restored
          ? `it was put back on ${from}. Check that ${to} can run this instance's configuration.`
          : `putting it back on ${from} also failed - restart it or restore from a backup.`),
    ),
    { status: 502, code: "upgrade_failed", from, to, rolledBack: restored, delta },
  );
}

export async function destroyInstance(name) {
  cancelled.add(name);
  // Every app host carries the instance label, even one whose label was
  // changed or whose web Service is already gone. Delete by the label, not by
  // the ports we happen to read now.
  const appIngresses = await k8s(
    `/apis/networking.k8s.io/v1/namespaces/${NAMESPACE}/ingresses?labelSelector=${encodeURIComponent(`app.kubernetes.io/instance=${name},atum.dev/app`)}`,
  ).catch(() => ({ items: [] }));
  for (const ing of appIngresses.items || []) {
    const appName = ing.metadata?.name;
    if (!appName) continue;
    await k8s(
      `/apis/networking.k8s.io/v1/namespaces/${NAMESPACE}/ingresses/${appName}`,
      { method: "DELETE" },
    ).catch(() => {});
  }
  const targets = [
    ["Deployment", `${INSTANCE_PREFIX}${name}`],
    ["Service", `${INSTANCE_PREFIX}${name}`],
    ["Service", `${INSTANCE_PREFIX}${name}-web`],
    ["Ingress", `${INSTANCE_PREFIX}${name}`],
    ["Secret", `${INSTANCE_PREFIX}${name}-auth`],
    ["Secret", `${INSTANCE_PREFIX}${name}-ssh`],
    ["Secret", `${INSTANCE_PREFIX}${name}-token`],
    ["ConfigMap", `${INSTANCE_PREFIX}${name}-config`],
    // The volumes of a persistent instance go with it.
    ["PersistentVolumeClaim", `${INSTANCE_PREFIX}${name}-data`],
    ["PersistentVolumeClaim", `${INSTANCE_PREFIX}${name}-workspace`],
  ];
  // Its sandbox token goes with it. A credential that outlives the sandbox it
  // was minted for is a credential nobody will ever notice.
  const revokedToken = await revokeMemoryToken(name).catch(() => null);
  const deleted = revokedToken?.revoked
    ? [{ kind: "ApiToken", name: revokedToken.name }]
    : [];
  for (const [kind, resourceName] of targets) {
    const path = apiPath(kind, resourceName);
    if (!path) continue;
    try {
      await k8s(path, { method: "DELETE" });
      deleted.push({ kind, name: resourceName });
    } catch (err) {
      if (err.status !== 404) throw err;
    }
  }
  lastMemory.delete(name);
  // The instance is gone, so its DNS name and its ssh entry go with it.
  await refreshSshConfig();
  return { name, deleted };
}

// Logs are the process output. The conversation is not there; say so in the
// answer itself, because a caller may never read the tool description.
const LOG_NOTE = "container stdout/stderr; the prompt transcript is in console_messages";

export async function instanceLogs(name, tailLines = 300) {
  const pods = await k8s(
    `/api/v1/namespaces/${NAMESPACE}/pods?labelSelector=app.kubernetes.io/instance%3D${name}`,
  );
  const pod = (pods.items || [])[0];
  if (!pod) return { logs: "", note: LOG_NOTE };
  const logs = await k8s(
    `/api/v1/namespaces/${NAMESPACE}/pods/${pod.metadata.name}/log?container=opencode&tailLines=${tailLines}`,
  ).catch(() => "");
  return { logs: typeof logs === "string" ? logs : logs?.raw || "", note: LOG_NOTE };
}

let lastSshConfig = null;

// `instances` is the list the caller already has: the ssh config is derived
// from it, so a refresh no longer makes its own deployments call.
// Recompute the ssh config from a fresh list. If the list itself failed, do
// not write an empty config: that would silently remove every host.
export async function refreshSshConfig() {
  const instances = await listInstances().catch(() => null);
  if (!instances) {
    console.warn("ssh config not updated: the instance list could not be read");
    return;
  }
  await writeSshConfig(instances);
}

export function sshConfig(instances, { host = BASE_DOMAIN || "localhost", user = SSH_USER } = {}) {
  const lines = [
    "# Atum - generated by the console, do not edit by hand.",
    "# Append this to ~/.ssh/config to get one alias per instance.",
    "",
  ];
  for (const instance of instances || []) {
    lines.push(`Host sandbox-${instance.name}`);
    lines.push(`  HostName ${host}`);
    if (user) lines.push(`  User ${user}`);
    lines.push("");
  }
  return lines.join("\n");
}

export async function writeSshConfig(instances) {
  const config = sshConfig(instances);
  if (config === lastSshConfig) return config;
  lastSshConfig = config;
  // Server side apply, so this creates the ConfigMap the first time.
  await k8s(
    `/api/v1/namespaces/${NAMESPACE}/configmaps/atum-ssh-config?fieldManager=atum-console&force=true`,
    {
      method: "PATCH",
      headers: { "content-type": "application/apply-patch+yaml" },
      body: JSON.stringify({
        apiVersion: "v1",
        kind: "ConfigMap",
        metadata: { name: "atum-ssh-config", namespace: NAMESPACE },
        data: { config },
      }),
    },
  ).catch(() => {});
  return config;
}


// --- usage ------------------------------------------------------------------
// OpenCode keeps the numbers itself: /api/experimental/session/stats returns
// tokens by kind, cost, steps, tool calls, the per-model split and the days it
// was active. The console only asks and adds up.
const ZERO_TOKENS = () => ({
  input: 0,
  output: 0,
  reasoning: 0,
  cache: { read: 0, write: 0 },
});

export async function instanceUsage(name, { from, to } = {}) {
  // The endpoint takes an open or closed window in Unix milliseconds and a
  // timezone for its own day buckets. Pinning UTC keeps a live row's dates
  // agreeing with the archive's, which buckets in UTC.
  const query = new URLSearchParams();
  if (from) query.set("from", String(from));
  if (to) query.set("to", String(to));
  query.set("timezone", "UTC");
  const body = await instanceRequest(
    name,
    `/api/experimental/session/stats?${query.toString()}`,
  ).catch(() => null);
  const d = body?.data;
  if (!d) {
    return {
      name,
      available: false,
      sessions: 0,
      prompts: 0,
      steps: 0,
      tokens: ZERO_TOKENS(),
      cost: 0,
      tools: { calls: 0, succeeded: 0, failed: 0 },
      models: [],
      activity: [],
    };
  }
  return {
    name,
    available: true,
    range: d.range,
    sessions: d.sessions || 0,
    subagents: d.subagents || 0,
    prompts: d.prompts || 0,
    steps: d.steps || 0,
    tokens: {
      input: d.tokens?.input || 0,
      output: d.tokens?.output || 0,
      reasoning: d.tokens?.reasoning || 0,
      cache: {
        read: d.tokens?.cache?.read || 0,
        write: d.tokens?.cache?.write || 0,
      },
    },
    cost: d.cost || 0,
    tools: {
      calls: d.tools?.totals?.calls || 0,
      succeeded: d.tools?.totals?.succeeded || 0,
      failed: d.tools?.totals?.failed || 0,
      unfinished: d.tools?.totals?.unfinished || 0,
    },
    activeDays: d.activeDays || 0,
    models: (d.models || []).map((m) => ({
      id: m.model?.id || "",
      provider: m.model?.providerID || "",
      steps: m.steps || 0,
      tokens: {
        input: m.tokens?.input || 0,
        output: m.tokens?.output || 0,
        reasoning: m.tokens?.reasoning || 0,
        cache: { read: m.tokens?.cache?.read || 0, write: m.tokens?.cache?.write || 0 },
      },
      cost: m.cost || 0,
    })),
    activity: d.activity || [],
  };
}

// Every instance, and the totals across them. A ready instance is asked for
// the window it can answer for; an instance that is gone answers from the
// archive instead. That is what makes a destroyed sandbox's spend survive.
const USAGE_TTL_MS = 30_000;
const usageCache = new Map();
const usagePending = new Map();

const ZERO_ARCHIVE = Object.freeze({
  rows: [],
  byInstance: {},
  totals: { cost: 0, tokensIn: 0, tokensOut: 0, sessions: 0 },
  undated: { cost: 0, tokensIn: 0, tokensOut: 0, sessions: 0 },
});
const ZERO_ARCHIVE_ROW = Object.freeze({ cost: 0, tokensIn: 0, tokensOut: 0, sessions: 0 });

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const keyOf = (since, until) => `${since}:${until}`;

// The reader is injectable so the cache, the merge and the single-flight
// behaviour can be tested without a cluster, a real instance or a real archive.
export async function usageSummary({
  force = false,
  since = 0,
  until = Number.MAX_SAFE_INTEGER,
  readInstances,
  readUsage,
  readArchive,
  now = Date.now,
} = {}) {
  const key = keyOf(since, until);
  const at = now();
  const cached = usageCache.get(key);
  if (!force && cached && at - cached.at < USAGE_TTL_MS) return cached.value;
  if (usagePending.has(key)) return usagePending.get(key);
  const pending = computeUsage({ since, until, readInstances, readUsage, readArchive, now })
    .then((value) => {
      usageCache.set(key, { at: now(), value });
      return value;
    })
    .finally(() => {
      usagePending.delete(key);
    });
  usagePending.set(key, pending);
  return pending;
}

export function clearUsageCache() {
  usageCache.clear();
  usagePending.clear();
}

/**
 * The durable half and the live half, merged.
 *
 * Both sides are asked for the same window, so the two measurements describe
 * the same period and neither needs a delta estimate. For a live instance the
 * larger of the two wins per field: the archive is the only surviving copy of
 * a session the instance has since deleted, and the live store is the only
 * copy of the minute the archive has not synced yet. Taking the larger can
 * never invent spend, and it can never lose the spend that started the
 * question - an instance destroyed after a reboot.
 */
async function computeUsage({
  since = 0,
  until = Number.MAX_SAFE_INTEGER,
  readInstances,
  readUsage,
  readArchive,
  now = Date.now,
} = {}) {
  const at = now();
  const instances = await (readInstances ? readInstances() : listInstances());
  const ready = instances.filter((i) => i.ready);
  const window = {
    from: since > 0 ? since : undefined,
    to: until === Number.MAX_SAFE_INTEGER ? undefined : until,
  };
  const allTime = since === 0 && until === Number.MAX_SAFE_INTEGER;
  const includesNow = until >= at;

  const [liveRows, archive] = await Promise.all([
    Promise.all(
      ready.map((i) => (readUsage ? readUsage(i.name, window) : instanceUsage(i.name, window))),
    ),
    Promise.resolve(
      readArchive
        ? readArchive({ since, until, includeUndated: allTime })
        : ZERO_ARCHIVE,
    ),
  ]);

  const live = new Map(liveRows.map((row) => [row.name, row]));
  const archived = archive.byInstance || {};
  const readyByName = new Map(instances.map((i) => [i.name, i]));

  // Every instance the cluster knows, plus every instance the archive
  // remembers: the second set is the one that was destroyed, and it is the
  // whole reason this merge exists.
  const names = [...new Set([...instances.map((i) => i.name), ...Object.keys(archived)])];

  const rows = [];
  const idle = [];
  for (const name of names) {
    const liveRow = live.get(name);
    const isLive = Boolean(liveRow && liveRow.available !== false);
    const saved = archived[name] || ZERO_ARCHIVE_ROW;
    const larger = (liveValue, savedValue) => {
      const kept = Number(savedValue) || 0;
      if (!isLive) return kept;
      return Math.max(kept, Number(liveValue) || 0);
    };

    const sessions = larger(liveRow?.sessions, saved.sessions);
    if (!isLive && !sessions) {
      // Nothing to say yet: listed as a placeholder so the panel does not hide
      // an instance that merely has no history.
      idle.push({
        name,
        available: false,
        ready: Boolean(readyByName.get(name)?.ready),
        source: "none",
        tokens: ZERO_TOKENS(),
        sessions: 0,
        prompts: 0,
        steps: 0,
        cost: 0,
        tools: {},
        models: [],
        activity: [],
      });
      continue;
    }

    rows.push({
      name,
      available: isLive,
      ready: Boolean(readyByName.get(name)?.ready),
      // Which side answered. The panel says "archived" instead of pretending
      // a running instance's numbers when the instance is gone.
      source: isLive ? "live" : "archive",
      sessions,
      prompts: isLive ? liveRow.prompts || 0 : 0,
      steps: isLive ? liveRow.steps || 0 : 0,
      subagents: isLive ? liveRow.subagents || 0 : 0,
      tokens: {
        input: larger(liveRow?.tokens?.input, saved.tokensIn),
        output: larger(liveRow?.tokens?.output, saved.tokensOut),
        reasoning: isLive ? liveRow.tokens?.reasoning || 0 : 0,
        cache: {
          read: isLive ? liveRow.tokens?.cache?.read || 0 : 0,
          write: isLive ? liveRow.tokens?.cache?.write || 0 : 0,
        },
      },
      cost: larger(liveRow?.cost, saved.cost),
      tools: isLive
        ? liveRow.tools || { calls: 0, succeeded: 0, failed: 0, unfinished: 0 }
        : { calls: 0, succeeded: 0, failed: 0, unfinished: 0 },
      models: isLive ? liveRow.models || [] : [],
      activity: isLive ? liveRow.activity || [] : [],
    });
  }

  // The archive's days, plus whatever the live store has not synced yet. The
  // second part is attributed to today, because that is when it happened:
  // leaving it out of the series would make the bars disagree with the total.
  const days = new Map();
  const bucket = (day) => {
    if (!days.has(day)) {
      days.set(day, { date: day, cost: 0, tokens: { input: 0, output: 0 }, sessions: 0 });
    }
    return days.get(day);
  };
  for (const row of archive.rows || []) {
    const entry = bucket(row.day);
    entry.cost += row.cost;
    entry.tokens.input += row.tokensIn;
    entry.tokens.output += row.tokensOut;
    entry.sessions += row.sessions;
  }
  if (includesNow) {
    const today = dayOf(at);
    for (const row of rows) {
      const liveRow = live.get(row.name);
      if (!row.available || !liveRow) continue;
      const saved = archived[row.name] || ZERO_ARCHIVE_ROW;
      const extraCost = Math.max(0, (Number(liveRow.cost) || 0) - saved.cost);
      const extraIn = Math.max(0, (Number(liveRow.tokens?.input) || 0) - saved.tokensIn);
      const extraOut = Math.max(0, (Number(liveRow.tokens?.output) || 0) - saved.tokensOut);
      const extraSessions = Math.max(0, (Number(liveRow.sessions) || 0) - saved.sessions);
      if (!extraCost && !extraIn && !extraOut && !extraSessions) continue;
      const entry = bucket(today);
      entry.cost += extraCost;
      entry.tokens.input += extraIn;
      entry.tokens.output += extraOut;
      entry.sessions += extraSessions;
    }
  }

  const totals = {
    instances: rows.length,
    sessions: 0,
    prompts: 0,
    steps: 0,
    tokens: ZERO_TOKENS(),
    cost: 0,
    tools: { calls: 0, succeeded: 0, failed: 0, unfinished: 0 },
    models: {},
  };
  for (const row of rows) {
    totals.sessions += row.sessions;
    totals.prompts += row.prompts;
    totals.steps += row.steps;
    totals.cost += row.cost;
    totals.tokens.input += row.tokens.input;
    totals.tokens.output += row.tokens.output;
    totals.tokens.reasoning += row.tokens.reasoning;
    totals.tokens.cache.read += row.tokens.cache.read;
    totals.tokens.cache.write += row.tokens.cache.write;
    for (const key of ["calls", "succeeded", "failed", "unfinished"]) {
      totals.tools[key] += row.tools[key] || 0;
    }
    for (const model of row.models) {
      const id = `${model.provider}/${model.id}`;
      const entry = (totals.models[id] ||= {
        provider: model.provider,
        id: model.id,
        steps: 0,
        tokens: ZERO_TOKENS(),
        cost: 0,
        instances: 0,
      });
      entry.steps += model.steps;
      entry.cost += model.cost;
      entry.tokens.input += model.tokens.input;
      entry.tokens.output += model.tokens.output;
      entry.tokens.reasoning += model.tokens.reasoning;
      entry.tokens.cache.read += model.tokens.cache.read;
      entry.tokens.cache.write += model.tokens.cache.write;
      entry.instances += 1;
    }
  }

  return {
    at: new Date(at).toISOString(),
    range: {
      since: since === 0 ? "" : new Date(since).toISOString(),
      until: until === Number.MAX_SAFE_INTEGER ? "" : new Date(until).toISOString(),
      all: allTime,
    },
    // True when the window reaches the present, so the total carries a live
    // reading that the next sync will fold into the archive.
    partial: includesNow && rows.some((row) => row.available),
    totals: { ...totals, models: Object.values(totals.models).sort((a, b) => b.steps - a.steps) },
    instances: [...rows, ...idle],
    series: [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1)),
    undated: archive.undated || { cost: 0, tokensIn: 0, tokensOut: 0, sessions: 0 },
  };
}
