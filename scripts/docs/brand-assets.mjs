#!/usr/bin/env node
// brand-assets.mjs - generate every Atum brand derivative from the approved
// raster artwork in docs/assets/brand/source/.
//
//   node scripts/docs/brand-assets.mjs          regenerate everything
//   node scripts/docs/brand-assets.mjs check    verify committed outputs
//
// Sources (never overwritten by this script):
//   source/atum-reference.png        recovered reference, kept verbatim
//   source/atum-reference-clean.png  approved cleaned canonical raster
//
// The cleaned raster is the reference with its noisy alpha fringe thresholded
// and its two colours snapped to lapis #10182B and paper #F7F3E8. Every mark,
// favicon, PWA icon and avatar is derived from it with a deterministic block
// average; the dark variant swaps the two brand colours before resampling.
// The social preview embeds the dark raster in an SVG and is rasterised with
// Chromium (CHROME env or `chromium` on PATH); Chromium is review tooling,
// not a product dependency. `check` does not re-rasterise: it verifies the
// cleaned source against the reference pixels and the committed derivatives
// against the hashes in docs/assets/brand/manifest.json.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const brandDir = join(root, "docs", "assets", "brand");
const sourceDir = join(brandDir, "source");
const referenceFile = join(sourceDir, "atum-reference.png");
const canonicalFile = join(sourceDir, "atum-reference-clean.png");
const publicDir = join(root, "console", "public");
const manifestFile = join(brandDir, "manifest.json");

const INK = [16, 24, 43];
const PAPER = [247, 243, 232];
const INK_HEX = "#10182B";
const PAPER_HEX = "#F7F3E8";
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const hash = (buf) => createHash("sha256").update(buf).digest("hex");
const rel = (f) => relative(root, f).split("\\").join("/");
const read = (f) => readFileSync(f, "utf8");

// --- PNG codec --------------------------------------------------------------
// The sources and derivatives are 8-bit RGBA, non-interlaced PNGs. Keeping the
// codec here means generating the family needs no native image dependency.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function decodePng(file) {
  const buf = readFileSync(file);
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`${rel(file)} is not a PNG`);
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
  }
  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) {
    throw new Error(`${rel(file)} must be an 8-bit non-interlaced RGBA PNG`);
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const pixels = Buffer.alloc(stride * height);
  let prev = Buffer.alloc(stride);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const line = Buffer.from(raw.subarray(pos, pos + stride));
    pos += stride;
    if (filter === 1) {
      for (let x = 4; x < stride; x++) line[x] = (line[x] + line[x - 4]) & 255;
    } else if (filter === 2) {
      for (let x = 0; x < stride; x++) line[x] = (line[x] + prev[x]) & 255;
    } else if (filter === 3) {
      for (let x = 0; x < stride; x++) {
        const left = x >= 4 ? line[x - 4] : 0;
        line[x] = (line[x] + ((left + prev[x]) >> 1)) & 255;
      }
    } else if (filter === 4) {
      for (let x = 0; x < stride; x++) {
        const a = x >= 4 ? line[x - 4] : 0;
        const b = prev[x];
        const c = x >= 4 ? prev[x - 4] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        line[x] = (line[x] + pr) & 255;
      }
    } else if (filter !== 0) {
      throw new Error(`${rel(file)} uses unknown PNG filter ${filter}`);
    }
    line.copy(pixels, y * stride);
    prev = line;
  }
  return { width, height, pixels };
}

function encodePng({ width, height, pixels }) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function pngDimensions(buf) {
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

// --- canonical raster operations -------------------------------------------
// The approved cleanup: alpha below 128 is the noisy fringe and becomes
// transparent; at or above 128 the pixel is opaque and snaps to lapis for a
// dark colour (sum below 384) or paper otherwise.
function cleanReference({ width, height, pixels }) {
  const out = Buffer.alloc(pixels.length);
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const color = pixels[i] + pixels[i + 1] + pixels[i + 2] < 384 ? INK : PAPER;
    out[i] = color[0];
    out[i + 1] = color[1];
    out[i + 2] = color[2];
    out[i + 3] = 255;
  }
  return { width, height, pixels: out };
}

function swapPalette({ width, height, pixels }) {
  const out = Buffer.from(pixels);
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue;
    const p = out.subarray(i, i + 3);
    if (p[0] === INK[0] && p[1] === INK[1] && p[2] === INK[2]) {
      out[i] = PAPER[0]; out[i + 1] = PAPER[1]; out[i + 2] = PAPER[2];
    } else if (p[0] === PAPER[0] && p[1] === PAPER[1] && p[2] === PAPER[2]) {
      out[i] = INK[0]; out[i + 1] = INK[1]; out[i + 2] = INK[2];
    }
  }
  return { width, height, pixels: out };
}

