#!/usr/bin/env node
// brand-assets.mjs - generate every Atum logo derivative from the canonical
// SVG sources in docs/assets/brand/ (mark.svg, icon.svg, icon-16.svg).
//
//   node scripts/docs/brand-assets.mjs          regenerate everything
//   node scripts/docs/brand-assets.mjs check    verify committed outputs
//
// Text variants (dark, mono, wordmark) are recolours / recompositions of
// the canonical sources and are verified in `check` with Node alone.
// PNGs are rasterised with Chromium (CHROME env or `chromium` on PATH);
// Chromium is review tooling, not a product dependency. `check` does not
// re-rasterise: it verifies the committed PNG hashes against the manifest
// in docs/assets/brand/manifest.json.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const brandDir = join(root, "docs", "assets", "brand");
const publicDir = join(root, "console", "public");
const manifestFile = join(brandDir, "manifest.json");
const INK = "#10182B";
const PAPER = "#EDE6D6";
const hash = (buf) => createHash("sha256").update(buf).digest("hex");
const rel = (f) => relative(root, f).split("\\").join("/");
const read = (f) => readFileSync(f, "utf8");

// --- text variants ---------------------------------------------------------
// Dark variant: the lapis silhouette shapes become parchment so the mark
// survives a dark ground. The pupil keeps lapis (a dark dot on the
// parchment face). Silhouette paths are the ones whose data starts M104
// (head) or M36 (shoulders).
function darkVariant(svg) {
  return svg.replace(/fill="#10182B" d="(M104|M36)/g, `fill="${PAPER}" d="$1`);
}

// Monochrome: every brand colour becomes lapis, and a mask knocks the
// White Crown, eye and ear out of the silhouette so the layered crown
// and face features still read in a single colour.
function monoVariant(svg) {
  const crown = svg.match(/<path fill="#C9A227" d="(M107[^"]*)"\/>/)?.[1];
  const eye = svg.match(/<path fill="#C9A227" d="(M91[^"]*)"\/>/)?.[1];
  const body = inner(svg).replaceAll("#C9A227", INK).replaceAll("#0E7C6B", INK);
  const cuts = [
    crown ? `<path d="${crown}" fill="#000"/>` : "",
    eye ? `<path d="${eye}" fill="#000"/>` : "",
    `<ellipse cx="151" cy="134" rx="6" ry="10" fill="#000"/>`,
  ].join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" role="img" aria-labelledby="t">\n<title id="t">Atum — monochrome mark</title>\n<defs><mask id="cut" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256"><rect width="256" height="256" fill="#fff"/>${cuts}</mask></defs>\n<g mask="url(#cut)">${body}</g>\n</svg>\n`;
}

function inner(svg) {
  return svg
    .replace(/<svg[^>]*>/, "")
    .replace(/<\/svg>\s*$/, "")
    .replace(/<title[\s\S]*?<\/title>/, "")
    .replace(/<desc[\s\S]*?<\/desc>/, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();
}

// Wordmark letters as geometric strokes (no font dependency, no live text).
const LETTERS = [
  "M304 172 L334 86 L364 172 M316 142 L352 142",
  "M396 76 L396 158 Q396 178 416 176 M378 116 L414 116",
  "M434 96 L434 154 Q434 176 458 176 Q482 176 482 154 L482 96",
  "M502 176 L502 96 M502 120 Q502 94 528 94 Q554 94 554 120 L554 176 M554 120 Q554 94 580 94 Q606 94 606 120 L606 176",
];

function wordmark(markSvg, color, title) {
  const paths = LETTERS.map(
    (d) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"/>`,
  ).join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 740 256" role="img" aria-labelledby="t">\n<title id="t">${title}</title>\n${inner(markSvg)}\n${paths}\n</svg>\n`;
}

function textOutputs() {
  const mark = read(join(brandDir, "mark.svg"));
  const icon = read(join(brandDir, "icon.svg"));
  return new Map([
    [join(brandDir, "mark-dark.svg"), darkVariant(mark)],
    [join(brandDir, "icon-dark.svg"), darkVariant(icon)],
    [join(brandDir, "mark-mono.svg"), monoVariant(mark)],
    [join(brandDir, "wordmark.svg"), wordmark(mark, INK, "Atum wordmark (light)")],
    [join(brandDir, "wordmark-dark.svg"), wordmark(darkVariant(mark), PAPER, "Atum wordmark (dark)")],
    [join(publicDir, "icon.svg"), icon],
  ]);
}

// --- rasterisation ---------------------------------------------------------
function chromium() {
  const candidates = [process.env.CHROME, "/usr/bin/chromium", "chromium", "chromium-browser", "google-chrome"].filter(Boolean);
  for (const c of candidates) {
    const r = spawnSync(c, ["--version"], { encoding: "utf8" });
    if (r.status === 0) return c;
  }
  return null;
}

function rasterize(svgText, size, out, chrome, scratch) {
  const src = join(scratch, `in-${size}-${hash(svgText).slice(0, 8)}.svg`);
  writeFileSync(src, svgText);
  const r = spawnSync(chrome, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
    "--default-background-color=00000000",
    `--window-size=${size},${size}`,
    `--screenshot=${out}`,
    `file://${src}`,
  ], { encoding: "utf8", timeout: 120000 });
  if (r.status !== 0 || !existsSync(out)) {
    throw new Error(`chromium failed for ${rel(out)}: ${(r.stderr || "").trim().slice(0, 200)}`);
  }
}

// Icon artwork on a lapis ground, centred in the maskable safe zone
// (icon occupies the middle 62.5% of the canvas).
function grounded(svgText, bg = INK) {
  const body = inner(darkVariant(svgText));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${bg}"/><g transform="translate(96,96) scale(1.25)">${body}</g></svg>\n`;
}

function pngJobs() {
  const mark = read(join(brandDir, "mark.svg"));
  const icon = read(join(brandDir, "icon.svg"));
  const icon16 = read(join(brandDir, "icon-16.svg"));
  return [
    { svg: icon16, size: 16, out: join(publicDir, "favicon-16.png") },
    { svg: icon, size: 32, out: join(publicDir, "favicon-32.png") },
    { svg: icon, size: 192, out: join(publicDir, "icon-192.png") },
    { svg: icon, size: 512, out: join(publicDir, "icon-512.png") },
    { svg: grounded(icon), size: 512, out: join(publicDir, "icon-maskable-512.png") },
    { svg: grounded(icon), size: 180, out: join(publicDir, "apple-touch-icon.png") },
    { svg: mark, size: 512, out: join(brandDir, "mark-512.png") },
  ];
}

function buildManifest(files) {
  const entries = {};
  for (const f of [...files].sort()) {
    entries[rel(f)] = { sha256: hash(readFileSync(f)), bytes: statSync(f).size };
  }
  return { generatedBy: "scripts/docs/brand-assets.mjs", files: entries };
}

function render() {
  const chrome = chromium();
  if (!chrome) {
    console.error("brand-assets: no Chromium found (set CHROME or install chromium)");
    process.exit(2);
  }
  const scratch = mkdtempSync(join(tmpdir(), "atum-brand-"));
  try {
    const outputs = textOutputs();
    for (const [file, text] of outputs) {
      writeFileSync(file, text);
      console.log(`  ${rel(file)}`);
    }
    const made = [...outputs.keys()];
    for (const job of pngJobs()) {
      rasterize(job.svg, job.size, job.out, chrome, scratch);
      console.log(`  ${rel(job.out)} (${job.size}px)`);
      made.push(job.out);
    }
    writeFileSync(manifestFile, `${JSON.stringify(buildManifest(made), null, 2)}\n`);
    console.log(`\nbrand-assets: wrote ${rel(manifestFile)}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function check() {
  const problems = [];
  const expectedText = textOutputs();
  for (const [file, text] of expectedText) {
    if (!existsSync(file)) problems.push(`${rel(file)} is missing - run the renderer`);
    else if (readFileSync(file, "utf8") !== text) problems.push(`${rel(file)} differs from its canonical source - run the renderer`);
  }
  let manifest = null;
  try { manifest = JSON.parse(read(manifestFile)); } catch { problems.push(`${rel(manifestFile)} is missing or not JSON`); }
  if (manifest) {
    for (const [path, entry] of Object.entries(manifest.files || {})) {
      const file = join(root, path);
      if (!existsSync(file)) problems.push(`${path} is listed in the manifest but missing`);
      else if (hash(readFileSync(file)) !== entry.sha256) problems.push(`${path} changed without re-rendering (manifest hash mismatch)`);
    }
  }
  if (problems.length) {
    for (const p of problems) console.error(`  fail ${p}`);
    console.error(`\nbrand-assets: ${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log(`brand-assets: ${expectedText.size} text derivatives in sync, manifest hashes match`);
}

const command = process.argv[2] || "render";
if (command === "render") render();
else if (command === "check") check();
else {
  console.error("usage: node scripts/docs/brand-assets.mjs [render|check]");
  process.exit(2);
}
