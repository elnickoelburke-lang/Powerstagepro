/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Frontier Lab: Acoustic Air-Gap FSK Modem, Phoenix Swarm & Lock-Step Pairing
 * Extracted cleanly from UnifiedCommandConsole for modular maintenance and readability.
 */

import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {
  Camera,
  CameraOff,
  Check,
  Copy,
  Download,
  Mic,
  QrCode,
  Radio,
  ShieldCheck,
  Upload,
  Volume2,
  Zap,
} from 'lucide-react';
import {
  ACOUSTIC_BANDS,
  buildAcousticWavBytes,
  captureAndDecodeAcousticMic,
  decodeAcousticFskPcm,
  decodeAcousticWavArrayBuffer,
  synthesizeAcousticFskPcm,
  transmitAcousticFskFrame,
  type AcousticBandMode,
} from '../../utils/acousticFskCodec';
import { generatePhoenixSwarmScript } from '../../utils/frontierScripts';
import {
  createLockStepChallenge,
  verifyLockStepMutualMatch,
  type LockStepChallenge,
} from '../../utils/lockStepPairing';
import { encodeOpticalPackets, OpticalSessionAssembler } from '../../utils/opticalQrCodec';
import { formatHardwarePolicyError } from '../../utils/hardwarePolicyGuard';
import { extractRunnableCustomScriptLines, type CustomScriptRecord } from '../../utils/customScriptsStore';
import type { PlugAndFireRule } from '../../utils/plugAndFireRules';
import { sharedSwitchboardRoom, type SwitchboardPeerRole } from '../../utils/switchboardRoomClient';
import { downloadBlob } from '../../utils/stagingRecipeExporter';

