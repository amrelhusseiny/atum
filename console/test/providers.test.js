// Provider policy and config are pure functions, so the isolation rules can
// be checked without a cluster or a real provider key.
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildProvidersBlock,
  computeFullGrant,
  computeSecretGrant,
  normalizeModels,
  normalizeProviderBaseURL,
  probeProvider,
  providerSecretName,
  refreshAllProviders,
  refreshProvider,
  testProvider,
} from "../lib/providers.js";

const policy = {
  providers: {
    commandcode: { secret: "COMMANDCODE_API_KEY" },
    openrouter: { secret: "OPENROUTER_API_KEY" },
  },
};

const values = {
  COMMANDCODE_API_KEY: "Y29tbWFuZA==",
  OPENROUTER_API_KEY: "b3BlbnJvdXRlcg==",
  GITHUB_TOKEN: "Z2l0aHVi",
  DEPLOY_KEY: "ZGVwbG95",
};

test("a grant keeps named secrets and the instance's own provider key", () => {
  assert.deepEqual(computeSecretGrant(policy, values, "commandcode"), [
    "COMMANDCODE_API_KEY",
    "DEPLOY_KEY",
    "GITHUB_TOKEN",
  ]);
});

test("an explicit grant narrows the named secrets but keeps the own key", () => {
  assert.deepEqual(computeSecretGrant(policy, values, "commandcode", ["GITHUB_TOKEN"]), [
    "COMMANDCODE_API_KEY",
    "GITHUB_TOKEN",
  ]);
  assert.deepEqual(computeSecretGrant(policy, values, "commandcode", []), [
    "COMMANDCODE_API_KEY",
  ]);
});

test("an explicit grant cannot borrow another provider's key", () => {
  assert.throws(
    () => computeSecretGrant(policy, values, "commandcode", ["OPENROUTER_API_KEY"]),
    (err) => err.status === 400 && /another provider/.test(err.message),
  );
});

test("an explicit grant rejects unknown and malformed names", () => {
  assert.throws(
    () => computeSecretGrant(policy, values, "commandcode", ["NO_SUCH_SECRET"]),
    (err) => err.status === 400 && /unknown secret/.test(err.message),
  );
  assert.throws(
    () => computeSecretGrant(policy, values, "commandcode", ["not a name"]),
    (err) => err.status === 400 && /invalid secret name/.test(err.message),
  );
});

test("provider secret names are stable", () => {
  assert.equal(providerSecretName("commandcode"), "COMMANDCODE_API_KEY");
  assert.equal(providerSecretName("opencode-go"), "OPENCODE_GO_API_KEY");
});

test("model discovery filters tools, routes Claude, and puts free models first", () => {
  const normalized = normalizeModels([
    "z-model",
    { id: "claude-sonnet", name: "Claude Sonnet", supported_endpoints: ["/messages"] },
    { id: "no-tools", supported_parameters: ["temperature"] },
    { id: "free:free", name: "Free", supported_parameters: ["tools"] },
    { id: "a-model", name: "A Model", supported_parameters: ["tools"] },
  ]);
  assert.deepEqual(normalized.models, ["free:free", "a-model", "claude-sonnet", "z-model"]);
  assert.equal(normalized.routes["claude-sonnet"], "anthropic");
  assert.equal(normalized.routes["a-model"], undefined);
  assert.equal(normalized.modelNames["claude-sonnet"], "Claude Sonnet");
  assert.equal(normalized.modelNames["no-tools"], undefined);
});

