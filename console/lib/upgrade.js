// upgrade.js - the pure half of moving an instance to another OpenCode
// version.
//
// An instance pins its binary at creation: the Deployment mounts
// /opt/opencode/<version> from the shared cache (a `subPath`) and carries
// OPENCODE_VERSION for the console to read. Moving it is therefore a patch of
// those two things, plus the rollout the pod does anyway.
//
// Nothing here talks to the cluster, so the rules - what a valid version is,
// which direction it goes, what the patch looks like - can be tested.

// A release tag like 2.2.7. Deliberately strict: the value becomes a directory
// name in a shared volume and a subPath, so a surprising string is a path.
export const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

export function isValidVersion(version) {
  return typeof version === "string" && VERSION_RE.test(version.trim());
}

// Parse into [major, minor, patch, prerelease]. A prerelease sorts *below* the
// release it precedes, so 2.3.0-rc.1 < 2.3.0.
export function parseVersion(version) {
  const m = VERSION_RE.exec(String(version || "").trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] || "",
  };
}

// -1, 0 or 1. Null when either side is not a version, so a caller can tell
// "unknown" from "equal" instead of silently treating junk as 0.0.0.
export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return null;
  for (const key of ["major", "minor", "patch"]) {
    if (pa[key] !== pb[key]) return pa[key] < pb[key] ? -1 : 1;
  }
  // A release outranks any prerelease of the same number.
  if (pa.prerelease === pb.prerelease) return 0;
  if (!pa.prerelease) return 1;
  if (!pb.prerelease) return -1;
  return pa.prerelease < pb.prerelease ? -1 : 1;
}

// What kind of change is this? The console shows this before it rolls a pod,
// because a major bump is the one worth a second look.
export function versionDelta(from, to) {
  if (!from) return "new";
  const cmp = compareVersions(from, to);
  if (cmp === null) return "unknown";
  if (cmp === 0) return "same";
  const a = parseVersion(from);
  const b = parseVersion(to);
  if (!a || !b) return "unknown";
  if (a.major !== b.major) return "major";
  if (a.minor !== b.minor) return "minor";
  return "patch";
}

// Where the version lives, as JSON-pointer paths into the pod template.
//
// A strategic merge patch is the wrong tool here and fails loudly: a list of
// containers is merged *by name*, but a merge patch replaces the whole entry,
// so the container loses its image and its mount paths - the API server
// rejects it ("image: Required value"). A JSON patch addresses the two values
// in place instead, which is what "change only this" means.
//
// {container} and {mount} are the indices the caller found, so this works even
// if the container is not first.
// The indices to patch, from the Deployment as it is. `env` needs the index of
// OPENCODE_VERSION, which may not exist on an instance made before the env var
// did - in that case its position is the end of the list.
export function upgradeTargets(dep) {
  const containers = dep?.spec?.template?.spec?.containers || [];
  const container = containers.findIndex((c) => c.name === "opencode");
  if (container < 0) return null;
  const env = containers[container].env || [];
  const envIndex = env.findIndex((e) => e.name === "OPENCODE_VERSION");
  const mounts = containers[container].volumeMounts || [];
  const mount = mounts.findIndex((m) => m.name === "bin");
  return { container, envIndex, mount, hasEnv: envIndex >= 0, hasMount: mount >= 0 };
}

// The JSON patch for a version, given the deployment as it is now.
export function upgradePatch(dep, version) {
  const t = upgradeTargets(dep);
  if (!t) throw new Error("the instance has no opencode container");
  const ops = [
    // A version change must roll the pod even if nothing else differs, because
    // a mount is resolved when the pod starts. `add` on annotations merges.
    {
      op: "add",
      path: "/spec/template/metadata/annotations/opencode.dev~1version-hash",
      value: version,
    },
  ];
  if (t.hasEnv) {
    ops.push({
      op: "replace",
      path: `/spec/template/spec/containers/${t.container}/env/${t.envIndex}/value`,
      value: version,
    });
  } else {
    // An instance made before the env var existed reads its version from the
    // mount only. Add the env var so the console and the pod agree.
    ops.push({
      op: "add",
      path: `/spec/template/spec/containers/${t.container}/env/-`,
      value: { name: "OPENCODE_VERSION", value: version },
    });
  }
  if (t.hasMount) {
    ops.push({
      op: "replace",
      path: `/spec/template/spec/containers/${t.container}/volumeMounts/${t.mount}/subPath`,
      value: version,
    });
  } else {
    throw new Error("the instance does not mount the binary from the cache");
  }
  return ops;
}

// Should this be refused before anything is patched?
//
// The only hard refusal is a sleeping instance: scaling to zero and changing the
// binary at the same time leaves a pod that comes back on the new version
// without anyone having chosen to wake it. Waking first is one extra call.
export function upgradeBlocker({ hibernated, from, to } = {}) {
  if (!isValidVersion(to)) {
    return `'${to || ""}' is not a version like 2.2.7`;
  }
  if (hibernated) {
    return "this instance is asleep; wake it first, then upgrade it";
  }
  if (from && compareVersions(from, to) === 0) {
    return `this instance already runs ${to}`;
  }
  return null;
}
