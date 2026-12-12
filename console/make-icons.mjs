// Generates the PNG icons for the web app manifest.
//
// The console serves its files from a ConfigMap, which holds text - so the
// PNGs are embedded in the manifest as data URIs instead of being shipped as
// files.
//
//   node make-icons.mjs <svg> <out-manifest>

import { readFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

// A minimal PNG writer: 8 bit RGBA, no interlacing.
function crc32(buf) {
  let c;
  const table = [];
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (const byte of buf) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

// Draw the mark: a filled box, a chevron and the accent bar.
function renderIcon(size, ink, paper, accent) {
  const px = Buffer.alloc(size * size * 4);
  const set = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    px[i] = r;
    px[i + 1] = g;
    px[i + 2] = b;
    px[i + 3] = a;
  };
  const rgb = (hex) => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
  const [ir, ig, ib] = rgb(ink);
  const [pr, pg, pb] = rgb(paper);
  const [ar, ag, ab] = rgb(accent);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) set(x, y, ir, ig, ib);
  }

  const u = size / 32;
  const thick = Math.max(2, Math.round(3 * u));

  // The chevron: two segments.
  const seg = (x1, y1, x2, y2, colour) => {
    const steps = Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) * 2);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const cx = x1 + (x2 - x1) * t;
      const cy = y1 + (y2 - y1) * t;
      for (let dy = -thick; dy <= thick; dy++) {
        for (let dx = -thick; dx <= thick; dx++) {
          if (dx * dx + dy * dy <= thick * thick) {
            set(Math.round(cx + dx), Math.round(cy + dy), colour[0], colour[1], colour[2]);
          }
        }
      }
    }
  };
  seg(8 * u, 10 * u, 14 * u, 16 * u, [pr, pg, pb]);
  seg(14 * u, 16 * u, 8 * u, 22 * u, [pr, pg, pb]);

  // The accent bar.
  for (let y = 20 * u; y < 23 * u; y++) {
    for (let x = 16 * u; x < 24 * u; x++) set(Math.round(x), Math.round(y), ar, ag, ab);
  }

  // Raw scanlines, each prefixed with a filter byte.
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const [, , svgPath, outPath] = process.argv;
if (!svgPath || !outPath) {
  console.error("usage: node make-icons.mjs <svg> <out-manifest>");
  process.exit(2);
}
void readFileSync(svgPath);

const LIGHT = { ink: "#000000", paper: "#ffffff", accent: "#00704a" };
const DARK = { ink: "#e7eaf2", paper: "#12141b", accent: "#3ddc97" };

const icon = (size, theme) =>
  `data:image/png;base64,${renderIcon(size, theme.ink, theme.paper, theme.accent).toString("base64")}`;

const manifest = {
  name: "OpenCode Sandbox",
  short_name: "Sandbox",
  description: "Disposable OpenCode agent servers on Kubernetes",
  start_url: "/",
  scope: "/",
  display: "standalone",
  orientation: "any",
  background_color: "#0a0c11",
  theme_color: "#00704a",
  icons: [
    { src: icon(192, LIGHT), sizes: "192x192", type: "image/png", purpose: "any" },
    { src: icon(512, LIGHT), sizes: "512x512", type: "image/png", purpose: "any" },
    { src: icon(512, DARK), sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
  shortcuts: [
    { name: "New instance", url: "/?new=1" },
    { name: "Instances", url: "/" },
  ],
};

writeFileSync(outPath, JSON.stringify(manifest, null, 2));
console.log("wrote", outPath);
