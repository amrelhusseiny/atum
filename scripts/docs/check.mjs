#!/usr/bin/env node
// check.mjs - the documentation gate. No dependencies, no network.
//
//   node scripts/docs/check.mjs
//
// It answers five questions:
//   1. structure   one H1, no skipped levels, balanced fences, unique anchors
//   2. links       every relative link and anchor resolves
//   3. generated   the committed reference matches the source
//   4. consistency version, tabs, roles, CLI commands, banned claims
//   5. contract    the OpenAPI documents are internally sound and agree with
//                  the capability table and the routes server.js serves
//
// A failure names the file and the line. Nothing is auto-fixed; a broken claim
// should stop a merge, not be rewritten by a tool.

import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const failures = [];
const notes = [];
const fail = (file, line, message) => failures.push(`${file}:${line}: ${message}`);
const rel = (p) => relative(root, p).split("\\").join("/");

// --- which files are in scope ---------------------------------------------
function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith(".md")) out.push(full);
  }
  return out;
}

const docsFiles = walk(join(root, "docs"));
const readme = join(root, "README.md");
// Root documents that link into the docs are checked for links and claims, but
// not for heading structure: CHANGELOG.md is a historical record and is
// normalised in a later milestone.
const rootDocs = ["CONTRIBUTING.md", "SECURITY.md", "ROADMAP.md"]
  .map((f) => join(root, f))
  .filter((f) => existsSync(f));
const checked = [readme, ...rootDocs, ...docsFiles];

// Root documents are legacy and are normalised later; they are checked for
// links only, not for heading structure. See docs/_meta/migration-ledger.md.
const structureScope = new Set([readme, ...docsFiles]);