test("the provider block uses the broker placeholder, never a key", () => {
  const block = buildProvidersBlock(
    {
      providers: {
        commandcode: {
          label: "Command Code",
          package: "@opencode/ai/providers/openai-compatible",
          models: ["deepseek/deepseek-v4-flash", "claude-sonnet-5"],
          modelNames: { "claude-sonnet-5": "Claude Sonnet 5" },
          routes: { "claude-sonnet-5": "anthropic" },
        },
        "opencode-go": { label: "OpenCode Go", inherit: true },
      },
    },
    ["commandcode", "opencode-go"],
    "deepseek/deepseek-v4-flash",
  );

  assert.equal(block.commandcode.settings.baseURL, "http://127.0.0.1:8081/proxy/commandcode");
  assert.equal(block.commandcode.settings.apiKey, "broker");
  assert.equal(block.commandcode.models["claude-sonnet-5"].package, "@opencode/ai/providers/anthropic-compatible");
  assert.equal(block.commandcode.models["deepseek/deepseek-v4-flash"].name, "deepseek-v4-flash");
  assert.equal(block["opencode-go"].settings.apiKey, "broker");
  assert.equal(block["opencode-go"].package, undefined);
  assert.equal(JSON.stringify(block).includes("sk-"), false);
});

test("a pasted completion endpoint becomes the API base", () => {
  assert.equal(
    normalizeProviderBaseURL("https://api.arliai.com/v1/chat/completions"),
    "https://api.arliai.com/v1",
  );
  assert.equal(
    normalizeProviderBaseURL("https://api.arliai.com/v1/chat/completions/"),
    "https://api.arliai.com/v1",
  );
  assert.equal(
    normalizeProviderBaseURL(" https://api.example.test/v1/ "),
    "https://api.example.test/v1",
  );
  assert.throws(() => normalizeProviderBaseURL(""), /baseURL is required/);
  assert.throws(() => normalizeProviderBaseURL("not a url"), /valid url/);
  assert.throws(() => normalizeProviderBaseURL("ftp://api.example.test/v1"), /http or https/);
  assert.throws(
    () => normalizeProviderBaseURL("https://api.example.test/v1?key=secret"),
    /query or fragment/,
  );
});

test("a provider probe reads models with the configured auth header", async () => {
  let seen = null;
  const result = await probeProvider({
    baseURL: "https://api.example.test/v1/chat/completions",
    apiKey: "test-key",
    header: "Authorization",
    prefix: "Bearer ",
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return new Response(
        JSON.stringify({
          data: [
            { id: "b-model" },
            { id: "a-model", name: "A Model" },
            { id: "no-tools", supported_parameters: ["temperature"] },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });
  assert.equal(seen.url, "https://api.example.test/v1/models");
  assert.equal(seen.init.headers.Authorization, "Bearer test-key");
  assert.equal(result.ok, true);
  assert.equal(result.count, 2);
  assert.deepEqual(result.models, ["a-model", "b-model"]);
  assert.equal(JSON.stringify(result).includes("test-key"), false);
});

test("a provider probe explains auth and base-url failures", async () => {
  const unauthorized = await probeProvider({
    baseURL: "https://api.example.test/v1",
    apiKey: "bad-key",
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: { message: "invalid key" } }), { status: 401 }),
  });
  assert.equal(unauthorized.ok, false);
  assert.equal(unauthorized.status, 401);
  assert.match(unauthorized.hint, /API key/);
  assert.equal(JSON.stringify(unauthorized).includes("bad-key"), false);

  const missing = await probeProvider({
    baseURL: "https://api.example.test/v1/chat/completions",
    apiKey: "test-key",
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: "not found" }), { status: 404 }),
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 404);
  assert.equal(missing.url, "https://api.example.test/v1/models");
  assert.match(missing.hint, /base URL/);
});

