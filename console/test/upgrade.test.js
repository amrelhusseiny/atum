// Moving an instance between OpenCode versions: the rules, the patch, and the
// refusals. Pure, so none of this needs a cluster.
import test from "node:test";
import assert from "node:assert/strict";
import {
  compareVersions,
  isValidVersion,
  parseVersion,
  upgradeBlocker,
  upgradePatch,
  versionDelta,
} from "../lib/upgrade.js";

test("a version is a version, and nothing else is", () => {
  for (const ok of ["2.2.7", "2.3.0", "10.0.1", "2.3.0-rc.1"]) {
    assert.equal(isValidVersion(ok), true, ok);
  }
  // The value becomes a directory name and a subPath, so a path is not one.
  for (const bad of ["", "..", "../etc", "2.2", "2.2.7/../../x", "latest", null, undefined, "2.2.7; rm"]) {
    assert.equal(isValidVersion(bad), false, String(bad));
  }
  assert.deepEqual(parseVersion("2.3.0-rc.1"), {
    major: 2,
    minor: 3,
    patch: 0,
    prerelease: "rc.1",
  });
  assert.equal(parseVersion("nope"), null);
});

test("versions compare numerically, not as strings", () => {
  // The classic: "2.10.0" < "2.9.0" as strings.
  assert.equal(compareVersions("2.10.0", "2.9.0"), 1);
  assert.equal(compareVersions("2.2.7", "2.2.7"), 0);
  assert.equal(compareVersions("2.2.7", "2.3.0"), -1);
  assert.equal(compareVersions("3.0.0", "2.99.99"), 1);
  // A prerelease sorts below the release it precedes.
  assert.equal(compareVersions("2.3.0-rc.1", "2.3.0"), -1);
  assert.equal(compareVersions("2.3.0", "2.3.0-rc.1"), 1);
  // Unknown is not "equal": a caller must be able to tell them apart.
  assert.equal(compareVersions("latest", "2.3.0"), null);
});

test("a delta names the kind of change, so a bump can be judged", () => {
  assert.equal(versionDelta("2.2.7", "2.3.0"), "minor");
  assert.equal(versionDelta("2.2.7", "3.0.0"), "major");
  assert.equal(versionDelta("2.2.7", "2.2.8"), "patch");
  assert.equal(versionDelta("2.2.7", "2.2.7"), "same");
  assert.equal(versionDelta(null, "2.2.7"), "new");
  assert.equal(versionDelta("garbage", "2.2.7"), "unknown");
});

// A Deployment shaped like a real one: opencode is not the first container,
// and the version lives in both an env var and a mount.
const deployment = ({ env = true, mount = true } = {}) => ({
  spec: {
    template: {
      metadata: { labels: {} },
      spec: {
        containers: [
          {
            name: "opencode",
            image: "node:26.13.0-alpine",
            env: [
              { name: "HOME", value: "/home/node" },
              ...(env ? [{ name: "OPENCODE_VERSION", value: "2.2.7" }] : []),
            ],
            volumeMounts: [
              ...(mount ? [{ name: "bin", mountPath: "/opt/opencode", subPath: "2.2.7" }] : []),
              { name: "workspace", mountPath: "/workspace" },
            ],
          },
        ],
      },
    },
  },
});

test("the patch is a JSON patch, because a merge patch drops the container", () => {
  // Verified against the API server: a merge patch on `containers` replaces
  // the entry, and it is rejected with "image: Required value". A JSON patch
  // addresses the two values in place.
  const ops = upgradePatch(deployment(), "2.3.0");
  for (const op of ops) {
    assert.ok(["add", "replace"].includes(op.op), op.op);
    assert.ok(op.path.startsWith("/spec/template/"), op.path);
  }
  // The version the console reads.
  assert.ok(
    ops.some((o) => /\/containers\/0\/env\/1\/value$/.test(o.path) && o.value === "2.3.0"),
    "OPENCODE_VERSION is patched in place",
  );
  // The mount the pod actually reads.
  assert.ok(
    ops.some((o) => /\/volumeMounts\/0\/subPath$/.test(o.path) && o.value === "2.3.0"),
    "the bin mount subPath is patched",
  );
  // A version change must roll the pod even if nothing else differs.
  assert.ok(
    ops.some((o) => o.path.includes("version-hash") && o.value === "2.3.0"),
    "the pod is rolled",
  );
});

test("the container is found by name, not by position", () => {
  const dep = deployment();
  // Put a sidecar first, as a real pod does.
  dep.spec.template.spec.containers.unshift({ name: "broker", env: [], volumeMounts: [] });
  const ops = upgradePatch(dep, "2.3.0");
  assert.ok(
    ops.some((o) => o.path.includes("/containers/1/env/")),
    "the opencode container is index 1, so the patch must use 1",
  );
});

test("an instance made before the env var existed gets one added", () => {
  // It reads its version from the mount only; patching that alone would leave
  // the console and the pod disagreeing.
  const ops = upgradePatch(deployment({ env: false }), "2.3.0");
  assert.ok(
    ops.some((o) => o.op === "add" && /\/env\/-$/.test(o.path) && o.value.name === "OPENCODE_VERSION"),
    "OPENCODE_VERSION is appended",
  );
});

test("an instance that does not mount the binary is refused, not patched", () => {
  assert.throws(() => upgradePatch(deployment({ mount: false }), "2.3.0"), /does not mount/);
  assert.throws(() => upgradePatch({ spec: { template: { spec: { containers: [] } } } }, "2.3.0"), /no opencode container/);
});

test("what is refused before anything is patched", () => {
  // Asleep: patching a scaled-to-zero deployment would silently wake it on the
  // new binary without anyone choosing to.
  assert.match(upgradeBlocker({ hibernated: true, from: "2.2.7", to: "2.3.0" }), /asleep/);
  // Already there: a no-op is a mistake worth naming, not a silent success.
  assert.match(upgradeBlocker({ hibernated: false, from: "2.2.7", to: "2.2.7" }), /already runs/);
  // Not a version: the value becomes a path.
  assert.match(upgradeBlocker({ hibernated: false, from: "2.2.7", to: "../x" }), /is not a version/);
  // The happy path has no blocker.
  assert.equal(upgradeBlocker({ hibernated: false, from: "2.2.7", to: "2.3.0" }), null);
  // An instance with no recorded version can still be set to one.
  assert.equal(upgradeBlocker({ hibernated: false, from: null, to: "2.3.0" }), null);
});

test("a downgrade is allowed: it is the rollback path", () => {
  // Deliberately not refused. If an upgrade goes wrong the operator needs to
  // be able to name the old version, and the automatic rollback uses the same
  // patch.
  assert.equal(upgradeBlocker({ hibernated: false, from: "2.3.0", to: "2.2.7" }), null);
  assert.equal(versionDelta("2.3.0", "2.2.7"), "minor");
});
