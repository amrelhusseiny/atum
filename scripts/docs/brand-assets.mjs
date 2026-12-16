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
// Dark variant: ink and paper swap places (the canonical sources style
// their shapes with .i/.p classes over the two hexes), so the silhouette
// becomes parchment and the negative-space details become lapis.
const PAPER_HEX = "#F7F3E8";
function darkVariant(svg) {
  return svg
    .replaceAll(INK, "\uE000INK\uE001")
    .replaceAll(PAPER_HEX, INK)
    .replaceAll("\uE000INK\uE001", PAPER_HEX);
}

// Monochrome: every colour becomes lapis and the paper details (dome,
// eye, collar, beard bands) are knocked out through a mask built from
// the .p/.ps elements, so they read as transparent cut-outs.
function monoVariant(svg) {
  const body = inner(svg).replaceAll(PAPER_HEX, INK).replaceAll("#C9A227", INK).replaceAll("#0E7C6B", INK);
  const cuts = [];
  for (const m of svg.matchAll(/<(?:path|rect|ellipse|circle)\b[^>]*class="(p|ps)"[^>]*\/>/g)) {
    let tag = m[0].replace(/class="[^"]*"/, "");
    if (m[1] === "ps") {
      tag = /fill=/.test(tag) ? tag.replace(/fill="[^"]*"/, 'fill="none"') : tag.replace(/\/>$/, ' fill="none"/>');
      if (!/stroke=/.test(tag)) tag = tag.replace(/\/>$/, ' stroke="#000"/>');
    } else {
      tag = /fill=/.test(tag) ? tag.replace(/fill="[^"]*"/, 'fill="#000"') : tag.replace(/\/>$/, ' fill="#000"/>');
      tag = tag.replace(/stroke="[^"]*"/, 'stroke="none"');
    }
    cuts.push(tag);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" role="img" aria-labelledby="t">\n<title id="t">Atum — monochrome mark</title>\n<defs><mask id="cut" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256"><rect width="256" height="256" fill="#fff"/>${cuts.join("")}</mask></defs>\n<g mask="url(#cut)">${body}</g>\n</svg>\n`;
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

// Icon artwork on a lapis ground, centred in the maskable safe zone
// (icon occupies the middle 62.5% of the canvas).
function grounded(svgText, bg = INK) {
  const body = inner(darkVariant(svgText));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${bg}"/><g transform="translate(96,96) scale(1.25)">${body}</g></svg>\n`;
}

function socialPreview(markSvg) {
  const letters = LETTERS.map(
    (d) => `<path d="${d}" fill="none" stroke="${PAPER}" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"/>`,
  ).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="${INK}"/><g transform="translate(70,95) scale(1.71875)">${inner(darkVariant(markSvg))}</g><g transform="translate(210,120) scale(1.45)">${letters}</g></svg>\n`;
}

function pngJobs() {
  const mark = read(join(brandDir, "mark.svg"));
  const icon = read(join(brandDir, "icon.svg"));
  const icon16 = read(join(brandDir, "icon-16.svg"));
  return [
    { svg: icon16, w: 16, h: 16, out: join(publicDir, "favicon-16.png") },
    { svg: icon, w: 32, h: 32, out: join(publicDir, "favicon-32.png") },
    { svg: icon, w: 192, h: 192, out: join(publicDir, "icon-192.png") },
    { svg: icon, w: 512, h: 512, out: join(publicDir, "icon-512.png") },
    { svg: grounded(icon), w: 512, h: 512, out: join(publicDir, "icon-maskable-512.png") },
    { svg: grounded(icon), w: 180, h: 180, out: join(publicDir, "apple-touch-icon.png") },
    { svg: mark, w: 512, h: 512, out: join(brandDir, "mark-512.png") },
    { svg: grounded(icon), w: 512, h: 512, out: join(brandDir, "avatar-512.png") },
    { svg: socialPreview(mark), w: 1200, h: 630, out: join(brandDir, "social-preview.png") },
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
      rasterize(job.svg, job.w, job.h, job.out, chrome, scratch);
      console.log(`  ${rel(job.out)} (${job.w}x${job.h})`);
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
