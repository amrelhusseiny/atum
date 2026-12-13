// openapi.js - one contract, two surfaces.
//
// The public /api/v1 API and the console's own /api API are one implementation
// with two doors. Their contract lives here so the served OpenAPI document, the
// generated Markdown reference and the drift check all read the same bytes.
//
//   v1Document(base)      the public API: bearer tokens
//   consoleDocument(base) the console's browser API: session cookie or Basic
//
// The memory and session-history routes are mounted on both, so their
// operations are built once by ragPaths() and historyPaths() and mounted with
// the surface's prefix. That is why the same contract cannot say two things.
//
// Every operation carries:
//   x-capability  the capability access.js requires
//   x-release     released | unreleased | mixed (see reference/feature-status.md)
// It is documentation metadata, not an authorization decision: access.js still
// decides, and this file cannot grant anything.

export const CONTRACT_VERSION = "1.0.0";

export const RELEASE = {
  RELEASED: "released",
  UNRELEASED: "unreleased",
  MIXED: "mixed",
};

export const TAGS = [
  {
    name: "Authentication and access",
    description:
      "Sign in, sign out, and ask who the caller is. Tokens and users are under Administration.",
  },
  {
    name: "Sandbox lifecycle",
    description:
      "Create, inspect, restart, duplicate, sleep, wake, upgrade and destroy a sandbox; publish its ports.",
  },
  {
    name: "Providers and secrets",
    description:
      "The provider catalog and the write-only secret store the broker injects.",
  },
  {
    name: "SSH and terminal",
    description:
      "Open a shell in a sandbox, or reach it over SSH. The browser terminal's event stream is documented separately.",
  },
  {
    name: "Backup and recovery",
    description:
      "Whole-store snapshots: export a gzipped SQLite database and import it back, merge or replace.",
  },
  {
    name: "History and memory",
    description:
      "The session archive: what every sandbox said, kept after the sandbox is gone.",
  },
  {
    name: "RAG",
    description:
      "The document memory store: put, read, search, scan and version documents.",
  },
  {
    name: "Usage and metrics",
    description: "Token, cost and session counts, live and from the archive.",
  },
  {
    name: "Administration",
    description:
      "API tokens, people and roles, the audit trail, the catalog of seeded versions.",
  },
];

const TAG = {
  AUTH: "Authentication and access",
  SANDBOX: "Sandbox lifecycle",
  SECRETS: "Providers and secrets",
  SSH: "SSH and terminal",
  BACKUP: "Backup and recovery",
  HISTORY: "History and memory",
  RAG: "RAG",
  USAGE: "Usage and metrics",
  ADMIN: "Administration",
};
for (const t of TAGS) TAG[t.name] = t.name;

const json = (schema, example) => ({
  "application/json": { schema, ...(example === undefined ? {} : { example }) },
});
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const body = (schema, example) => ({ required: true, content: json(schema, example) });
const err = (description) => ({ description, content: json(ref("Error")) });
const ok = (description = "ok") => ({ description });
const p = (name, where, schema, description, required = false) => ({
  name,
  in: where,
  required,
  schema,
  description,
});
const path = (name, description = "the instance name") =>
  p(name, "path", { type: "string" }, description, true);

// Token management is the one operation family that does not take a bearer
// token: it takes the console's own administrator credential. Listing both
// forms here keeps the operation's `security` truthful in tools that read the
// document, instead of inheriting the v1 bearer scheme.
const CONSOLE_ADMIN_SECURITY = [{ consolePassword: [] }, { consoleSession: [] }];

