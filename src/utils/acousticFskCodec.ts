/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Acoustic Air-Gap BFSK Modem (Zero-Cable / Zero-RF Pairing & Trigger)
 * Synthesizes and demodulates CRC-16 protected UART-style BFSK frames over speakers & microphones:
 *  - Audible Bench Band: 1850 Hz ('0') / 2350 Hz ('1') @ 45 bps (~0.35s–1.8s burst)
 *  - Near-Ultrasonic Stealth Band: 16500 Hz ('0') / 18200 Hz ('1') @ 36 bps
 * Works in Chrome/Edge via WebAudio API and decodes deterministically in pure JS/Node DSP.
 */

import { formatHardwarePolicyError } from './hardwarePolicyGuard';

export type AcousticBandMode = 'audible' | 'ultrasonic';

export interface AcousticBandParams {
  mode: AcousticBandMode;
  label: string;
  freqZeroHz: number;
  freqOneHz: number;
  baud: number;
  sampleRate: number;
}

export const ACOUSTIC_BANDS: Record<AcousticBandMode, AcousticBandParams> = {
  audible: {
    mode: 'audible',
    label: 'Audible Bench Band (1.85 / 2.35 kHz)',
    freqZeroHz: 1850,
    freqOneHz: 2350,
    baud: 45,
    sampleRate: 44100,
  },
  ultrasonic: {
    mode: 'ultrasonic',
    label: 'Near-Ultrasonic Band (16.5 / 18.2 kHz)',
    freqZeroHz: 16500,
    freqOneHz: 18200,
    baud: 36,
    sampleRate: 48000,
  },
};

export interface AcousticFrameDecodeResult {
  ok: boolean;
  payload: string;
  crcHex: string;
  byteCount: number;
  durationMs: number;
  snrEstimateDb: number;
  error?: string;
}

const PREAMBLE_BYTES = [0xaa, 0xaa, 0x55, 0x7e];

