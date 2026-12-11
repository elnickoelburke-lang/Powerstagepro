/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import {
  Radio,
  Usb,
  ShieldCheck,
  FileCode,
  Download,
  Copy,
  Check,
  AlertTriangle,
  Ban,
  Terminal,
  Nfc,
  Wifi,
} from 'lucide-react';
import { WebSerialPortBridge } from '../utils/webSerialManager';
import {
  parseFlipperDeviceInfo,
  inspectFlipperSubFile,
  buildFlipperIrTestFile,
  buildFlipperNfcUriFile,
  validateDuckyScriptForLabQa,
  type FlipperDeviceInfo,
  type SubGhzInspectionResult,
  type DuckyValidationResult,
} from '../utils/flipperZeroUtils';
import { downloadBlob } from '../utils/stagingRecipeExporter';

interface FlipperZeroWorkbenchProps {
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

const SAMPLE_SUB_CONTENT = `Filetype: Flipper SubGhz Key File
Version: 1
Frequency: 433920000
Preset: FuriHalSubGhzPresetOok650Async
Protocol: Princeton
Bit: 24
Key: 00 00 00 00 00 5A A5 01`;

const SAMPLE_DUCKY_QA = `REM PowerStage Authorized Lab QA Check
DELAY 500
STRING PowerStage_Lab_QA_Verified
ENTER`;

export const FlipperZeroWorkbench: React.FC<FlipperZeroWorkbenchProps> = ({
  onLogTelemetry,
}) => {
  const bridgeRef = useRef<WebSerialPortBridge>(new WebSerialPortBridge());
  const [roeConfirmed, setRoeConfirmed] = useState(false);
  const [activeTool, setActiveTool] = useState<'serial_cli' | 'subghz' | 'ir_nfc' | 'badusb_qa'>('serial_cli');

  // WebSerial Flipper CLI state
  const [serialConnected, setSerialConnected] = useState(false);
  const [serialBusy, setSerialBusy] = useState(false);
  const [serialStatusMsg, setSerialStatusMsg] = useState<string>('');
  const [cliOutput, setCliOutput] = useState<string>('');
  const [customCliCmd, setCustomCliCmd] = useState<string>('device_info');
  const [deviceInfo, setDeviceInfo] = useState<FlipperDeviceInfo | null>(null);

  // .sub Sub-GHz Inspector state
  const [subInput, setSubInput] = useState<string>(SAMPLE_SUB_CONTENT);
  const [subResult, setSubResult] = useState<SubGhzInspectionResult | null>(() =>
    inspectFlipperSubFile(SAMPLE_SUB_CONTENT)
  );

  // .ir & .nfc Builder state
  const [irName, setIrName] = useState('Monitor_Power_Test');
  const [irProtocol, setIrProtocol] = useState<'NEC' | 'NECext' | 'Samsung32' | 'SIRC'>('NEC');
  const [irAddress, setIrAddress] = useState('04 00 00 00');
  const [irCommand, setIrCommand] = useState('08 00 00 00');
  const [nfcLabel, setNfcLabel] = useState('Bench_01_Intake');
  const [nfcUrl, setNfcUrl] = useState('https://example.org/warehouse/intake');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // DuckyScript Lab QA Validator state
  const [duckyInput, setDuckyInput] = useState<string>(SAMPLE_DUCKY_QA);
  const [duckyResult, setDuckyResult] = useState<DuckyValidationResult>(() =>
    validateDuckyScriptForLabQa(SAMPLE_DUCKY_QA)
  );

  useEffect(() => {
    const bridge = bridgeRef.current;
    const unsubData = bridge.onData((_bytes, text) => {
      setCliOutput((prev) => (prev + text).slice(-12000));
    });
    const unsubStatus = bridge.onStatus((status, details) => {
      setSerialConnected(status === 'connected');
      if (details) setSerialStatusMsg(details);
    });
    return () => {
      unsubData();
      unsubStatus();
      void bridge.disconnect();
    };
  }, []);

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleConnectFlipperSerial = async () => {
    if (!roeConfirmed) return;
    setSerialBusy(true);
    setSerialStatusMsg('');
    try {
      const res = await bridgeRef.current.requestAndOpenPort(230400, true);
      if (!res.success) {
        setSerialStatusMsg(
          res.error || 'Serial selection cancelled or WebSerial unsupported (use Chrome/Edge).'
        );
        return;
      }
      setSerialConnected(true);
      setSerialStatusMsg('Flipper Zero USB CDC Serial CLI connected @ 230400 bps.');
      onLogTelemetry?.('success', 'Connected Flipper Zero WebSerial CLI', 'VID=0483 PID=5740');
    } finally {
      setSerialBusy(false);
    }
  };

  const handleDisconnectFlipper = async () => {
    await bridgeRef.current.disconnect();
    setSerialConnected(false);
    setSerialStatusMsg('Flipper Zero serial session closed.');
  };

  const runReadOnlyCliCommand = async (cmd: string) => {
    const clean = cmd.trim();
    if (!clean) return;
    // Block unsafe RF jamming/tx flooding or destructive storage formats via quick guard
    if (/\b(subghz\s+tx|rf\s+jam|storage\s+format|badusb)\b/i.test(clean)) {
      setSerialStatusMsg(
        'Blocked command: Raw RF TX, storage formatting, and BadUSB execution are disabled in read-only Lab CLI.'
      );
      return;
    }
    if (!bridgeRef.current.isConnected()) {
      setSerialStatusMsg('Connect Flipper Zero over WebSerial first.');
      return;
    }
    setSerialBusy(true);
    setCliOutput('');
    await bridgeRef.current.write(`${clean}\r\n`);
    await new Promise((r) => setTimeout(r, 650));
    setSerialBusy(false);
    if (clean === 'device_info') {
      setCliOutput((latest) => {
        setDeviceInfo(parseFlipperDeviceInfo(latest));
        return latest;
      });
    }
    onLogTelemetry?.('action', `Executed Flipper CLI: ${clean}`, clean);
  };

  const irPreview = buildFlipperIrTestFile({
    buttonName: irName,
    protocol: irProtocol,
    addressHex: irAddress,
    commandHex: irCommand,
  });

  const nfcPreview = buildFlipperNfcUriFile({
    label: nfcLabel,
    url: nfcUrl,
  });

  return (
    <div className="space-y-6">
      {/* Header & Authorized Scope Policy */}
      <div className="p-6 rounded-2xl border border-slate-200 bg-white text-slate-900">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-5">
          <div className="flex items-start gap-3">
            <div className="p-3 rounded-2xl bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
              <Radio className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold tracking-tight">
                Flipper Zero Authorized Hardware &amp; RF Lab
              </h2>
              <p className="text-xs text-slate-600 mt-0.5 max-w-2xl">
                Read-only WebSerial USB CDC CLI diagnostics (STM32 VID <span className="font-mono">0x0483</span>),
                ISM band compliance <span className="font-mono">.sub</span> file inspector, lab{' '}
                <span className="font-mono">.ir</span> / <span className="font-mono">.nfc</span> staging builders, and
                DuckyScript QA safety scanner.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>WebSerial CLI</span>
            <span aria-hidden="true">·</span>
            <span>ISM Band Audit</span>
            <span aria-hidden="true">·</span>
            <span>Zero RF Replay / Cracking</span>
          </div>
        </div>

        {/* Strict Safety Gate */}
        <div className="mt-5 p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
          <div className="flex items-start gap-2.5 text-xs text-slate-700">
            <Ban className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-slate-900">Blocked Capabilities:</span>{' '}
              Rolling-code keyfob cloning, Sub-GHz jamming, MIFARE Classic key cracking, and
              unattended credential-harvesting HID scripts are strictly excluded.
            </div>
          </div>
          <label className="flex items-center gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={roeConfirmed}
              onChange={(e) => setRoeConfirmed(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            <span>
              I confirm this Flipper Zero belongs to my authorized hardware lab and will only be used
              for compliant diagnostics and QA testing.
            </span>
          </label>
        </div>

        {/* Sub-tool Navigation */}
        <div className="mt-5 flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl w-fit">
          {(
            [
              { id: 'serial_cli', label: 'WebSerial CLI', icon: Terminal },
              { id: 'subghz', label: '.sub ISM Inspector', icon: Wifi },
              { id: 'ir_nfc', label: '.ir & .nfc Builders', icon: Nfc },
              { id: 'badusb_qa', label: 'DuckyScript QA Guard', icon: FileCode },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTool === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTool(t.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Panel 1: WebSerial CLI */}
      {activeTool === 'serial_cli' && (
        <div className="p-6 rounded-2xl border border-slate-200 bg-white space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                01. Flipper Zero USB CDC Serial Console
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Connect over WebSerial (VID <span className="font-mono">0x0483</span> PID{' '}
                <span className="font-mono">0x5740</span> @ 230400 bps) to query read-only device &amp; power telemetry.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!serialConnected ? (
                <button
                  type="button"
                  disabled={!roeConfirmed || serialBusy}
                  onClick={() => void handleConnectFlipperSerial()}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Usb className="w-3.5 h-3.5" />
                  <span>Connect Flipper USB</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleDisconnectFlipper()}
                  className="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Disconnect Serial
                </button>
              )}
            </div>
          </div>

          {!roeConfirmed && (
            <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Confirm the authorized lab scope checkbox above to unlock WebSerial device attachment.</span>
            </div>
          )}

          {serialStatusMsg && (
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700 font-mono">
              {serialStatusMsg}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {[
              { label: 'device_info', cmd: 'device_info' },
              { label: 'info power', cmd: 'info power' },
              { label: 'uptime', cmd: 'uptime' },
              { label: 'free (heap)', cmd: 'free' },
              { label: 'storage list /ext', cmd: 'storage list /ext' },
            ].map((q) => (
              <button
                key={q.cmd}
                type="button"
                disabled={!serialConnected || serialBusy}
                onClick={() => void runReadOnlyCliCommand(q.cmd)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-mono text-slate-800 cursor-pointer whitespace-nowrap"
              >
                {q.label}
              </button>
            ))}
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={customCliCmd}
              onChange={(e) => setCustomCliCmd(e.target.value)}
              placeholder="Read-only Flipper CLI command (e.g. device_info)"
              className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-900"
            />
            <button
              type="button"
              disabled={!serialConnected || serialBusy}
              onClick={() => void runReadOnlyCliCommand(customCliCmd)}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              Send Command
            </button>
          </div>

          {deviceInfo && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                <div className="text-[11px] text-slate-500">Hardware Name</div>
                <div className="text-xs font-mono font-bold text-slate-900 mt-0.5">{deviceInfo.hardwareName}</div>
              </div>
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                <div className="text-[11px] text-slate-500">Firmware Origin</div>
                <div className="text-xs font-mono font-bold text-slate-900 mt-0.5">{deviceInfo.firmwareOrigin}</div>
              </div>
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                <div className="text-[11px] text-slate-500">Firmware Version</div>
                <div className="text-xs font-mono font-bold text-slate-900 mt-0.5 tabular-nums">{deviceInfo.firmwareVersion}</div>
              </div>
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                <div className="text-[11px] text-slate-500">Radio Stack</div>
                <div className="text-xs font-mono font-bold text-slate-900 mt-0.5 tabular-nums">{deviceInfo.radioStackVersion}</div>
              </div>
            </div>
          )}

          <pre className="p-4 rounded-xl border border-slate-200 bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto min-h-[140px] max-h-[280px]">
            {cliOutput || '// Awaiting Flipper Zero serial connection & read-only CLI telemetry...'}
          </pre>
        </div>
      )}

      {/* Panel 2: .sub ISM Band Inspector */}
      {activeTool === 'subghz' && (
        <div className="p-6 rounded-2xl border border-slate-200 bg-white space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                02. Sub-GHz (.sub) Metadata &amp; ISM Band Regulatory Inspector
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Inspects <span className="font-mono">.sub</span> headers for ITU/FCC/ETSI frequency compliance without RF transmission.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSubResult(inspectFlipperSubFile(subInput))}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              Inspect .sub Header
            </button>
          </div>

          <textarea
            value={subInput}
            onChange={(e) => {
              setSubInput(e.target.value);
              setSubResult(inspectFlipperSubFile(e.target.value));
            }}
            rows={7}
            className="w-full p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-900"
          />

          {subResult && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[11px] text-slate-500">Center Frequency</div>
                  <div className="text-sm font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                    {subResult.frequencyMhz}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[11px] text-slate-500">Regulatory Band</div>
                  <div className="text-xs font-semibold text-slate-900 mt-0.5">{subResult.regulatoryBand}</div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[11px] text-slate-500">Modulation Preset</div>
                  <div className="text-xs font-mono text-slate-800 mt-0.5 truncate" title={subResult.preset}>
                    {subResult.preset}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                  <div className="text-[11px] text-slate-500">Protocol</div>
                  <div className="text-xs font-mono font-semibold text-slate-900 mt-0.5">{subResult.protocol}</div>
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">Regional Spectrum Guidance:</span>{' '}
                {subResult.txAllowedRegionNote}
              </div>
              {subResult.warnings.length > 0 && (
                <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900 space-y-1">
                  {subResult.warnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Panel 3: .ir & .nfc Builders */}
      {activeTool === 'ir_nfc' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-6 rounded-2xl border border-slate-200 bg-white space-y-4">
            <h3 className="text-base font-bold text-slate-900">
              03. Infrared (.ir) Bench Display Test Signal Builder
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Button Name</label>
                <input
                  type="text"
                  value={irName}
                  onChange={(e) => setIrName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">IR Protocol</label>
                <select
                  value={irProtocol}
                  onChange={(e) => setIrProtocol(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono"
                >
                  <option value="NEC">NEC</option>
                  <option value="NECext">NECext</option>
                  <option value="Samsung32">Samsung32</option>
                  <option value="SIRC">SIRC</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Address Hex</label>
                <input
                  type="text"
                  value={irAddress}
                  onChange={(e) => setIrAddress(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Command Hex</label>
                <input
                  type="text"
                  value={irCommand}
                  onChange={(e) => setIrCommand(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono"
                />
              </div>
            </div>
            <pre className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-800 overflow-x-auto">
              {irPreview}
            </pre>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => downloadBlob(irPreview, `${irName || 'bench_test'}.ir`, 'text/plain;charset=utf-8')}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .ir</span>
              </button>
              <button
                type="button"
                onClick={() => handleCopy(irPreview, 'ir')}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {copiedKey === 'ir' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copy</span>
              </button>
            </div>
          </div>

          <div className="p-6 rounded-2xl border border-slate-200 bg-white space-y-4">
            <h3 className="text-base font-bold text-slate-900">
              04. NFC (.nfc) Public NDEF Staging Tag Formatter
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Bench Tag Label</label>
                <input
                  type="text"
                  value={nfcLabel}
                  onChange={(e) => setNfcLabel(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Staging Portal / APK URL</label>
                <input
                  type="url"
                  value={nfcUrl}
                  onChange={(e) => setNfcUrl(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono"
                />
              </div>
            </div>
            <pre className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-800 overflow-x-auto">
              {nfcPreview}
            </pre>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => downloadBlob(nfcPreview, `${nfcLabel || 'staging_tag'}.nfc`, 'text/plain;charset=utf-8')}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .nfc</span>
              </button>
              <button
                type="button"
                onClick={() => handleCopy(nfcPreview, 'nfc')}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {copiedKey === 'nfc' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copy</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Panel 4: DuckyScript Lab QA Safety Validator */}
      {activeTool === 'badusb_qa' && (
        <div className="p-6 rounded-2xl border border-slate-200 bg-white space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                05. DuckyScript Authorized Lab QA Safety Validator
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Validates HID keyboard automation scripts for QA test benches and blocks remote downloaders, reverse shells, and credential harvesting.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDuckyResult(validateDuckyScriptForLabQa(duckyInput))}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              Validate Script
            </button>
          </div>

          <textarea
            value={duckyInput}
            onChange={(e) => {
              setDuckyInput(e.target.value);
              setDuckyResult(validateDuckyScriptForLabQa(e.target.value));
            }}
            rows={6}
            className="w-full p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-900"
          />

          <div
            className={`p-4 rounded-xl border text-xs flex items-start gap-2.5 ${
              duckyResult.safeForLabQa
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-rose-200 bg-rose-50 text-rose-900'
            }`}
          >
            {duckyResult.safeForLabQa ? (
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <Ban className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              <div className="font-bold">
                {duckyResult.safeForLabQa ? 'QA Safe — Verified' : 'Policy Violation — Blocked'} ·{' '}
                <span className="font-mono tabular-nums">{duckyResult.lineCount} lines</span>
              </div>
              <div>{duckyResult.summary}</div>
              {duckyResult.blockedFindings.map((f, i) => (
                <div key={i} className="font-mono text-[11px] pt-1">
                  Line {f.line}: {f.rule} ({f.snippet})
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