function samePixels(a, b) {
  return a.width === b.width && a.height === b.height && a.pixels.equals(b.pixels);
}

// Downsampling uses premultiplied alpha and integer floor so the result is
// deterministic and matches the approved compressed variants. Integer scale
// factors take the exact block-average path; other sizes use box overlap.
function resize({ width, height, pixels }, dw, dh) {
  const out = Buffer.alloc(dw * dh * 4);
  if (width === dw && height === dh) {
    pixels.copy(out);
    return { width: dw, height: dh, pixels: out };
  }
  if (width % dw === 0 && height % dh === 0) {
    const sx = width / dw;
    const sy = height / dh;
    const count = sx * sy;
    for (let y = 0; y < dh; y++) {
      for (let x = 0; x < dw; x++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let dy = 0; dy < sy; dy++) {
          for (let dx = 0; dx < sx; dx++) {
            const i = ((y * sy + dy) * width + x * sx + dx) * 4;
            const alpha = pixels[i + 3];
            if (alpha === 0) continue;
            r += pixels[i] * alpha;
            g += pixels[i + 1] * alpha;
            b += pixels[i + 2] * alpha;
            a += alpha;
          }
        }
        if (a === 0) continue;
        const o = (y * dw + x) * 4;
        out[o] = Math.floor(r / a);
        out[o + 1] = Math.floor(g / a);
        out[o + 2] = Math.floor(b / a);
        out[o + 3] = Math.floor(a / count);
      }
    }
    return { width: dw, height: dh, pixels: out };
  }
  const sx = width / dw;
  const sy = height / dh;
  const area = sx * sy;
  for (let y = 0; y < dh; y++) {
    const y0 = y * sy;
    const y1 = (y + 1) * sy;
    const iy0 = Math.max(0, Math.floor(y0));
    const iy1 = Math.min(height, Math.ceil(y1));
    for (let x = 0; x < dw; x++) {
      const x0 = x * sx;
      const x1 = (x + 1) * sx;
      const ix0 = Math.max(0, Math.floor(x0));
      const ix1 = Math.min(width, Math.ceil(x1));
      let r = 0, g = 0, b = 0, a = 0;
      for (let syi = iy0; syi < iy1; syi++) {
        const wy = Math.min(y1, syi + 1) - Math.max(y0, syi);
        if (wy <= 0) continue;
        for (let sxi = ix0; sxi < ix1; sxi++) {
          const wx = Math.min(x1, sxi + 1) - Math.max(x0, sxi);
          if (wx <= 0) continue;
          const i = (syi * width + sxi) * 4;
          const alpha = pixels[i + 3];
          if (alpha === 0) continue;
          const w = wx * wy * alpha;
          r += pixels[i] * w;
          g += pixels[i + 1] * w;
          b += pixels[i + 2] * w;
          a += w;
        }
      }
      if (a === 0) continue;
      const o = (y * dw + x) * 4;
      out[o] = Math.floor(r / a + 1e-7);
      out[o + 1] = Math.floor(g / a + 1e-7);
      out[o + 2] = Math.floor(b / a + 1e-7);
      out[o + 3] = Math.floor(a / area + 1e-7);
    }
  }
  return { width: dw, height: dh, pixels: out };
}

// A transparent mark on a lapis ground, centred in a safe zone. Used for the
// opaque PWA icons, maskable icon, Apple touch icon and avatar.
function grounded(dark, size, innerRatio) {
  const inner = Math.max(1, Math.round(size * innerRatio));
  const art = resize(dark, inner, inner);
  const out = Buffer.alloc(size * size * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = INK[0]; out[i + 1] = INK[1]; out[i + 2] = INK[2]; out[i + 3] = 255;
  }
  const ox = Math.floor((size - inner) / 2);
  const oy = Math.floor((size - inner) / 2);
  for (let y = 0; y < inner; y++) {
    for (let x = 0; x < inner; x++) {
      const i = (y * inner + x) * 4;
      const a = art.pixels[i + 3] / 255;
      if (a === 0) continue;
      const o = ((y + oy) * size + x + ox) * 4;
      out[o] = Math.round(art.pixels[i] * a + INK[0] * (1 - a));
      out[o + 1] = Math.round(art.pixels[i + 1] * a + INK[1] * (1 - a));
      out[o + 2] = Math.round(art.pixels[i + 2] * a + INK[2] * (1 - a));
      out[o + 3] = 255;
    }
  }
  return { width: size, height: size, pixels: out };
}

// --- text-locked social preview ---------------------------------------------
// Geometric letter strokes (no font dependency, no live text), paired with
// the approved dark raster in an SVG that Chromium rasterises.
const LETTERS = [
  "M304 172 L334 86 L364 172 M316 142 L352 142",
  "M396 76 L396 158 Q396 178 416 176 M378 116 L414 116",
  "M434 96 L434 154 Q434 176 458 176 Q482 176 482 154 L482 96",
  "M502 176 L502 96 M502 120 Q502 94 528 94 Q554 94 554 120 L554 176 M554 120 Q554 94 580 94 Q606 94 606 120 L606 176",
];