// --- markdown parsing ------------------------------------------------------
function parse(file) {
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n");
  const headings = [];
  const links = [];
  const images = [];
  let fence = null;
  let inFence = false;

  lines.forEach((raw, i) => {
    const line = i + 1;
    if (inFence) {
      if (raw.startsWith(fence)) inFence = false;
      return;
    }
    const open = raw.match(/^(`{3,}|~{3,})/);
    if (open) {
      inFence = true;
      fence = open[1];
      return;
    }
    const h = raw.match(/^(#{1,6})\s+(.*?)\s*$/);
    if (h) headings.push({ level: h[1].length, text: h[2], line });

    // Links and images inside an inline code span are examples, not links.
    const scan = raw.replace(/`[^`]*`/g, "");
    for (const m of scan.matchAll(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      images.push({ alt: m[1], target: m[2], line });
    }
    for (const m of scan.matchAll(/\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      if (m[2].startsWith("!")) continue;
      links.push({ text: m[1], target: m[2], line });
    }
  });

  return { text, lines, headings, links, images };
}

// GitHub's anchor algorithm, near enough: lowercase, strip punctuation and
// inline formatting, spaces to hyphens.
function slug(text) {
  return text
    .toLowerCase()
    .replace(/`/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

// --- 1. structure ----------------------------------------------------------
const anchors = new Map();

for (const file of structureScope) {
  const { text, lines, headings } = parse(file);
  const htmlH1 = rel(file) === "README.md" ? (text.match(/<h1\b/gi) || []).length : 0;
  const h1 = headings.filter((h) => h.level === 1);
  if (h1.length + htmlH1 !== 1) {
    fail(rel(file), 1, `expected exactly one H1, found ${h1.length + htmlH1}`);
  } else if (htmlH1 === 0 && headings[0].level !== 1) {
    fail(rel(file), headings[0].line, "the first heading is not an H1");
  }

  let previous = 0;
  const seen = new Map();
  for (const h of headings) {
    if (previous && h.level > previous + 1) {
      fail(rel(file), h.line, `heading level jumps from H${previous} to H${h.level}: "${h.text}"`);
    }
    previous = h.level;
    const s = slug(h.text);
    if (seen.has(s)) {
      fail(rel(file), h.line, `duplicate heading anchor "#${s}" (first at line ${seen.get(s)})`);
    } else {
      seen.set(s, h.line);
    }
  }
  anchors.set(file, seen);

  if ((text.match(/^```/gm) || []).length % 2 !== 0) {
    fail(rel(file), lines.length, "unbalanced code fence");
  }
  if (!text.endsWith("\n")) fail(rel(file), lines.length, "no trailing newline");
}

// --- 2. links --------------------------------------------------------------
function anchorSet(file) {
  if (anchors.has(file)) return anchors.get(file);
  const a = new Map();
  for (const h of parse(file).headings) a.set(slug(h.text), h.line);
  anchors.set(file, a);
  return a;
}

function targetFile(from, target) {
  const clean = target.split("#")[0].split("?")[0];
  if (!clean) return from;
  const abs = resolve(dirname(from), clean);
  if (existsSync(abs)) {
    if (statSync(abs).isDirectory()) {
      for (const index of ["index.md", "README.md"]) {
        const candidate = join(abs, index);
        if (existsSync(candidate)) return candidate;
      }
      return abs;
    }
    return abs;
  }
  return null;
}

for (const file of checked) {
  const { links, images } = parse(file);
  for (const link of links) {
    const target = link.target.replace(/^<|>$/g, "");
    if (/^(https?:|mailto:|tel:)/.test(target)) continue;
    if (target.startsWith("/")) {
      fail(rel(file), link.line, `absolute path link "${target}" breaks on a fork; use a relative path`);
      continue;
    }
    const resolved = targetFile(file, target);
    if (!resolved) {
      fail(rel(file), link.line, `link target does not exist: "${target}"`);
      continue;
    }
    if (!existsSync(resolved)) {
      fail(rel(file), link.line, `link target is a directory without an index: "${target}"`);
      continue;
    }
    const hash = target.includes("#") ? target.split("#")[1] : "";
    if (hash && resolved.endsWith(".md")) {
      if (!anchorSet(resolved).has(hash)) {
        fail(rel(file), link.line, `anchor "#${hash}" does not exist in ${rel(resolved)}`);
      }
    }
  }

  for (const img of images) {
    if (/^https?:/.test(img.target)) {
      notes.push(`${rel(file)}:${img.line}: external image (no offline check)`);
      continue;
    }
    const resolved = targetFile(file, img.target);
    if (!resolved) fail(rel(file), img.line, `image does not exist: "${img.target}"`);
    if (img.alt === "" && !img.target.includes("icon")) {
      fail(rel(file), img.line, `image without alt text: "${img.target}"`);
    }
    if (resolved && existsSync(resolved) && statSync(resolved).size > 400 * 1024) {
      fail(rel(file), img.line, `image is larger than 400 KiB: "${img.target}"`);
    }
  }
}

// --- 3. generated reference ------------------------------------------------
try {
  execFileSync(process.execPath, [join(root, "scripts/docs/generate.mjs"), "--check"], {
    encoding: "utf8",
    stdio: "pipe",
  });
} catch (err) {
  for (const line of String(err.stdout || err.stderr || "").trim().split("\n")) {
    if (line.trim()) failures.push(line.trim());
  }
}

// --- 4. consistency --------------------------------------------------------
const version = readFileSync(join(root, "VERSION"), "utf8").trim();
const readmeText = readFileSync(readme, "utf8");

if (!readmeText.includes(`version-${version}-`)) {
  fail("README.md", 1, `the version badge does not match VERSION (${version})`);
}

const app = readFileSync(join(root, "console/src/App.tsx"), "utf8");
const tabs = [...app.matchAll(/\["([a-z]+)", [A-Za-z]+, "([A-Za-z]+)"/g)].map((m) => m[2]);
const consoleGuide = readFileSync(join(root, "docs/guides/using-the-console.md"), "utf8");
for (const tab of tabs) {
  if (!consoleGuide.includes(`**${tab}**`)) {
    fail("docs/guides/using-the-console.md", 1, `the console has a "${tab}" tab that this page does not mention`);
  }
}

const { TOOLS } = await import(join(root, "console/lib/tools.js"));
const { ROLES } = await import(join(root, "console/lib/users.js"));
const mcpPage = readFileSync(join(root, "docs/reference/mcp-tools.md"), "utf8");
for (const tool of TOOLS) {
  if (!mcpPage.includes(tool.name)) {
    fail("docs/reference/mcp-tools.md", 1, `missing generated tool ${tool.name}`);
  }
}
const rolesPage = readFileSync(join(root, "docs/reference/roles-and-capabilities.md"), "utf8");
for (const role of Object.keys(ROLES)) {
  if (!rolesPage.includes(`\`${role}\``)) {
    fail("docs/reference/roles-and-capabilities.md", 1, `missing generated role ${role}`);
  }
}

// Every `atum <verb>` named in the documentation must exist in the script.
const ocText = readFileSync(join(root, "atum"), "utf8");
const ocVerbs = new Set();
for (const m of ocText.matchAll(/^\s{2}([a-z|_-]+)\)/gm)) {
  for (const verb of m[1].split("|")) {
    if (/^[a-z][a-z-]*$/.test(verb)) ocVerbs.add(verb);
  }
}
for (const file of checked) {
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    for (const m of line.matchAll(/\boc ([a-z][a-z-]*)/g)) {
      const verb = m[1];
      if (["is", "and", "or", "the", "to", "a", "an"].includes(verb)) continue;
      if (!ocVerbs.has(verb)) {
        fail(rel(file), i + 1, `documents "atum ${verb}", which the atum script does not implement`);
      }
    }
  });
}

