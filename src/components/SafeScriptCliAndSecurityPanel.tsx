/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  Shield,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { generateAes256KeyHex } from '../utils/aes256GcmEnvelope';
import {
  HostUsbAdbDevice,
  loadSavedBridgeAesKey,
  sharedHostWsClient,
} from '../utils/hostWebSocketClient';

type SafeRole = 'viewer' | 'operator' | 'admin';

interface StoredPasscodeRecord {
  saltB64: string;
  hashB64: string;
}

const PASSCODE_STORAGE_KEY = 'powerstage_safe_cli_passcode_v1';

interface SafeScriptDef {
  id: string;
  title: string;
  plainSummary: string;
  minRole: SafeRole;
}

const SAFE_SCRIPTS_CATALOG: SafeScriptDef[] = [
  {
    id: 'health_summary',
    title: 'Computer + Phone Health Check',
    plainSummary: 'Checks available computer memory, Bench folder location, and attached phones.',
    minRole: 'viewer',
  },
  {
    id: 'adb_devices_list',
    title: 'List Plugged-In Phones',
    plainSummary: 'Shows every Android phone connected by USB or Wi-Fi and whether USB Debugging is approved.',
    minRole: 'viewer',
  },
  {
    id: 'net_interfaces',
    title: 'Show Wi-Fi & Network Addresses',
    plainSummary: 'Lists your computer IP addresses so phones on the same Wi-Fi know where to connect.',
    minRole: 'viewer',
  },
  {
    id: 'device_props',
    title: 'Read Phone Model & Setup Status',
    plainSummary: 'Safely reads manufacturer, model, Android version, and Setup Wizard completion flags.',
    minRole: 'viewer',
  },
  {
    id: 'restart_adb_server',
    title: 'Restart Phone Connection Driver (ADB)',
    plainSummary: 'Fixes stuck USB connections cleanly by restarting the background Android helper.',
    minRole: 'operator',
  },
  {
    id: 'enable_wireless_adb_5555',
    title: 'Turn On Wireless ADB (Port 5555)',
    plainSummary: 'Switches a USB-plugged phone into Wi-Fi control mode so you can unplug the cable.',
    minRole: 'operator',
  },
  {
    id: 'flush_dns_cache',
    title: 'Refresh Network Name Cache (Flush DNS)',
    plainSummary: 'Clears stale Wi-Fi/domain lookups on your computer.',
    minRole: 'operator',
  },
  {
    id: 'stage_flag_setup_complete',
    title: 'Complete Android Welcome Setup Flags',
    plainSummary: 'Marks setup complete on a staged phone without deleting any apps.',
    minRole: 'operator',
  },
  {
    id: 'dpm_set_testdpc_do',
    title: 'Set TestDPC as Device Owner',
    plainSummary: 'Grants enterprise Device Owner permissions to TestDPC on a freshly reset phone.',
    minRole: 'admin',
  },
  {
    id: 'reboot_target_device',
    title: 'Reboot Target Phone',
    plainSummary: 'Safely restarts the selected Android phone.',
    minRole: 'admin',
  },
];

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function base64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function derivePasscodeHashB64(passcode: string, saltBytes: Uint8Array): Promise<string> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passcode),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer.slice(saltBytes.byteOffset, saltBytes.byteOffset + saltBytes.byteLength) as ArrayBuffer,
      iterations: 120000,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return bytesToBase64(new Uint8Array(bits));
}

function loadPasscodeRecord(): StoredPasscodeRecord | null {
  try {
    const raw = localStorage.getItem(PASSCODE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.saltB64 && parsed?.hashB64) return parsed;
  } catch {
    // ignore
  }
  return null;
}

function getFriendlyScriptTip(stderr: string): string | null {
  const lower = stderr.toLowerCase();
  if (lower.includes('no devices') || lower.includes('device not found')) {
    return 'Tip: No Android phone was detected. Plug in the USB cable, unlock the phone screen, and tap "Allow USB debugging".';
  }
  if (lower.includes('unauthorized')) {
    return 'Tip: The phone sees the computer, but you still need to tap "Allow" on the popup prompt on the phone screen.';
  }
  if (lower.includes('not allowed to set the device owner') || lower.includes('already several users')) {
    return 'Tip: Device Owner setup requires zero personal Google accounts on the phone (best run right after factory reset).';
  }
  return null;
}

