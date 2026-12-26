/**
 * Isomorphic PNG Encoder (RGBA8 -> PNG Uint8Array) with real zlib level-9 compression,
 * automatic RGB colorType=2 for opaque images, and adaptive per-row PNG filtering.
 *
 * - Node.js (>= 20.16): uses built-in `node:zlib` via `process.getBuiltinModule` (C speed).
 * - Browser / older Node: falls back to pure-JS `fflate.zlibSync`.
 */
import { zlibSync } from 'fflate';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeU32BE(chunk, 0, data.length);
  chunk[4] = type.charCodeAt(0);
  chunk[5] = type.charCodeAt(1);
  chunk[6] = type.charCodeAt(2);
  chunk[7] = type.charCodeAt(3);
  chunk.set(data, 8);
  const crcInput = chunk.subarray(4, 8 + data.length);
  writeU32BE(chunk, 8 + data.length, crc32(crcInput));
  return chunk;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function deflateZlibLevel9(data: Uint8Array): Uint8Array {
  try {
    const proc = (globalThis as unknown as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
    const nodeZlib = proc?.getBuiltinModule?.('node:zlib') as
      | { deflateSync?: (buf: Uint8Array, opts: { level: number }) => Uint8Array }
      | undefined;
    if (typeof nodeZlib?.deflateSync === 'function') {
      const out = nodeZlib.deflateSync(data, { level: 9 });
      return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
    }
  } catch {
    // Fallback to pure-JS fflate below
  }
  return zlibSync(data, { level: 9 });
}

function isOpaqueRgba(rgba: Uint8Array): boolean {
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] !== 255) return false;
  }
  return true;
}

/**
 * Encodes raw RGBA8 bytes (width * height * 4) into a compressed PNG binary buffer.
 * Automatically strips the alpha channel (colorType=2, RGB) when all pixels are opaque,
 * applies adaptive row filtering (None/Sub/Up/Avg/Paeth), and compresses with zlib level 9.
 */
export function encodeRGBAtoPNG(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const opaque = isOpaqueRgba(rgba);
  const bpp = opaque ? 3 : 4;
  const colorType = opaque ? 2 : 6;
  const stride = width * bpp;

  const pixels = opaque ? new Uint8Array(width * height * 3) : rgba;
  if (opaque) {
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      pixels[j] = rgba[i];
      pixels[j + 1] = rgba[i + 1];
      pixels[j + 2] = rgba[i + 2];
    }
  }

  const filtered = new Uint8Array(height * (stride + 1));
  const candidates: Uint8Array[] = [
    new Uint8Array(stride),
    new Uint8Array(stride),
    new Uint8Array(stride),
    new Uint8Array(stride),
    new Uint8Array(stride),
  ];

  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    const prevOff = (y - 1) * stride;
    let bestFilter = 0;
    let bestScore = Infinity;

    for (let f = 0; f < 5; f++) {
      const buf = candidates[f];
      let score = 0;
      for (let x = 0; x < stride; x++) {
        const cur = pixels[rowOff + x];
        const left = x >= bpp ? pixels[rowOff + x - bpp] : 0;
        const up = y > 0 ? pixels[prevOff + x] : 0;
        const upLeft = y > 0 && x >= bpp ? pixels[prevOff + x - bpp] : 0;
        let pred = 0;
        if (f === 1) pred = left;
        else if (f === 2) pred = up;
        else if (f === 3) pred = (left + up) >> 1;
        else if (f === 4) pred = paethPredictor(left, up, upLeft);
        const val = (cur - pred) & 0xff;
        buf[x] = val;
        score += val < 128 ? val : 256 - val;
      }
      if (score < bestScore) {
        bestScore = score;
        bestFilter = f;
      }
    }

    const dst = y * (stride + 1);
    filtered[dst] = bestFilter;
    filtered.set(candidates[bestFilter], dst + 1);
  }

  const zlibOut = deflateZlibLevel9(filtered);
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdrData = new Uint8Array(13);
  writeU32BE(ihdrData, 0, width);
  writeU32BE(ihdrData, 4, height);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = colorType; // 2 = RGB, 6 = RGBA
  ihdrData[10] = 0; // compression
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace

  const ihdr = makeChunk('IHDR', ihdrData);
  const idat = makeChunk('IDAT', zlibOut);
  const iend = makeChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(signature.length + ihdr.length + idat.length + iend.length);
  let p = 0;
  out.set(signature, p);
  p += signature.length;
  out.set(ihdr, p);
  p += ihdr.length;
  out.set(idat, p);
  p += idat.length;
  out.set(iend, p);
  return out;
}
