// The route inventory the authorization tests and the audit matrix share.
//
// It is read from the source that routes, not transcribed: a handler added
// without a capability rule is the defect these tests exist to catch, so the
// list has to come from the code. v1.js is transcribed because its dispatch
// nests method tests inside `if (one) {}` blocks; the docs gate already checks
// that those paths exist in the contract, and the table comparison below is
// what the matrix is built from.
import { readFileSync } from "node:fs";
import { normalise, samplePaths } from "../../scripts/docs/routes.mjs";

const root = new URL("../", import.meta.url);
export const read = (name) => readFileSync(new URL(name, root), "utf8");

// The source from a block's opening `{` to its matching `}`. Used for the
// dispatch style that tests the method inside `if (one) { ... }`.
function blockAt(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  return source.slice(open);
}

// Route matchers in server.js: `path === "..."` and `const m = path.match(/.../)`
// followed by a method test. The source is flattened first, because several
// conditions span lines.
function handlersFrom(source, { prefix = "", methodVar = "req.method" } = {}) {
  const flat = String(source)
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/\s+/g, " ");
  const out = [];
  const add = (method, pattern) => {
    for (const sample of samplePaths(pattern)) out.push([method, normalise(`${prefix}${sample}`)]);
  };

  for (const m of flat.matchAll(/if \(path === "([^"]+)" && req\.method === "([A-Z]+)"\)/g)) {
    out.push([m[2], normalise(m[1])]);
  }
  for (const m of flat.matchAll(/if \(path === "([^"]+)" && \(req\.method === "([A-Z]+)" \|\| req\.method === "([A-Z]+)"\)\)/g)) {
    out.push([m[2], normalise(m[1])], [m[3], normalise(m[1])]);
  }

  // A named matcher is associated with the methods tested on it.
  for (const m of flat.matchAll(/const (\w+) = path\.match\(\/(.+?)\/[a-z]*\);/g)) {
    const [, name, body] = m;
    const pattern = new RegExp(body);
    const one = new RegExp(`if \\(${name} && ${methodVar} === "([A-Z]+)"\\)`, "g");
    for (const hit of flat.matchAll(one)) add(hit[1], pattern);
    const two = new RegExp(
      `if \\(${name} && \\(${methodVar} === "([A-Z]+)" \\|\\| ${methodVar} === "([A-Z]+)"\\)\\)`,
      "g",
    );
    for (const hit of flat.matchAll(two)) add(hit[1], pattern), add(hit[2], pattern);

    // `if (one) { if (method === "GET") ... if (method === "DELETE") ... }`
    // (the v1 instance route is written this way).
    for (const hit of flat.matchAll(new RegExp(`if \\(${name}\\) \\{`, "g"))) {
      const open = hit.index + hit[0].length - 1;
      const block = blockAt(flat, open);
      for (const m of block.matchAll(new RegExp(`if \\(${methodVar} === "([A-Z]+)"\\)`, "g"))) {
        add(m[1], pattern);
      }
    }
  }
  return out;
}

// The shared mounts answer under their own prefix; parse them the same way.
function delegated(mount, file) {
  const flat = String(read(file))
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/\s+/g, " ");
  const out = [];
  for (const m of flat.matchAll(/rest === "([^"]+)" && method === "([A-Z]+)"/g)) {
    out.push([m[2], normalise(`${mount}${m[1]}`)]);
  }
  for (const m of flat.matchAll(/const (\w+) = rest\.match\(\/(.+?)\/[a-z]*\);/g)) {
    const [, name, body] = m;
    const one = new RegExp(`if \\(${name} && method === "([A-Z]+)"\\)`, "g");
    for (const hit of flat.matchAll(one)) {
      for (const sample of samplePaths(new RegExp(body))) {
        out.push([hit[1], normalise(`${mount}${sample}`)]);
      }
    }
    for (const hit of flat.matchAll(new RegExp(`if \\(${name}\\) \\{`, "g"))) {
      const open = hit.index + hit[0].length - 1;
      const block = blockAt(flat, open);
      for (const m of block.matchAll(/if \(method === "([A-Z]+)"\)/g)) {
        for (const sample of samplePaths(new RegExp(body))) {
          out.push([m[1], normalise(`${mount}${sample}`)]);
        }
      }
    }
  }
  return out;
}

