// Duplicating must not silently downgrade an instance.
//
// The regression: a persistent 6Gi instance was duplicated as a disposable
// default-memory one, because duplicate read only the ConfigMap (the model) and
// ignored the Deployment's volumes and resource limits. This calls the real
// helper, so deleting the inheritance fails here rather than passing on a copy
// of the same logic.
import test from "node:test";
import assert from "node:assert/strict";
import { inheritedInstanceSettings } from "../lib/instances.js";

const deployment = ({ memory, workspace, data }) => ({
  spec: {
    template: {
      spec: {
        containers: [{ name: "opencode", resources: { limits: { memory } } }],
        volumes: [
          { name: "workspace", ...workspace },
          { name: "data", ...data },
        ],
      },
    },
  },
});

const claim = (name) => ({ persistentVolumeClaim: { claimName: name } });

test("a persistent instance duplicates with its memory and storage mode", () => {
  const settings = inheritedInstanceSettings(
    deployment({ memory: "6Gi", workspace: claim("w"), data: claim("d") }),
  );
  // The switches ride along: a duplicate now inherits them too, and an
  // instance from before they existed inherits "off" rather than the defaults.
  assert.deepEqual(settings, { memory: "6Gi", persistent: true, memoryTools: false, archive: false });
});

test("a disposable instance duplicates as disposable", () => {
  const settings = inheritedInstanceSettings(
    deployment({ memory: "4Gi", workspace: { emptyDir: {} }, data: { emptyDir: {} } }),
  );
  assert.deepEqual(settings, { memory: "4Gi", persistent: false, memoryTools: false, archive: false });
});

test("a half-persistent source is not treated as persistent", () => {
  for (const [workspace, data] of [
    [claim("w"), { emptyDir: {} }],
    [{ emptyDir: {} }, claim("d")],
  ]) {
    assert.equal(
      inheritedInstanceSettings(deployment({ memory: "2Gi", workspace, data })).persistent,
      false,
    );
  }
});

test("a deployment without the agent container has no memory to inherit", () => {
  const settings = inheritedInstanceSettings({
    spec: { template: { spec: { containers: [], volumes: [] } } },
  });
  assert.equal(settings.memory, "");
  assert.equal(settings.persistent, false);
});

test("a missing deployment does not throw", () => {
  assert.deepEqual(inheritedInstanceSettings(undefined), {
    memory: "",
    persistent: false,
    // Nothing to read means nothing is granted: the copy can be given these
    // back deliberately, but silence must not hand them out.
    memoryTools: false,
    archive: false,
  });
});
