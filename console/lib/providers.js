// providers.js - the AI endpoints, their keys, the named secrets, and the
// model list read from each endpoint.
//
// One store behind both tabs: a provider's key is a secret like any other, so
// replacing it is the same edit wherever it is done.
import { k8s, NAMESPACE } from "./core.js";

// --- providers --------------------------------------------------------------
// A provider is a paid AI endpoint whose key lives in a secret. The instance
// talks to the broker, which injects the real key - so the key never enters
// the container.
export const PROVIDER_PRESETS = {
  anthropic: {
    label: "Anthropic",
    package: "@opencode/ai/providers/anthropic",
    baseURL: "https://api.anthropic.com",
    header: "x-api-key",
    prefix: "",
    models: ["claude-opus-4-1", "claude-sonnet-4-5", "claude-haiku-4-5"],
  },
  openai: {
    label: "OpenAI",
    baseURL: "https://api.openai.com",
    header: "Authorization",
    prefix: "Bearer ",
    models: ["gpt-5.2", "gpt-5.2-mini", "gpt-5.1"],
  },
  google: {
    label: "Google",
    package: "@opencode/ai/providers/google",
    baseURL: "https://generativelanguage.googleapis.com",
    header: "x-goog-api-key",
    prefix: "",
    models: ["gemini-3-pro", "gemini-2.5-flash"],
  },
  groq: {
    label: "Groq",
    baseURL: "https://api.groq.com",
    header: "Authorization",
    prefix: "Bearer ",
    models: ["llama-3.3-70b-versatile"],
  },
  openrouter: {
    label: "OpenRouter",
    // The OpenAI-compatible base. /models sits beside /chat/completions.
    baseURL: "https://openrouter.ai/api/v1",
    header: "Authorization",
    prefix: "Bearer ",
    models: ["anthropic/claude-sonnet-4.5", "openai/gpt-5.2"],
  },
  // OpenCode Go. The OpenAI-compatible route: one base url, one key, and the
  // anthropic-route models (Claude Haiku, Qwen, Gemini) stay out of it because
  // they answer on a different path.
  "opencode-go": {
    label: "OpenCode Go",
    // A catalog provider: OpenCode already knows its endpoint and routes each
    // model to the right path, so only the key is supplied.
    inherit: true,
    baseURL: "https://opencode.ai/inference/go/openai/v1",
    header: "Authorization",
    prefix: "Bearer ",
    models: [
      "deepseek-v4.1-flash",
      "deepseek-v4-pro",
      "glm-5.3-flash",
      "glm-5.3",
      "glm-5.2",
      "kimi-k3",
      "kimi-k3.1-pro",
      "kimi-k2.7-code",
      "minimax-m3.1-flash",
      "qwen3.8-flash",
      "longcat-2.0",
      "step-5-preview",
      "hy3",
      "mimo-v2.5-pro",
    ],
  },
  // Command Code. OpenAI compatible, and the model names carry their vendor.
  commandcode: {
    label: "Command Code",
    baseURL: "https://api.commandcode.ai/provider/v1",
    header: "Authorization",
    prefix: "Bearer ",
    // Every model the endpoint lists, free ones first. The Claude family
    // answers on the anthropic route, so those carry a package of their own
    // in the block the container gets.
    models: [
      "stealth/glyph-cluster:free",
      "reflection/beam:free",
      "poolside/laguna-s-2.1-free",
      "MiniMaxAI/MiniMax-M2.5",
      "MiniMaxAI/MiniMax-M2.7",
      "MiniMaxAI/MiniMax-M3",
      "Qwen/Qwen3.6-Max-Preview",
      "Qwen/Qwen3.6-Plus",
      "Qwen/Qwen3.7-Flash",
      "Qwen/Qwen3.7-Max",
      "Qwen/Qwen3.7-Plus",
      "Qwen/Qwen3.8-27B",
      "Qwen/Qwen3.8-Flash",
      "Qwen/Qwen3.8-Max",
      "Qwen/Qwen3.8-Max-0902",
      "Qwen/Qwen3.8-Max-Prime",
      "Qwen/Qwen3.8-Omni-Flash",
      "claude-fable-5",
      "claude-fable-5-1",
      "claude-haiku-4-5-20251001",
      "claude-haiku-5-5",
      "claude-opus-4-7",
      "claude-opus-4-8",
      "claude-opus-5",
      "claude-opus-5-5",
      "claude-sonnet-4-6",
      "claude-sonnet-5",
      "claude-sonnet-5-5",
      "deepseek/deepseek-v4-flash",
      "deepseek/deepseek-v4-flash-fast",
      "deepseek/deepseek-v4-flash-vision-exp",
      "deepseek/deepseek-v4-pro",
      "deepseek/deepseek-v4.1-flash",
      "deepseek/deepseek-v4.1-flash-fast",
      "google/gemini-3.1-flash-lite",
      "google/gemini-3.5-flash",
      "google/gemini-3.5-flash-lite",
      "google/gemini-3.6-flash",
      "google/gemini-3.7-flash",
      "google/gemini-3.8-flash",
      "google/gemini-4-argon",
      "gpt-5.3-codex",
      "gpt-5.4",
      "gpt-5.4-mini",
      "gpt-5.5",
      "gpt-5.6-luna",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-6-astra",
      "gpt-6-luna",
      "gpt-6-sol",
      "gpt-6.1-sol",
      "inclusionai/ling-3.1-flash",
      "meituan/LongCat-2.0",
      "meta/muse-spark-1.1",
      "meta/muse-spark-1.2",
      "meta/muse-spark-1.2-contributor",
      "meta/muse-spark-1.3",
      "meta/muse-spark-1.3-contributor",
      "meta/muse-spark-open",
      "meta/muse-wonder-1.0",
      "minimax/minimax-m3.1-flash",
      "mistral/mistral-large-4",
      "moonshotai/Kimi-K2.5",
      "moonshotai/Kimi-K2.6",
      "moonshotai/Kimi-K2.7-Code",
      "moonshotai/Kimi-K2.7-Code-Highspeed",
      "moonshotai/Kimi-K3",
      "moonshotai/Kimi-K3.1-Pro",
      "nvidia/nemotron-3-ultra-550b-a55b",
      "nvidia/nemotron-3.5-super-vl",
      "ornith/ornith-1.5-122b",
      "sakana/fugu-ultra",
      "stepfun/Step-3.5-Flash",
      "stepfun/Step-3.7-Flash",
      "stepfun/Step-5-Preview",
      "tencent/hy3-paid",
      "tencent/hy4-preview",
      "thinkingmachines/inkling",
      "thinkingmachines/inkling-small",
      "xai/grok-4.5",
      "xai/grok-4.6",
      "xai/grok-4.7",
      "xiaomi/mimo-v2.6-flash",
      "xiaomi/mimo-v2.6-pro",
      "xiaomi/mimo-v2.6-pro-ultraspeed",
      "z-ai/glm-5.3-flash",
      "z-ai/glm-5.3-flashx",
      "zai-org/GLM-5",
      "zai-org/GLM-5.1",
      "zai-org/GLM-5.2",
      "zai-org/GLM-5.2-Fast",
      "zai-org/GLM-5.3",
    ],
    routes: {
      "claude-sonnet-5-5": "anthropic",
      "claude-sonnet-5": "anthropic",
      "claude-sonnet-4-6": "anthropic",
      "claude-fable-5-1": "anthropic",
      "claude-fable-5": "anthropic",
      "claude-opus-5-5": "anthropic",
      "claude-opus-5": "anthropic",
      "claude-opus-4-8": "anthropic",
      "claude-opus-4-7": "anthropic",
      "claude-haiku-5-5": "anthropic",
      "claude-haiku-4-5-20251001": "anthropic",
    },
  },
};