test("a provider probe rejects a 200 response that is not a model list", async () => {
  const result = await probeProvider({
    baseURL: "https://api.example.test/v1",
    apiKey: "test-key",
    fetchImpl: async () => new Response("<html>not json</html>", { status: 200 }),
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /model list/);
});

test("testing a saved provider uses the stored key and normalizes the base", async () => {
  let seen = null;
  const result = await testProvider(
    { id: "arliai" },
    {
      readPolicy: async () => ({
        providers: {
          arliai: {
            secret: "ARLIAI_API_KEY",
            baseURL: "https://api.example.test/v1/chat/completions",
            header: "Authorization",
            prefix: "Bearer ",
          },
        },
      }),
      readSecretValues: async () => ({
        ARLIAI_API_KEY: Buffer.from("stored-key", "utf8").toString("base64"),
      }),
      fetchImpl: async (url, init) => {
        seen = { url, init };
        return new Response(JSON.stringify({ data: [{ id: "model-one" }] }), { status: 200 });
      },
    },
  );
  assert.equal(seen.url, "https://api.example.test/v1/models");
  assert.equal(seen.init.headers.Authorization, "Bearer stored-key");
  assert.equal(result.ok, true);
  assert.deepEqual(result.models, ["model-one"]);
});

test("refreshing a provider persists normalized models and base URL", async () => {
  const policy = {
    providers: {
      arliai: {
        secret: "ARLIAI_API_KEY",
        baseURL: "https://api.example.test/v1/chat/completions",
        header: "Authorization",
        prefix: "Bearer ",
        models: ["old-model"],
        modelsAt: "",
      },
    },
  };
  let written = null;
  const result = await refreshProvider("arliai", {
    readPolicy: async () => policy,
    readSecretValues: async () => ({
      ARLIAI_API_KEY: Buffer.from("stored-key", "utf8").toString("base64"),
    }),
    writePolicy: async (next) => {
      written = next;
    },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ data: [{ id: "z-model" }, { id: "a-model", name: "A Model" }] }),
        { status: 200 },
      ),
  });
  assert.equal(result.ok, true);
  assert.equal(result.count, 2);
  assert.deepEqual(result.models, ["a-model", "z-model"]);
  assert.equal(written.providers.arliai.baseURL, "https://api.example.test/v1");
  assert.deepEqual(written.providers.arliai.models, ["a-model", "z-model"]);
  assert.equal(written.providers.arliai.modelNames["a-model"], "A Model");
  assert.ok(written.providers.arliai.modelsAt);
});

