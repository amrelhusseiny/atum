// The public API handler, exercised with a fake context. No cluster and no
// real token are needed: the point is the contract, the scope checks and the
// prompt result shape.
import test from "node:test";
import assert from "node:assert/strict";
import { allowedV1, createV1, errorEnvelope, hashToken, openapi } from "../lib/v1.js";

function response() {
  return {
    statusCode: 0,
    headers: {},
    payload: "",
    ended: false,
    req: { method: "GET" },
    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = { ...headers };
    },
    end(chunk) {
      if (chunk !== undefined) this.payload += String(chunk);
      this.ended = true;
    },
  };
}

function request(method, url, { body = {}, headers = {} } = {}) {
  return { method, url, headers, body };
}

function makeCtx(overrides = {}) {
  const state = {
    tokens: {},
    instances: [
      {
        name: "demo",
        ready: true,
        phase: "Running",
        host: "code.demo.test",
        url: "http://code.demo.test",
        created: "2026-11-01T00:00:00Z",
        model: "commandcode/deepseek/deepseek-v4-flash",
        provider: "commandcode",
        modelID: "deepseek/deepseek-v4-flash",
        lastSession: "ses-old",
        tunnel: false,
        published: false,
      },
    ],
    exists: new Set(["demo"]),
    model: "commandcode/deepseek/deepseek-v4-flash",
    latest: "ses-old",
    messages: {
      data: [
        {
          type: "assistant",
          content: [{ type: "text", text: "v1 works" }],
          finish: "stop",
          tokens: { input: 3, output: 2, reasoning: 0, cache: { read: 1, write: 0 } },
          cost: 0.25,
        },
      ],
    },
    providers: [
      {
        id: "commandcode",
        label: "Command Code",
        hasKey: true,
        models: ["deepseek/deepseek-v4-flash"],
      },
    ],
    created: null,
    // Empty by default: an instance made before the config listed providers
    // falls back to the old "must match the created model" rule.
    providersCarried: [],
    requests: [],
    audit: [],
  };

  const ctx = {
    send(res, status, body, headers = {}) {
      const payload = body === undefined ? "" : JSON.stringify(body);
      res.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "content-length": Buffer.byteLength(payload),
        ...headers,
      });
      if (res.req?.method === "HEAD" || status === 204 || status === 304) return res.end();
      res.end(payload);
    },
    readJson: async (req) => req.body || {},
    // Async, like the real one: it also accepts an admin session, which needs a
    // lookup. A synchronous stub here hid a missing `await` that let any token
    // mint another token.
    basicAuthorized: async (req) => req.headers["x-console-password"] === "yes",
    readTokens: async () => state.tokens,
    writeTokens: async (tokens) => {
      state.tokens = tokens;
    },
    audit: (line) => state.audit.push(line),
    listInstances: async () => state.instances,
    createInstance: async (spec) => {
      state.created = spec;
      return {
        name: spec.name,
        host: `code.${spec.name}.test`,
        url: `http://code.${spec.name}.test`,
        password: "generated",
        version: "1.2.3",
        model: "commandcode/deepseek/deepseek-v4-flash",
        modelID: "deepseek/deepseek-v4-flash",
        provider: "commandcode",
      };
    },
    waitForInstance: async () => ({
      instance: state.instances[0],
      seconds: 0,
      timedOut: false,
    }),
    instanceExists: async (name) => state.exists.has(name),
    destroyInstance: async (name) => ({ name, deleted: [] }),
    closeTerminalsFor: async () => {},
    instanceModel: async () => state.model,
    // The instance carries every provider now, so the prompt guard checks
    // membership rather than equality with the created model.
    instanceProviders: async () => state.providersCarried ?? [],
    setLastSession: async () => {},
    latestSession: async () => state.latest,
    listProviders: async () => state.providers,
    instanceLogs: async () => ({ logs: "line", note: "stdout" }),
    instanceRequest: async (name, path, options = {}) => {
      state.requests.push({ name, path, options });
      if (path === "/api/session" && options.method === "POST") {
        return { data: { id: "ses-new" } };
      }
      if (path.endsWith("/wait")) return {};
      if (path.endsWith("/message")) return state.messages;
      return {};
    },
    exposePort: async () => ({
      name: "demo",
      created: true,
      app: "app",
      port: 8080,
      url: "http://app.demo.test",
      ports: [],
    }),
    unexposePort: async () => ({ name: "demo", ports: [] }),
    instanceUsage: async () => ({ name: "demo", tokens: { input: 1 } }),
    usageSummary: async () => ({ totals: { prompts: 1 } }),
    version: "test-version",
    baseUrl: "http://console.test",
    auditLog: async () => ["event"],
    instanceJson: async () => ({ ok: true }),
    ...overrides,
  };
  return { ctx, state };
}