// Describe one operation once. Defaults are the common case: an authenticated
// call that may answer the surface's shared failures (400, 401, 403, 404, 405,
// 409, 500, 502). `errors: false` is for a probe or a login, where those do not
// apply; an operation adds 413, 429, 504 or 507 itself.
function op(summary, tag, {
  description,
  operationId,
  capability,
  capabilityNote,
  auth = "capability",
  release = RELEASE.RELEASED,
  releaseNote,
  parameters = [],
  requestBody,
  responses = {},
  security,
  deprecated,
  errors = true,
} = {}) {
  // Only the errors every authenticated route really shares. A 413 belongs to
  // an upload, a 429 to login, a 504 to a wait; those are declared where they
  // apply, rather than pasted onto everything.
  const answer = errors
    ? {
        400: err("the request is malformed"),
        401: err("no usable credential"),
        403: err("the credential may not do this"),
        404: err("no such resource"),
        405: err("this method is not served here"),
        409: err("the resource is in a conflicting state"),
        500: err("the console failed"),
        502: err("the instance or provider failed"),
        ...responses,
      }
    : { ...responses };
  if (!Object.keys(answer).some((code) => /^2\d\d$/.test(code))) {
    answer[200] = ok();
  }
  return {
    summary,
    ...(description ? { description } : {}),
    ...(operationId ? { operationId } : {}),
    tags: [tag],
    ...(security ? { security } : {}),
    ...(deprecated ? { deprecated: true } : {}),
    ...(parameters.length ? { parameters } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses: answer,
    "x-capability": capability ?? null,
    ...(capabilityNote ? { "x-capability-note": capabilityNote } : {}),
    // How the operation is authorized, stated explicitly so a null capability
    // is never read as "no check": `public` answers before the gate, `console`
    // needs the console password or an admin session, and `capability` is the
    // ordinary table lookup.
    "x-auth": auth,
    "x-release": release,
    ...(releaseNote ? { "x-release-note": releaseNote } : {}),
  };
}

// --- shared schemas --------------------------------------------------------

const tokens = {
  type: "object",
  properties: {
    input: { type: "integer" },
    output: { type: "integer" },
    reasoning: { type: "integer" },
    cache: {
      type: "object",
      properties: { read: { type: "integer" }, write: { type: "integer" } },
    },
  },
};

const instanceProperties = {
  name: { type: "string" },
  ready: { type: "boolean" },
  phase: { type: "string" },
  host: { type: "string" },
  url: { type: "string" },
  password: { type: "string", description: "the instance's own credential; only on create and duplicate" },
  sshPort: { type: ["integer", "null"] },
  nodePort: { type: ["integer", "null"] },
  opencodeVersion: { type: ["string", "null"] },
  memoryLimit: { type: ["string", "null"] },
  memoryUsed: { type: "integer", description: "the last metrics sample; 0 until the first" },
  image: { type: "string" },
  model: { type: "string", description: "the configured model, provider/model" },
  provider: { type: "string" },
  modelID: { type: "string", description: "the model part after provider/" },
  exposed: { type: "boolean", description: "deprecated alias of tunnel; the Pair tunnel, not published ports" },
  tunnel: { type: "boolean", description: "OpenCode's remote Pair tunnel" },
  published: { type: "boolean", description: "true when ports has a published app" },
  lastSession: { type: "string" },
  persistent: { type: "boolean" },
  keepsSessions: { type: "boolean" },
  keepsFiles: { type: "boolean" },
  hibernated: { type: "boolean", description: "scaled to zero; storage is kept until destroy" },
  hibernatedAt: { type: "string" },
  memoryEnabled: { type: "boolean" },
  archiveEnabled: { type: "boolean" },
  exists: { type: "boolean" },
  ports: { type: "array", items: ref("Port") },
  created: { type: "string" },
  wait: {
    type: "object",
    properties: { seconds: { type: "integer" }, timedOut: { type: "boolean" } },
  },
};

const baseSchemas = {
  Port: {
    type: "object",
    properties: {
      port: { type: "integer" },
      label: { type: "string" },
      url: { type: "string" },
      created: { type: "boolean" },
    },
  },
  Instance: {
    type: "object",
    properties: instanceProperties,
  },
  CreateInstance: {
    type: "object",
    required: ["name"],
    description:
      "`provider` and `model` are what the picker sends and what a usable instance needs; the public API checks them and answers 400 without them, while the console route passes them through and starts an instance with no model configured if they are absent.",
    properties: {
      name: { type: "string", description: "a DNS label; becomes the hostname" },
      provider: { type: "string", description: "a provider id from GET /api/models" },
      model: { type: "string", description: "a model id under that provider" },
      memory: { type: "string", default: "4Gi" },
      persistent: { type: "boolean", default: false },
      ssh: { type: "boolean", default: true },
      secrets: {
        type: "array",
        items: { type: "string" },
        description:
          "named secrets the broker may use; omit for the instance's provider key plus all named secrets, or list names to narrow the grant",
      },
      password: { type: "string" },
      memoryEnabled: { type: "boolean" },
      archive: { type: "boolean", default: true },
      waitSeconds: { type: "integer", default: 0, minimum: 0, maximum: 30 },
    },
  },
  Prompt: {
    type: "object",
    required: ["text"],
    properties: {
      text: { type: "string" },
      provider: { type: "string" },
      model: { type: "string" },
      agent: { type: "string", enum: ["build", "plan"], default: "build" },
      session: { type: "string", description: "continue an existing session instead of making one" },
      wait: { type: "boolean", default: false },
      timeoutSeconds: { type: "integer", default: 600 },
      format: { type: "object", description: "structured output: {type:'json_schema', schema}" },
    },
  },
  PromptResult: {
    type: "object",
    properties: {
      session: { type: "string" },
      status: { type: "string", enum: ["running", "completed", "timeout", "error"] },
      output: { type: "string" },
      structured: { type: ["object", "null"] },
      instance: { type: "string" },
      provider: { type: "string" },
      model: { type: "string" },
      agent: { type: "string", enum: ["build", "plan"] },
      finish: { type: ["string", "null"] },
      error: { type: "string" },
      tokens: { ...tokens, type: ["object", "null"] },
      cost: { type: ["number", "null"] },
      elapsedMs: { type: "integer" },
    },
  },
  Messages: {
    type: "object",
    properties: {
      session: { type: "string", description: "the resolved session id" },
      data: { type: "array", items: { type: "object" } },
      total: { type: "integer" },
      nextCursor: { type: ["integer", "null"] },
    },
  },
  Document: {
    type: "object",
    properties: {
      id: { type: "string" },
      title: { type: "string" },
      tags: { type: "array", items: { type: "string" } },
      source: { type: "string" },
      scope: { type: "string" },
      version: { type: "integer" },
      text: { type: "string" },
      dimensions: { type: "integer" },
      created: { type: "string" },
      updated: { type: "string" },
      versions: {
        type: "array",
        items: {
          type: "object",
          properties: { version: { type: "integer" }, written: { type: "string" } },
        },
      },
    },
  },
  DocumentSummary: {
    type: "object",
    properties: {
      id: { type: "string" },
      title: { type: "string" },
      tags: { type: "array", items: { type: "string" } },
      source: { type: "string" },
      scope: { type: "string" },
      version: { type: "integer" },
      dimensions: { type: "integer" },
      updated: { type: "string" },
    },
  },
  Rejected: {
    type: "object",
    properties: {
      code: { type: "string" },
      message: { type: "string" },
      hint: { type: "string" },
    },
  },
  SearchResult: {
    type: "object",
    properties: {
      id: { type: "string" },
      title: { type: "string" },
      tags: { type: "array", items: { type: "string" } },
      source: { type: "string" },
      scope: { type: "string" },
      version: { type: "integer" },
      score: { type: ["number", "null"] },
      scoreKind: { type: "string", enum: ["cosine", "literal", "rrf", "exact"] },
      exact: { type: "boolean" },
      matches: { type: "array", items: { type: "object" } },
      snippet: { type: "string" },
      offsets: { type: "array", items: { type: "integer" } },
    },
  },
  Session: {
    type: "object",
    properties: {
      id: { type: "string" },
      title: { type: "string" },
      agent: { type: "string" },
      created: { type: "string" },
      updated: { type: "string" },
      messages: { type: "integer" },
      cost: { type: "number" },
      tokensIn: { type: "integer" },
      tokensOut: { type: "integer" },
      synced: { type: "string" },
      sourceDeleted: { type: "boolean" },
    },
  },
  TranscriptMessage: {
    type: "object",
    properties: {
      id: { type: "string" },
      type: { type: "string" },
      time: { type: "string" },
      text: { type: "string" },
      raw: { description: "the exact payload, only with raw=1" },
    },
  },
  Usage: {
    type: "object",
    properties: {
      at: { type: "string" },
      range: {
        type: "object",
        properties: {
          since: { type: "string" },
          until: { type: "string" },
          all: { type: "boolean" },
        },
      },
      partial: { type: "boolean" },
      totals: {
        type: "object",
        properties: {
          instances: { type: "integer" },
          sessions: { type: "integer" },
          prompts: { type: "integer" },
          steps: { type: "integer" },
          tokens,
          cost: { type: "number" },
          tools: {
            type: "object",
            properties: {
              calls: { type: "integer" },
              succeeded: { type: "integer" },
              failed: { type: "integer" },
              unfinished: { type: "integer" },
            },
          },
          models: {
            type: "array",
            items: {
              type: "object",
              properties: {
                provider: { type: "string" },
                id: { type: "string" },
                steps: { type: "integer" },
                tokens,
                cost: { type: "number" },
                instances: { type: "integer" },
              },
            },
          },
        },
      },
      instances: { type: "array", items: { type: "object" } },
      series: {
        type: "array",
        items: {
          type: "object",
          properties: {
            date: { type: "string" },
            cost: { type: "number" },
            tokens: {
              type: "object",
              properties: { input: { type: "integer" }, output: { type: "integer" } },
            },
            sessions: { type: "integer" },
          },
        },
      },
    },
  },
  ModelCatalog: {
    type: "object",
    properties: {
      providers: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            name: { type: "string" },
            total: { type: "integer" },
            truncated: { type: "boolean" },
            models: { type: "array", items: { type: "string" } },
          },
        },
      },
      agents: { type: "array", items: { type: "string" } },
      query: { type: "string" },
      limit: { type: "integer" },
    },
  },
  Me: {
    type: "object",
    properties: {
      name: { type: "string" },
      role: { type: "string" },
      via: { type: "string" },
      instances: { type: "array", items: { type: "string" } },
      capabilities: { type: "array", items: { type: "string" } },
      breakGlass: { type: "boolean" },
    },
  },
  Token: {
    type: "object",
    properties: {
      name: { type: "string" },
      scopes: { type: "array", items: { type: "string", enum: ["read", "write"] } },
      role: { type: "string" },
      owner: { type: "string" },
      instances: { type: "array", items: { type: "string" } },
      created: { type: "string" },
      expires: { type: "string" },
      lastUsed: { type: "string" },
      token: { type: "string", description: "shown once, on create" },
      note: { type: "string" },
      revoked: { type: "boolean" },
    },
  },
  User: {
    type: "object",
    properties: {
      name: { type: "string" },
      role: { type: "string" },
      created: { type: "string" },
      disabled: { type: "boolean" },
      capabilities: { type: "array", items: { type: "string" } },
    },
  },
  Secret: {
    type: "object",
    properties: {
      name: { type: "string" },
      hosts: { type: "array", items: { type: "string" } },
      header: { type: ["string", "null"] },
      prefix: { type: ["string", "null"] },
      description: { type: "string" },
      provider: { type: ["string", "null"] },
      value: { type: "string", description: "write-only; never returned" },
      deleted: { type: "boolean" },
    },
  },
  Provider: {
    type: "object",
    properties: {
      id: { type: "string" },
      label: { type: "string" },
      secret: { type: "string" },
      baseURL: { type: "string" },
      header: { type: "string" },
      prefix: { type: "string" },
      models: { type: "array", items: { type: "string" } },
      package: { type: "string" },
      inherit: { type: "boolean" },
      routes: { type: "object" },
      modelsAt: { type: "string" },
      hasKey: { type: "boolean" },
    },
  },
  PairState: {
    type: "object",
    properties: {
      exposed: { type: "boolean" },
      state: { type: "string", enum: ["off", "starting", "ready"] },
      url: { type: "string" },
      output: { type: "string" },
    },
  },
  TerminalSession: {
    type: "object",
    properties: {
      session: { type: "string" },
      ptyID: { type: "string" },
      title: { type: "string" },
    },
  },
  SshCertificate: {
    type: "object",
    properties: {
      user: { type: "string" },
      host: { type: "string" },
      port: { type: "integer" },
      privateKey: { type: "string" },
      certificate: { type: "string" },
      expires: { type: "string" },
    },
  },
  VersionInfo: {
    type: "object",
    properties: {
      versions: { type: "array", items: { type: "string" } },
      newest: { type: ["string", "null"] },
      inUse: { type: "object", additionalProperties: { type: "integer" } },
    },
  },
  AuditRecord: {
    type: "object",
    properties: {
      at: { type: "string" },
      action: { type: "string" },
      detail: { type: "string" },
      actor: { type: "string" },
      target: { type: "string" },
      status: { type: "string" },
      via: { type: "string" },
    },
  },
};

export const SHARED_SCHEMAS = baseSchemas;

// Two error shapes, one per door. The public API wraps the message in an
// envelope with a hint; the console's own pages get a flat string because that
// is what they render.
const v1Error = {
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
};

const consoleError = {
  type: "object",
  required: ["error"],
  properties: {
    error: { type: "string" },
    role: { type: "string" },
    capability: { type: "string" },
  },
};

function components(surface) {
  return {
    securitySchemes:
      surface === "v1"
        ? {
            bearerAuth: {
              type: "http",
              scheme: "bearer",
              description: "an API token minted by the console; `oc_...`",
            },
            // Used only by /api/v1/tokens*; those operations override the
            // document's bearer scheme explicitly.
            consolePassword: {
              type: "http",
              scheme: "basic",
              description:
                "the console's break-glass user and password (CONSOLE_USER / CONSOLE_PASSWORD)",
            },
            consoleSession: {
              type: "apiKey",
              in: "cookie",
              name: "oc_session",
              description: "a signed-in admin's session cookie",
            },
          }
        : {
            sessionCookie: {
              type: "apiKey",
              in: "cookie",
              name: "oc_session",
              description: "the cookie POST /api/login sets",
            },
            basicAuth: {
              type: "http",
              scheme: "basic",
              description: "any console user's name and password",
            },
          },
    schemas: {
      ...baseSchemas,
      Error: surface === "v1" ? v1Error : consoleError,
    },
  };
}

// --- memory routes, mounted on both surfaces -------------------------------

