// core.js pure helpers: YAML splitting, resource naming, path tables and the
// template reader. The cluster client itself is exercised by the live eval.
import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import {
  apiPath,
  collectionPath,
  kindOf,
  nameOf,
  readTemplate,
  splitDocuments,
  webServiceName,
} from "../lib/core.js";

test("splitDocuments keeps real documents and drops separators and comments", () => {
  const yaml = [
    "# a leading comment",
    "---",
    "kind: Secret",
    "metadata:",
    "  name: a",
    "---",
    "",
    "---",
    "kind: Service",
    "metadata:",
    "  name: b",
  ].join("\n");
  assert.deepEqual(splitDocuments(yaml), [
    "kind: Secret\nmetadata:\n  name: a",
    "kind: Service\nmetadata:\n  name: b",
  ]);
});

test("splitDocuments of an empty string is empty", () => {
  assert.deepEqual(splitDocuments(""), []);
  assert.deepEqual(splitDocuments("---\n---\n"), []);
});

test("kindOf and nameOf read a manifest header", () => {
  const doc = "kind: Deployment\nmetadata:\n  name: opencode-demo\n";
  assert.equal(kindOf(doc), "Deployment");
  assert.equal(nameOf(doc), "opencode-demo");
  assert.equal(kindOf("no kind here"), "");
  assert.equal(nameOf("kind: Secret"), "");
});

test("kind and collection paths cover every kind the templates use", () => {
  const kinds = ["Secret", "ConfigMap", "Service", "Ingress", "Deployment"];
  for (const kind of kinds) {
    assert.match(apiPath(kind, "x"), /\/x$/);
    assert.ok(collectionPath(kind).endsWith("s") || collectionPath(kind).endsWith("es"));
  }
  assert.equal(apiPath("Unknown", "x"), null);
  assert.equal(collectionPath("Unknown"), null);
  assert.equal(apiPath("Ingress", "x").includes("networking.k8s.io"), true);
});

test("the web service name is derived, not stored", () => {
  assert.equal(webServiceName("demo"), "opencode-demo-web");
});

test("a missing template reads as an empty string", () => {
  const previous = process.env.TEMPLATE_FILE;
  process.env.TEMPLATE_FILE = "/nonexistent/template.yaml";
  try {
    assert.equal(readTemplate(), "");
  } finally {
    if (previous === undefined) delete process.env.TEMPLATE_FILE;
    else process.env.TEMPLATE_FILE = previous;
  }
});

test("a cluster call cannot hang forever", async () => {
  // No K8S_API in a unit process, so this only proves the constant and the
  // wiring; the timeout itself is exercised by the live check below.
  const { K8S_TIMEOUT_MS } = await import("../lib/core.js");
  assert.ok(Number.isFinite(K8S_TIMEOUT_MS) && K8S_TIMEOUT_MS > 0);
  assert.ok(K8S_TIMEOUT_MS <= 60000, "a console request should not wait a minute");
});

test("the cluster client passes a signal on every request", async () => {
  // Read the source to prove the timeout is on the shared helper rather than
  // on one caller: a new caller must inherit it.
  const source = readFileSync(new URL("../lib/core.js", import.meta.url), "utf8");
  assert.match(source, /signal:\s*options\.signal\s*\|\|\s*AbortSignal\.timeout\(K8S_TIMEOUT_MS\)/);
});

