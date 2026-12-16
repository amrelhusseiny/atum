// broker.js - the secret broker.
//
// Runs as a sidecar in every Atum instance pod. It holds the secret
// VALUES; the opencode container next to it only ever sees the secret NAMES.
//
// The broker never returns a value. It substitutes a value into an outbound
// request and returns the response. Every substitution is checked against a
// per-secret allowlist of destination hosts, so a secret cannot be sent
// somewhere it does not belong.
//
// Endpoints:
//   GET  /healthz              liveness
//   GET  /secrets              names + policy (never values)
//   GET  /secrets/:name        always 403 - values are never returned
//   POST /fetch                substitute a secret into an outbound request
//   ALL  /proxy/:provider/*    reverse proxy for model providers
//
// Zero dependencies: node's built in http and fetch are enough.
//
// createBroker() is the testable core. The file also starts it when run
// directly, which is how the sidecar uses it.

import { createServer } from "node:http";
import { Readable } from "node:stream";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_SECRETS_DIR = "/etc/atum-secrets";
export const DEFAULT_POLICY_FILE = "/etc/atum-policy/policy.json";

export function parseAllowed(raw) {
  if (raw === undefined) return null;
  return new Set(
    String(raw)
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean),
  );
}

export function filterSecrets(values, allowed) {
  if (!allowed) return values;
  const out = {};
  for (const [name, value] of Object.entries(values)) {
    if (allowed.has(name)) out[name] = value;
  }
  return out;
}

export function hostMatches(host, allowed) {
  const target = String(host).toLowerCase();
  return (allowed || []).some((h) => {
    const name = String(h).toLowerCase();
    return target === name || target.endsWith(`.${name}`);
  });
}

// Reject a destination that resolves to loopback, a private range, the cloud
// metadata address, or a carrier-grade NAT address. This is a second line
// after the policy allowlist: a name can point somewhere it should not.
export function isPrivateAddress(ip) {
  const version = isIP(ip);
  if (version === 4) {
    const parts = ip.split(".").map(Number);
    const [a, b] = parts;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && parts[2] === 0) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::" || lower === "::1") return true;
    if (lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (lower.startsWith("::ffff:")) {
      const mapped = lower.slice("::ffff:".length);
      if (isIP(mapped) === 4) return isPrivateAddress(mapped);
    }
    return false;
  }
  return true;
}

// The provider base may live under a path ("/v1"). Use the caller's path when
// it already carries that prefix, otherwise prepend it - so both conventions
// ("/v1/chat/completions" and "/chat/completions") land on the same URL.
export function proxyTarget(base, restPath = "/", search = "") {
  const baseUrl = new URL(base);
  let path = restPath || "/";
  const basePath = baseUrl.pathname.replace(/\/$/, "");
  if (basePath && !path.startsWith(basePath)) path = basePath + path;
  return new URL(baseUrl.origin + path + search);
}

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  res.end(payload);
}

// The broker sits beside the agent, in the same pod, and an instance cannot be
// allowed to buffer an unbounded body into the broker's memory either.
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES || 4 * 1024 * 1024);

async function readBody(req) {
  const chunks = [];
  let total = 0;
  let oversized = false;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      // Over the cap: stop buffering but keep draining the upload. Answering
      // mid-upload and closing the socket leaves some clients (Node 22's
      // fetch) with a promise that never settles; draining discards the
      // rest without holding it in memory, then the 413 is delivered.
      oversized = true;
    }
    if (!oversized) chunks.push(chunk);
  }
  if (oversized) {
    throw Object.assign(
      new Error(`the request body is larger than ${MAX_BODY_BYTES} bytes`),
      { status: 413 },
    );
  }
  const raw = Buffer.concat(chunks);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    return { _raw: raw.toString("utf8") };
  }
}

function redactValue(text, value) {
  if (!value || value.length < 4) return text;
  return text.split(value).join("[redacted]");
}