interface SafeScriptCliAndSecurityPanelProps {
  wsConnected: boolean;
  encryptionActive: boolean;
  devices: HostUsbAdbDevice[];
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

export const SafeScriptCliAndSecurityPanel: React.FC<SafeScriptCliAndSecurityPanelProps> = ({
  wsConnected,
  encryptionActive,
  devices,
  onLogTelemetry,
}) => {
  const [storedPasscode, setStoredPasscode] = useState<StoredPasscodeRecord | null>(() =>
    loadPasscodeRecord()
  );
  const [newPasscode, setNewPasscode] = useState<string>('');
  const [confirmPasscode, setConfirmPasscode] = useState<string>('');
  const [unlockPasscode, setUnlockPasscode] = useState<string>('');
  const [requestedRole, setRequestedRole] = useState<SafeRole>('operator');
  const [unlockedRole, setUnlockedRole] = useState<SafeRole | null>(null);
  const [unlockExpiresAt, setUnlockExpiresAt] = useState<number>(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [authError, setAuthError] = useState<string | null>(null);

  const [selectedSerial, setSelectedSerial] = useState<string>('');
  const [runningScriptId, setRunningScriptId] = useState<string | null>(null);
  const [scriptOutput, setScriptOutput] = useState<string | null>(null);
  const [scriptTip, setScriptTip] = useState<string | null>(null);

  // AES-256-GCM controls
  const [aesKeyHex, setAesKeyHex] = useState<string>(() => loadSavedBridgeAesKey());
  const [aesEnabled, setAesEnabled] = useState<boolean>(() => Boolean(loadSavedBridgeAesKey()));
  const [copiedAes, setCopiedAes] = useState<boolean>(false);

  useEffect(() => {
    if (devices.length > 0 && !selectedSerial) {
      setSelectedSerial(devices[0].serial);
    }
  }, [devices, selectedSerial]);

  useEffect(() => {
    if (!unlockedRole || !unlockExpiresAt) {
      setRemainingSeconds(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.floor((unlockExpiresAt - Date.now()) / 1000));
      setRemainingSeconds(rem);
      if (rem === 0) {
        setUnlockedRole(null);
        setUnlockExpiresAt(0);
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [unlockedRole, unlockExpiresAt]);

  const handleSetInitialPasscode = async () => {
    setAuthError(null);
    if (newPasscode.trim().length < 4) {
      setAuthError('Choose a passcode that is at least 4 characters long.');
      return;
    }
    if (newPasscode !== confirmPasscode) {
      setAuthError('The two passcodes do not match.');
      return;
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hashB64 = await derivePasscodeHashB64(newPasscode, salt);
    const rec: StoredPasscodeRecord = { saltB64: bytesToBase64(salt), hashB64 };
    localStorage.setItem(PASSCODE_STORAGE_KEY, JSON.stringify(rec));
    setStoredPasscode(rec);
    setNewPasscode('');
    setConfirmPasscode('');
    setUnlockedRole(requestedRole);
    setUnlockExpiresAt(Date.now() + 15 * 60 * 1000);
  };

  const handleUnlockSession = async () => {
    if (!storedPasscode) return;
    setAuthError(null);
    const hashB64 = await derivePasscodeHashB64(
      unlockPasscode,
      base64ToBytes(storedPasscode.saltB64)
    );
    if (hashB64 !== storedPasscode.hashB64) {
      setAuthError('Incorrect passcode. Please try again.');
      return;
    }
    setUnlockPasscode('');
    setUnlockedRole(requestedRole);
    setUnlockExpiresAt(Date.now() + 15 * 60 * 1000);
    onLogTelemetry?.('info', `Safe Script CLI unlocked as ${requestedRole} for 15 minutes.`);
  };

  const roleRank = (r: SafeRole | null) =>
    r === 'admin' ? 3 : r === 'operator' ? 2 : r === 'viewer' ? 1 : 0;

  const handleRunSafeScript = async (script: SafeScriptDef) => {
    if (!wsConnected) {
      setScriptOutput('Connect your Host WebSocket Companion on Tab 1 first.');
      setScriptTip(null);
      return;
    }
    if (!unlockedRole || roleRank(unlockedRole) < roleRank(script.minRole)) {
      setScriptOutput(`Locked: unlock this station as "${script.minRole}" (or higher) to run "${script.title}".`);
      setScriptTip(null);
      return;
    }
    setRunningScriptId(script.id);
    setScriptTip(null);
    try {
      const res = await sharedHostWsClient.runSafeScript(
        script.id,
        unlockedRole,
        selectedSerial || undefined
      );
      const text = [res.stdout.trim(), res.stderr.trim(), res.error].filter(Boolean).join('\n');
      setScriptOutput(text || (res.ok ? 'Done cleanly.' : 'Script failed.'));
      if (!res.ok) {
        setScriptTip(getFriendlyScriptTip(text));
      }
      onLogTelemetry?.(res.ok ? 'success' : 'warn', `Safe Script "${script.title}": ${res.ok ? 'OK' : 'Failed'}`);
    } finally {
      setRunningScriptId(null);
    }
  };

  const handleToggleAes = (nextEnabled: boolean, keyOverride?: string) => {
    const keyToUse = (keyOverride ?? aesKeyHex).trim();
    if (nextEnabled && !/^[0-9a-fA-F]{64}$/.test(keyToUse)) {
      const generated = generateAes256KeyHex();
      setAesKeyHex(generated);
      setAesEnabled(true);
      sharedHostWsClient.setEncryptionConfig(true, generated);
      onLogTelemetry?.('success', 'Generated AES-256-GCM key and turned on scrambled WebSocket mode.');
      return;
    }
    setAesEnabled(nextEnabled);
    sharedHostWsClient.setEncryptionConfig(nextEnabled, keyToUse);
    onLogTelemetry?.(
      'info',
      nextEnabled ? 'AES-256-GCM scrambling turned ON.' : 'AES-256-GCM scrambling turned OFF.'
    );
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* PASSCODE & ROLE LOCK */}
        <section className="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                15-Minute Session Permission Gate
              </div>
              <h2 className="text-base font-bold text-slate-900">
                Safe Script Passcode &amp; Role Lock
              </h2>
            </div>
            {unlockedRole ? (
              <button
                type="button"
                onClick={() => {
                  setUnlockedRole(null);
                  setUnlockExpiresAt(0);
                }}
                className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>
                  {unlockedRole.toUpperCase()} ({Math.floor(remainingSeconds / 60)}m {remainingSeconds % 60}s) · Lock
                </span>
              </button>
            ) : (
              <span className="px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                <span>Locked</span>
              </span>
            )}
          </div>

          {!storedPasscode ? (
            <div className="space-y-3 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Create your personal station passcode once. We scramble it right here in your browser (using PBKDF2-SHA256) so nobody can run sensitive actions like phone reboots without your code.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="password"
                  placeholder="Create passcode..."
                  value={newPasscode}
                  onChange={(e) => setNewPasscode(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                />
                <input
                  type="password"
                  placeholder="Confirm passcode..."
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                />
                <select
                  value={requestedRole}
                  onChange={(e) => setRequestedRole(e.target.value as SafeRole)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                >
                  <option value="viewer">Viewer (Read-Only)</option>
                  <option value="operator">Operator (Staging &amp; Wi-Fi)</option>
                  <option value="admin">Admin (Full Control)</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => void handleSetInitialPasscode()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
              >
                Save Passcode &amp; Unlock
              </button>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Pick the permission level you need (Viewer, Operator, or Admin) and enter your passcode to unlock approved scripts for 15 minutes.
              </p>
              <div className="flex flex-wrap gap-2">
                <select
                  value={requestedRole}
                  onChange={(e) => setRequestedRole(e.target.value as SafeRole)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                >
                  <option value="viewer">Viewer (Read-Only Checks)</option>
                  <option value="operator">Operator (Wi-Fi / ADB / Setup)</option>
                  <option value="admin">Admin (Device Owner &amp; Reboot)</option>
                </select>
                <input
                  type="password"
                  placeholder="Enter your passcode..."
                  value={unlockPasscode}
                  onChange={(e) => setUnlockPasscode(e.target.value)}
                  className="flex-1 min-w-40 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
                />
                <button
                  type="button"
                  onClick={() => void handleUnlockSession()}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Unlock</span>
                </button>
              </div>
            </div>
          )}

          {authError && (
            <div className="p-2.5 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800">
              {authError}
            </div>
          )}
        </section>

        {/* AES-256-GCM ENCRYPTION CONSOLE */}
        <section className="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                Anti-Replay Secret Scrambler
              </div>
              <h2 className="text-base font-bold text-slate-900">
                AES-256-GCM Encrypted WebSocket Channel
              </h2>
            </div>
            <span
              className={`px-3 py-1 rounded-xl text-xs font-semibold border flex items-center gap-1.5 ${
                encryptionActive || aesEnabled
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-slate-50 border-slate-200 text-slate-600'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{encryptionActive || aesEnabled ? 'Scrambling ON' : 'Standard WS'}</span>
            </span>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            Scrambles every message between your browser and your computer Host Bridge with a secret 256-bit key and 60-second anti-replay check so nobody else on shared Wi-Fi can read or replay commands.
          </p>

          <div className="flex gap-2 text-xs">
            <input
              type="text"
              placeholder="64-character secret key (click Generate for a new random key)..."
              value={aesKeyHex}
              onChange={(e) => setAesKeyHex(e.target.value)}
              className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
            />
            <button
              type="button"
              onClick={() => {
                const fresh = generateAes256KeyHex();
                setAesKeyHex(fresh);
                if (aesEnabled) handleToggleAes(true, fresh);
              }}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-800 flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Generate</span>
            </button>
            <button
              type="button"
              disabled={!aesKeyHex}
              onClick={() => {
                void navigator.clipboard.writeText(aesKeyHex);
                setCopiedAes(true);
                setTimeout(() => setCopiedAes(false), 1800);
              }}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 font-semibold flex items-center gap-1 cursor-pointer"
            >
              {copiedAes ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            <button
              type="button"
              onClick={() => handleToggleAes(!aesEnabled)}
              className={`px-4 py-2 rounded-xl font-semibold flex items-center gap-1.5 cursor-pointer ${
                aesEnabled
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-slate-900 hover:bg-slate-800 text-white'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              <span>{aesEnabled ? 'Turn OFF Scrambling' : 'Turn ON AES-256-GCM Scrambling'}</span>
            </button>
          </div>
        </section>
      </div>

      {/* APPROVED SAFE SCRIPTS LAUNCHPAD */}
      <section className="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Guided Safe Scripts (Pre-Approved Commands Only)
            </h3>
            <p className="text-xs text-slate-600">
              Every button runs a verified, safe script checked by your computer bridge — no risky free-form typing needed.
            </p>
          </div>
          <select
            value={selectedSerial}
            onChange={(e) => setSelectedSerial(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
          >
            {devices.length === 0 ? (
              <option value="">Default / First Attached Phone</option>
            ) : (
              devices.map((d) => (
                <option key={d.serial} value={d.serial}>
                  {d.serial} · {d.model || d.state}
                </option>
              ))
            )}
          </select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {SAFE_SCRIPTS_CATALOG.map((script) => {
            const allowed = roleRank(unlockedRole) >= roleRank(script.minRole);
            const isRunning = runningScriptId === script.id;
            return (
              <div
                key={script.id}
                className="p-4 rounded-2xl border border-slate-200 bg-slate-50 flex flex-col justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900">{script.title}</span>
                    <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 font-mono text-[10px] uppercase text-slate-600">
                      {script.minRole}
                    </span>
                  </div>
                  <p className="text-slate-600 leading-relaxed">{script.plainSummary}</p>
                </div>

                <button
                  type="button"
                  disabled={!allowed || isRunning}
                  onClick={() => void handleRunSafeScript(script)}
                  className={`px-3 py-2 rounded-xl font-semibold flex items-center justify-center gap-1.5 ${
                    allowed
                      ? 'bg-slate-900 hover:bg-slate-800 text-white cursor-pointer'
                      : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                  }`}
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>
                    {isRunning ? 'Running...' : allowed ? 'Run Script' : `Unlock as ${script.minRole}`}
                  </span>
                </button>
              </div>
            );
          })}
        </div>

        {scriptOutput && (
          <div className="space-y-2 pt-2">
            {scriptTip && (
              <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-950 font-medium">
                {scriptTip}
              </div>
            )}
            <pre className="p-4 rounded-2xl bg-slate-950 text-slate-100 font-mono text-xs whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
              {scriptOutput}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
};
