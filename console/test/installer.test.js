// The installer has to pick the package that matches the pod architecture.
// This is the regression test for the arm64/x64 selection.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fetchPackageIntegrity,
  pickPlatformPackage,
  pruneOldVersions,
  versionKey,
} from "../../installer/install.mjs";
import { verifyIntegrity } from "../../installer/fetch.mjs";
import { createHash } from "node:crypto";

test("pickPlatformPackage uses the arm64 musl package on arm64", () => {
  const target = pickPlatformPackage("2.2.5", "arm64", "");
  assert.equal(target.pkg, "cli-linux-arm64-musl");
  assert.equal(
    target.url,
    "https://registry.npmjs.org/@opencode/cli-linux-arm64-musl/-/cli-linux-arm64-musl-2.2.5.tgz",
  );
});

test("pickPlatformPackage uses the normal x64 package when AVX2 is present", () => {
  const target = pickPlatformPackage("2.2.5", "x64", "flags\t\t: fpu avx2 sse4_2\n");
  assert.equal(target.pkg, "cli-linux-x64-musl");
});

test("pickPlatformPackage uses the x64 baseline package without AVX2", () => {
  const target = pickPlatformPackage("2.2.5", "x64", "flags\t\t: fpu sse4_2\n");
  assert.equal(target.pkg, "cli-linux-x64-baseline-musl");
});

test("pickPlatformPackage rejects an unknown architecture", () => {
  assert.throws(() => pickPlatformPackage("2.2.5", "s390x", ""), /unsupported architecture/);
});

test("versionKey sorts dotted versions numerically", () => {
  assert.deepEqual(versionKey("2.10.0"), [2, 10, 0]);
  assert.deepEqual(versionKey("2.2.5"), [2, 2, 5]);
  assert.deepEqual(versionKey("not-a-version"), [0, 0, 0]);
});

test("pruning never removes the version that was just seeded", () => {
  const dir = mkdtempSync(join(tmpdir(), "cache-prune-"));
  try {
    // The real failure: an older target with newer versions already cached.
    // Sorted oldest first, the target is the first prune candidate.
    for (const version of ["2.1.2", "2.2.4", "2.2.5", "2.2.7"]) {
      mkdirSync(join(dir, version, "bin"), { recursive: true });
    }
    pruneOldVersions({ target: "2.1.2", cacheDir: dir, keepCount: 3 });
    const left = readdirSync(dir).sort();
    assert.ok(left.includes("2.1.2"), `2.1.2 was pruned: ${left.join(", ")}`);
    assert.equal(left.length, 3, left.join(", "));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pruning keeps a version an instance is pinned to", () => {
  const dir = mkdtempSync(join(tmpdir(), "cache-protect-"));
  try {
    for (const version of ["2.0.0", "2.1.2", "2.2.0", "2.2.1"]) {
      mkdirSync(join(dir, version, "bin"), { recursive: true });
    }
    pruneOldVersions({ target: "2.2.1", keep: ["2.1.2"], cacheDir: dir, keepCount: 2 });
    const left = readdirSync(dir).sort();
    assert.ok(left.includes("2.1.2"), `a pinned version was pruned: ${left.join(", ")}`);
    assert.ok(left.includes("2.2.1"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the seeded tarball must match the registry integrity metadata", async () => {
  const payload = Buffer.from("tarball-bytes");
  const sha512 = createHash("sha512").update(payload).digest("base64");
  const sha1 = createHash("sha1").update(payload).digest("hex");
  assert.equal(verifyIntegrity(payload, `sha512-${sha512}`), true);
  assert.equal(verifyIntegrity(payload, `sha1-${sha1}`), true);
  assert.throws(() => verifyIntegrity(payload, `sha512-${Buffer.from("other").toString("base64")}`), /integrity mismatch/);
  assert.throws(() => verifyIntegrity(payload, "md5-deadbeef"), /unsupported integrity spec/);

  const stub = (body) => async (url) => {
    assert.match(url, /@opencode\/cli-linux-x64-musl\/2\.2\.5$/);
    return { ok: true, json: async () => body };
  };
  assert.equal(
    await fetchPackageIntegrity("cli-linux-x64-musl", "2.2.5", "https://registry.test", stub({ dist: { integrity: `sha512-${sha512}`, shasum: sha1 } })),
    `sha512-${sha512}`,
    "dist.integrity is preferred",
  );
  assert.equal(
    await fetchPackageIntegrity("cli-linux-x64-musl", "2.2.5", "https://registry.test", stub({ dist: { shasum: sha1 } })),
    `sha1-${sha1}`,
    "dist.shasum is the fallback",
  );
  assert.equal(
    await fetchPackageIntegrity("cli-linux-x64-musl", "2.2.5", "https://registry.test", stub({ dist: {} })),
    "",
    "no metadata means no integrity spec (the installer refuses to seed)",
  );
});