export function createBroker(options = {}) {
  const config = {
    secretsDir: options.secretsDir ?? process.env.SECRETS_DIR ?? DEFAULT_SECRETS_DIR,
    policyFile: options.policyFile ?? process.env.POLICY_FILE ?? DEFAULT_POLICY_FILE,
    port: options.port ?? parseInt(process.env.PORT || "8081", 10),
    host: options.host ?? process.env.HOST ?? "127.0.0.1",
    reloadInterval:
      options.reloadInterval ?? parseInt(process.env.RELOAD_INTERVAL || "5000", 10),
    allowed:
      options.allowed !== undefined
        ? options.allowed
        : parseAllowed(process.env.ALLOWED_SECRETS),
    tokenFile:
      options.tokenFile ??
      process.env.TOKEN_FILE ??
      "/var/run/secrets/kubernetes.io/serviceaccount/token",
    namespace: options.namespace ?? process.env.NAMESPACE ?? "opencode",
    secretName: options.secretName ?? process.env.SECRET_NAME ?? "atum-secrets",
    policyName:
      options.policyName ?? process.env.POLICY_NAME ?? "atum-secrets-policy",
    k8sApi:
      options.k8sApi ??
      process.env.K8S_API ??
      (process.env.KUBERNETES_SERVICE_HOST
        ? `https://${process.env.KUBERNETES_SERVICE_HOST}:${process.env.KUBERNETES_SERVICE_PORT || "443"}`
        : ""),
    fetchImpl: options.fetchImpl || fetch,
    lookupImpl: options.lookupImpl || lookup,
    log: options.log || ((line) => console.log(line)),
  };

  let secrets = {};
  let policy = { secrets: {}, providers: {} };
  let timer = null;

  function readToken() {
    try {
      return readFileSync(config.tokenFile, "utf8").trim();
    } catch {
      return "";
    }
  }

  async function apiGet(path) {
    if (!config.k8sApi) return null;
    const token = readToken();
    if (!token) return null;
    try {
      const res = await config.fetchImpl(`${config.k8sApi}${path}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  function loadSecretsFromDir() {
    const values = {};
    let entries = [];
    try {
      entries = readdirSync(config.secretsDir);
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (entry.startsWith("..")) continue;
      const full = join(config.secretsDir, entry);
      try {
        if (!statSync(full).isFile()) continue;
        values[entry] = readFileSync(full, "utf8").replace(/\n$/, "");
      } catch {
        // A secret being rotated mid-read: skip it this round.
      }
    }
    return filterSecrets(values, config.allowed);
  }

  async function loadSecrets() {
    // The mounted Secret first: it works even when the network policy blocks
    // the API server, and it only ever exists in this container.
    const fromDir = loadSecretsFromDir();
    if (Object.keys(fromDir).length) return fromDir;

    // Fall back to the API, for a setup where the Secret is not mounted.
    const obj = await apiGet(
      `/api/v1/namespaces/${config.namespace}/secrets/${config.secretName}`,
    );
    if (obj && obj.data) {
      const values = {};
      for (const [key, value] of Object.entries(obj.data)) {
        try {
          values[key] = Buffer.from(value, "base64").toString("utf8");
        } catch {
          // ignore malformed entries
        }
      }
      return filterSecrets(values, config.allowed);
    }
    return fromDir;
  }

  async function loadPolicy() {
    // The mounted policy first, for the same reason as the secrets.
    try {
      const parsed = JSON.parse(readFileSync(config.policyFile, "utf8"));
      return { secrets: parsed.secrets || {}, providers: parsed.providers || {} };
    } catch {
      // fall through to the API
    }
    const obj = await apiGet(
      `/api/v1/namespaces/${config.namespace}/configmaps/${config.policyName}`,
    );
    if (obj && obj.data && obj.data["policy.json"]) {
      try {
        const parsed = JSON.parse(obj.data["policy.json"]);
        return { secrets: parsed.secrets || {}, providers: parsed.providers || {} };
      } catch {
        // fall through
      }
    }
    return { secrets: {}, providers: {} };
  }

  async function reload() {
    secrets = await loadSecrets();
    policy = await loadPolicy();
    return { secrets: Object.keys(secrets).sort(), policy };
  }

  function secretPolicy(name) {
    return policy.secrets[name] || null;
  }

  function hostAllowed(name, host) {
    const p = secretPolicy(name);
    if (!p || !Array.isArray(p.hosts)) return false;
    return hostMatches(host, p.hosts);
  }

  function redact(text, secret) {
    return redactValue(text, secrets[secret]);
  }

  async function assertPublicHost(hostname) {
    const host = String(hostname || "").replace(/^\[|\]$/g, "");
    if (isIP(host)) {
      if (isPrivateAddress(host)) throw new Error(`destination '${host}' is private`);
      return;
    }
    const addresses = await config.lookupImpl(host, { all: true, verbatim: true });
    if (!addresses.length) throw new Error(`destination '${host}' did not resolve`);
    if (addresses.some(({ address }) => isPrivateAddress(address))) {
      throw new Error(`destination '${host}' resolves to a private address`);
    }
  }

  async function handleFetch(req, res) {
    const body = await readBody(req);
    const { url, secret, method, headers, header, prefix } = body;

    if (!url || !secret) {
      return json(res, 400, { error: "url and secret are required" });
    }
    if (!(secret in secrets)) {
      return json(res, 404, { error: `unknown secret '${secret}'` });
    }
    let target;
    try {
      target = new URL(url);
    } catch {
      return json(res, 400, { error: "invalid url" });
    }
    if (target.protocol !== "https:") {
      return json(res, 400, { error: "only https destinations are allowed" });
    }
    if (!hostAllowed(secret, target.hostname)) {
      const p = secretPolicy(secret);
      return json(res, 403, {
        error: `secret '${secret}' is not allowed for host '${target.hostname}'`,
        allowed: p ? p.hosts : [],
      });
    }
    try {
      await assertPublicHost(target.hostname);
    } catch (err) {
      return json(res, 403, { error: err.message });
    }

    const p = secretPolicy(secret) || {};
    const headerName = header || p.header || "Authorization";
    const valuePrefix = prefix !== undefined ? prefix : p.prefix !== undefined ? p.prefix : "";

    const outHeaders = { ...(headers || {}) };
    outHeaders[headerName] = `${valuePrefix}${secrets[secret]}`;
    // Never let a caller set Host/Content-Length by accident.
    delete outHeaders.host;
    delete outHeaders["content-length"];

    const init = {
      method: method || "GET",
      headers: outHeaders,
      // A redirect can move the request to a host the allowlist never saw.
      // Refuse it instead of following it.
      redirect: "manual",
    };
    if (init.method !== "GET" && init.method !== "HEAD") {
      if (body._raw !== undefined) init.body = body._raw;
      else if (body.body !== undefined) {
        init.body = typeof body.body === "string" ? body.body : JSON.stringify(body.body);
      }
    }

    let upstream;
    try {
      upstream = await config.fetchImpl(target.toString(), init);
    } catch (err) {
      return json(res, 502, { error: `upstream request failed: ${err.message}` });
    }
    if (upstream.status >= 300 && upstream.status < 400) {
      return json(res, 502, { error: "upstream redirect refused" });
    }
    const text = await upstream.text();
    const responseHeaders = {};
    upstream.headers.forEach((v, k) => {
      if (!["set-cookie", "content-encoding", "content-length", "transfer-encoding"].includes(k)) {
        responseHeaders[k] = v;
      }
    });
    return json(res, upstream.status, {
      status: upstream.status,
      headers: responseHeaders,
      body: redact(text, secret),
    });
  }

  async function handleProxy(req, res, provider, restPath) {
    const providerConfig = policy.providers[provider];
    if (!providerConfig) {
      return json(res, 404, { error: `provider '${provider}' is not configured` });
    }
    const secretName = providerConfig.secret;
    if (!secretName || !(secretName in secrets)) {
      return json(res, 404, { error: `provider '${provider}' has no usable secret` });
    }
    const base = String(providerConfig.baseURL || "").replace(/\/$/, "");
    if (!base) return json(res, 500, { error: `provider '${provider}' has no baseURL` });

    const baseUrl = new URL(base);
    const query = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
    const target = proxyTarget(base, restPath, query);

    // The value may only ever go to the provider's own host.
    const allowed = providerConfig.hosts?.length
      ? providerConfig.hosts
      : [baseUrl.hostname];
    if (!hostMatches(target.hostname, allowed)) {
      return json(res, 403, {
        error: `provider host '${target.hostname}' is not allowed`,
        allowed,
      });
    }
    try {
      await assertPublicHost(target.hostname);
    } catch (err) {
      return json(res, 403, { error: err.message });
    }

    const p = secretPolicy(secretName) || {};
    const headerName = providerConfig.header || p.header || "x-api-key";
    const valuePrefix =
      providerConfig.prefix !== undefined ? providerConfig.prefix : p.prefix !== undefined ? p.prefix : "";

    const outHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) {
      // Never let the caller's own credentials through - the real value
      // replaces them.
      if (
        ["host", "content-length", "authorization", "x-api-key", "connection", "cookie"].includes(
          k.toLowerCase(),
        )
      ) {
        continue;
      }
      outHeaders[k] = v;
    }
    outHeaders[headerName] = `${valuePrefix}${secrets[secretName]}`;

    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = Buffer.concat(chunks);

    let upstream;
    try {
      upstream = await config.fetchImpl(target.toString(), {
        method: req.method,
        headers: outHeaders,
        body: ["GET", "HEAD"].includes(req.method) ? undefined : payload,
        // Never follow a redirect to a host the policy did not approve.
        redirect: "manual",
      });
    } catch (err) {
      return json(res, 502, { error: `upstream request failed: ${err.message}` });
    }
    if (upstream.status >= 300 && upstream.status < 400) {
      return json(res, 502, { error: "upstream redirect refused" });
    }

    const responseHeaders = {};
    upstream.headers.forEach((v, k) => {
      if (!["set-cookie", "content-encoding", "content-length", "transfer-encoding"].includes(k)) {
        responseHeaders[k] = v;
      }
    });
    res.writeHead(upstream.status, responseHeaders);
    if (!upstream.body) return res.end();
    // Stream instead of buffering: OpenCode's model calls and its event stream
    // are long-lived, and an arrayBuffer would stall them until they finish.
    const stream = Readable.fromWeb(upstream.body);
    stream.on("error", () => res.destroy());
    stream.pipe(res);
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;

    try {
      if (path === "/healthz") {
        return json(res, 200, { ok: true, secrets: Object.keys(secrets).length });
      }

      if (path === "/secrets" && req.method === "GET") {
        // Names and policy only. Values are never exposed.
        const names = Object.keys(secrets).sort();
        return json(res, 200, {
          secrets: names.map((name) => {
            const p = secretPolicy(name) || {};
            return {
              name,
              hosts: p.hosts || [],
              header: p.header || null,
              description: p.description || "",
            };
          }),
        });
      }

      if (path.startsWith("/secrets/") && req.method === "GET") {
        return json(res, 403, {
          error: "secret values are never returned - use POST /fetch instead",
        });
      }

      if (path === "/fetch" && req.method === "POST") {
        return await handleFetch(req, res);
      }

      if (path.startsWith("/proxy/")) {
        const rest = path.slice("/proxy/".length);
        const slash = rest.indexOf("/");
        const provider = slash === -1 ? rest : rest.slice(0, slash);
        const providerPath = slash === -1 ? "/" : rest.slice(slash);
        return await handleProxy(req, res, provider, providerPath);
      }

      if (path === "/reload" && req.method === "POST") {
        await reload();
        return json(res, 200, { ok: true, secrets: Object.keys(secrets) });
      }

      return json(res, 404, { error: "not found" });
    } catch (err) {
      // A body over the cap is the caller's fault, not the broker's.
      return json(res, err.status || 500, { error: err.message });
    }
  });

  async function start() {
    await reload();
    if (config.reloadInterval > 0) {
      timer = setInterval(() => {
        reload().catch(() => {});
      }, config.reloadInterval);
      timer.unref?.();
    }
    await new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(config.port, config.host);
    });
    const address = server.address();
    config.log(`broker listening on ${config.host}:${address.port}`);
    config.log(`secrets loaded: ${Object.keys(secrets).length}`);
    return server;
  }

  async function close() {
    if (timer) clearInterval(timer);
    timer = null;
    if (!server.listening) return;
    await new Promise((resolve) => server.close(resolve));
  }

  return {
    server,
    config,
    start,
    close,
    reload,
    state: () => ({ secrets, policy }),
  };
}

// A ConfigMap mount is a symlink farm: argv[1] is /app/broker.js, while the
// module URL already points at the real file under ..data. Compare real paths.
function runningAsMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

const isMain = runningAsMain();
if (isMain) {
  const broker = createBroker();
  broker
    .start()
    .then(() => {
      process.on("SIGTERM", () => broker.close().then(() => process.exit(0)));
    })
    .catch((err) => {
      console.error(`broker failed: ${err.message}`);
      process.exit(1);
    });
}