// The model list is not a fixed thing: an endpoint adds models, retires them,
// and moves them between routes. So it is read from the provider itself -
// `<baseURL>/models` - and written into the provider's record. A new container
// always gets the list as it is at that moment, with no console edit in
// between. The list is cached for a while so the page load does not call out
// every time.
export const MODELS_TTL_MS = 10 * 60 * 1000;

// The part of discovery that does not touch the cluster or the network. It is
// exported so the filtering, routing and ordering rules can be tested without
// a provider key.
export function normalizeModels(items) {
  const models = [];
  const routes = {};
  const modelNames = {};
  for (const m of Array.isArray(items) ? items : []) {
    if (!m || (typeof m !== "string" && !m.id)) continue;
    const mid = typeof m === "string" ? m : m.id;
    models.push(mid);
    if (typeof m !== "object") continue;
    // The endpoint's own name for it, so a block reads "DeepSeek V4 Flash"
    // rather than "deepseek-v4-flash".
    if (m.name) modelNames[mid] = m.name;
    const endpoints = Array.isArray(m.supported_endpoints) ? m.supported_endpoints : null;
    if (endpoints && !endpoints.includes("/chat/completions") && endpoints.includes("/messages")) {
      routes[mid] = "anthropic";
    }
    // An endpoint that lists what a model can do is trusted: a model without
    // tool calling cannot drive this agent, so it is not offered.
    const params = Array.isArray(m.supported_parameters) ? m.supported_parameters : null;
    if (params && !params.includes("tools")) {
      models.pop();
      delete modelNames[mid];
      delete routes[mid];
    }
  }
  // Free first, then alphabetical: the picker starts on a free model and the
  // order does not jump around between refreshes.
  const free = (m) => /:free$|-free$/.test(m);
  models.sort((a, b) => {
    const fa = free(a);
    const fb = free(b);
    if (fa !== fb) return fa ? -1 : 1;
    return a.localeCompare(b);
  });
  return { models, routes, modelNames };
}