export interface FrontierAcousticSwarmLabProps {
  roomInput: string;
  activeRoom: string;
  roomRole: SwitchboardPeerRole;
  verifiedChannelIds: string[];
  hostToken: string;
  switchboardWsUrl: string;
  customScripts: CustomScriptRecord[];
  plugAndFireRules: PlugAndFireRule[];
  copiedKey: string | null;
  onCopy: (text: string, key: string) => void;
  onUpdateRoomInput: (room: string) => void;
  onLoadFrontierScripts: () => void;
  onSetScriptNotice: (msg: string) => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

export const FrontierAcousticSwarmLab: React.FC<FrontierAcousticSwarmLabProps> = ({
  roomInput,
  activeRoom,
  roomRole,
  verifiedChannelIds,
  hostToken,
  switchboardWsUrl,
  customScripts,
  plugAndFireRules,
  copiedKey,
  onCopy,
  onUpdateRoomInput,
  onLoadFrontierScripts,
  onSetScriptNotice,
  onLogTelemetry,
}) => {
  const acousticWavInputRef = useRef<HTMLInputElement | null>(null);

  const [acousticBand, setAcousticBand] = useState<AcousticBandMode>('audible');
  const [acousticPayload, setAcousticPayload] = useState<string>(
    () => `ROOM:${activeRoom || 'PSLAB01'}|BRIDGE:8765`
  );
  const [acousticBusy, setAcousticBusy] = useState<'tx' | 'rx' | null>(null);
  const [acousticStatus, setAcousticStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [lockStepChallenge, setLockStepChallenge] = useState<LockStepChallenge | null>(null);
  const [lockStepAcousticObserved, setLockStepAcousticObserved] = useState<string>('');
  const [lockStepOpticalObserved, setLockStepOpticalObserved] = useState<string>('');
  const [lockStepBusy, setLockStepBusy] = useState<boolean>(false);
  const [lockStepCameraActive, setLockStepCameraActive] = useState<boolean>(false);
  const [lockStepStatus, setLockStepStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const lockStepQrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lockStepVideoRef = useRef<HTMLVideoElement | null>(null);
  const lockStepScanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lockStepCameraStreamRef = useRef<MediaStream | null>(null);
  const lockStepAssemblerRef = useRef<OpticalSessionAssembler>(new OpticalSessionAssembler());

  const stopLockStepCamera = () => {
    if (lockStepCameraStreamRef.current) {
      lockStepCameraStreamRef.current.getTracks().forEach((t) => t.stop());
      lockStepCameraStreamRef.current = null;
    }
    if (lockStepVideoRef.current) {
      lockStepVideoRef.current.srcObject = null;
    }
    setLockStepCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopLockStepCamera();
    };
  }, []);

  useEffect(() => {
    if (!lockStepChallenge || !lockStepQrCanvasRef.current) return;
    const pkts = encodeOpticalPackets(
      lockStepChallenge.wirePayload,
      160,
      lockStepChallenge.nonce.slice(0, 4)
    );
    const rawQr = pkts[0]?.raw || lockStepChallenge.wirePayload;
    void QRCode.toCanvas(lockStepQrCanvasRef.current, rawQr, {
      width: 168,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    }).catch(() => {});
  }, [lockStepChallenge]);

  useEffect(() => {
    if (!lockStepCameraActive) return;
    let rafId = 0;
    let lastScan = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (now - lastScan < 140) return;
      lastScan = now;
      const vid = lockStepVideoRef.current;
      const canvas = lockStepScanCanvasRef.current;
      if (!vid || !canvas || vid.readyState < 2 || !vid.videoWidth) return;
      const w = vid.videoWidth;
      const h = vid.videoHeight;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(vid, 0, 0, w, h);
      const imgData = ctx.getImageData(0, 0, w, h);
      const code = jsQR(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
      if (code?.data) {
        const res = lockStepAssemblerRef.current.ingest(code.data);
        if (res.isPacket && res.state?.completed && res.state.crcValid && res.state.payload) {
          setLockStepOpticalObserved(res.state.payload);
          stopLockStepCamera();
        } else if (!res.isPacket && code.data.startsWith('LS1|')) {
          setLockStepOpticalObserved(code.data);
          stopLockStepCamera();
        }
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [lockStepCameraActive]);

  const handleAcousticTransmit = async () => {
    const clean = acousticPayload.trim();
    if (!clean) return;
    setAcousticBusy('tx');
    setAcousticStatus(null);
    try {
      const res = await transmitAcousticFskFrame(clean, acousticBand);
      setAcousticStatus({
        ok: res.ok,
        message: res.ok
          ? `Transmitted ${res.byteCount}B over ${ACOUSTIC_BANDS[acousticBand].label} in ${res.durationMs}ms (CRC ${res.crcHex}).`
          : res.error || 'Acoustic speaker transmission failed.',
      });
      if (res.ok) {
        onLogTelemetry?.(
          'action',
          `Acoustic FSK TX (${res.byteCount}B, CRC ${res.crcHex}): ${clean}`
        );
      }
    } finally {
      setAcousticBusy(null);
    }
  };

  const handleAcousticListen = async () => {
    setAcousticBusy('rx');
    setAcousticStatus({
      ok: true,
      message: `Listening on microphone for 4.5s (${ACOUSTIC_BANDS[acousticBand].label})...`,
    });
    try {
      const decoded = await captureAndDecodeAcousticMic(acousticBand, 4500);
      if (decoded.ok) {
        setAcousticPayload(decoded.payload);
        setAcousticStatus({
          ok: true,
          message: `Decoded "${decoded.payload}" (${decoded.byteCount}B · CRC ${decoded.crcHex} · SNR ${decoded.snrEstimateDb} dB).`,
        });
        onLogTelemetry?.('success', `Acoustic FSK RX (${decoded.crcHex}): ${decoded.payload}`);
        if (decoded.payload.startsWith('ROOM:')) {
          const roomMatch = decoded.payload.match(/^ROOM:([A-Z0-9_-]+)/i);
          if (roomMatch?.[1]) {
            const parsedRoom = roomMatch[1].toUpperCase();
            onUpdateRoomInput(parsedRoom);
            sharedSwitchboardRoom.connect({
              room: parsedRoom,
              role: 'browser_console',
              deviceName: 'PowerStage Acoustic Paired Console',
              transports: verifiedChannelIds,
            });
          }
        }
      } else {
        setAcousticStatus({
          ok: false,
          message: decoded.error || 'No valid Acoustic FSK frame detected.',
        });
      }
    } finally {
      setAcousticBusy(null);
    }
  };

  const handleDownloadAcousticWav = () => {
    const clean = acousticPayload.trim();
    if (!clean) return;
    const synth = synthesizeAcousticFskPcm(clean, acousticBand);
    const wavBytes = buildAcousticWavBytes(synth.samples, synth.sampleRate);
    downloadBlob(
      new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' }),
      `powerstage-fsk-${acousticBand}.wav`,
      'audio/wav'
    );
    setAcousticStatus({
      ok: true,
      message: `Saved powerstage-fsk-${acousticBand}.wav (${synth.durationMs}ms · CRC ${synth.crcHex}). Decode offline with Phoenix Swarm --decode-wav or Decode .WAV.`,
    });
  };

  const handleDecodeAcousticWavFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setAcousticBusy('rx');
    setAcousticStatus({
      ok: true,
      message: `Decoding ${file.name} (${ACOUSTIC_BANDS[acousticBand].label})...`,
    });
    try {
      const arrayBuffer = await file.arrayBuffer();
      let decoded = decodeAcousticWavArrayBuffer(arrayBuffer, acousticBand);
      if (!decoded.ok) {
        const AudioCtx =
          (window as any).AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const ctx: AudioContext = new AudioCtx();
          try {
            const audioBuf = await ctx.decodeAudioData(arrayBuffer.slice(0));
            const len = audioBuf.length;
            const mono = new Float32Array(len);
            const chCount = Math.max(1, audioBuf.numberOfChannels);
            for (let ch = 0; ch < chCount; ch++) {
              const chData = audioBuf.getChannelData(ch);
              for (let i = 0; i < len; i++) {
                mono[i] += chData[i] / chCount;
              }
            }
            decoded = decodeAcousticFskPcm(mono, acousticBand, audioBuf.sampleRate);
          } finally {
            await ctx.close().catch(() => {});
          }
        }
      }

      if (decoded.ok) {
        setAcousticPayload(decoded.payload);
        setAcousticStatus({
          ok: true,
          message: `Decoded WAV "${decoded.payload}" (${decoded.byteCount}B · CRC ${decoded.crcHex} · SNR ${decoded.snrEstimateDb} dB).`,
        });
        onLogTelemetry?.('success', `Acoustic FSK WAV RX (${decoded.crcHex}): ${decoded.payload}`);
        if (decoded.payload.startsWith('ROOM:')) {
          const roomMatch = decoded.payload.match(/^ROOM:([A-Z0-9_-]+)/i);
          if (roomMatch?.[1]) {
            const parsedRoom = roomMatch[1].toUpperCase();
            onUpdateRoomInput(parsedRoom);
            sharedSwitchboardRoom.connect({
              room: parsedRoom,
              role: 'browser_console',
              deviceName: 'PowerStage Acoustic WAV Console',
              transports: verifiedChannelIds,
            });
          }
        }
      } else {
        setAcousticStatus({
          ok: false,
          message: decoded.error || 'No valid CRC-16 Acoustic FSK frame found in audio file.',
        });
      }
    } catch (err: any) {
      setAcousticStatus({
        ok: false,
        message: err?.message || 'Failed to read or decode selected audio file.',
      });
    } finally {
      setAcousticBusy(null);
    }
  };

  const handleBroadcastLockStep = async () => {
    const targetRoom = (activeRoom || roomInput || 'PSLAB01').trim().toUpperCase();
    const challenge = createLockStepChallenge(targetRoom, 120);
    setLockStepChallenge(challenge);
    setLockStepOpticalObserved(challenge.wirePayload);
    setLockStepBusy(true);
    setLockStepStatus({
      ok: true,
      message: `Showing Camera QR & broadcasting 2s sound burst for Room ${challenge.roomCode}...`,
    });
    try {
      const txRes = await transmitAcousticFskFrame(challenge.wirePayload, acousticBand);
      setLockStepStatus({
        ok: txRes.ok,
        message: txRes.ok
          ? `Broadcast complete (${txRes.durationMs}ms · Nonce ${challenge.nonce}). Point receiver mic & camera now.`
          : txRes.error || 'Sound broadcast failed.',
      });
    } finally {
      setLockStepBusy(false);
    }
  };

  const handleStartLockStepReceiver = async () => {
    setLockStepBusy(true);
    setLockStepStatus({
      ok: true,
      message: 'Listening for 2s sound burst & opening camera scanner...',
    });
    let cameraErrNote = '';
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 960 }, height: { ideal: 540 } },
          audio: false,
        });
        lockStepCameraStreamRef.current = stream;
        setLockStepCameraActive(true);
        if (lockStepVideoRef.current) {
          lockStepVideoRef.current.srcObject = stream;
          await lockStepVideoRef.current.play().catch(() => {});
        }
      } catch (camErr) {
        cameraErrNote = formatHardwarePolicyError(camErr, 'Camera');
      }
    }
    try {
      const micRes = await captureAndDecodeAcousticMic(acousticBand, 4500);
      if (micRes.ok) {
        setLockStepAcousticObserved(micRes.payload);
        setLockStepStatus({
          ok: true,
          message: `Heard sound token (${micRes.payload}). ${cameraErrNote ? `Camera note: ${cameraErrNote}` : 'Now scan/verify Camera QR seal to unlock Room.'}`,
        });
      } else {
        setLockStepStatus({
          ok: false,
          message: micRes.error || cameraErrNote || 'No sound token captured; retry closer to speaker.',
        });
      }
    } finally {
      setLockStepBusy(false);
    }
  };

  const handleVerifyLockStepAndJoin = () => {
    const verdict = verifyLockStepMutualMatch(
      lockStepAcousticObserved,
      lockStepOpticalObserved,
      lockStepChallenge
    );
    if (!verdict.verified) {
      setLockStepStatus({
        ok: false,
        message: verdict.error || 'Lock-Step mismatch.',
      });
      return;
    }
    onUpdateRoomInput(verdict.roomCode);
    sharedSwitchboardRoom.connect({
      room: verdict.roomCode,
      role: roomRole,
      deviceName: 'PowerStage Lock-Step Paired Console',
      transports: verifiedChannelIds,
    });
    stopLockStepCamera();
    setLockStepStatus({
      ok: true,
      message: `Dual-Channel Lock-Step Verified! Connected Switchboard Room ${verdict.roomCode}.`,
    });
    onLogTelemetry?.(
      'success',
      `Lock-Step Pairing verified (${verdict.roomCode}, nonce ${verdict.nonce}).`
    );
  };

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
            <Radio className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Frontier Lab: Acoustic Air-Gap FSK Modem &amp; Phoenix Swarm Daemon</span>
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Transmit CRC-16 signed bootstrap frames purely through sound waves (zero USB, Wi-Fi, Bluetooth, or camera QR), or deploy Phoenix Swarm v1.0 for USB-to-Wi-Fi failover &amp; hash-chained depot audits.
          </p>
        </div>
        <button
          type="button"
          onClick={onLoadFrontierScripts}
          className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
        >
          Load 3 Frontier Studio Scripts
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Acoustic BFSK Transceiver */}
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Acoustic Air-Gap BFSK Modem</span>
            </div>
            <div className="flex items-center gap-1">
              {(['audible', 'ultrasonic'] as AcousticBandMode[]).map((band) => (
                <button
                  key={band}
                  type="button"
                  onClick={() => setAcousticBand(band)}
                  className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                    acousticBand === band
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {band === 'audible' ? '1.85 / 2.35 kHz' : '16.5 / 18.2 kHz'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              Air-Gap Payload (Room Pair, Wi-Fi Bootstrap, or Console Command)
            </label>
            <input
              type="text"
              value={acousticPayload}
              onChange={(e) => setAcousticPayload(e.target.value)}
              placeholder="ROOM:PSLAB01|BRIDGE:8765"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={acousticBusy !== null || !acousticPayload.trim()}
              onClick={() => void handleAcousticTransmit()}
              className="min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>{acousticBusy === 'tx' ? 'Transmitting...' : 'Transmit Sound'}</span>
            </button>
            <button
              type="button"
              disabled={acousticBusy !== null}
              onClick={() => void handleAcousticListen()}
              className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Mic className="w-3.5 h-3.5 text-emerald-600" />
              <span>{acousticBusy === 'rx' ? 'Listening (4.5s)...' : 'Listen via Mic'}</span>
            </button>
            <button
              type="button"
              disabled={!acousticPayload.trim()}
              onClick={handleDownloadAcousticWav}
              className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>WAV</span>
            </button>
            <input
              ref={acousticWavInputRef}
              type="file"
              accept=".wav,audio/wav,audio/*"
              onChange={(e) => void handleDecodeAcousticWavFile(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={acousticBusy !== null}
              onClick={() => acousticWavInputRef.current?.click()}
              className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Decode .WAV</span>
            </button>
          </div>

          {acousticStatus && (
            <div
              className={`px-3 py-2 rounded-lg border text-[11px] font-mono ${
                acousticStatus.ok
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                  : 'border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
              }`}
            >
              {acousticStatus.message}
            </div>
          )}
        </div>

        {/* Phoenix Swarm Daemon Card */}
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Phoenix Swarm v1.0 (powerstage-phoenix-swarm.mjs)</span>
              </div>
              <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                Zero npm deps
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Autonomous Termux/Workstation mesh daemon built from scratch: watches ADB attach events, auto-pivots from USB to Wi-Fi TCP (:5555) if a cable unplugs, captures Setup Wizard &amp; Accessibility posture, seals every operation into a tamper-evident SHA-256 chain ledger, and decodes Acoustic FSK WAV frames offline.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const targetRoom = (activeRoom || roomInput || 'PSLAB01')
                  .trim()
                  .toUpperCase();
                const armedEmbedded = plugAndFireRules
                  .filter((r) => r.enabled)
                  .map((r) => {
                    const sc = customScripts.find((s) => s.id === r.scriptId);
                    return {
                      name: r.name,
                      matchVendor: r.matchVendor,
                      matchSetupWizardOnly: r.matchSetupWizardOnly,
                      commands: sc ? extractRunnableCustomScriptLines(sc) : [],
                    };
                  })
                  .filter((r) => r.commands.length > 0);
                const content = generatePhoenixSwarmScript({
                  token: hostToken,
                  switchboardWsUrl,
                  roomCode: targetRoom,
                  wifiPivot: true,
                  autoRules: armedEmbedded,
                });
                downloadBlob(content, 'powerstage-phoenix-swarm.mjs', 'text/javascript');
                onSetScriptNotice(
                  `Downloaded powerstage-phoenix-swarm.mjs with ${armedEmbedded.length} embedded Plug-and-Fire rule${armedEmbedded.length === 1 ? '' : 's'}.`
                );
              }}
              className="min-h-[34px] px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Swarm (.mjs)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const targetRoom = (activeRoom || roomInput || 'PSLAB01')
                  .trim()
                  .toUpperCase();
                const cmd = `F=$(ls -t ~/powerstage-phoenix-swarm*.mjs ~/downloads/powerstage-phoenix-swarm*.mjs /sdcard/Download/powerstage-phoenix-swarm*.mjs 2>/dev/null | head -n1) && POWERSTAGE_BRIDGE_TOKEN="${hostToken}" node "$F" --wifi-pivot --self-adb --switchboard "${switchboardWsUrl}" --room "${targetRoom}"`;
                onCopy(cmd, 'phoenix_cmd');
              }}
              className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {copiedKey === 'phoenix_cmd' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>Copy Termux Launch</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2-SECOND ACOUSTIC + OPTICAL CAMERA LOCK-STEP PAIRING */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <QrCode className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>2-Second Sound + Camera Lock-Step Pairing</span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
              Confirms physical co-presence using both a 2-second sound burst and a live camera QR check before automatically connecting Switchboard.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={lockStepBusy}
              onClick={() => void handleBroadcastLockStep()}
              className="min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Broadcast 2s Sound + QR</span>
            </button>
            <button
              type="button"
              disabled={lockStepBusy}
              onClick={() => void handleStartLockStepReceiver()}
              className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <Camera className="w-3.5 h-3.5 text-emerald-600" />
              <span>Capture Sound + Camera</span>
            </button>
            {lockStepCameraActive && (
              <button
                type="button"
                onClick={stopLockStepCamera}
                className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <CameraOff className="w-3.5 h-3.5" />
                <span>Stop Cam</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-start">
          {/* Active QR Seal Display */}
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col items-center justify-center min-h-[170px] gap-2">
            {lockStepChallenge ? (
              <>
                <canvas ref={lockStepQrCanvasRef} className="rounded border border-slate-200" />
                <span className="font-mono text-[10px] text-slate-600 dark:text-slate-400">
                  Room {lockStepChallenge.roomCode} · Nonce {lockStepChallenge.nonce}
                </span>
              </>
            ) : (
              <span className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
                Tap "Broadcast 2s Sound + QR" on the initiating device to show the synchronized pairing seal.
              </span>
            )}
          </div>

          {/* Camera Live Preview */}
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col items-center justify-center min-h-[170px] gap-2">
            <video
              ref={lockStepVideoRef}
              muted
              playsInline
              className={`w-full max-h-[140px] rounded object-cover bg-slate-950 ${
                lockStepCameraActive ? 'block' : 'hidden'
              }`}
            />
            <canvas ref={lockStepScanCanvasRef} className="hidden" />
            {!lockStepCameraActive && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
                Tap "Capture Sound + Camera" on the second device to scan the QR seal while listening on mic.
              </span>
            )}
          </div>

          {/* Dual-Channel Verification & Connect */}
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
            <div>
              <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                Heard Sound Token
              </label>
              <input
                type="text"
                value={lockStepAcousticObserved}
                onChange={(e) => setLockStepAcousticObserved(e.target.value)}
                placeholder="LS1|PSLAB01|NONCE|EXP"
                className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                Scanned Camera Token
              </label>
              <input
                type="text"
                value={lockStepOpticalObserved}
                onChange={(e) => setLockStepOpticalObserved(e.target.value)}
                placeholder="LS1|PSLAB01|NONCE|EXP"
                className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="button"
              onClick={handleVerifyLockStepAndJoin}
              className="w-full min-h-[34px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Verify Lock-Step &amp; Join Room</span>
            </button>
          </div>
        </div>

        {lockStepStatus && (
          <div
            className={`px-3 py-2 rounded-lg border text-[11px] font-mono ${
              lockStepStatus.ok
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                : 'border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
            }`}
          >
            {lockStepStatus.message}
          </div>
        )}
      </div>
    </section>
  );
};