async function call(handler, req, ctx = null) {
  const res = response();
  res.req = { method: req.method };
  try {
    await handler(req, res);
  } catch (err) {
    // The real server has this catch around the handler; use it here so a
    // thrown status still proves the public error shape.
    if (!ctx) throw err;
    const status = err.status || 500;
    ctx.send(res, status, { error: errorEnvelope(status, err.message) });
  }
  return res;
}

function bodyOf(res) {
  return res.payload ? JSON.parse(res.payload) : null;
}

test("health and the method table need no token", async () => {
  const { ctx } = makeCtx();
  const handler = createV1(ctx);

  const health = await call(handler, request("GET", "/api/v1/health"));
  assert.equal(health.statusCode, 200);
  assert.deepEqual(bodyOf(health), { ok: true, version: "test-version" });

  const options = await call(handler, request("OPTIONS", "/api/v1/instances"));
  assert.equal(options.statusCode, 204);
  assert.match(options.headers.allow, /GET/);
  assert.match(options.headers.allow, /POST/);
});

test("a missing or read-only token is refused with the error envelope", async () => {
  const { ctx, state } = makeCtx();
  state.tokens.read = { hash: hashToken("read-token"), scopes: ["read"] };
  const handler = createV1(ctx);

  const missing = await call(handler, request("GET", "/api/v1/instances"));
  assert.equal(missing.statusCode, 401);
  assert.equal(bodyOf(missing).error.code, "unauthorized");

  const read = await call(
    handler,
    request("POST", "/api/v1/instances", {
      headers: { authorization: "Bearer read-token" },
      body: { name: "x", provider: "commandcode", model: "m" },
    }),
  );
  assert.equal(read.statusCode, 403);
  assert.equal(bodyOf(read).error.code, "forbidden");
});

test("the list carries a working ETag and a read token sees the summary", async () => {
  const { ctx, state } = makeCtx();
  state.tokens.read = { hash: hashToken("read-token"), scopes: ["read"] };
  const handler = createV1(ctx);

  const first = await call(
    handler,
    request("GET", "/api/v1/instances", {
      headers: { authorization: "Bearer read-token" },
    }),
  );
  assert.equal(first.statusCode, 200);
  assert.equal(bodyOf(first)[0].name, "demo");
  assert.match(first.headers.etag, /^".+"$/);

  const second = await call(
    handler,
    request("GET", "/api/v1/instances", {
      headers: {
        authorization: "Bearer read-token",
        "if-none-match": first.headers.etag,
      },
    }),
  );
  assert.equal(second.statusCode, 304);
  assert.equal(second.payload, "");
});

test("create passes the narrowed secret list through and returns Location", async () => {
  const { ctx, state } = makeCtx();
  state.tokens.write = { hash: hashToken("write-token"), scopes: ["read", "write"] };
  const handler = createV1(ctx);

  const res = await call(
    handler,
    request("POST", "/api/v1/instances", {
      headers: { authorization: "Bearer write-token" },
      body: {
        name: "new-one",
        provider: "commandcode",
        model: "deepseek/deepseek-v4-flash",
        secrets: ["GITHUB_TOKEN"],
        waitSeconds: 0,
      },
    }),
  );
  assert.equal(res.statusCode, 201);
  assert.equal(res.headers.location, "/api/v1/instances/new-one");
  assert.deepEqual(state.created, {
    name: "new-one",
    provider: "commandcode",
    model: "deepseek/deepseek-v4-flash",
    secrets: ["GITHUB_TOKEN"],
  });
  assert.equal(bodyOf(res).name, "new-one");
});

