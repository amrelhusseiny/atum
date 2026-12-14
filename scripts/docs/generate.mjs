#!/usr/bin/env node
// generate.mjs - write the reference pages that must not drift from the code.
//
// Four pages are derived, never typed:
//   reference/mcp-tools.md              console/lib/tools.js
//   reference/roles-and-capabilities.md console/lib/users.js + tools.js
//   reference/cli-atum.md                 the header of the `atum` script
//   reference/cli-atum-sandbox.md            the header of the `sandbox` script
//   reference/configuration.md          config.env.example + process.env usage
//
//   node scripts/docs/generate.mjs           write them
//   node scripts/docs/generate.mjs --check   fail if the committed copy is stale
//
// --check is what CI runs, so a new MCP tool or a renamed command fails the
// build instead of quietly making the documentation wrong.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const check = process.argv.includes("--check");
const out = [];

const STATUS = "**Status:** generated from the source; do not edit by hand.";

function header(title, intro) {
  return `# ${title}\n\n${STATUS}\n\n${intro}\n`;
}

function table(head, rows) {
  const line = `| ${head.join(" | ")} |`;
  const rule = `|${head.map(() => "---").join("|")}|`;
  return [line, rule, ...rows.map((r) => `| ${r.map((c) => String(c).replace(/\|/g, "\\|").replace(/\n+/g, " ")).join(" | ")} |`)].join("\n");
}

function write(rel, content) {
  const path = join(root, rel);
  const body = content.endsWith("\n") ? content : `${content}\n`;
  if (check) {
    const have = existsSync(path) ? readFileSync(path, "utf8") : "";
    if (have !== body) {
      out.push(`stale: ${rel} (run: node scripts/docs/generate.mjs)`);
    }
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
  out.push(`wrote: ${rel}`);
}

// --- MCP tools -------------------------------------------------------------
const { TOOLS } = await import(join(root, "console/lib/tools.js"));
const { ROLES, CAPABILITIES } = await import(join(root, "console/lib/users.js"));

write(
  "docs/reference/mcp-tools.md",
  header(
    "MCP tools",
    "Every tool the console exposes to an MCP client, over stdio\n(`mcp/atum-mcp.mjs`) or HTTP (`POST /mcp`). Both transports read the same\ndefinition in `console/lib/tools.js`, so a tool cannot mean one thing on one\ntransport and another on the other. `tools/list` is filtered by the caller's\nrole: the last column is the capability the tool requires.\n\nThe memory and archive tools belong to features implemented on `main` and\n**not in a tagged release**; see [feature status](feature-status.md).",
  ) +
    "\n" +
    table(
      ["Tool", "Capability", "Scopes", "What it does"],
      TOOLS.map((t) => [
        `\`${t.name}\``,
        t.capability ? `\`${t.capability}\`` : "—",
        (t.scopes || []).join(", ") || "—",
        t.description,
      ]),
    ) +
    "\n\nThe tool count and this table are generated; `make docs-check` fails if the\ncommitted page and `console/lib/tools.js` disagree.\n",
);

// --- roles -----------------------------------------------------------------
write(
  "docs/reference/roles-and-capabilities.md",
  header(
    "Roles and capabilities",
    "A caller is a person (session cookie or Basic auth) or a token (bearer).\nBoth reduce to an actor with a role, and every route asks one capability table\n(`console/lib/access.js`). An unknown role grants nothing.\n\nThe `sandbox` role, and the `rag:*`, `history:*` and `backup:*` capabilities,\nbelong to features implemented on `main` and **not in a tagged release**; see\n[feature status](feature-status.md).",
  ) +
    "\n" +
    table(
      ["Role", "What it is for", "Capabilities"],
      Object.entries(ROLES).map(([name, role]) => [
        `\`${name}\``,
        role.hint,
        role.capabilities.map((c) => `\`${c}\``).join("<br>"),
      ]),
    ) +
    "\n\n## Capability vocabulary\n\n" +
    table(["Capability", "What it allows"], CAPABILITIES.map((c) => [`\`${c}\``, describe(c)])) +
    "\n\n## Tools visible to each role\n\nA token sees only the MCP tools its role may\nrun. Counts are generated from `console/lib/tools.js`:\n\n" +
    table(
      ["Role", "Tools listed"],
      Object.keys(ROLES).map((name) => [
        `\`${name}\``,
        String(TOOLS.filter((t) => !t.capability || ROLES[name].capabilities.includes(t.capability)).length),
      ]),
    ) +
    "\n",
);

function describe(capability) {
  const map = {
    "instances:read": "list and inspect instances",
    "instances:write": "create, destroy, restart, duplicate, hibernate, wake, upgrade",
    "instances:prompt": "run a prompt and read the answer",
    "instances:shell": "open a terminal",
    "instances:files": "read the instance's workspace through the console",
    "secrets:read": "see secret names and policy, never values",
    "secrets:write": "create, replace or delete a secret",
    "providers:write": "create, change or remove a provider",
    "tokens:manage": "mint, revoke and inspect API tokens",
    "users:manage": "add, change, disable or remove a person",
    "audit:read": "read and export the audit trail",
    "usage:read": "read tokens, cost and sessions",
    "rag:read": "search and read memory documents",
    "rag:write": "put and replace memory documents",
    "rag:delete": "delete a whole document",
    "history:read": "read archived sessions and transcripts",
    "history:write": "ask the archive to sync now",
    "backup:read": "export a whole store",
    "backup:write": "import a whole store",
  };
  return map[capability] || "";
}

// --- CLI pages -------------------------------------------------------------
function cliFromHeader(file, prefix) {
  const text = readFileSync(join(root, file), "utf8");
  const rows = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^#\s{3}(\S.*)$/);
    if (!m) continue;
    const cmd = m[1];
    if (!cmd.startsWith(prefix)) continue;
    const at = cmd.indexOf("  ");
    rows.push(at > 0 ? [cmd.slice(0, at).trim(), cmd.slice(at).trim()] : [cmd.trim(), ""]);
  }
  return rows;
}