function ragPaths(prefix) {
  return {
    [`${prefix}/status`]: {
      get: op("What is in memory, and whether embeddings work", TAG.RAG, {
        operationId: "ragStatus",
        capability: "rag:read",
        release: RELEASE.UNRELEASED,
        responses: { 200: { description: "counts, model, dimensions and embedding status", content: json({ type: "object" }) } },
      }),
    },
    [`${prefix}/documents`]: {
      get: op("List documents in memory, newest first", TAG.RAG, {
        operationId: "ragListDocuments",
        capability: "rag:read",
        release: RELEASE.UNRELEASED,
        parameters: [
          p("tag", "query", { type: "string" }, "only documents carrying this tag"),
          p("scope", "query", { type: "string" }, "only this namespace, or * for all; omit for all"),
          p("limit", "query", { type: "integer", default: 50, minimum: 1, maximum: 200 }, "documents in this page"),
          p("offset", "query", { type: "integer", default: 0, minimum: 0 }, "documents to skip"),
        ],
        responses: {
          200: {
            description: "a page of document summaries",
            content: json({
              type: "object",
              properties: {
                documents: { type: "array", items: ref("DocumentSummary") },
                count: { type: "integer" },
                scope: { type: "string" },
              },
            }),
          },
        },
      }),
    },
    [`${prefix}/documents/batch`]: {
      post: op("Read up to 50 documents in one call", TAG.RAG, {
        operationId: "ragBatchDocuments",
        capability: "rag:read",
        release: RELEASE.UNRELEASED,
        description:
          "Returns the documents in the order the ids were given, plus `missing` for ids that do not exist.",
        requestBody: body(
          {
            type: "object",
            required: ["ids"],
            properties: {
              ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 50 },
            },
          },
          { ids: ["deploy-notes", "on-call"] },
        ),
        responses: {
          200: {
            description: "the documents that exist, and the ids that do not",
            content: json({
              type: "object",
              properties: {
                documents: { type: "array", items: ref("Document") },
                missing: { type: "array", items: { type: "string" } },
                count: { type: "integer" },
              },
            }),
          },
          413: err("more than 50 ids were requested"),
        },
      }),
    },
    [`${prefix}/scan`]: {
      post: op("Find every literal occurrence of a term", TAG.RAG, {
        operationId: "ragScan",
        capability: "rag:read",
        release: RELEASE.UNRELEASED,
        description:
          "A substring scan, not a vector search: exact identifiers, versions and paths are found with offsets and snippets. No embedding request is made.",
        requestBody: body(
          {
            type: "object",
            required: ["term"],
            properties: {
              term: { type: "string" },
              tags: { type: "array", items: { type: "string" } },
              anyTag: { type: "boolean", default: true },
              scope: { type: "string" },
              caseSensitive: { type: "boolean", default: false },
              context: { type: "integer", minimum: 0, maximum: 400, default: 80 },
              limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
            },
          },
          { term: "OPENCODE_VERSION", tags: ["ops"], limit: 10 },
        ),
        responses: {
          200: {
            description: "matches with offsets and snippets",
            content: json({
              type: "object",
              properties: {
                term: { type: "string" },
                scope: { type: "string" },
                scoreKind: { type: "string", enum: ["literal"] },
                results: { type: "array", items: ref("SearchResult") },
                matches: { type: "integer" },
                truncated: { type: "boolean" },
              },
            }),
          },
        },
      }),
    },
    [`${prefix}/search`]: {
      post: op("Search memory by meaning, literal text, or both", TAG.RAG, {
        operationId: "ragSearch",
        capability: "rag:read",
        release: RELEASE.UNRELEASED,
        description:
          "`semantic` ranks by cosine similarity; `literal` scans for the exact substring; `hybrid` fuses exact id/title, literal and semantic results with reciprocal-rank fusion. Scores are not probabilities and are not comparable across modes: every result carries `scoreKind`, and the response carries `margin` and `weak` instead of an invented calibration. The whole document is not returned; GET it for that.",
        requestBody: body(
          {
            type: "object",
            required: ["query"],
            properties: {
              query: { type: "string" },
              mode: { type: "string", enum: ["semantic", "literal", "hybrid"], default: "hybrid" },
              limit: { type: "integer", minimum: 1, maximum: 50, default: 8 },
              tags: { type: "array", items: { type: "string" } },
              anyTag: { type: "boolean", description: "false requires every tag; the default matches any" },
              minScore: { type: "number", minimum: 0, maximum: 1 },
              minMargin: { type: "number" },
              scope: { type: "string" },
              caseSensitive: { type: "boolean" },
            },
          },
          { query: "how do I deploy", mode: "hybrid", limit: 5 },
        ),
        responses: {
          200: {
            description: "results, plus the margin between the top two",
            content: json({
              type: "object",
              properties: {
                query: { type: "string" },
                mode: { type: "string" },
                scope: { type: "string" },
                scoreKind: { type: "string", enum: ["cosine", "literal", "rrf"] },
                results: { type: "array", items: ref("SearchResult") },
                matches: { type: "integer" },
                truncated: { type: "boolean" },
                margin: { type: ["number", "null"] },
                weak: { type: "boolean" },
                weakReason: { type: "string" },
              },
            }),
          },
        },
      }),
    },
    [`${prefix}/documents/{id}`]: {
      get: op("Read a document with its text, scope and version list", TAG.RAG, {
        operationId: "ragGetDocument",
        capability: "rag:read",
        release: RELEASE.UNRELEASED,
        parameters: [
          path("id", "the document id"),
          p("scope", "query", { type: "string" }, "require this namespace"),
        ],
        responses: { 200: { description: "the document", content: json(ref("Document")) } },
      }),
      put: op("Store or replace a document", TAG.RAG, {
        operationId: "ragPutDocument",
        capability: "rag:write",
        release: RELEASE.UNRELEASED,
        description:
          "Chunks and embeds the text. Only the chunks whose text changed are re-embedded, and the previous version is archived under the number it held. `ifVersion` is optimistic concurrency: 0 creates only when absent, N replaces only version N. A scope is the document's namespace; an existing document keeps it. The result may include `similarTo`, a warning about near-identical documents in the same scope - they are never merged.",
        parameters: [path("id", "the document id")],
        requestBody: body(
          {
            type: "object",
            required: ["text"],
            properties: {
              text: { type: "string", description: "256 KiB maximum" },
              title: { type: "string" },
              tags: { type: "array", items: { type: "string" } },
              source: { type: "string" },
              scope: { type: "string", description: "namespace; defaults to shared for a new document" },
              ifVersion: { type: "integer", minimum: 0 },
            },
          },
          {
            text: "Deploy with make deploy; it rolls the pod and waits.",
            title: "Deploying",
            tags: ["docs", "ops"],
            source: "handbook",
            scope: "team-a",
            ifVersion: 1,
          },
        ),
        responses: {
          200: {
            description: "the version that now exists",
            content: json({
              type: "object",
              properties: {
                id: { type: "string" },
                scope: { type: "string" },
                version: { type: "integer" },
                archived: { type: "integer" },
                chunks: { type: "integer" },
                embedded: { type: "integer" },
                unchanged: { type: "boolean" },
                similarTo: { type: "array", items: { type: "object" } },
              },
            }),
          },
          413: err("the text is larger than 256 KiB"),
        },
      }),
      delete: op("Delete a document and its versions", TAG.RAG, {
        operationId: "ragDeleteDocument",
        capability: "rag:delete",
        release: RELEASE.UNRELEASED,
        description: "Permanent. Requires the operator role or above: an agent may write, not erase.",
        parameters: [path("id", "the document id")],
        responses: {
          200: {
            description: "deleted",
            content: json({
              type: "object",
              properties: { id: { type: "string" }, deleted: { type: "boolean" } },
            }),
          },
        },
      }),
    },
    [`${prefix}/documents/{id}/versions/{version}`]: {
      get: op("Read an archived version, or the current one", TAG.RAG, {        operationId: "ragGetVersion",
        capability: "rag:read",
        release: RELEASE.UNRELEASED,
        description:
          "An archived copy is any number below the current version. Requesting the current number returns the live text with `current: true`.",
        parameters: [
          path("id", "the document id"),
          p("version", "path", { type: "integer" }, "the version number", true),
          p("scope", "query", { type: "string" }, "require this namespace"),
        ],
        responses: {
          200: {
            description: "the version",
            content: json({
              type: "object",
              properties: {
                id: { type: "string" },
                scope: { type: "string" },
                version: { type: "integer" },
                text: { type: "string" },
                current: { type: "boolean" },
                written: { type: "string" },
              },
            }),
          },
        },
      }),
    },
    [`${prefix}/export`]: {
      get: op("Download a consistent snapshot of memory", TAG.BACKUP, {
        operationId: "ragExport",
        capability: "backup:read",
        release: RELEASE.UNRELEASED,
        description:
          "A gzipped SQLite database made with VACUUM INTO while the store is open. Its meta table records the embedding provider, model and dimensions, so an import can refuse vectors it cannot compare. Admin only.",
        responses: {
          200: {
            description: "a .db.gz attachment",
            content: { "application/gzip": { schema: { type: "string", format: "binary" } } },
          },
        },
      }),
    },
    [`${prefix}/import`]: {
      post: op("Merge or replace memory from a snapshot", TAG.BACKUP, {
        operationId: "ragImport",
        capability: "backup:write",
        release: RELEASE.UNRELEASED,
        description:
          "Admin only. SQLite integrity, the schema version and the tables are checked. Vectors are refused when the backup's provider, model or dimensions differ from this console's, unless `allowModelMismatch=1` (the text is valid, the vectors are not comparable). `merge` adds missing ids; `replace` lets the backup win for the ids it contains; neither deletes a document the backup never mentioned.",
        parameters: [
          p("mode", "query", { type: "string", enum: ["merge", "replace"], default: "merge" }, "how to combine"),
          p("allowModelMismatch", "query", { type: "string", enum: ["1"] }, "accept vectors from another model, for their text only"),
        ],
        requestBody: {
          required: true,
          content: {
            "application/gzip": { schema: { type: "string", format: "binary" } },
            "application/vnd.sqlite3": { schema: { type: "string", format: "binary" } },
          },
        },
        responses: {
          200: { description: "what was imported", content: json({ type: "object" }) },
          413: err("the upload is larger than the import limit"),
          507: err("the console ran out of temporary space for the upload"),
        },
      }),
    },
  };
}

// --- archive routes, mounted on both surfaces ------------------------------