// Claims that were removed must not come back.
const banned = [
  [/\b(fourteen|sixteen|twenty-two|22) MCP tools\b/i, "a hand-written MCP tool count"],
  [/a dashboard with four tabs/i, "the tab count (there are nine)"],
  [/\bharness\b.*\bpi\b|\bpi\b.*\bcommandcode\b/i, "the removed harness parameter"],
];
const bannedAllow = new Set(["docs/_meta/migration-ledger.md"]);
for (const file of checked) {
  if (bannedAllow.has(rel(file))) continue;
  const text = readFileSync(file, "utf8");
  text.split("\n").forEach((line, i) => {
    for (const [re, why] of banned) {
      if (re.test(line)) fail(rel(file), i + 1, `banned claim: ${why}`);
    }
  });
}

// The IP allowlist may only be described as missing.
const allow = new Set([
  "docs/reference/feature-status.md",
  "docs/reference/supported-environments.md",
  "docs/explanation/isolation-and-network.md",
  "docs/_meta/migration-ledger.md",
  "ROADMAP.md",
  "SECURITY.md",
]);
for (const file of checked) {
  if (allow.has(rel(file))) continue;
  const text = readFileSync(file, "utf8");
  text.split("\n").forEach((line, i) => {
    if (/CONSOLE_IP_ALLOWLIST/.test(line)) {
      fail(rel(file), i + 1, "CONSOLE_IP_ALLOWLIST does not exist; describe it as a limitation only");
    }
  });
}

// No unsupported marketing vocabulary.
const marketing = /\b(production-ready|battle-tested|enterprise-grade|blazing|world-class|seamless(ly)?|revolutionary)\b/i;
for (const file of checked) {
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    if (marketing.test(line)) fail(rel(file), i + 1, `marketing claim: "${line.trim().slice(0, 60)}"`);
  });
}

// --- 5. the HTTP contract --------------------------------------------------
// A syntactically valid OpenAPI file is not proof that the API works. These
// checks make the contract answer three harder questions: does every reference
// resolve, does every documented operation correspond to the capability table,
// and is every declared gap still a gap? Runtime behaviour is covered by the
// unit tests; the gate covers drift between the contract and the routes.
const { v1Document, consoleDocument, KNOWN_GAPS } = await import(
  join(root, "console/lib/openapi.js")
);
const { ROUTE_CAPABILITIES, V1_CAPABILITIES } = await import(join(root, "console/lib/access.js"));
const {
  compareRoutes,
  isPublicOperation,
  normalise,
  operations,
  servedPaths,
  NOT_OPERATIONS,
  PUBLIC_OPERATIONS,
} = await import(join(root, "scripts/docs/routes.mjs"));

const v1Doc = v1Document("https://console.example.com");
const consoleDoc = consoleDocument("https://console.example.com");
const documents = [
  { surface: "v1", doc: v1Doc, file: "docs/reference/openapi/v1.json" },
  { surface: "console", doc: consoleDoc, file: "docs/reference/openapi/console.json" },
];

function resolveRef(doc, pointer) {
  if (!pointer.startsWith("#/")) return null;
  let node = doc;
  for (const part of pointer.slice(2).split("/")) {
    node = node?.[part.replace(/~1/g, "/").replace(/~0/g, "~")];
    if (node === undefined) return null;
  }
  return node;
}

