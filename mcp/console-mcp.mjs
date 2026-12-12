#!/usr/bin/env node
// console-mcp.mjs - an MCP server for the OpenCode Sandbox console.
//
// It speaks JSON-RPC over stdio (the MCP transport every local client has) and
// turns the console's /api/v1 into tools. The tool list itself lives in
// console/lib/tools.js, shared with the console's remote POST /mcp, so the two
// transports cannot drift.
//
//   OC_CONSOLE=http://console.<domain> OC_TOKEN=oc_... node mcp/console-mcp.mjs
//
// No dependencies: node has fetch and readline.
import { createInterface } from "node:readline";
import { TOOLS, TOOL_BY_NAME, asStructured, toolError, validate } from "../console/lib/tools.js";
import { roleCan } from "../console/lib/users.js";

const CONSOLE = (process.env.OC_CONSOLE || "").replace(/\/+$/, "");
const TOKEN = process.env.OC_TOKEN || "";
const PROTOCOL = "2024-11-05";

if (!CONSOLE) {
  process.stderr.write("OC_CONSOLE is not set - point it at the console's url\n");
  process.exit(2);
}
if (!TOKEN) {
  process.stderr.write("OC_TOKEN is not set - mint one with the console password\n");
  process.exit(2);
}

async function api(method, path, body) {
  const res = await fetch(`${CONSOLE}/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(data?.error?.message || data?.error || data?.raw || `the console answered ${res.status}`);
    err.status = res.status;
    err.body = data;
    throw err;
  }
  return data;
}

function reply(id, result, error) {
  const message = error
    ? { jsonrpc: "2.0", id, error: { code: -32000, message: String(error.message || error) } }
    : { jsonrpc: "2.0", id, result };
  process.stdout.write(JSON.stringify(message) + "\n");
}

// What this token may actually run.
//
// The remote /mcp endpoint already filters tools/list by role; this stdio
// transport used to list all 22 and let the server refuse the call, so a
// read-only token saw destroy_instance and got a 403 for touching it. Ask the
// console who we are once, and show only what it says yes to. A console too old
// to answer /me keeps the old behaviour: every tool listed, and the server
// still enforces each call, so nothing is granted by the fallback.
let visible = null;
async function visibleTools() {
  if (visible) return visible;
  try {
    const me = await api("GET", "/me");
    const role = String(me?.role || "");
    visible = role ? TOOLS.filter((tool) => !tool.capability || roleCan(role, tool.capability)) : TOOLS;
  } catch {
    visible = TOOLS;
  }
  return visible;
}

async function handle(request) {
  const { id, method, params } = request;

  if (method === "initialize") {
    return reply(id, {
      protocolVersion: params?.protocolVersion || PROTOCOL,
      capabilities: { tools: {} },
      serverInfo: { name: "opencode-sandbox-console", version: "1" },
    });
  }
  if (method === "ping") return reply(id, {});
  if (method === "tools/list") {
    const tools = await visibleTools();
    return reply(id, {
      tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    });
  }
  if (method === "tools/call") {
    const tool = TOOL_BY_NAME.get(params?.name);
    if (!tool) return reply(id, null, new Error(`no such tool: ${params?.name}`));
    const args = params?.arguments || {};
    const problem = validate(tool, args);
    if (problem) {
      const failure = {
        error: { code: "invalid_request", message: problem, hint: "check the tool arguments" },
      };
      return reply(id, {
        content: [{ type: "text", text: JSON.stringify(failure, null, 2) }],
        structuredContent: failure,
        isError: true,
      });
    }
    try {
      const call = tool.request(args);
      const result = await api(call.method, call.path, call.body);
      const structured = asStructured(result);
      return reply(id, {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        ...(structured !== undefined ? { structuredContent: structured } : {}),
      });
    } catch (err) {
      const failure = toolError(err);
      return reply(id, {
        content: [{ type: "text", text: JSON.stringify(failure, null, 2) }],
        structuredContent: failure,
        isError: true,
      });
    }
  }
  // Notifications (no id) are acknowledged by doing nothing.
  if (id === undefined) return undefined;
  return reply(id, null, new Error(`unknown method: ${method}`));
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", async (line) => {
  const text = line.trim();
  if (!text) return;
  let request;
  try {
    request = JSON.parse(text);
  } catch {
    return reply(null, null, new Error("not json"));
  }
  await handle(request);
});
