// v1.js - the console's public API, for machines.
//
// The UI's /api/* is internal: it returns everything the page needs and may
// change. This is the contract: bearer tokens, a stable shape, and a job in
// one call — create an instance, send a prompt, wait, read the answer.
//
// It is handed the server's own functions rather than importing them, so the
// two share one implementation and this file stays testable.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  authorize,
  invalidInstanceName,
  V1_CAPABILITIES,
} from "./access.js";
import { pageMessages, promptStatus } from "./units.js";
import { capabilitiesOf } from "./users.js";
import { usageRange } from "./history-store.js";
import { endDestroy } from "./history-sync.js";
import { parseUsageRange } from "./usage-range.js";
import { openapi } from "./openapi.js";
import { versionInfo } from "./versions.js";

export const SCOPES = ["read", "write"];

export function hashToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

function bearer(req) {
  const header = String(req.headers.authorization || "");
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

export function allowedV1(path) {
  const read = ["GET", "HEAD", "OPTIONS"];
  if (
    path === "/api/v1/health" ||
    path === "/api/v1/openapi.json" ||
    path === "/api/v1" ||
    path === "/api/v1/" ||
    path === "/api/v1/models" ||
    path === "/api/v1/versions" ||
    path === "/api/v1/usage" ||
    path === "/api/v1/audit" ||
    path === "/api/v1/me"
  ) {
    return read;
  }
  // Memory: REST-ish, with the method deciding what happens.
  if (path === "/api/v1/rag/status" || path === "/api/v1/rag/documents") {
    return ["GET", "HEAD", "OPTIONS"];
  }
  if (path === "/api/v1/rag/search") return ["POST", "OPTIONS"];
  if (path === "/api/v1/rag/scan") return ["POST", "OPTIONS"];
  if (path === "/api/v1/rag/documents/batch") return ["POST", "OPTIONS"];
  if (path === "/api/v1/rag/export") return ["GET", "HEAD", "OPTIONS"];
  if (path === "/api/v1/rag/import") return ["POST", "OPTIONS"];
  if (path === "/api/v1/history/export") return ["GET", "HEAD", "OPTIONS"];
  if (path === "/api/v1/history/import") return ["POST", "OPTIONS"];
  if (path === "/api/v1/history/status") return ["GET", "HEAD", "OPTIONS"];
  if (path === "/api/v1/history/sync") return ["POST", "OPTIONS"];
  if (path === "/api/v1/history/instances" || path === "/api/v1/history/search") {
    return ["GET", "HEAD", "OPTIONS"];
  }
  if (/^\/api\/v1\/history\/instances\/[^/]+\/sessions\/[^/]+(\/export)?$/.test(path)) {
    return ["GET", "HEAD", "OPTIONS"];
  }
  if (/^\/api\/v1\/history\/instances\/[^/]+\/sessions$/.test(path)) return ["GET", "HEAD", "OPTIONS"];
  if (/^\/api\/v1\/history\/instances\/[^/]+\/sessions\/[^/]+\/messages$/.test(path)) {
    return ["GET", "HEAD", "OPTIONS"];
  }
  if (/^\/api\/v1\/rag\/documents\/[^/]+$/.test(path)) return ["GET", "HEAD", "PUT", "DELETE", "OPTIONS"];
  if (/^\/api\/v1\/rag\/documents\/[^/]+\/versions\/\d+$/.test(path)) return ["GET", "HEAD", "OPTIONS"];
  if (path === "/api/v1/tokens") return ["GET", "HEAD", "POST", "OPTIONS"];
  if (/^\/api\/v1\/tokens\/[^/]+$/.test(path)) return ["GET", "HEAD", "DELETE", "OPTIONS"];
  if (path === "/api/v1/instances") return ["GET", "HEAD", "POST", "OPTIONS"];
  if (/^\/api\/v1\/instances\/[^/]+$/.test(path)) return ["GET", "HEAD", "DELETE", "OPTIONS"];
  if (/^\/api\/v1\/instances\/[^/]+\/prompt$/.test(path)) return ["POST", "OPTIONS"];
  if (/^\/api\/v1\/instances\/[^/]+\/(messages|logs|files|usage)$/.test(path)) return read;
  if (/^\/api\/v1\/instances\/[^/]+\/(hibernate|wake|upgrade)$/.test(path)) return ["POST", "OPTIONS"];
  if (/^\/api\/v1\/instances\/[^/]+\/expose$/.test(path)) return ["POST", "OPTIONS"];
  if (/^\/api\/v1\/instances\/[^/]+\/expose\/\d+$/.test(path)) return ["DELETE", "OPTIONS"];
  if (/^\/api\/v1\/instances\/[^/]+\/opencode\//.test(path)) {
    return ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
  }
  return null;
}

export function errorEnvelope(status, message) {
  const codes = {
    400: "invalid_request",
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    409: "conflict",
    422: "invalid_request",
    429: "rate_limited",
    500: "internal",
    502: "instance_error",
    504: "timeout",
  };
  const text = String(message || "the request failed");
  let hint = "retry, or check the console logs";
  if (status === 400 || status === 422) hint = "check the arguments against /api/v1/openapi.json";
  else if (status === 401) hint = "send an Authorization: Bearer token";
  else if (status === 403) hint = "the token needs the write scope";
  else if (status === 404) {
    hint = /instance/i.test(text)
      ? "use GET /api/v1/instances to list the instances"
      : "check the path and the id";
  } else if (status === 405) {
    hint = "use one of the methods in the Allow header";
  } else if (status === 409 && /asleep/i.test(text)) {
    hint = "POST /api/v1/instances/{name}/wake, then retry";
  } else if (status === 409) hint = "read the resource again; its state differs from the request";
  else if (status === 429) hint = "wait and retry";
  else if (status === 502) hint = "the instance may still be starting; retry or check its logs";
  else if (status === 504) hint = "retry, or raise the timeout";
  return { code: codes[status] || "error", message: text, hint };
}

// The contract lives in openapi.js so the served document, the generated
// reference and the drift check read one source. Imported here as well as
// re-exported because this module serves the JSON and the HTML index: a bare
// `export ... from` creates no local binding, and referencing it threw.
export { openapi };


export function createV1(ctx) {
  const {
    send,
    readJson,
    readTokens,
    writeTokens,
    audit,
    consoleAdmin,
    cachedVersions,
    listInstances,
    createInstance,
    waitForInstance,
    instanceExists,
    destroyInstance,
    hibernateInstance,
    wakeInstance,
    upgradeInstance,
    closeTerminalsFor,
    instanceModel,
    instanceProviders,
    setLastSession,
    latestSession,
    listProviders,
    instanceLogs,
    instanceRequest,
    exposePort,
    unexposePort,
    instanceUsage,
    usageSummary,
    version,
    baseUrl,
  } = ctx;

  const json = (res, status, body, headers = {}) => {
    // One error shape for the whole public API. The internal /api/* keeps its
    // plain strings; only this contract promises code/message/hint.
    if (status >= 400 && body && typeof body.error === "string") {
      body = { error: errorEnvelope(status, body.error) };
    }
    return send(res, status, body, { "cache-control": "no-store", ...headers });
  };

  // The caller, from the bearer token. Null when there is none or it is not one.
  async function caller(req) {
    const token = bearer(req);
    if (!token) return null;
    const tokens = await readTokens();
    const hash = hashToken(token);
    for (const [name, entry] of Object.entries(tokens)) {
      const expires = entry?.expires ? Date.parse(entry.expires) : NaN;
      if (Number.isFinite(expires) && expires <= Date.now()) continue;
      const known = Buffer.from(String(entry.hash || ""), "utf8");
      const given = Buffer.from(hash, "utf8");
      if (known.length === given.length && timingSafeEqual(known, given)) {
        // A token acts as the role it was minted with, and an old token with
        // only read/write scopes keeps working: write maps to operator.
        const scopes = entry.scopes || ["read"];
        const role =
          entry.role ||
          (scopes.includes("write") ? "operator" : "viewer");
        return {
          kind: "token",
          name,
          role,
          instances: entry.instances || [],
          scopes,
          owner: entry.owner || "",
        };
      }
    }
    return null;
  }

  // What an instance could move to. Seeded versions only: a version that is
  // not on the node cannot start, so offering it would be a trap.
  const newestOf = (versions) => (versions.length ? versions[versions.length - 1] : null);

  const summaryOf = (i) => ({
    name: i.name,
    ready: i.ready,
    phase: i.phase,
    host: i.host,
    url: i.url,
    created: i.created,
    model: i.model,
    provider: i.provider,
    modelID: i.modelID,
    lastSession: i.lastSession,
    tunnel: i.tunnel,
    published: i.published,
    hibernated: i.hibernated,
    hibernatedAt: i.hibernatedAt,
    exists: true,
  });

  // One prompt: a session, the prompt, and (optionally) the answer.
  async function runPrompt(name, body) {
    const started = Date.now();
    const text = String(body.text || "");
    if (!text) throw Object.assign(new Error("text is required"), { status: 400 });
    const provider = String(body.provider || "").trim();
    const model = String(body.model || "").trim();
    const agent = String(body.agent || "build");
    if (!provider || !model) {
      throw Object.assign(
        new Error("provider and model are required; call GET /api/v1/models first"),
        { status: 400 },
      );
    }
    if (!["build", "plan"].includes(agent)) {
      throw Object.assign(new Error("agent must be 'build' or 'plan'"), { status: 400 });
    }
    const configured = await instanceModel(name);
    const wanted = `${provider}/${model}`;
    // The instance carries every provider, so any of them may serve a prompt.
    // The check is that the provider is *configured on this instance*, not that
    // it is the one it was created with - otherwise listing the providers in
    // the config would be decoration. An instance that predates the full list
    // still has its own provider, so the narrower rule still applies to it.
    const carried = await ctx.instanceProviders(name);
    const providerKnown = carried.length
      ? carried.includes(provider)
      : configured === wanted;
    if (!providerKnown) {
      const why = carried.length
        ? `instance '${name}' has no provider '${provider}'; it carries ${carried.sort().join(", ") || "(none)"}`
        : !configured
          ? `instance '${name}' has no configured model; create one with provider and model`
          : `instance '${name}' runs '${configured}', not '${wanted}'; create one with that model`;
      throw Object.assign(new Error(why), { status: 409 });
    }
    const timeoutSeconds = Math.min(Math.max(Number(body.timeoutSeconds) || 600, 1), 3600);

    let session = String(body.session || "");
    if (!session) {
      const created = await instanceRequest(name, "/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agent, title: text.slice(0, 80) }),
      });
      session = created?.data?.id || created?.id;
      if (!session) throw new Error("the instance did not open a session");
    }
    await setLastSession(name, session);

    // The prompt endpoint has no agent field in v2; switch the session.
    await instanceRequest(name, `/api/session/${encodeURIComponent(session)}/agent`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent }),
    });

    await instanceRequest(name, `/api/session/${encodeURIComponent(session)}/prompt`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, ...(body.format ? { format: body.format } : {}) }),
    });

    const result = {
      session,
      status: "running",
      output: "",
      structured: null,
      instance: name,
      provider,
      model,
      agent,
      tokens: null,
      cost: null,
      elapsedMs: 0,
    };
    if (body.wait !== true) {
      result.elapsedMs = Date.now() - started;
      return result;
    }

    // Wait for the agent to go idle. The endpoint blocks; the timeout is ours.
    try {
      await instanceRequest(name, `/api/experimental/session/${encodeURIComponent(session)}/wait`, {
        method: "POST",
        signal: AbortSignal.timeout(timeoutSeconds * 1000),
      });
      result.status = "completed";
    } catch (err) {
      result.status = err?.name === "TimeoutError" ? "timeout" : "error";
      result.error = err?.message || "the wait failed";
    }

    const messages = await instanceRequest(
      name,
      `/api/session/${encodeURIComponent(session)}/message`,
    ).catch(() => null);
    const list = Array.isArray(messages?.data)
      ? messages.data
      : Array.isArray(messages)
        ? messages
        : [];

    // Two shapes exist: v1 messages carry {info:{role}, parts}, v2 carry
    // {type:"assistant", content:[{type:"text", text}]}. Accept both.
    const isAssistant = (m) => (m?.info?.role || m?.role || m?.type) === "assistant";
    const contentOf = (m) => (Array.isArray(m?.content) ? m.content : m?.parts || []);
    const assistant = [...list].reverse().find(isAssistant);
    const parts = contentOf(assistant);
    result.output = parts
      .filter((p) => p?.type === "text")
      .map((p) => p.text)
      .join("\n")
      .trim();
    result.structured = assistant?.structured ?? assistant?.info?.structured ?? null;
    const finish = assistant?.finish ?? assistant?.info?.finish ?? null;
    if (finish) result.finish = finish;
    if (!assistant && result.status === "completed") {
      result.status = "error";
      result.error = "the agent returned no assistant message";
    } else {
      result.status = promptStatus(finish, result.status);
      if (result.status === "error" && !result.error) {
        result.error = `the agent finished with '${finish || "no finish reason"}'`;
      }
    }
    const tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } };
    let cost = 0;
    for (const message of list.filter(isAssistant)) {
      const used = message?.tokens || message?.info?.tokens;
      if (used) {
        tokens.input += Number(used.input || 0);
        tokens.output += Number(used.output || 0);
        tokens.reasoning += Number(used.reasoning || 0);
        tokens.cache.read += Number(used.cache?.read || 0);
        tokens.cache.write += Number(used.cache?.write || 0);
      }
      cost += Number(message?.cost ?? message?.info?.cost ?? 0);
    }
    result.tokens = tokens;
    result.cost = cost;
    result.elapsedMs = Date.now() - started;
    return result;
  }

  return async function handleV1(req, res) {
    const url = new URL(req.url, "http://console");
    const path = url.pathname;
    const method = req.method === "HEAD" ? "GET" : req.method;

    if (method === "OPTIONS") {
      const allow = allowedV1(path);
      if (!allow) return json(res, 404, { error: "not found", spec: "/api/v1/openapi.json" });
      res.writeHead(204, { allow: allow.join(", ") });
      return res.end();
    }

    if (path === "/api/v1/health" && method === "GET") {
      return json(res, 200, { ok: true, version });
    }
    if (path === "/api/v1/openapi.json" && method === "GET") {
      return send(res, 200, openapi(baseUrl), { "cache-control": "public, max-age=300" });
    }
    if ((path === "/api/v1" || path === "/api/v1/") && method === "GET") {
      const spec = openapi(baseUrl);
      const rows = Object.entries(spec.paths)
        .map(([p, ops]) =>
          Object.keys(ops)
            .filter((m) => ["get", "post", "delete", "put", "patch"].includes(m))
            .map((m) => `<tr><td><code>${m.toUpperCase()}</code></td><td><code>${p}</code></td><td>${ops[m].summary || ""}</td></tr>`)
            .join(""),
        )
        .join("");
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>OpenCode Sandbox API</title>
<style>body{font-family:ui-monospace,Menlo,monospace;max-width:60rem;margin:3rem auto;padding:0 1rem;color:#111}
h1{font-size:1.1rem}table{border-collapse:collapse;width:100%;font-size:.85rem}
td,th{border-bottom:1px solid #ddd;padding:.4rem .5rem;text-align:left;vertical-align:top}
code{background:#f3f3f3;padding:.1rem .3rem}a{color:#00704a}</style></head><body>
<h1>OpenCode Sandbox console API</h1>
<p>OpenAPI: <a href="/api/v1/openapi.json">/api/v1/openapi.json</a> · tokens are minted with the console password.</p>
<table><tr><th>method</th><th>path</th><th>does</th></tr>${rows}</table>
</body></html>`;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" });
      return res.end(req.method === "HEAD" ? undefined : html);
    }

    // Tokens are managed with the console's own authority: a token cannot mint
    // a token, so a leaked one cannot make itself permanent. `consoleAdmin`
    // refuses when no console password is configured and no admin is signed
    // in; an unset password is not "no password required".
    if (path.startsWith("/api/v1/tokens")) {
      const admin = await consoleAdmin(req);
      if (!admin) {
        return json(res, 401, { error: "the console password is required" });
      }
      // The table's `tokens:manage` rule is enforced too: the credential is
      // administrative, and the capability is what says so. A future role that
      // is admin without this capability is still refused, not grandfathered.
      const verdict = authorize(V1_CAPABILITIES, method, path, admin);
      if (!verdict.ok) {
        audit("auth.denied", `${method} ${path}`, {
          actor: admin.name,
          status: String(verdict.status),
          via: "api",
        });
        return json(res, verdict.status, { error: verdict.reason });
      }
      const tokens = await readTokens();
      if (path === "/api/v1/tokens" && method === "GET") {
        return json(
          res,
          200,
          Object.entries(tokens).map(([name, t]) => ({
            name,
            scopes: t.scopes || [],
            created: t.created || "",
            expires: t.expires || "",
            lastUsed: t.lastUsed || "",
          })),
        );
      }
      if (path === "/api/v1/tokens" && method === "POST") {
        const body = await readJson(req);
        const name = String(body.name || "").trim();
        if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(name)) {
          return json(res, 400, { error: "the token name must be a short dns label" });
        }
        if (tokens[name]) return json(res, 409, { error: `'${name}' already exists` });
        const scopes = (Array.isArray(body.scopes) ? body.scopes : ["read"])
          .filter((s) => SCOPES.includes(s));
        if (!scopes.length) return json(res, 400, { error: `scopes must be ${SCOPES.join(" or ")}` });
        const ttl = Math.min(Math.max(Number(body.ttlSeconds) || 0, 0), 30 * 24 * 60 * 60);
        const token = `oc_${randomBytes(24).toString("hex")}`;
        tokens[name] = {
          hash: hashToken(token),
          scopes,
          created: new Date().toISOString(),
          ...(ttl ? { expires: new Date(Date.now() + ttl * 1000).toISOString() } : {}),
        };
        await writeTokens(tokens);
        audit("token.create", `scopes ${scopes.join(",")}`, { via: "api", target: name });
        return json(
          res,
          201,
          { name, token, scopes, note: "shown once - store it now" },
          { location: `/api/v1/tokens/${encodeURIComponent(name)}` },
        );
      }
      const revoke = path.match(/^\/api\/v1\/tokens\/([^/]+)$/);
      if (revoke && method === "GET") {
        const name = decodeURIComponent(revoke[1]);
        const token = tokens[name];
        if (!token) return json(res, 404, { error: "no such token" });
        return json(res, 200, {
          name,
          scopes: token.scopes || [],
          created: token.created || "",
          expires: token.expires || "",
        });
      }
      if (revoke && method === "DELETE") {
        const name = decodeURIComponent(revoke[1]);
        if (!tokens[name]) return json(res, 404, { error: "no such token" });
        delete tokens[name];
        await writeTokens(tokens);
        audit("token.revoke", "revoked", { via: "api", target: name });
        return json(res, 200, { name, revoked: true });
      }
      const allow = allowedV1(path);
      if (allow) {
        return json(res, 405, { error: "method not allowed" }, { allow: allow.join(", ") });
      }
      return json(res, 404, { error: "not found" });
    }

    // A method this route does not serve is 405, and that answer does not need
    // a credential: it is the same for everyone. Checking it first also stops a
    // PUT from being reported as a missing capability.
    const allowedMethods = allowedV1(path);
    if (allowedMethods && !allowedMethods.includes(method)) {
      return json(res, 405, { error: "method not allowed" }, { allow: allowedMethods.join(", ") });
    }

    const who = await caller(req);
    if (!who) return json(res, 401, { error: "a bearer token is required" });

    // The name has to be a DNS label before it becomes a Kubernetes path or a
    // cluster URL; see invalidInstanceName.
    const badInstance = invalidInstanceName(path);
    if (badInstance !== null) {
      return json(res, 400, {
        error: `invalid instance name '${String(badInstance).slice(0, 60)}'`,
      });
    }

    // Who am I. A token needs this to know what it may offer: the stdio MCP
    // server filters its tool list by it, so a read-only token is not shown
    // destroy_instance and then refused when it tries.
    if (path === "/api/v1/me" && method === "GET") {
      return json(res, 200, {
        name: who.name,
        role: who.role,
        instances: who.instances || [],
        capabilities: capabilitiesOf(who.role),
      });
    }

    // The same capability table the browser API uses, so the two doors cannot
    // disagree about what a token may do. `authorize` fails closed: a known
    // path with an unserved method is a 405, and a path with no rule is a 404,
    // never an implicit allow. The 405 for a method `allowedV1` advertises has
    // already been answered above, before any credential was read.
    const verdict = authorize(V1_CAPABILITIES, method, path, who, {
      onUnregistered: ({ method: unserved, path: missing }) =>
        audit("route.unregistered", `${unserved} ${missing}`, {
          actor: who.name,
          via: "api",
        }),
    });
    if (!verdict.ok) {
      if (verdict.status === 401) {
        return json(res, 401, { error: "a bearer token is required" });
      }
      if (verdict.status === 404) {
        return json(res, 404, { error: "not found", spec: "/api/v1/openapi.json" });
      }
      if (verdict.status === 405) {
        return json(res, 405, { error: "method not allowed" }, {
          allow: (verdict.allow || []).join(", "),
        });
      }
      audit("auth.denied", `${method} ${path}`, {
        actor: who.name,
        status: String(verdict.status),
      });
      return json(res, verdict.status, { error: verdict.reason });
    }
    // Record that the token is alive, so a stale one is visible on the Tokens
    // tab. Coalesced inside touchToken; never blocks the request on failure.
    ctx.touchToken?.(who.name);

    // Every instance-scoped route behaves the same for a missing instance.
    const scoped = path.match(/^\/api\/v1\/instances\/([^/]+)(?:\/|$)/);
    if (scoped) {
      let name = "";
      try {
        name = decodeURIComponent(scoped[1]);
      } catch {
        return json(res, 404, { error: "no such instance" });
      }
      if (!(await instanceExists(name))) {
        return json(res, 404, { error: `no such instance '${name}'` });
      }
    }

    // The discovery call: only providers with a key, and only their models.
    if (path === "/api/v1/models" && method === "GET") {
      const query = String(url.searchParams.get("query") || "").trim().toLowerCase();
      const only = String(url.searchParams.get("provider") || "").trim().toLowerCase();
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
      const all = await listProviders();
      const available = all.filter(
        (p) => p.hasKey && (!only || p.id.toLowerCase() === only),
      );
      if (only && !available.length) {
        return json(res, 404, { error: `no provider '${only}' with a key on file` });
      }
      const providers = available
        .map((p) => {
          const label = String(p.label || p.id).toLowerCase();
          const providerHit = !query || p.id.toLowerCase().includes(query) || label.includes(query);
          const matches = (p.models || []).filter(
            (m) => providerHit || String(m).toLowerCase().includes(query),
          );
          return {
            id: p.id,
            name: p.label || p.id,
            total: matches.length,
            truncated: matches.length > limit,
            models: matches.slice(0, limit),
          };
        })
        .filter((p) => p.models.length);
      return json(res, 200, { providers, agents: ["build", "plan"], query, limit });
    }

    // The versions seeded on this node. The console's own page and this route
    // build the same object in versions.js, so they cannot describe the node
    // differently.
    if (path === "/api/v1/versions" && method === "GET") {
      return json(res, 200, await versionInfo({ cachedVersions, listInstances }));
    }

    // The list, cheap and cacheable.
    if (path === "/api/v1/instances" && method === "GET") {
      const all = await listInstances();
      const q = String(url.searchParams.get("query") || "").trim().toLowerCase();
      const instances = q
        ? all.filter((i) =>
            [i.name, i.host, i.model, i.provider, i.lastSession]
              .some((v) => String(v || "").toLowerCase().includes(q)),
          )
        : all;
      const view = url.searchParams.get("view") === "full" ? "full" : "summary";
      const body = view === "full" ? instances : instances.map(summaryOf);
      const etag = `"${hashToken(JSON.stringify(body)).slice(0, 24)}"`;
      const headers = {
        etag,
        // A validator is only useful if the client may revalidate; no-store
        // would forbid the cache that holds it.
        "cache-control": "private, no-cache",
        vary: "authorization",
      };
      const inm = String(req.headers["if-none-match"] || "");
      if (inm === "*" || inm.split(/\s*,\s*/).includes(etag)) {
        res.writeHead(304, headers);
        return res.end();
      }
      return json(res, 200, body, headers);
    }

    if (path === "/api/v1/instances" && method === "POST") {
      const body = await readJson(req);
      if (!body.provider || !body.model) {
        return json(res, 400, {
          error: "provider and model are required; call GET /api/v1/models first",
        });
      }
      const { waitSeconds, ...spec } = body;
      const created = await createInstance(spec);
      audit("instance.create", created.name, {
        via: "api",
        target: created.name,
        detail: `${created.memoryEnabled ? "memory" : "no memory"}${created.archiveEnabled ? ", archived" : ", unarchived"}`,
      });
      const location = `/api/v1/instances/${encodeURIComponent(created.name)}`;
      const wait = Math.min(Math.max(Number(waitSeconds) || 0, 0), 30);
      if (wait > 0) {
        const { instance, seconds, timedOut } = await waitForInstance(created.name, wait);
        return json(
          res,
          201,
          {
            ...created,
            ...(instance || {}),
            wait: { seconds, timedOut },
          },
          { location },
        );
      }
      return json(res, 201, created, { location });
    }

    const one = path.match(/^\/api\/v1\/instances\/([^/]+)$/);
    if (one) {
      const name = decodeURIComponent(one[1]);
      if (method === "GET") {
        const wait = Math.min(Math.max(Number(url.searchParams.get("wait")) || 0, 0), 30);
        if (wait > 0) {
          const { instance: found, seconds, timedOut } = await waitForInstance(name, wait);
          return found
            ? json(res, 200, { ...found, wait: { seconds, timedOut } })
            : json(res, 404, { error: "no such instance" });
        }
        const found = (await listInstances()).find((i) => i.name === name);
        return found ? json(res, 200, found) : json(res, 404, { error: "no such instance" });
      }
      if (method === "DELETE") {
        await closeTerminalsFor(name);
        let result;
        try {
          await ctx.syncBeforeDestroy(name);
          result = await destroyInstance(name);
        } finally {
          endDestroy(name);
        }
        audit("instance.destroy", name, { via: "api", target: name, status: "ok" });
        return json(res, 200, result);
      }
    }

    const hibernate = path.match(/^\/api\/v1\/instances\/([^/]+)\/hibernate$/);
    if (hibernate && method === "POST") {
      const name = decodeURIComponent(hibernate[1]);
      const result = await hibernateInstance(name, { closeTerminals: ctx.closeTerminalsFor });
      audit("instance.hibernate", name, { via: "api", target: name });
      return json(res, 200, result);
    }

    const wake = path.match(/^\/api\/v1\/instances\/([^/]+)\/wake$/);
    if (wake && method === "POST") {
      const name = decodeURIComponent(wake[1]);
      const result = await wakeInstance(name);
      audit("instance.wake", name, { via: "api", target: name });
      return json(res, 200, result);
    }

    const upgrade = path.match(/^\/api\/v1\/instances\/([^/]+)\/upgrade$/);
    if (upgrade && method === "POST") {
      const name = decodeURIComponent(upgrade[1]);
      const body = await readJson(req);
      try {
        const result = await ctx.upgradeInstance(name, {
          version: body.version,
          waitSeconds: body.waitSeconds,
          closeTerminals: ctx.closeTerminalsFor,
        });
        audit("instance.upgrade", `${result.from} -> ${result.to}`, {
          via: "api",
          target: name,
        });
        return json(res, 200, result);
      } catch (err) {
        audit("instance.upgrade.failed", err.message, {
          via: "api",
          target: name,
          status: String(err.status || 500),
        });
        throw err;
      }
    }

    const prompt = path.match(/^\/api\/v1\/instances\/([^/]+)\/prompt$/);
    if (prompt && method === "POST") {
      const name = decodeURIComponent(prompt[1]);
      const body = await readJson(req);
      const result = await runPrompt(name, body);
      audit("instance.prompt", result.session, { via: "api", target: name });
      // A finished-but-failed agent is a result, not an HTTP failure: the
      // caller needs status, finish, tokens and cost in the same answer. An
      // async prompt is accepted, not completed.
      return json(res, body.wait === true ? 200 : 202, result, {
        location: `/api/v1/instances/${encodeURIComponent(name)}/messages?session=${encodeURIComponent(result.session)}`,
      });
    }

    const messages = path.match(/^\/api\/v1\/instances\/([^/]+)\/messages$/);
    if (messages && method === "GET") {
      const name = decodeURIComponent(messages[1]);
      let session = String(url.searchParams.get("session") || "");
      if (!session) session = await latestSession(name);
      if (!session) {
        return json(res, 404, { error: "no sessions yet; run a prompt first" });
      }
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
      const rawCursor = url.searchParams.get("cursor");
      const cursor = rawCursor === null ? 0 : Number(rawCursor);
      if (!Number.isInteger(cursor) || cursor < 0) {
        return json(res, 400, { error: "cursor must be a non-negative integer" });
      }
      const body = await instanceRequest(
        name,
        `/api/session/${encodeURIComponent(session)}/message`,
      );
      const list = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
      const page = pageMessages(list, limit, cursor);
      // The instance's own {previous,next} cursor is a different pagination
      // contract; this API pages with the integer nextCursor only.
      const { cursor: _upstreamCursor, ...rest } = Array.isArray(body) ? {} : body || {};
      const payload = Array.isArray(body)
        ? { ...page, session }
        : { ...rest, ...page, session };
      return json(res, 200, payload);
    }

    const logs = path.match(/^\/api\/v1\/instances\/([^/]+)\/logs$/);
    if (logs && method === "GET") {
      const name = decodeURIComponent(logs[1]);
      const tail = Math.min(Math.max(Number(url.searchParams.get("tail")) || 200, 1), 2000);
      return json(res, 200, await instanceLogs(name, tail));
    }

    const files = path.match(/^\/api\/v1\/instances\/([^/]+)\/files$/);
    if (files && method === "GET") {
      const name = decodeURIComponent(files[1]);
      const dir = String(url.searchParams.get("path") || "").replace(/^\/+|\/+$/g, "");
      const location = dir ? `/workspace/${dir}` : "/workspace";
      const body = await instanceRequest(
        name,
        `/api/fs/list?location%5Bdirectory%5D=${encodeURIComponent(location)}`,
      );
      return json(res, 200, { path: dir, entries: body?.data || [] });
    }

    const expose = path.match(/^\/api\/v1\/instances\/([^/]+)\/expose$/);
    if (expose && method === "POST") {
      const name = decodeURIComponent(expose[1]);
      const body = await readJson(req);
      const result = await exposePort(name, Number(body.port), String(body.name || ""));
      audit("instance.expose", `port ${body.port}`, { via: "api", target: name });
      return json(res, result.created ? 201 : 200, result, { location: result.url });
    }
    const unexpose = path.match(/^\/api\/v1\/instances\/([^/]+)\/expose\/(\d+)$/);
    if (unexpose && method === "DELETE") {
      const name = decodeURIComponent(unexpose[1]);
      const port = Number(unexpose[2]);
      const result = await unexposePort(name, port);
      audit("instance.unexpose", `port ${port}`, { via: "api", target: name });
      return json(res, 200, result);
    }

    const opencode = path.match(/^\/api\/v1\/instances\/([^/]+)\/opencode\/(.*)$/);
    if (opencode) {
      const name = decodeURIComponent(opencode[1]);
      const rest = "/" + opencode[2] + (url.search || "");
      const body = method === "GET" ? undefined : await readJson(req);
      const forwarded = await ctx.instanceJson(name, rest, method, body);
      return json(res, 200, forwarded);
    }

    if (path === "/api/v1/usage" && method === "GET") {
      // The same parser and the same archive reader as the console mount: a
      // window understood by one door and ignored by the other is two answers
      // to one question.
      const range = parseUsageRange(url.searchParams);
      return json(res, 200, await usageSummary({ ...range, readArchive: usageRange }));
    }

    const oneUsage = path.match(/^\/api\/v1\/instances\/([^/]+)\/usage$/);
    if (oneUsage && method === "GET") {
      const name = decodeURIComponent(oneUsage[1]);
      const found = (await listInstances()).find((i) => i.name === name);
      if (!found) return json(res, 404, { error: "no such instance" });
      return json(res, 200, await instanceUsage(name));
    }

    // Memory, on the public API. The same handler as the console's own mount,
    // so a permission cannot be enforced on one and forgotten on the other.
    if (path.startsWith("/api/v1/rag/")) {
      const answered = await ctx.ragRoutes(req, res, url, path.slice("/api/v1/rag".length), {
        actor: who,
        audit,
      });
      if (answered !== false) return answered;
    }

    // The session archive, on the public API. The same handler as the
    // console's own mount, so the permission cannot drift between them.
    if (path.startsWith("/api/v1/history/")) {
      const answered = await ctx.historyRoutes(req, res, url, path.slice("/api/v1/history".length), {
        audit,
      });
      if (answered !== false) return answered;
    }

    if (path === "/api/v1/audit" && method === "GET") {
      return json(res, 200, { events: await ctx.auditLog() });
    }

    const allow = allowedV1(path);
    if (allow) {
      return json(res, 405, { error: "method not allowed" }, { allow: allow.join(", ") });
    }
    return json(res, 404, { error: "not found", spec: "/api/v1/openapi.json" });
  };
}