const ocRows = cliFromHeader("atum", "atum ");
write(
  "docs/reference/cli-atum.md",
  header(
    "`atum` command reference",
    "`atum` talks to the console's HTTP API. It needs no kubectl and no kubeconfig —\nonly the console's URL and a password, from the environment or `~/.atumrc`:\n`ATUM_CONSOLE`, `ATUM_USER`, `ATUM_PASSWORD` (and optionally `ATUM_CA` for a private\nCA). `atum --help` prints this same list.",
  ) +
    "\n" +
    table(["Command", "What it does"], ocRows) +
    "\n\nAliases: `atum url` is `atum open`, `atum rm` is `atum destroy`, `atum sleep` is\n`atum hibernate`. `atum help` prints the list.\n\nEach command is one call to a route in the\n[HTTP API reference](api/index.md); the command set is parsed from the header of\nthe `atum` script, so it cannot drift.\n",
);

const sandboxRows = cliFromHeader("atum-sandbox", "./atum-sandbox ");
write(
  "docs/reference/cli-atum-sandbox.md",
  header(
    "`atum-sandbox` command reference",
    "`atum-sandbox` is the kubectl-side helper: it reads the instance's Ingress and\nSecrets directly, so it needs a kubeconfig and is meant for the machine that\nruns the cluster (or an SSH session on it). Use\n[`atum`](cli-atum.md) when you only have the console's URL.",
  ) +
    "\n" +
    table(["Command", "What it does"], sandboxRows) +
    "\n\n`./atum-sandbox list` is the default when no command is given.\n",
);