function historyPaths(prefix) {
  return {
    [`${prefix}/status`]: {
      get: op("How much the session archive holds and how fresh it is", TAG.HISTORY, {
        operationId: "historyStatus",
        capability: "history:read",
        release: RELEASE.UNRELEASED,
        responses: {
          200: {
            description: "counts, size and the sync engine's view",
            content: json({ type: "object" }),
          },
        },
      }),
    },
    [`${prefix}/sync`]: {
      post: op("Copy sessions from every running instance now", TAG.HISTORY, {
        operationId: "historySync",
        capability: "history:write",
        release: RELEASE.UNRELEASED,
        description:
          "Talks to every running instance once. An empty body syncs all of them; `{name}` syncs one. The engine also keeps itself current on its own - this is the operator's nudge.",
        requestBody: {
          required: false,
          content: json({
            type: "object",
            properties: { name: { type: "string" } },
          }),
        },
        responses: { 200: { description: "what synced", content: json({ type: "object" }) } },
      }),
    },
    [`${prefix}/instances`]: {
      get: op("Every instance the archive remembers, with what it holds", TAG.HISTORY, {
        operationId: "historyInstances",
        capability: "history:read",
        release: RELEASE.UNRELEASED,
        description:
          "Destroyed instances are first-class: the archive exists to answer what a gone sandbox did. Ordered live first, then by last activity.",
        responses: {
          200: {
            description: "the instances",
            content: json({
              type: "object",
              properties: {
                instances: { type: "array", items: { type: "object" } },
                count: { type: "integer" },
              },
            }),
          },
        },
      }),
    },
    [`${prefix}/search`]: {
      get: op("Full-text search across every archived transcript", TAG.HISTORY, {
        operationId: "historySearch",
        capability: "history:read",
        release: RELEASE.UNRELEASED,
        description:
          "FTS5 over the archived messages, quoted and prefix-matched. Returns a snippet with the matched words between `[` and `]`, the instance and session, and whether the instance is gone.",
        parameters: [
          p("q", "query", { type: "string" }, "what to look for", true),
          p("instance", "query", { type: "string" }, "only this instance"),
          p("since", "query", { type: "string" }, "inclusive start (midnight UTC for a bare date)"),
          p("until", "query", { type: "string" }, "exclusive end (midnight UTC for a bare date)"),
          p("limit", "query", { type: "integer", default: 20, minimum: 1, maximum: 100 }, "results in this page"),
          p("offset", "query", { type: "integer", default: 0, minimum: 0 }, "results to skip"),
        ],
        responses: {
          200: {
            description: "matches with the window that was applied",
            content: json({
              type: "object",
              properties: {
                query: { type: "string" },
                total: { type: "integer" },
                results: { type: "array", items: { type: "object" } },
                range: { type: "object" },
              },
            }),
          },
        },
      }),
    },
    [`${prefix}/instances/{name}/sessions`]: {
      get: op("One instance's sessions, live ones first", TAG.HISTORY, {
        operationId: "historySessions",
        capability: "history:read",
        release: RELEASE.UNRELEASED,
        parameters: [
          path("name"),
          p("limit", "query", { type: "integer", default: 50, minimum: 1, maximum: 200 }, "sessions in this page"),
          p("offset", "query", { type: "integer", default: 0, minimum: 0 }, "sessions to skip"),
        ],
        responses: {
          200: {
            description: "the sessions",
            content: json({
              type: "object",
              properties: {
                instance: { type: "string" },
                sessions: { type: "array", items: ref("Session") },
                count: { type: "integer" },
              },
            }),
          },
        },
      }),
    },
    [`${prefix}/instances/{name}/sessions/{id}`]: {
      get: op("One archived session's metadata", TAG.HISTORY, {
        operationId: "historySession",
        capability: "history:read",
        release: RELEASE.UNRELEASED,
        parameters: [path("name"), path("id", "the session id")],
        responses: {
          200: {
            description: "the session and whether its source is gone",
            content: json({
              type: "object",
              properties: {
                instance: { type: "string" },
                session: ref("Session"),
              },
            }),
          },
        },
      }),
    },
    [`${prefix}/instances/{name}/sessions/{id}/messages`]: {
      get: op("A session's transcript from the archive, oldest first", TAG.HISTORY, {
        operationId: "historyMessages",
        capability: "history:read",
        release: RELEASE.UNRELEASED,
        description:
          "Kept even after the instance that produced it was destroyed. `raw=1` includes the exact payload the instance sent.",
        parameters: [
          path("name"),
          path("id", "the session id"),
          p("limit", "query", { type: "integer", default: 50, minimum: 1, maximum: 200 }, "messages in this page"),
          p("cursor", "query", { type: "integer", default: 0, minimum: 0 }, "start index; use nextCursor from the previous page"),
          p("raw", "query", { type: "string", enum: ["0", "1"] }, "include the exact payload"),
        ],
        responses: {
          200: {
            description: "a page of messages",
            content: json({
              type: "object",
              properties: {
                instance: { type: "string" },
                session: { type: "string" },
                data: { type: "array", items: ref("TranscriptMessage") },
                total: { type: "integer" },
                nextCursor: { type: ["integer", "null"] },
              },
            }),
          },
        },
      }),
    },
    [`${prefix}/instances/{name}/sessions/{id}/export`]: {
      get: op("A transcript as a downloadable file", TAG.HISTORY, {
        operationId: "historyExportSession",
        capability: "history:read",
        release: RELEASE.UNRELEASED,
        description:
          "Markdown by default, for a person or a fresh agent; `format=json` for a tool, with `raw=1` adding the exact payload. Refused only when the session is not in the archive.",
        parameters: [
          path("name"),
          path("id", "the session id"),
          p("format", "query", { type: "string", enum: ["md", "json"], default: "md" }, "the file format"),
          p("raw", "query", { type: "string", enum: ["0", "1"] }, "include the exact payload (JSON only)"),
        ],
        responses: {
          200: {
            description: "the file",
            content: {
              "text/markdown": { schema: { type: "string" } },
              "application/json": { schema: { type: "object" } },
            },
          },
        },
      }),
    },
    [`${prefix}/export`]: {
      get: op("Download the whole session archive", TAG.BACKUP, {
        operationId: "historyExport",
        capability: "backup:read",
        release: RELEASE.UNRELEASED,
        description:
          "A gzipped SQLite snapshot (VACUUM INTO) of instances, sessions and messages, schema version included. Admin only.",
        responses: {
          200: {
            description: "a .db.gz attachment",
            content: { "application/gzip": { schema: { type: "string", format: "binary" } } },
          },
        },
      }),
    },
    [`${prefix}/import`]: {
      post: op("Merge or replace the session archive", TAG.BACKUP, {
        operationId: "historyImport",
        capability: "backup:write",
        release: RELEASE.UNRELEASED,
        description:
          "Admin only. The schema version is checked (an older backup is migrated, a newer one is refused). `merge` keeps local rows and adds missing ids; `replace` lets the backup win for the ids it contains. `sync_state` is not copied.",
        parameters: [
          p("mode", "query", { type: "string", enum: ["merge", "replace"], default: "merge" }, "how to combine"),
        ],
        requestBody: {
          required: true,
          content: {
            "application/gzip": { schema: { type: "string", format: "binary" } },
            "application/vnd.sqlite3": { schema: { type: "string", format: "binary" } },
          },
        },
        responses: {
          200: { description: "what was imported", content: json({ type: "object" }) },
          413: err("the upload is larger than the import limit"),
          507: err("the console ran out of temporary space for the upload"),
        },
      }),
    },
  };
}

// --- the public v1 document ------------------------------------------------

