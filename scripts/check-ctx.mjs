// Every shorthand key in a createX({ ... }) context must be in scope: imported
// from lib, or defined in this file. A key that is neither is a ReferenceError
// the moment the module loads, which no unit test sees - the tests pass their
// own context object. This is how a console rollout crash-looped once.
//
// Run with the repository root as the argument.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const root = process.argv[2] || ".";
const src = readFileSync(resolve(root, "console/server.js"), "utf8");

const imported = new Set();
for (const m of src.matchAll(/import \{([\s\S]*?)\} from "\.\/[^"]+";/g)) {
  for (const part of m[1].split(",")) {
    const name = part.trim().split(/\s+as\s+/).pop().trim();
    if (name) imported.add(name);
  }
}
// Things defined at the top level of this file.
const defined = new Set();
for (const m of src.matchAll(/^(?:async )?function ([a-zA-Z_]\w*)/gm)) defined.add(m[1]);
for (const m of src.matchAll(/^(?:const|let|var) ([a-zA-Z_]\w*)/gm)) defined.add(m[1]);

const problems = [];
for (const m of src.matchAll(/create(?:V1|Mcp)\(\{/g)) {
  const start = m.index;
  let depth = 0, end = start;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    if (src[i] === "}") { depth--; if (depth === 0) { end = i; break; } }
  }
  const body = src.slice(start, end);
  for (const k of body.matchAll(/(?:^|\n)\s{2}([a-zA-Z_]\w*),\s*(?:\n|$)/g)) {
    const name = k[1];
    if (!imported.has(name) && !defined.has(name)) problems.push(name);
  }
}
console.log(
  problems.length
    ? "MISSING: " + [...new Set(problems)].join(", ")
    : "every context key is in scope",
);
process.exit(problems.length ? 1 : 0);
