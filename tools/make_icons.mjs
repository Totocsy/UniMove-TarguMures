// Renders the UniMove app icons (PNG) with no dependencies: node tools/make_icons.mjs
// Same glyph as the favicon: a folded map on a blue rounded square.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");
fs.mkdirSync(OUT, { recursive: true });

const BG = [37, 99, 235], FG = [255, 255, 255];
const poly = [[9, 10], [14, 8], [18, 10], [23, 8], [23, 22], [18, 24], [14, 22], [9, 24]];
const segs = poly.map((p, i) => [p, poly[(i + 1) % poly.length]]).concat([[[14, 8], [14, 22]], [[18, 10], [18, 24]]]);

function segDist(px, py, [[ax, ay], [bx, by]]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function inRoundRect(x, y, r) { // 0..32 square with radius r
  const cx = Math.max(r, Math.min(32 - r, x)), cy = Math.max(r, Math.min(32 - r, y));
  return Math.hypot(x - cx, y - cy) <= r;
}

function render(size, { maskable = false } = {}) {
  const SS = 4, px = Buffer.alloc(size * size * 4);
  const glyphScale = maskable ? 0.62 : 0.86; // maskable: keep the glyph inside the safe zone
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let bg = 0, fg = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const u = ((x + (sx + 0.5) / SS) / size) * 32, v = ((y + (sy + 0.5) / SS) / size) * 32;
      if (!(maskable || inRoundRect(u, v, 7))) continue;
      bg++;
      const gu = 16 + (u - 16) / glyphScale, gv = 16 + (v - 16) / glyphScale;
      if (segs.some((s) => segDist(gu, gv, s) <= 1.15)) fg++;
    }
    const a = bg / (SS * SS), f = bg ? fg / bg : 0, i = (y * size + x) * 4;
    for (let c = 0; c < 3; c++) px[i + c] = Math.round(BG[c] * (1 - f) + FG[c] * f);
    px[i + 3] = Math.round(a * 255);
  }
  return png(size, px);
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

for (const [name, size, opts] of [["icon-192.png", 192], ["icon-512.png", 512], ["maskable-512.png", 512, { maskable: true }], ["apple-touch-icon.png", 180, { maskable: true }]]) {
  fs.writeFileSync(path.join(OUT, name), render(size, opts));
  console.log("wrote", name);
}
