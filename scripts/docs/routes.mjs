// routes.mjs - turn the capability tables into concrete paths.
//
// access.js is the authoritative route inventory: every browser and v1 route
// has a regex and a capability there. The OpenAPI documents use `{name}` style
// placeholders. Comparing the two needs one normal form, so both sides reduce
// to a path whose parameters are `{}`. This module is the only place that
// knows how; the generator and the gate import it, so a coverage report and a
// drift failure cannot disagree.

// Expand a route regex into the concrete paths it can mean.
//
// The tables are deliberately simple: literal segments, `[^/]+` or `\d+`, and
// small alternations. This is not a regex engine; a pattern it cannot read is
// reported by the caller rather than silently ignored.
export function samplePaths(pattern) {
  let source = String(pattern.source || pattern);
  source = source.replace(/^\^/, "").replace(/\$$/, "");
  source = source.replace(/\\\//g, "/");
  source = source.replace(/\(\?:/g, "(");

  // Expand alternations, including nested ones the tables do not currently
  // use: each `(a|b)` becomes one path per branch.
  let variants = [""];
  let rest = source;
  // One group at a time, including a `?` quantifier. An optional group yields
  // both forms, because the route table uses it to mean two paths: with the
  // tail and without it.
  const group = /\(([^()]*)\)(\?)?/;
  while (true) {
    const m = rest.match(group);
    if (!m) {
      variants = variants.map((v) => v + rest);
      break;
    }
    const before = rest.slice(0, m.index);
    const branches = m[1].includes("|") ? m[1].split("|") : [m[1]];
    if (m[2]) branches.push("");
    variants = variants.flatMap((v) => branches.map((b) => v + before + b));
    rest = rest.slice(m.index + m[0].length);
  }

  return variants
    .map((v) =>
      v
        .replace(/\[\^\/[^\]]*\]\+/g, "{}")
        .replace(/\\d\+/g, "{}")
        .replace(/\.\*/g, "{}")
        .replace(/\\\./g, ".")
        .replace(/\\-/g, "-"),
    )
    .map((v) => (v.endsWith("/") && v !== "/" ? v.slice(0, -1) : v));
}

// `{name}`, `{port}` and `{}` are the same hole.
export function normalise(path) {
  return String(path).replace(/\{[^}]*\}/g, "{}").replace(/\/+$/, "") || "/";
}

// Every operation in a document, flattened.
export function operations(doc, surface) {
  const out = [];
  for (const [route, item] of Object.entries(doc.paths || {})) {
    for (const [method, operation] of Object.entries(item || {})) {
      if (!["get", "put", "post", "delete", "patch", "head", "options"].includes(method)) continue;
      out.push({
        surface,
        method: method.toUpperCase(),
        path: route,
        key: normalise(route),
        operation,
      });
    }
  }
  return out;
}

// Compare documented operations with a capability table.
//
// `open` is the set of paths served before the capability gate (login, health,
// the index). A documented route with no rule is a failure unless it is open or
// an explicitly declared known gap.
export function compareRoutes({ docs, table, surface, open = [] }) {
  const documented = new Map();
  for (const op of operations(docs, surface)) {
    const key = `${op.method} ${op.key}`;
    if (!documented.has(key)) documented.set(key, op);
  }

  const rules = [];
  for (const rule of table) {
    for (const sample of samplePaths(rule.pattern)) {
      rules.push({
        method: rule.method,
        key: normalise(sample),
        prefix: !String(rule.pattern.source).endsWith("$"),
        // A rule whose pattern has an optional group can mean both the short
        // and the long path. Only such a rule may be covered by a document
        // that spells the tail as a parameter.
        optional: /\)\?/.test(String(rule.pattern.source)),
        capability: rule.capability,
        sample,
      });
    }
  }

  const matched = new Set();
  const unmatchedDocs = [];
  const pairs = [];
  for (const [key, op] of documented) {
    const hit = rules.find(
      (r) =>
        (r.method === "ALL" || r.method === op.method) &&
        (r.prefix
          ? op.key.startsWith(r.key)
          : op.key === r.key ||
            (r.key === "/" && op.key === "") ||
            // The document may spell an optional tail as a parameter, which
            // is the only way OpenAPI can express it. Only a rule that really
            // has an optional group may be covered this way, or a collection
            // route would silently absorb its item route.
            (r.optional && op.key === `${r.key}/{}`)),
    );
    if (hit) {
      matched.add(rules.indexOf(hit));
      pairs.push({ op, rule: hit });
    } else unmatchedDocs.push(op);
  }

  const unmatchedRules = rules.filter((r, i) => !matched.has(i));
  return { documented: [...documented.values()], unmatchedDocs, unmatchedRules, pairs };
}

// A stable, human-readable label for a documented operation.
export function label(op) {
  return `${op.method} ${op.path}`;
}

// Every console path literal or anchored regex in server.js, in normal form.
//
// The capability table is written by hand next to the server, so the two can
// drift: a route added to server.js with no table entry is invisible to the
// comparison above. This reads the server's own matchers, which is the only
// other statement of what it serves. It understands the two forms the file
// actually uses (`path === "..."` and `path.match(/^...$/)`); anything else is
// counted so a rewrite that hides routes cannot silently pass.
export function servedPaths(source) {
  const found = new Set();
  let scanned = 0;
  for (const line of String(source).split("\n")) {
    const literal = line.match(/path === "(\/[^"]*)"/);
    if (literal) {
      found.add(normalise(literal[1]));
      scanned += 1;
    }
    // Greedy to the last `/<flags>)` on the line: a pattern may contain an
    // unescaped `/` inside a character class (`[^/]`), which a lazy scanner
    // would take for the closing slash.
    const match = line.match(/path\.match\((\/.*\/[a-z]*)\)/);
    if (match) {
      const body = match[1].match(/^\/(.*)\/([a-z]*)$/);
      if (!body) continue;
      for (const sample of samplePaths(new RegExp(body[1], body[2]))) {
        found.add(normalise(sample));
      }
      scanned += 1;
    }
  }
  return { paths: [...found], scanned };
}

// Paths a matcher accepts that are not operations.
//
// `/i/<name>/workspace` with no file is the workspace file handler answering
// 404 "no file given", not a route of its own; the contract documents the
// `{path}` form. Keeping the list here means the generator and the gate agree
// about what counts as a route.
export const NOT_OPERATIONS = new Set(["/i/{}/workspace"]);

// The operations served before either capability gate, by method and path.
//
// This is the one explicit public designation: a document operation is public
// only if it is here, and a path being public for GET does not make any other
// method public. `/api/v1/` is the compatibility alias of `/api/v1`; normalise
// makes the two the same key.
export const PUBLIC_OPERATIONS = new Set([
  "GET /livez",
  "GET /healthz",
  "POST /api/login",
  "POST /api/logout",
  "GET /api/v1/health",
  "GET /api/v1/openapi.json",
  "GET /api/v1",
]);

export const isPublicOperation = (method, key) =>
  PUBLIC_OPERATIONS.has(`${String(method || "").toUpperCase()} ${normalise(key)}`);
