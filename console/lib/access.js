// access.js - one place that answers "may this caller do this thing".
//
// The console has three doors: the browser API, the public v1 API, and MCP over
// HTTP. They used to each decide, in their own way, which is how a rule gets
// enforced in two of them and forgotten in the third. Every door now builds the
// same `actor` and asks this file.
//
// An actor is either a person (from a session cookie or Basic auth) or a token
// (from a bearer token). Both reduce to { kind, name, role, instances }.
import { roleCan } from "./users.js";
import { INSTANCE_NAME } from "./units.js";

// The capability each route needs. Deliberately a table rather than a check
// buried in each handler: a new route with no entry is a 500 in the tests, not a
// silent hole.
export const ROUTE_CAPABILITIES = [
  // The console's own API.
  { method: "GET", pattern: /^\/api\/state$/, capability: "instances:read" },
  { method: "GET", pattern: /^\/api\/system$/, capability: "usage:read" },
  { method: "GET", pattern: /^\/api\/usage$/, capability: "usage:read" },
  { method: "GET", pattern: /^\/api\/audit$/, capability: "audit:read" },
  { method: "GET", pattern: /^\/api\/versions$/, capability: "instances:read" },
  // The console's own version is a system fact, not a secret, but it is not
  // public either: the UI and scripts that ask for it are already signed in.
  { method: "GET", pattern: /^\/api\/version$/, capability: "instances:read" },
  { method: "GET", pattern: /^\/api\/models$/, capability: "instances:read" },
  // "Who am I" needs no capability: it is how a signed-in caller learns what
  // they may do. Requiring one would make it unreachable for everyone whose
  // role lacks that particular thing.
  { method: "GET", pattern: /^\/api\/me$/, capability: "authenticated" },

  { method: "POST", pattern: /^\/api\/instances$/, capability: "instances:write" },
  { method: "DELETE", pattern: /^\/api\/instances\/[^/]+$/, capability: "instances:write" },
  { method: "POST", pattern: /^\/api\/instances\/[^/]+\/(restart|hibernate|wake|upgrade|duplicate|pair)$/, capability: "instances:write" },
  { method: "DELETE", pattern: /^\/api\/instances\/[^/]+\/pair$/, capability: "instances:write" },
  // Pair state is read-only: it reports whether a tunnel is up.
  { method: "GET", pattern: /^\/api\/instances\/[^/]+\/pair$/, capability: "instances:read" },
  { method: "GET", pattern: /^\/api\/instances\/[^/]+\/logs$/, capability: "instances:read" },
  { method: "GET", pattern: /^\/api\/instances\/[^/]+\/ports$/, capability: "instances:read" },
  { method: "POST", pattern: /^\/api\/instances\/[^/]+\/ports$/, capability: "instances:write" },
  { method: "DELETE", pattern: /^\/api\/instances\/[^/]+\/ports\/\d+$/, capability: "instances:write" },
  { method: "GET", pattern: /^\/api\/instances\/[^/]+\/workspace$/, capability: "instances:files" },
  { method: "POST", pattern: /^\/api\/instances\/[^/]+\/terminal$/, capability: "instances:shell" },
  // Closing a terminal is the same authority as opening one. It used to have
  // no entry at all, which the old gate read as "known path, no check".
  { method: "DELETE", pattern: /^\/api\/instances\/[^/]+\/terminal$/, capability: "instances:shell" },
  { method: "GET", pattern: /^\/api\/instances\/[^/]+\/terminal$/, capability: "instances:shell" },
  { method: "POST", pattern: /^\/api\/instances\/[^/]+\/terminal\/(input|resize)$/, capability: "instances:shell" },
  { method: "POST", pattern: /^\/api\/instances\/[^/]+\/ssh-cert$/, capability: "instances:shell" },
  { method: "GET", pattern: /^\/api\/instances\/[^/]+\/(ssh-key|connect)$/, capability: "instances:shell" },
  // Everything under /i/ is the file proxy, and `new URL` normalises a
  // traversal before the route sees it - `/i/x/workspace/%2e%2e/y` arrives as
  // `/i/x/y`. The route itself refuses the path; this only says it needs files.
  { method: "GET", pattern: /^\/i\//, capability: "instances:files" },

  { method: "GET", pattern: /^\/api\/secrets$/, capability: "secrets:read" },
  { method: "PUT", pattern: /^\/api\/secrets\/[^/]+$/, capability: "secrets:write" },
  { method: "DELETE", pattern: /^\/api\/secrets\/[^/]+$/, capability: "secrets:write" },
  { method: "GET", pattern: /^\/api\/providers$/, capability: "secrets:read" },
  { method: "PUT", pattern: /^\/api\/providers\/[^/]+$/, capability: "providers:write" },
  { method: "DELETE", pattern: /^\/api\/providers\/[^/]+$/, capability: "providers:write" },
  { method: "POST", pattern: /^\/api\/providers\/(test|refresh|[^/]+\/refresh)$/, capability: "providers:write" },

  // Tokens and users are their own capability, held by an admin.
  { method: "GET", pattern: /^\/api\/tokens$/, capability: "tokens:manage" },
  { method: "POST", pattern: /^\/api\/tokens$/, capability: "tokens:manage" },
  { method: "DELETE", pattern: /^\/api\/tokens\/[^/]+$/, capability: "tokens:manage" },
  // Memory. Search and read are one capability; putting is another; deleting
  // is a third, because erasing is what an agent should not be able to do.
  { method: "GET", pattern: /^\/api\/rag\/status$/, capability: "rag:read" },
  { method: "GET", pattern: /^\/api\/rag\/documents$/, capability: "rag:read" },
  { method: "GET", pattern: /^\/api\/rag\/documents\/[^/]+\/versions\/\d+$/, capability: "rag:read" },
  { method: "GET", pattern: /^\/api\/rag\/documents\/[^/]+$/, capability: "rag:read" },
  { method: "POST", pattern: /^\/api\/rag\/search$/, capability: "rag:read" },
  { method: "POST", pattern: /^\/api\/rag\/scan$/, capability: "rag:read" },
  { method: "POST", pattern: /^\/api\/rag\/documents\/batch$/, capability: "rag:read" },
  { method: "PUT", pattern: /^\/api\/rag\/documents\/[^/]+$/, capability: "rag:write" },
  { method: "DELETE", pattern: /^\/api\/rag\/documents\/[^/]+$/, capability: "rag:delete" },
  // A backup is the whole store, and an import writes it: admin only.
  { method: "GET", pattern: /^\/api\/rag\/export$/, capability: "backup:read" },
  { method: "POST", pattern: /^\/api\/rag\/import$/, capability: "backup:write" },
  // The session archive. Reading it is one capability; asking the engine to
  // sync now is another, because that talks to every running instance.
  { method: "GET", pattern: /^\/api\/history\/status$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/history\/instances$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/history\/search$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/history\/instances\/[^/]+\/sessions$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/history\/instances\/[^/]+\/sessions\/[^/]+$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/history\/instances\/[^/]+\/sessions\/[^/]+\/messages$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/history\/instances\/[^/]+\/sessions\/[^/]+\/export$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/history\/export$/, capability: "backup:read" },
  { method: "POST", pattern: /^\/api\/history\/import$/, capability: "backup:write" },
  { method: "POST", pattern: /^\/api\/history\/sync$/, capability: "history:write" },

  { method: "GET", pattern: /^\/api\/users$/, capability: "users:manage" },
  { method: "POST", pattern: /^\/api\/users$/, capability: "users:manage" },
  { method: "PUT", pattern: /^\/api\/users\/[^/]+$/, capability: "users:manage" },
  { method: "DELETE", pattern: /^\/api\/users\/[^/]+$/, capability: "users:manage" },
];

// The v1 and MCP surface, which is smaller and has no browser routes.
export const V1_CAPABILITIES = [
  // Health, the OpenAPI document and the index answer before the gate; they
  // are designated public in `PUBLIC_OPERATIONS` (scripts/docs/routes.mjs) and
  // have no capability to check.
  { method: "GET", pattern: /^\/api\/v1\/(models|versions)$/, capability: "instances:read" },
  { method: "GET", pattern: /^\/api\/v1\/(usage|audit)$/, capability: "usage:read" },
  { method: "GET", pattern: /^\/api\/v1\/me$/, capability: "authenticated" },
  { method: "GET", pattern: /^\/api\/v1\/instances$/, capability: "instances:read" },
  { method: "GET", pattern: /^\/api\/v1\/instances\/[^/]+$/, capability: "instances:read" },
  { method: "POST", pattern: /^\/api\/v1\/instances$/, capability: "instances:write" },
  { method: "DELETE", pattern: /^\/api\/v1\/instances\/[^/]+$/, capability: "instances:write" },
  { method: "POST", pattern: /^\/api\/v1\/instances\/[^/]+\/(hibernate|wake|upgrade)$/, capability: "instances:write" },
  { method: "POST", pattern: /^\/api\/v1\/instances\/[^/]+\/(expose|prompt)$/, capability: "instances:prompt" },
  { method: "DELETE", pattern: /^\/api\/v1\/instances\/[^/]+\/expose\/\d+$/, capability: "instances:write" },
  { method: "GET", pattern: /^\/api\/v1\/instances\/[^/]+\/(messages|logs)$/, capability: "instances:read" },
  { method: "GET", pattern: /^\/api\/v1\/instances\/[^/]+\/files$/, capability: "instances:files" },
  { method: "GET", pattern: /^\/api\/v1\/instances\/[^/]+\/usage$/, capability: "usage:read" },
  // The passthrough reaches an instance's own API, which can write files, so it
  // is instances:write and not "read".
  { method: "ALL", pattern: /^\/api\/v1\/instances\/[^/]+\/opencode\//, capability: "instances:write" },
  { method: "ALL", pattern: /^\/api\/v1\/tokens/, capability: "tokens:manage" },
  // The same memory surface on the public API.
  { method: "GET", pattern: /^\/api\/v1\/rag\/status$/, capability: "rag:read" },
  { method: "GET", pattern: /^\/api\/v1\/rag\/documents$/, capability: "rag:read" },
  { method: "GET", pattern: /^\/api\/v1\/rag\/documents\/[^/]+(\/versions\/\d+)?$/, capability: "rag:read" },
  { method: "POST", pattern: /^\/api\/v1\/rag\/search$/, capability: "rag:read" },
  { method: "POST", pattern: /^\/api\/v1\/rag\/scan$/, capability: "rag:read" },
  { method: "POST", pattern: /^\/api\/v1\/rag\/documents\/batch$/, capability: "rag:read" },
  { method: "PUT", pattern: /^\/api\/v1\/rag\/documents\/[^/]+$/, capability: "rag:write" },
  { method: "DELETE", pattern: /^\/api\/v1\/rag\/documents\/[^/]+$/, capability: "rag:delete" },
  { method: "GET", pattern: /^\/api\/v1\/rag\/export$/, capability: "backup:read" },
  { method: "POST", pattern: /^\/api\/v1\/rag\/import$/, capability: "backup:write" },
  { method: "GET", pattern: /^\/api\/v1\/history\/status$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/v1\/history\/instances$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/v1\/history\/search$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/v1\/history\/instances\/[^/]+\/sessions$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/v1\/history\/instances\/[^/]+\/sessions\/[^/]+$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/v1\/history\/instances\/[^/]+\/sessions\/[^/]+\/messages$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/v1\/history\/instances\/[^/]+\/sessions\/[^/]+\/export$/, capability: "history:read" },
  { method: "GET", pattern: /^\/api\/v1\/history\/export$/, capability: "backup:read" },
  { method: "POST", pattern: /^\/api\/v1\/history\/import$/, capability: "backup:write" },
  { method: "POST", pattern: /^\/api\/v1\/history\/sync$/, capability: "history:write" },
];

export function capabilityFor(routes, method, path) {
  for (const rule of routes) {
    if (rule.method !== "ALL" && rule.method !== method) continue;
    if (rule.pattern.test(path)) return rule.capability;
  }
  return null;
}

/**
 * May this actor do this thing?
 *
 * Three answers, because "no" is not enough to write a good error:
 *   { ok: true }
 *   { ok: false, status: 403, reason: "..." }   authenticated, not permitted
 *   { ok: false, status: 401, reason: "..." }   not authenticated
 *
 * `instance` is the instance the route addresses, when it names one, so a
 * token's allowlist can be applied.
 */
export function allowed(actor, capability, { instance } = {}) {
  if (!capability) {
    // A route with no rule is a bug in the table, not an open door.
    return {
      ok: false,
      status: 500,
      reason: "this route has no capability, which is a console bug",
    };
  }
  if (!actor) {
    return { ok: false, status: 401, reason: "sign in, or send a bearer token" };
  }
  if (capability === "authenticated") return { ok: true };
  if (actor.kind === "token") {
    // A token can never exceed its owner: an admin may mint a narrow token, but
    // a narrow owner cannot mint a wide one.
    if (!roleCan(actor.role, capability)) {
      return {
        ok: false,
        status: 403,
        reason: `the token '${actor.name}' (role ${actor.role}) may not ${capability}`,
      };
    }
    // The instance allowlist is what contains an agent: empty means every
    // instance, which is the old behaviour.
    if (instance && Array.isArray(actor.instances) && actor.instances.length) {
      if (!actor.instances.includes(instance)) {
        return {
          ok: false,
          status: 403,
          reason: `the token '${actor.name}' may not touch '${instance}'`,
        };
      }
    }
    return { ok: true };
  }
  // A capability of "authenticated" is not a permission: it only means the
  // caller had to sign in. Used for "who am I" and nothing else.
  if (capability === "authenticated") return { ok: true };
  if (!roleCan(actor.role, capability)) {
    return {
      ok: false,
      status: 403,
      reason: `your role (${actor.role}) may not ${capability}`,
    };
  }
  return { ok: true };
}

/**
 * The methods a path serves, for the `Allow` header.
 *
 * `ALL` is a wildcard rule for the v1 passthrough; listing the ordinary
 * methods is enough for a client, and `OPTIONS` is added by the transport.
 */
export function methodsForPath(routes, path) {
  const out = [];
  for (const rule of routes) {
    if (!rule.pattern.test(path)) continue;
    const methods =
      rule.method === "ALL"
        ? ["GET", "POST", "PUT", "PATCH", "DELETE"]
        : [rule.method];
    for (const method of methods) if (!out.includes(method)) out.push(method);
  }
  return out;
}

/**
 * The one request gate. Both HTTP surfaces call this, so a rule cannot be
 * enforced on one door and forgotten on the other.
 *
 * The three answers are deliberate:
 *   allowed / 401 / 403   a rule matched; `allowed` decided
 *   405                   the path is known but this method is not served
 *   404                   no rule matches this path at all
 *
 * The old gate returned `{ ok: true }` when the path was known but the method
 * had no rule, which is how an unregistered DELETE and an unnormalised HEAD
 * reached protected handlers. There is no allow-by-default branch now: a
 * method that is not in the table is refused, and a path that is not in the
 * table is refused. A route whose handler exists without a rule is a build
 * failure (the authorization tests and the docs gate compare the inventory),
 * but if one reaches production the caller gets a plain 404 and an authenticated
 * request leaves an audit line for the administrator.
 *
 * `HEAD` is authorized as `GET`, because that is what it means; whether the
 * handler answers a body is a separate question. `OPTIONS` is never mapped to
 * a capability: the transport may answer a preflight, but it must not execute
 * an operation.
 */
export function authorize(routes, method, path, actor, { onUnregistered } = {}) {
  if (method === "OPTIONS") {
    const allow = methodsForPath(routes, path);
    return allow.length
      ? { ok: false, status: 405, reason: "this route does not serve OPTIONS", allow }
      : { ok: false, status: 404, reason: "no such route" };
  }

  const wanted = method === "HEAD" ? "GET" : method;
  const need = capabilityFor(routes, wanted, path);
  if (need) {
    return {
      ...allowed(actor, need, { instance: instanceOf(path) }),
      method: wanted,
      capability: need,
    };
  }

  const allow = methodsForPath(routes, path);
  if (allow.length) {
    return {
      ok: false,
      status: 405,
      reason: `this route does not serve ${method}`,
      allow,
    };
  }

  // No rule matches the path. Details go to the administrator, not the caller.
  onUnregistered?.({ method, path, actor });
  return { ok: false, status: 404, reason: "no such route" };
}

// A name may carry a malformed escape; that is the caller's mistake, and the
// DNS-label check below refuses it. Decoding must not throw a 500 first.
function decodeName(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return String(value || "");
  }
}

// The instance a path addresses, or null. Used to apply a token's allowlist.
export function instanceOf(path) {
  const p = String(path || "");
  // Only a route that *names* an instance addresses one. The second branch used
  // to treat any first segment as an instance name, so /api/v1/rag/status
  // resolved to an instance called "rag" and a token carrying an instance
  // allowlist was refused for touching it - and /api/v1/instances resolved to
  // "v1", which denied the list itself. Both were wrong in the same way: the
  // allowlist is about which sandbox a request acts on, and these paths act on
  // none.
  const named = p.match(/^\/(?:api\/v1\/|api\/|i\/)instances?\/([^/?#]+)/);
  if (named) return decodeName(named[1]);
  // The console's own per-instance doors, and the v1 proxy into an instance:
  // both put the name in the segment after their prefix.
  const own = p.match(
    /^\/(?:i\/([^/?#]+)\/|api\/v1\/instances\/([^/?#]+)\/opencode\/)/,
  );
  return own ? decodeName(own[1] || own[2] || "") : null;
}

/**
 * The name a path addresses, when that name is not a valid DNS label.
 *
 * Every per-instance route uses the name in a Kubernetes path and in a cluster
 * URL. A percent-encoded `/`, `@` or `#` can otherwise turn `opencode-<name>`
 * into a different path or host. The router refuses the request before any of
 * those calls are made; a `null` answer means the name is safe (or absent).
 */
export function invalidInstanceName(path) {
  const name = instanceOf(path);
  if (!name) return null;
  return INSTANCE_NAME.test(name) && name.length <= 40 ? null : name;
}

/**
 * The capabilities any method on this path maps to.
 *
 * Used to tell "this path has no rule at all", which is a bug this table is
 * supposed to prevent, from "this method is not one this path serves", which is
 * a 405 the router already knows how to answer.
 */
export function capabilitiesForPath(routes, path) {
  return routes.filter((rule) => rule.pattern.test(path)).map((rule) => rule.capability);
}

/**
 * Should a request with no matching rule be refused?
 *
 * True when the path is not in the table at all - that is a route somebody
 * added without a capability, and it must fail closed. False when the path is
 * known but this method is not: a 405 is the honest answer, and it is the
 * router's to give.
 */
export function unknownPath(routes, path) {
  return capabilitiesForPath(routes, path).length === 0;
}