export const consoleHandlers = [
  ...handlersFrom(read("server.js")),
  ...delegated("/api/rag", "lib/rag-routes.js"),
  ...delegated("/api/history", "lib/history-routes.js"),
];

// Transcribed from lib/v1.js. The nested `if (one) { if (method === ...) }`
// blocks are why this is not parsed; each entry was checked against the
// dispatch by hand.
export const v1Handlers = [
  ["GET", "/api/v1/health"], ["GET", "/api/v1/openapi.json"],
  ["GET", "/api/v1"], ["GET", "/api/v1/"],
  ["GET", "/api/v1/tokens"], ["POST", "/api/v1/tokens"],
  ["GET", "/api/v1/tokens/{}"], ["DELETE", "/api/v1/tokens/{}"],
  ["GET", "/api/v1/me"], ["GET", "/api/v1/models"], ["GET", "/api/v1/versions"],
  ["GET", "/api/v1/instances"], ["POST", "/api/v1/instances"],
  ["GET", "/api/v1/instances/{}"], ["DELETE", "/api/v1/instances/{}"],
  ["POST", "/api/v1/instances/{}/hibernate"], ["POST", "/api/v1/instances/{}/wake"],
  ["POST", "/api/v1/instances/{}/upgrade"], ["POST", "/api/v1/instances/{}/prompt"],
  ["GET", "/api/v1/instances/{}/messages"], ["GET", "/api/v1/instances/{}/logs"],
  ["GET", "/api/v1/instances/{}/files"], ["POST", "/api/v1/instances/{}/expose"],
  ["DELETE", "/api/v1/instances/{}/expose/8080"],
  ["GET", "/api/v1/instances/{}/usage"], ["GET", "/api/v1/usage"], ["GET", "/api/v1/audit"],
  ["GET", "/api/v1/instances/{}/opencode/{}"],
  ["POST", "/api/v1/instances/{}/opencode/{}"],
  ["PUT", "/api/v1/instances/{}/opencode/{}"],
  ["PATCH", "/api/v1/instances/{}/opencode/{}"],
  ["DELETE", "/api/v1/instances/{}/opencode/{}"],
  ["GET", "/api/v1/rag/status"], ["GET", "/api/v1/rag/documents"],
  ["GET", "/api/v1/rag/documents/{}"], ["GET", "/api/v1/rag/documents/{}/versions/1"],
  ["POST", "/api/v1/rag/search"], ["POST", "/api/v1/rag/scan"],
  ["POST", "/api/v1/rag/documents/batch"], ["PUT", "/api/v1/rag/documents/{}"],
  ["DELETE", "/api/v1/rag/documents/{}"], ["GET", "/api/v1/rag/export"],
  ["POST", "/api/v1/rag/import"], ["GET", "/api/v1/history/status"],
  ["GET", "/api/v1/history/instances"], ["GET", "/api/v1/history/search"],
  ["GET", "/api/v1/history/instances/{}/sessions"],
  ["GET", "/api/v1/history/instances/{}/sessions/{}"],
  ["GET", "/api/v1/history/instances/{}/sessions/{}/messages"],
  ["GET", "/api/v1/history/instances/{}/sessions/{}/export"],
  ["GET", "/api/v1/history/export"], ["POST", "/api/v1/history/import"],
  ["POST", "/api/v1/history/sync"],
];

// Served before the capability gate, on purpose. Each is checked separately.
export const CONSOLE_PUBLIC = new Set(["POST /api/login", "POST /api/logout"]);
export const V1_PUBLIC = new Set([
  "GET /api/v1/health",
  "GET /api/v1/openapi.json",
  "GET /api/v1",
  "GET /api/v1/",
]);

// A method is matched as the method it means. HEAD is GET everywhere else in
// the console (the file proxy answers it), so the gate has to do the same.
export const asCapabilityMethod = (method) => (method === "HEAD" ? "GET" : method);

// `samplePaths` reduces every parameter to `{}`. A rule may restrict one to
// digits (`ports/\d+`), so a literal digit is what both forms accept.
export const concrete = (path) => String(path).replaceAll("{}", "1");
