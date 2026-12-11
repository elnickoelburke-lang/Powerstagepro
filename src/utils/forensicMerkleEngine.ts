/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Exclusive PowerStage / ForensicStage Cryptographic & Binary Analysis Engine:
 * 1. RFC 6962 Binary SHA-256 Merkle Tree + Verifiable Inclusion Proofs
 * 2. Page-Level Shannon Entropy Scanner (NIST SP 800-88 Sanitization / Encryption Proof)
 * 3. SQLite 3 Freelist Trunk/Leaf Page & Unallocated Slack Record Carver
 */

import { computeSha256Hex } from './ufdStreamVerifier';

export interface MerkleProofNode {
  position: 'left' | 'right';
  hash: string;
}

export interface MerkleTreeSummary {
  leafCount: number;
  rootHash: string;
  leafHashes: string[];
  /** Returns sibling path to cryptographically prove chunk `index` belongs to `rootHash` */
  getProof: (index: number) => MerkleProofNode[];
}

export interface EntropyBlockSummary {
  blockIndex: number;
  offsetBytes: number;
  byteLength: number;
  shannonEntropyBits: number; // 0.00 (all zeros) to 8.00 (ideal AES/random)
  zeroByteRatio: number;      // 0..1
  classification: 'ZERO_WIPED' | 'ENCRYPTED_HIGH_ENTROPY' | 'STRUCTURED_PLAINTEXT_RISK' | 'LOW_DENSITY';
}

export interface EntropyAuditReport {
  totalBytes: number;
  blockSize: number;
  averageEntropy: number;
  zeroWipedBlocks: number;
  encryptedBlocks: number;
  plaintextRiskBlocks: number;
  blocks: EntropyBlockSummary[];
  verdict: 'SANITIZED_ZERO_FILL' | 'CRYPTOGRAPHIC_CIPHERTEXT' | 'RESIDUAL_PLAINTEXT_DETECTED';
}

export interface CarvedSqliteArtifact {
  pageNumber: number;
  source: 'FREELIST_PAGE' | 'BTREE_SLACK_OR_UNALLOCATED';
  offsetBytes: number;
  entropyBits: number;
  extractedText: string;
  pageSha256: string;
}

export interface SqliteDeepCarveReport {
  isValidSqlite3Header: boolean;
  pageSize: number;
  totalPages: number;
  freelistTrunkPage: number;
  declaredFreelistPages: number;
  carvedArtifacts: CarvedSqliteArtifact[];
  merkleRoot: string;
}

function concatBytes(prefix: number, a: Uint8Array, b?: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + a.byteLength + (b ? b.byteLength : 0));
  out[0] = prefix;
  out.set(a, 1);
  if (b) out.set(b, 1 + a.byteLength);
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Builds an RFC 6962-style domain-separated SHA-256 Merkle Tree (0x00 leaf prefix, 0x01 node prefix)
 * over arbitrary binary chunks so any single chunk or carved record can be proven against the case root.
 */
export async function buildBinaryMerkleTree(chunks: Uint8Array[]): Promise<MerkleTreeSummary> {
  if (chunks.length === 0) {
    const emptyRoot = await computeSha256Hex(new Uint8Array([0x00]));
    return {
      leafCount: 0,
      rootHash: emptyRoot,
      leafHashes: [],
      getProof: () => [],
    };
  }

  const leafHashes: string[] = [];
  let levelBytes: Uint8Array[] = [];

  for (const chunk of chunks) {
    const leafHex = await computeSha256Hex(concatBytes(0x00, chunk));
    leafHashes.push(leafHex);
    levelBytes.push(hexToBytes(leafHex));
  }

  const layers: Uint8Array[][] = [levelBytes];

  while (levelBytes.length > 1) {
    const nextLevel: Uint8Array[] = [];
    for (let i = 0; i < levelBytes.length; i += 2) {
      if (i + 1 < levelBytes.length) {
        const nodeHex = await computeSha256Hex(concatBytes(0x01, levelBytes[i], levelBytes[i + 1]));
        nextLevel.push(hexToBytes(nodeHex));
      } else {
        // Promote odd trailing node cleanly
        nextLevel.push(levelBytes[i]);
      }
    }
    layers.push(nextLevel);
    levelBytes = nextLevel;
  }

  const rootBytes = layers[layers.length - 1][0];
  const rootHash = Array.from(rootBytes).map((b) => b.toString(16).padStart(2, '0')).join('');

  const getProof = (index: number): MerkleProofNode[] => {
    if (index < 0 || index >= leafHashes.length) return [];
    const proof: MerkleProofNode[] = [];
    let idx = index;

    for (let l = 0; l < layers.length - 1; l++) {
      const layer = layers[l];
      const isRight = idx % 2 === 1;
      const siblingIdx = isRight ? idx - 1 : idx + 1;
      if (siblingIdx < layer.length) {
        const siblingHex = Array.from(layer[siblingIdx])
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
        proof.push({
          position: isRight ? 'left' : 'right',
          hash: siblingHex,
        });
      }
      idx = Math.floor(idx / 2);
    }
    return proof;
  };

  return {
    leafCount: leafHashes.length,
    rootHash,
    leafHashes,
    getProof,
  };
}

