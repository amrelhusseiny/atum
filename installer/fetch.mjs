// fetch.mjs - download the OpenCode binary tarball in parallel and extract
// the executable out of it.
//
// No npm dependencies, no curl, no tar: just node's fetch and zlib.
//
//   node fetch.mjs <url> <output-path> [concurrency] [integrity]
//
// integrity is an ssri-style spec from the registry metadata
// (`sha512-<base64>` from dist.integrity, or `sha1-<hex>` from
// dist.shasum). When given, the reassembled tarball must match it before
// anything is extracted: a corrupted or substituted download fails here
// instead of becoming the binary every instance runs.
//
// The tarball contains exactly one file we care about: package/bin/opencode.

import { createHash, timingSafeEqual } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { writeFileSync, mkdirSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const WANTED = "package/bin/opencode";

// Verify bytes against an ssri-style integrity spec. Returns true on a
// match; throws on a mismatch or an unsupported algorithm.
export function verifyIntegrity(buffer, spec) {
  const dash = String(spec || "").indexOf("-");
  const algo = dash > 0 ? spec.slice(0, dash) : "";
  const expected = dash > 0 ? spec.slice(dash + 1).trim() : "";
  if (!["sha512", "sha256", "sha1"].includes(algo) || !expected) {
    throw new Error(`unsupported integrity spec: ${spec}`);
  }
  const actual = createHash(algo).update(buffer).digest(algo === "sha512" ? "base64" : "hex");
  const a = Buffer.from(actual);
  const e = Buffer.from(expected);
  if (a.length !== e.length || !timingSafeEqual(a, e)) {
    throw new Error(`integrity mismatch (${algo}): the downloaded tarball does not match the registry metadata`);
  }
  return true;
}

async function main() {
  const [url, out, concurrencyArg, integrity] = process.argv.slice(2);
  if (!url || !out) {
    console.error("usage: node fetch.mjs <url> <output-path> [concurrency] [integrity]");
    process.exit(2);
  }
  const concurrency = Math.max(1, parseInt(concurrencyArg || "16", 10));

  // --- resolve size --------------------------------------------------------
  let size = 0;
  let head = await fetch(url, { method: "HEAD" });
  if (!head.ok) head = await fetch(url, { method: "GET" });
  size = Number(head.headers.get("content-length") || 0);
  if (!size) {
    // Fall back to a ranged probe.
    const probe = await fetch(url, { headers: { Range: "bytes=0-0" } });
    const cr = probe.headers.get("content-range") || "";
    const m = cr.match(/\/(\d+)$/);
    if (m) size = Number(m[1]);
  }
  if (!size) {
    console.error("could not determine the tarball size");
    process.exit(1);
  }
  console.log(`==> ${size} bytes, ${concurrency} parallel chunks`);

  // --- download in parallel ------------------------------------------------
  const chunkSize = Math.ceil(size / concurrency);
  const parts = [];
  for (let i = 0; i < concurrency; i++) {
    const start = i * chunkSize;
    if (start >= size) break;
    const end = Math.min(size - 1, start + chunkSize - 1);
    parts.push({ index: i, start, end, buf: null });
  }

  const started = Date.now();
  let done = 0;
  await Promise.all(
    parts.map(async (part) => {
      const res = await fetch(url, { headers: { Range: `bytes=${part.start}-${part.end}` } });
      if (res.status !== 206 && res.status !== 200) {
        throw new Error(`chunk ${part.index} failed: HTTP ${res.status}`);
      }
      part.buf = Buffer.from(await res.arrayBuffer());
      done++;
      process.stdout.write(`\r    ${done}/${parts.length} chunks`);
    }),
  );
  process.stdout.write("\n");

  const tarball = Buffer.concat(parts.map((p) => p.buf));
  if (tarball.length !== size) {
    throw new Error(`size mismatch: got ${tarball.length}, expected ${size}`);
  }
  if (integrity) {
    verifyIntegrity(tarball, integrity);
    console.log(`==> integrity verified (${integrity.slice(0, 12)}…)`);
  }
  console.log(`==> downloaded in ${((Date.now() - started) / 1000).toFixed(1)}s`);

  // --- extract -------------------------------------------------------------
  const tar = gunzipSync(tarball);
  const file = extractFromTar(tar, WANTED);
  if (!file) {
    throw new Error(`${WANTED} not found in the tarball`);
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, file);
  console.log(`==> wrote ${out} (${(file.length / 1048576).toFixed(1)} MiB)`);
}

// Minimal tar reader: returns the contents of the first regular file whose
// name matches.
function extractFromTar(buffer, wanted) {
  let offset = 0;
  let longName = null;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;

    let name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const sizeField = header.subarray(124, 136).toString("ascii").replace(/\0.*$/, "").trim();
    const size = parseInt(sizeField || "0", 8) || 0;
    const type = String.fromCharCode(header[156]);
    const prefix = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");

    offset += 512;
    const data = buffer.subarray(offset, offset + size);
    offset += Math.ceil(size / 512) * 512;

    if (type === "L") {
      // GNU long name: the name is in the data of this header.
      longName = data.toString("utf8").replace(/\0.*$/, "");
      continue;
    }
    if (longName) {
      name = longName;
      longName = null;
    }
    if (prefix) name = `${prefix}/${name}`;

    if ((type === "0" || type === "\0") && name.replace(/^\.\//, "") === wanted) {
      return data;
    }
  }
  return null;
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