test("prompt validates text/provider/model before calling the instance", async () => {
  const { ctx, state } = makeCtx();
  state.tokens.write = { hash: hashToken("write-token"), scopes: ["read", "write"] };
  const handler = createV1(ctx);

  const noText = await call(
    handler,
    request("POST", "/api/v1/instances/demo/prompt", {
      headers: { authorization: "Bearer write-token" },
      body: { provider: "commandcode", model: "deepseek/deepseek-v4-flash" },
    }),
    ctx,
  );
  assert.equal(noText.statusCode, 400);
  assert.equal(bodyOf(noText).error.code, "invalid_request");

  const mismatch = await call(
    handler,
    request("POST", "/api/v1/instances/demo/prompt", {
      headers: { authorization: "Bearer write-token" },
      body: { text: "x", provider: "commandcode", model: "other" },
    }),
    ctx,
  );
  assert.equal(mismatch.statusCode, 409);
  assert.match(bodyOf(mismatch).error.message, /runs/);
  assert.equal(state.requests.length, 0);
});

test("an async prompt is 202 and a waited prompt returns the answer and usage", async () => {
  const { ctx, state } = makeCtx();
  state.tokens.write = { hash: hashToken("write-token"), scopes: ["read", "write"] };
  const handler = createV1(ctx);

  const async = await call(
    handler,
    request("POST", "/api/v1/instances/demo/prompt", {
      headers: { authorization: "Bearer write-token" },
      body: {
        text: "hello",
        provider: "commandcode",
        model: "deepseek/deepseek-v4-flash",
      },
    }),
  );
  assert.equal(async.statusCode, 202);
  assert.equal(bodyOf(async).status, "running");
  assert.match(async.headers.location, /messages\?session=ses-new/);

  state.requests.length = 0;
  const waited = await call(
    handler,
    request("POST", "/api/v1/instances/demo/prompt", {
      headers: { authorization: "Bearer write-token" },
      body: {
        text: "hello",
        provider: "commandcode",
        model: "deepseek/deepseek-v4-flash",
        wait: true,
      },
    }),
  );
  assert.equal(waited.statusCode, 200);
  const body = bodyOf(waited);
  assert.equal(body.status, "completed");
  assert.equal(body.output, "v1 works");
  assert.deepEqual(body.tokens, { input: 3, output: 2, reasoning: 0, cache: { read: 1, write: 0 } });
  assert.equal(body.cost, 0.25);
  assert.equal(state.requests.some((r) => r.path.endsWith("/wait")), true);
});

test("messages rejects a bad cursor and defaults to the latest session", async () => {
  const { ctx, state } = makeCtx();
  state.tokens.read = { hash: hashToken("read-token"), scopes: ["read"] };
  const handler = createV1(ctx);

  const bad = await call(
    handler,
    request("GET", "/api/v1/instances/demo/messages?cursor=nope", {
      headers: { authorization: "Bearer read-token" },
    }),
  );
  assert.equal(bad.statusCode, 400);
  assert.match(bodyOf(bad).error.message, /cursor/);

  const page = await call(
    handler,
    request("GET", "/api/v1/instances/demo/messages?limit=1", {
      headers: { authorization: "Bearer read-token" },
    }),
  );
  assert.equal(page.statusCode, 200);
  assert.equal(bodyOf(page).session, "ses-old");
  assert.equal(bodyOf(page).data.length, 1);
  assert.equal(bodyOf(page).nextCursor, null);
});

test("models and expose use the same context functions", async () => {
  const { ctx, state } = makeCtx();
  state.tokens.read = { hash: hashToken("read-token"), scopes: ["read"] };
  state.tokens.write = { hash: hashToken("write-token"), scopes: ["read", "write"] };
  const handler = createV1(ctx);

  const models = await call(
    handler,
    request("GET", "/api/v1/models?query=deepseek", {
      headers: { authorization: "Bearer read-token" },
    }),
  );
  assert.equal(models.statusCode, 200);
  assert.equal(bodyOf(models).providers[0].models[0], "deepseek/deepseek-v4-flash");

  const exposed = await call(
    handler,
    request("POST", "/api/v1/instances/demo/expose", {
      headers: { authorization: "Bearer write-token" },
      body: { port: 8080, name: "app" },
    }),
  );
  assert.equal(exposed.statusCode, 201);
  assert.equal(exposed.headers.location, "http://app.demo.test");
});