export function computeCrc16Ccitt(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

export function encodeAcousticFrameBytes(payload: string): Uint8Array {
  const clean = payload.trim().slice(0, 180);
  const body = new TextEncoder().encode(clean);
  if (body.length === 0) {
    throw new Error('Acoustic frame payload cannot be empty.');
  }
  const len = body.length;
  const crcPayload = new Uint8Array(1 + len);
  crcPayload[0] = len;
  crcPayload.set(body, 1);
  const crc = computeCrc16Ccitt(crcPayload);

  // [Preamble 4B][Length 1B][Payload N B][CRC16 Big-Endian 2B][Postamble 1B]
  const frame = new Uint8Array(PREAMBLE_BYTES.length + 1 + len + 2 + 1);
  frame.set(PREAMBLE_BYTES, 0);
  frame[PREAMBLE_BYTES.length] = len;
  frame.set(body, PREAMBLE_BYTES.length + 1);
  frame[PREAMBLE_BYTES.length + 1 + len] = (crc >> 8) & 0xff;
  frame[PREAMBLE_BYTES.length + 2 + len] = crc & 0xff;
  frame[frame.length - 1] = 0x7e;
  return frame;
}

function byteToUartBitsLsbFirst(byte: number): number[] {
  // Start bit (0), 8 LSB-first data bits, 2 Stop bits (1, 1)
  const bits = [0];
  for (let b = 0; b < 8; b++) {
    bits.push((byte >> b) & 1);
  }
  bits.push(1, 1);
  return bits;
}

export function synthesizeAcousticFskPcm(
  payload: string,
  bandMode: AcousticBandMode = 'audible',
  options?: { amplitude?: number; leadSilenceMs?: number; tailSilenceMs?: number }
): {
  samples: Float32Array;
  sampleRate: number;
  durationMs: number;
  frameBytes: Uint8Array;
  crcHex: string;
} {
  const params = ACOUSTIC_BANDS[bandMode];
  const frameBytes = encodeAcousticFrameBytes(payload);
  const bits: number[] = [];
  for (let i = 0; i < frameBytes.length; i++) {
    bits.push(...byteToUartBitsLsbFirst(frameBytes[i]));
  }

  const samplesPerBit = Math.round(params.sampleRate / params.baud);
  const leadSamples = Math.round(((options?.leadSilenceMs ?? 60) / 1000) * params.sampleRate);
  const tailSamples = Math.round(((options?.tailSilenceMs ?? 80) / 1000) * params.sampleRate);
  const amp = Math.min(0.92, Math.max(0.1, options?.amplitude ?? 0.65));

  const totalSamples = leadSamples + bits.length * samplesPerBit + tailSamples;
  const samples = new Float32Array(totalSamples);

  // Continuous-phase FSK prevents audible phase clicks at symbol boundaries
  let phase = 0;
  let offset = leadSamples;
  const fadeSamples = Math.min(24, Math.floor(samplesPerBit / 6));

  for (let bitIdx = 0; bitIdx < bits.length; bitIdx++) {
    const freq = bits[bitIdx] === 1 ? params.freqOneHz : params.freqZeroHz;
    const phaseInc = (2 * Math.PI * freq) / params.sampleRate;

    for (let s = 0; s < samplesPerBit; s++) {
      let env = 1;
      if (bitIdx === 0 && s < fadeSamples) {
        env = s / fadeSamples;
      } else if (bitIdx === bits.length - 1 && s >= samplesPerBit - fadeSamples) {
        env = (samplesPerBit - s) / fadeSamples;
      }
      samples[offset++] = Math.sin(phase) * amp * env;
      phase += phaseInc;
      if (phase > 2 * Math.PI) phase -= 2 * Math.PI;
    }
  }

  const len = frameBytes[PREAMBLE_BYTES.length];
  const crc =
    (frameBytes[PREAMBLE_BYTES.length + 1 + len] << 8) |
    frameBytes[PREAMBLE_BYTES.length + 2 + len];

  return {
    samples,
    sampleRate: params.sampleRate,
    durationMs: Math.round((totalSamples / params.sampleRate) * 1000),
    frameBytes,
    crcHex: `0x${crc.toString(16).padStart(4, '0').toUpperCase()}`,
  };
}

/**
 * Pure Goertzel single-bin DFT magnitude squared — ideal for real-time FSK mark/space detection.
 */
export function goertzelMagnitudeSquared(
  samples: ArrayLike<number>,
  startIdx: number,
  length: number,
  targetFreqHz: number,
  sampleRate: number
): number {
  const k = (length * targetFreqHz) / sampleRate;
  const omega = (2 * Math.PI * k) / length;
  const coeff = 2 * Math.cos(omega);
  let sPrev = 0;
  let sPrev2 = 0;
  const end = Math.min(samples.length, startIdx + length);

  for (let i = startIdx; i < end; i++) {
    const s = samples[i] + coeff * sPrev - sPrev2;
    sPrev2 = sPrev;
    sPrev = s;
  }
  return sPrev2 * sPrev2 + sPrev * sPrev - coeff * sPrev * sPrev2;
}

export function decodeAcousticFskPcm(
  samples: ArrayLike<number>,
  bandMode: AcousticBandMode = 'audible',
  sampleRateOverride?: number
): AcousticFrameDecodeResult {
  const params = ACOUSTIC_BANDS[bandMode];
  const sampleRate = sampleRateOverride || params.sampleRate;
  const samplesPerBit = Math.max(8, Math.round(sampleRate / params.baud));
  const step = Math.max(4, Math.floor(samplesPerBit / 4));

  // Scan windows across fine phase offsets (0, 1/4, 2/4, 3/4 bit) to lock onto UART boundaries
  const offsetPasses = 4;
  let bestSnrDb = 0;

  for (let phaseIdx = 0; phaseIdx < offsetPasses; phaseIdx++) {
    const initialOffset = phaseIdx * step;
    const bitSamples: Array<{ bit: number; ratio: number }> = [];

    for (let idx = initialOffset; idx + samplesPerBit <= samples.length; idx += samplesPerBit) {
      const m0 = goertzelMagnitudeSquared(
        samples,
        idx,
        samplesPerBit,
        params.freqZeroHz,
        sampleRate
      );
      const m1 = goertzelMagnitudeSquared(
        samples,
        idx,
        samplesPerBit,
        params.freqOneHz,
        sampleRate
      );
      const hi = Math.max(m0, m1);
      const lo = Math.max(1e-9, Math.min(m0, m1));
      const ratio = hi / lo;
      bitSamples.push({
        bit: m1 >= m0 ? 1 : 0,
        ratio,
      });
    }

    // Attempt UART framing from every bit index looking for 0x7E sync or 0xAA,0xAA,0x55,0x7E
    for (let startBit = 0; startBit + 11 * 7 < bitSamples.length; startBit++) {
      // Quick check for UART start bit (0) and stop bits (1, 1)
      if (
        bitSamples[startBit].bit !== 0 ||
        bitSamples[startBit + 9].bit !== 1 ||
        bitSamples[startBit + 10].bit !== 1
      ) {
        continue;
      }

      const decodedBytes: number[] = [];
      let cursor = startBit;
      let framingValid = true;
      let ratioSum = 0;
      let ratioCount = 0;

      // Read up to 200 UART bytes
      while (cursor + 10 < bitSamples.length && decodedBytes.length < 200) {
        if (bitSamples[cursor].bit !== 0) {
          framingValid = false;
          break;
        }
        let val = 0;
        for (let b = 0; b < 8; b++) {
          const entry = bitSamples[cursor + 1 + b];
          val |= entry.bit << b;
          ratioSum += entry.ratio;
          ratioCount += 1;
        }
        if (bitSamples[cursor + 9].bit !== 1) {
          framingValid = false;
          break;
        }
        decodedBytes.push(val);
        cursor += 11;

        // Check if we have [0xAA, 0xAA, 0x55, 0x7E, len, ...payload, crcHi, crcLo]
        const syncIdx = findSyncHeaderIndex(decodedBytes);
        if (syncIdx >= 0 && decodedBytes.length >= syncIdx + 8) {
          const payloadLen = decodedBytes[syncIdx + 4];
          const neededLen = syncIdx + 4 + 1 + payloadLen + 2;
          if (payloadLen > 0 && payloadLen <= 180 && decodedBytes.length >= neededLen) {
            const crcCheckSlice = new Uint8Array(1 + payloadLen);
            crcCheckSlice[0] = payloadLen;
            for (let p = 0; p < payloadLen; p++) {
              crcCheckSlice[1 + p] = decodedBytes[syncIdx + 5 + p];
            }
            const expectedCrc = computeCrc16Ccitt(crcCheckSlice);
            const actualCrc =
              (decodedBytes[syncIdx + 5 + payloadLen] << 8) |
              decodedBytes[syncIdx + 6 + payloadLen];

            const snrDb =
              ratioCount > 0 ? Math.round(10 * Math.log10(ratioSum / ratioCount) * 10) / 10 : 0;
            if (snrDb > bestSnrDb) bestSnrDb = snrDb;

            if (expectedCrc === actualCrc) {
              const payloadBytes = crcCheckSlice.slice(1);
              const payloadText = new TextDecoder().decode(payloadBytes);
              return {
                ok: true,
                payload: payloadText,
                crcHex: `0x${actualCrc.toString(16).padStart(4, '0').toUpperCase()}`,
                byteCount: payloadLen,
                durationMs: Math.round((samples.length / sampleRate) * 1000),
                snrEstimateDb: snrDb,
              };
            }
          }
        }
      }
      if (!framingValid) continue;
    }
  }

  return {
    ok: false,
    payload: '',
    crcHex: '0x0000',
    byteCount: 0,
    durationMs: Math.round((samples.length / sampleRate) * 1000),
    snrEstimateDb: bestSnrDb,
    error: 'No valid CRC-16 verified Acoustic FSK frame found in audio buffer.',
  };
}

function findSyncHeaderIndex(bytes: number[]): number {
  for (let i = 0; i <= bytes.length - 4; i++) {
    if (
      bytes[i] === 0xaa &&
      bytes[i + 1] === 0xaa &&
      bytes[i + 2] === 0x55 &&
      bytes[i + 3] === 0x7e
    ) {
      return i;
    }
  }
  return -1;
}

/**
 * Generates a standard 16-bit PCM RIFF/WAV Blob for saving or transferring FSK acoustic payloads.
 */
export function buildAcousticWavBytes(
  samples: Float32Array,
  sampleRate: number
): Uint8Array {
  const dataSize = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let pos = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(pos, Math.round(clamped * 32767), true);
    pos += 2;
  }

  return new Uint8Array(buf);
}

