// tools.js - the console's operations, as MCP tools.
//
// One definition, two transports: mcp/console-mcp.mjs speaks JSON-RPC over
// stdio for a local client, and lib/mcp.js serves POST /mcp to a remote one.
// Both read this list, so a tool cannot mean one thing on one transport and
// another on the other.
//
// Each tool names the v1 call it makes. The remote transport executes it
// against 127.0.0.1 with the caller's own token, which keeps authorization,
// audit and shape in the one place that already owns them.

import { roleCan } from "./users.js";

const enc = (value) => encodeURIComponent(String(value ?? ""));
const targetOf = (args) => args.instance || args.name || "";
const targetAliases = {
  instance: { type: "string", description: "the instance name" },
  name: { type: "string", description: "alias of instance" },
};

export const TOOLS = [
  {
    name: "console_list_instances",
    capability: "instances:read",
    scopes: ["read"],
    description:
      "List the sandbox instances: name, readiness, host, url, model, last session and whether apps are published. Cheap; use it before anything else. query filters by name, host, model or provider.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: "filter by name, host, model or provider" } },
    },
    request: ({ query }) => ({
      method: "GET",
      path: query ? `/instances?query=${enc(query)}` : "/instances",
    }),
  },
  {
    name: "console_models",
    capability: "instances:read",
    scopes: ["read"],
    description:
      "Discover the providers with a key on file, their models, and the agent modes. Call this first; then pass one provider and model to console_create_instance and console_run_prompt. Use query or provider to narrow the list.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "filter model ids and provider names" },
        provider: { type: "string", description: "one provider id" },
        limit: { type: "integer", description: "models per provider, default 50" },
      },
    },
    request: ({ query, provider, limit }) => ({
      method: "GET",
      path: `/models?query=${enc(query)}&provider=${enc(provider)}&limit=${enc(limit ?? 50)}`,
    }),
  },
  {
    name: "console_versions",
    capability: "instances:read",
    scopes: ["read"],
    description:
      "The OpenCode versions seeded on this node, oldest first, with the newest and how many instances run each. Pass one of these to console_upgrade_instance; a version that is not in this list cannot start.",
    inputSchema: { type: "object", properties: {} },
    request: () => ({ method: "GET", path: "/versions" }),
  },
  {
    name: "console_create_instance",
    capability: "instances:write",
    scopes: ["write"],
    target: true,
    description:
      "Create a disposable OpenCode agent instance. A name (or instance alias), provider and model are required; call console_models first and pass one of its pairs. Add waitSeconds to return only when a replica is ready.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "a dns label, e.g. exp-1" },
        instance: { type: "string", description: "alias of name" },
        provider: { type: "string", description: "a provider id from console_models" },
        model: { type: "string", description: "a model id under that provider" },
        memory: { type: "string", description: "e.g. 4Gi (default 4Gi)" },
        persistent: { type: "boolean", description: "keep sessions and files across pod replacement" },
        ssh: { type: "boolean", description: "false to run no sshd" },
        memoryTools: {
          type: "boolean",
          description:
            "give the instance's agent the console's memory tools (rag_put, rag_get, rag_get_many, rag_list, rag_search, rag_scan, rag_status). Default true; false means the sandbox gets no console credential at all.",
        },
        archive: {
          type: "boolean",
          description:
            "keep this instance's sessions in the console's central archive, which survives the sandbox being destroyed. Default true; false means its sessions stay in the sandbox.",
        },
        waitSeconds: { type: "integer", description: "0-30; wait for a ready replica" },
      },
      required: ["provider", "model"],
    },
    request: (args) => {
      const name = targetOf(args);
      return { method: "POST", path: "/instances", body: { ...args, name } };
    },
  },
  {
    name: "console_get_instance",
    capability: "instances:read",
    scopes: ["read"],
    target: true,
    description:
      "One instance, with readiness, host, url, its model/provider and its published apps. Set waitSeconds (0-30) to block until it has a ready replica; the answer then carries wait:{seconds,timedOut}.",
    inputSchema: {
      type: "object",
      properties: {
        ...targetAliases,
        waitSeconds: { type: "integer", description: "0-30; 0 returns at once" },
      },
    },
    request: (args) => {
      const wait = Math.min(Math.max(Number(args.waitSeconds) || 0, 0), 30);
      return { method: "GET", path: `/instances/${enc(targetOf(args))}?wait=${wait}` };
    },
  },
  {
    name: "console_run_prompt",
    capability: "instances:prompt",
    scopes: ["write"],
    target: true,
    long: true,
    description:
      "Run a prompt in an instance and return the answer. provider and model are required. The instance carries every configured provider, so any provider it carries may serve the prompt; one it does not carry is refused. Call console_models and console_get_instance to choose them. agent is build (may change files) or plan (reads and proposes). The build agent has every tool allowed, so nothing asks for permission. With wait (the default) it blocks until the agent is idle and returns the last assistant message; over HTTP the response is an SSE stream with keepalives, and the client's own timeout still applies - raise it for long runs. Pass format for validated JSON back. If the agent stops with an error, status is error even though the wait completed; finish carries the reason.",
    inputSchema: {
      type: "object",
      properties: {
        ...targetAliases,
        text: { type: "string" },
        provider: { type: "string", description: "a provider id from console_models" },
        model: { type: "string", description: "a model id under that provider" },
        agent: { type: "string", enum: ["build", "plan"], description: "default build" },
        wait: { type: "boolean", description: "default true" },
        timeoutSeconds: { type: "integer", description: "default 600, up to 3600" },
        format: {
          type: "object",
          description: "structured output: {type:'json_schema', schema:{...}}",
        },
        session: { type: "string", description: "continue an existing session" },
      },
      required: ["text", "provider", "model"],
    },
    request: (args) => {
      const { instance, name, ...rest } = args;
      return {
        method: "POST",
        path: `/instances/${enc(targetOf(args))}/prompt`,
        body: { agent: "build", wait: true, ...rest },
      };
    },
  },
  {
    name: "console_messages",
    capability: "instances:read",
    scopes: ["read"],
    target: true,
    description:
      "One page of a session's transcript, oldest first. session is optional: omit it to read the newest session. The default page is 50 messages; choose limit and use nextCursor as cursor to read further.",
    inputSchema: {
      type: "object",
      properties: {
        ...targetAliases,
        session: { type: "string", description: "omit to use the newest session" },
        limit: { type: "integer", description: "1-200; default 50" },
        cursor: { type: "integer", description: "start index; use nextCursor" },
      },
    },
    request: (args) => {
      const { limit = 50, cursor = 0, session } = args;
      const query = new URLSearchParams({ limit: String(limit), cursor: String(cursor) });
      if (session) query.set("session", session);
      return {
        method: "GET",
        path: `/instances/${enc(targetOf(args))}/messages?${query}`,
      };
    },
  },
  {
    name: "console_logs",
    capability: "instances:read",
    scopes: ["read"],
    target: true,
    description: "The container's stdout, the last N lines. Agent activity is in console_messages, not here.",
    inputSchema: {
      type: "object",
      properties: { ...targetAliases, tail: { type: "integer" } },
    },
    request: (args) => {
      const tail = args.tail ?? 200;
      return {
        method: "GET",
        path: `/instances/${enc(targetOf(args))}/logs?tail=${enc(tail)}`,
      };
    },
  },
  {
    name: "console_files",
    capability: "instances:files",
    scopes: ["read"],
    target: true,
    description: "List a directory of the instance's workspace (default the root).",
    inputSchema: {
      type: "object",
      properties: { ...targetAliases, path: { type: "string" } },
    },
    request: (args) => ({
      method: "GET",
      path: `/instances/${enc(targetOf(args))}/files?path=${enc(args.path || "")}`,
    }),
  },
  {
    name: "console_expose",
    capability: "instances:prompt",
    scopes: ["write"],
    description:
      "Give a port of an instance a hostname of its own, so the user can open it in a browser. The app must listen on 0.0.0.0. Set remove:true to unpublish it.",
    inputSchema: {
      type: "object",
      properties: {
        instance: { type: "string", description: "the instance name" },
        port: { type: "integer" },
        name: { type: "string", description: "the subdomain; default 'app'" },
        remove: { type: "boolean", description: "unpublish this port instead" },
      },
      required: ["instance", "port"],
    },
    request: (args) => {
      const instance = enc(args.instance);
      if (args.remove) {
        return { method: "DELETE", path: `/instances/${instance}/expose/${enc(args.port)}` };
      }
      return {
        method: "POST",
        path: `/instances/${instance}/expose`,
        body: { port: args.port, name: args.name },
      };
    },
  },
  {
    name: "console_destroy_instance",
    capability: "instances:write",
    scopes: ["write"],
    target: true,
    description:
      "Destroy an instance and everything it owns: deployment, host, volumes, keys. The deleted list names each resource kind.",
    inputSchema: {
      type: "object",
      properties: { ...targetAliases },
    },
    request: (args) => ({
      method: "DELETE",
      path: `/instances/${enc(targetOf(args))}`,
    }),
  },
  {
    name: "console_hibernate_instance",
    capability: "instances:write",
    scopes: ["write"],
    target: true,
    description:
      "Stop an instance's pod to free its RAM while keeping its volumes, host, SSH port and secrets until it is destroyed. Only a persistent instance can sleep: one whose workspace or session history lives in the pod is refused with 409. Use console_wake_instance to start it again.",
    inputSchema: {
      type: "object",
      properties: { ...targetAliases },
    },
    request: (args) => ({
      method: "POST",
      path: `/instances/${enc(targetOf(args))}/hibernate`,
    }),
  },
  {
    name: "console_wake_instance",
    capability: "instances:write",
    scopes: ["write"],
    target: true,
    description:
      "Start a sleeping instance's pod again from its volumes. Files and session history come back with it.",
    inputSchema: {
      type: "object",
      properties: { ...targetAliases },
    },
    request: (args) => ({
      method: "POST",
      path: `/instances/${enc(targetOf(args))}/wake`,
    }),
  },
  {
    name: "console_upgrade_instance",
    capability: "instances:write",
    scopes: ["write"],
    target: true,
    description:
      "Move a running instance to another OpenCode version. The binary is cached first, then the pod is replaced and the console waits for it to become ready; if it does not, the instance is put back on the version it was on and the call fails. Call console_versions to see what is available. Refused with 409 if the instance is asleep (wake it first) or already runs that version.",
    inputSchema: {
      type: "object",
      properties: {
        ...targetAliases,
        version: { type: "string", description: "a version like 2.2.7" },
        waitSeconds: { type: "integer", description: "how long to wait for ready, 5-300 (default 60)" },
      },
      required: ["version"],
    },
    request: (args) => ({
      method: "POST",
      path: `/instances/${enc(targetOf(args))}/upgrade`,
      body: {
        version: args.version,
        ...(args.waitSeconds !== undefined ? { waitSeconds: args.waitSeconds } : {}),
      },
    }),
  },
  {
    name: "rag_put",
    capability: "rag:write",
    scopes: ["write"],
    description:
      "Store a document in the console's memory, or replace one. The text is chunked and embedded, and only the chunks whose text changed are re-embedded, so re-saving an unchanged document costs nothing. Use a stable id: putting the same id replaces it. Pass ifVersion to make the write conditional: 0 creates only when the id is new, N replaces only version N. The result may include similarTo: near-identical documents already in the same scope, as a warning - they are never merged.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "a slug: lowercase letters, digits, dot, dash or underscore" },
        text: { type: "string", description: "the document's text; 256 KiB maximum" },
        title: { type: "string", description: "a human title" },
        tags: { type: "array", items: { type: "string" }, description: "free-form tags, e.g. ['docs','ops']" },
        source: { type: "string", description: "where it came from: a sandbox, a file, a session" },
        scope: { type: "string", description: "the namespace to file it under; defaults to shared, and an existing document keeps its scope" },
        ifVersion: { type: "integer", description: "optimistic concurrency: 0 means create-if-absent, N means replace exactly version N" },
      },
      required: ["id", "text"],
    },
    request: (args) => ({
      method: "PUT",
      path: `/rag/documents/${enc(args.id)}`,
      body: {
        text: args.text,
        ...(args.title !== undefined ? { title: args.title } : {}),
        ...(args.tags !== undefined ? { tags: args.tags } : {}),
        ...(args.source !== undefined ? { source: args.source } : {}),
        ...(args.scope !== undefined ? { scope: args.scope } : {}),
        ...(args.ifVersion !== undefined ? { ifVersion: args.ifVersion } : {}),
      },
    }),
  },
  {
    name: "rag_get",
    capability: "rag:read",
    scopes: ["read"],
    description:
      "Read a document from memory, with its full text, scope, current version and version list. Pass version to read an archived copy that a put replaced; passing the current version returns the live text with current: true.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "the document id" },
        version: { type: "integer", description: "a version number, archived or current" },
        scope: { type: "string", description: "require this namespace; omit to read by id alone" },
      },
      required: ["id"],
    },
    request: (args) => {
      const q = args.scope ? `?scope=${enc(args.scope)}` : "";
      return {
        method: "GET",
        path:
          args.version !== undefined
            ? `/rag/documents/${enc(args.id)}/versions/${enc(args.version)}${q}`
            : `/rag/documents/${enc(args.id)}${q}`,
      };
    },
  },
  {
    name: "rag_get_many",
    capability: "rag:read",
    scopes: ["read"],
    description:
      "Read up to 50 documents in one call, with their full text, in the order you asked for them. Missing ids are returned in `missing` rather than silently dropped. This is the batch form of rag_get: one request instead of one per id.",
    inputSchema: {
      type: "object",
      properties: {
        ids: {
          type: "array",
          items: { type: "string" },
          description: "up to 50 document ids",
        },
      },
      required: ["ids"],
    },
    request: (args) => ({
      method: "POST",
      path: "/rag/documents/batch",
      body: { ids: args.ids },
    }),
  },
  {
    name: "rag_list",
    capability: "rag:read",
    scopes: ["read"],
    description:
      "List what is in memory, newest first, without their text. Narrow by tag and scope, and page with limit/offset. Each row carries its current version.",
    inputSchema: {
      type: "object",
      properties: {
        tag: { type: "string", description: "only documents carrying this tag" },
        scope: { type: "string", description: "only documents in this namespace; omit for all scopes" },
        limit: { type: "integer", description: "1-200, default 50" },
        offset: { type: "integer", description: "skip this many, for paging" },
      },
    },
    request: (args) => {
      const q = [];
      if (args.tag) q.push(`tag=${enc(args.tag)}`);
      if (args.scope) q.push(`scope=${enc(args.scope)}`);
      if (args.limit !== undefined) q.push(`limit=${enc(args.limit)}`);
      if (args.offset !== undefined) q.push(`offset=${enc(args.offset)}`);
      return { method: "GET", path: `/rag/documents${q.length ? "?" + q.join("&") : ""}` };
    },
  },
  {
    name: "rag_search",
    capability: "rag:read",
    scopes: ["read"],
    description:
      "Search memory. mode \"hybrid\" (the default) fuses exact id/title, literal and vector results, so an identifier is found as itself; \"semantic\" ranks by meaning only; \"literal\" finds an exact substring. Scores are not probabilities and are not comparable across modes: each result names its scoreKind, and the response carries margin/weak so a close top two is visible. Call rag_get for the whole text.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "what you are looking for" },
        mode: { type: "string", enum: ["semantic", "literal", "hybrid"], description: "default hybrid" },
        limit: { type: "integer", description: "1-50 documents, default 8" },
        tags: { type: "array", items: { type: "string" }, description: "only documents carrying these tags" },
        anyTag: { type: "boolean", description: "false to require all the given tags; the default matches any one of them" },
        minScore: { type: "number", description: "0-1 cosine floor for semantic results; meaningless for literal and hybrid" },
        minMargin: { type: "number", description: "override the relative gap below which the top two results count as weak" },
        scope: { type: "string", description: "only this namespace, or * for all; omit for all" },
        caseSensitive: { type: "boolean", description: "literal matching is case-insensitive by default" },
      },
      required: ["query"],
    },
    request: (args) => ({
      method: "POST",
      path: "/rag/search",
      body: {
        query: args.query,
        ...(args.mode !== undefined ? { mode: args.mode } : {}),
        ...(args.limit !== undefined ? { limit: args.limit } : {}),
        ...(args.tags !== undefined ? { tags: args.tags } : {}),
        ...(args.anyTag !== undefined ? { anyTag: args.anyTag } : {}),
        ...(args.minScore !== undefined ? { minScore: args.minScore } : {}),
        ...(args.minMargin !== undefined ? { minMargin: args.minMargin } : {}),
        ...(args.scope !== undefined ? { scope: args.scope } : {}),
        ...(args.caseSensitive !== undefined ? { caseSensitive: args.caseSensitive } : {}),
      },
    }),
  },
  {
    name: "rag_scan",
    capability: "rag:read",
    scopes: ["read"],
    description:
      "Find every literal occurrence of a term, with offsets and snippets, without an embedding call. This is the tool for an exact identifier, a version string or a path that a semantic search smooths away. Narrow by tag and scope.",
    inputSchema: {
      type: "object",
      properties: {
        term: { type: "string", description: "the exact text to find" },
        tags: { type: "array", items: { type: "string" }, description: "only documents carrying these tags" },
        anyTag: { type: "boolean", description: "false to require all the given tags" },
        scope: { type: "string", description: "only this namespace, or * for all; omit for all" },
        caseSensitive: { type: "boolean", description: "case-insensitive by default" },
        context: { type: "integer", description: "characters of context around each hit, 0-400, default 80" },
        limit: { type: "integer", description: "1-50 documents, default 20" },
      },
      required: ["term"],
    },
    request: (args) => ({
      method: "POST",
      path: "/rag/scan",
      body: {
        term: args.term,
        ...(args.tags !== undefined ? { tags: args.tags } : {}),
        ...(args.anyTag !== undefined ? { anyTag: args.anyTag } : {}),
        ...(args.scope !== undefined ? { scope: args.scope } : {}),
        ...(args.caseSensitive !== undefined ? { caseSensitive: args.caseSensitive } : {}),
        ...(args.context !== undefined ? { context: args.context } : {}),
        ...(args.limit !== undefined ? { limit: args.limit } : {}),
      },
    }),
  },
  {
    name: "rag_delete",
    capability: "rag:delete",
    scopes: ["write"],
    description:
      "Delete a document from memory and all of its versions. This is permanent and only an operator or above may do it: agents can add and overwrite, but not erase.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "the document id" } },
      required: ["id"],
    },
    request: (args) => ({ method: "DELETE", path: `/rag/documents/${enc(args.id)}` }),
  },
  {
    name: "rag_status",
    capability: "rag:read",
    scopes: ["read"],
    description:
      "What is in memory: how many documents and chunks, how much text, when it was last written, and whether the embedding provider is reachable.",
    inputSchema: { type: "object", properties: {} },
    request: () => ({ method: "GET", path: "/rag/status" }),
  },
  {
    name: "console_usage",
    capability: "usage:read",
    scopes: ["read"],
    description:
      "Token consumption: totals across every instance, per instance, and per model - input, output, reasoning, prompt cache, cost, steps and tool calls. Read from each agent's own stats. Pass an instance for that one only.",
    inputSchema: {
      type: "object",
      properties: { ...targetAliases },
    },
    request: (args) => {
      const instance = targetOf(args);
      return instance
        ? { method: "GET", path: `/instances/${enc(instance)}/usage` }
        : { method: "GET", path: "/usage" };
    },
  },
  {
    name: "console_audit",
    capability: "audit:read",
    scopes: ["read"],
    description: "Who was given a credential: certificates issued, keys downloaded, tokens made.",
    inputSchema: { type: "object", properties: {} },
    request: () => ({ method: "GET", path: "/audit" }),
  },
];

