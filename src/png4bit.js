'use strict';

const zlib = require('zlib');

// Precompute CRC32 table per PNG specification
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Quantize an 8-bit grayscale value [0..255] to 4-bit TRMNL X shade [0..15]:
 *   0  -> #000000 (Pure Black)
 *   15 -> #FFFFFF (Pure White)
 * Each step is 17/255 (~6.67%).
 */
function quantize4Bit(lum) {
  if (lum <= 0) return 0;
  if (lum >= 255) return 15;
  return Math.round((lum * 15) / 255);
}

/**
 * Encode an RGBA pixel buffer into a valid 4-bit Grayscale PNG
 * (PNG color type 0, bit depth 4 -> 16 native shades for TRMNL X 1872x1404).
 *
 * Optionally accepts `ditherRegions` ([{ x, y, w, h }]) where Floyd-Steinberg
 * error diffusion is applied ONLY inside those rectangles (e.g., bird/bat photos),
 * keeping typography, arcs, and vector graphics razor-sharp and undithered.
 */
function encode4BitGrayscalePng(rgba, width, height, options = {}) {
  const ditherRegions = Array.isArray(options.ditherRegions) ? options.ditherRegions : [];
  const hasDither = ditherRegions.length > 0;

  // Compute luminance array first if we need selective Floyd-Steinberg dithering
  let shades;
  if (hasDither) {
    const lum = new Float32Array(width * height);
    for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
      lum[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    }

    // Build a quick mask of pixels inside dither regions
    const mask = new Uint8Array(width * height);
    for (const reg of ditherRegions) {
      const x0 = Math.max(0, Math.floor(reg.x));
      const y0 = Math.max(0, Math.floor(reg.y));
      const x1 = Math.min(width, Math.ceil(reg.x + reg.w));
      const y1 = Math.min(height, Math.ceil(reg.y + reg.h));
      for (let y = y0; y < y1; y++) {
        mask.fill(1, y * width + x0, y * width + x1);
      }
    }

    shades = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        const idx = rowOff + x;
        const oldVal = lum[idx];
        const q = quantize4Bit(oldVal);
        shades[idx] = q;

        if (mask[idx]) {
          const newVal = q * 17;
          const err = oldVal - newVal;
          if (x + 1 < width && mask[idx + 1]) {
            lum[idx + 1] += err * (7 / 16);
          }
          if (y + 1 < height) {
            const nextRow = idx + width;
            if (x > 0 && mask[nextRow - 1]) {
              lum[nextRow - 1] += err * (3 / 16);
            }
            if (mask[nextRow]) {
              lum[nextRow] += err * (5 / 16);
            }
            if (x + 1 < width && mask[nextRow + 1]) {
              lum[nextRow + 1] += err * (1 / 16);
            }
          }
        }
      }
    }
  }

  const rowBytes = Math.ceil(width / 2); // 2 pixels (4 bits each) per byte
  const raw = Buffer.alloc((rowBytes + 1) * height);

  for (let y = 0; y < height; y++) {
    const rowOutOffset = y * (rowBytes + 1);
    raw[rowOutOffset] = 0; // Filter type: None
    let outIdx = rowOutOffset + 1;

    for (let x = 0; x < width; x += 2) {
      let s0;
      let s1 = 0;
      if (hasDither) {
        const idx0 = y * width + x;
        s0 = shades[idx0];
        if (x + 1 < width) s1 = shades[idx0 + 1];
      } else {
        const p0 = (y * width + x) * 4;
        const lum0 = (77 * rgba[p0] + 150 * rgba[p0 + 1] + 29 * rgba[p0 + 2]) >> 8;
        s0 = quantize4Bit(lum0);
        if (x + 1 < width) {
          const p1 = p0 + 4;
          const lum1 = (77 * rgba[p1] + 150 * rgba[p1 + 1] + 29 * rgba[p1 + 2]) >> 8;
          s1 = quantize4Bit(lum1);
        }
      }
      raw[outIdx++] = (s0 << 4) | s1;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 4; // bit depth: 4-bit (16 shades of gray)
  ihdr[9] = 0; // color type: 0 (Grayscale)
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter: adaptive
  ihdr[12] = 0; // interlace: none

  const compressed = zlib.deflateSync(raw, { level: 6 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

module.exports = {
  quantize4Bit,
  encode4BitGrayscalePng,
};