// --- configuration ---------------------------------------------------------
const example = readFileSync(join(root, "config.env.example"), "utf8");
const keys = [];
let pending = [];
for (const line of example.split("\n")) {
  if (line.startsWith("#")) {
    pending.push(line.replace(/^#\s?/, ""));
    continue;
  }
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) {
    keys.push({
      key: m[1],
      value: m[2].trim(),
      what: pending.join(" ").replace(/\s+/g, " ").trim() || "—",
    });
    pending = [];
    continue;
  }
  if (line.trim() === "") pending = [];
}

write(
  "docs/reference/configuration.md",
  header(
    "Configuration",
    "`config.env` is written by `scripts/detect.sh` and read by the deploy\nscripts. It is **not** in the repository: it describes one cluster. An empty\nvalue means \"detect it\". The table is parsed from `config.env.example`, so the\nfile and this page cannot disagree.",
  ) +
    "\n" +
    table(
      ["Key", "What it does", "Default"],
      keys.map((k) => [`\`${k.key}\``, k.what, k.value ? `\`${k.value}\`` : "empty (detected)"]),
    ) +
    "\n\n## Console environment\n\nWhat the console's Deployment sets, parsed from `cluster/console.yaml`. The\nvalues come from `config.env` at deploy time; this table is here so an operator\ncan see the full set in one place. Variables the code reads but the manifest\ndoes not set (test hooks, `KUBERNETES_SERVICE_*`) are deliberately absent.\n\n" +
    table(["Variable", "Value in the manifest"], consoleEnv()) +
    "\n" +
    "## Notes\n" +
    "\n" +
    "The console and new instances run Node 26. Existing instances keep the image\n" +
    "they were created with until they are deliberately recreated; the old\n" +
    "`node:22-alpine` path remains supported for those pods and for rollback.\n" +
    "`NODE_IMAGE` is pinned to a patch release so a floating major tag cannot\n" +
    "change the production runtime underneath a redeploy. `make check-image`\n" +
    "builds the optional prebuilt instance image against the same base.\n" +
    "\n" +
    "`./scripts/detect.sh --redetect-domain` ignores a hand-set domain and derives\n" +
    "it again; `./scripts/console-password.sh` shows or rotates the console's\n" +
    "login. `./scripts/new.sh`, `list.sh` and `rm.sh` are thin wrappers around\n" +
    "[`atum`](cli-atum.md), which is the console's API for the terminal — see\n" +
    "[connect to a sandbox](../guides/connect-to-a-sandbox.md#the-command-line).\n",
);

function consoleEnv() {
  const manifest = readFileSync(join(root, "cluster/console.yaml"), "utf8");
  const lines = manifest.split("\n");
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s+- name: ([A-Z0-9_]+)$/);
    if (!m) continue;
    const next = (lines[i + 1] || "").trim();
    const value = next.match(/^value:\s*"?([^"]*)"?$/);
    rows.push([`\`${m[1]}\``, value ? (value[1] ? `\`${value[1]}\`` : "empty") : "from a Secret"]);
  }
  return rows;
}

// --- HTTP API contract -----------------------------------------------------
// One module is the contract. The JSON documents below are what the console
// serves (v1) and what the generated pages describe. Writing them here means a
// route cannot be in the readable reference and absent from the machine one.
const { v1Document, consoleDocument, KNOWN_GAPS, TAGS } = await import(
  join(root, "console/lib/openapi.js")
);
const { ROUTE_CAPABILITIES, V1_CAPABILITIES } = await import(join(root, "console/lib/access.js"));
const {
  operations,
  compareRoutes,
  isPublicOperation,
  normalise,
  servedPaths,
  NOT_OPERATIONS,
} = await import(join(root, "scripts/docs/routes.mjs"));

const v1 = v1Document("https://console.example.com");
const consoleDoc = consoleDocument("https://console.example.com");

write("docs/reference/openapi/v1.json", JSON.stringify(v1, null, 2) + "\n");
write("docs/reference/openapi/console.json", JSON.stringify(consoleDoc, null, 2) + "\n");

