/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Link2,
  Power,
  Radar,
  RefreshCw,
  Send,
  Trash2,
  Wifi,
} from 'lucide-react';
import {
  RadarHostMatch,
  sharedHostWsClient,
} from '../utils/hostWebSocketClient';

interface SavedWolTarget {
  id: string;
  label: string;
  mac: string;
  broadcastIp: string;
}

const WOL_STORAGE_KEY = 'powerstage_wol_targets_v1';

function loadWolTargets(): SavedWolTarget[] {
  try {
    const raw = localStorage.getItem(WOL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

interface NetworkRadarAndWolPanelProps {
  wsConnected: boolean;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

export const NetworkRadarAndWolPanel: React.FC<NetworkRadarAndWolPanelProps> = ({
  wsConnected,
  onLogTelemetry,
}) => {
  const [cidrInput, setCidrInput] = useState<string>('');
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanSummary, setScanSummary] = useState<string | null>(null);
  const [scannedSubnets, setScannedSubnets] = useState<string[]>([]);
  const [foundHosts, setFoundHosts] = useState<RadarHostMatch[]>([]);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Wake-on-LAN state
  const [wolTargets, setWolTargets] = useState<SavedWolTarget[]>(() => loadWolTargets());
  const [wolLabel, setWolLabel] = useState<string>('Bench Workstation');
  const [wolMac, setWolMac] = useState<string>('');
  const [wolBroadcast, setWolBroadcast] = useState<string>('255.255.255.255');
  const [wolResult, setWolResult] = useState<string | null>(null);

  // Nexus <-> PowerStage Direct Handshake
  const [nexusIp, setNexusIp] = useState<string>('');
  const [nexusPort, setNexusPort] = useState<number>(9876);
  const [nexusAction, setNexusAction] = useState<string>('ping');
  const [nexusReply, setNexusReply] = useState<string | null>(null);

  const persistWol = (next: SavedWolTarget[]) => {
    setWolTargets(next);
    try {
      localStorage.setItem(WOL_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleRunRadar = async () => {
    if (!wsConnected) {
      setScanSummary('Connect your Host WebSocket Companion on Tab 1 first so your computer can sweep your local Wi-Fi.');
      return;
    }
    setIsScanning(true);
    setScanSummary('Sweeping your local Wi-Fi network for Wireless ADB, Nexus Control, Remote Desktop, SSH, and PowerStage Agents...');
    try {
      const res = await sharedHostWsClient.scanLanRadar(cidrInput.trim() || undefined);
      setScannedSubnets(res.subnets || []);
      setFoundHosts(res.hosts || []);
      setScanSummary(res.stdout || res.stderr || res.error || 'Radar sweep complete.');
      onLogTelemetry?.('info', `Wi-Fi Radar found ${(res.hosts || []).length} active host(s).`);
    } finally {
      setIsScanning(false);
    }
  };

  const handleConnectWirelessAdb = async (ip: string) => {
    setActionMsg(`Connecting Wireless ADB to ${ip}:5555...`);
    const res = await sharedHostWsClient.execRawAdb(`connect ${ip}:5555`);
    const text = [res.stdout.trim(), res.stderr.trim(), res.error].filter(Boolean).join(' ');
    setActionMsg(text || `Wireless ADB result for ${ip}:5555`);
    await sharedHostWsClient.refreshDevices();
    onLogTelemetry?.(res.ok ? 'success' : 'warn', text || `adb connect ${ip}:5555`);
  };

  const handleSendWol = async (mac: string, broadcast: string) => {
    if (!wsConnected) {
      setWolResult('Connect your Host WebSocket Companion first so it can broadcast the Wake-on-LAN packet.');
      return;
    }
    const res = await sharedHostWsClient.sendWakeOnLan(mac, broadcast);
    setWolResult(res.stdout || res.stderr || res.error || 'Wake packet dispatched.');
    onLogTelemetry?.(res.ok ? 'success' : 'warn', res.stdout || res.stderr || 'Wake-on-LAN sent');
  };

  const handleSaveAndWake = async () => {
    const cleanMac = wolMac.trim();
    if (!cleanMac) return;
    const item: SavedWolTarget = {
      id: `wol_${Date.now()}`,
      label: wolLabel.trim() || 'Computer',
      mac: cleanMac,
      broadcastIp: wolBroadcast.trim() || '255.255.255.255',
    };
    persistWol([item, ...wolTargets.filter((t) => t.mac.toLowerCase() !== cleanMac.toLowerCase())]);
    await handleSendWol(item.mac, item.broadcastIp);
  };

  const handleProbeNexus = async (overrideIp?: string, overridePort?: number) => {
    if (!wsConnected) {
      setNexusReply('Connect your Host WebSocket Companion first to bridge directly to Nexus Control.');
      return;
    }
    const targetIp = (overrideIp ?? nexusIp).trim();
    const targetPort = overridePort ?? nexusPort;
    if (!targetIp) {
      setNexusReply('Enter a LAN IP address (or click "Bridge Nexus" from a discovered radar device).');
      return;
    }
    setNexusIp(targetIp);
    setNexusPort(targetPort);
    setNexusReply(`Contacting ${targetIp}:${targetPort}...`);
    const res = await sharedHostWsClient.probeNexusHost(targetIp, targetPort, {
      action: nexusAction.trim() || 'ping',
      sentAt: new Date().toISOString(),
    });
    const out = [res.stdout, res.stderr, res.error].filter(Boolean).join('\n');
    setNexusReply(out || (res.ok ? 'Handshake succeeded.' : 'No response.'));
    onLogTelemetry?.(res.ok ? 'success' : 'warn', `Nexus ${targetIp}:${targetPort} -> ${out.slice(0, 90)}`);
  };

  return (
    <div className="space-y-6">
      {/* SMART WI-FI RADAR SCANNER */}
      <section className="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
              Automatic LAN Discovery
            </div>
            <h2 className="text-base font-bold text-slate-900">
              Smart Wi-Fi Network Radar Scanner
            </h2>
            <p className="text-xs text-slate-600 max-w-2xl">
              Instead of guessing IP addresses, scan your home or office Wi-Fi in seconds to spot Wireless ADB phones (5555), Nexus Control PCs (9876), Screen Sharing (9840), PowerStage Agents (8766), SSH (22), and Remote Desktops (3389).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              type="text"
              placeholder="Auto subnet (or 192.168.1)"
              value={cidrInput}
              onChange={(e) => setCidrInput(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900 w-44"
            />
            <button
              type="button"
              disabled={isScanning}
              onClick={() => void handleRunRadar()}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Radar className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
              <span>{isScanning ? 'Scanning Wi-Fi...' : 'Scan Wi-Fi Network'}</span>
            </button>
          </div>
        </div>

        {scanSummary && (
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-800 flex flex-wrap items-center justify-between gap-2">
            <span>{scanSummary}</span>
            {scannedSubnets.length > 0 && (
              <span className="font-mono text-[11px] text-slate-500">
                Subnets: {scannedSubnets.join(', ')}
              </span>
            )}
          </div>
        )}

        {actionMsg && (
          <div className="p-3 rounded-xl border border-blue-200 bg-blue-50 font-mono text-xs text-blue-950">
            {actionMsg}
          </div>
        )}

        {foundHosts.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {foundHosts.map((host) => {
              const hasAdb = host.openPorts.some((p) => p.port === 5555);
              const hasNexus = host.openPorts.some((p) => p.port === 9876 || p.port === 8765 || p.port === 9840);
              return (
                <div
                  key={host.ip}
                  className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wifi className="w-4 h-4 text-emerald-600" />
                      <span className="font-mono font-bold text-sm text-slate-900">{host.ip}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500">{host.latencyMs}ms</span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {host.openPorts.map((p) => (
                      <span
                        key={p.port}
                        className="px-2 py-0.5 rounded-md bg-white border border-slate-200 font-mono text-[11px] text-slate-800"
                      >
                        {p.service} ({p.port})
                      </span>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    {hasAdb && (
                      <button
                        type="button"
                        onClick={() => void handleConnectWirelessAdb(host.ip)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
                      >
                        Connect Wireless ADB (5555)
                      </button>
                    )}
                    {hasNexus && (
                      <button
                        type="button"
                        onClick={() => {
                          const targetPort = host.openPorts.find(
                            (p) => p.port === 9876 || p.port === 8765 || p.port === 9840
                          )?.port;
                          void handleProbeNexus(host.ip, targetPort || 9876);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                      >
                        Ping Nexus / Bridge
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* WAKE-ON-LAN MAGIC PACKET */}
        <section className="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                UDP Port 9 Broadcast
              </div>
              <h3 className="text-base font-bold text-slate-900">
                Wake-on-LAN (Turn On Sleeping Computers)
              </h3>
            </div>
            <Power className="w-5 h-5 text-blue-600" />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Sends a standard Wake-on-LAN &ldquo;Magic Packet&rdquo; over your local network to wake up a sleeping or powered-off PC using its network hardware MAC address.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">PC Name</label>
              <input
                type="text"
                value={wolLabel}
                onChange={(e) => setWolLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">MAC Address</label>
              <input
                type="text"
                placeholder="AA:BB:CC:DD:EE:FF"
                value={wolMac}
                onChange={(e) => setWolMac(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Broadcast IP</label>
              <input
                type="text"
                value={wolBroadcast}
                onChange={(e) => setWolBroadcast(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleSaveAndWake()}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Power className="w-3.5 h-3.5" />
            <span>Save &amp; Send Wake-on-LAN Packet</span>
          </button>

          {wolResult && (
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 font-mono text-xs text-slate-800">
              {wolResult}
            </div>
          )}

          {wolTargets.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-100">
              {wolTargets.map((t) => (
                <div
                  key={t.id}
                  className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <span className="font-semibold text-slate-900">{t.label}</span>
                    <span className="ml-2 font-mono text-slate-500">{t.mac}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleSendWol(t.mac, t.broadcastIp)}
                      className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer"
                    >
                      Wake
                    </button>
                    <button
                      type="button"
                      onClick={() => persistWol(wolTargets.filter((x) => x.id !== t.id))}
                      aria-label="Remove saved computer"
                      className="p-1 rounded-lg border border-slate-300 bg-white text-slate-600 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* NEXUS <-> POWERSTAGE DIRECT HANDSHAKE */}
        <section className="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                Cross-App Bridge (Ports 9876 / 9840 / 8765)
              </div>
              <h3 className="text-base font-bold text-slate-900">
                Direct Nexus Control &harr; PowerStage Handshake
              </h3>
            </div>
            <Link2 className="w-5 h-5 text-blue-600" />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Talk straight from PowerStage Pro to your Nexus Control PC Receiver (<code className="font-mono">port 9876</code>), Control Hotspot TCP Listener (<code className="font-mono">9877</code>), Nexus Screen link (<code className="font-mono">9840</code>), or Built-in HTTP API (<code className="font-mono">8765</code>).
          </p>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="font-semibold text-slate-600">Hotspot Gateways:</span>
            {[
              { label: 'Android Hotspot', ip: '192.168.43.1' },
              { label: 'iPhone Hotspot', ip: '172.20.10.1' },
              { label: 'Windows Hotspot', ip: '192.168.137.1' },
            ].map((gw) => (
              <button
                key={gw.ip}
                type="button"
                onClick={() => {
                  setNexusIp(gw.ip);
                  setNexusPort(9877);
                }}
                className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 font-mono text-slate-800 cursor-pointer"
              >
                {gw.label} ({gw.ip})
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Target IP Address</label>
              <input
                type="text"
                placeholder="e.g. 192.168.43.1"
                value={nexusIp}
                onChange={(e) => setNexusIp(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Port</label>
              <select
                value={nexusPort}
                onChange={(e) => setNexusPort(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
              >
                <option value={9876}>9876 (Nexus PC Link)</option>
                <option value={9877}>9877 (Control Hotspot TCP)</option>
                <option value={8765}>8765 (Web API / Bridge)</option>
                <option value={9840}>9840 (Nexus Screen)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Command Action</label>
              <input
                type="text"
                value={nexusAction}
                onChange={(e) => setNexusAction(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleProbeNexus()}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send Nexus Handshake</span>
          </button>

          {nexusReply && (
            <pre className="p-3 rounded-xl border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-900 whitespace-pre-wrap break-words max-h-44 overflow-y-auto">
              {nexusReply}
            </pre>
          )}
        </section>
      </div>
    </div>
  );
};