function inspect(doc, file) {
  if (!/^3\.1\./.test(String(doc.openapi))) {
    fail(file, 1, `openapi must be 3.1.x, found ${doc.openapi}`);
  }
  if (!doc.info?.title || !doc.info?.version) fail(file, 1, "info.title and info.version are required");
  if (!doc.paths || !Object.keys(doc.paths).length) fail(file, 1, "no paths");

  const tags = new Set((doc.tags || []).map((t) => t.name));
  const ids = new Map();
  const refs = [];

  const visit = (node, at) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach((v, i) => visit(v, `${at}/${i}`));
      return;
    }
    if (node.$ref) refs.push({ pointer: node.$ref, at });
    if (node.nullable !== undefined) {
      fail(file, 1, `3.1 has no 'nullable' keyword at ${at}; use a type array`);
    }
    if (Array.isArray(node.required) && node.properties) {
      for (const name of node.required) {
        if (!(name in node.properties)) {
          fail(file, 1, `required field '${name}' is not in properties at ${at}`);
        }
      }
    }
    for (const [key, value] of Object.entries(node)) visit(value, `${at}/${key}`);
  };
  visit(doc, "");

  for (const ref of refs) {
    if (!resolveRef(doc, ref.pointer)) {
      fail(file, 1, `unresolved $ref ${ref.pointer} at ${ref.at}`);
    }
  }

  for (const [route, item] of Object.entries(doc.paths)) {
    if (!route.startsWith("/")) fail(file, 1, `path '${route}' does not start with /`);
    const holes = [...route.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
    for (const [method, operation] of Object.entries(item)) {
      if (!["get", "put", "post", "delete", "patch", "head", "options"].includes(method)) continue;
      const where = `${method.toUpperCase()} ${route}`;
      if (!operation.summary) fail(file, 1, `${where} has no summary`);
      if (!operation.operationId) fail(file, 1, `${where} has no operationId`);
      else if (ids.has(operation.operationId)) {
        fail(file, 1, `duplicate operationId '${operation.operationId}' (${where} and ${ids.get(operation.operationId)})`);
      } else ids.set(operation.operationId, where);
      if (!["released", "unreleased", "mixed"].includes(operation["x-release"])) {
        fail(file, 1, `${where} has no valid x-release`);
      }
      if (!("x-capability" in operation)) fail(file, 1, `${where} has no x-capability`);
      if (!(operation.tags || []).length) fail(file, 1, `${where} has no tag`);
      for (const tag of operation.tags || []) {
        if (!tags.has(tag)) fail(file, 1, `${where} uses undeclared tag '${tag}'`);
      }
      const statuses = Object.keys(operation.responses || {});
      if (!statuses.length) fail(file, 1, `${where} documents no responses`);
      for (const status of statuses) {
        if (!/^\d{3}$|^default$/.test(status)) fail(file, 1, `${where} has response '${status}'`);
        const response = operation.responses[status];
        if (!response?.description) fail(file, 1, `${where} response ${status} has no description`);
      }
      if (!statuses.some((s) => /^2\d\d$/.test(s))) fail(file, 1, `${where} has no success response`);
      const explicitlyOpen = Array.isArray(operation.security) && operation.security.length === 0;
      if (!explicitlyOpen && !statuses.some((s) => /^4\d\d$/.test(s))) {
        fail(file, 1, `${where} has no client error response`);
      }

      const params = operation.parameters || [];
      for (const name of holes) {
        const found = params.find((v) => v.in === "path" && v.name === name);
        if (!found) fail(file, 1, `${where} does not declare path parameter '{${name}}'`);
        else if (!found.required) fail(file, 1, `${where} path parameter '${name}' is not required`);
      }
      for (const v of params) {
        if (!v.name || !v.in || !v.schema) fail(file, 1, `${where} has an incomplete parameter`);
      }
    }
  }
}

for (const { doc, file } of documents) {
  inspect(doc, file);
  const committed = JSON.parse(readFileSync(join(root, file), "utf8"));
  if (JSON.stringify(committed) !== JSON.stringify(doc)) {
    fail(file, 1, "the committed OpenAPI document is stale; run node scripts/docs/generate.mjs");
  }
}

// The nine domain pages the reference promises.
const domains = [
  "authentication",
  "sandbox-lifecycle",
  "providers-and-secrets",
  "ssh-and-terminal",
  "backup-and-recovery",
  "history-and-memory",
  "rag",
  "usage-and-metrics",
  "administration",
];
const apiIndex = readFileSync(join(root, "docs/reference/api/index.md"), "utf8");
for (const domain of domains) {
  const file = `docs/reference/api/${domain}.md`;
  if (!existsSync(join(root, file))) fail(file, 1, "missing generated domain page");
  if (!apiIndex.includes(`(${domain}.md)`)) {
    fail("docs/reference/api/index.md", 1, `the index does not link ${domain}.md`);
  }
}