/**
 * Verifies a single leaf chunk + Merkle proof path against a claimed Merkle root.
 */
export async function verifyMerkleInclusionProof(
  chunk: Uint8Array,
  proof: MerkleProofNode[],
  expectedRootHash: string
): Promise<boolean> {
  let currentHex = await computeSha256Hex(concatBytes(0x00, chunk));
  let currentBytes = hexToBytes(currentHex);

  for (const step of proof) {
    const siblingBytes = hexToBytes(step.hash);
    const combined =
      step.position === 'left'
        ? concatBytes(0x01, siblingBytes, currentBytes)
        : concatBytes(0x01, currentBytes, siblingBytes);
    currentHex = await computeSha256Hex(combined);
    currentBytes = hexToBytes(currentHex);
  }

  return currentHex.toLowerCase() === expectedRootHash.trim().toLowerCase();
}

/**
 * Computes exact Shannon Entropy H(X) in bits/byte (0.00..8.00) over a byte window.
 */
export function calculateShannonEntropy(bytes: Uint8Array): { entropyBits: number; zeroRatio: number } {
  if (bytes.byteLength === 0) return { entropyBits: 0, zeroRatio: 1 };
  const freq = new Uint32Array(256);
  for (let i = 0; i < bytes.byteLength; i++) {
    freq[bytes[i]]++;
  }
  const len = bytes.byteLength;
  let entropy = 0;
  for (let b = 0; b < 256; b++) {
    const count = freq[b];
    if (count > 0) {
      const p = count / len;
      entropy -= p * Math.log2(p);
    }
  }
  return {
    entropyBits: Number(entropy.toFixed(4)),
    zeroRatio: Number((freq[0] / len).toFixed(4)),
  };
}

/**
 * Scans any binary buffer / partition dump in fixed pages (default 4096 bytes) to prove
 * NIST SP 800-88 sanitization (zero-filled), AES-XTS ciphertext, or leaked plaintext blocks.
 */
export function scanBufferShannonEntropy(
  buffer: Uint8Array,
  blockSize = 4096,
  maxBlocksToInspect = 2048
): EntropyAuditReport {
  const totalBlocks = Math.ceil(buffer.byteLength / blockSize);
  const step = Math.max(1, Math.ceil(totalBlocks / maxBlocksToInspect));
  const blocks: EntropyBlockSummary[] = [];

  let zeroWipedBlocks = 0;
  let encryptedBlocks = 0;
  let plaintextRiskBlocks = 0;
  let sumEntropy = 0;

  for (let bIdx = 0; bIdx < totalBlocks; bIdx += step) {
    const start = bIdx * blockSize;
    const end = Math.min(start + blockSize, buffer.byteLength);
    const slice = buffer.subarray(start, end);
    const { entropyBits, zeroRatio } = calculateShannonEntropy(slice);

    let classification: EntropyBlockSummary['classification'];
    if (zeroRatio >= 0.99 || entropyBits <= 0.15) {
      classification = 'ZERO_WIPED';
      zeroWipedBlocks++;
    } else if (entropyBits >= 7.2) {
      classification = 'ENCRYPTED_HIGH_ENTROPY';
      encryptedBlocks++;
    } else if (entropyBits >= 2.2 && entropyBits < 7.2) {
      classification = 'STRUCTURED_PLAINTEXT_RISK';
      plaintextRiskBlocks++;
    } else {
      classification = 'LOW_DENSITY';
    }

    sumEntropy += entropyBits;
    blocks.push({
      blockIndex: bIdx,
      offsetBytes: start,
      byteLength: slice.byteLength,
      shannonEntropyBits: entropyBits,
      zeroByteRatio: zeroRatio,
      classification,
    });
  }

  const averageEntropy = blocks.length > 0 ? Number((sumEntropy / blocks.length).toFixed(3)) : 0;
  const verdict: EntropyAuditReport['verdict'] =
    plaintextRiskBlocks > 0
      ? 'RESIDUAL_PLAINTEXT_DETECTED'
      : encryptedBlocks > zeroWipedBlocks
      ? 'CRYPTOGRAPHIC_CIPHERTEXT'
      : 'SANITIZED_ZERO_FILL';

  return {
    totalBytes: buffer.byteLength,
    blockSize,
    averageEntropy,
    zeroWipedBlocks,
    encryptedBlocks,
    plaintextRiskBlocks,
    blocks,
    verdict,
  };
}

