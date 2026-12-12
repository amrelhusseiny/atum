// rag-embed.js - turning text into vectors, through a provider the console
// already knows.
//
// The console does not hold an embedding key of its own. It asks the provider
// the operator configured, by the same rules everything else follows: the key
// comes from the console's own secret store, and the host must be one the
// policy allows. `RAG_PROVIDER` and `RAG_MODEL` choose which.
//
// arliai serves an OpenAI-compatible embeddings endpoint with one model,
// `Qwen3-VL-Embedding-8B`, at 4096 dimensions, and refuses more than 20 inputs
// per request. Those are the facts this file is built around.
import { readPolicy, readSecretValues } from "./providers.js";
import { embeddingRequest, parseEmbeddingResponse, EMBED_BATCH } from "./rag.js";

export const DEFAULT_PROVIDER = process.env.RAG_PROVIDER || "arliai";
export const DEFAULT_MODEL = process.env.RAG_MODEL || "Qwen3-VL-Embedding-8B";
export const DIMENSIONS = Number(process.env.RAG_DIMENSIONS || 4096);
const TIMEOUT_MS = Number(process.env.RAG_EMBED_TIMEOUT_MS || 60000);

/**
 * Where to send an embedding request, and with what credential.
 *
 * Read per call rather than cached: a key replaced on the Secrets tab must take
 * effect on the next put, not after a restart.
 */
export async function embeddingTarget({ provider = DEFAULT_PROVIDER, model = DEFAULT_MODEL } = {}) {
  const policy = await readPolicy();
  const config = (policy.providers || {})[provider];
  if (!config) {
    throw Object.assign(
      new Error(
        `no provider '${provider}' is configured; add one on the Providers tab, or set RAG_PROVIDER`,
      ),
      { status: 409 },
    );
  }
  const values = await readSecretValues();
  const raw = values[config.secret];
  if (!raw) {
    throw Object.assign(
      new Error(`the provider '${provider}' has no stored key (${config.secret})`),
      { status: 409 },
    );
  }
  const apiKey = Buffer.from(raw, "base64").toString("utf8");
  const base = String(config.baseURL || "").replace(/\/+$/, "");
  if (!base) {
    throw Object.assign(new Error(`the provider '${provider}' has no baseURL`), { status: 409 });
  }
  return {
    provider,
    model,
    // The policy stores the API base (…/v1); embeddings live beside chat.
    url: `${base}/embeddings`,
    header: config.header || "Authorization",
    prefix: config.prefix ?? "Bearer ",
    apiKey,
  };
}

/**
 * Embed up to 20 strings in one request.
 *
 * More than 20 is refused by the endpoint, so the caller batches - `embedAll`
 * does that. Kept as one request here so a caller can control the batching.
 */
export async function embedBatch(texts, { target, fetchImpl = fetch, signal } = {}) {
  const t = target || (await embeddingTarget());
  const body = embeddingRequest({ model: t.model, inputs: texts });
  const headers = { "content-type": "application/json", accept: "application/json" };
  headers[t.header] = `${t.prefix || ""}${t.apiKey}`;

  const response = await fetchImpl(t.url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    redirect: "error",
    signal: signal || AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // Handled below: a non-JSON answer is not usable.
  }
  if (!response.ok) {
    const detail =
      parsed?.error?.message || parsed?.message || parsed?.error || text.slice(0, 200) || `HTTP ${response.status}`;
    // Every upstream refusal is a bad gateway from the caller's perspective,
    // including an auth failure: the console's credential with the provider is
    // not the caller's credential with the console.
    throw Object.assign(new Error(`the embedding provider refused: ${detail}`), {
      status: 502,
    });
  }
  if (!parsed) {
    throw Object.assign(new Error("the embedding provider did not answer with JSON"), { status: 502 });
  }
  return parseEmbeddingResponse(parsed, texts.length);
}

/**
 * Embed any number of strings, in batches of 20.
 *
 * Sequential on purpose: the endpoint is the bottleneck, and a burst of parallel
 * requests is how a provider starts rate-limiting an operator who was indexing
 * one document.
 */
export async function embedAll(texts, options = {}) {
  const out = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const batch = texts.slice(i, i + EMBED_BATCH);
    const vectors = await embedBatch(batch, options);
    out.push(...vectors);
  }
  return out;
}

// Is the configured embedding provider usable? Answers rather than throws, so
// the stats panel can say why it is not.
export async function embeddingStatus(options = {}) {
  try {
    const target = await embeddingTarget(options);
    return {
      ok: true,
      provider: target.provider,
      model: target.model,
      url: target.url,
      dimensions: DIMENSIONS,
      batch: EMBED_BATCH,
    };
  } catch (err) {
    return {
      ok: false,
      provider: options.provider || DEFAULT_PROVIDER,
      model: options.model || DEFAULT_MODEL,
      error: err.message,
      dimensions: DIMENSIONS,
      batch: EMBED_BATCH,
    };
  }
}
