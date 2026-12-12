// The two switches an instance is created with: what the MCP block looks like
// in opencode.json, and what a deployment's annotations mean. Pure - no
// cluster - because these decide what a sandbox can reach.
import test from "node:test";
import assert from "node:assert/strict";
import {
  inheritedInstanceSettings,
  instanceTemplateValues,
  instanceConfig,
  instanceSwitches,
  memoryTokenName,
  mcpBlockTextFor,
} from "../lib/instances.js";

test("the MCP block names the memory server, its command and its console", () => {
  const block = mcpBlockTextFor({ url: "http://console.ns.svc.cluster.local", token: "oc_abc" });
  // It is spliced into a JSON object, so it must begin with a comma and parse
  // once wrapped in braces.
  assert.ok(block.startsWith(",\n"));
  const parsed = JSON.parse(`{ "a": 1${block} }`);
  const server = parsed.mcp.console;
  assert.equal(server.type, "local");
  assert.deepEqual(server.command, ["node", "/opt/opencode-tools/console-memory-mcp.mjs"]);
  assert.equal(server.enabled, true);
  assert.equal(server.environment.OC_CONSOLE, "http://console.ns.svc.cluster.local");
  assert.equal(server.environment.OC_TOKEN, "oc_abc");
});

test("no memory means no block at all, not an empty one", () => {
  // A sandbox created with the switch off must carry no mcp section: an empty
  // object would still launch nothing but would claim otherwise.
  assert.equal(mcpBlockTextFor(), "");
  assert.equal(mcpBlockTextFor({ url: "http://c", token: "" }), "");
  assert.equal(mcpBlockTextFor({ url: "", token: "oc_x" }), "");
});

test("the block is indented to sit inside the template's json scalar", () => {
  const block = mcpBlockTextFor({ url: "http://c", token: "t" });
  // Every line after the first carries the template's own indentation, so the
  // YAML block scalar keeps it inside opencode.json.
  for (const line of block.split("\n").slice(1)) {
    assert.ok(line.startsWith("      "), `line is not indented: ${JSON.stringify(line)}`);
  }
});

test("a sandbox token is named for its instance, and only it", () => {
  assert.equal(memoryTokenName("demo"), "sandbox-demo");
  assert.equal(memoryTokenName("exp-1"), "sandbox-exp-1");
  // Distinct instances must not share a token name, or a revoke would hit two.
  assert.notEqual(memoryTokenName("a"), memoryTokenName("b"));
});

test("a deployment's annotations say what the instance was created with", () => {
  const on = instanceSwitches({
    metadata: { annotations: { "opencode.dev/memory": "true", "opencode.dev/archive": "true" } },
  });
  assert.deepEqual(on, { memory: true, archive: true });

  const off = instanceSwitches({
    metadata: { annotations: { "opencode.dev/memory": "false", "opencode.dev/archive": "false" } },
  });
  assert.deepEqual(off, { memory: false, archive: false });

  // An instance from before the switches: neither, and not archived. Guessing
  // "on" would start copying sessions an operator never agreed to keep.
  assert.deepEqual(instanceSwitches({ metadata: {} }), { memory: false, archive: false });
  assert.deepEqual(instanceSwitches(null), { memory: false, archive: false });
});

test("the template values carry the switches, with safe defaults", () => {
  const base = { name: "demo", password: "p", host: "code.demo.example" };
  const on = instanceTemplateValues({ ...base, mcpBlock: ",\n      \"mcp\": {}", memorySwitch: "true", archiveSwitch: "true" });
  assert.equal(on.MCP_BLOCK, ",\n      \"mcp\": {}");
  assert.equal(on.MEMORY_SWITCH, "true");
  assert.equal(on.ARCHIVE_SWITCH, "true");

  // A caller that says nothing gets no memory and no archive: the switches are
  // resolved by createInstance, and the renderer must not invent a yes.
  const defaults = instanceTemplateValues(base);
  assert.equal(defaults.MCP_BLOCK, "");
  assert.equal(defaults.MEMORY_SWITCH, "false");
  assert.equal(defaults.ARCHIVE_SWITCH, "true");
});