// A base URL is not an endpoint. People paste the completion URL from a
// provider's docs ("…/v1/chat/completions"), but every caller here appends
// "/models" or "/chat/completions" to it. Normalize the common full-endpoint
// forms before testing, saving, or calling the provider.
export function normalizeProviderBaseURL(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    throw Object.assign(new Error("a baseURL is required"), { status: 400 });
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw Object.assign(new Error("the baseURL is not a valid url"), { status: 400 });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw Object.assign(new Error("the baseURL must use http or https"), { status: 400 });
  }
  if (url.username || url.password) {
    throw Object.assign(new Error("the baseURL must not contain credentials"), { status: 400 });
  }
  if (url.search || url.hash) {
    throw Object.assign(new Error("the baseURL must not contain a query or fragment"), {
      status: 400,
    });
  }
  let path = url.pathname.replace(/\/+$/, "");
  path = path.replace(/\/(?:chat\/completions|completions)$/i, "");
  url.pathname = path || "/";
  const normalized = url.toString();
  return normalized.endsWith("/") ? normalized.slice(0, -1) : normalized;
}

const PROBE_TIMEOUT_MS = 15000;

function probeHint(status, error) {
  if (status === 401 || status === 403) {
    return "Check the API key, the auth header, and the prefix.";
  }
  if (status === 404) {
    return "Check the base URL path. It usually ends at /v1, not /v1/chat/completions.";
  }
  if (status === 429) {
    return "The provider rate-limited the test. Try again in a moment.";
  }
  if (status >= 500) {
    return "The provider returned a server error. Try again later.";
  }
  if (!status && /timeout/i.test(String(error || ""))) {
    return "The provider did not answer before the timeout. Check DNS, TLS and the hostname.";
  }
  return "Check the base URL, the key, and the provider's status.";
}