function socialPreviewSvg(darkPng) {
  const letters = LETTERS.map(
    (d) => `<path d="${d}" fill="none" stroke="${PAPER_HEX}" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"/>`,
  ).join("\n");
  const image = `data:image/png;base64,${darkPng.toString("base64")}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" role="img" aria-labelledby="t">\n<title id="t">Atum</title>\n<rect width="1200" height="630" fill="${INK_HEX}"/>\n<image href="${image}" x="80" y="75" width="440" height="440"/>\n<g transform="translate(210,120) scale(1.45)">\n${letters}\n</g>\n</svg>\n`;
}

function chromium() {
  const candidates = [process.env.CHROME, "/usr/bin/chromium", "chromium", "chromium-browser", "google-chrome"].filter(Boolean);
  for (const c of candidates) {
    const r = spawnSync(c, ["--version"], { encoding: "utf8" });
    if (r.status === 0) return c;
  }
  return null;
}

function rasterize(svgText, w, h, out, chrome, scratch) {
  const src = join(scratch, `in-${w}x${h}-${hash(svgText).slice(0, 8)}.svg`);
  writeFileSync(src, svgText);
  const r = spawnSync(chrome, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
    "--default-background-color=00000000",
    `--window-size=${w},${h}`,
    `--screenshot=${out}`,
    `file://${src}`,
  ], { encoding: "utf8", timeout: 120000 });
  if (r.status !== 0 || !existsSync(out)) {
    throw new Error(`chromium failed for ${rel(out)}: ${(r.stderr || "").trim().slice(0, 200)}`);
  }
}

// --- derivative inventory ---------------------------------------------------
const DERIVATIVES = [
  "console/public/apple-touch-icon.png",
  "console/public/favicon-16-dark.png",
  "console/public/favicon-16.png",
  "console/public/favicon-32-dark.png",
  "console/public/favicon-32.png",
  "console/public/icon-192.png",
  "console/public/icon-512.png",
  "console/public/icon-maskable-512.png",
  "console/public/mark-dark.png",
  "console/public/mark-light.png",
  "docs/assets/brand/avatar-512.png",
  "docs/assets/brand/mark-128.png",
  "docs/assets/brand/mark-256.png",
  "docs/assets/brand/mark-32.png",
  "docs/assets/brand/mark-512.png",
  "docs/assets/brand/mark-64.png",
  "docs/assets/brand/mark-dark-512.png",
  "docs/assets/brand/social-preview.png",
].sort();

function sourceImages() {
  const reference = decodePng(referenceFile);
  const clean = decodePng(canonicalFile);
  const expected = cleanReference(reference);
  if (!samePixels(clean, expected)) {
    throw new Error(`${rel(canonicalFile)} is not the approved cleanup of ${rel(referenceFile)}`);
  }
  return { clean, dark: swapPalette(clean) };
}

function rasterOutputs(clean, dark) {
  const files = new Map();
  for (const size of [512, 256, 128, 64, 32]) {
    files.set(join(brandDir, `mark-${size}.png`), encodePng(resize(clean, size, size)));
  }
  files.set(join(brandDir, "mark-dark-512.png"), encodePng(resize(dark, 512, 512)));
  files.set(join(publicDir, "mark-light.png"), encodePng(resize(clean, 256, 256)));
  files.set(join(publicDir, "mark-dark.png"), encodePng(resize(dark, 256, 256)));
  for (const size of [16, 32]) {
    files.set(join(publicDir, `favicon-${size}.png`), encodePng(resize(clean, size, size)));
    files.set(join(publicDir, `favicon-${size}-dark.png`), encodePng(resize(dark, size, size)));
  }
  files.set(join(publicDir, "icon-192.png"), encodePng(grounded(dark, 192, 0.75)));
  files.set(join(publicDir, "icon-512.png"), encodePng(grounded(dark, 512, 0.75)));
  const masked = grounded(dark, 512, 0.625);
  files.set(join(publicDir, "icon-maskable-512.png"), encodePng(masked));
  files.set(join(brandDir, "avatar-512.png"), encodePng(masked));
  files.set(join(publicDir, "apple-touch-icon.png"), encodePng(grounded(dark, 180, 0.625)));
  return files;
}

function sourceEntry(file, image) {
  const bytes = readFileSync(file);
  return {
    path: rel(file),
    sha256: hash(bytes),
    bytes: bytes.length,
    width: image.width,
    height: image.height,
  };
}