const SLUG = {
  "Authentication and access": "authentication",
  "Sandbox lifecycle": "sandbox-lifecycle",
  "Providers and secrets": "providers-and-secrets",
  "SSH and terminal": "ssh-and-terminal",
  "Backup and recovery": "backup-and-recovery",
  "History and memory": "history-and-memory",
  RAG: "rag",
  "Usage and metrics": "usage-and-metrics",
  Administration: "administration",
};

const STATUS_WORD = {
  released: "Released",
  unreleased: "Unreleased",
  mixed: "Released in part (see note)",
};

function typeOf(schema) {
  if (!schema) return "—";
  if (schema.$ref) return `\`${schema.$ref.split("/").pop()}\``;
  if (schema.type) return Array.isArray(schema.type) ? schema.type.join(" \\| ") : schema.type;
  if (schema.oneOf) return "one of";
  if (schema.anyOf) return "any of";
  return "object";
}

function resolve(schema, doc) {
  if (!schema) return null;
  if (!schema.$ref) return schema;
  const name = schema.$ref.split("/").pop();
  return doc.components.schemas[name] || null;
}

// A composed schema (`allOf`) states one shared shape plus what a particular
// operation requires on top; render it as the flat table a reader expects.
function flatten(schema, doc) {
  if (!schema) return null;
  if (schema.allOf) {
    const parts = schema.allOf.map((part) => flatten(part, doc)).filter(Boolean);
    return {
      type: "object",
      description: parts.find((part) => part.description)?.description,
      properties: Object.assign({}, ...parts.map((part) => part.properties || {})),
      required: [...new Set(parts.flatMap((part) => part.required || []))],
    };
  }
  return resolve(schema, doc);
}

function fields(schema, doc) {
  const s = flatten(schema, doc);
  if (!s || !s.properties) return [];
  const required = new Set(s.required || []);
  return Object.entries(s.properties).map(([name, prop]) => [
    `\`${name}\``,
    typeOf(prop),
    required.has(name) ? "yes" : "no",
    prop.description || "",
  ]);
}

function schemaSection(title, schema, doc, example) {
  const rows = fields(schema, doc);
  const description = flatten(schema, doc)?.description;
  let text = `\n**${title}**\n`;
  if (description) text += `\n${description}\n`;
  if (rows.length) {
    text += `\n${table(["Field", "Type", "Required", "Notes"], rows)}\n`;
  } else {
    text += `\n${typeOf(schema)}.\n`;
  }
  if (example !== undefined) {
    text += `\n\`\`\`json\n${JSON.stringify(example, null, 2)}\n\`\`\`\n`;
  }
  return text;
}

// Collect one section per operation, merging a route mounted on both surfaces
// (the memory and archive routes) so the same contract is not defined twice.
const merged = new Map();
for (const [surface, doc] of [["public v1", v1], ["console", consoleDoc]]) {
  for (const op of operations(doc, surface)) {
    const id = op.operation.operationId || `${surface}:${op.method}:${op.path}`;
    const entry = merged.get(id) || {
      id,
      operation: op.operation,
      mounts: [],
      doc,
    };
    entry.mounts.push({ surface, method: op.method, path: op.path });
    // Prefer the public document when the same operation is on both: the
    // request and response schemas are shared, and the v1 base is the one a
    // machine caller uses.
    if (surface === "public v1") entry.doc = doc;
    merged.set(id, entry);
  }
}

function capabilityLine(op) {
  const auth = op["x-auth"] || "capability";
  if (auth === "public") return "none — public, answered before the gate";
  if (auth === "console") {
    return `\`${op["x-capability"]}\`, after the console password or an admin session`;
  }
  if (op["x-capability-note"]) return op["x-capability-note"];
  return op["x-capability"] ? `\`${op["x-capability"]}\`` : "none (open)";
}

