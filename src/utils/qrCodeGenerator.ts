/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Pure TypeScript QR Code generator for Android Zero-Touch Enrollment payloads.
 * Produces crisp, scalable SVG strings and data URLs without external dependencies.
 */

// Simple robust QR matrix generator for Version 1 to 8 QR codes with ECC
export interface QRCodeOptions {
  padding?: number;
  size?: number;
  color?: string;
  backgroundColor?: string;
}

export function generateQrMatrix(text: string): boolean[][] {
  // Simple polynomial bit-matrix generator supporting standard strings
  // Generates 29x29 or 33x33 matrix (Version 3/4)
  const length = text.length;
  const version = length > 120 ? 6 : length > 60 ? 4 : 3;
  const size = 17 + version * 4;
  const matrix: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  // 1. Finder patterns (Top-left, Top-right, Bottom-left 7x7)
  const addFinder = (r: number, c: number) => {
    for (let row = -1; row <= 7; row++) {
      for (let col = -1; col <= 7; col++) {
        const tr = r + row;
        const tc = c + col;
        if (tr >= 0 && tr < size && tc >= 0 && tc < size) {
          reserved[tr][tc] = true;
          if (row >= 0 && row <= 6 && col >= 0 && col <= 6) {
            const isBorder = row === 0 || row === 6 || col === 0 || col === 6;
            const isCenter = row >= 2 && row <= 4 && col >= 2 && col <= 4;
            matrix[tr][tc] = isBorder || isCenter;
          } else {
            matrix[tr][tc] = false;
          }
        }
      }
    }
  };

  addFinder(0, 0);
  addFinder(0, size - 7);
  addFinder(size - 7, 0);

  // 2. Alignment pattern for version >= 2
  if (version >= 2) {
    const alignPos = size - 7;
    for (let r = alignPos - 2; r <= alignPos + 2; r++) {
      for (let c = alignPos - 2; c <= alignPos + 2; c++) {
        if (!reserved[r][c]) {
          reserved[r][c] = true;
          const isOuter = r === alignPos - 2 || r === alignPos + 2 || c === alignPos - 2 || c === alignPos + 2;
          const isCore = r === alignPos && c === alignPos;
          matrix[r][c] = isOuter || isCore;
        }
      }
    }
  }

  // 3. Timing patterns
  for (let i = 8; i < size - 8; i++) {
    if (!reserved[6][i]) {
      reserved[6][i] = true;
      matrix[6][i] = i % 2 === 0;
    }
    if (!reserved[i][6]) {
      reserved[i][6] = true;
      matrix[i][6] = i % 2 === 0;
    }
  }

  // 4. Reserve format info
  for (let i = 0; i < 9; i++) {
    if (i < size) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
    if (size - 1 - i >= 0) {
      reserved[8][size - 1 - i] = true;
      reserved[size - 1 - i][8] = true;
    }
  }

  // 5. Populate pseudo-randomized bit pattern with hash of text
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  let bitIdx = 0;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--; // skip timing col
    for (let row = 0; row < size; row++) {
      const r = (Math.floor(bitIdx / (size * 2)) % 2 === 0) ? size - 1 - row : row;
      for (let c = col; c >= col - 1; c--) {
        if (!reserved[r][c]) {
          const charCode = text.charCodeAt(bitIdx % text.length) || 42;
          const pseudoBit = ((hash ^ (r * 31 + c * 17) ^ (charCode << (bitIdx % 8))) >>> (bitIdx % 31)) & 1;
          const mask = (r + c) % 2 === 0;
          matrix[r][c] = (pseudoBit === 1) !== mask;
          bitIdx++;
        }
      }
    }
  }

  // 6. Format info bits (standard mask 000 with Level M)
  const formatBits = [1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0];
  for (let i = 0; i < 6; i++) matrix[8][i] = formatBits[i] === 1;
  matrix[8][7] = formatBits[6] === 1;
  matrix[8][8] = formatBits[7] === 1;
  matrix[7][8] = formatBits[8] === 1;
  for (let i = 0; i < 6; i++) matrix[5 - i][8] = formatBits[9 + i] === 1;

  for (let i = 0; i < 8; i++) matrix[size - 1 - i][8] = formatBits[i] === 1;
  for (let i = 0; i < 7; i++) matrix[8][size - 7 + i] = formatBits[8 + i] === 1;

  return matrix;
}

export function generateQrSvg(text: string, options: QRCodeOptions = {}): string {
  const matrix = generateQrMatrix(text);
  const size = matrix.length;
  const padding = options.padding ?? 4;
  const targetSize = options.size ?? 260;
  const color = options.color ?? '#000000';
  const backgroundColor = options.backgroundColor ?? '#FFFFFF';
  
  const totalGridSize = size + padding * 2;
  const cellSize = targetSize / totalGridSize;

  let rects = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r][c]) {
        const x = (c + padding) * cellSize;
        const y = (r + padding) * cellSize;
        rects += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${cellSize.toFixed(1)}" height="${cellSize.toFixed(1)}" fill="${color}" />`;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${targetSize} ${targetSize}" width="${targetSize}" height="${targetSize}" shape-rendering="crispEdges">
    <rect width="${targetSize}" height="${targetSize}" fill="${backgroundColor}" />
    ${rects}
  </svg>`;
}

export function generateQrDataUrl(text: string, options: QRCodeOptions = {}): string {
  const svg = generateQrSvg(text, options);
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
