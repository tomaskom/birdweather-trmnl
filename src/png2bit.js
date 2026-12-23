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
 * Quantize an 8-bit grayscale luminance [0..255] to 2-bit TRMNL OG shade [0..3]:
 *   0 -> #000000 (Black)
 *   1 -> #555555 (Dark Grey)
 *   2 -> #AAAAAA (Light Grey)
 *   3 -> #FFFFFF (White)
 */
function quantize2Bit(lum) {
  if (lum < 43) return 0;
  if (lum < 128) return 1;
  if (lum < 213) return 2;
  return 3;
}

/**
 * Encode an RGBA pixel buffer into a valid 2-bit Grayscale PNG
 * (PNG color type 0, bit depth 2 -> 4 native shades for TRMNL OG 800x480, firmware v1.6.0+).
 *
 * Optionally accepts `ditherRegions` ([{ x, y, w, h }]) where Floyd-Steinberg
 * error diffusion is applied ONLY inside those rectangles (e.g., bird/bat photos),
 * keeping typography, sparklines, and charts crisp and undithered.
 */
function encode2BitGrayscalePng(rgba, width, height, options = {}) {
  const ditherRegions = Array.isArray(options.ditherRegions) ? options.ditherRegions : [];
  const hasDither = ditherRegions.length > 0;

  let shades = null;
  if (hasDither) {
    const lum = new Float32Array(width * height);
    for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
      lum[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    }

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
        const q = quantize2Bit(oldVal);
        shades[idx] = q;

        if (mask[idx]) {
          const newVal = q * 85;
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

  const rowBytes = Math.ceil(width / 4); // 4 pixels (2 bits each) per byte
  const raw = Buffer.alloc((rowBytes + 1) * height);

  for (let y = 0; y < height; y++) {
    const rowOutOffset = y * (rowBytes + 1);
    raw[rowOutOffset] = 0; // Filter type: None

    let byteVal = 0;
    let bitPos = 6; // MSB first: 6, 4, 2, 0
    let outIdx = rowOutOffset + 1;

    for (let x = 0; x < width; x++) {
      let shade;
      if (hasDither) {
        shade = shades[y * width + x];
      } else {
        const idx = (y * width + x) * 4;
        const lum = (77 * rgba[idx] + 150 * rgba[idx + 1] + 29 * rgba[idx + 2]) >> 8;
        shade = quantize2Bit(lum);
      }

      byteVal |= shade << bitPos;
      if (bitPos === 0) {
        raw[outIdx++] = byteVal;
        byteVal = 0;
        bitPos = 6;
      } else {
        bitPos -= 2;
      }
    }

    if (bitPos !== 6) {
      raw[outIdx] = byteVal;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 2; // bit depth: 2-bit (4 shades of gray)
  ihdr[9] = 0; // color type: 0 (Grayscale)
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter: adaptive
  ihdr[12] = 0; // interlace: none

  const compressed = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

module.exports = {
  quantize2Bit,
  encode2BitGrayscalePng,
};