function operationSection(entry) {
  const op = entry.operation;
  const tag = op.tags?.[0] || "Administration";
  const primary = entry.mounts[0];
  const heading = `## \`${primary.method} ${primary.path}\``;
  const release = STATUS_WORD[op["x-release"]] || "Released";
  const lines = [heading, ""];
  lines.push(
    `**Surface:** ${entry.mounts.map((m) => `${m.surface} — \`${m.method} ${m.path}\``).join("<br>")}<br>` +
      `**Capability:** ${capabilityLine(op)}<br>` +
      `**Status:** ${release}`,
  );
  if (op["x-release-note"]) {
    const note = op["x-release-note"];
    lines.push(`\n> **Release note.** ${note[0].toUpperCase()}${note.slice(1)}`);
  }
  lines.push("", op.summary || "");
  if (op.description) lines.push("", op.description);

  const params = op.parameters || [];
  if (params.length) {
    lines.push(
      "",
      "**Parameters**",
      "",
      table(
        ["Name", "In", "Required", "Type", "Notes"],
        params.map((v) => [
          `\`${v.name}\``,
          v.in,
          v.required ? "yes" : "no",
          typeOf(v.schema),
          v.description || "",
        ]),
      ),
    );
  }

  const content = op.requestBody?.content?.["application/json"];
  if (content) {
    lines.push(schemaSection("Request body", content.schema, entry.doc, content.example).trimEnd());
  } else if (op.requestBody) {
    lines.push(
      "\n**Request body**\n\n" +
        Object.keys(op.requestBody.content || {})
          .map((t) => `\`${t}\` (binary upload)`)
          .join(", ") +
        "\n",
    );
  }

  const statuses = Object.entries(op.responses || {});
  lines.push(
    "",
    "**Responses**",
    "",
    table(["Status", "What it means"], statuses.map(([code, r]) => [`\`${code}\``, r.description || ""])),
  );

  const success = statuses.find(([code]) => code.startsWith("2"));
  const successJson = success?.[1]?.content?.["application/json"];
  if (successJson) {
    lines.push(schemaSection("Success fields", successJson.schema, entry.doc).trimEnd());
  }
  return { tag, text: lines.join("\n") };
}

const byTag = new Map(TAGS.map((t) => [t.name, []]));
for (const entry of merged.values()) {
  const section = operationSection(entry);
  if (!byTag.has(section.tag)) byTag.set(section.tag, []);
  byTag.get(section.tag).push({ ...section, entry });
}

const written = [];
for (const tag of TAGS) {
  const sections = byTag.get(tag.name) || [];
  if (!sections.length) continue;
  sections.sort((a, b) => {
    const ap = a.entry.mounts[0].path;
    const bp = b.entry.mounts[0].path;
    return ap.localeCompare(bp) || a.entry.mounts[0].method.localeCompare(b.entry.mounts[0].method);
  });
  const file = `docs/reference/api/${SLUG[tag.name]}.md`;
  write(
    file,
    header(tag.name, `${tag.description}\n\nThis page is generated from the contract in\n\`console/lib/openapi.js\`. The machine-readable form is\n[\`v1.json\`](../openapi/v1.json) for the public API and\n[\`console.json\`](../openapi/console.json) for the console's own.\n\nOperations marked **Unreleased** are implemented on \`main\` and not in the\ntagged release; see [feature status](../feature-status.md).`) +
      "\n" +
      sections.map((s) => s.text).join("\n\n---\n\n") +
      "\n",
  );
  written.push({ tag: tag.name, file, count: sections.length });
}