function extractReadableStrings(bytes: Uint8Array, minLen = 6): string[] {
  const found: string[] = [];
  let buf = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    const c = bytes[i];
    if (c >= 32 && c <= 126) {
      buf += String.fromCharCode(c);
    } else {
      if (buf.length >= minLen) found.push(buf.trim());
      buf = '';
    }
  }
  if (buf.length >= minLen) found.push(buf.trim());
  return found.filter((s) => s.length >= minLen);
}

/**
 * Inspects a raw SQLite 3 binary database directly at the page header level:
 * parses Page Size (bytes 16..17), walks Freelist Trunk pages (bytes 32..35)
 * and B-Tree unallocated slack regions to carve deleted/uncommitted strings,
 * and seals the carved pages into a SHA-256 Merkle root.
 */
export async function carveSqliteDeletedAndFreelistPages(
  dbBytes: Uint8Array
): Promise<SqliteDeepCarveReport> {
  const magic = 'SQLite format 3\0';
  const headerStr = new TextDecoder().decode(dbBytes.subarray(0, 16));
  if (dbBytes.byteLength < 100 || headerStr !== magic) {
    return {
      isValidSqlite3Header: false,
      pageSize: 0,
      totalPages: 0,
      freelistTrunkPage: 0,
      declaredFreelistPages: 0,
      carvedArtifacts: [],
      merkleRoot: await computeSha256Hex(dbBytes),
    };
  }

  const view = new DataView(dbBytes.buffer, dbBytes.byteOffset, dbBytes.byteLength);
  let pageSize = view.getUint16(16, false);
  if (pageSize === 1) pageSize = 65536;

  const freelistTrunkPage = view.getUint32(32, false);
  const declaredFreelistPages = view.getUint32(36, false);
  const totalPages = Math.floor(dbBytes.byteLength / pageSize);

  const freelistPageSet = new Set<number>();
  let trunk = freelistTrunkPage;
  let guard = 0;

  // Walk authentic SQLite freelist trunk chain
  while (trunk > 0 && trunk <= totalPages && guard < 128) {
    guard++;
    freelistPageSet.add(trunk);
    const trunkOffset = (trunk - 1) * pageSize;
    if (trunkOffset + 8 > dbBytes.byteLength) break;

    const nextTrunk = view.getUint32(trunkOffset, false);
    const leafCount = Math.min(view.getUint32(trunkOffset + 4, false), Math.floor((pageSize - 8) / 4));
    for (let i = 0; i < leafCount; i++) {
      const leafPage = view.getUint32(trunkOffset + 8 + i * 4, false);
      if (leafPage > 0 && leafPage <= totalPages) {
        freelistPageSet.add(leafPage);
      }
    }
    trunk = nextTrunk;
  }

  const carvedArtifacts: CarvedSqliteArtifact[] = [];
  const carvedPageSlices: Uint8Array[] = [];

  for (let p = 1; p <= totalPages && carvedArtifacts.length < 80; p++) {
    const start = (p - 1) * pageSize;
    const end = start + pageSize;
    if (end > dbBytes.byteLength) break;

    const pageSlice = dbBytes.subarray(start, end);
    const isFreelist = freelistPageSet.has(p);

    if (isFreelist) {
      const strings = extractReadableStrings(pageSlice, 6);
      if (strings.length > 0) {
        const { entropyBits } = calculateShannonEntropy(pageSlice);
        const pageSha256 = await computeSha256Hex(pageSlice);
        carvedPageSlices.push(pageSlice);
        carvedArtifacts.push({
          pageNumber: p,
          source: 'FREELIST_PAGE',
          offsetBytes: start,
          entropyBits,
          extractedText: strings.slice(0, 6).join(' | '),
          pageSha256,
        });
      }
    } else if (p > 1 && pageSlice[0] === 0x0d) {
      // Table B-Tree Leaf page: check unallocated gap between cell pointer array and cell content start
      const cellCount = view.getUint16(start + 3, false);
      const cellContentStart = view.getUint16(start + 5, false) || 65536;
      const ptrArrayEnd = 8 + cellCount * 2;
      if (cellContentStart > ptrArrayEnd + 16 && cellContentStart <= pageSize) {
        const slack = pageSlice.subarray(ptrArrayEnd, cellContentStart);
        const strings = extractReadableStrings(slack, 6);
        if (strings.length > 0) {
          const { entropyBits } = calculateShannonEntropy(slack);
          const pageSha256 = await computeSha256Hex(pageSlice);
          carvedPageSlices.push(pageSlice);
          carvedArtifacts.push({
            pageNumber: p,
            source: 'BTREE_SLACK_OR_UNALLOCATED',
            offsetBytes: start + ptrArrayEnd,
            entropyBits,
            extractedText: strings.slice(0, 6).join(' | '),
            pageSha256,
          });
        }
      }
    }
  }

  const merkle = await buildBinaryMerkleTree(carvedPageSlices);

  return {
    isValidSqlite3Header: true,
    pageSize,
    totalPages,
    freelistTrunkPage,
    declaredFreelistPages,
    carvedArtifacts,
    merkleRoot: merkle.rootHash,
  };
}