// The raw model-list request. It is separate from probeProvider because a
// successful probe also needs the model details (routes and display names) to
// update the policy, while the UI only needs the ids.
async function requestProviderModels({
  baseURL,
  apiKey,
  header = "Authorization",
  prefix = "Bearer ",
  fetchImpl = fetch,
  timeoutMs = PROBE_TIMEOUT_MS,
} = {}) {
  const base = normalizeProviderBaseURL(baseURL);
  const url = `${base}/models`;
  const started = Date.now();
  if (!apiKey) {
    return {
      ok: false,
      status: 0,
      url,
      elapsedMs: 0,
      error: "an api key is required",
      hint: "Add the provider key, or save it first and leave the field empty.",
    };
  }
  const headers = { accept: "application/json" };
  if (header) headers[header] = `${prefix || ""}${apiKey}`;
  try {
    const response = await fetchImpl(url, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const elapsedMs = Date.now() - started;
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      // Some providers answer an error page rather than JSON. The status is
      // still useful, and a 200 without JSON is not a usable model list.
      if (response.ok) {
        body = null;
      }
    }
    if (!response.ok) {
      const error =
        body?.error?.message ||
        body?.message ||
        body?.error ||
        response.statusText ||
        `HTTP ${response.status}`;
      return {
        ok: false,
        status: response.status,
        url,
        elapsedMs,
        error: String(error),
        hint: probeHint(response.status, error),
      };
    }
    const items = Array.isArray(body?.data)
      ? body.data
      : Array.isArray(body?.models)
        ? body.models
        : null;
    if (!items) {
      return {
        ok: false,
        status: response.status,
        url,
        elapsedMs,
        error: "the response did not contain a model list",
        hint: "Use the provider's API base URL, such as https://api.arliai.com/v1.",
      };
    }
    return { ok: true, status: response.status, url, elapsedMs, items };
  } catch (err) {
    const elapsedMs = Date.now() - started;
    const message = err?.name === "TimeoutError"
      ? `timed out after ${Math.round(timeoutMs / 1000)}s`
      : err?.message || "the provider could not be reached";
    return {
      ok: false,
      status: 0,
      url,
      elapsedMs,
      error: message,
      hint: probeHint(0, message),
    };
  }
}

// A probe is safe to run while the user is typing: it reads the model list,
// which is normally free, and returns no credential.
export async function probeProvider(options = {}) {
  const result = await requestProviderModels(options);
  if (!result.ok) return result;
  const { models } = normalizeModels(result.items);
  return {
    ok: true,
    status: result.status,
    url: result.url,
    elapsedMs: result.elapsedMs,
    models,
    count: models.length,
  };
}

// Test the values currently in the form. If the editor left the key blank,
// use the key already stored under the provider's secret. This is what makes
// "Test connection" work before the first save and on an existing provider.
export async function testProvider(body = {}, deps = {}) {
  const readPolicyImpl = deps.readPolicy || readPolicy;
  const readSecretValuesImpl = deps.readSecretValues || readSecretValues;
  const policy = await readPolicyImpl();
  const current = body.id ? policy.providers?.[body.id] : null;
  const secret = body.secret || current?.secret || (body.id ? providerSecretName(body.id) : "");
  let apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (!apiKey && secret) {
    const values = await readSecretValuesImpl();
    apiKey = Buffer.from(values[secret] || "", "base64").toString("utf8");
  }
  if (!apiKey) {
    throw Object.assign(new Error("an api key is required to test the provider"), {
      status: 400,
    });
  }
  const baseURL = normalizeProviderBaseURL(body.baseURL || current?.baseURL || "");
  return probeProvider({
    baseURL,
    apiKey,
    header: body.header || current?.header || "Authorization",
    prefix: body.prefix !== undefined ? body.prefix : current?.prefix ?? "Bearer ",
    ...(body.timeoutMs ? { timeoutMs: body.timeoutMs } : {}),
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
  });
}