// Route drift: the capability table is the route inventory. Public operations
// are named by method and path, never by path alone: GET /api/v1/health being
// open must not make POST /api/v1/health open too.
const AUTH_KINDS = new Set(["capability", "public", "console"]);
const gapKey = (g) => `${g.method} ${g.path.replace(/\{[^}]*\}/g, "{}")}`;
for (const { surface, doc } of documents) {
  const table = surface === "v1" ? V1_CAPABILITIES : ROUTE_CAPABILITIES;
  const gaps = new Set(KNOWN_GAPS.filter((g) => g.surface === surface).map(gapKey));
  const cmp = compareRoutes({ docs: doc, table, surface });

  // Every operation states how it is authorized. A null capability is only
  // acceptable when `x-auth` names the other authority; it is not a general
  // exemption from the capability comparison.
  for (const op of cmp.documented) {
    const where = `${surface}: ${op.method} ${op.path}`;
    const auth = op.operation["x-auth"];
    const cap = op.operation["x-capability"];
    if (!AUTH_KINDS.has(auth)) {
      fail(
        "console/lib/openapi.js",
        1,
        `${where} says x-auth '${auth}'; expected one of ${[...AUTH_KINDS].join(", ")}`,
      );
      continue;
    }
    if (auth === "capability" && !cap) {
      fail("console/lib/openapi.js", 1, `${where} is capability-authorized but has no x-capability`);
    }
    if (auth === "public" && cap) {
      fail(
        "console/lib/openapi.js",
        1,
        `${where} is public but claims x-capability '${cap}'`,
      );
    }
    if (auth === "console" && !cap) {
      fail(
        "console/lib/openapi.js",
        1,
        `${where} is console-authorized but names no capability; the handler still checks one`,
      );
    }
    if (auth === "public") {
      if (!isPublicOperation(op.method, op.key)) {
        fail(
          "console/lib/openapi.js",
          1,
          `${where} is documented public but is not in PUBLIC_OPERATIONS`,
        );
      }
      if ((op.operation.security || []).length) {
        fail("console/lib/openapi.js", 1, `${where} is public but declares a security requirement`);
      }
    }
    if (auth === "console") {
      const schemes = new Set((op.operation.security || []).flatMap((s) => Object.keys(s)));
      if (!schemes.has("consolePassword") || schemes.has("bearerAuth")) {
        fail(
          "console/lib/openapi.js",
          1,
          `${where} is console-authorized but its security is not the console password/session`,
        );
      }
    }
  }

  for (const rule of cmp.unmatchedRules) {
    const key = `${rule.method} ${rule.key}`;
    if (gaps.has(key) || isPublicOperation(rule.method, rule.key)) continue;
    fail(
      "docs/reference/api/coverage.md",
      1,
      `${surface}: ${rule.method} ${rule.sample} is in the capability table but not in the contract`,
    );
  }
  for (const op of cmp.unmatchedDocs) {
    const key = `${op.method} ${op.key}`;
    if (gaps.has(key) || isPublicOperation(op.method, op.key)) continue;
    fail(
      "docs/reference/api/coverage.md",
      1,
      `${surface}: ${op.method} ${op.path} is documented but has no capability rule`,
    );
  }
  for (const { op, rule } of cmp.pairs) {
    if (op.operation["x-auth"] === "public") continue;
    if (!op.operation["x-capability"]) continue;
    if (op.operation["x-capability"] !== rule.capability) {
      fail(
        "console/lib/openapi.js",
        1,
        `${surface}: ${op.method} ${op.path} says ${op.operation["x-capability"]}, the table says ${rule.capability}`,
      );
    }
  }
}

// A public designation that no longer names a documented operation is a stale
// exemption, and a future route could hide behind it.
for (const key of PUBLIC_OPERATIONS) {
  const [method, path] = key.split(" ");
  const surface = path.startsWith("/api/v1") ? "v1" : "console";
  const doc = surface === "v1" ? v1Doc : consoleDoc;
  const documented = operations(doc, surface).some(
    (op) => op.method === method && op.key === normalise(path),
  );
  if (!documented) {
    fail("scripts/docs/routes.mjs", 1, `public operation '${key}' is not in the ${surface} contract`);
  }
}