// Coverage: what each capability table says versus what the contract describes.
// A mismatch is not hidden here; the gate turns a new one into a failure.
const coverage = [
  {
    surface: "public v1",
    table: V1_CAPABILITIES,
    doc: v1,
  },
  {
    surface: "console",
    table: ROUTE_CAPABILITIES,
    doc: consoleDoc,
  },
].map(({ surface, table, doc }) => {
  const cmp = compareRoutes({ docs: doc, table, surface });
  const gaps = KNOWN_GAPS.filter((g) => g.surface === (surface === "public v1" ? "v1" : "console"));
  const gapKeys = new Set(gaps.map((g) => `${g.method} ${g.path.replace(/\{[^}]*\}/g, "{}")}`));
  const undocumented = cmp.unmatchedRules.filter(
    (r) => !gapKeys.has(`${r.method} ${r.key}`) && !isPublicOperation(r.method, r.key),
  );
  const undocumentedDocs = cmp.unmatchedDocs.filter(
    (op) => !gapKeys.has(`${op.method} ${op.key}`),
  );
  // A documented operation with no rule says how else it is authorized. Only
  // `x-auth: capability` is expected to find a rule; `public` answers before
  // the gate, and `console` is checked by the handler (which then checks the
  // capability too).
  const openDocs = undocumentedDocs.filter((op) => op.operation["x-auth"] === "public");
  const delegatedDocs = undocumentedDocs.filter((op) => op.operation["x-auth"] === "console");
  const missingRules = undocumentedDocs.filter(
    (op) =>
      (op.operation["x-auth"] || "capability") === "capability" &&
      !isPublicOperation(op.method, op.key),
  );
  return { surface, documented: cmp.documented.length, undocumented, openDocs, delegatedDocs, missingRules, gaps };
});

// The server is scanned too: the capability table and server.js are written
// side by side, and a route in one but not the other is the drift that matters
// most (it means an endpoint exists with no stated permission).
const served = servedPaths(readFileSync(join(root, "console/server.js"), "utf8"));
const documentedConsole = new Set(Object.keys(consoleDoc.paths).map(normalise));
const gapConsole = new Set(
  KNOWN_GAPS.filter((g) => g.surface === "console").map((g) => normalise(g.path)),
);
const servedUnmatched = served.paths.filter(
  (p) =>
    p !== "/api/v1" &&
    !p.startsWith("/api/v1/") &&
    !documentedConsole.has(p) &&
    !gapConsole.has(p) &&
    !NOT_OPERATIONS.has(p),
);

const coverageTables = coverage
  .map(
    (c) =>
      `## ${c.surface}\n\n` +
      `Documented operations: **${c.documented}** (including mounts shared with the other surface).\n\n` +
      `Routes in the capability table with no documented operation ` +
      `(${c.undocumented.length}):\n\n` +
      (c.undocumented.length
        ? table(
            ["Method", "Sample path", "Capability"],
            c.undocumented.map((r) => [`\`${r.method}\``, `\`${r.sample}\``, `\`${r.capability}\``]),
          )
        : "None.\n") +
      `\n\nDocumented operations with a capability but no rule (${c.missingRules.length}):\n\n` +
      (c.missingRules.length
        ? table(
            ["Method", "Path"],
            c.missingRules.map((o) => [`\`${o.method}\``, `\`${o.path}\``]),
          )
        : "None.\n") +
      `\n\nDeliberately open (no capability, checked before the gate) ` +
      `(${c.openDocs.length}):\n\n` +
      (c.openDocs.length
        ? table(
            ["Method", "Path"],
            c.openDocs.map((o) => [`\`${o.method}\``, `\`${o.path}\``]),
          )
        : "None.\n") +
      `\n\nDelegated to the console administrator ` +
      `(checked in the handler, not by the capability table) ` +
      `(${c.delegatedDocs.length}):\n\n` +
      (c.delegatedDocs.length
        ? table(
            ["Method", "Path"],
            c.delegatedDocs.map((o) => [`\`${o.method}\``, `\`${o.path}\``]),
          )
        : "None.\n"),
  )
  .join("\n\n");

const servedTable =
  `## Read from the server itself\n\n` +
  `\`console/server.js\` is scanned for its own route matchers, because the\n` +
  `capability table is written by hand and can lose a route. Distinct paths\n` +
  `served: **${served.paths.length}**. Paths with neither an operation nor a\n` +
  `declared gap: **${servedUnmatched.length}**.\n\n` +
  (servedUnmatched.length
    ? table([`Path`], servedUnmatched.map((p) => [`\`${p}\``])) + "\n"
    : `Every served path is in the contract or in [known gaps](known-gaps.md).\n`);

