#!/usr/bin/env node
// diagrams.mjs - render or verify the architecture diagrams.
//
//   node scripts/docs/diagrams.mjs render [--png <dir>]
//   node scripts/docs/diagrams.mjs check
//
// The Mermaid source in docs/assets/diagrams/src is the single source of
// truth. `render` writes one SVG per source and records every source hash in
// manifest.json; `check` fails when a source changed without a re-render, when
// an output is missing, or when the accessible title/description is absent.
//
// Rendering is deliberately not a repository dependency: it invokes the pinned
// Mermaid CLI through npx, and only a contributor who changes a diagram needs
// it. `check` needs nothing but Node, so the normal static gate can prove the
// SVGs are in step with their sources.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const srcDir = join(root, "docs", "assets", "diagrams", "src");
const outDir = join(root, "docs", "assets", "diagrams");
const manifestFile = join(outDir, "manifest.json");
const puppeteerConfig = join(outDir, "puppeteer.json");
const MERMAID_CLI = "11.12.0";
const MAX_SVG_BYTES = 400 * 1024;

const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const rel = (file) => relative(root, file).split("\\").join("/");

function sources() {
  if (!existsSync(srcDir)) {
    console.error(`missing diagram source directory: ${rel(srcDir)}`);
    process.exit(1);
  }
  const names = readdirSync(srcDir)
    .filter((name) => name.endsWith(".mmd"))
    .sort();
  if (names.length === 0) {
    console.error(`no .mmd sources in ${rel(srcDir)}`);
    process.exit(1);
  }
  return names;
}

function readManifest() {
  try {
    return JSON.parse(readFileSync(manifestFile, "utf8"));
  } catch {
    return null;
  }
}

function check() {
  const problems = [];
  const names = sources();
  const manifest = readManifest();
  if (!manifest) problems.push(`${rel(manifestFile)} is missing or not JSON`);
  const recorded = manifest?.sources && typeof manifest.sources === "object" ? manifest.sources : {};
  if (manifest && manifest.mermaidCli !== MERMAID_CLI) {
    problems.push(
      `${rel(manifestFile)} records Mermaid CLI ${manifest.mermaidCli || "(none)"}, expected ${MERMAID_CLI}`,
    );
  }

  let bytes = 0;
  for (const name of names) {
    const source = join(srcDir, name);
    const svg = join(outDir, name.replace(/\.mmd$/, ".svg"));
    const text = readFileSync(source, "utf8");
    if (!/^\s*accTitle:/m.test(text)) problems.push(`${rel(source)} has no accTitle`);
    if (!/^\s*accDescr:/m.test(text)) problems.push(`${rel(source)} has no accDescr`);
    if (!existsSync(svg)) {
      problems.push(`${rel(svg)} is missing - run the renderer`);
      continue;
    }
    const size = statSync(svg).size;
    bytes += size;
    if (size > MAX_SVG_BYTES) {
      problems.push(`${rel(svg)} is ${Math.round(size / 1024)} KiB, over the 400 KiB image limit`);
    }
    const rendered = readFileSync(svg, "utf8");
    if (!/<title[\s>]/.test(rendered) || !/<desc[\s>]/.test(rendered)) {
      problems.push(`${rel(svg)} carries no <title>/<desc> from accTitle/accDescr`);
    }
    if (recorded[name] !== hash(source)) {
      problems.push(`${rel(source)} changed without re-rendering its SVG`);
    }
  }

  const expected = new Set(names.map((name) => name.replace(/\.mmd$/, ".svg")));
  for (const name of readdirSync(outDir).filter((name) => name.endsWith(".svg")).sort()) {
    if (!expected.has(name)) problems.push(`${rel(join(outDir, name))} has no .mmd source`);
  }
  for (const name of Object.keys(recorded)) {
    if (!names.includes(name)) problems.push(`${rel(manifestFile)} lists a missing source ${name}`);
  }

  if (problems.length) {
    for (const problem of problems) console.error(`  fail ${problem}`);
    console.error(`\ndiagrams: ${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log(
    `diagrams: ${names.length} sources, ${names.length} SVGs, ${Math.round(bytes / 1024)} KiB, hashes match`,
  );
}

function render(args) {
  const pngAt = args.indexOf("--png");
  const pngDir = pngAt >= 0 ? args[pngAt + 1] : "";
  if (pngAt >= 0 && !pngDir) {
    console.error("--png needs a directory");
    process.exit(2);
  }
  const names = sources();
  const command = process.env.MMDC || `npx`;
  const base = process.env.MMDC
    ? []
    : ["--yes", `@mermaid-js/mermaid-cli@${MERMAID_CLI}`];
  const manifest = {
    generatedBy: "scripts/docs/diagrams.mjs",
    mermaidCli: MERMAID_CLI,
    sources: {},
  };

  for (const name of names) {
    const source = join(srcDir, name);
    const svg = join(outDir, name.replace(/\.mmd$/, ".svg"));
    const common = [
      ...base,
      ...(existsSync(puppeteerConfig) ? ["-p", puppeteerConfig] : []),
      "-i",
      source,
      "-b",
      "#ffffff",
      "-w",
      "1600",
      "-q",
    ];
    console.log(`  ${rel(source)} -> ${rel(svg)}`);
    const result = spawnSync(
      command,
      [...common, "-o", svg],
      { cwd: root, stdio: "inherit", env: process.env },
    );
    if (result.status !== 0) {
      console.error(`  fail ${rel(source)} (Mermaid CLI exited ${result.status ?? "?"})`);
      process.exit(1);
    }
    if (pngDir) {
      mkdirSync(pngDir, { recursive: true });
      const png = join(pngDir, name.replace(/\.mmd$/, ".png"));
      const pngResult = spawnSync(
        command,
        [...common, "-s", "2", "-o", png],
        { cwd: root, stdio: "inherit", env: process.env },
      );
      if (pngResult.status !== 0) {
        console.error(`  fail ${rel(png)} for review`);
        process.exit(1);
      }
    }
    manifest.sources[name] = hash(source);
  }

  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`\ndiagrams: rendered ${names.length} SVG(s); wrote ${rel(manifestFile)}`);
}

const [command, ...args] = process.argv.slice(2);
if (command === "render") render(args);
else if (command === "check") check();
else {
  console.error("usage: node scripts/docs/diagrams.mjs render [--png <dir>] | check");
  process.exit(2);
}