test("a terminal whose page vanished is reaped, not leaked", () => {
  // A crashed tab never sends DELETE. Without a sweep the PTY would live in
  // the instance until the console restarts - verified by opening three
  // terminals and never closing them.
  const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.match(source, /function reapIdleTerminals\(\)/);
  assert.match(source, /setInterval\(reapIdleTerminals/, "the sweep must be scheduled");
  assert.match(source, /terminalSweep\.unref\?\.\(\)/, "the sweep must not hold the process open");
  // Only a terminal with no listener is reaped; one the page is still using
  // must survive.
  assert.match(source, /if \(session\.clients\.size > 0\) continue;/);
});

test("a failed terminal start closes the shell it opened", () => {
  const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const failed = source.slice(source.indexOf("} catch (err) {\n    // The terminal never opened"));
  assert.match(failed.slice(0, 400), /await terminalStop\(id\)/);
});

test("the console logs route honours and clamps tail", () => {
  // The page asks for a few hundred lines. Before this, the route ignored
  // ?tail entirely and always streamed the default.
  const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const route = source.slice(source.indexOf('const logsMatch = path.match'));
  const window = route.slice(0, 900);
  assert.match(window, /url\.searchParams\.get\("tail"\)/);
  assert.match(window, /Math\.min\(\s*Math\.max\(/);
  assert.match(window, /instanceLogs\(decodeURIComponent\(logsMatch\[1\]\), tail\)/);
});

test("the terminal is told its size, and a resize reaches the instance", () => {
  // A full-screen TUI draws from the pty's rows and cols. OpenCode sizes the
  // pty with PUT /api/pty/{id}, so the console has to relay the browser's
  // geometry, at open and again on every resize.
  const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const terminal = source.slice(source.indexOf("// --- terminals"));
  assert.match(terminal, /const applySize = async \(cols, rows\) =>/, "the relay must know how to size");
  assert.match(terminal, /method: "PUT"/, "the pty is sized with PUT, not on create");
  assert.match(terminal, /size: \{ cols: Math\.floor\(cols\), rows: Math\.floor\(rows\) \}/);
  assert.ok(terminal.includes("terminal\\/resize$"), "there must be a resize route");
  assert.match(terminal, /await state\.applySize\(Number\(body\.cols\), Number\(body\.rows\)\)/);

  const panel = readFileSync(
    new URL("../src/components/TerminalPanel.tsx", import.meta.url),
    "utf8",
  );
  // A full-screen TUI must not have its line feeds rewritten.
  assert.match(panel, /convertEol: false/);
  assert.match(panel, /t\.onResize\(\(\{ cols, rows \}\)/, "xterm's own geometry is relayed");
  assert.match(panel, /terminal\/resize/);
});

test("the audit trail is persisted, restored, and coalesced", () => {
  // In memory alone the trail dies with the pod on every rollout. The records
  // are also written to a Secret, and read back on boot.
  const source = readFileSync(new URL("../lib/core.js", import.meta.url), "utf8");
  assert.match(source, /export const AUDIT_SECRET = "opencode-audit"/);
  assert.match(source, /export async function writeAudit\(\)/);
  assert.match(source, /export async function readAudit\(\)/);
  // A burst of actions must not become a burst of writes.
  assert.match(source, /function queueAuditWrite\(\)/);
  assert.match(source, /}, 1000\);/);
  assert.match(source, /auditWrite\.unref\?\./);

  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  // Restored on boot, before the first request is served.
  assert.match(server, /readAudit\(\)[\s\S]{0,160}auditLog\.splice/);
});

test("every action that changes something is audited", () => {
  // A route that mutates without a record is an action nobody can explain
  // later. The list is explicit so a new route has to be added here.
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const source = server;
  const expected = [
    "instance.create",
    "instance.destroy",
    "instance.hibernate",
    "instance.hibernate.refused",
    "instance.wake",
    "instance.restart",
    "instance.expose",
    "instance.unexpose",
    "instance.pair",
    "instance.shell",
    "credential.ssh-cert",
    "credential.ssh-key",
    "credential.ssh-config",
    "provider.save",
    "provider.delete",
    "provider.refresh",
    "secret.write",
    "secret.delete",
  ];
  const missing = expected.filter((action) => !source.includes(`audit("${action}"`));
  assert.deepEqual(missing, [], `these actions are not audited: ${missing.join(", ")}`);
});

test("the audit endpoints answer both shapes", () => {
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  // The page needs records; older readers need the flat lines.
  assert.match(server, /events: auditLines\(\)/);
  assert.match(server, /records: auditLog/);
  const v1 = readFileSync(new URL("../lib/v1.js", import.meta.url), "utf8");
  assert.match(v1, /path === "\/api\/v1\/audit"/);
});

test("the audit writes to the cluster and reads it back", async () => {
  // Exercise writeAudit/readAudit for real, not just their source. k8s reads
  // K8S_API at import, so this has to be a separate process.
  const { execFileSync } = await import("node:child_process");
  const script = `
    globalThis.fetch = async (url, opts = {}) => {
      const body = opts.body ? JSON.parse(opts.body) : null;
      if (url.includes("/secrets/opencode-audit") && opts.method === "PUT") {
        globalThis.__wrote = body.data["events.json"];
        return { ok: true, status: 200, text: async () => "" };
      }
      if (url.includes("/secrets/opencode-audit")) {
        return { ok: true, status: 200, text: async () =>
          JSON.stringify({ data: { "events.json": globalThis.__wrote } }) };
      }
      return { ok: true, status: 200, text: async () => "[{\\"action\\":\\"seeded\\"}]" };
    };
    audit("instance.create", "demo", { target: "demo" });
    const written = await writeAudit();
    const back = await readAudit();
    if (!written.length) throw new Error("nothing written");
    if (!back.length || back[0].action !== "instance.create") {
      throw new Error("read back the wrong trail: " + JSON.stringify(back));
    }
    // A malformed stored trail must not throw, it must read as empty.
    globalThis.__wrote = Buffer.from("{not json", "utf8").toString("base64");
    const broken = await readAudit();
    if (broken.length !== 0) throw new Error("malformed trail was accepted");
    console.log("ok");
  `;
  const out = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", `import { audit, writeAudit, readAudit } from ${JSON.stringify(new URL("../lib/core.js", import.meta.url).href)};\n${script}`],
    { env: { ...process.env, K8S_API: "https://k8s.test", TOKEN_FILE: "/dev/null" }, encoding: "utf8" },
  );
  assert.match(out, /ok/);
});

test("a burst of actions is one write, and a missing secret is created", async () => {
  // The write is coalesced, and the first write on a fresh cluster must POST
  // the Secret rather than fail: a PUT to something that is not there 404s.
  const { execFileSync } = await import("node:child_process");
  const script = `
    const calls = [];
    globalThis.fetch = async (url, opts = {}) => {
      calls.push((opts.method || "GET") + " " + url.replace("https://k8s.test", ""));
      if (opts.method === "PUT") {
        return { ok: false, status: 404, text: async () => JSON.stringify({ message: "not found" }) };
      }
      return { ok: true, status: 200, text: async () => "" };
    };
    for (let i = 0; i < 25; i += 1) audit("test.burst", "n" + i);
    await new Promise((r) => setTimeout(r, 1200));
    const writes = calls.filter((c) => c.startsWith("PUT") || c.startsWith("POST"));
    if (writes.length !== 2) throw new Error("expected one PUT and one POST, got " + writes.join(", "));
    if (!writes[0].startsWith("PUT") || !writes[1].startsWith("POST")) {
      throw new Error("wrong order: " + writes.join(", "));
    }
    console.log("ok");
  `;
  const out = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", `import { audit } from ${JSON.stringify(new URL("../lib/core.js", import.meta.url).href)};\n${script}`],
    { env: { ...process.env, K8S_API: "https://k8s.test", TOKEN_FILE: "/dev/null" }, encoding: "utf8" },
  );
  assert.match(out, /ok/);
});