export function v1Document(base) {
  return {
    openapi: "3.1.0",
    info: {
      title: "OpenCode Sandbox public API",
      version: CONTRACT_VERSION,
      description:
        "The stable HTTP contract for the console, authenticated with an API token. Every operation says how it is authorized in `x-auth`: `capability` (the `x-capability` name enforced by `access.js`), `public` (answered before the gate), or `console` (the console password or an admin session, then the capability). Operations marked `x-release: unreleased` are implemented on `main` but not in the tagged release.",
    },
    servers: [{ url: base }],
    tags: TAGS,
    security: [{ bearerAuth: [] }],
    components: components("v1"),
    paths: {
      "/api/v1/health": {
        get: op("Liveness; no credential", TAG.ADMIN, {
          operationId: "health",
          capability: null,
          auth: "public",
          security: [],
          errors: false,
          responses: {
            200: {
              description: "the process is up",
              content: json({
                type: "object",
                properties: { ok: { type: "boolean" }, version: { type: "string" } },
              }),
            },
          },
        }),
      },
      "/api/v1/openapi.json": {
        get: op("This document", TAG.ADMIN, {
          operationId: "openapi",
          capability: null,
          auth: "public",
          security: [],
          errors: false,
          responses: { 200: { description: "the OpenAPI document", content: json({ type: "object" }) } },
        }),
      },
      "/api/v1": {
        get: op("A readable index of the public API", TAG.ADMIN, {
          operationId: "apiIndex",
          capability: null,
          auth: "public",
          security: [],
          errors: false,
          description:
            "The canonical discovery path. `/api/v1/` is accepted as an alias and answers exactly the same thing with the same open policy; clients should use this form.",
          responses: {
            200: {
              description: "an HTML index",
              content: { "text/html": { schema: { type: "string" } } },
            },
          },
        }),
      },
      "/api/v1/models": {
        get: op("Providers with a key on file, their models, and the agent modes", TAG.SANDBOX, {
          operationId: "models",
          capability: "instances:read",
          parameters: [
            p("query", "query", { type: "string" }, "filter provider names and model ids"),
            p("provider", "query", { type: "string" }, "one provider id"),
            p("limit", "query", { type: "integer", default: 50, minimum: 1, maximum: 200 }, "models per provider"),
          ],
          responses: { 200: { description: "the catalog", content: json(ref("ModelCatalog")) } },
        }),
      },
      "/api/v1/versions": {
        get: op("The OpenCode versions seeded on this node, and what runs each", TAG.ADMIN, {
          operationId: "versions",
          capability: "instances:read",
          description:
            "The same result as the console's `GET /api/versions`: the seeded versions oldest first, the newest, and how many instances run each. Pass one of `versions` to an upgrade; a version that is not in this list cannot start.",
          responses: { 200: { description: "the versions", content: json(ref("VersionInfo")) } },
        }),
      },
      "/api/v1/me": {
        get: op("Who this token is: its name, role, allowlist and capabilities", TAG.AUTH, {
          operationId: "me",
          capability: "authenticated",
          release: RELEASE.UNRELEASED,
          description:
            "The same role table the console enforces. A client uses it to show only what it may do; the server still checks every call.",
          responses: { 200: { description: "the actor", content: json(ref("Me")) } },
        }),
      },
      "/api/v1/audit": {
        get: op("The audit trail", TAG.ADMIN, {
          operationId: "audit",
          capability: "usage:read",
          responses: {
            200: {
              description: "the trail",
              content: json({
                type: "object",
                properties: {
                  events: { type: "array", items: { type: "string" } },
                  records: { type: "array", items: ref("AuditRecord") },
                },
              }),
            },
          },
        }),
      },
      "/api/v1/tokens": {
        get: op("The tokens, without their values (console password only)", TAG.ADMIN, {
          operationId: "listTokens",
          capability: "tokens:manage",
          auth: "console",
          security: CONSOLE_ADMIN_SECURITY,
          description: "Requires the console password (or an admin session), not a token: a token cannot mint a token.",
          responses: {
            200: {
              description: "the tokens",
              content: json({ type: "array", items: ref("Token") }),
            },
          },
        }),
        post: op("Make a token; it is shown once (console password only)", TAG.ADMIN, {
          operationId: "createToken",
          capability: "tokens:manage",
          auth: "console",
          security: CONSOLE_ADMIN_SECURITY,
          requestBody: body(
            {
              type: "object",
              required: ["name"],
              properties: {
                name: { type: "string", description: "2-40 lowercase letters, digits or dashes" },
                scopes: { type: "array", items: { type: "string", enum: ["read", "write"] } },
                ttlSeconds: { type: "integer", minimum: 0, maximum: 2592000 },
              },
            },
            { name: "ci", scopes: ["read", "write"], ttlSeconds: 86400 },
          ),
          responses: {
            201: { description: "created; the value is in this answer only", content: json(ref("Token")) },
          },
        }),
      },
      "/api/v1/tokens/{name}": {
        get: op("One token's name, scopes and expiry (console password only)", TAG.ADMIN, {
          operationId: "getToken",
          capability: "tokens:manage",
          auth: "console",
          security: CONSOLE_ADMIN_SECURITY,
          parameters: [path("name", "the token name")],
          responses: { 200: { description: "the token metadata", content: json(ref("Token")) } },
        }),
        delete: op("Revoke a token (console password only)", TAG.ADMIN, {
          operationId: "revokeToken",
          capability: "tokens:manage",
          auth: "console",
          security: CONSOLE_ADMIN_SECURITY,
          parameters: [path("name", "the token name")],
          responses: { 200: { description: "revoked", content: json(ref("Token")) } },
        }),
      },
      "/api/v1/instances": {
        get: op("List instances", TAG.SANDBOX, {
          operationId: "listInstances",
          capability: "instances:read",
          parameters: [
            p("view", "query", { type: "string", enum: ["summary", "full"] }, "summary (default) or the full record"),
            p("query", "query", { type: "string" }, "filter by name, host, model, provider or last session"),
          ],
          responses: {
            200: {
              description: "the instances",
              headers: {
                ETag: { description: "a validator for the list", schema: { type: "string" } },
                "Cache-Control": { schema: { type: "string" } },
              },
              content: json({ type: "array", items: ref("Instance") }),
            },
            304: { description: "the list has not changed" },
          },
        }),
        post: op("Create an instance", TAG.SANDBOX, {
          operationId: "createInstance",
          capability: "instances:write",
          requestBody: body(
            {
              allOf: [
                ref("CreateInstance"),
                { type: "object", required: ["provider", "model"] },
              ],
            },
            {
              name: "demo",
              provider: "commandcode",
              model: "deepseek/deepseek-v4-flash",
              memory: "2Gi",
              persistent: true,
              waitSeconds: 10,
            },
          ),
          responses: {
            201: {
              description: "created",
              headers: { Location: { schema: { type: "string" } } },
              content: json(ref("Instance")),
            },
            504: err("the wait for a ready replica timed out"),
          },
        }),
      },
      "/api/v1/instances/{name}": {
        get: op("One instance; optionally wait for it to be ready", TAG.SANDBOX, {
          operationId: "getInstance",
          capability: "instances:read",
          parameters: [
            path("name"),
            p("wait", "query", { type: "integer", default: 0, minimum: 0, maximum: 30 }, "seconds to wait for a ready replica"),
          ],
          responses: {
            200: { description: "the instance", content: json(ref("Instance")) },
            504: err("the wait for a ready replica timed out"),
          },
        }),
        delete: op("Destroy it, and everything it owns", TAG.SANDBOX, {
          operationId: "destroyInstance",
          capability: "instances:write",
          parameters: [path("name")],
          responses: { 200: { description: "destroyed", content: json({ type: "object" }) } },
        }),
      },
      "/api/v1/instances/{name}/prompt": {
        post: op("Run a prompt, optionally waiting for the answer", TAG.SANDBOX, {
          operationId: "prompt",
          capability: "instances:prompt",
          parameters: [path("name")],
          requestBody: body(ref("Prompt"), {
            text: "Summarise README.md",
            provider: "commandcode",
            model: "deepseek/deepseek-v4-flash",
            agent: "plan",
            wait: true,
          }),
          responses: {
            200: { description: "the completed answer", content: json(ref("PromptResult")) },
            202: {
              description: "accepted; the answer is still running",
              headers: { Location: { schema: { type: "string" } } },
              content: json(ref("PromptResult")),
            },
            504: err("the wait for the answer timed out; the session keeps running"),
          },
        }),
      },
      "/api/v1/instances/{name}/messages": {
        get: op("One page of a session's transcript, oldest first", TAG.SANDBOX, {
          operationId: "messages",
          capability: "instances:read",
          parameters: [
            path("name"),
            p("session", "query", { type: "string" }, "omit to use the newest session"),
            p("limit", "query", { type: "integer", default: 50, minimum: 1, maximum: 200 }, "messages in this page"),
            p("cursor", "query", { type: "integer", default: 0, minimum: 0 }, "start index; use nextCursor from the previous page"),
          ],
          responses: { 200: { description: "a page, with the resolved session", content: json(ref("Messages")) } },
        }),
      },
      "/api/v1/instances/{name}/logs": {
        get: op("The container's log, from a cursor", TAG.SANDBOX, {
          operationId: "logs",
          capability: "instances:read",
          parameters: [
            path("name"),
            p("tail", "query", { type: "integer", default: 200, minimum: 1, maximum: 2000 }, "lines from the end"),
          ],
          responses: {
            200: {
              description: "the log",
              content: json({
                type: "object",
                properties: { name: { type: "string" }, lines: { type: "array", items: { type: "string" } }, cursor: { type: "string" } },
              }),
            },
          },
        }),
      },
      "/api/v1/instances/{name}/files": {
        get: op("List a directory in the workspace", TAG.SANDBOX, {
          operationId: "files",
          capability: "instances:files",
          parameters: [
            path("name"),
            p("path", "query", { type: "string", default: "" }, "a directory relative to /workspace"),
          ],
          responses: {
            200: {
              description: "the entries",
              content: json({
                type: "object",
                properties: {
                  path: { type: "string" },
                  entries: { type: "array", items: { type: "object" } },
                },
              }),
            },
          },
        }),
      },
      "/api/v1/instances/{name}/usage": {
        get: op("One instance's tokens, cost, steps, tool calls and per-model split", TAG.USAGE, {
          operationId: "instanceUsage",
          capability: "usage:read",
          release: RELEASE.MIXED,
          releaseNote:
            "the route is released and reads live usage from the instance; a destroyed instance's archived spend is not included",
          parameters: [path("name")],
          responses: { 200: { description: "the numbers", content: json({ type: "object" }) } },
        }),
      },
      "/api/v1/instances/{name}/hibernate": {
        post: op("Scale the pod to zero, keeping every volume", TAG.SANDBOX, {
          operationId: "hibernateInstance",
          capability: "instances:write",
          description:
            "RAM is released and the Deployment stays. Only an instance whose workspace and session history are claims can sleep; anything still in the pod is refused with 409. The PVCs, secrets, service, ingress and node ports are kept until the instance is destroyed.",
          parameters: [path("name")],
          responses: {
            200: { description: "asleep", content: json({ type: "object" }) },
            409: err("the instance has emptyDir storage"),
          },
        }),
      },
      "/api/v1/instances/{name}/wake": {
        post: op("Scale a sleeping instance back to one replica", TAG.SANDBOX, {
          operationId: "wakeInstance",
          capability: "instances:write",
          parameters: [path("name")],
          responses: { 200: { description: "awake", content: json({ type: "object" }) } },
        }),
      },
      "/api/v1/instances/{name}/upgrade": {
        post: op("Move an instance to another OpenCode version", TAG.SANDBOX, {
          operationId: "upgradeInstance",
          capability: "instances:write",
          description:
            "Seeds the version into the shared cache, moves the binary mount and OPENCODE_VERSION, and replaces the pod. If it does not become ready the previous version is restored and the call fails with 502. A downgrade is allowed: it is the rollback path. Omit `version` for the newest seeded one. Refused with 409 when the instance is asleep or already runs that version.",
          parameters: [path("name")],
          requestBody: {
            required: false,
            content: json(
              {
                type: "object",
                properties: {
                  version: { type: "string" },
                  waitSeconds: { type: "integer", minimum: 5, maximum: 300, default: 60 },
                },
              },
              { version: "2.2.7", waitSeconds: 90 },
            ),
          },
          responses: {
            200: { description: "upgraded", content: json({ type: "object" }) },
            409: err("asleep, already on that version, or not a seeded version"),
            502: err("it did not become ready and was rolled back"),
            504: err("the wait for readiness timed out after the rollback"),
          },
        }),
      },
      "/api/v1/instances/{name}/expose": {
        post: op("Give a port a host of its own", TAG.SANDBOX, {
          operationId: "exposePort",
          capability: "instances:prompt",
          parameters: [path("name")],
          requestBody: body(
            {
              type: "object",
              required: ["port"],
              properties: { port: { type: "integer", minimum: 1, maximum: 65535 }, name: { type: "string" } },
            },
            { port: 3000, name: "app" },
          ),
          responses: {
            200: { description: "updated", content: json(ref("Port")) },
            201: {
              description: "published",
              headers: { Location: { schema: { type: "string" } } },
              content: json(ref("Port")),
            },
          },
        }),
      },
      "/api/v1/instances/{name}/expose/{port}": {
        delete: op("Stop publishing it", TAG.SANDBOX, {
          operationId: "unexposePort",
          capability: "instances:write",
          parameters: [path("name"), p("port", "path", { type: "integer" }, "the published port", true)],
          responses: { 200: { description: "unpublished", content: json({ type: "object" }) } },
        }),
      },
      "/api/v1/instances/{name}/opencode/{path}": {
        get: op("The instance's own OpenCode API, through the console", TAG.SANDBOX, {
          operationId: "opencodeGet",
          capability: "instances:write",
          description:
            "Forwarded with the console's credentials, so a caller needs no SSH and no network route to the pod. JSON endpoints only.",
          parameters: [path("name"), path("path", "the path after /opencode/")],
          responses: { 200: { description: "the instance's answer", content: json({ type: "object" }) } },
        }),
        post: op("The same, for a write", TAG.SANDBOX, {
          operationId: "opencodePost",
          capability: "instances:write",
          parameters: [path("name"), path("path", "the path after /opencode/")],
          requestBody: { required: false, content: json({ type: "object" }) },
          responses: { 200: { description: "the instance's answer", content: json({ type: "object" }) } },
        }),
        put: op("The same, for a replace", TAG.SANDBOX, {
          operationId: "opencodePut",
          capability: "instances:write",
          parameters: [path("name"), path("path", "the path after /opencode/")],
          requestBody: { required: false, content: json({ type: "object" }) },
          responses: { 200: { description: "the instance's answer", content: json({ type: "object" }) } },
        }),
        patch: op("The same, for a partial update", TAG.SANDBOX, {
          operationId: "opencodePatch",
          capability: "instances:write",
          parameters: [path("name"), path("path", "the path after /opencode/")],
          requestBody: { required: false, content: json({ type: "object" }) },
          responses: { 200: { description: "the instance's answer", content: json({ type: "object" }) } },
        }),
        delete: op("The same, for a delete", TAG.SANDBOX, {
          operationId: "opencodeDelete",
          capability: "instances:write",
          parameters: [path("name"), path("path", "the path after /opencode/")],
          responses: { 200: { description: "the instance's answer", content: json({ type: "object" }) } },
        }),
      },
      "/api/v1/usage": {
        get: op("Token consumption: totals, per instance, per model, in a time window", TAG.USAGE, {
          operationId: "usage",
          capability: "usage:read",
          release: RELEASE.MIXED,
          releaseNote: "the endpoint is released; the since/until window and archived spend are unreleased",
          parameters: [
            p("since", "query", { type: "string" }, "inclusive start: ISO date or timestamp, or 'all'; omitted is all time"),
            p("until", "query", { type: "string" }, "exclusive end: ISO date or timestamp"),
          ],
          responses: { 200: { description: "the numbers", content: json(ref("Usage")) } },
        }),
      },
      ...ragPaths("/api/v1/rag"),
      ...historyPaths("/api/v1/history"),
    },
  };
}

