// install.mjs - seed the shared OpenCode binary cache.
//
// Runs as a Kubernetes Job. Downloads the newest published OpenCode release
// into <CACHE_DIR>/<version>/bin/opencode. The download is parallelised and
// the publish is atomic, so concurrent seeders are safe.
//
//   CACHE_DIR       where versioned binaries are stored (default /cache)
//   NPM_REGISTRY    registry base url
//   TARGET_VERSION  pin a version; empty = resolve the latest
//   KEEP_VERSIONS   how many old versions to keep (default 3)
//
// Pure node: no curl, no tar, no busybox quirks.

import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CACHE_DIR = process.env.CACHE_DIR || "/cache";
const NPM_REGISTRY = (process.env.NPM_REGISTRY || "https://registry.npmjs.org").replace(/\/$/, "");
let TARGET_VERSION = process.env.TARGET_VERSION || "";
const KEEP_VERSIONS = parseInt(process.env.KEEP_VERSIONS || "3", 10);
const FETCH_MJS = join(dirname(fileURLToPath(import.meta.url)), "fetch.mjs");

export async function resolveLatest() {
  const res = await fetch(`${NPM_REGISTRY}/@opencode/cli/latest`);
  if (!res.ok) throw new Error(`registry returned HTTP ${res.status}`);
  const body = await res.json();
  if (!body.version) throw new Error("no version in the registry response");
  return body.version;
}

// The integrity spec the registry publishes for one package version:
// dist.integrity (ssri sha512) preferred, dist.shasum (sha1) as fallback.
// Empty when the registry metadata carries neither.
export async function fetchPackageIntegrity(pkg, version, registry = NPM_REGISTRY, fetchImpl = fetch) {
  const res = await fetchImpl(`${registry}/@opencode/${pkg}/${version}`);
  if (!res.ok) throw new Error(`registry returned HTTP ${res.status} for ${pkg}@${version}`);
  const body = await res.json();
  const dist = body?.dist || {};
  if (typeof dist.integrity === "string" && dist.integrity) return dist.integrity;
  if (typeof dist.shasum === "string" && dist.shasum) return `sha1-${dist.shasum}`;
  return "";
}

function cpuInfo() {
  try {
    return readFileSync("/proc/cpuinfo", "utf8");
  } catch {
    return "";
  }
}

// Mirrors what the npm postinstall script does: prefer the musl build on
// alpine, use the native architecture, and fall back to the baseline build
// only on x64 CPUs without AVX2.
export function pickPlatformPackage(
  targetVersion = TARGET_VERSION,
  arch = process.arch,
  info = cpuInfo(),
  registry = NPM_REGISTRY,
) {
  const machine = arch === "x64" || arch === "arm64" ? arch : "";
  if (!machine) throw new Error(`unsupported architecture: ${arch}`);
  const variant = machine === "x64" && !/(^|\s)avx2(\s|$)/i.test(info) ? "-baseline" : "";
  const pkg = `cli-linux-${machine}${variant}-musl`;
  return { pkg, url: `${registry}/@opencode/${pkg}/-/${pkg}-${targetVersion}.tgz` };
}

export function versionKey(v) {
  const m = v.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return [0, 0, 0];
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function pruneOldVersions({
  keep = [],
  target = TARGET_VERSION,
  cacheDir = CACHE_DIR,
  keepCount = KEEP_VERSIONS,
} = {}) {
  let entries = [];
  try {
    entries = readdirSync(cacheDir);
  } catch {
    return;
  }
  const versions = entries
    .filter((e) => /^\d+\.\d+\.\d+/.test(e))
    .sort((a, b) => {
      const va = versionKey(a);
      const vb = versionKey(b);
      return va[0] - vb[0] || va[1] - vb[1] || va[2] - vb[2];
    });
  // Never prune the version this run was asked to seed, and never prune a
  // version a running instance is pinned to. Pruning the target was how a
  // pinned instance could lose its binary and fail to start after a restart.
  const protectedVersions = new Set([target, ...keep].filter(Boolean));
  const stale = versions
    .filter((v) => !protectedVersions.has(v))
    .slice(0, Math.max(0, versions.length - keepCount));
  for (const old of stale) {
    console.log(`==> pruning old version ${old}`);
    rmSync(join(cacheDir, old), { recursive: true, force: true });
  }
}

async function main() {
  if (!TARGET_VERSION) TARGET_VERSION = await resolveLatest();
  console.log(`==> target version ${TARGET_VERSION}`);

  const target = join(CACHE_DIR, TARGET_VERSION);
  const binary = join(target, "bin", "opencode");

  if (existsSync(binary)) {
    console.log(`==> ${TARGET_VERSION} is already cached`);
  } else {
    const { pkg, url } = pickPlatformPackage();
    console.log(`==> fetching ${pkg} ${TARGET_VERSION}`);
    const integrity = await fetchPackageIntegrity(pkg, TARGET_VERSION);
    if (!integrity) {
      throw new Error(
        `registry gave no integrity metadata for ${pkg}@${TARGET_VERSION}; refusing to seed an unverified binary`,
      );
    }
    const tmp = join(CACHE_DIR, `.tmp-${TARGET_VERSION}-${process.pid}`);
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(join(tmp, "bin"), { recursive: true });

    execFileSync(process.execPath, [FETCH_MJS, url, join(tmp, "bin", "opencode"), "16", integrity], {
      stdio: "inherit",
    });

    chmodSync(join(tmp, "bin", "opencode"), 0o755);
    rmSync(target, { recursive: true, force: true });
    renameSync(tmp, target);
    console.log(`==> cached ${TARGET_VERSION}`);
  }

  pruneOldVersions({
    keep: String(process.env.PROTECT_VERSIONS || "")
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean),
  });

  try {
    const out = execFileSync(join(target, "bin", "opencode"), ["--version"], { encoding: "utf8" });
    console.log(`==> ${out.trim()}`);
  } catch (err) {
    console.error(`warning: could not run the cached binary: ${err.message}`);
  }
  console.log("==> done");
}

function isMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  main().catch((err) => {
    console.error(`error: ${err.message}`);
    process.exit(1);
  });
}
