/**
 * Pure TypeScript, zero-dependency PNG Encoder (RGBA8 -> PNG Uint8Array).
 * Works identically in Node.js (API/CLI) and Browser (Canvas-free deterministic output).
 */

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

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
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

/**
 * Encodes raw RGBA bytes (width * height * 4) into a valid PNG binary buffer
 * using RFC 1950 zlib stored blocks (100% standard, fast, deterministic, zero dependencies).
 */
export function encodeRGBAtoPNG(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4;
  const rawScanlines = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const dst = y * (stride + 1);
    rawScanlines[dst] = 0; // Filter type 0 (None)
    rawScanlines.set(rgba.subarray(y * stride, (y + 1) * stride), dst + 1);
  }

  // Wrap rawScanlines in RFC 1950 zlib stream with 65535-byte stored DEFLATE blocks
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(rawScanlines.length / maxBlock));
  const zlibOut = new Uint8Array(2 + rawScanlines.length + blockCount * 5 + 4);
  zlibOut[0] = 0x78; // CMF: Deflate, 32K window
  zlibOut[1] = 0x01; // FLG: No dict, fastest

  let offset = 2;
  for (let i = 0; i < blockCount; i++) {
    const start = i * maxBlock;
    const len = Math.min(maxBlock, rawScanlines.length - start);
    const isLast = i === blockCount - 1 ? 1 : 0;
    zlibOut[offset++] = isLast; // BFINAL | BTYPE=00 (stored)
    zlibOut[offset++] = len & 0xff;
    zlibOut[offset++] = (len >>> 8) & 0xff;
    const nlen = ~len & 0xffff;
    zlibOut[offset++] = nlen & 0xff;
    zlibOut[offset++] = (nlen >>> 8) & 0xff;
    zlibOut.set(rawScanlines.subarray(start, start + len), offset);
    offset += len;
  }
  writeU32BE(zlibOut, offset, adler32(rawScanlines));

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdrData = new Uint8Array(13);
  writeU32BE(ihdrData, 0, width);
  writeU32BE(ihdrData, 4, height);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // color type RGBA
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