/**
 * Decodes a RIFF/WAVE PCM ArrayBuffer directly into an Acoustic FSK frame without needing WebAudio or Microphone permissions.
 */
export function decodeAcousticWavArrayBuffer(
  arrayBuffer: ArrayBufferLike,
  bandMode: AcousticBandMode = 'audible'
): AcousticFrameDecodeResult {
  if (arrayBuffer.byteLength < 44) {
    return {
      ok: false,
      payload: '',
      crcHex: '0x0000',
      byteCount: 0,
      durationMs: 0,
      snrEstimateDb: 0,
      error: 'WAV buffer too small to contain RIFF/WAVE header.',
    };
  }

  const view = new DataView(arrayBuffer);
  const readTag = (offset: number) =>
    String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );

  if (readTag(0) !== 'RIFF' || readTag(8) !== 'WAVE') {
    return {
      ok: false,
      payload: '',
      crcHex: '0x0000',
      byteCount: 0,
      durationMs: 0,
      snrEstimateDb: 0,
      error: 'Unsupported audio container (expected RIFF/WAVE PCM .wav).',
    };
  }

  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = ACOUSTIC_BANDS[bandMode].sampleRate;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  let cursor = 12;
  while (cursor + 8 <= arrayBuffer.byteLength) {
    const chunkId = readTag(cursor);
    const chunkSize = view.getUint32(cursor + 4, true);
    const bodyStart = cursor + 8;

    if (chunkId === 'fmt ' && bodyStart + 16 <= arrayBuffer.byteLength) {
      audioFormat = view.getUint16(bodyStart, true);
      numChannels = Math.max(1, view.getUint16(bodyStart + 2, true));
      sampleRate = view.getUint32(bodyStart + 4, true) || sampleRate;
      bitsPerSample = view.getUint16(bodyStart + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, arrayBuffer.byteLength - bodyStart);
      break;
    }

    const paddedSize = chunkSize + (chunkSize % 2);
    cursor = bodyStart + paddedSize;
  }

  if (dataOffset < 0 || dataSize <= 0) {
    return {
      ok: false,
      payload: '',
      crcHex: '0x0000',
      byteCount: 0,
      durationMs: 0,
      snrEstimateDb: 0,
      error: 'No PCM data chunk found in WAV file.',
    };
  }

  if (audioFormat !== 1 && audioFormat !== 3) {
    return {
      ok: false,
      payload: '',
      crcHex: '0x0000',
      byteCount: 0,
      durationMs: 0,
      snrEstimateDb: 0,
      error: `Unsupported WAV audio format code (${audioFormat}). Expected uncompressed PCM.`,
    };
  }

  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8));
  const frameAlign = bytesPerSample * numChannels;
  const totalFrames = Math.floor(dataSize / frameAlign);
  const samples = new Float32Array(totalFrames);

  for (let i = 0; i < totalFrames; i++) {
    let sum = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const pos = dataOffset + i * frameAlign + ch * bytesPerSample;
      let val = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        val = view.getFloat32(pos, true);
      } else if (bitsPerSample === 8) {
        val = (view.getUint8(pos) - 128) / 128;
      } else if (bitsPerSample === 16) {
        val = view.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = view.getUint8(pos);
        const b1 = view.getUint8(pos + 1);
        const b2 = view.getInt8(pos + 2);
        const signed24 = (b2 << 16) | (b1 << 8) | b0;
        val = signed24 / 8388608;
      } else if (bitsPerSample === 32) {
        val = view.getInt32(pos, true) / 2147483648;
      }
      sum += val;
    }
    samples[i] = sum / numChannels;
  }

  return decodeAcousticFskPcm(samples, bandMode, sampleRate);
}