test("tokens are minted, read without their value, and revoked with the password", async () => {
  const { ctx, state } = makeCtx();
  const handler = createV1(ctx);

  const noPassword = await call(
    handler,
    request("POST", "/api/v1/tokens", { body: { name: "ci-token" } }),
  );
  assert.equal(noPassword.statusCode, 401);

  const created = await call(
    handler,
    request("POST", "/api/v1/tokens", {
      headers: { "x-console-password": "yes" },
      body: { name: "ci-token", scopes: ["read"] },
    }),
  );
  assert.equal(created.statusCode, 201);
  const minted = bodyOf(created);
  assert.match(minted.token, /^oc_[0-9a-f]+$/);
  assert.equal(state.tokens["ci-token"].hash, hashToken(minted.token));
  assert.equal(created.headers.location, "/api/v1/tokens/ci-token");

  const read = await call(
    handler,
    request("GET", "/api/v1/tokens/ci-token", {
      headers: { "x-console-password": "yes" },
    }),
  );
  assert.equal(read.statusCode, 200);
  assert.equal(bodyOf(read).name, "ci-token");
  assert.equal(bodyOf(read).token, undefined);

  const revoked = await call(
    handler,
    request("DELETE", "/api/v1/tokens/ci-token", {
      headers: { "x-console-password": "yes" },
    }),
  );
  assert.equal(revoked.statusCode, 200);
  assert.equal(state.tokens["ci-token"], undefined);
});

test("the error envelope names the status and gives a hint", () => {
  assert.deepEqual(errorEnvelope(404, "no such instance"), {
    code: "not_found",
    message: "no such instance",
    hint: "use GET /api/v1/instances to list the instances",
  });
  assert.equal(errorEnvelope(403, "no").hint, "the token needs the write scope");
});

test("hibernate and wake are documented and call the context", async () => {
  const calls = [];
  const { ctx, state } = makeCtx({
    hibernateInstance: async (name) => {
      calls.push(["hibernate", name]);
      return { name, hibernated: true, changed: true };
    },
    wakeInstance: async (name) => {
      calls.push(["wake", name]);
      return { name, hibernated: false, changed: true };
    },
  });
  state.tokens.write = { hash: hashToken("write-token"), scopes: ["read", "write"] };
  const token = "write-token";

  const handler = createV1(ctx);
  const sleep = await call(
    handler,
    request("POST", "/api/v1/instances/demo/hibernate", {
      headers: { authorization: `Bearer ${token}` },
    }),
    ctx,
  );
  assert.equal(sleep.statusCode, 200);
  assert.equal(bodyOf(sleep).hibernated, true);

  const wake = await call(
    handler,
    request("POST", "/api/v1/instances/demo/wake", {
      headers: { authorization: `Bearer ${token}` },
    }),
    ctx,
  );
  assert.equal(wake.statusCode, 200);
  assert.equal(bodyOf(wake).hibernated, false);
  assert.deepEqual(calls, [
    ["hibernate", "demo"],
    ["wake", "demo"],
  ]);

  const paths = openapi("http://example.test").paths;
  assert.ok(paths["/api/v1/instances/{name}/hibernate"].post);
  assert.ok(paths["/api/v1/instances/{name}/wake"].post);
  assert.deepEqual(allowedV1("/api/v1/instances/demo/hibernate"), ["POST", "OPTIONS"]);
  assert.deepEqual(allowedV1("/api/v1/instances/demo/wake"), ["POST", "OPTIONS"]);
});

test("a refused hibernate is a structured 409", async () => {
  const { ctx, state } = makeCtx({
    hibernateInstance: async () => {
      throw Object.assign(new Error("this instance keeps workspace in the pod"), {
        status: 409,
      });
    },
  });
  state.tokens.write = { hash: hashToken("write-token"), scopes: ["read", "write"] };
  const token = "write-token";
  const handler = createV1(ctx);
  const res = await call(
    handler,
    request("POST", "/api/v1/instances/demo/hibernate", {
      headers: { authorization: `Bearer ${token}` },
    }),
    ctx,
  );
  assert.equal(res.statusCode, 409);
  assert.match(bodyOf(res).error.message, /workspace/);
});

