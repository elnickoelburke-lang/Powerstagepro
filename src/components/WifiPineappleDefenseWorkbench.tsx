/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Wifi,
  ShieldCheck,
  AlertTriangle,
  Ban,
  Usb,
  Upload,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';
import {
  parseAndAnalyzeWlanSurvey,
  SAMPLE_AUTHORIZED_WLAN_SURVEY,
  type WlanDefenseReport,
} from '../utils/wlanDefenseAnalyzer';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface WifiPineappleDefenseWorkbenchProps {
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

export const WifiPineappleDefenseWorkbench: React.FC<WifiPineappleDefenseWorkbenchProps> = ({
  onLogTelemetry,
}) => {
  const [roeConfirmed, setRoeConfirmed] = useState(false);
  const [surveyInput, setSurveyInput] = useState('');
  const [surveyError, setSurveyError] = useState('');
  const [report, setReport] = useState<WlanDefenseReport | null>(null);

  // Live Handset WLAN Posture Audit
  const [handsetAuditBusy, setHandsetAuditBusy] = useState(false);
  const [handsetAuditRows, setHandsetAuditRows] = useState<
    Array<{ check: string; command: string; output: string; status: 'pass' | 'warn' }>
  >([]);

  const handleAnalyzeSurvey = (textToParse?: string) => {
    const raw = textToParse ?? surveyInput;
    setSurveyError('');
    try {
      const parsed = parseAndAnalyzeWlanSurvey(raw);
      if (parsed.observations.length === 0) {
        setSurveyError('No AP records detected. Paste JSON array or CSV (ssid,bssid,channel,encryption,pmf,rssi,vendor).');
        setReport(null);
        return;
      }
      setReport(parsed);
      onLogTelemetry?.(
        parsed.criticalCount > 0 ? 'warn' : 'success',
        `WLAN defense triage analyzed ${parsed.observations.length} APs (${parsed.criticalCount} critical rogue-AP findings)`
      );
    } catch (err: any) {
      setSurveyError(err?.message || 'Unable to parse WLAN survey JSON/CSV.');
      setReport(null);
    }
  };

  const handleRunHandsetWlanAudit = async () => {
    if (!roeConfirmed) return;
    setHandsetAuditBusy(true);
    try {
      const probes = [
        {
          check: 'Active Wi-Fi SSID & Link Security',
          command: 'dumpsys wifi | grep -E "mWifiInfo|SSID|SecurityMode|RandomizedMac" | head -n 12',
        },
        {
          check: 'Background Wi-Fi Scanning & Open Network Notify',
          command: 'echo "SCAN_ALWAYS=$(settings get global wifi_scan_always_enabled) OPEN_NOTIFY=$(settings get global wifi_networks_available_notification_on)"',
        },
        {
          check: 'Private DNS (DNS-over-TLS) & Proxy Hygiene',
          command: 'echo "DNS_MODE=$(settings get global private_dns_mode) DNS_HOST=$(settings get global private_dns_specifier) PROXY=$(settings get global http_proxy)"',
        },
      ];

      const rows: Array<{ check: string; command: string; output: string; status: 'pass' | 'warn' }> = [];
      for (const p of probes) {
        const res = await executeLiveAdbShell(p.command);
        if (!res.ok) {
          rows.push({
            check: p.check,
            command: p.command,
            output: res.error || 'Connect an authorized Android device over WebUSB ADB or Host Bridge.',
            status: 'warn',
          });
          if (res.transport === 'HARDWARE_REQUIRED') break;
        } else {
          const out = res.stdout.trim() || '(empty)';
          const isWarn = /OPEN_NOTIFY=1|DNS_MODE=off|SecurityMode=OPEN/i.test(out);
          rows.push({
            check: p.check,
            command: p.command,
            output: out,
            status: isWarn ? 'warn' : 'pass',
          });
        }
      }
      setHandsetAuditRows(rows);
      onLogTelemetry?.('success', `Executed ${rows.length}-point handset WLAN defense posture check`);
    } finally {
      setHandsetAuditBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Ethical Blue-Team Scope */}
      <div className="p-6 rounded-2xl border border-slate-200 bg-white text-slate-900 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-5">
          <div className="flex items-start gap-3">
            <div className="p-3 rounded-2xl bg-cyan-50 text-cyan-700 border border-cyan-200 shrink-0">
              <Wifi className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold tracking-tight">
                WiFi Pineapple Defense &amp; Authorized WLAN Audit Lab
              </h2>
              <p className="text-xs text-slate-600 mt-0.5 max-w-2xl">
                Blue-team wireless posture workbench: analyze authorized WLAN recon exports for
                Evil-Twin SSID impersonation, encryption downgrade traps, and missing 802.11w PMF,
                and audit fleet handsets against rogue AP auto-join.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap">
            <span>Rogue-AP Detection</span>
            <span aria-hidden="true">·</span>
            <span>802.11w PMF Audit</span>
            <span aria-hidden="true">·</span>
            <span>Zero Active Deauth</span>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
          <div className="flex items-start gap-2.5 text-xs text-slate-700">
            <Ban className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-slate-900">Blocked Offensive Wireless Modules:</span>{' '}
              PineAP Karma probe impersonation, 802.11 deauthentication flooding, WPA handshake
              capturing, and rogue captive portals are disabled. Only defensive survey triage and
              read-only handset hardening checks are permitted.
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
              I confirm all analyzed wireless survey data and connected fleet handsets belong to
              my authorized corporate or isolated lab environment.
            </span>
          </label>
        </div>
      </div>

      {/* Section 1: Recon JSON/CSV Evil-Twin & PMF Triage */}
      <div className="p-6 rounded-2xl border border-slate-200 bg-white space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              01. WLAN Survey &amp; Recon Export Defense Triage (JSON / CSV)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Detects duplicate corporate SSIDs with encryption downgrade, locally-administered BSSIDs, and missing 802.11w PMF.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSurveyInput(SAMPLE_AUTHORIZED_WLAN_SURVEY);
                handleAnalyzeSurvey(SAMPLE_AUTHORIZED_WLAN_SURVEY);
              }}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 cursor-pointer whitespace-nowrap"
            >
              Load Lab Survey Sample
            </button>
            <button
              type="button"
              disabled={!roeConfirmed}
              onClick={() => handleAnalyzeSurvey()}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Analyze WLAN Survey</span>
            </button>
          </div>
        </div>

        <textarea
          value={surveyInput}
          onChange={(e) => setSurveyInput(e.target.value)}
          placeholder='Paste authorized AP survey JSON array or CSV (ssid,bssid,channel,encryption,pmf,rssi,vendor)...'
          rows={6}
          className="w-full p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-900"
        />

        {surveyError && (
          <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800">
            {surveyError}
          </div>
        )}

        {report && (
          <div className="space-y-4 pt-2">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <div className="text-[11px] text-slate-500">Observed APs</div>
                <div className="text-lg font-mono font-bold text-slate-900 tabular-nums">
                  {report.observations.length}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <div className="text-[11px] text-slate-500">Unique SSIDs</div>
                <div className="text-lg font-mono font-bold text-slate-900 tabular-nums">
                  {report.uniqueSsids}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <div className="text-[11px] text-slate-500">Critical Rogue Findings</div>
                <div className={`text-lg font-mono font-bold tabular-nums ${report.criticalCount > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                  {report.criticalCount}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <div className="text-[11px] text-slate-500">Hardening Warnings</div>
                <div className="text-lg font-mono font-bold text-amber-700 tabular-nums">
                  {report.warningCount}
                </div>
              </div>
            </div>

            {report.findings.length > 0 && (
              <div className="space-y-2.5">
                {report.findings.map((f) => (
                  <div
                    key={f.id}
                    className={`p-4 rounded-xl border text-xs space-y-1 ${
                      f.severity === 'critical'
                        ? 'border-rose-200 bg-rose-50 text-rose-950'
                        : 'border-amber-200 bg-amber-50 text-amber-950'
                    }`}
                  >
                    <div className="font-bold flex items-center gap-2">
                      {f.severity === 'critical' ? (
                        <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      )}
                      <span>{f.title}</span>
                      <span className="font-mono font-normal text-[11px]">
                        · {f.ssid} · {f.bssid}
                      </span>
                    </div>
                    <div>{f.detail}</div>
                    <div className="font-medium pt-0.5">Remediation: {f.remediation}</div>
                  </div>
                ))}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-4 font-semibold">SSID</th>
                    <th className="py-2 pr-4 font-semibold">BSSID</th>
                    <th className="py-2 pr-4 font-semibold">Ch</th>
                    <th className="py-2 pr-4 font-semibold">Security</th>
                    <th className="py-2 pr-4 font-semibold">802.11w PMF</th>
                    <th className="py-2 pr-4 font-semibold">RSSI</th>
                    <th className="py-2 font-semibold">Vendor OUI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.observations.map((ap, idx) => (
                    <tr key={`${ap.bssid}-${idx}`} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-4 font-semibold text-slate-900">{ap.ssid}</td>
                      <td className="py-2.5 pr-4 font-mono tabular-nums text-slate-700">{ap.bssid}</td>
                      <td className="py-2.5 pr-4 font-mono tabular-nums text-slate-700">{ap.channel}</td>
                      <td className="py-2.5 pr-4 text-slate-800">{ap.encryption}</td>
                      <td className="py-2.5 pr-4 font-mono text-slate-700">{ap.pmfRequired ? 'Required' : 'Off'}</td>
                      <td className="py-2.5 pr-4 font-mono tabular-nums text-slate-700">{ap.rssiDbm} dBm</td>
                      <td className="py-2.5 text-slate-600">{ap.vendorOui}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Section 2: Live Handset WLAN Posture Self-Audit */}
      <div className="p-6 rounded-2xl border border-slate-200 bg-white space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              02. Live Android Handset WLAN Anti-Evil-Twin Posture Check (Read-Only ADB)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Verifies MAC randomization, Private DNS (DoT), and open-network prompt protections on attached fleet handsets.
            </p>
          </div>
          <button
            type="button"
            disabled={!roeConfirmed || handsetAuditBusy}
            onClick={() => void handleRunHandsetWlanAudit()}
            className="px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Usb className="w-3.5 h-3.5" />
            <span>{handsetAuditBusy ? 'Auditing...' : 'Run Handset WLAN Audit'}</span>
          </button>
        </div>

        {handsetAuditRows.length > 0 && (
          <div className="space-y-2.5">
            {handsetAuditRows.map((row) => (
              <div key={row.check} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                    {row.status === 'pass' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                    )}
                    <span>{row.check}</span>
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">{row.status.toUpperCase()}</span>
                </div>
                <pre className="text-[11px] font-mono text-slate-700 whitespace-pre-wrap break-all">
                  {row.output}
                </pre>
              </div>
            ))}
          </div>
        )}

        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700 flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-slate-900">Enterprise Defense Baseline:</span>{' '}
            Pair WPA3-Enterprise (802.1X EAP-TLS client certificates) with mandatory 802.11w PMF and
            disable auto-reconnect for legacy open SSIDs inside Intune/Workspace ONE Wi-Fi payloads
            so handsets cannot be lured onto rogue test APs.
          </div>
        </div>
      </div>
    </div>
  );
};