export const TOOL_BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));

// Some clients validate `structuredContent` as an object, although the
// revision allows any JSON value. Omit it for arrays and scalars; the text
// content still carries the full JSON, and the object case keeps the benefit.
export function asStructured(data) {
  return data !== null && typeof data === "object" && !Array.isArray(data) ? data : undefined;
}

// The MCP face of the API's error contract: every failed tool call carries the
// same object, whether the failure was validation, a 404, or a dead instance.
export function toolError(err) {
  const body = err?.body;
  const inner = body && typeof body === "object" ? body.error : null;
  const known = inner && typeof inner === "object" ? inner : null;
  const status = Number(err?.status) || 0;
  const codes = {
    400: "invalid_request",
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    409: "conflict",
    429: "rate_limited",
    500: "internal",
    502: "instance_error",
    504: "timeout",
  };
  const code = known?.code || codes[status] || err?.code || "call_failed";
  const message =
    known?.message ||
    (typeof inner === "string" ? inner : "") ||
    body?.raw ||
    String(err?.message || err || "the call failed");
  const hint =
    known?.hint ||
    (status === 404
      ? "use console_list_instances to find the name"
      : status === 401
        ? "the token is missing or expired"
        : status === 403
          ? "the token needs the write scope"
          : status === 409
            ? "read the instance again; its state differs"
            : status === 502
              ? "the instance may still be starting"
              : "check the arguments and retry");
  return { error: { code, message, hint } };
}

