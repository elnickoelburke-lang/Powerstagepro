/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * 2-Second Acoustic + Optical Camera Lock-Step Pairing Engine.
 * Combines BFSK audio frames with animated PSOPT1 QR frames sharing a synchronized
 * room + nonce challenge so two devices confirm physical co-presence before unlocking remote control.
 */

export interface LockStepChallenge {
  roomCode: string;
  nonce: string;
  issuedAtMs: number;
  expiresAtMs: number;
  wirePayload: string;
}

export interface ParsedLockStepPayload {
  roomCode: string;
  nonce: string;
  expiresAtSec: number;
}

export interface LockStepVerificationResult {
  verified: boolean;
  roomCode: string;
  nonce: string;
  error?: string;
}

export function createLockStepChallenge(
  roomCodeInput: string,
  ttlSeconds = 120,
  explicitNonce?: string,
  nowMs: number = Date.now()
): LockStepChallenge {
  const roomCode =
    (roomCodeInput || 'PSLAB01').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase().slice(0, 16) ||
    'PSLAB01';
  const nonce =
    (explicitNonce ||
      Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, 'X')).replace(
      /[^A-Za-z0-9]/g,
      ''
    ).slice(0, 8);
  const ttl = Math.max(15, Math.min(600, Math.round(ttlSeconds)));
  const expiresAtMs = nowMs + ttl * 1000;
  const expiresAtSec = Math.floor(expiresAtMs / 1000);
  // Keep compact (~30 bytes) so audible BFSK burst completes in ~1.8–2.2 seconds
  const wirePayload = `LS1|${roomCode}|${nonce}|${expiresAtSec}`;

  return {
    roomCode,
    nonce,
    issuedAtMs: nowMs,
    expiresAtMs,
    wirePayload,
  };
}

export function parseLockStepPayload(raw: string): ParsedLockStepPayload | null {
  const text = String(raw || '').trim();
  if (!text.startsWith('LS1|')) return null;
  const parts = text.split('|');
  if (parts.length < 4) return null;
  const roomCode = parts[1].trim().toUpperCase();
  const nonce = parts[2].trim().toUpperCase();
  const expiresAtSec = Number(parts[3]);
  if (!roomCode || !nonce || !Number.isFinite(expiresAtSec) || expiresAtSec <= 0) {
    return null;
  }
  return { roomCode, nonce, expiresAtSec };
}

export function verifyLockStepMutualMatch(
  observedAcousticRaw: string,
  observedOpticalRaw: string,
  expectedChallenge?: LockStepChallenge | null,
  nowMs: number = Date.now()
): LockStepVerificationResult {
  const acoustic = parseLockStepPayload(observedAcousticRaw);
  const optical = parseLockStepPayload(observedOpticalRaw);

  if (!acoustic) {
    return {
      verified: false,
      roomCode: '',
      nonce: '',
      error: 'Acoustic sound channel has not received a valid Lock-Step token yet.',
    };
  }
  if (!optical) {
    return {
      verified: false,
      roomCode: '',
      nonce: '',
      error: 'Camera / Optical QR channel has not scanned a valid Lock-Step seal yet.',
    };
  }

  if (acoustic.roomCode !== optical.roomCode || acoustic.nonce !== optical.nonce) {
    return {
      verified: false,
      roomCode: '',
      nonce: '',
      error: `Sound token (${acoustic.roomCode}/${acoustic.nonce}) does not match Camera QR (${optical.roomCode}/${optical.nonce}).`,
    };
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (acoustic.expiresAtSec < nowSec || optical.expiresAtSec < nowSec) {
    return {
      verified: false,
      roomCode: acoustic.roomCode,
      nonce: acoustic.nonce,
      error: 'Lock-Step pairing challenge expired. Generate a fresh 2-second burst.',
    };
  }

  if (expectedChallenge) {
    if (
      expectedChallenge.roomCode !== acoustic.roomCode ||
      expectedChallenge.nonce !== acoustic.nonce
    ) {
      return {
        verified: false,
        roomCode: acoustic.roomCode,
        nonce: acoustic.nonce,
        error: `Scanned challenge (${acoustic.nonce}) does not match local host session (${expectedChallenge.nonce}).`,
      };
    }
  }

  return {
    verified: true,
    roomCode: acoustic.roomCode,
    nonce: acoustic.nonce,
  };
}
