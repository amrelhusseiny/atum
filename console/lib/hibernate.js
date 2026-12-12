// hibernate.js - the pure half of freeze and wake.
//
// A hibernated instance is a Deployment scaled to zero with an annotation. The
// pods are gone and the RAM is back; the Deployment, Service, Ingress, Secrets,
// ConfigMap and PVCs stay exactly as they were. Waking it is scaling to one.
//
// This file has no cluster, so the rules can be tested: what counts as
// hibernated, and what storage must exist before it is safe to sleep.
export const HIBERNATED = "opencode.dev/hibernated";
export const HIBERNATED_AT = "opencode.dev/hibernated-at";

export function isHibernated(deployment) {
  const meta = deployment?.metadata || {};
  if ((meta.annotations || {})[HIBERNATED] === "true") return true;
  // A deployment scaled to zero by someone else is still "asleep" to a viewer.
  return (deployment?.spec?.replicas ?? 0) === 0;
}

export function hibernatedAt(deployment) {
  return (deployment?.metadata?.annotations || {})[HIBERNATED_AT] || "";
}

// Which mounts must be a claim before sleeping is safe. The workspace is the
// work; data is the session history. cache and state are rebuilt from the
// binary cache on wake, so they are not required.
export function hibernationBlocker(deployment) {
  const volumes = deployment?.spec?.template?.spec?.volumes || [];
  const missing = [];
  for (const name of ["workspace", "data"]) {
    const volume = volumes.find((v) => v.name === name);
    if (!volume?.persistentVolumeClaim?.claimName) missing.push(name);
  }
  if (missing.length === 0) return null;
  // The reason alone is not enough: a caller has to know the way out. There is
  // no in-place conversion - the volumes are fixed when the pod is created -
  // so the answer is to recreate it persistent and copy the work over.
  return (
    `this instance is disposable: it keeps ${missing.join(" and ")} in the pod, ` +
    `so sleeping would delete ${missing.length === 1 ? "it" : "them"}. ` +
    "Create a persistent instance and move the work there; an existing one " +
    "cannot be converted, because its volumes are fixed when it is created."
  );
}

export function hibernatePatch(now = new Date()) {
  return {
    spec: { replicas: 0 },
    metadata: {
      annotations: {
        [HIBERNATED]: "true",
        [HIBERNATED_AT]: now.toISOString(),
      },
    },
  };
}

export function wakePatch() {
  return {
    spec: { replicas: 1 },
    metadata: {
      annotations: {
        [HIBERNATED]: "false",
        [HIBERNATED_AT]: null,
      },
    },
  };
}
