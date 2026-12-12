// Freeze and wake: the rules, without a cluster.
import test from "node:test";
import assert from "node:assert/strict";
import {
  HIBERNATED,
  HIBERNATED_AT,
  hibernatePatch,
  hibernatedAt,
  hibernationBlocker,
  isHibernated,
  wakePatch,
} from "../lib/hibernate.js";

const persisted = {
  metadata: { annotations: {} },
  spec: {
    replicas: 1,
    template: {
      spec: {
        volumes: [
          { name: "workspace", persistentVolumeClaim: { claimName: "opencode-demo-workspace" } },
          { name: "data", persistentVolumeClaim: { claimName: "opencode-demo-data" } },
        ],
      },
    },
  },
};

test("a running, annotated deployment is not hibernated", () => {
  assert.equal(isHibernated(persisted), false);
  assert.equal(
    isHibernated({
      ...persisted,
      metadata: { annotations: { [HIBERNATED]: "false" } },
    }),
    false,
  );
});

test("the annotation or zero replicas means hibernated", () => {
  assert.equal(
    isHibernated({
      ...persisted,
      metadata: { annotations: { [HIBERNATED]: "true" } },
    }),
    true,
  );
  assert.equal(isHibernated({ ...persisted, spec: { ...persisted.spec, replicas: 0 } }), true);
});

test("sleeping is refused while the workspace or data live in the pod", () => {
  const disposable = {
    ...persisted,
    spec: {
      ...persisted.spec,
      template: {
        spec: {
          volumes: [{ name: "workspace", emptyDir: {} }, { name: "data", emptyDir: {} }],
        },
      },
    },
  };
  assert.match(hibernationBlocker(disposable), /workspace and data/);
  assert.equal(hibernationBlocker(persisted), null);

  const half = {
    ...persisted,
    spec: {
      ...persisted.spec,
      template: {
        spec: {
          volumes: [
            { name: "workspace", persistentVolumeClaim: { claimName: "w" } },
            { name: "data", emptyDir: {} },
          ],
        },
      },
    },
  };
  assert.match(hibernationBlocker(half), /data/);
});

test("the hibernate patch only scales to zero and records the time", () => {
  const patch = hibernatePatch(new Date("2026-11-13T10:00:00Z"));
  assert.equal(patch.spec.replicas, 0);
  assert.equal(patch.metadata.annotations[HIBERNATED], "true");
  assert.equal(patch.metadata.annotations[HIBERNATED_AT], "2026-11-13T10:00:00.000Z");
});

test("the wake patch scales to one and clears the marker", () => {
  const patch = wakePatch();
  assert.equal(patch.spec.replicas, 1);
  assert.equal(patch.metadata.annotations[HIBERNATED], "false");
  assert.equal(patch.metadata.annotations[HIBERNATED_AT], null);
});

test("a deployment with no replicas field reads as asleep and has no timestamp", () => {
  assert.equal(isHibernated({ metadata: {}, spec: {} }), true);
  assert.equal(isHibernated({}), true);
  assert.equal(hibernatedAt({ metadata: {} }), "");
  assert.equal(hibernatedAt({}), "");
});

test("the sleep timestamp is read back for the console", () => {
  const dep = {
    metadata: { annotations: { [HIBERNATED_AT]: "2026-11-13T10:00:00.000Z" } },
    spec: { replicas: 0 },
  };
  assert.equal(hibernatedAt(dep), "2026-11-13T10:00:00.000Z");
});

test("the asleep guard names the instance and carries a 409", async () => {
  const { asleepError } = await import("../lib/instances.js");
  const err = asleepError("demo");
  assert.equal(err.status, 409);
  assert.match(err.message, /'demo' is asleep/);
  assert.match(err.message, /wake it first/);
});

test("requireAwake refuses a sleeping instance before any request", async () => {
  const { requireAwake } = await import("../lib/instances.js");
  const asleep = {
    metadata: { annotations: { [HIBERNATED]: "true" } },
    spec: { replicas: 0 },
  };
  await assert.rejects(
    () => requireAwake("demo", { read: async () => asleep }),
    (err) => err.status === 409 && /asleep/.test(err.message),
  );
  await requireAwake("demo", { read: async () => persisted });
  await assert.rejects(
    () =>
      requireAwake("gone", {
        read: async () => {
          throw Object.assign(new Error("not found"), { status: 404 });
        },
      }),
    (err) => err.status === 404,
  );
});