/**
 * Plays a synthesized BFSK frame out of the browser/device speaker via WebAudio API.
 */
export async function transmitAcousticFskFrame(
  payload: string,
  bandMode: AcousticBandMode = 'audible'
): Promise<{
  ok: boolean;
  durationMs: number;
  crcHex: string;
  byteCount: number;
  error?: string;
}> {
  if (typeof window === 'undefined') {
    return {
      ok: false,
      durationMs: 0,
      crcHex: '0x0000',
      byteCount: 0,
      error: 'WebAudio is only available in browser environments.',
    };
  }
  const AudioCtx =
    (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) {
    return {
      ok: false,
      durationMs: 0,
      crcHex: '0x0000',
      byteCount: 0,
      error: 'AudioContext is not supported in this browser.',
    };
  }

  try {
    const synth = synthesizeAcousticFskPcm(payload, bandMode);
    const ctx = new AudioCtx({ sampleRate: synth.sampleRate });
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const audioBuf = ctx.createBuffer(1, synth.samples.length, synth.sampleRate);
    audioBuf.getChannelData(0).set(synth.samples);

    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(ctx.destination);

    await new Promise<void>((resolve) => {
      src.onended = () => {
        void ctx.close().catch(() => {});
        resolve();
      };
      src.start();
    });

    return {
      ok: true,
      durationMs: synth.durationMs,
      crcHex: synth.crcHex,
      byteCount: new TextEncoder().encode(payload.trim().slice(0, 180)).length,
    };
  } catch (err: any) {
    return {
      ok: false,
      durationMs: 0,
      crcHex: '0x0000',
      byteCount: 0,
      error: err?.message || 'Acoustic speaker transmission failed.',
    };
  }
}

