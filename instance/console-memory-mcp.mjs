#!/usr/bin/env node
// console-memory-mcp.mjs - the console's memory, as a local MCP server.
//
// An instance cannot use the console's remote POST /mcp: that endpoint speaks
// the 2026-07-28 revision and answers a legacy `initialize` with an error,
// which is what a sandboxed OpenCode 2.2.7 client sends. So a sandbox gets
// this small stdio server instead - the transport every local client speaks.
//
// It is deliberately narrow. The console's registry has 24 tools; handing all
// of them to a sandbox would let any agent in it drive every other sandbox.
// Only the memory tools are here, and they are checked again on the console
// side: this file's job is to be a client, not an authority.
//
// Stands alone on purpose: no import from console/, because the instance only
// mounts what the atum-tools ConfigMap carries, and a relative import that
// is not mounted is a crash on the first tool call.
//
//   ATUM_CONSOLE=http://console.<ns>.svc.cluster.local ATUM_TOKEN=atum_... \
//     node /opt/atum-tools/console-memory-mcp.mjs
import { createInterface } from "node:readline";

const CONSOLE = (process.env.ATUM_CONSOLE || "").replace(/\/+$/, "");
const TOKEN = process.env.ATUM_TOKEN || "";
const PROTOCOL = "2024-11-05";

if (!CONSOLE) {
  process.stderr.write("ATUM_CONSOLE is not set - point it at the console's url\n");
  process.exit(2);
}
if (!TOKEN) {
  process.stderr.write("ATUM_TOKEN is not set - this sandbox was created without memory\n");
  process.exit(2);
}

// Each tool is one v1 call. The paths match console/lib/tools.js, which is
// what the console validates against, so the two cannot drift apart.
const TOOLS = [
  {
    name: "rag_put",
    description:
      "Store a document in the console's memory, or replace one. The text is chunked and embedded, and only the passages whose text changed are re-embedded, so re-saving an unchanged document costs nothing. Use a stable id: putting the same id replaces it, and the previous text is kept as a version.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "a slug: lowercase letters, digits, dot, dash or underscore" },
        text: { type: "string", description: "the document's text; 256 KiB maximum" },
        title: { type: "string", description: "a human title" },
        tags: { type: "array", items: { type: "string" }, description: "free-form tags, e.g. ['docs','ops']" },
        source: { type: "string", description: "where it came from" },
        scope: { type: "string", description: "the namespace to file it under; defaults to shared" },
        ifVersion: { type: "integer", description: "0 = create only if absent, N = replace exactly version N" },
      },
      required: ["id", "text"],
    },
    call: (args) => {
      const body = { text: args.text };
      if (args.title !== undefined) body.title = args.title;
      if (args.tags !== undefined) body.tags = args.tags;
      if (args.source !== undefined) body.source = args.source;
      if (args.scope !== undefined) body.scope = args.scope;
      if (args.ifVersion !== undefined) body.ifVersion = args.ifVersion;
      return { method: "PUT", path: `/rag/documents/${encodeURIComponent(args.id)}`, body };
    },
  },
  {
    name: "rag_get",
    description:
      "Read a document from memory, with its full text, scope, current version and version list. Pass version to read an archived copy that a put replaced; the current version returns current: true.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "the document id" },
        version: { type: "integer", description: "a version number, archived or current" },
        scope: { type: "string", description: "require this namespace; omit to read by id alone" },
      },
      required: ["id"],
    },
    call: (args) => {
      const q = args.scope ? `?scope=${encodeURIComponent(args.scope)}` : "";
      return {
        method: "GET",
        path:
          args.version !== undefined
            ? `/rag/documents/${encodeURIComponent(args.id)}/versions/${encodeURIComponent(args.version)}${q}`
            : `/rag/documents/${encodeURIComponent(args.id)}${q}`,
      };
    },
  },
  {
    name: "rag_get_many",
    description:
      "Read up to 50 documents in one call, in the order asked for. Missing ids are returned in `missing` instead of being dropped. The batch form of rag_get.",
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" }, description: "up to 50 document ids" },
      },
      required: ["ids"],
    },
    call: (args) => ({ method: "POST", path: "/rag/documents/batch", body: { ids: args.ids } }),
  },
  {
    name: "rag_list",
    description:
      "List what is in memory, newest first, without their text. Narrow by tag and scope, and page with limit/offset.",
    inputSchema: {
      type: "object",
      properties: {
        tag: { type: "string", description: "only documents carrying this tag" },
        scope: { type: "string", description: "only this namespace; omit for all" },
        limit: { type: "integer", description: "1-200, default 50" },
        offset: { type: "integer", description: "skip this many, for paging" },
      },
    },
    call: (args) => {
      const q = [];
      if (args.tag) q.push(`tag=${encodeURIComponent(args.tag)}`);
      if (args.scope) q.push(`scope=${encodeURIComponent(args.scope)}`);
      if (args.limit !== undefined) q.push(`limit=${encodeURIComponent(args.limit)}`);
      if (args.offset !== undefined) q.push(`offset=${encodeURIComponent(args.offset)}`);
      return { method: "GET", path: `/rag/documents${q.length ? "?" + q.join("&") : ""}` };
    },
  },
  {
    name: "rag_search",
    description:
      "Search memory. mode hybrid (the default) fuses exact id/title, literal and vector results; semantic ranks by meaning only; literal finds an exact substring. Scores are not probabilities: each result names its scoreKind and the response carries margin/weak. Call rag_get for the whole text.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "what you are looking for" },
        mode: { type: "string", enum: ["semantic", "literal", "hybrid"], description: "default hybrid" },
        limit: { type: "integer", description: "1-50 documents, default 8" },
        tags: { type: "array", items: { type: "string" }, description: "only documents carrying these tags" },
        anyTag: { type: "boolean", description: "false to require all the given tags" },
        minScore: { type: "number", description: "0-1 cosine floor for semantic results" },
        minMargin: { type: "number", description: "relative gap below which the top two are weak" },
        scope: { type: "string", description: "only this namespace; omit for all" },
        caseSensitive: { type: "boolean", description: "literal matching is case-insensitive by default" },
      },
      required: ["query"],
    },
    call: (args) => {
      const body = { query: args.query };
      for (const key of ["mode", "limit", "tags", "anyTag", "minScore", "minMargin", "scope", "caseSensitive"]) {
        if (args[key] !== undefined) body[key] = args[key];
      }
      return { method: "POST", path: "/rag/search", body };
    },
  },
  {
    name: "rag_scan",
    description:
      "Find every literal occurrence of a term, with offsets and snippets, without an embedding call. Use it for an exact identifier, version string or path.",
    inputSchema: {
      type: "object",
      properties: {
        term: { type: "string", description: "the exact text to find" },
        tags: { type: "array", items: { type: "string" }, description: "only documents carrying these tags" },
        anyTag: { type: "boolean", description: "false to require all the given tags" },
        scope: { type: "string", description: "only this namespace; omit for all" },
        caseSensitive: { type: "boolean", description: "case-insensitive by default" },
        context: { type: "integer", description: "characters of context, 0-400, default 80" },
        limit: { type: "integer", description: "1-50 documents, default 20" },
      },
      required: ["term"],
    },
    call: (args) => {
      const body = { term: args.term };
      for (const key of ["tags", "anyTag", "scope", "caseSensitive", "context", "limit"]) {
        if (args[key] !== undefined) body[key] = args[key];
      }
      return { method: "POST", path: "/rag/scan", body };
    },
  },
  {
    name: "rag_status",
    description:
      "What is in memory: how many documents and chunks, how much text, when it was last written, and whether the embedding provider is reachable.",
    inputSchema: { type: "object", properties: {} },
    call: () => ({ method: "GET", path: "/rag/status" }),
  },
];

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

