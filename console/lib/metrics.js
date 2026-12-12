// metrics.js - one short-lived, single-flight read of pod metrics.
//
// Both the instance list and the header totals need the same endpoint. Reading
// it twice on every state refresh was pure duplicate work. metrics-server only
// refreshes every 15 seconds, so a five-second cache is safe.
import { k8s, NAMESPACE } from "./core.js";

const TTL_MS = 5000;
let cached = null;
let cachedAt = 0;
let pending = null;

// The reader is injectable so the cache can be tested without a cluster.
export async function podMetrics({
  fetchMetrics,
  now = Date.now,
} = {}) {
  const at = now();
  if (cached && at - cachedAt < TTL_MS) return cached;
  if (pending) return pending;
  const read =
    fetchMetrics ||
    (() => k8s(`/apis/metrics.k8s.io/v1beta1/namespaces/${NAMESPACE}/pods`));
  pending = Promise.resolve()
    .then(() => read())
    .then((body) => {
      cached = body;
      cachedAt = now();
      return body;
    })
    .catch(() => {
      // A failed read must not stick: the next caller should try again.
      return { items: [] };
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

// Tests and explicit refresh paths can drop the sample.
export function clearPodMetrics() {
  cached = null;
  cachedAt = 0;
  pending = null;
}
