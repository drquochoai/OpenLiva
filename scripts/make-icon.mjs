// Vẽ biểu tượng OpenLiva (PNG 512×512, không cần thư viện): ô vuông bo góc xanh–tím, bong bóng thoại trắng có 2 dòng chữ.
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const N = 512;
const SS = 3; // khử răng cưa
const px = Buffer.alloc(N * N * 4);
const lerp = (a, b, t) => a + (b - a) * t;
function inRoundRect(x, y, x0, y0, x1, y1, r) {
  const cx = Math.max(x0 + r, Math.min(x, x1 - r));
  const cy = Math.max(y0 + r, Math.min(y, y1 - r));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r && x >= x0 && x <= x1 && y >= y0 && y <= y1;
}
function sample(x, y) {
  if (!inRoundRect(x, y, 16, 16, 496, 496, 112)) return null;
  const t = (x + y) / (2 * N);
  let c = [lerp(37, 124, t), lerp(99, 58, t), lerp(235, 237, t)];
  const bubble = inRoundRect(x, y, 104, 130, 408, 360, 70) || (x > 150 && x < 240 && y >= 340 && y < 420 && x - 150 > (y - 340) * 0.2 && 240 - x > (y - 340) * 1.1);
  if (bubble) {
    c = [255, 255, 255];
    if (inRoundRect(x, y, 160, 200, 352, 228, 14) || inRoundRect(x, y, 160, 262, 300, 290, 14)) c = [lerp(37, 124, t), lerp(99, 58, t), lerp(235, 237, t)];
  }
  return c;
}
for (let y = 0; y < N; y++)
  for (let x = 0; x < N; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++)
      for (let sx = 0; sx < SS; sx++) {
        const c = sample(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
      }
    const i = (y * N + x) * 4;
    if (a) { px[i] = r / a; px[i + 1] = g / a; px[i + 2] = b / a; px[i + 3] = (a / (SS * SS)) * 255; }
  }
// PNG
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const raw = Buffer.alloc(N * (N * 4 + 1));
for (let y = 0; y < N; y++) { raw[y * (N * 4 + 1)] = 0; px.copy(raw, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4); }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
for (const dir of ['assets', 'src-tauri/icons']) { mkdirSync(dir, { recursive: true }); writeFileSync(`${dir}/icon.png`, png); }
console.log(`icon.png ${png.length} bytes → assets/, src-tauri/icons/`);