// Fetch and persist a provider's models. This is the one path used by save,
// the refresh buttons, and the TTL refresh in listProviders.
export async function refreshProvider(
  id,
  {
    fetchImpl,
    readPolicy: readPolicyImpl = readPolicy,
    readSecretValues: readSecretValuesImpl = readSecretValues,
    writePolicy: writePolicyImpl = writePolicy,
  } = {},
) {
  const policy = await readPolicyImpl();
  const p = policy.providers?.[id];
  if (!p) throw Object.assign(new Error(`no provider '${id}'`), { status: 404 });
  if (p.inherit) {
    return {
      ok: true,
      id,
      skipped: true,
      models: p.models || [],
      count: (p.models || []).length,
      modelsAt: p.modelsAt || "",
    };
  }
  const values = await readSecretValuesImpl();
  const apiKey = p.secret
    ? Buffer.from(values[p.secret] || "", "base64").toString("utf8")
    : "";
  let baseURL;
  try {
    baseURL = normalizeProviderBaseURL(p.baseURL);
  } catch (err) {
    return {
      ok: false,
      id,
      status: err.status || 0,
      error: err.message,
      hint: "Fix the provider base URL.",
      models: p.models || [],
      count: (p.models || []).length,
    };
  }
  const result = await requestProviderModels({
    baseURL,
    apiKey,
    header: p.header,
    prefix: p.prefix,
    fetchImpl,
  });
  if (!result.ok) {
    return {
      ...result,
      id,
      models: p.models || [],
      count: (p.models || []).length,
    };
  }
  const { models, routes, modelNames } = normalizeModels(result.items);
  const updated = {
    ...p,
    baseURL,
    models,
    routes,
    modelNames,
    modelsAt: new Date().toISOString(),
  };
  policy.providers[id] = updated;
  await writePolicyImpl(policy);
  return {
    ok: true,
    id,
    status: result.status,
    url: result.url,
    elapsedMs: result.elapsedMs,
    models,
    count: models.length,
    modelsAt: updated.modelsAt,
  };
}

export async function refreshAllProviders({ fetchImpl, ...deps } = {}) {
  const readPolicyImpl = deps.readPolicy || readPolicy;
  const policy = await readPolicyImpl();
  const results = [];
  // Sequential on purpose: each refresh writes the same policy ConfigMap.
  for (const id of Object.keys(policy.providers || {})) {
    try {
      results.push(await refreshProvider(id, { fetchImpl, ...deps }));
    } catch (err) {
      results.push({
        ok: false,
        id,
        status: err.status || 0,
        error: err.message || "refresh failed",
      });
    }
  }
  return results;
}

export async function discoverModels(id, { force = false, fetchImpl } = {}) {
  const policy = await readPolicy();
  const p = policy.providers?.[id];
  // A catalog provider (OpenCode Go) brings its own list from models.dev.
  if (!p || p.inherit) return p || null;
  const fresh = p.modelsAt && Date.now() - Date.parse(p.modelsAt) < MODELS_TTL_MS;
  if (!force && fresh) return p;

  const refreshed = await refreshProvider(id, { fetchImpl }).catch(() => ({ ok: false }));
  // The old list stays. A provider that is down must not empty the picker.
  if (!refreshed.ok) return p;
  return (await readPolicy()).providers?.[id] || p;
}

export async function listProviders(policyInput, valuesInput) {
  // Do not discover while the page is loading. Each provider can take a
  // second or more; doing that sequentially made /api/state wait for every
  // stale endpoint. The stored list is enough for the picker, and the
  // explicit Refresh models action, Save and instance creation still refresh.
  const policy = policyInput ?? (await readPolicy());
  const values = valuesInput ?? (await readSecretValues());
  const providers = policy.providers || {};
  return Object.entries(providers).map(([id, p]) => ({
    id,
    label: p.label || id,
    secret: p.secret || "",
    baseURL: p.baseURL || "",
    header: p.header || "Authorization",
    prefix: p.prefix ?? "",
    models: p.models || [],
    package: p.package || "@opencode/ai/providers/openai-compatible",
    inherit: !!p.inherit,
    routes: p.routes || {},
    modelsAt: p.modelsAt || "",
    // The key lives in the console's own secret store, so the Secrets tab
    // always shows the one a new container will get.
    hasKey: !!(p.secret && values[p.secret]),
  }));
}

// The secret a provider's key lives in when none is named: COMMANDCODE_API_KEY.
export function providerSecretName(id) {
  return `${String(id).toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_API_KEY`;
}