// --- the console's own document -------------------------------------------

export function consoleDocument(base) {
  return {
    openapi: "3.1.0",
    info: {
      title: "OpenCode Sandbox console API",
      version: CONTRACT_VERSION,
      description:
        "The console's own HTTP API, used by its pages and by `oc`. It authenticates with a session cookie or Basic auth and is not a public stability promise; the public, token-authenticated contract is `/api/v1/openapi.json`. Every operation says how it is authorized in `x-auth`: `capability`, `public` (answered before the gate), or `console`.",
    },
    servers: [{ url: base }],
    tags: TAGS,
    security: [{ sessionCookie: [] }, { basicAuth: [] }],
    components: components("console"),
    paths: {
      "/livez": {
        get: op("Liveness: the console process is up", TAG.ADMIN, {
          operationId: "livez",
          capability: null,
          auth: "public",
          security: [],
          errors: false,
          description:
            "Answers as soon as the process can answer, even while it drains. The kubelet's liveness probe uses it, so it must not depend on the cluster or on readiness.",
          responses: {
            200: {
              description: "the process is up",
              content: json({ type: "object", properties: { ok: { type: "boolean" } } }),
            },
          },
        }),
      },
      "/healthz": {
        get: op("Readiness, including whether the console is draining", TAG.ADMIN, {
          operationId: "readiness",
          capability: null,
          auth: "public",
          security: [],
          errors: false,
          description:
            "Answers `503` with `draining: true` once a shutdown has begun, so the ingress stops sending traffic before the pod goes away. A draining console is still alive; that is `/livez`.",
          responses: {
            200: {
              description: "ready",
              content: json({ type: "object", properties: { ok: { type: "boolean" }, draining: { type: "boolean" } } }),
            },
            503: {
              description: "draining; stop routing traffic here",
              content: json({ type: "object", properties: { ok: { type: "boolean" }, draining: { type: "boolean" } } }),
            },
          },
        }),
      },
      "/api/login": {
        post: op("Sign in and receive a session cookie", TAG.AUTH, {
          operationId: "login",
          capability: null,
          auth: "public",
          security: [],
          errors: false,
          requestBody: body(
            {
              type: "object",
              required: ["username", "password"],
              properties: { username: { type: "string" }, password: { type: "string" } },
            },
            { username: "opencode", password: "correct horse battery staple" },
          ),
          responses: {
            200: {
              description: "signed in",
              headers: { "Set-Cookie": { schema: { type: "string" } } },
              content: json({
                type: "object",
                properties: { ok: { type: "boolean" }, user: { type: "string" }, role: { type: "string" } },
              }),
            },
            429: err("too many attempts; the client is throttled for a minute"),
          },
        }),
      },
      "/api/logout": {
        post: op("Sign out and clear the cookie", TAG.AUTH, {
          operationId: "logout",
          capability: null,
          auth: "public",
          security: [],
          errors: false,
          responses: {
            200: {
              description: "signed out",
              headers: { "Set-Cookie": { schema: { type: "string" } } },
              content: json({ type: "object", properties: { ok: { type: "boolean" } } }),
            },
          },
        }),
      },
      "/api/me": {
        get: op("Who the caller is, and what they may do", TAG.AUTH, {
          operationId: "consoleMe",
          capability: "authenticated",
          responses: { 200: { description: "the actor", content: json(ref("Me")) } },
        }),
      },
      "/api/state": {
        get: op("The console's whole dashboard snapshot", TAG.SANDBOX, {
          operationId: "state",
          capability: "instances:read",
          description:
            "The dashboard's whole snapshot in one call: the console reads it on a poll, so a state change shows up in the audit trail at the same moment it shows up in the UI. It carries the instance list, the secret metadata (never values), the provider catalog, the presets, the namespace and a metrics sample.",
          responses: {
            200: {
              description: "instances, secrets, providers, presets and system usage",
              content: json({
                type: "object",
                properties: {
                  newestVersion: { type: ["string", "null"], description: "what a fresh instance would get" },
                  instances: { type: "array", items: ref("Instance") },
                  secrets: { type: "array", items: ref("Secret") },
                  policy: { type: "object", description: "which secret may go to which host" },
                  providers: { type: "array", items: ref("Provider") },
                  presets: { type: "array", items: { type: "object" } },
                  namespace: { type: "string" },
                  baseDomain: { type: "string" },
                  refreshedAt: { type: "string", description: "when this snapshot was read" },
                  system: {
                    type: "object",
                    properties: {
                      cpuMillicores: { type: "number" },
                      memoryBytes: { type: "number" },
                      pods: { type: "integer" },
                    },
                  },
                  sshUser: { type: "string" },
                  models: { type: "array", items: { type: "string" } },
                },
              }),
            },
          },
        }),
      },
      "/api/system": {
        get: op("The cpu and memory counters only", TAG.USAGE, {
          operationId: "system",
          capability: "usage:read",
          responses: {
            200: {
              description: "one metrics sample",
              content: json({
                type: "object",
                properties: {
                  system: {
                    type: "object",
                    properties: {
                      cpuMillicores: { type: "number" },
                      memoryBytes: { type: "number" },
                      pods: { type: "integer" },
                    },
                  },
                  at: { type: "string" },
                },
              }),
            },
          },
        }),
      },
      "/api/versions": {
        get: op("The OpenCode versions seeded on this node, and what runs each", TAG.ADMIN, {
          operationId: "versions",
          capability: "instances:read",
          responses: { 200: { description: "the versions", content: json(ref("VersionInfo")) } },
        }),
      },
      "/api/version": {
        get: op("The console's own version", TAG.ADMIN, {
          operationId: "consoleVersion",
          capability: "instances:read",
          description:
            "The console build's version string, or `dev`. A signed-in caller may read it; `GET /api/v1/health` also carries it on the public surface.",
          responses: {
            200: {
              description: "the version",
              content: json({
                type: "object",
                properties: { version: { type: "string" } },
              }),
            },
          },
        }),
      },
      "/api/models": {
        get: op("The configured providers and their models", TAG.SANDBOX, {
          operationId: "consoleModels",
          capability: "instances:read",
          description:
            "The model ids configured for a new instance. The provider-aware catalog with keys and a search is `GET /api/v1/models`.",
          responses: {
            200: {
              description: "the catalog",
              content: json({ type: "object", properties: { models: { type: "array", items: { type: "string" } } } }),
            },
          },
        }),
      },
      "/api/usage": {
        get: op("Token consumption, with a time window", TAG.USAGE, {
          operationId: "consoleUsage",
          capability: "usage:read",
          release: RELEASE.MIXED,
          releaseNote: "the endpoint is released; the since/until window and archived spend are unreleased",
          parameters: [
            p("since", "query", { type: "string" }, "inclusive start"),
            p("until", "query", { type: "string" }, "exclusive end"),
            p("refresh", "query", { type: "string", enum: ["1"] }, "read every running instance again"),
          ],
          responses: { 200: { description: "the numbers", content: json(ref("Usage")) } },
        }),
      },
      "/api/audit": {
        get: op("The audit trail", TAG.ADMIN, {
          operationId: "consoleAudit",
          capability: "audit:read",
          responses: {
            200: {
              description: "flat lines and split records",
              content: json({
                type: "object",
                properties: {
                  events: { type: "array", items: { type: "string" } },
                  records: { type: "array", items: ref("AuditRecord") },
                  limit: { type: "integer" },
                },
              }),
            },
          },
        }),
      },
      "/api/instances": {
        post: op("Create an instance", TAG.SANDBOX, {
          operationId: "consoleCreateInstance",
          capability: "instances:write",
          requestBody: body(ref("CreateInstance"), {
            name: "demo",
            provider: "commandcode",
            model: "deepseek/deepseek-v4-flash",
            persistent: true,
          }),
          responses: {
            201: { description: "created", content: json(ref("Instance")) },
            504: err("the wait for a ready replica timed out"),
          },
        }),
      },
      "/api/instances/{name}": {
        delete: op("Destroy it, and everything it owns", TAG.SANDBOX, {
          operationId: "consoleDestroyInstance",
          capability: "instances:write",
          parameters: [path("name")],
          responses: { 200: { description: "destroyed", content: json({ type: "object" }) } },
        }),
      },
      "/api/instances/{name}/restart": {
        post: op("Replace the pods, keeping or losing sessions by storage", TAG.SANDBOX, {
          operationId: "restartInstance",
          capability: "instances:write",
          parameters: [path("name")],
          responses: {
            200: {
              description: "restarted",
              content: json({
                type: "object",
                properties: {
                  name: { type: "string" },
                  restarted: { type: "integer" },
                  sessions: { type: "string", enum: ["kept", "lost"] },
                },
              }),
            },
          },
        }),
      },
      "/api/instances/{name}/duplicate": {
        post: op("Copy an instance's configuration into a new name", TAG.SANDBOX, {
          operationId: "duplicateInstance",
          capability: "instances:write",
          parameters: [path("name")],
          requestBody: body(
            { type: "object", required: ["name"], properties: { name: { type: "string" } } },
            { name: "demo-copy" },
          ),
          responses: { 201: { description: "created", content: json(ref("Instance")) } },
        }),
      },
      "/api/instances/{name}/hibernate": {
        post: op("Scale the pod to zero, keeping every volume", TAG.SANDBOX, {
          operationId: "consoleHibernate",
          capability: "instances:write",
          parameters: [path("name")],
          responses: { 200: { description: "asleep", content: json({ type: "object" }) } },
        }),
      },
      "/api/instances/{name}/wake": {
        post: op("Scale a sleeping instance back to one replica", TAG.SANDBOX, {
          operationId: "consoleWake",
          capability: "instances:write",
          parameters: [path("name")],
          responses: { 200: { description: "awake", content: json({ type: "object" }) } },
        }),
      },
      "/api/instances/{name}/upgrade": {
        post: op("Move an instance to another OpenCode version", TAG.SANDBOX, {
          operationId: "consoleUpgrade",
          capability: "instances:write",
          parameters: [path("name")],
          requestBody: {
            required: false,
            content: json({
              type: "object",
              properties: {
                version: { type: "string" },
                waitSeconds: { type: "integer", minimum: 5, maximum: 300, default: 60 },
              },
            }),
          },
          responses: {
            200: { description: "upgraded", content: json({ type: "object" }) },
            504: err("the wait for readiness timed out after the rollback"),
          },
        }),
      },
      "/api/instances/{name}/pair": {
        get: op("The Pair link and QR as the instance printed them", TAG.SANDBOX, {
          operationId: "pairState",
          capability: "instances:read",
          parameters: [path("name")],
          responses: { 200: { description: "the state", content: json(ref("PairState")) } },
        }),
        post: op("Roll the pod and hand out a fresh Pair link", TAG.SANDBOX, {
          operationId: "pairOn",
          capability: "instances:write",
          parameters: [path("name")],
          responses: { 200: { description: "the new state", content: json(ref("PairState")) } },
        }),
        delete: op("Turn the Pair tunnel off", TAG.SANDBOX, {
          operationId: "pairOff",
          capability: "instances:write",
          parameters: [path("name")],
          responses: { 200: { description: "the state", content: json(ref("PairState")) } },
        }),
      },
      "/api/instances/{name}/logs": {
        get: op("The container log", TAG.SANDBOX, {
          operationId: "consoleLogs",
          capability: "instances:read",
          parameters: [
            path("name"),
            p("tail", "query", { type: "integer", default: 300, minimum: 1, maximum: 2000 }, "lines from the end"),
          ],
          responses: { 200: { description: "the log", content: json({ type: "object" }) } },
        }),
      },
      "/api/instances/{name}/ports": {
        get: op("The app ports this instance publishes", TAG.SANDBOX, {
          operationId: "listPorts",
          capability: "instances:read",
          parameters: [path("name")],
          responses: {
            200: {
              description: "the ports",
              content: json({
                type: "object",
                properties: { name: { type: "string" }, ports: { type: "array", items: ref("Port") } },
              }),
            },
          },
        }),
        post: op("Publish a port under a host of its own", TAG.SANDBOX, {
          operationId: "publishPort",
          capability: "instances:write",
          parameters: [path("name")],
          requestBody: body(
            {
              type: "object",
              required: ["port"],
              properties: { port: { type: "integer" }, name: { type: "string" } },
            },
            { port: 3000, name: "blog" },
          ),
          responses: { 200: { description: "published", content: json(ref("Port")) } },
        }),
      },
      "/api/instances/{name}/ports/{port}": {
        delete: op("Stop publishing it", TAG.SANDBOX, {
          operationId: "unpublishPort",
          capability: "instances:write",
          parameters: [path("name"), p("port", "path", { type: "integer" }, "the port", true)],
          responses: { 200: { description: "unpublished", content: json({ type: "object" }) } },
        }),
      },
      "/api/instances/{name}/workspace": {
        get: op("List a directory in the workspace", TAG.SANDBOX, {
          operationId: "workspace",
          capability: "instances:files",
          parameters: [
            path("name"),
            p("path", "query", { type: "string", default: "" }, "a directory inside the workspace"),
          ],
          responses: { 200: { description: "the entries", content: json({ type: "object" }) } },
        }),
      },
      "/i/{name}/open": {
        get: op("Open the instance in the browser, already signed in", TAG.SANDBOX, {
          operationId: "openInstance",
          capability: "instances:files",
          parameters: [path("name")],
          responses: {
            200: {
              description: "the session, when the caller asked for JSON",
              content: json({
                type: "object",
                properties: {
                  name: { type: "string" },
                  url: { type: "string" },
                  host: { type: "string" },
                  token: { type: "string" },
                  username: { type: "string" },
                  password: { type: "string" },
                },
              }),
            },
            302: {
              description: "a browser is redirected to the instance's pairing URL",
              headers: { Location: { schema: { type: "string" } } },
            },
          },
        }),
      },
      "/i/{name}/workspace/{path}": {
        get: op("Read a workspace file through the console", TAG.SANDBOX, {
          operationId: "workspaceFile",
          capability: "instances:files",
          description:
            "The instance's own file API reads the bytes; the console sets the security policy. `download=1` adds an attachment header.",
          parameters: [
            path("name"),
            path("path", "the file path inside the workspace"),
            p("download", "query", { type: "string", enum: ["1"] }, "send as an attachment"),
          ],
          responses: {
            200: {
              description: "the file",
              content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } },
            },
          },
        }),
      },
      "/api/secrets": {
        get: op("Secret names and their host policy; never values", TAG.SECRETS, {
          operationId: "listSecrets",
          capability: "secrets:read",
          responses: {
            200: {
              description: "the secrets",
              content: json({
                type: "object",
                properties: {
                  secrets: { type: "array", items: ref("Secret") },
                  policy: { type: "object" },
                },
              }),
            },
          },
        }),
      },
      "/api/secrets/{name}": {
        put: op("Create or update a secret", TAG.SECRETS, {
          operationId: "setSecret",
          capability: "secrets:write",
          description:
            "The value is write-only. Omit it when editing to keep the current one. `hosts` is the only set of hosts the broker may send it to; empty blocks every host.",
          parameters: [path("name", "the secret name")],
          requestBody: body(
            {
              type: "object",
              properties: {
                value: { type: "string" },
                hosts: { type: "array", items: { type: "string" } },
                header: { type: "string", default: "Authorization" },
                prefix: { type: "string", default: "Bearer " },
                description: { type: "string" },
              },
            },
            {
              value: "ghp_example",
              hosts: ["api.github.com", "github.com"],
              description: "GitHub personal access token",
            },
          ),
          responses: { 200: { description: "written", content: json(ref("Secret")) } },
        }),
        delete: op("Delete a secret", TAG.SECRETS, {
          operationId: "deleteSecret",
          capability: "secrets:write",
          parameters: [path("name", "the secret name")],
          responses: { 200: { description: "deleted", content: json(ref("Secret")) } },
        }),
      },
      "/api/providers": {
        get: op("The providers and the console's presets", TAG.SECRETS, {
          operationId: "listProviders",
          capability: "secrets:read",
          responses: {
            200: {
              description: "the providers",
              content: json({
                type: "object",
                properties: {
                  providers: { type: "array", items: ref("Provider") },
                  presets: { type: "array", items: { type: "object" } },
                },
              }),
            },
          },
        }),
      },
      "/api/providers/test": {
        post: op("Test a provider without saving it", TAG.SECRETS, {
          operationId: "testProvider",
          capability: "providers:write",
          requestBody: body(
            {
              type: "object",
              properties: {
                id: { type: "string" },
                baseURL: { type: "string" },
                secret: { type: "string" },
                header: { type: "string" },
                prefix: { type: "string" },
              },
            },
            { id: "commandcode", baseURL: "https://api.example.com/v1" },
          ),
          responses: { 200: { description: "reachable, and what it answered", content: json({ type: "object" }) } },
        }),
      },
      "/api/providers/refresh": {
        post: op("Refresh every provider's model list", TAG.SECRETS, {
          operationId: "refreshProviders",
          capability: "providers:write",
          responses: {
            200: {
              description: "one result per provider",
              content: json({
                type: "object",
                properties: { results: { type: "array", items: { type: "object" } } },
              }),
            },
          },
        }),
      },
      "/api/providers/{name}/refresh": {
        post: op("Refresh one provider's model list", TAG.SECRETS, {
          operationId: "refreshProvider",
          capability: "providers:write",
          parameters: [path("name", "the provider id")],
          responses: { 200: { description: "the models it found", content: json({ type: "object" }) } },
        }),
      },
      "/api/providers/{name}": {
        put: op("Create or update a provider", TAG.SECRETS, {
          operationId: "saveProvider",
          capability: "providers:write",
          parameters: [path("name", "the provider id")],
          requestBody: body(
            {
              type: "object",
              properties: {
                label: { type: "string" },
                baseURL: { type: "string" },
                secret: { type: "string" },
                header: { type: "string" },
                prefix: { type: "string" },
                models: { type: "array", items: { type: "string" } },
                inherit: { type: "boolean" },
              },
            },
            { label: "Command Code", baseURL: "https://api.example.com/v1", secret: "COMMANDCODE_API_KEY" },
          ),
          responses: { 200: { description: "saved", content: json({ type: "object" }) } },
        }),
        delete: op("Remove a provider", TAG.SECRETS, {
          operationId: "deleteProvider",
          capability: "providers:write",
          parameters: [path("name", "the provider id")],
          responses: { 200: { description: "removed", content: json({ type: "object" }) } },
        }),
      },
      "/api/instances/{name}/terminal": {
        post: op("Open a terminal inside the instance", TAG.SSH, {
          operationId: "terminalStart",
          capability: "instances:shell",
          parameters: [path("name")],
          requestBody: {
            required: false,
            content: json(
              {
                type: "object",
                properties: { cols: { type: "integer" }, rows: { type: "integer" } },
              },
              { cols: 120, rows: 32 },
            ),
          },
          responses: { 200: { description: "the session", content: json(ref("TerminalSession")) } },
        }),
        get: op("The terminal's server-sent event stream", TAG.SSH, {
          operationId: "terminalStream",
          capability: "instances:shell",
          description:
            "`text/event-stream`. Default events carry one output chunk as JSON; `event: control` carries state, and `event: close` ends the stream. The protocol is described in prose in the API reference, because OpenAPI cannot model it fully.",
          parameters: [
            path("name"),
            p("session", "query", { type: "string" }, "the id from POST", true),
          ],
          responses: {
            200: {
              description: "the event stream",
              content: { "text/event-stream": { schema: { type: "string" } } },
            },
          },
        }),
        delete: op("Close a terminal and its pty", TAG.SSH, {
          operationId: "terminalStop",
          capability: "instances:shell",
          description:
            "The session must have been opened by the caller, on this instance; a session id is not a credential. A mismatch is a plain 404 so a probe cannot tell it from an unknown id.",
          release: RELEASE.RELEASED,
          parameters: [path("name")],
          requestBody: body(
            { type: "object", required: ["session"], properties: { session: { type: "string" } } },
            { session: "pty_123" },
          ),
          responses: {
            200: {
              description: "stopped",
              content: json({
                type: "object",
                properties: { stopped: { type: "boolean" } },
              }),
            },
          },
        }),
      },
      "/api/instances/{name}/terminal/input": {
        post: op("Write input to the terminal", TAG.SSH, {
          operationId: "terminalInput",
          capability: "instances:shell",
          parameters: [path("name")],
          requestBody: body(
            {
              type: "object",
              required: ["session", "data"],
              properties: { session: { type: "string" }, data: { type: "string" } },
            },
            { session: "pty_123", data: "ls\r" },
          ),
          responses: { 200: { description: "written", content: json({ type: "object" }) } },
        }),
      },
      "/api/instances/{name}/terminal/resize": {
        post: op("Tell the pty its new size", TAG.SSH, {
          operationId: "terminalResize",
          capability: "instances:shell",
          parameters: [path("name")],
          requestBody: body(
            {
              type: "object",
              required: ["session", "cols", "rows"],
              properties: {
                session: { type: "string" },
                cols: { type: "integer" },
                rows: { type: "integer" },
              },
            },
            { session: "pty_123", cols: 100, rows: 30 },
          ),
          responses: { 200: { description: "resized", content: json({ type: "object" }) } },
        }),
      },
      "/api/instances/{name}/ssh-cert": {
        post: op("Issue a ten-minute SSH certificate", TAG.SSH, {
          operationId: "sshCertificate",
          capability: "instances:shell",
          parameters: [path("name")],
          responses: { 200: { description: "the certificate and its ephemeral key", content: json(ref("SshCertificate")) } },
        }),
      },
      "/api/instances/{name}/ssh-key": {
        get: op("Download the instance's static SSH key", TAG.SSH, {
          operationId: "sshKey",
          capability: "instances:shell",
          parameters: [path("name")],
          responses: {
            200: {
              description: "a private key file",
              content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } },
            },
          },
        }),
      },
      "/api/instances/{name}/connect": {
        get: op("A shell script that connects over SSH", TAG.SSH, {
          operationId: "connectScript",
          capability: "instances:shell",
          parameters: [path("name")],
          responses: {
            200: {
              description: "a self-deleting key and the ssh invocation",
              content: { "application/x-sh": { schema: { type: "string" } } },
            },
          },
        }),
      },
      "/api/tokens": {
        get: op("The API tokens, without their values", TAG.ADMIN, {
          operationId: "consoleListTokens",
          capability: "tokens:manage",
          responses: {
            200: {
              description: "the tokens",
              content: json({ type: "object", properties: { tokens: { type: "array", items: ref("Token") } } }),
            },
          },
        }),
        post: op("Mint a token, with a role and an optional allowlist", TAG.ADMIN, {
          operationId: "consoleCreateToken",
          capability: "tokens:manage",
          requestBody: body(
            {
              type: "object",
              required: ["name"],
              properties: {
                name: { type: "string" },
                role: { type: "string" },
                instances: { type: "array", items: { type: "string" } },
                ttlSeconds: { type: "integer", minimum: 0, maximum: 2592000 },
              },
            },
            { name: "ci", role: "operator", instances: ["demo"], ttlSeconds: 86400 },
          ),
          responses: { 201: { description: "created; the value is in this answer only", content: json(ref("Token")) } },
        }),
      },
      "/api/tokens/{name}": {
        delete: op("Revoke a token", TAG.ADMIN, {
          operationId: "consoleRevokeToken",
          capability: "tokens:manage",
          parameters: [path("name", "the token name")],
          responses: { 200: { description: "revoked", content: json(ref("Token")) } },
        }),
      },
      "/api/users": {
        get: op("The people who may sign in", TAG.ADMIN, {
          operationId: "listUsers",
          capability: "users:manage",
          responses: {
            200: {
              description: "the users, and the break-glass account if configured",
              content: json({
                type: "object",
                properties: {
                  users: { type: "array", items: ref("User") },
                  breakGlass: { type: ["string", "null"] },
                },
              }),
            },
          },
        }),
        post: op("Add a person", TAG.ADMIN, {
          operationId: "createUser",
          capability: "users:manage",
          requestBody: body(
            {
              type: "object",
              required: ["name", "password", "role"],
              properties: {
                name: { type: "string" },
                password: { type: "string" },
                role: { type: "string" },
              },
            },
            { name: "sam", password: "a long passphrase", role: "operator" },
          ),
          responses: { 201: { description: "created", content: json(ref("User")) } },
        }),
      },
      "/api/users/{name}": {
        put: op("Change a role, a password, or disable a person", TAG.ADMIN, {
          operationId: "updateUser",
          capability: "users:manage",
          description:
            "Only the fields given are touched, so disabling cannot blank a role. The last admin cannot be demoted or disabled (409).",
          parameters: [path("name", "the user name")],
          requestBody: body(
            {
              type: "object",
              properties: { role: { type: "string" }, password: { type: "string" }, disabled: { type: "boolean" } },
            },
            { role: "viewer" },
          ),
          responses: {
            200: { description: "updated", content: json(ref("User")) },
            409: err("this would leave no admin"),
          },
        }),
        delete: op("Remove a person", TAG.ADMIN, {
          operationId: "deleteUser",
          capability: "users:manage",
          parameters: [path("name", "the user name")],
          responses: {
            200: { description: "removed", content: json({ type: "object" }) },
            409: err("this would leave no admin"),
          },
        }),
      },
      ...ragPaths("/api/rag"),
      ...historyPaths("/api/history"),
    },
  };
}

// --- gaps the specification deliberately does not paper over --------------
//
// Each entry is a route the source or the old reference claimed, which the
// implementation does not serve. The spec does not document them as if they
// worked. The docs gate fails if an entry disappears from this list without
// the route becoming real, or if this list grows without a new entry here.
export const KNOWN_GAPS = [
  {
    surface: "console",
    kind: "stale-doc",
    method: "GET",
    path: "/i/{name}/port/{port}/{path}",
    reason:
      "The old single-page reference documented a port proxy here. server.js implements only /i/{name}/open and /i/{name}/workspace/*; published apps get their own host instead.",
    affects: [],
  },
];

export function openapi(base) {
  return v1Document(base);
}