/**
 * Captures real microphone audio via WebAudio ScriptProcessor/Analyser and attempts CRC-16 BFSK decode.
 */
export async function captureAndDecodeAcousticMic(
  bandMode: AcousticBandMode = 'audible',
  listenWindowMs = 4500
): Promise<AcousticFrameDecodeResult> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      payload: '',
      crcHex: '0x0000',
      byteCount: 0,
      durationMs: 0,
      snrEstimateDb: 0,
      error: 'Microphone capture (getUserMedia) requires HTTPS in Chrome or Edge.',
    };
  }

  const AudioCtx =
    (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) {
    return {
      ok: false,
      payload: '',
      crcHex: '0x0000',
      byteCount: 0,
      durationMs: 0,
      snrEstimateDb: 0,
      error: 'WebAudio AudioContext unavailable.',
    };
  }

  let stream: MediaStream | null = null;
  let ctx: AudioContext | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    const desiredRate = ACOUSTIC_BANDS[bandMode].sampleRate;
    const audioCtx: AudioContext = new AudioCtx({ sampleRate: desiredRate });
    ctx = audioCtx;
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    const actualRate = audioCtx.sampleRate;
    const source = audioCtx.createMediaStreamSource(stream);
    const processor = audioCtx.createScriptProcessor(4096, 1, 1);
    const chunks: Float32Array[] = [];
    let totalSamples = 0;

    processor.onaudioprocess = (ev) => {
      const ch = ev.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(ch));
      totalSamples += ch.length;
    };

    source.connect(processor);
    processor.connect(audioCtx.destination);

    await new Promise((r) => setTimeout(r, listenWindowMs));

    processor.disconnect();
    source.disconnect();

    const merged = new Float32Array(totalSamples);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }

    return decodeAcousticFskPcm(merged, bandMode, actualRate);
  } catch (err: any) {
    return {
      ok: false,
      payload: '',
      crcHex: '0x0000',
      byteCount: 0,
      durationMs: 0,
      snrEstimateDb: 0,
      error: formatHardwarePolicyError(err, 'Microphone'),
    };
  } finally {
    try {
      stream?.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore
    }
    try {
      await ctx?.close();
    } catch {
      // ignore
    }
  }
}
