// Names the console *uses* from its own modules but never imports.
//
// Three times now a function was used in server.js without an import - a
// ReferenceError the moment that route ran, which no unit test sees because the
// tests build their own context object. The rollout crash-looped each time.
//
// A full JavaScript scope analyser is out of reach here, and a naive one is
// worse than none (it flagged twenty local variables). This is the precise
// version of the bug: take every name the lib modules export, find the ones
// server.js calls, and require that each is either imported or defined locally.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const root = process.argv[2] || ".";
const libDir = resolve(root, "console/lib");
const serverPath = resolve(root, "console/server.js");
const server = readFileSync(serverPath, "utf8");

// Every name exported by any lib module.
const exported = new Map();
for (const file of readdirSync(libDir).filter((f) => f.endsWith(".js"))) {
  const src = readFileSync(join(libDir, file), "utf8");
  for (const m of src.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)) {
    exported.set(m[1], file);
  }
}

// What server.js imports, with `as` renames resolved to the local name.
const imported = new Set();
for (const m of server.matchAll(/import\s*\{([\s\S]*?)\}\s*from\s*"[^"]+"/g)) {
  for (const part of m[1].split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const local = trimmed.split(/\s+as\s+/).pop().trim();
    if (local) imported.add(local);
  }
}

// What server.js defines itself.
const defined = new Set();
for (const re of [
  /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm,
  /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm,
  /^(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/gm,
]) {
  for (const m of server.matchAll(re)) defined.add(m[1]);
}

// Only names that a lib module exports are in scope for this check, so a local
// variable can never be reported.
const used = new Set();
for (const name of exported.keys()) {
  if (new RegExp(`(?<![.\\w$])${name}\\s*\\(`).test(server)) used.add(name);
}

const missing = [...used].filter((n) => !imported.has(n) && !defined.has(n));

if (missing.length) {
  for (const name of missing.sort()) {
    console.log(`UNDEFINED: ${name}() is used but never imported (exported by lib/${exported.get(name)})`);
  }
  process.exit(1);
}
console.log("every lib function the console calls is imported");