test("a prompt may use any provider the instance carries, not just the one it was created with", async () => {
  // An instance's config now lists every provider, so a prompt on a different
  // one must be accepted. Otherwise listing them would be decoration.
  const { ctx, state } = makeCtx();
  state.tokens.write = { hash: hashToken("write-token"), scopes: ["read", "write"] };
  state.providersCarried = ["arliai", "commandcode", "opencode-go"];
  const handler = createV1(ctx);

  const other = await call(
    handler,
    request("POST", "/api/v1/instances/demo/prompt", {
      headers: { authorization: "Bearer write-token" },
      body: { text: "hi", provider: "opencode-go", model: "deepseek-v4.1-flash" },
    }),
    ctx,
  );
  // Not a 409: the provider is on the instance, so the prompt is attempted.
  assert.notEqual(other.statusCode, 409, bodyOf(other).error?.message);
  assert.ok(state.requests.length > 0, "the prompt should have reached the instance");

  // A provider it does not carry is still refused, and the answer says which
  // ones it does have.
  state.requests = [];
  const stranger = await call(
    handler,
    request("POST", "/api/v1/instances/demo/prompt", {
      headers: { authorization: "Bearer write-token" },
      body: { text: "hi", provider: "openrouter", model: "x" },
    }),
    ctx,
  );
  assert.equal(stranger.statusCode, 409);
  assert.match(bodyOf(stranger).error.message, /no provider 'openrouter'/);
  assert.match(bodyOf(stranger).error.message, /commandcode/);
  assert.equal(state.requests.length, 0);
});

test("a bearer token cannot mint another token, even with a valid token", async () => {
  // The real bug: `basicAuthorized` became async, the check was `!promise`,
  // always false, so every token could mint a token. This asserts the refusal
  // with a token that is otherwise perfectly valid.
  const { ctx, state } = makeCtx();
  state.tokens.write = { hash: hashToken("write-token"), scopes: ["read", "write"] };
  const handler = createV1(ctx);

  const res = await call(
    handler,
    request("POST", "/api/v1/tokens", {
      headers: { authorization: "Bearer write-token" },
      body: { name: "sneaky" },
    }),
    ctx,
  );
  assert.equal(res.statusCode, 401, "a token must not be able to mint a token");
  // And nothing was written.
  assert.equal(state.tokens.sneaky, undefined);
});

test("usage takes a window, and refuses one it cannot read", async () => {
  let seen = null;
  const { ctx, state } = makeCtx({
    usageSummary: async (options) => {
      seen = options;
      return { totals: { prompts: 1 } };
    },
  });
  state.tokens.read = { hash: hashToken("read-token"), scopes: ["read"] };
  const handler = createV1(ctx);

  const res = await call(
    handler,
    request("GET", "/api/v1/usage?since=2026-11-01&until=2026-11-27", {
      headers: { authorization: "Bearer read-token" },
    }),
    ctx,
  );
  assert.equal(res.statusCode, 200);
  assert.equal(seen.since, Date.parse("2026-11-01T00:00:00.000Z"));
  assert.equal(seen.until, Date.parse("2026-11-27T00:00:00.000Z"));
  assert.equal(typeof seen.readArchive, "function", "the durable half must be wired in");

  const bad = await call(
    handler,
    request("GET", "/api/v1/usage?since=last-tuesday", {
      headers: { authorization: "Bearer read-token" },
    }),
    ctx,
  );
  assert.equal(bad.statusCode, 400);
  assert.match(bodyOf(bad).error.message, /since is not a date/);
});

test("a token can ask who it is, and is told only what it may do", async () => {
  const { ctx, state } = makeCtx();
  state.tokens.read = { hash: hashToken("read-token"), scopes: ["read"] };
  const handler = createV1(ctx);

  const res = await call(
    handler,
    request("GET", "/api/v1/me", { headers: { authorization: "Bearer read-token" } }),
    ctx,
  );
  assert.equal(res.statusCode, 200);
  const body = bodyOf(res);
  assert.equal(body.name, "read");
  assert.equal(body.role, "viewer");
  assert.ok(body.capabilities.includes("history:read"));
  assert.ok(body.capabilities.includes("rag:read"));
  assert.ok(!body.capabilities.includes("rag:write"), "a read token must not be told it can write");
  assert.ok(!body.capabilities.includes("instances:write"));

  const anon = await call(handler, request("GET", "/api/v1/me"), ctx);
  assert.equal(anon.statusCode, 401);
});