// The secrets a new instance's broker may use. Provider keys are isolated:
// the instance gets its own provider's key, not every provider's. Named
// secrets stay available when no list is given; an explicit list narrows the
// grant to those names (and still includes the instance's own provider key).
// The grant for an instance that should be able to use any provider.
//
// Every provider key and every named secret, because a provider listed in the
// config but missing from the broker is not "available" - the broker answers
// 404 "has no usable secret". The two have to move together or the UI lies.
//
// This is a deliberate widening: an instance can spend any key it holds. It is
// right for a single-user sandbox, where the alternative is recreating an
// instance to change provider. If this ever serves more than one person, put
// the per-provider grant back.
export function computeFullGrant(policy, values) {
  const allowed = new Set();
  for (const name of Object.keys(values || {})) allowed.add(name);
  return [...allowed].sort();
}

export function computeSecretGrant(policy, values, providerId, requested = null) {
  const providers = policy.providers || {};
  const providerSecrets = new Set(
    Object.values(providers)
      .map((p) => p?.secret)
      .filter(Boolean),
  );
  const own = providers?.[providerId]?.secret;
  const allowed = new Set();

  if (requested === null) {
    for (const name of Object.keys(values)) {
      if (!providerSecrets.has(name)) allowed.add(name);
    }
  } else {
    for (const raw of requested) {
      const name = String(raw || "").trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        throw Object.assign(new Error(`invalid secret name '${raw}'`), { status: 400 });
      }
      if (!(name in values)) {
        throw Object.assign(new Error(`unknown secret '${name}'`), { status: 400 });
      }
      if (providerSecrets.has(name) && name !== own) {
        throw Object.assign(
          new Error(`provider key '${name}' belongs to another provider`),
          { status: 400 },
        );
      }
      allowed.add(name);
    }
  }

  if (own) allowed.add(own);
  return [...allowed].sort();
}

// The grant a new instance gets: everything, so any provider works from the
// first prompt. An explicit `requested` list still narrows it, for a caller
// that wants to - v1 accepts one.
export async function secretGrant(providerId, requested = null) {
  const policy = await readPolicy();
  const values = await readSecretValues();
  if (Array.isArray(requested)) {
    return computeSecretGrant(policy, values, providerId, requested);
  }
  return computeFullGrant(policy, values);
}

export async function saveProvider(id, body) {
  if (!/^[a-z0-9]([-a-z0-9_]*[a-z0-9])?$/.test(id || "")) {
    throw Object.assign(new Error("invalid provider id"), { status: 400 });
  }
  const policy = await readPolicy();
  policy.providers = policy.providers || {};
  if (body.delete) {
    delete policy.providers[id];
    await writePolicy(policy);
    return { ok: true, id, deleted: true };
  }

  const preset = PROVIDER_PRESETS[id] || {};
  const current = policy.providers[id] || {};
  const secret = body.secret || current.secret || providerSecretName(id);
  const suppliedModels = Array.isArray(body.models)
    ? body.models.map((m) => String(m || "").trim()).filter(Boolean)
    : null;
  policy.providers[id] = {
    label: body.label || current.label || preset.label || id,
    secret,
    baseURL: normalizeProviderBaseURL(
      body.baseURL || preset.baseURL || current.baseURL || "",
    ),
    header: body.header || preset.header || current.header || "Authorization",
    prefix: body.prefix !== undefined ? body.prefix : current.prefix ?? preset.prefix ?? "",
    // A blank Models field means "read them from the provider", not "clear
    // the stored list". The refresh below fills it in on success.
    models: suppliedModels?.length ? suppliedModels : current.models || preset.models || [],
    package: body.package || current.package || preset.package || "@opencode/ai/providers/openai-compatible",
    inherit: body.inherit !== undefined ? !!body.inherit : current.inherit ?? !!preset.inherit,
    // Models that answer on a route of their own, and the package that speaks
    // it. Claude answers on /messages, everything else on /chat/completions.
    routes: body.routes || current.routes || preset.routes || {},
  };

  // The key is stored in the console's own secret store, under the provider's
  // secret name - so it shows on the Secrets tab, is editable there, and is
  // what every new container reads. An absent value keeps the current key.
  const values = await readSecretValues();
  const key = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (key) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(secret)) {
      throw Object.assign(new Error("the secret name is not a valid key name"), {
        status: 400,
      });
    }
    values[secret] = Buffer.from(key, "utf8").toString("base64");
    policy.secrets = policy.secrets || {};
    const existing = policy.secrets[secret] || {};
    policy.secrets[secret] = {
      // The provider's own host, so the policy describes where the key may go.
      hosts: existing.hosts?.length ? existing.hosts : [new URL(policy.providers[id].baseURL).host],
      header: policy.providers[id].header,
      prefix: policy.providers[id].prefix,
      description: existing.description || `${policy.providers[id].label} api key`,
    };
    await writeSecretValues(values);
    await publishAvailableSecrets(values);
  } else if (!values[secret]) {
    throw Object.assign(new Error("an api key is required"), { status: 400 });
  }

  await writePolicy(policy);
  // Ask the provider what it offers, so the record is never a snapshot from
  // the preset. Return the result: a failed lookup must reach the form instead
  // of becoming a success toast with no models.
  const refresh = await refreshProvider(id).catch((err) => ({
    ok: false,
    id,
    status: err.status || 0,
    error: err.message || "model discovery failed",
  }));
  return { ok: true, id, deleted: false, refresh };
}

