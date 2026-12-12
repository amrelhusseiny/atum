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
  allowed,
  capabilityFor,
  instanceOf,
  invalidInstanceName,
  V1_CAPABILITIES,
} from "./access.js";
import { pageMessages, promptStatus } from "./units.js";
import { capabilitiesOf } from "./users.js";
import { usageRange } from "./history-store.js";
import { endDestroy } from "./history-sync.js";
import { parseUsageRange } from "./usage-range.js";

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

// The catalog of the API, written by hand so it describes what exists rather
// than what the code happens to expose.
export function openapi(base) {
  const ok = { description: "ok" };
  const error = { description: "an error", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
  const etagHeader = { description: "a validator for the list", schema: { type: "string" } };
  const locationHeader = { description: "where the created resource lives", schema: { type: "string" } };
  const json = (schema) => ({ "application/json": { schema } });
  return {
    openapi: "3.1.0",
    info: {
      title: "OpenCode Sandbox console",
      version: "1",
      description:
        "Create disposable OpenCode agents, run a prompt in them, and read what came back.",
    },
    servers: [{ url: base }],
    components: {
      securitySchemes: {
        bearer: { type: "http", scheme: "bearer", description: "a console api token" },
      },
      schemas: {
        Error: {
          type: "object",
          required: ["error"],
          properties: {
            error: {
              type: "object",
              required: ["code", "message", "hint"],
              properties: {
                code: { type: "string" },
                message: { type: "string" },
                hint: { type: "string" },
              },
            },
          },
        },
        Instance: {
          type: "object",
          properties: {
            name: { type: "string" },
            ready: { type: "boolean" },
            phase: { type: "string" },
            host: { type: "string" },
            url: { type: "string" },
            password: { type: "string" },
            sshPort: { type: "integer", nullable: true },
            nodePort: { type: "integer", nullable: true },
            opencodeVersion: { type: "string", nullable: true },
            memoryLimit: { type: "string", nullable: true },
            memoryUsed: { type: "integer", description: "the last metrics sample; 0 until the first" },
            image: { type: "string", description: "the container image" },
            model: { type: "string", description: "the configured model, provider/model" },
            provider: { type: "string" },
            modelID: { type: "string", description: "the model part after provider/" },
            exposed: { type: "boolean", description: "deprecated alias of tunnel; the Pair tunnel, not published ports" },
            tunnel: { type: "boolean", description: "OpenCode's remote Pair tunnel" },
            published: { type: "boolean", description: "true when ports has a published app" },
            lastSession: { type: "string", description: "the most recent session id, when known" },
            persistent: { type: "boolean" },
            hibernated: { type: "boolean", description: "scaled to zero; storage is kept until destroy" },
            hibernatedAt: { type: "string", description: "when it was put to sleep" },
            ports: { type: "array", items: { type: "object" } },
            created: { type: "string" },
            wait: {
              type: "object",
              description: "present when the caller asked to wait",
              properties: {
                seconds: { type: "integer" },
                timedOut: { type: "boolean" },
              },
            },
          },
        },
        Create: {
          type: "object",
          required: ["name", "provider", "model"],
          properties: {
            name: { type: "string", description: "a dns label; becomes the hostname" },
            model: { type: "string", description: "a model id from GET /api/v1/models" },
            provider: { type: "string", description: "a provider id from GET /api/v1/models" },
            memory: { type: "string", default: "4Gi" },
            persistent: { type: "boolean", default: false },
            ssh: { type: "boolean", default: true },
            secrets: {
              type: "array",
              items: { type: "string" },
              description: "named secrets the broker may use; omit for this instance's provider key plus all named secrets, or list names to narrow the grant (another provider's key is refused)",
            },
            password: { type: "string" },
            waitSeconds: { type: "integer", default: 0, minimum: 0, maximum: 30, description: "wait for a ready replica before answering" },
          },
        },
        Prompt: {
          type: "object",
          required: ["text", "provider", "model"],
          properties: {
            text: { type: "string" },
            provider: { type: "string", description: "a provider id from GET /api/v1/models" },
            model: { type: "string", description: "the model id under that provider" },
            agent: { type: "string", enum: ["build", "plan"], default: "build", description: "build may change files; plan only reads and proposes" },
            session: { type: "string", description: "continue an existing session instead of making one" },
            wait: { type: "boolean", default: false },
            timeoutSeconds: { type: "integer", default: 600 },
            format: { type: "object", description: "v2 structured output: {type:'json_schema', schema}" },
          },
        },
        PromptResult: {
          type: "object",
          properties: {
            session: { type: "string" },
            status: { type: "string", enum: ["running", "completed", "timeout", "error"] },
            output: { type: "string" },
            structured: { type: "object", nullable: true },
            instance: { type: "string" },
            provider: { type: "string" },
            model: { type: "string" },
            agent: { type: "string", enum: ["build", "plan"] },
            finish: { type: "string", nullable: true },
            error: { type: "string" },
            tokens: {
              type: "object",
              nullable: true,
              properties: {
                input: { type: "integer" },
                output: { type: "integer" },
                reasoning: { type: "integer" },
                cache: {
                  type: "object",
                  properties: {
                    read: { type: "integer" },
                    write: { type: "integer" },
                  },
                },
              },
            },
            cost: { type: "number", nullable: true },
            elapsedMs: { type: "integer" },
          },
        },
        Messages: {
          type: "object",
          properties: {
            session: { type: "string", description: "the resolved session id" },
            data: { type: "array", items: { type: "object" } },
            total: { type: "integer" },
            nextCursor: { type: "integer", nullable: true },
          },
        },
      },
    },
    security: [{ bearer: [] }],
    paths: {
      "/api/v1/health": { get: { summary: "liveness, no auth", responses: { 200: ok } } },
      "/api/v1/models": {
        get: {
          summary: "providers with a key on file, their models, and the agent modes",
          parameters: [
            { name: "query", in: "query", schema: { type: "string" }, description: "filter provider names and model ids" },
            { name: "provider", in: "query", schema: { type: "string" }, description: "one provider id" },
            { name: "limit", in: "query", schema: { type: "integer", default: 50, minimum: 1, maximum: 200 }, description: "models per provider" },
          ],
          responses: { 200: ok, 404: error },
        },
      },
      "/api/v1/rag/status": {
        get: {
          summary: "what is in the console's memory, and whether embeddings work",
          responses: { 200: ok },
        },
      },
      "/api/v1/rag/documents": {
        get: {
          summary: "list documents in memory, newest first",
          parameters: [
            { name: "tag", in: "query", schema: { type: "string" }, description: "only documents carrying this tag" },
            { name: "scope", in: "query", schema: { type: "string" }, description: "only this namespace, or * for all; omit for all" },
            { name: "limit", in: "query", schema: { type: "integer", default: 50, minimum: 1, maximum: 200 } },
            { name: "offset", in: "query", schema: { type: "integer", default: 0, minimum: 0 } },
          ],
          responses: { 200: ok },
        },
      },
      "/api/v1/rag/documents/batch": {
        post: {
          summary: "read up to 50 documents in one call",
          description:
            "Returns the documents in the order the ids were given, plus `missing` for ids that do not exist. One request instead of one per id.",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50 },
                  },
                  required: ["ids"],
                },
              },
            },
          },
          responses: { 200: ok, 400: error, 413: error },
        },
      },
      "/api/v1/rag/scan": {
        post: {
          summary: "find every literal occurrence of a term",
          description:
            "A substring scan, not a vector search: exact identifiers, versions and paths are found with offsets and snippets. No embedding request is made. Scores are hit counts, labelled scoreKind: literal.",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["term"],
                  properties: {
                    term: { type: "string" },
                    tags: { type: "array", items: { type: "string" } },
                    anyTag: { type: "boolean" },
                    scope: { type: "string" },
                    caseSensitive: { type: "boolean", default: false },
                    context: { type: "integer", minimum: 0, maximum: 400, default: 80 },
                    limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
                  },
                },
              },
            },
          },
          responses: { 200: ok, 400: error },
        },
      },
      "/api/v1/rag/search": {
        post: {
          summary: "search memory by meaning, literal text, or both",
          description:
            "mode semantic ranks by cosine similarity; literal scans for the exact substring; hybrid fuses exact id/title (weighted), literal and semantic results with reciprocal-rank fusion. Scores are not probabilities and are not comparable across modes: every result carries scoreKind, and the response carries margin and weak instead of an invented calibration. The whole document is not returned; GET it for that.",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    query: { type: "string" },
                    mode: { type: "string", enum: ["semantic", "literal", "hybrid"], default: "hybrid" },
                    limit: { type: "integer", minimum: 1, maximum: 50, default: 8 },
                    tags: { type: "array", items: { type: "string" } },
                    anyTag: { type: "boolean", description: "false to require every given tag; the default matches any one of them" },
                    minScore: { type: "number", minimum: 0, maximum: 1, description: "cosine floor for semantic results" },
                    minMargin: { type: "number", description: "relative gap below which the top two results are weak" },
                    scope: { type: "string", description: "only this namespace, or * for all; omit for all" },
                    caseSensitive: { type: "boolean", description: "literal matching is case-insensitive by default" },
                  },
                  required: ["query"],
                },
              },
            },
          },
          responses: { 200: ok, 400: error },
        },
      },
      "/api/v1/rag/documents/{id}": {
        get: {
          summary: "read a document with its text, scope and version list",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            { name: "scope", in: "query", schema: { type: "string" }, description: "require this namespace" },
          ],
          responses: { 200: ok, 404: error },
        },
        put: {
          summary: "store or replace a document",
          description:
            "Chunks and embeds the text. Only the chunks whose text changed are re-embedded, and the previous version is archived under the number it held. Pass ifVersion for optimistic concurrency: 0 creates only when absent, N replaces only version N. A scope is the document's namespace; an existing document keeps it. The result may include similarTo, a warning about near-identical documents in the same scope - they are never merged.",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    text: { type: "string", description: "256 KiB maximum" },
                    title: { type: "string" },
                    tags: { type: "array", items: { type: "string" } },
                    source: { type: "string" },
                    scope: { type: "string", description: "namespace; defaults to shared for a new document" },
                    ifVersion: { type: "integer", minimum: 0, description: "0 = create only if absent, N = replace exactly version N" },
                  },
                  required: ["text"],
                },
              },
            },
          },
          responses: { 200: ok, 400: error, 409: error, 413: error, 502: error },
        },
        delete: {
          summary: "delete a document and its versions",
          description: "Permanent. Requires the operator role or above: an agent may write, not erase.",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: ok, 403: error, 404: error },
        },
      },
      "/api/v1/rag/documents/{id}/versions/{version}": {
        get: {
          summary: "read an archived version, or the current one",
          description:
            "An archived copy is any number below the current version. Requesting the current number returns the live text with current: true.",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            { name: "version", in: "path", required: true, schema: { type: "integer" } },
            { name: "scope", in: "query", schema: { type: "string" }, description: "require this namespace" },
          ],
          responses: { 200: ok, 404: error },
        },
      },
      "/api/v1/rag/export": {
        get: {
          summary: "download a consistent snapshot of memory",
          description:
            "A gzipped SQLite database made with VACUUM INTO while the store is open. Its meta table records the embedding provider, model and dimensions, so an import can refuse vectors it cannot compare. Admin only.",
          responses: {
            200: {
              description: "a .db.gz attachment",
              content: { "application/gzip": { schema: { type: "string", format: "binary" } } },
            },
            403: error,
          },
        },
      },
      "/api/v1/rag/import": {
        post: {
          summary: "merge or replace memory from a snapshot",
          description:
            "Admin only. SQLite integrity, the schema version and the tables are checked. Vectors are refused when the backup's provider, model or dimensions differ from this console's, unless allowModelMismatch=1 (the text is valid, the vectors are not comparable). merge adds missing ids; replace lets the backup win for the ids it contains; neither deletes a document the backup never mentioned.",
          parameters: [
            { name: "mode", in: "query", schema: { type: "string", enum: ["merge", "replace"], default: "merge" } },
            { name: "allowModelMismatch", in: "query", schema: { type: "string", enum: ["1"] } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/gzip": { schema: { type: "string", format: "binary" } },
              "application/vnd.sqlite3": { schema: { type: "string", format: "binary" } },
            },
          },
          responses: { 200: ok, 400: error, 403: error, 409: error, 413: error },
        },
      },
      "/api/v1/history/status": {
        get: {
          summary: "the session archive: how much it holds and how fresh it is",
          responses: { 200: ok },
        },
      },
      "/api/v1/history/export": {
        get: {
          summary: "download the whole session archive",
          description:
            "A gzipped SQLite snapshot (VACUUM INTO) of instances, sessions and messages, schema version included. Admin only.",
          responses: {
            200: {
              description: "a .db.gz attachment",
              content: { "application/gzip": { schema: { type: "string", format: "binary" } } },
            },
            403: error,
          },
        },
      },
      "/api/v1/history/import": {
        post: {
          summary: "merge or replace the session archive",
          description:
            "Admin only. The schema version is checked (an older backup is migrated, a newer one is refused). merge keeps local rows and adds missing ids; replace lets the backup win for the ids it contains. sync_state is not copied. FTS is kept by the existing triggers.",
          parameters: [
            { name: "mode", in: "query", schema: { type: "string", enum: ["merge", "replace"], default: "merge" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/gzip": { schema: { type: "string", format: "binary" } },
              "application/vnd.sqlite3": { schema: { type: "string", format: "binary" } },
            },
          },
          responses: { 200: ok, 400: error, 403: error, 409: error, 413: error },
        },
      },
      "/api/v1/history/sync": {
        post: {
          summary: "copy sessions from every running instance now",
          description:
            "Talks to every running instance once. An empty body syncs all of them; {name} syncs one. The engine also keeps itself current on its own - this is the operator's nudge.",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { name: { type: "string", description: "one instance, rather than all" } },
                },
              },
            },
          },
          responses: { 200: ok, 403: error, 502: error },
        },
      },
      "/api/v1/history/instances": {
        get: {
          summary: "every instance the archive remembers, with what it holds",
          description:
            "Destroyed instances are first-class: the archive exists to answer what a gone sandbox did. Ordered live first, then by last activity.",
          responses: { 200: ok },
        },
      },
      "/api/v1/history/search": {
        get: {
          summary: "full-text search across every archived transcript",
          description:
            "FTS5 over the archived messages, quoted and prefix-matched. Returns a snippet with the matched words between [ and ], the instance and session, and whether the instance is gone. An empty q is a 400; a date that cannot be read is a 400 naming the parameter.",
          parameters: [
            { name: "q", in: "query", required: true, schema: { type: "string" } },
            { name: "instance", in: "query", schema: { type: "string" } },
            { name: "since", in: "query", schema: { type: "string", description: "inclusive start (midnight UTC for a bare date)" } },
            { name: "until", in: "query", schema: { type: "string", description: "exclusive end (midnight UTC for a bare date)" } },
            { name: "limit", in: "query", schema: { type: "integer", default: 20, minimum: 1, maximum: 100 } },
            { name: "offset", in: "query", schema: { type: "integer", default: 0, minimum: 0 } },
          ],
          responses: { 200: ok, 400: error },
        },
      },
      "/api/v1/history/instances/{name}/sessions/{id}": {
        get: {
          summary: "one archived session's metadata",
          parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "id", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: { 200: ok, 404: error },
        },
      },
      "/api/v1/history/instances/{name}/sessions/{id}/export": {
        get: {
          summary: "a transcript as a downloadable file",
          description:
            "Markdown by default, for a person or a fresh agent; format=json for a tool, with raw=1 adding the exact payload the instance sent. Refused only when the session is not in the archive.",
          parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            { name: "format", in: "query", schema: { type: "string", enum: ["md", "json"], default: "md" } },
            { name: "raw", in: "query", schema: { type: "string", enum: ["0", "1"] } },
          ],
          responses: { 200: { description: "the file" }, 404: error },
        },
      },
      "/api/v1/history/instances/{name}/sessions": {
        get: {
          summary: "one instance's sessions, live ones first, then those it left behind",
          parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", default: 50, minimum: 1, maximum: 200 } },
            { name: "offset", in: "query", schema: { type: "integer", default: 0, minimum: 0 } },
          ],
          responses: { 200: ok },
        },
      },
      "/api/v1/history/instances/{name}/sessions/{id}/messages": {
        get: {
          summary: "a session's transcript from the archive, oldest first",
          description:
            "Kept even after the instance that produced it was destroyed. raw=1 includes the exact payload the instance sent; without it, just the readable text.",
          parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "id", in: "path", required: true, schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", default: 50, minimum: 1, maximum: 200 } },
            { name: "cursor", in: "query", schema: { type: "integer", default: 0, minimum: 0 } },
            { name: "raw", in: "query", schema: { type: "string", enum: ["0", "1"] } },
          ],
          responses: { 200: ok, 404: error },
        },
      },
      "/api/v1/versions": {
        get: {
          summary: "the OpenCode versions seeded on this node",
          description:
            "Oldest first, with the newest and how many instances run each. A version that is not in this list cannot start, so it is not offered as an upgrade target.",
          responses: { 200: ok },
        },
      },
      "/api/v1/instances": {
        get: {
          summary: "list instances",
          parameters: [
            { name: "view", in: "query", schema: { type: "string", enum: ["summary", "full"] } },
            { name: "query", in: "query", schema: { type: "string" }, description: "filter by name, host, model, provider or last session" },
          ],
          responses: {
            200: {
              description: "the instances",
              headers: { ETag: etagHeader, "Cache-Control": { schema: { type: "string" } } },
              content: json({ type: "array", items: { $ref: "#/components/schemas/Instance" } }),
            },
            304: { description: "the list has not changed" },
            405: error,
          },
        },
        post: {
          summary: "create an instance",
          requestBody: { required: true, content: json({ $ref: "#/components/schemas/Create" }) },
          responses: {
            201: { description: "created", headers: { Location: locationHeader }, content: json({ $ref: "#/components/schemas/Instance" }) },
            400: error,
            405: error,
            409: error,
          },
        },
      },
      "/api/v1/instances/{name}": {
        get: {
          summary: "one instance; optionally wait for it to be ready",
          parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "wait", in: "query", schema: { type: "integer", default: 0, minimum: 0, maximum: 30 }, description: "seconds to wait for a ready replica" },
          ],
          responses: { 200: { description: "the instance", content: json({ $ref: "#/components/schemas/Instance" }) }, 404: error },
        },
        delete: { summary: "destroy it, and everything it owns", parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }], responses: { 200: ok, 404: error } },
      },
      "/api/v1/instances/{name}/prompt": {
        post: {
          summary: "run a prompt, optionally waiting for the answer",
          parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
          requestBody: { required: true, content: json({ $ref: "#/components/schemas/Prompt" }) },
          responses: {
            200: { description: "the answer", headers: { Location: locationHeader }, content: json({ $ref: "#/components/schemas/PromptResult" }) },
            202: { description: "accepted; the answer is still running", headers: { Location: locationHeader }, content: json({ $ref: "#/components/schemas/PromptResult" }) },
            400: error,
            404: error,
            405: error,
            504: error,
          },
        },
      },
      "/api/v1/instances/{name}/messages": {
        get: {
          summary: "one page of a session's transcript, oldest first",
          parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "session", in: "query", required: false, schema: { type: "string" }, description: "omit to use the newest session" },
            { name: "limit", in: "query", schema: { type: "integer", default: 50, minimum: 1, maximum: 200 }, description: "how many messages this call should return" },
            { name: "cursor", in: "query", schema: { type: "integer", default: 0, minimum: 0 }, description: "start index; use nextCursor from the previous page" },
          ],
          responses: { 200: { description: "a page, with the resolved session", content: json({ $ref: "#/components/schemas/Messages" }) }, 404: error },
        },
      },
      "/api/v1/instances/{name}/logs": {
        get: {
          summary: "the container's log, from a cursor",
          parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "tail", in: "query", schema: { type: "integer", default: 200 } },
          ],
          responses: { 200: ok },
        },
      },
      "/api/v1/instances/{name}/files": {
        get: {
          summary: "list a directory in the workspace",
          parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "path", in: "query", schema: { type: "string", default: "" } },
          ],
          responses: { 200: ok },
        },
      },
      "/api/v1/instances/{name}/hibernate": {
        post: {
          summary: "scale the pod to zero, keeping every volume",
          description:
            "RAM is released and the Deployment stays. Only an instance whose workspace and session history are claims can sleep; anything still in the pod is refused with 409. The PVCs, secrets, service, ingress and node ports are kept until the instance is destroyed.",
          parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            200: { description: "asleep", content: json({ type: "object" }) },
            404: error,
            405: error,
            409: { description: "the instance has emptyDir storage", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
      },
      "/api/v1/instances/{name}/upgrade": {
        post: {
          summary: "move an instance to another OpenCode version",
          description:
            "Seeds the version into the shared cache, moves the binary mount and OPENCODE_VERSION, and replaces the pod. The call waits for the instance to become ready and, if it does not, puts the previous version back and fails with 502 - so a version that cannot start does not leave a working instance down. A downgrade is allowed: it is the rollback path. Omit version to take the newest seeded one. Refused with 409 when the instance is asleep (wake it first) or already runs the requested version.",
          parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    version: { type: "string", description: "a version like 2.2.7; omit for the newest" },
                    waitSeconds: { type: "integer", minimum: 5, maximum: 300, default: 60 },
                  },
                },
              },
            },
          },
          responses: {
            200: { description: "upgraded", content: json({ type: "object" }) },
            404: error,
            405: error,
            409: { description: "asleep, already on that version, or not a version", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
            502: { description: "it did not become ready and was rolled back", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
      },
      "/api/v1/instances/{name}/wake": {
        post: {
          summary: "scale a sleeping instance back to one replica",
          parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            200: { description: "awake", content: json({ type: "object" }) },
            404: error,
            405: error,
          },
        },
      },
      "/api/v1/instances/{name}/expose": {
        post: {
          summary: "give a port a host of its own",
          parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
          requestBody: { required: true, content: json({ type: "object", required: ["port"], properties: { port: { type: "integer" }, name: { type: "string" } } }) },
          responses: {
            200: { description: "updated", headers: { Location: locationHeader }, content: json({ type: "object" }) },
            201: { description: "published", headers: { Location: locationHeader }, content: json({ type: "object" }) },
            400: error,
            405: error,
          },
        },
      },
      "/api/v1/instances/{name}/expose/{port}": {
        delete: {
          summary: "stop publishing it",
          parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "port", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: { 200: ok },
        },
      },
      "/api/v1/usage": {
        get: {
          summary: "token consumption: totals, per instance, per model, in a time window",
          parameters: [
            { name: "since", in: "query", schema: { type: "string" }, description: "inclusive start: ISO date or timestamp (midnight UTC), or 'all'. Omitted is all time" },
            { name: "until", in: "query", schema: { type: "string" }, description: "exclusive end: ISO date or timestamp (midnight UTC)" },
          ],
          responses: { 200: ok, 400: error },
        },
      },
      "/api/v1/instances/{name}/usage": {
        get: {
          summary: "one instance's tokens, cost, steps, tool calls and per-model split",
          parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: ok, 404: error },
        },
      },
      "/api/v1/me": {
        get: {
          summary: "who this token is: its name, role, allowlist and capabilities",
          description:
            "The same role table the console enforces. A client uses it to show only what it may do; the server still checks every call.",
          responses: { 200: ok, 401: error },
        },
      },
      "/api/v1/audit": { get: { summary: "who was given a credential", responses: { 200: ok } } },
      "/api/v1/tokens": {
        get: { summary: "the tokens, without their values (console password only)", responses: { 200: ok, 405: error } },
        post: {
          summary: "make a token; it is shown once (console password only)",
          requestBody: { required: true, content: json({ type: "object", required: ["name"], properties: { name: { type: "string" }, scopes: { type: "array", items: { type: "string" } }, ttlSeconds: { type: "integer" } } }) },
          responses: { 201: { description: "created", headers: { Location: locationHeader } }, 405: error },
        },
      },
      "/api/v1/tokens/{name}": {
        get: {
          summary: "one token's name, scopes and expiry (console password only)",
          parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: ok, 404: error, 405: error },
        },
        delete: {
          summary: "revoke a token (console password only)",
          parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: ok, 404: error, 405: error },
        },
      },
      "/api/v1/tokens/{name}": {
        delete: { summary: "revoke a token (console password only)", parameters: [{ name: "name", in: "path", required: true, schema: { type: "string" } }], responses: { 200: ok } },
      },
      "/api/v1/instances/{name}/opencode/{path}": {
        get: {
          summary: "the instance's own OpenCode api, through the console",
          description:
            "Forwarded with the console's credentials, so a caller needs no ssh and no network route to the pod. JSON endpoints only.",
          parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "path", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: { 200: ok },
        },
        post: {
          summary: "the same, for a write",
          parameters: [
            { name: "name", in: "path", required: true, schema: { type: "string" } },
            { name: "path", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: { 200: ok },
        },
      },
      "/api/v1/openapi.json": { get: { summary: "this document", security: [], responses: { 200: ok } } },
      "/api/v1/": { get: { summary: "a readable reference", security: [], responses: { 200: ok } } },
    },
  };
}

export function createV1(ctx) {
  const {
    send,
    readJson,
    basicAuthorized,
    readTokens,
    writeTokens,
    audit,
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

    // Tokens are managed with the console's own password: a token cannot mint
    // a token, so a leaked one cannot make itself permanent.
    // `basicAuthorized` is async now (it accepts an admin session as well as
    // Basic), so it MUST be awaited. Without the await the check was
    // `!Promise`, which is always false - an agent token could mint a token.
    if (path.startsWith("/api/v1/tokens")) {
      if (!(await basicAuthorized(req))) {
        return json(res, 401, { error: "the console password is required" });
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
    // disagree about what a token may do.
    const need = capabilityFor(V1_CAPABILITIES, method === "HEAD" ? "GET" : method, path);
    // No rule means this method is not a thing this route does. The router's own
    // 405/404 handling below is the right answer, not a capability error.
    const verdict = need ? allowed(who, need, { instance: instanceOf(path) }) : { ok: true };
    if (!verdict.ok) {
      if (verdict.status === 401) {
        return json(res, 401, { error: "a bearer token is required" });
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