function buildManifest(files) {
  const entries = {};
  for (const file of [...files.keys()].sort((a, b) => rel(a).localeCompare(rel(b)))) {
    const path = rel(file);
    const buf = readFileSync(file);
    const dims = pngDimensions(buf);
    entries[path] = {
      sha256: hash(buf),
      bytes: statSync(file).size,
      width: dims.width,
      height: dims.height,
    };
  }
  return {
    generatedBy: "scripts/docs/brand-assets.mjs",
    source: {
      reference: sourceEntry(referenceFile, decodePng(referenceFile)),
      cleaned: sourceEntry(canonicalFile, decodePng(canonicalFile)),
    },
    files: entries,
  };
}

function render() {
  const chrome = chromium();
  if (!chrome) {
    console.error("brand-assets: no Chromium found for the social preview (set CHROME or install chromium)");
    process.exit(2);
  }
  const { clean, dark } = sourceImages();
  const outputs = rasterOutputs(clean, dark);
  const dark512 = outputs.get(join(brandDir, "mark-dark-512.png"));
  const socialFile = join(brandDir, "social-preview.png");
  const scratch = mkdtempSync(join(tmpdir(), "atum-brand-"));
  try {
    for (const [file, buf] of outputs) {
      writeFileSync(file, buf);
      console.log(`  ${rel(file)}`);
    }
    rasterize(socialPreviewSvg(dark512), 1200, 630, socialFile, chrome, scratch);
    console.log(`  ${rel(socialFile)} (1200x630)`);
    outputs.set(socialFile, readFileSync(socialFile));
    const made = new Set([...outputs.keys()].map(rel));
    const missing = DERIVATIVES.filter((p) => !made.has(p));
    if (missing.length) throw new Error(`renderer did not produce: ${missing.join(", ")}`);
    writeFileSync(manifestFile, `${JSON.stringify(buildManifest(outputs), null, 2)}\n`);
    console.log(`\nbrand-assets: wrote ${rel(manifestFile)} (${outputs.size} derivatives)`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function check() {
  const problems = [];
  const reference = decodePng(referenceFile);
  const canonical = decodePng(canonicalFile);
  const cleaned = cleanReference(reference);
  if (!samePixels(canonical, cleaned)) {
    problems.push(`${rel(canonicalFile)} is not the approved cleanup of ${rel(referenceFile)}`);
  }
  let manifest = null;
  try { manifest = JSON.parse(read(manifestFile)); } catch { problems.push(`${rel(manifestFile)} is missing or not JSON`); }
  if (manifest) {
    for (const [key, file, image] of [
      ["reference", referenceFile, reference],
      ["cleaned", canonicalFile, canonical],
    ]) {
      const entry = manifest.source?.[key];
      if (!entry) {
        problems.push(`${rel(manifestFile)} is missing source.${key}`);
        continue;
      }
      if (entry.path !== rel(file)) problems.push(`source.${key} path is not ${rel(file)}`);
      const expected = sourceEntry(file, image);
      if (entry.sha256 !== expected.sha256) problems.push(`${rel(file)} changed without updating the manifest`);
      if (entry.bytes !== expected.bytes) problems.push(`${rel(file)} size changed without updating the manifest`);
    }
    const listed = Object.keys(manifest.files || {}).sort();
    if (JSON.stringify(listed) !== JSON.stringify(DERIVATIVES)) {
      const unexpected = listed.filter((p) => !DERIVATIVES.includes(p));
      const missing = DERIVATIVES.filter((p) => !listed.includes(p));
      if (unexpected.length) problems.push(`manifest lists unexpected derivatives: ${unexpected.join(", ")}`);
      if (missing.length) problems.push(`manifest is missing derivatives: ${missing.join(", ")}`);
    }
    for (const [path, entry] of Object.entries(manifest.files || {})) {
      const file = join(root, path);
      if (!existsSync(file)) {
        problems.push(`${path} is listed in the manifest but missing`);
        continue;
      }
      const buf = readFileSync(file);
      if (hash(buf) !== entry.sha256) problems.push(`${path} changed without re-rendering (manifest hash mismatch)`);
      if (buf.length !== entry.bytes) problems.push(`${path} size changed without re-rendering`);
      const dims = pngDimensions(buf);
      if (!dims || dims.width !== entry.width || dims.height !== entry.height) {
        problems.push(`${path} dimensions do not match the manifest`);
      }
    }
  }
  if (problems.length) {
    for (const p of problems) console.error(`  fail ${p}`);
    console.error(`\nbrand-assets: ${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log(`brand-assets: cleaned raster matches the reference, ${DERIVATIVES.length} derivative hashes match`);
}

const command = process.argv[2] || "render";
if (command === "render") render();
else if (command === "check") check();
else {
  console.error("usage: node scripts/docs/brand-assets.mjs [render|check]");
  process.exit(2);
}