export async function writePolicy(policy) {
  await k8s(`/api/v1/namespaces/${NAMESPACE}/configmaps/opencode-secrets-policy`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      apiVersion: "v1",
      kind: "ConfigMap",
      metadata: { name: "opencode-secrets-policy", namespace: NAMESPACE },
      data: { "policy.json": JSON.stringify(policy) },
    }),
  });
}

// The providers block that goes into an instance's opencode.json.
//
// The v2 shape: a provider names its runtime package, its settings (endpoint
// and key) and the models it offers. The endpoint is the broker's loopback
// proxy, and the key is a placeholder: the real value stays in the broker and
// is injected into the outbound request. A duplicated ConfigMap therefore
// contains no provider credential.
export function buildProvidersBlock(policy, providerIds, model, proxyBase = "http://127.0.0.1:8081/proxy/") {
  const ids = Array.isArray(providerIds) ? providerIds.filter(Boolean) : [];
  // An unknown provider used to be skipped silently, so the instance was
  // created with a model no provider could serve and failed at the first
  // prompt. Refuse it at create time instead.
  const known = policy.providers || {};
  const unknown = ids.filter((id) => !known[id]);
  if (unknown.length) {
    throw Object.assign(
      new Error(
        `no provider '${unknown[0]}' is configured; add it on the Providers tab, or use one of: ${Object.keys(known).sort().join(", ") || "(none)"}`,
      ),
      { status: 400 },
    );
  }
  const block = {};
  for (const id of ids) {
    const p = policy.providers?.[id];
    if (!p) continue;
    if (p.inherit) {
      // A catalog provider keeps its own per-model routing; the broker still
      // owns the endpoint override and the credential.
      block[id] = {
        name: p.label || id,
        settings: { baseURL: `${proxyBase}${id}`, apiKey: "broker" },
      };
      continue;
    }
    const routes = p.routes || {};
    const names = p.modelNames || {};
    const models = [...new Set([...(p.models || []), ...(model ? [model] : [])])];
    block[id] = {
      name: p.label || id,
      package: p.package || "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: `${proxyBase}${id}`, apiKey: "broker" },
      ...(models.length
        ? {
            models: Object.fromEntries(
              models.map((m) => [
                m,
                {
                  name: names[m] || String(m).split("/").pop(),
                  // A model on another route carries its own package; the
                  // provider's baseURL still applies.
                  ...(routes[m] === "anthropic"
                    ? { package: "@opencode/ai/providers/anthropic-compatible" }
                    : {}),
                },
              ]),
            ),
          }
        : {}),
    };
  }
  return block;
}

// Every provider the console knows about. A new instance gets all of them in
// its config, so the model can be changed to any provider without recreating
// it - which is the whole point of a sandbox.
export async function allProviderIds() {
  const policy = await readPolicy();
  return Object.keys(policy.providers || {}).sort();
}

