#!/usr/bin/env node
// check.mjs - the documentation gate. No dependencies, no network.
//
//   node scripts/docs/check.mjs
//
// It answers four questions:
//   1. structure   one H1, no skipped levels, balanced fences, unique anchors
//   2. links       every relative link and anchor resolves
//   3. generated   the committed reference matches the source
//   4. consistency version, tabs, roles, CLI commands, banned claims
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

// Every `oc <verb>` named in the documentation must exist in the script.
const ocText = readFileSync(join(root, "oc"), "utf8");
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
        fail(rel(file), i + 1, `documents "oc ${verb}", which the oc script does not implement`);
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