async function api(method, path, body) {
  const res = await fetch(`${CONSOLE}/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      accept: "application/json",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(120000),
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { raw: text };
  }
  if (!res.ok) {
    const e = parsed?.error;
    const detail = typeof e === "string" ? e : e?.message || `HTTP ${res.status}`;
    throw new Error(detail);
  }
  return parsed;
}

// The MCP tool result shape: content for the client, structured for a program.
function payload(value) {
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
    structuredContent: value,
    isError: false,
  };
}

async function callTool(name, args) {
  const tool = BY_NAME.get(name);
  if (!tool) {
    return {
      content: [{ type: "text", text: `no such tool: ${name}` }],
      isError: true,
    };
  }
  for (const key of tool.inputSchema.required || []) {
    if (args[key] === undefined || args[key] === null || args[key] === "") {
      return { content: [{ type: "text", text: `'${key}' is required` }], isError: true };
    }
  }
  const { method, path, body } = tool.call(args);
  return payload(await api(method, path, body));
}

function handle(message) {
  const { id, method, params } = message || {};
  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "atum-console-memory", version: "1.0.0" },
      },
    };
  }
  if (method === "notifications/initialized" || method === "initialized") return null;
  if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      },
    };
  }
  if (method === "tools/call") {
    const name = params?.name;
    const args = params?.arguments || {};
    return callTool(name, args).then((result) => ({ jsonrpc: "2.0", id, result }));
  }
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `method not found: ${method}` },
  };
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    process.stdout.write(
      JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "invalid json" } }) + "\n",
    );
    return;
  }
  try {
    const answer = await handle(message);
    if (answer) process.stdout.write(JSON.stringify(answer) + "\n");
  } catch (err) {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: message?.id ?? null,
        error: { code: -32603, message: err.message || String(err) },
      }) + "\n",
    );
  }
});
