// mcp.js - MCP over Streamable HTTP, protocol revision 2026-07-28.
//
// One endpoint, POST only, no sessions: every request is its own and carries
// its protocol version in `_meta`. The tools are the console's own v1 calls,
// executed against 127.0.0.1 with the caller's token, so this file is a
// transport and an authorization check - not a second implementation.
//
// The revision's requirements are enforced rather than hoped for:
//   * server/discover is implemented (a MUST in 2026-07-28);
//   * every result carries resultType, and lists carry ttlMs + cacheScope;
//   * MCP-Protocol-Version, Mcp-Method and Mcp-Name are checked against the
//     body (400 / -32020 on a mismatch), and the Origin header is checked
//     against this host (403);
//   * GET and DELETE are 405, as the revision removed the GET stream;
//   * a legacy `initialize` gets a modern UnsupportedProtocolVersionError,
//     which is the probe a client uses before falling back.
//
// Auth is a console bearer token: named, scoped and revocable. OAuth is the
// next rung; when it lands, the 401 below gains resource_metadata and nothing
// else in this file has to change.
import { timingSafeEqual } from "node:crypto";
import {
  TOOLS,
  TOOL_BY_NAME,
  asStructured,
  publicTool,
  toolAllowedFor,
  toolError,
  validate,
} from "./tools.js";

export const MCP_PROTOCOL = "2026-07-28";
export const MCP_PATH = "/mcp";

const SERVER_NAME = "opencode-sandbox-console";
const MAX_BODY = 1024 * 1024;
// tools/list does not change while the process runs, and it does vary by the
// token's scopes, so it is cacheable within one authorization context only.
const LIST_TTL_MS = 60 * 60 * 1000;

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_VERSION = -32022;
// Implementation-defined range: this means "the token is real but too narrow".
const INSUFFICIENT_SCOPE = -32003;

