// The parts of an instance that are pure: the config handed to OpenCode, the
// volume wiring, and the generated ssh aliases. A cluster is not needed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { Writable } from "node:stream";
import { BASE_DOMAIN, NAMESPACE } from "../lib/core.js";
import {
  HOP_BY_HOP,
  PLATFORM_PORTS,
  appHost,
  instanceConfig,
  instanceOrigin,
  instanceTemplateValues,
  providersBlockTextFor,
  sessionVolume,
  sshConfig,
  streamFromInstance,
  workspaceVolume,
} from "../lib/instances.js";

test("instance config carries the model and the broker placeholder", () => {
  const providers = {
    commandcode: {
      name: "Command Code",
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: "http://127.0.0.1:8081/proxy/commandcode", apiKey: "broker" },
    },
  };
  const parsed = JSON.parse(instanceConfig("commandcode/deepseek/deepseek-v4-flash", providers));
  assert.equal(parsed.model, "commandcode/deepseek/deepseek-v4-flash");
  assert.equal(parsed.providers.commandcode.settings.apiKey, "broker");
  assert.equal(parsed.providers.commandcode.settings.baseURL, "http://127.0.0.1:8081/proxy/commandcode");
  assert.equal(JSON.stringify(parsed).includes("sk-"), false);
});

test("instance config omits providers when none were selected", () => {
  const parsed = JSON.parse(instanceConfig("", {}));
  assert.equal(parsed.model, undefined);
  assert.equal(parsed.providers, undefined);
});

test("the providers block is indented for the yaml scalar", () => {
  const text = providersBlockTextFor({
    commandcode: { settings: { baseURL: "http://127.0.0.1:8081/proxy/commandcode", apiKey: "broker" } },
  });
  assert.match(text, /^,\n      "providers": \{\n/);
  assert.match(text, /\n        "commandcode": \{\n/);
  assert.equal(providersBlockTextFor({}), "");
});

test("a persistent instance uses a claim for sessions and work", () => {
  assert.equal(sessionVolume("demo", false), "          emptyDir: {}");
  assert.match(sessionVolume("demo", true), /claimName: opencode-demo-data/);
  assert.match(workspaceVolume("demo", false), /sizeLimit: 2Gi/);
  assert.match(workspaceVolume("demo", true), /claimName: opencode-demo-workspace/);
});

test("the ssh config gives every instance one alias", () => {
  const config = sshConfig([{ name: "alpha" }, { name: "beta" }], {
    host: "example.test",
    user: "opencode",
  });
  assert.match(config, /Host sandbox-alpha\n  HostName example.test\n  User opencode/);
  assert.match(config, /Host sandbox-beta/);
  assert.equal(sshConfig([], { host: "example.test", user: "" }).includes("  User "), false);
});

test("the platform's own ports cannot be published", () => {
  assert.deepEqual([...PLATFORM_PORTS].sort((a, b) => a - b), [22, 4096, 8081]);
});

test("every instance template placeholder has a runtime value", () => {
  const template = readFileSync(
    new URL("../../opencode/manifests.yaml", import.meta.url),
    "utf8",
  );
  const placeholders = new Set();
  for (const line of template.split("\n")) {
    if (line.trimStart().startsWith("#")) continue;
    for (const match of line.matchAll(/{{([A-Z_]+)}}/g)) placeholders.add(match[1]);
  }
  const values = instanceTemplateValues({
    name: "demo",
    password: "x",
    host: "code.demo.example.test",
    binaryVersion: "2.2.5",
    configHash: "a",
    passwordHash: "b",
    httpPort: 31000,
    sshPort: 31001,
    expose: "false",
  });
  for (const placeholder of placeholders) {
    assert.ok(placeholder in values, `missing runtime value for ${placeholder}`);
  }
  assert.equal(values.OPENCODE_SSH, "true");
  assert.equal(values.OPENCODE_EXPOSE, "false");
});

test("the instance template can disable sshd", () => {
  const values = instanceTemplateValues({ name: "demo", ssh: false });
  assert.equal(values.OPENCODE_SSH, "false");
});

test("the file proxy copies the status, headers and body from the instance", async () => {
  const upstream = createServer((req, res) => {
    assert.equal(req.url, "/api/fs/read/AGENTS.md?location=%2Fworkspace");
    assert.equal(req.headers.authorization, "Basic test");
    res.writeHead(200, { "content-type": "text/plain", "x-test": "yes" });
    res.end("hello from the workspace");
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const chunks = [];
  const res = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(chunk);
      callback();
    },
  });
  res.headersSent = false;
  res.writeHead = (status, headers) => {
    res.statusCode = status;
    res.headers = headers;
    res.headersSent = true;
  };
  try {
    streamFromInstance(
      { method: "GET" },
      res,
      `http://127.0.0.1:${upstream.address().port}/api/fs/read/AGENTS.md?location=%2Fworkspace`,
      { authorization: "Basic test" },
    );
    await once(res, "finish");
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["content-type"], "text/plain");
    assert.equal(Buffer.concat(chunks).toString(), "hello from the workspace");
  } finally {
    upstream.close();
  }
});

test("an app host is under the instance and the expose domain", () => {
  assert.equal(appHost("demo", "blog"), `blog.demo.${BASE_DOMAIN}`);
  assert.equal(appHost("demo", ""), `.demo.${BASE_DOMAIN}`);
});

test("the instance origin is cluster DNS on the opencode port", () => {
  assert.equal(
    instanceOrigin("demo"),
    `http://opencode-demo.${NAMESPACE}.svc.cluster.local:4096`,
  );
});

test("hop-by-hop headers are the proxy's own list", () => {
  for (const header of [
    "connection",
    "keep-alive",
    "transfer-encoding",
    "upgrade",
  ]) {
    assert.equal(HOP_BY_HOP.has(header), true, header);
  }
  assert.equal(HOP_BY_HOP.has("content-type"), false);
  assert.equal(HOP_BY_HOP.has("authorization"), false);
});