test("the instance config is valid json with and without a model", () => {
  // Static on purpose: createInstance starts from exactly this shape.
  const withModel = JSON.parse(instanceConfig("arliai/x", { arliai: { name: "arliai" } }));
  assert.equal(withModel.model, "arliai/x");
  assert.equal(withModel.update, "disable");
  assert.ok(withModel.providers.arliai);
  const bare = JSON.parse(instanceConfig("", {}));
  assert.equal("model" in bare, false);
  assert.equal("providers" in bare, false);
});

test("consoleServiceUrl names one address, whatever reads it", async () => {
  // Before this existed the literal appeared twice: once as a parameter default
  // and once where the MCP block is built. Two copies of an address is how a
  // config and a template start disagreeing.
  const { consoleServiceUrl } = await import("../lib/instances.js");
  const url = consoleServiceUrl();
  // The property, not the literal: a service name in this namespace, reached
  // over the cluster's own DNS.
  assert.match(url, /^http:\/\/[a-z0-9-]+\.opencode[a-z0-9-]*\.svc\.cluster\.local$/);
  // And it is one function, so a caller cannot get a second answer.
  assert.equal(consoleServiceUrl(), url);
});

test("the mcp block survives every shape a caller can hand it", () => {
  // Each of these is a branch in the renderer: a missing url, a missing token,
  // both, and the happy path. The empty answer is what makes "off" mean off.
  assert.equal(mcpBlockTextFor({}), "");
  assert.equal(mcpBlockTextFor({ url: "http://c" }), "");
  assert.equal(mcpBlockTextFor({ token: "t" }), "");
  assert.equal(mcpBlockTextFor({ url: "", token: "" }), "");
  assert.equal(mcpBlockTextFor(null), "");
  // A token with characters that must survive JSON encoding. The block is
  // spliced into an existing object, so it starts with the comma that separates
  // it from the field before - parse it as an object property.
  const odd = mcpBlockTextFor({ url: "http://c", token: 'a"b\\c' });
  const parsed = JSON.parse(`{"k":0${odd}}`);
  assert.equal(parsed.mcp.console.environment.OC_TOKEN, 'a"b\\c');
});

test("the switches read as booleans, whatever the annotation says", () => {
  // Only the literal "true" is on. A typo, a case change or a half-written
  // annotation must fail closed rather than turn the archive on.
  const cases = [
    [{ "opencode.dev/memory": "true", "opencode.dev/archive": "true" }, { memory: true, archive: true }],
    [{ "opencode.dev/memory": "TRUE" }, { memory: false, archive: false }],
    [{ "opencode.dev/memory": "yes" }, { memory: false, archive: false }],
    [{ "opencode.dev/memory": "" }, { memory: false, archive: false }],
    [{}, { memory: false, archive: false }],
  ];
  for (const [annotations, expected] of cases) {
    assert.deepEqual(instanceSwitches({ metadata: { annotations } }), expected);
  }
});

test("a duplicate inherits the switches, and fails closed when it cannot read them", () => {
  // The bug this pins: duplicateInstance passed only memory and persistent, so
  // every copy got the create defaults - a console credential and a place in
  // the archive - even when the source had neither.
  const withSwitches = inheritedInstanceSettings({
    spec: {
      template: {
        spec: {
          containers: [{ name: "opencode", resources: { limits: { memory: "4Gi" } } }],
          volumes: [
            { name: "data", persistentVolumeClaim: { claimName: "x" } },
            { name: "workspace", persistentVolumeClaim: { claimName: "y" } },
          ],
        },
      },
    },
    metadata: { annotations: { "opencode.dev/memory": "false", "opencode.dev/archive": "false" } },
  });
  assert.equal(withSwitches.memory, "4Gi");
  assert.equal(withSwitches.persistent, true);
  assert.equal(withSwitches.memoryTools, false, "a copy must not gain the tools its source lacks");
  assert.equal(withSwitches.archive, false, "nor a place in the archive");

  // An ON instance carries them through as on.
  const on = inheritedInstanceSettings({
    spec: { template: { spec: { containers: [], volumes: [] } } },
    metadata: { annotations: { "opencode.dev/memory": "true", "opencode.dev/archive": "true" } },
  });
  assert.equal(on.memoryTools, true);
  assert.equal(on.archive, true);

  // An instance from before the switches has neither, and a copy keeps that.
  const old = inheritedInstanceSettings({
    spec: { template: { spec: { containers: [], volumes: [] } } },
    metadata: {},
  });
  assert.equal(old.memoryTools, false);
  assert.equal(old.archive, false);
});