write(
  "docs/reference/api/coverage.md",
  header(
    "Route coverage",
    "The capability tables in `console/lib/access.js` are the authoritative route\ninventory; the OpenAPI documents are the contract. This page compares them.\nIt is generated, and `make docs-check` fails on a new route with no contract or\na documented route with no route. The entries below are declared gaps, not\nsilent ones: see [known gaps](known-gaps.md).",
  ) +
    "\n" +
    coverageTables +
    "\n\n" +
    servedTable +
    "\n## Known gaps\n\n" +
    table(
      ["Surface", "Route", "Why"],
      KNOWN_GAPS.map((g) => [`${g.surface}`, `\`${g.method} ${g.path}\``, g.reason]),
    ) +
    "\n",
);

write(
  "docs/reference/api/known-gaps.md",
  header(
    "Known contract gaps",
    "Places where the source, the old reference or the capability table and the\nimplemented behaviour disagree. They are recorded here rather than fixed by\ndocumenting a route that does not work. The documentation gate fails if one is\nquietly removed from this list while the underlying gap remains, or if a new\none is added without a decision.",
  ) +
    "\n" +
    table(
      ["Surface", "Kind", "Route", "What is wrong", "Affected"],
      KNOWN_GAPS.map((g) => [
        g.surface,
        g.kind,
        `\`${g.method} ${g.path}\``,
        g.reason,
        (g.affects || []).map((a) => `\`${a}\``).join(", ") || "—",
      ]),
    ) +
    "\n\n## What is not a gap\n\nA route that exists but has no browser page, or a\ncapability no role holds, is a design choice, not an inconsistency. The\none-file rule for this page: it changes only with a source change, not with a\ndocumentation edit.\n",
);

write(
  "docs/reference/api/index.md",
  header(
    "HTTP API reference",
    "The console serves two HTTP surfaces from one implementation:\n\n" +
      "- **Public v1** (`/api/v1`) authenticates with a bearer token and is the\n  stable contract. Its machine-readable form is [`v1.json`](../openapi/v1.json).\n" +
      "- **Console** (`/api`) authenticates with a session cookie or Basic auth and\n  serves the console's own pages and `atum`. Its machine-readable form is\n  [`console.json`](../openapi/console.json).\n\n" +
      "The pages below are generated from `console/lib/openapi.js`, the same module\nthat produces the served document. A shared route (memory, archive, backups)\nis defined once and lists both mounts, so the two surfaces cannot drift apart\nin prose.\n\n" +
      "Each operation states its authority in `x-auth`: `capability` (the named\ncapability), `public` (answered before the gate, by method and path), or\n`console` (the console password or an admin session, then the capability).\n\n" +
      "Authentication, the error envelopes, pagination and the streaming protocols\nthat OpenAPI cannot express are described in\n[API conventions](conventions.md) and\n[protocols](protocols.md).",
  ) +
    "\n## Domains\n\n" +
    table(
      ["Domain", "Operations", "What it covers"],
      written.map((w) => [
        `[${w.tag}](${w.file.split("/").pop()})`,
        String(w.count),
        TAGS.find((t) => t.name === w.tag).description,
      ]),
    ) +
    "\n\n## Reference\n\n" +
    table(
      ["Artifact", "What it is"],
      [
        ["[v1.json](../openapi/v1.json)", "the public contract, OpenAPI 3.1"],
        ["[console.json](../openapi/console.json)", "the console's own contract, OpenAPI 3.1"],
        ["[route coverage](coverage.md)", "capability table versus contract"],
        ["[known gaps](known-gaps.md)", "documented inconsistencies in the source"],
        ["[protocols](protocols.md)", "terminal SSE and MCP transport, in prose"],
      ],
    ) +
    "\n",
);

if (check) {
  if (out.length) {
    console.error(out.join("\n"));
    process.exit(1);
  }
  console.log("docs: generated reference is current");
} else {
  console.log(out.join("\n"));
}
