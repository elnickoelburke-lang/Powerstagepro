/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import {
  Car,
  ShieldCheck,
  AlertTriangle,
  Ban,
  Usb,
  Search,
  KeyRound,
  CheckCircle2,
} from 'lucide-react';
import { WebSerialPortBridge } from '../utils/webSerialManager';
import {
  decodeAndValidateVin,
  parseElm327Dtcs,
  OEM_TRANSPONDER_REFERENCES,
  type VinDecodeResult,
} from '../utils/automotiveDiagnosticsUtils';

interface AutelKm100xWorkbenchProps {
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

export const AutelKm100xWorkbench: React.FC<AutelKm100xWorkbenchProps> = ({
  onLogTelemetry,
}) => {
  const obdBridgeRef = useRef<WebSerialPortBridge>(new WebSerialPortBridge());
  const [roeConfirmed, setRoeConfirmed] = useState(false);
  const [workOrderRef, setWorkOrderRef] = useState('');
  const [vspCredentialId, setVspCredentialId] = useState('');

  // VIN Decoder state
  const [vinInput, setVinInput] = useState('1FA6P8CF5H5200001');
  const [vinResult, setVinResult] = useState<VinDecodeResult>(() =>
    decodeAndValidateVin('1FA6P8CF5H5200001')
  );

  // WebSerial ELM327 / OBD-II state
  const [obdConnected, setObdConnected] = useState(false);
  const [obdBusy, setObdBusy] = useState(false);
  const [obdLog, setObdLog] = useState('');
  const [obdNotice, setObdNotice] = useState('');
  const [parsedDtcs, setParsedDtcs] = useState<string[]>([]);

  // Transponder Filter
  const [rfFilter, setRfFilter] = useState('');

  useEffect(() => {
    const bridge = obdBridgeRef.current;
    const unsubData = bridge.onData((_bytes, text) => {
      setObdLog((prev) => {
        const next = (prev + text).slice(-10000);
        const foundDtcs = parseElm327Dtcs(next);
        if (foundDtcs.length > 0) setParsedDtcs(foundDtcs);
        return next;
      });
    });
    const unsubStatus = bridge.onStatus((status, details) => {
      setObdConnected(status === 'connected');
      if (details) setObdNotice(details);
    });
    return () => {
      unsubData();
      unsubStatus();
      void bridge.disconnect();
    };
  }, []);

  const canUnlockHardware = roeConfirmed && workOrderRef.trim().length >= 3;

  const handleConnectObd = async () => {
    if (!canUnlockHardware) return;
    setObdBusy(true);
    setObdNotice('');
    try {
      const res = await obdBridgeRef.current.requestAndOpenPort(38400, true);
      if (!res.success) {
        setObdNotice(res.error || 'Serial port selection cancelled or unavailable in this browser.');
        return;
      }
      setObdConnected(true);
      setObdNotice(`OBD-II / ELM327 Serial Bridge active (Work Order: ${workOrderRef.trim()}).`);
      onLogTelemetry?.(
        'success',
        `Opened authorized OBD-II diagnostic port for WO ${workOrderRef.trim()}`,
        'ELM327 38400bps'
      );
    } finally {
      setObdBusy(false);
    }
  };

  const sendObdQuery = async (cmd: string, label: string) => {
    if (!obdBridgeRef.current.isConnected()) {
      setObdNotice('Connect a physical ELM327 / OBD-II WebSerial adapter first.');
      return;
    }
    setObdBusy(true);
    await obdBridgeRef.current.write(`${cmd}\r`);
    await new Promise((r) => setTimeout(r, 500));
    setObdBusy(false);
    onLogTelemetry?.('action', `Sent read-only SAE J1979 query: ${label}`, cmd);
  };

  const filteredSpecs = OEM_TRANSPONDER_REFERENCES.filter((item) => {
    const q = rfFilter.trim().toLowerCase();
    if (!q) return true;
    return (
      item.oemGroup.toLowerCase().includes(q) ||
      item.frequencyMhz.toLowerCase().includes(q) ||
      item.transponderFamily.toLowerCase().includes(q) ||
      item.fccExample.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {/* Header & NASTF VSP Locksmith Compliance Gate */}
      <div className="p-6 rounded-2xl border border-slate-200 bg-white text-slate-900 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-5">
          <div className="flex items-start gap-3">
            <div className="p-3 rounded-2xl bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0">
              <Car className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold tracking-tight">
                Autel KM100X Authorized Locksmith &amp; OBD-II Diagnostics
              </h2>
              <p className="text-xs text-slate-600 mt-0.5 max-w-2xl">
                Compliant automotive fleet service workbench: NASTF VSP work-order gate, ISO 3779
                17-character VIN verification, SAE J1979 read-only ELM327 OBD-II diagnostics, and OEM
                FCC/transponder frequency reference.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap">
            <span>NASTF VSP Gate</span>
            <span aria-hidden="true">·</span>
            <span>SAE J1979 Read-Only</span>
            <span aria-hidden="true">·</span>
            <span>Zero Immobilizer Circumvention</span>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
          <div className="flex items-start gap-2.5 text-xs text-slate-700">
            <Ban className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-slate-900">Strictly Blocked Automotive Vectors:</span>{' '}
              Immobilizer PIN/CS secret extraction, All-Keys-Lost circumvention vectors, and rolling-code
              fob cloning are blocked. Replacement key programming must run through OEM dealer/NASTF
              SDRM portals with verified vehicle ownership.
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Authorized Work Order / Service Ticket *
              </label>
              <input
                type="text"
                value={workOrderRef}
                onChange={(e) => setWorkOrderRef(e.target.value)}
                placeholder="e.g. WO-2026-4418"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                NASTF VSP / Locksmith License ID (Optional)
              </label>
              <input
                type="text"
                value={vspCredentialId}
                onChange={(e) => setVspCredentialId(e.target.value)}
                placeholder="e.g. VSP-US-88412"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-mono"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-800 cursor-pointer select-none pt-1">
            <input
              type="checkbox"
              checked={roeConfirmed}
              onChange={(e) => setRoeConfirmed(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            <span>
              I attest that the vehicle owner has provided documented authorization and proof of
              ownership for diagnostic inspection.
            </span>
          </label>
        </div>
      </div>

      {/* Section 1: ISO 3779 VIN Decoder & Check-Digit Verifier */}
      <div className="p-6 rounded-2xl border border-slate-200 bg-white space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              01. ISO 3779 VIN Decoder &amp; Position-9 Check Digit Verifier
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Validates 17-character structure, prohibited I/O/Q letters, WMI region, model year, and check digit.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            maxLength={17}
            value={vinInput}
            onChange={(e) => {
              setVinInput(e.target.value);
              setVinResult(decodeAndValidateVin(e.target.value));
            }}
            placeholder="Enter 17-character VIN"
            className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-mono uppercase tracking-wider text-slate-900"
          />
          <button
            type="button"
            onClick={() => setVinResult(decodeAndValidateVin(vinInput))}
            className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer whitespace-nowrap shrink-0"
          >
            Decode VIN
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
            <div className="text-[11px] text-slate-500">Check Digit (Pos 9)</div>
            <div className={`text-xs font-mono font-bold mt-0.5 ${vinResult.checkDigitValid ? 'text-emerald-700' : 'text-amber-700'}`}>
              {vinResult.checkDigitValid ? `VALID (${vinResult.actualCheckDigit})` : `Expected ${vinResult.expectedCheckDigit}`}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
            <div className="text-[11px] text-slate-500">WMI Region</div>
            <div className="text-xs font-semibold text-slate-900 mt-0.5">{vinResult.region}</div>
          </div>
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
            <div className="text-[11px] text-slate-500">Manufacturer</div>
            <div className="text-xs font-semibold text-slate-900 mt-0.5 truncate" title={vinResult.manufacturerGuess}>
              {vinResult.manufacturerGuess}
            </div>
          </div>
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
            <div className="text-[11px] text-slate-500">Model Year (Pos 10)</div>
            <div className="text-xs font-mono font-bold text-slate-900 mt-0.5 tabular-nums">{vinResult.modelYear}</div>
          </div>
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
            <div className="text-[11px] text-slate-500">Plant / Sequence</div>
            <div className="text-xs font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
              {vinResult.plantCode} · {vinResult.serialSequence}
            </div>
          </div>
        </div>

        {vinResult.errors.length > 0 && (
          <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900 space-y-1">
            {vinResult.errors.map((err, i) => (
              <div key={i} className="flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{err}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Section 2: Read-Only WebSerial ELM327 / OBD-II Bridge */}
      <div className="p-6 rounded-2xl border border-slate-200 bg-white space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              02. Live WebSerial ELM327 / OBD-II Read-Only Diagnostics
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Connect a standard USB ELM327 adapter to read vehicle battery voltage, Mode 09 VIN, and Mode 03 DTC trouble codes.
            </p>
          </div>
          {!obdConnected ? (
            <button
              type="button"
              disabled={!canUnlockHardware || obdBusy}
              onClick={() => void handleConnectObd()}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>Connect OBD-II Serial</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void obdBridgeRef.current.disconnect()}
              className="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              Disconnect OBD-II
            </button>
          )}
        </div>

        {!canUnlockHardware && (
          <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-800">
            Enter an authorized Work Order ID and confirm the vehicle ownership attestation above to connect OBD-II hardware.
          </div>
        )}

        {obdNotice && (
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-700">
            {obdNotice}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {[
            { cmd: 'ATZ', label: 'ATZ (Reset Adapter)' },
            { cmd: 'ATI', label: 'ATI (Firmware ID)' },
            { cmd: 'ATRV', label: 'ATRV (Battery Voltage)' },
            { cmd: '0902', label: 'Mode 09 (Read VIN)' },
            { cmd: '03', label: 'Mode 03 (Read DTCs)' },
            { cmd: '010C', label: 'Mode 01 (Engine RPM)' },
          ].map((btn) => (
            <button
              key={btn.cmd}
              type="button"
              disabled={!obdConnected || obdBusy}
              onClick={() => void sendObdQuery(btn.cmd, btn.label)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-mono text-slate-800 cursor-pointer whitespace-nowrap"
            >
              {btn.label}
            </button>
          ))}
        </div>

        {parsedDtcs.length > 0 && (
          <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900 flex flex-wrap items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-amber-700 shrink-0" />
            <span className="font-semibold">Decoded DTCs:</span>
            <span className="font-mono font-bold">{parsedDtcs.join(' · ')}</span>
          </div>
        )}

        <pre className="p-4 rounded-xl border border-slate-200 bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto min-h-[120px] max-h-[240px]">
          {obdLog || '// Awaiting physical ELM327 / OBD-II WebSerial telemetry...'}
        </pre>
      </div>

      {/* Section 3: OEM Key Fob & Transponder Frequency Reference */}
      <div className="p-6 rounded-2xl border border-slate-200 bg-white space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-slate-600" />
              <span>03. Authorized OEM Key Fob &amp; Transponder Frequency Catalog</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Parts-counter verification matrix for matching FCC IDs, ISM frequencies, and OEM transponder chips.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={rfFilter}
              onChange={(e) => setRfFilter(e.target.value)}
              placeholder="Search OEM, MHz, FCC ID..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 pr-4 font-semibold">OEM Platform</th>
                <th className="py-2.5 pr-4 font-semibold">RF Band</th>
                <th className="py-2.5 pr-4 font-semibold">Modulation</th>
                <th className="py-2.5 pr-4 font-semibold">Transponder Family</th>
                <th className="py-2.5 pr-4 font-semibold">FCC ID Example</th>
                <th className="py-2.5 font-semibold">Service Guidance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredSpecs.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50">
                  <td className="py-3 pr-4 font-semibold text-slate-900 whitespace-nowrap">{row.oemGroup}</td>
                  <td className="py-3 pr-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">{row.frequencyMhz}</td>
                  <td className="py-3 pr-4 font-mono text-slate-700">{row.modulation}</td>
                  <td className="py-3 pr-4 text-slate-800">{row.transponderFamily}</td>
                  <td className="py-3 pr-4 font-mono text-slate-700 whitespace-nowrap">{row.fccExample}</td>
                  <td className="py-3 text-slate-600">{row.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
