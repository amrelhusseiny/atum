// The PWA contract. These are static checks, so they run in CI without a
// browser, a cluster or a device.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");
const manifest = JSON.parse(readFileSync(join(publicDir, "manifest.webmanifest"), "utf8"));
const index = readFileSync(join(root, "index.html"), "utf8");
const sw = readFileSync(join(publicDir, "sw.js"), "utf8");
const css = readFileSync(join(root, "src/index.css"), "utf8");

function pngSize(file) {
  const bytes = readFileSync(file);
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], file);
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

test("the manifest carries the installable identity", () => {
  assert.equal(manifest.name, "Atum Console");
  assert.equal(manifest.short_name, "Atum");
  assert.equal(manifest.id, "/");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.prefer_related_applications, false);
  assert.ok(manifest.theme_color);
  assert.ok(manifest.background_color);
});

test("the manifest uses real 192 and 512 icons and a maskable icon", () => {
  for (const icon of manifest.icons) {
    assert.equal(icon.src.startsWith("data:"), false, icon.src);
    assert.equal(icon.type, "image/png");
    assert.ok(existsSync(join(publicDir, icon.src)), icon.src);
  }
  const sizes = manifest.icons.map((i) => i.sizes);
  assert.ok(sizes.includes("192x192"));
  assert.ok(sizes.includes("512x512"));
  assert.ok(manifest.icons.some((i) => i.purpose === "maskable"));
  for (const icon of manifest.icons) {
    const { width, height } = pngSize(join(publicDir, icon.src));
    assert.equal(`${width}x${height}`, icon.sizes, icon.src);
  }
});

test("iOS gets an opaque touch icon and standalone metadata", () => {
  const touch = join(publicDir, "apple-touch-icon.png");
  assert.ok(existsSync(touch));
  assert.equal(pngSize(touch).width, 180);
  assert.match(index, /rel="apple-touch-icon" href="\/apple-touch-icon\.png"/);
  assert.match(index, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(index, /name="apple-mobile-web-app-title"/);
  assert.match(index, /viewport-fit=cover/);
  assert.match(index, /manifest\.webmanifest/);
});

test("the service worker caches the public shell, theme marks and icons", () => {
  for (const path of [
    '"/"',
    '"/app.js"',
    '"/style.css"',
    '"/manifest.webmanifest"',
    '"/mark-light.png"',
    '"/mark-dark.png"',
    '"/favicon-16.png"',
    '"/favicon-32.png"',
    '"/favicon-16-dark.png"',
    '"/favicon-32-dark.png"',
    '"/icon-192.png"',
    '"/icon-512.png"',
    '"/icon-maskable-512.png"',
    '"/apple-touch-icon.png"',
  ]) {
    assert.ok(sw.includes(path), `service worker is missing ${path}`);
    if (path.endsWith('.png"')) {
      assert.ok(existsSync(join(publicDir, path.slice(1, -1))), `public asset is missing ${path}`);
    }
  }
});

test("the console and boot screen carry light and dark raster marks", () => {
  assert.match(index, /rel="icon" href="\/favicon-32\.png"/);
  assert.match(index, /rel="icon" href="\/favicon-32-dark\.png"[^>]*media="\(prefers-color-scheme: dark\)"/);
  assert.match(index, /class="brand-mark-light" src="\/mark-light\.png"/);
  assert.match(index, /class="brand-mark-dark" src="\/mark-dark\.png"/);
  assert.match(css, /\.dark \.brand-mark \.brand-mark-light/);
  assert.match(css, /\.dark \.brand-mark \.brand-mark-dark/);
  assert.equal(index.includes("/icon.svg"), false);
});

test("platform shape tokens exist without changing the desktop by default", () => {
  assert.match(css, /--radius-control:\s*0px/);
  assert.match(css, /data-platform="ios"/);
  assert.match(css, /data-platform="android"/);
  assert.match(css, /data-installed="true"/);
  assert.match(css, /data-platform|data-installed/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /100dvh/);
});

test("the dark palette is a true black page with stepped surfaces", () => {
  const dark = css.slice(css.indexOf(".dark {"));
  const value = (name) => {
    const m = dark.match(new RegExp(`--${name}:\\s*([^;]+);`));
    return m ? m[1].trim().toLowerCase() : "";
  };
  // The page is black, and the card is a step above it, not a second black.
  assert.equal(value("desk"), "#000000");
  assert.notEqual(value("paper"), "#000000");
  // A filled control has its own colour, so it does not become a white slab.
  assert.ok(value("solid"));
  assert.ok(value("solid-ink"));
  // The modal scrim is black, not the light ink at 45%.
  assert.match(value("scrim"), /^rgba\(0, 0, 0,/);
});