// Token management is the one operation family whose documented authority is
// not a capability. The source must check that credential in the handler, and
// must not fall back to the bearer caller while doing it.
const v1Source = readFileSync(join(root, "console/lib/v1.js"), "utf8");
const tokenAt = v1Source.indexOf('path.startsWith("/api/v1/tokens")');
const tokenEnd = v1Source.indexOf("const allowedMethods", tokenAt);
if (tokenAt < 0 || tokenEnd < 0) {
  fail("console/lib/v1.js", 1, "the token route block moved; update the docs gate");
} else {
  const block = v1Source.slice(tokenAt, tokenEnd);
  if (!/consoleAdmin\(req\)/.test(block)) {
    fail("console/lib/v1.js", 1, "token routes do not check the console administrator credential");
  }
  if (/caller\(req\)/.test(block)) {
    fail("console/lib/v1.js", 1, "token routes consult the bearer caller; a token must not manage tokens");
  }
}

// The capability table is written by hand next to the server, so a route the
// server serves and the table forgot is invisible to the comparison above.
// Read the server's own matchers: that is the other statement of what it does.
const server = servedPaths(readFileSync(join(root, "console/server.js"), "utf8"));
if (server.scanned < 20) {
  fail(
    "scripts/docs/routes.mjs",
    1,
    `only ${server.scanned} route matchers were readable in console/server.js; the scanner probably stopped understanding the file`,
  );
}
const gapPaths = new Set(KNOWN_GAPS.filter((g) => g.surface === "console").map((g) => normalise(g.path)));
const documentedConsole = new Set(Object.keys(consoleDoc.paths).map(normalise));
// NOT_OPERATIONS is shared with the generator: a matcher form that is not a
// route of its own, such as `/i/<name>/workspace` with no file.
for (const route of server.paths) {
  // The public v1 surface has its own document; a literal server.js uses to
  // route it is not a console operation.
  if (route === "/api/v1" || route.startsWith("/api/v1/")) continue;
  if (documentedConsole.has(route) || gapPaths.has(route) || NOT_OPERATIONS.has(route)) continue;
  fail(
    "console/server.js",
    1,
    `${route} is served but has no operation in the console contract and no known gap`,
  );
}

// The gap list is a decision, not a dumping ground. A gap that closes must be
// removed; a new one must be added deliberately.
const expectedGaps = [
  "GET /i/{}/port/{}/{}",
];
const gapKeys = KNOWN_GAPS.map(gapKey);
for (const key of gapKeys) {
  if (!expectedGaps.includes(key)) {
    fail("console/lib/openapi.js", 1, `new undocumented gap '${key}': decide, then add it to expectedGaps`);
  }
}
for (const key of expectedGaps) {
  if (!gapKeys.includes(key)) {
    fail("console/lib/openapi.js", 1, `declared gap '${key}' disappeared without the route becoming real`);
  }
}
for (const gap of KNOWN_GAPS) {
  const doc = gap.surface === "v1" ? v1Doc : consoleDoc;
  const documented = Boolean(doc.paths[gap.path]?.[gap.method.toLowerCase()]);
  const table = gap.surface === "v1" ? V1_CAPABILITIES : ROUTE_CAPABILITIES;
  const inTable = table.some(
    (r) =>
      (r.method === gap.method || r.method === "ALL") &&
      r.pattern.test(gap.path.replace(/\{[^}]*\}/g, "x")),
  );
  if (gap.kind === "missing" && documented) {
    fail("console/lib/openapi.js", 1, `${gap.method} ${gap.path} is now documented; remove its known gap`);
  }
  if (gap.kind === "uncovered" && inTable) {
    fail("console/lib/openapi.js", 1, `${gap.method} ${gap.path} now has a capability rule; remove its known gap`);
  }
  if (gap.kind === "stale-doc" && documented) {
    fail("console/lib/openapi.js", 1, `${gap.method} ${gap.path} is documented but was a stale route`);
  }
}

// The generated pages must not still describe the stale proxy routes.
for (const file of walk(join(root, "docs"))) {
  const text = readFileSync(file, "utf8");
  if (
    /\/i\/[^\s`]*\/port\//.test(text) &&
    !rel(file).endsWith("known-gaps.md") &&
    !rel(file).endsWith("coverage.md")
  ) {
    fail(rel(file), 1, "documents the removed /i/<name>/port/ proxy; published apps have their own host");
  }
}

// --- report ----------------------------------------------------------------
for (const note of notes) console.log(`note: ${note}`);

if (failures.length) {
  console.error(`\ndocs: ${failures.length} problem(s)\n`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}

console.log(
  `docs: ${checked.length} files, ${anchors.size} anchor sets, ${failures.length} problems`,
);
