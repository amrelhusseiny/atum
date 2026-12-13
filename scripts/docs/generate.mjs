#!/usr/bin/env node
// generate.mjs - write the reference pages that must not drift from the code.
//
// Four pages are derived, never typed:
//   reference/mcp-tools.md              console/lib/tools.js
//   reference/roles-and-capabilities.md console/lib/users.js + tools.js
//   reference/cli-oc.md                 the header of the `oc` script
//   reference/cli-sandbox.md            the header of the `sandbox` script
//   reference/configuration.md          config.env.example + process.env usage
//
//   node scripts/docs/generate.mjs           write them
//   node scripts/docs/generate.mjs --check   fail if the committed copy is stale
//
// --check is what CI runs, so a new MCP tool or a renamed command fails the
// build instead of quietly making the documentation wrong.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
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
    "Every tool the console exposes to an MCP client, over stdio\n(`mcp/console-mcp.mjs`) or HTTP (`POST /mcp`). Both transports read the same\ndefinition in `console/lib/tools.js`, so a tool cannot mean one thing on one\ntransport and another on the other. `tools/list` is filtered by the caller's\nrole: the last column is the capability the tool requires.\n\nThe memory and archive tools belong to features implemented on `main` and\n**not in a tagged release**; see [feature status](feature-status.md).",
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

const ocRows = cliFromHeader("oc", "oc ");
write(
  "docs/reference/cli-oc.md",
  header(
    "`oc` command reference",
    "`oc` talks to the console's HTTP API. It needs no kubectl and no kubeconfig —\nonly the console's URL and a password, from the environment or `~/.ocrc`:\n`OC_CONSOLE`, `OC_USER`, `OC_PASSWORD` (and optionally `OC_CA` for a private\nCA). `oc --help` prints this same list.",
  ) +
    "\n" +
    table(["Command", "What it does"], ocRows) +
    "\n\nAliases: `oc url` is `oc open`, `oc rm` is `oc destroy`, `oc sleep` is\n`oc hibernate`. `oc help` prints the list.\n\nEach command is one call to a route in the\n[HTTP API reference](http-api.md); the command set is parsed from the header of\nthe `oc` script, so it cannot drift.\n",
);

const sandboxRows = cliFromHeader("sandbox", "./sandbox ");
write(
  "docs/reference/cli-sandbox.md",
  header(
    "`sandbox` command reference",
    "`sandbox` is the kubectl-side helper: it reads the instance's Ingress and\nSecrets directly, so it needs a kubeconfig and is meant for the machine that\nruns the cluster (or an SSH session on it). Use\n[`oc`](cli-oc.md) when you only have the console's URL.",
  ) +
    "\n" +
    table(["Command", "What it does"], sandboxRows) +
    "\n\n`./sandbox list` is the default when no command is given.\n",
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
    "[`oc`](cli-oc.md), which is the console's API for the terminal — see\n" +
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

if (check) {
  if (out.length) {
    console.error(out.join("\n"));
    process.exit(1);
  }
  console.log("docs: generated reference is current");
} else {
  console.log(out.join("\n"));
}
