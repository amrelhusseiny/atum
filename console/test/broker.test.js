// The broker is the credential boundary. These tests run it on loopback with
// temp secrets/policy files and a fake upstream, so they need no cluster and
// no provider key.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createBroker,
  filterSecrets,
  hostMatches,
  isPrivateAddress,
  proxyTarget,
} from "../../broker/broker.js";

const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];

async function boot({
  secrets = { ALPHA_API_KEY: "alpha-secret" },
  policy = {
    secrets: {
      ALPHA_API_KEY: { hosts: ["api.example.test"], header: "Authorization", prefix: "Bearer " },
    },
    providers: {},
  },
  allowed = null,
  fetchImpl = async () => new Response("ok"),
  lookupImpl = publicLookup,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "broker-test-"));
  const secretsDir = join(dir, "secrets");
  mkdirSync(secretsDir);
  for (const [name, value] of Object.entries(secrets)) {
    writeFileSync(join(secretsDir, name), value);
  }
  const policyFile = join(dir, "policy.json");
  writeFileSync(policyFile, JSON.stringify(policy));

  const broker = createBroker({
    secretsDir,
    policyFile,
    allowed,
    port: 0,
    host: "127.0.0.1",
    reloadInterval: 0,
    fetchImpl,
    lookupImpl,
    log: () => {},
  });
  await broker.start();
  const base = `http://127.0.0.1:${broker.server.address().port}`;
  return {
    broker,
    base,
    async close() {
      await broker.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function post(base, path, body, headers = {}) {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

test("the broker reports health and names, never values", async () => {
  const b = await boot();
  try {
    const health = await fetch(`${b.base}/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, secrets: 1 });

    const list = await fetch(`${b.base}/secrets`);
    assert.equal(list.status, 200);
    const body = await list.json();
    assert.deepEqual(body.secrets.map((s) => s.name), ["ALPHA_API_KEY"]);
    assert.equal(JSON.stringify(body).includes("alpha-secret"), false);
    assert.equal(JSON.stringify(body).includes("value"), false);

    const one = await fetch(`${b.base}/secrets/ALPHA_API_KEY`);
    assert.equal(one.status, 403);
  } finally {
    await b.close();
  }
});

test("the grant list filters secrets and an unknown secret is a 404", async () => {
  const b = await boot({
    secrets: { ALPHA_API_KEY: "alpha-secret", BETA_API_KEY: "beta-secret" },
    allowed: new Set(["ALPHA_API_KEY"]),
  });
  try {
    const list = await (await fetch(`${b.base}/secrets`)).json();
    assert.deepEqual(list.secrets.map((s) => s.name), ["ALPHA_API_KEY"]);
    const denied = await post(b.base, "/fetch", {
      url: "https://api.example.test/x",
      secret: "BETA_API_KEY",
    });
    assert.equal(denied.status, 404);
  } finally {
    await b.close();
  }
});

test("/fetch validates the request before contacting an upstream", async () => {
  const b = await boot();
  try {
    assert.equal((await post(b.base, "/fetch", { url: "https://api.example.test" })).status, 400);
    assert.equal(
      (await post(b.base, "/fetch", { url: "https://api.example.test", secret: "NOPE" })).status,
      404,
    );
    assert.equal(
      (await post(b.base, "/fetch", { url: "http://api.example.test", secret: "ALPHA_API_KEY" })).status,
      400,
    );
    assert.equal(
      (await post(b.base, "/fetch", { url: "https://evil.example/x", secret: "ALPHA_API_KEY" })).status,
      403,
    );
    assert.equal(
      (await post(b.base, "/fetch", { url: "https://127.0.0.1/x", secret: "ALPHA_API_KEY" })).status,
      403,
    );
  } finally {
    await b.close();
  }
});

test("/fetch injects the value, strips its own headers, and redacts the echo", async () => {
  let seen;
  const b = await boot({
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return new Response("the token is alpha-secret", {
        status: 200,
        headers: { "content-type": "text/plain", "set-cookie": "drop=me" },
      });
    },
  });
  try {
    const res = await post(
      b.base,
      "/fetch",
      {
        url: "https://api.example.test/v1/messages",
        secret: "ALPHA_API_KEY",
        method: "POST",
        headers: { "x-test": "yes", host: "evil", "content-length": "99" },
        body: '{"x":1}',
      },
      { "x-test": "yes" },
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 200);
    assert.equal(body.body, "the token is [redacted]");
    assert.equal(body.headers["set-cookie"], undefined);
    assert.equal(seen.url, "https://api.example.test/v1/messages");
    assert.equal(seen.init.headers.Authorization, "Bearer alpha-secret");
    assert.equal(seen.init.headers.host, undefined);
    assert.equal(seen.init.headers["content-length"], undefined);
    assert.equal(seen.init.redirect, "manual");
    assert.equal(seen.init.body, '{"x":1}');
  } finally {
    await b.close();
  }
});

test("/fetch refuses a redirect instead of following it", async () => {
  const b = await boot({
    fetchImpl: async () =>
      new Response("", { status: 302, headers: { location: "https://evil.example" } }),
  });
  try {
    const res = await post(b.base, "/fetch", {
      url: "https://api.example.test/x",
      secret: "ALPHA_API_KEY",
    });
    assert.equal(res.status, 502);
    assert.match((await res.json()).error, /redirect/);
  } finally {
    await b.close();
  }
});

test("/proxy injects the provider key and strips caller credentials", async () => {
  let seen;
  const b = await boot({
    secrets: { COMMANDCODE_API_KEY: "provider-secret" },
    policy: {
      secrets: {
        COMMANDCODE_API_KEY: {
          hosts: ["api.example.test"],
          header: "Authorization",
          prefix: "Bearer ",
        },
      },
      providers: {
        commandcode: {
          secret: "COMMANDCODE_API_KEY",
          baseURL: "https://api.example.test/v1",
          header: "Authorization",
          prefix: "Bearer ",
          hosts: ["api.example.test"],
        },
      },
    },
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return new Response("proxy ok", {
        status: 200,
        headers: { "content-type": "text/plain", "set-cookie": "drop=me" },
      });
    },
  });
  try {
    const res = await fetch(`${b.base}/proxy/commandcode/chat/completions?x=1`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer caller",
        "x-api-key": "caller",
        cookie: "session=1",
        "x-keep": "yes",
      },
      body: '{"hello":"world"}',
    });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "proxy ok");
    assert.equal(seen.url, "https://api.example.test/v1/chat/completions?x=1");
    assert.equal(seen.init.headers.Authorization, "Bearer provider-secret");
    assert.equal(seen.init.headers.authorization, undefined);
    assert.equal(seen.init.headers["x-api-key"], undefined);
    assert.equal(seen.init.headers.cookie, undefined);
    assert.equal(seen.init.headers["x-keep"], "yes");
    assert.equal(seen.init.body.toString(), '{"hello":"world"}');
  } finally {
    await b.close();
  }
});

test("/proxy refuses an unknown provider, a host mismatch, and a private address", async () => {
  const b = await boot({
    secrets: { COMMANDCODE_API_KEY: "provider-secret" },
    policy: {
      secrets: {
        COMMANDCODE_API_KEY: { hosts: ["api.example.test"] },
      },
      providers: {
        commandcode: {
          secret: "COMMANDCODE_API_KEY",
          baseURL: "https://api.example.test/v1",
          hosts: ["other.example.test"],
        },
      },
    },
  });
  try {
    assert.equal((await fetch(`${b.base}/proxy/nope/x`)).status, 404);
    assert.equal((await fetch(`${b.base}/proxy/commandcode/x`)).status, 403);
  } finally {
    await b.close();
  }

  const p = await boot({
    secrets: { COMMANDCODE_API_KEY: "provider-secret" },
    policy: {
      secrets: { COMMANDCODE_API_KEY: { hosts: ["127.0.0.1"] } },
      providers: {
        commandcode: {
          secret: "COMMANDCODE_API_KEY",
          baseURL: "https://127.0.0.1/v1",
          hosts: ["127.0.0.1"],
        },
      },
    },
  });
  try {
    assert.equal((await fetch(`${p.base}/proxy/commandcode/x`)).status, 403);
  } finally {
    await p.close();
  }
});

test("private, loopback, link-local, and mapped addresses are refused", () => {
  for (const ip of ["127.0.0.1", "10.0.0.1", "172.16.1.1", "192.168.1.1", "169.254.1.1", "100.64.0.1", "::1", "fe80::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

test("host and proxy helpers keep the path and subdomain rules", () => {
  assert.equal(hostMatches("api.example.test", ["example.test"]), true);
  assert.equal(hostMatches("evilexample.test", ["example.test"]), false);
  assert.equal(
    proxyTarget("https://api.example.test/v1", "/chat/completions", "?x=1").toString(),
    "https://api.example.test/v1/chat/completions?x=1",
  );
  assert.equal(
    proxyTarget("https://api.example.test/v1", "/v1/chat/completions").toString(),
    "https://api.example.test/v1/chat/completions",
  );
  assert.deepEqual(filterSecrets({ A: "1", B: "2" }, new Set(["B"])), { B: "2" });
});

test("the sidecar entrypoint starts through a ConfigMap-like symlink", async () => {
  const dir = mkdtempSync(join(tmpdir(), "broker-link-"));
  const secretsDir = join(dir, "secrets");
  mkdirSync(secretsDir);
  const link = join(dir, "broker.js");
  symlinkSync(fileURLToPath(new URL("../../broker/broker.js", import.meta.url)), link);
  const child = spawn(process.execPath, [link], {
    env: {
      ...process.env,
      SECRETS_DIR: secretsDir,
      POLICY_FILE: join(dir, "missing-policy.json"),
      PORT: "0",
      RELOAD_INTERVAL: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    errors += chunk;
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`broker did not start: ${errors}`)), 5000);
      child.stdout.on("data", () => {
        if (output.includes("broker listening on 127.0.0.1:")) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`broker exited ${code}: ${errors}`));
      });
    });
  } finally {
    child.kill("SIGTERM");
    await once(child, "exit");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the broker refuses a body over its cap instead of buffering it", async () => {
  const b = await boot();
  try {
    // Four megabytes is the default cap; send more than that.
    const huge = "a".repeat(5 * 1024 * 1024);
    const res = await fetch(`${b.base}/fetch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://example.test/x", secret: "ALPHA", pad: huge }),
    });
    assert.equal(res.status, 413);
    const body = await res.json();
    assert.match(body.error, /larger than/);
    // The broker is still serving: the refusal did not take the process down.
    const health = await fetch(`${b.base}/healthz`);
    assert.equal(health.status, 200);
  } finally {
    await b.close();
  }
});