function bearer(req) {
  const header = String(req.headers.authorization || "");
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let done = false;
    const chunks = [];
    req.on("data", (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        reject(Object.assign(new Error("the request body is too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}

function sendJson(res, status, payload, extra = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    ...extra,
  });
  res.end(body);
}

function sendError(res, status, id, code, message, extra = {}, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  sendJson(res, status, { jsonrpc: "2.0", id: id ?? null, error }, extra);
}

// An SSE response is one request's stream: keepalive comments while the tool
// runs, then the final response, then close. Closing it is the cancellation
// signal; nothing else is sent for that request.
function startSse(res) {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const timer = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) res.write(": keepalive\n\n");
  }, 15000);
  if (typeof timer.unref === "function") timer.unref();
  return {
    send(id, result) {
      if (!res.writableEnded && !res.destroyed) {
        res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id, result })}\n\n`);
      }
    },
    end() {
      clearInterval(timer);
      if (!res.writableEnded) res.end();
    },
  };
}

export function createMcp(ctx) {
  const {
    readTokens,
    hashToken,
    version = "dev",
    baseUrl = "",
    audit = () => {},
    port = 8080,
  } = ctx;

  const serverInfo = { name: SERVER_NAME, version: String(version) };
  const resultMeta = { "io.modelcontextprotocol/serverInfo": serverInfo };

  async function caller(req) {
    const token = bearer(req);
    if (!token) return null;
    const tokens = await readTokens();
    const given = Buffer.from(hashToken(token), "utf8");
    for (const [name, entry] of Object.entries(tokens)) {
      const known = Buffer.from(String(entry.hash || ""), "utf8");
      if (known.length === given.length && timingSafeEqual(known, given)) {
        // A token acts as the role it was minted with. An older token carries
        // only read/write scopes, so write maps to operator and read to viewer.
        const scopes = entry.scopes || ["read"];
        return {
          name,
          scopes,
          role: entry.role || (scopes.includes("write") ? "operator" : "viewer"),
          token,
        };
      }
    }
    return null;
  }

  function originAllowed(req) {
    const origin = String(req.headers.origin || "");
    if (!origin) return true;
    const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
    const host = String(req.headers.host || "");
    const allowed = [`${proto}://${host}`];
    if (baseUrl) allowed.push(baseUrl.replace(/\/+$/, ""));
    return allowed.includes(origin);
  }

  // The console calls itself. The caller's token goes with it, so scopes and
  // the audit trail stay the ones the token already has.
  async function callV1(token, method, path, body, long) {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(long ? 3600 * 1000 + 60 * 1000 : 120 * 1000),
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

  async function callTool(tool, args, who) {
    const problem = validate(tool, args);
    if (problem) {
      const failure = {
        error: { code: "invalid_request", message: problem, hint: "check the tool arguments" },
      };
      return {
        resultType: "complete",
        content: [{ type: "text", text: JSON.stringify(failure, null, 2) }],
        structuredContent: failure,
        isError: true,
        _meta: resultMeta,
      };
    }
    if (tool.scopes.includes("write")) {
      audit("mcp.tool", tool.name, { actor: who.name, via: "mcp", target: args?.name || args?.instance || "" });
    }
    try {
      const request = tool.request(args);
      const data = await callV1(who.token, request.method, request.path, request.body, tool.long);
      const structured = asStructured(data);
      return {
        resultType: "complete",
        _meta: resultMeta,
        content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
        ...(structured !== undefined ? { structuredContent: structured } : {}),
      };
    } catch (err) {
      const failure = toolError(err);
      return {
        resultType: "complete",
        _meta: resultMeta,
        content: [{ type: "text", text: JSON.stringify(failure, null, 2) }],
        structuredContent: failure,
        isError: true,
      };
    }
  }

  return async function handleMcp(req, res) {
    try {
      if (req.method !== "POST") {
        return sendJson(
          res,
          405,
          { jsonrpc: "2.0", id: null, error: { code: METHOD_NOT_FOUND, message: `${req.method} is not supported; POST to /mcp` } },
          { allow: "POST" },
        );
      }

      if (!originAllowed(req)) {
        return sendJson(res, 403, {
          jsonrpc: "2.0",
          id: null,
          error: { code: INVALID_REQUEST, message: "this origin may not call the mcp endpoint" },
        });
      }

      const who = await caller(req);
      if (!who) {
        return sendError(
          res,
          401,
          null,
          INVALID_REQUEST,
          "a bearer token is required",
          { "www-authenticate": 'Bearer realm="opencode-sandbox"' },
        );
      }

      let text;
      try {
        text = await readBody(req, MAX_BODY);
      } catch (err) {
        return sendError(res, err.status || 400, null, INVALID_REQUEST, String(err.message || err));
      }

      let message;
      try {
        message = JSON.parse(text);
      } catch {
        return sendError(res, 400, null, PARSE_ERROR, "the body is not json");
      }
      if (!message || typeof message !== "object" || Array.isArray(message) || message.jsonrpc !== "2.0") {
        return sendError(res, 400, null, INVALID_REQUEST, "expected one JSON-RPC 2.0 message");
      }

      // Notifications have no response body. This revision defines no
      // client-to-server notifications on this transport, but a 202 is the
      // answer the transport specifies if one arrives.
      if (typeof message.method === "string" && message.method.startsWith("notifications/")) {
        res.writeHead(202, { "cache-control": "no-store" });
        return res.end();
      }

      // The handshake is gone. A legacy client's probe gets the modern error
      // shape, which tells it this is not an older server to fall back to.
      if (message.method === "initialize") {
        return sendError(
          res,
          400,
          message.id,
          UNSUPPORTED_VERSION,
          `this server speaks ${MCP_PROTOCOL}; upgrade the client`,
          {},
          { supported: [MCP_PROTOCOL], requested: String(message.params?.protocolVersion || "unknown") },
        );
      }

      const headerVersion = String(req.headers["mcp-protocol-version"] || "");
      const metaVersion = String(
        message.params?._meta?.["io.modelcontextprotocol/protocolVersion"] || "",
      );
      if (!headerVersion || !metaVersion || headerVersion !== metaVersion) {
        return sendError(
          res,
          400,
          message.id,
          HEADER_MISMATCH,
          !headerVersion || !metaVersion
            ? "MCP-Protocol-Version and _meta protocolVersion are required"
            : `MCP-Protocol-Version '${headerVersion}' does not match _meta '${metaVersion}'`,
        );
      }
      if (headerVersion !== MCP_PROTOCOL) {
        return sendError(
          res,
          400,
          message.id,
          UNSUPPORTED_VERSION,
          `this server speaks ${MCP_PROTOCOL}`,
          {},
          { supported: [MCP_PROTOCOL], requested: headerVersion },
        );
      }

      const headerMethod = String(req.headers["mcp-method"] || "");
      if (!headerMethod || headerMethod !== message.method) {
        return sendError(
          res,
          400,
          message.id,
          HEADER_MISMATCH,
          !headerMethod
            ? "Mcp-Method is required"
            : `Mcp-Method '${headerMethod}' does not match '${message.method}'`,
        );
      }

      const wantsSse = String(req.headers.accept || "").includes("text/event-stream");

      if (message.method === "server/discover") {
        return sendJson(res, 200, {
          jsonrpc: "2.0",
          id: message.id,
          result: {
            resultType: "complete",
            supportedVersions: [MCP_PROTOCOL],
            capabilities: { tools: {} },
            _meta: resultMeta,
            instructions:
              "An OpenCode sandbox console. List the instances, create one, run a prompt in it, read the transcript, its log and its token usage. Write tools need a token with the write scope.",
            ttlMs: LIST_TTL_MS,
            // Discover is the same for every caller; the list is not.
            cacheScope: "public",
          },
        });
      }

      if (message.method === "tools/list") {
        // What this caller could actually run: filtered by role, so an `agent`
        // token is not shown destroy/hibernate/upgrade at all. The enforcement
        // is v1's; this is the honest list.
        const tools = TOOLS.filter((tool) => toolAllowedFor(who, tool)).map(publicTool);
        return sendJson(res, 200, {
          jsonrpc: "2.0",
          id: message.id,
          result: {
            resultType: "complete",
            tools,
            ttlMs: LIST_TTL_MS,
            cacheScope: "private",
            _meta: resultMeta,
          },
        });
      }

      if (message.method === "tools/call") {
        const name = String(message.params?.name || "");
        const tool = TOOL_BY_NAME.get(name);
        if (!tool) {
          return sendError(res, 404, message.id, INVALID_PARAMS, `no such tool: ${name}`);
        }

        const headerName = String(req.headers["mcp-name"] || "");
        if (!headerName || headerName !== name) {
          return sendError(
            res,
            400,
            message.id,
            HEADER_MISMATCH,
            !headerName
              ? "Mcp-Name is required for tools/call"
              : `Mcp-Name '${headerName}' does not match '${name}'`,
          );
        }

        // The role decides, not the legacy scope string: an `agent` token may
        // run a prompt even though it was minted read-only by the old rules.
        if (!toolAllowedFor(who, tool)) {
          const missing = [tool.capability || tool.name];
          return sendError(
            res,
            403,
            message.id,
            INSUFFICIENT_SCOPE,
            `the token '${who.name}' (role ${who.role}) may not ${tool.capability || tool.name}`,
            {
              "www-authenticate": `Bearer error="insufficient_scope", scope="${missing.join(" ")}"`,
            },
          );
        }

        const args = message.params?.arguments || {};
        if (wantsSse && tool.long) {
          const stream = startSse(res);
          const result = await callTool(tool, args, who);
          stream.send(message.id, result);
          stream.end();
          return;
        }
        const result = await callTool(tool, args, who);
        return sendJson(res, 200, { jsonrpc: "2.0", id: message.id, result });
      }

      return sendError(
        res,
        404,
        message.id,
        METHOD_NOT_FOUND,
        `unknown method: ${message.method}`,
      );
    } catch (err) {
      if (!res.headersSent) {
        return sendError(res, 500, null, INVALID_REQUEST, String(err?.message || err));
      }
      res.end();
    }
  };
}
