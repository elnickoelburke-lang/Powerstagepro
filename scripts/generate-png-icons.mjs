import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Function to generate a simple RGBA raw pixel buffer and encode to a valid PNG file using Node.js zlib
function createPng(width, height, colorFn) {
  // Raw scanlines: each row has 1 filter byte (0 = None) followed by width * 4 bytes (RGBA)
  const rowLength = 1 + width * 4;
  const rawData = Buffer.alloc(height * rowLength);

  for (let y = 0; y < height; y++) {
    const rowOffset = y * rowLength;
    rawData[rowOffset] = 0; // Filter type 0: None

    for (let x = 0; x < width; x++) {
      const pixelOffset = rowOffset + 1 + x * 4;
      const [r, g, b, a] = colorFn(x, y, width, height);
      rawData[pixelOffset] = r;
      rawData[pixelOffset + 1] = g;
      rawData[pixelOffset + 2] = b;
      rawData[pixelOffset + 3] = a;
    }
  }

  const compressedData = zlib.deflateSync(rawData);

  // Helper to build a PNG chunk
  function makeChunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);

    const chunkType = Buffer.from(type, 'ascii');
    const typeAndData = Buffer.concat([chunkType, data]);

    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(calculateCrc(typeAndData), 0);

    return Buffer.concat([len, typeAndData, crc]);
  }

  // Precomputed CRC32 table
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : (c >>> 1);
    }
    crcTable[n] = c;
  }

  function calculateCrc(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  // PNG Signature
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // IHDR chunk: width(4), height(4), bitDepth(1=8), colorType(1=6:RGBA), comp(0), filter(0), interlace(0)
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;  // bit depth
  ihdrData[9] = 6;  // RGBA
  ihdrData[10] = 0; // compression method
  ihdrData[11] = 0; // filter method
  ihdrData[12] = 0; // no interlace

  const ihdrChunk = makeChunk('IHDR', ihdrData);
  const idatChunk = makeChunk('IDAT', compressedData);
  const iendChunk = makeChunk('IEND', Buffer.alloc(0));

  return Buffer.concat([signature, ihdrChunk, idatChunk, iendChunk]);
}

// Icon aesthetic: dark slate-950 base (#090d16) with cyan & emerald shield/bolt
function iconColor(x, y, w, h) {
  const nx = x / w;
  const ny = y / h;
  const cx = 0.5;
  const cy = 0.5;
  const dist = Math.sqrt((nx - cx) ** 2 + (ny - cy) ** 2);

  // Rounded squircle border
  if (dist > 0.48) {
    return [0, 0, 0, 0]; // transparent outside
  }

  // Border glow
  if (dist > 0.44 && dist <= 0.48) {
    // Gradient between cyan (#06b6d4) and emerald (#10b981)
    const t = (nx + ny) / 2;
    const r = Math.round(6 * (1 - t) + 16 * t);
    const g = Math.round(182 * (1 - t) + 185 * t);
    const b = Math.round(212 * (1 - t) + 129 * t);
    return [r, g, b, 255];
  }

  // Phone inner body: x from 0.35 to 0.65, y from 0.22 to 0.78
  const inPhone = nx >= 0.34 && nx <= 0.66 && ny >= 0.22 && ny <= 0.78;
  const inScreen = nx >= 0.37 && nx <= 0.63 && ny >= 0.29 && ny <= 0.71;

  // Lightning bolt shape
  // Points: (0.52, 0.33) -> (0.43, 0.50) -> (0.50, 0.50) -> (0.47, 0.67) -> (0.57, 0.49) -> (0.50, 0.49)
  const isBolt = (
    (ny >= 0.33 && ny <= 0.51 && nx >= 0.43 + (ny - 0.33) * 0.2 && nx <= 0.54 + (ny - 0.33) * 0.1) ||
    (ny >= 0.48 && ny <= 0.67 && nx >= 0.46 + (ny - 0.48) * 0.1 && nx <= 0.57 - (ny - 0.48) * 0.4) ||
    (ny >= 0.47 && ny <= 0.53 && nx >= 0.45 && nx <= 0.55)
  );

  if (isBolt) {
    // Cyan to emerald bolt
    return [6, 215, 185, 255];
  }

  if (inScreen) {
    return [15, 23, 42, 255]; // Slate-900 screen
  }

  if (inPhone) {
    return [9, 13, 22, 255]; // Slate-950 body
  }

  // Background subtle gradient
  return [10, 15, 28, 255];
}

const publicDir = path.resolve('public');
if (!fs.existsSync(publicDir)) {
  fs.mkdirSync(publicDir, { recursive: true });
}

fs.writeFileSync(path.join(publicDir, 'pwa-192x192.png'), createPng(192, 192, iconColor));
fs.writeFileSync(path.join(publicDir, 'pwa-512x512.png'), createPng(512, 512, iconColor));
fs.writeFileSync(path.join(publicDir, 'apple-touch-icon.png'), createPng(180, 180, iconColor));
fs.writeFileSync(path.join(publicDir, 'favicon.ico'), createPng(32, 32, iconColor));

console.log('Successfully generated PWA icon assets: pwa-192x192.png, pwa-512x512.png, apple-touch-icon.png, favicon.ico');