// A tool as a client sees it. `readOnlyHint` is the one annotation that is
// both cheap and useful to a model deciding whether a call is safe.
export function publicTool(tool) {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: { readOnlyHint: tool.scopes.every((scope) => scope === "read") },
  };
}

// Deliberately small: the console's own handlers validate what they need. This
// catches a missing or mistyped argument before a request reaches a pod, and
// gives the model a message it can correct in one turn.
export function validate(tool, args) {
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    return "the arguments must be a JSON object";
  }
  if (tool.target && !args.instance && !args.name) {
    return "pass either 'instance' or 'name'";
  }
  const schema = tool.inputSchema || {};
  for (const key of schema.required || []) {
    if (args[key] === undefined || args[key] === null) return `'${key}' is required`;
  }
  if (Array.isArray(schema.anyOf)) {
    const ok = schema.anyOf.some((sub) =>
      (sub.required || []).every((key) => args[key] !== undefined && args[key] !== null),
    );
    if (!ok) return "pass either 'instance' or 'name'";
  }
  for (const [key, value] of Object.entries(args)) {
    const property = schema.properties?.[key];
    if (!property || value === undefined || value === null) continue;
    if (property.type === "string" && typeof value !== "string") return `'${key}' must be a string`;
    if (property.type === "integer" && !Number.isInteger(value)) return `'${key}' must be an integer`;
    if (property.type === "boolean" && typeof value !== "boolean") return `'${key}' must be a boolean`;
    if (property.type === "object" && (typeof value !== "object" || Array.isArray(value))) {
      return `'${key}' must be an object`;
    }
    if (property.type === "array" && !Array.isArray(value)) return `'${key}' must be an array`;
  }
  return null;
}

// May this caller use this tool? Filtered by capability, so a token's list is
// the set of things it could actually do - never a list of things that would be
// refused.
export function toolAllowedFor(who, tool) {
  if (!tool.capability) return false;
  return roleCan(who?.role, tool.capability);
}