test("a failed refresh keeps the old model list", async () => {
  const result = await refreshProvider("arliai", {
    readPolicy: async () => ({
      providers: {
        arliai: {
          secret: "ARLIAI_API_KEY",
          baseURL: "https://api.example.test/v1",
          models: ["old-model"],
        },
      },
    }),
    readSecretValues: async () => ({
      ARLIAI_API_KEY: Buffer.from("stored-key", "utf8").toString("base64"),
    }),
    writePolicy: async () => {},
    fetchImpl: async () => new Response("not found", { status: 404 }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 404);
  assert.deepEqual(result.models, ["old-model"]);
});

test("refreshing all providers skips catalog providers", async () => {
  const policy = {
    providers: {
      custom: {
        secret: "CUSTOM_API_KEY",
        baseURL: "https://api.example.test/v1",
        models: ["old"],
      },
      catalog: { inherit: true, models: ["catalog-model"] },
    },
  };
  const results = await refreshAllProviders({
    readPolicy: async () => policy,
    readSecretValues: async () => ({
      CUSTOM_API_KEY: Buffer.from("stored-key", "utf8").toString("base64"),
    }),
    writePolicy: async () => {},
    fetchImpl: async () =>
      new Response(JSON.stringify({ models: [{ id: "new-model" }] }), { status: 200 }),
  });
  assert.equal(results.length, 2);
  assert.equal(results[0].ok, true);
  assert.deepEqual(results[0].models, ["new-model"]);
  assert.equal(results[1].skipped, true);
  assert.deepEqual(results[1].models, ["catalog-model"]);
});

test("creating a block for an unknown provider is refused, not skipped", () => {
  assert.throws(
    () => buildProvidersBlock({ providers: { commandcode: { label: "Command Code" } } }, ["nope"], "x"),
    (err) => err.status === 400 && /no provider 'nope'/.test(err.message),
  );
  // The message names what is available, so the caller can fix it.
  assert.throws(
    () => buildProvidersBlock({ providers: { commandcode: { label: "C" } } }, ["nope"], "x"),
    /commandcode/,
  );
  // A known provider still builds.
  const block = buildProvidersBlock(
    { providers: { commandcode: { label: "C", models: ["m"] } } },
    ["commandcode"],
    "m",
  );
  assert.ok(block.commandcode);
});

test("a new instance's grant is every key, so any provider in the config works", () => {
  // A provider listed in the config but missing from the broker is not
  // "available" - the broker answers 404 "has no usable secret". The two have
  // to move together or the picker lies.
  assert.deepEqual(computeFullGrant(policy, values), [
    "COMMANDCODE_API_KEY",
    "DEPLOY_KEY",
    "GITHUB_TOKEN",
    "OPENROUTER_API_KEY",
  ]);
  // An empty store is an empty grant, not an error.
  assert.deepEqual(computeFullGrant(policy, {}), []);
  assert.deepEqual(computeFullGrant(policy, undefined), []);
});

test("an explicit request still narrows, and still refuses another provider's key", () => {
  // Widening the default must not remove the ability to ask for less, and the
  // guard against borrowing a key by name stays for that path.
  assert.deepEqual(computeSecretGrant(policy, values, "commandcode", []), ["COMMANDCODE_API_KEY"]);
  assert.throws(
    () => computeSecretGrant(policy, values, "commandcode", ["OPENROUTER_API_KEY"]),
    (err) => err.status === 400,
  );
});

test("a provider baseURL is checked before it is saved or called", () => {
  // Every one of these is a branch, and the branches are the contract: a
  // baseURL with credentials, a query or a fragment must never reach a request.
  assert.equal(normalizeProviderBaseURL("https://api.example.com/v1"), "https://api.example.com/v1");
  // Whitespace is trimmed, a trailing slash kept (the caller strips it).
  assert.equal(normalizeProviderBaseURL("  https://api.example.com/v1  "), "https://api.example.com/v1");
  const refuses = (value, pattern) =>
    assert.throws(() => normalizeProviderBaseURL(value), pattern, JSON.stringify(value));
  refuses("", /baseURL is required/);
  refuses("not a url", /not a valid url/);
  refuses("ftp://api.example.com", /must use http or https/);
  refuses("https://user:pass@api.example.com", /must not contain credentials/);
  refuses("https://api.example.com/?q=1", /query or fragment/);
  refuses("https://api.example.com/#x", /query or fragment/);
});

test("a model list is normalised from every shape a provider returns", () => {
  // It answers an object - models, their routes and their display names - not
  // an array: the picker needs the display name, and the router needs to know
  // which endpoint speaks which dialect.
  // It takes the items, not the response that wrapped them: callers pass
  // result.items.
  const openai = normalizeModels([{ id: "m1" }, { id: "m2" }]);
  assert.deepEqual(openai.models, ["m1", "m2"]);
  // A bare array of ids is what some providers return, and the string form is
  // a model too.
  assert.deepEqual(normalizeModels(["b", "a"]).models, ["a", "b"]);
  // Free models come first, then alphabetical, so the picker is stable.
  assert.deepEqual(normalizeModels(["paid", "x:free"]).models, ["x:free", "paid"]);
  // A model that cannot call tools cannot drive this agent, so it is dropped.
  const withParams = normalizeModels([
    { id: "keep", supported_parameters: ["tools", "temperature"] },
    { id: "drop", supported_parameters: ["temperature"] },
  ]);
  assert.deepEqual(withParams.models, ["keep"]);
  // An Anthropic-only model is routed, so the request goes to the right path.
  const routed = normalizeModels([{ id: "a1", supported_endpoints: ["/messages"] }]);
  assert.equal(routed.routes.a1, "anthropic");
  // Junk in, empty out - never a throw.
  assert.deepEqual(normalizeModels(null).models, []);
  assert.deepEqual(normalizeModels({}).models, []);
  assert.deepEqual(normalizeModels([null, 7, {}]).models, []);
  // The display name travels with the model.
  assert.equal(normalizeModels([{ id: "m", name: "Model M" }]).modelNames.m, "Model M");
});