export async function providersBlock(providerIds, model) {
  const ids = Array.isArray(providerIds) ? providerIds.filter(Boolean) : [];
  if (!ids.length) return {};
  // The container gets the list as it is now, not as it was when the console
  // last looked.
  for (const id of ids) await discoverModels(id, { force: true }).catch(() => {});
  const policy = await readPolicy();
  return buildProvidersBlock(policy, ids, model);
}


// What an agent needs to reach a model, written where it looks.
//


// --- secrets ----------------------------------------------------------------
//
// One secret object holds every value the console knows: the named secrets the
// agents use, and the api keys of the providers. One store, one tab, so a key
// is changed in one place and the next container carries the new one.

export async function readSecretValues() {
  try {
    const secret = await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/opencode-secrets`);
    return secret.data || {};
  } catch {
    return {};
  }
}

export async function writeSecretValues(data) {
  await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/opencode-secrets`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      apiVersion: "v1",
      kind: "Secret",
      metadata: { name: "opencode-secrets", namespace: NAMESPACE },
      type: "Opaque",
      data,
    }),
  });
}

export async function publishAvailableSecrets(data) {
  await k8s(`/api/v1/namespaces/${NAMESPACE}/configmaps/opencode-secrets-available`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      apiVersion: "v1",
      kind: "ConfigMap",
      metadata: { name: "opencode-secrets-available", namespace: NAMESPACE },
      data: { "available-secrets.txt": Object.keys(data).sort().join("\n") },
    }),
  });
}

export async function listSecrets(policyInput, valuesInput) {
  const policy = policyInput ?? (await readPolicy());
  const values = valuesInput ?? (await readSecretValues());
  const providers = policy.providers || {};
  // Which provider a secret belongs to, if any: the tab labels it instead of
  // leaving a key looking like an ordinary variable.
  const owner = (name) =>
    Object.entries(providers).find(([, p]) => p.secret === name)?.[0] || null;
  return {
    secrets: Object.keys(values)
      .sort()
      .map((name) => {
        const p = policy.secrets?.[name] || {};
        return {
          name,
          hosts: p.hosts || [],
          header: p.header || null,
          prefix: p.prefix ?? null,
          description: p.description || "",
          provider: owner(name),
        };
      }),
    policy,
  };
}

export async function readPolicy() {
  try {
    const cm = await k8s(`/api/v1/namespaces/${NAMESPACE}/configmaps/opencode-secrets-policy`);
    return JSON.parse(cm.data?.["policy.json"] || "{}");
  } catch {
    return { secrets: {}, providers: {} };
  }
}

export async function setSecret(name, body) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name || "")) {
    throw Object.assign(new Error("invalid secret name"), { status: 400 });
  }
  const policy = await readPolicy();
  policy.secrets = policy.secrets || {};

  // Read the existing secrets, keep the other values untouched.
  const existing = await readSecretValues();

  if (body.delete) {
    delete existing[name];
    delete policy.secrets[name];
  } else {
    // An absent value keeps the current one - values are never read back,
    // so editing the hosts of a secret must not wipe its value.
    if (typeof body.value === "string") {
      existing[name] = Buffer.from(body.value, "utf8").toString("base64");
    } else if (!(name in existing)) {
      throw Object.assign(new Error("a value is required"), { status: 400 });
    }
    const current = policy.secrets[name] || {};
    policy.secrets[name] = {
      hosts: Array.isArray(body.hosts) ? body.hosts : current.hosts || [],
      header: body.header || current.header || "Authorization",
      prefix: body.prefix !== undefined ? body.prefix : current.prefix ?? "Bearer ",
      description: body.description !== undefined ? body.description : current.description || "",
    };
  }

  await writeSecretValues(existing);

  await k8s(`/api/v1/namespaces/${NAMESPACE}/configmaps/opencode-secrets-policy`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      apiVersion: "v1",
      kind: "ConfigMap",
      metadata: { name: "opencode-secrets-policy", namespace: NAMESPACE },
      data: { "policy.json": JSON.stringify(policy) },
    }),
  });

  // Publish the names so the opencode containers can see them.
  await publishAvailableSecrets(existing);

  return { ok: true, name, deleted: !!body.delete };
}

