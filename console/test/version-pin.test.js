// Which OpenCode version an instance is pinned to.
//
// The regression: instances created before OPENCODE_VERSION existed reported a
// null version, so the cache seeder did not protect their binary and pruned it.
// A restart then failed with ENOENT for /opt/opencode/bin/opencode.
import test from "node:test";
import assert from "node:assert/strict";
import { pinnedVersion } from "../lib/instances.js";

const deployment = ({ env = [], subPath, image }) => ({
  spec: {
    template: {
      spec: {
        containers: [
          {
            name: "opencode",
            env,
            volumeMounts: subPath ? [{ name: "bin", mountPath: "/opt/opencode", subPath }] : [],
          },
        ],
        volumes: subPath ? [{ name: "bin", persistentVolumeClaim: { claimName: "cache" } }] : [],
      },
    },
  },
});

test("the env var is the first source", () => {
  assert.equal(
    pinnedVersion(deployment({ env: [{ name: "OPENCODE_VERSION", value: "2.3.0" }], subPath: "2.2.7" })),
    "2.3.0",
  );
});

test("an instance from before OPENCODE_VERSION falls back to the bin subPath", () => {
  assert.equal(pinnedVersion(deployment({ subPath: "2.1.4" })), "2.1.4");
  assert.equal(pinnedVersion(deployment({ subPath: "2.1.2" })), "2.1.2");
  assert.equal(pinnedVersion(deployment({ subPath: "2.2.2" })), "2.2.2");
});

test("an unpinned or unknown deployment reports nothing", () => {
  assert.equal(pinnedVersion(deployment({})), null);
  assert.equal(pinnedVersion(undefined), null);
  assert.equal(pinnedVersion({}), null);
});
