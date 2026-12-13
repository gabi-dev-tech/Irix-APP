import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";

const table = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  table[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function icon(size) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const center = (size - 1) / 2;
  const radius = size * 0.28;
  const ring = Math.max(2, size * 0.018);
  const barWidth = Math.max(2, size * 0.035);
  const barHeight = size * 0.32;
  for (let y = 0; y < size; y += 1) {
    raw[y * stride] = 0;
    for (let x = 0; x < size; x += 1) {
      const offset = y * stride + 1 + x * 4;
      const dx = x - center;
      const dy = y - center;
      const onRing = Math.abs(Math.hypot(dx, dy) - radius) <= ring;
      const onBar = Math.abs(dx) <= barWidth && Math.abs(dy) <= barHeight;
      const mark = onRing || onBar;
      raw[offset] = mark ? 62 : 7;
      raw[offset + 1] = mark ? 224 : 8;
      raw[offset + 2] = mark ? 176 : 12;
      raw[offset + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

writeFileSync(new URL("../public/pwa-192x192.png", import.meta.url), icon(192));
writeFileSync(new URL("../public/pwa-512x512.png", import.meta.url), icon(512));
