/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { Wifi, X, RefreshCw, CheckCircle2, AlertTriangle, Laptop, ArrowRight } from 'lucide-react';
import { executeLiveHostAdb } from '../utils/hardwareAdbBridge';

interface WirelessDevice {
  id: string;
  ip: string;
  connectPort: number;
  pairingPort: number;
  model: string;
  osVersion: string;
  status: 'discovered' | 'pairing' | 'connected' | 'error';
  serviceType: '_adb-tls-connect._tcp' | '_adb-tls-pairing._tcp';
}

interface WirelessMdnsStagingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConnectWireless: (ip: string, port: number) => void;
  colorTheme?: 'light' | 'dark';
}

export const WirelessMdnsStagingModal: React.FC<WirelessMdnsStagingModalProps> = ({
  isOpen,
  onClose,
  onConnectWireless
}) => {
  const [isScanning, setIsScanning] = useState(false);
  const [selectedDevice, setSelectedDevice] = useState<WirelessDevice | null>(null);
  const [pairingCode, setPairingCode] = useState('');
  const [manualIp, setManualIp] = useState('');
  const [manualPairPort, setManualPairPort] = useState('');
  const [manualConnectPort, setManualConnectPort] = useState('5555');
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [isPairing, setIsPairing] = useState(false);
  const [discoveredDevices, setDiscoveredDevices] = useState<WirelessDevice[]>([]);

  const handleTriggerScan = async () => {
    setIsScanning(true);
    setPairingError(null);

    const mdnsRes = await executeLiveHostAdb('mdns services');
    setIsScanning(false);

    if (!mdnsRes.ok) {
      setDiscoveredDevices([]);
      setPairingError(
        mdnsRes.error ||
          'Host Companion Bridge (127.0.0.1:8765) is required for live LAN mDNS (_adb-tls-connect._tcp) discovery.'
      );
      return;
    }

    const parsed: WirelessDevice[] = [];
    const lines = mdnsRes.stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    for (const line of lines) {
      const ipPortMatch = line.match(/(\d+\.\d+\.\d+\.\d+):(\d+)/);
      if (!ipPortMatch) continue;
      const isPair = line.includes('_adb-tls-pairing');
      const port = parseInt(ipPortMatch[2], 10);
      parsed.push({
        id: `${ipPortMatch[1]}-${port}`,
        ip: ipPortMatch[1],
        connectPort: isPair ? 5555 : port,
        pairingPort: isPair ? port : port,
        model: line.split(/\s+/)[0] || 'Android Wireless Endpoint',
        osVersion: 'mDNS Service',
        status: 'discovered',
        serviceType: isPair ? '_adb-tls-pairing._tcp' : '_adb-tls-connect._tcp',
      });
    }

    setDiscoveredDevices(parsed);
    if (parsed.length === 0) {
      setPairingError('Host ADB mdns services returned 0 active wireless endpoints on local subnet.');
    }
  };

  useEffect(() => {
    if (isOpen) {
      handleTriggerScan();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const handlePairSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetIp = selectedDevice?.ip || manualIp.trim();
    const targetPairPort = selectedDevice?.pairingPort || parseInt(manualPairPort, 10);
    const targetConnectPort = selectedDevice?.connectPort || parseInt(manualConnectPort, 10) || 5555;

    if (!targetIp || pairingCode.length < 6 || !targetPairPort) {
      setPairingError('Enter IP address, pairing port, and 6-digit pairing code.');
      return;
    }

    setIsPairing(true);
    setPairingError(null);

    const pairRes = await executeLiveHostAdb(`pair ${targetIp}:${targetPairPort} ${pairingCode}`);
    if (!pairRes.ok) {
      setIsPairing(false);
      setPairingError(`[${pairRes.transport}] ${pairRes.error || 'adb pair failed'}`);
      return;
    }

    const connRes = await executeLiveHostAdb(`connect ${targetIp}:${targetConnectPort}`);
    setIsPairing(false);

    if (!connRes.ok) {
      setPairingError(`Paired, but adb connect failed: ${connRes.error || connRes.stdout}`);
      return;
    }

    if (selectedDevice) {
      setDiscoveredDevices(prev => prev.map(d =>
        d.id === selectedDevice.id ? { ...d, status: 'connected' } : d
      ));
    }

    onConnectWireless(targetIp, targetConnectPort);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-2xl rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-blue-50 border border-blue-200 text-blue-600">
              <Wifi className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base tracking-tight text-slate-900">Live Wireless ADB mDNS Staging</h3>
                <span className="px-2 py-0.5 text-[10px] font-mono font-bold rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                  Android 11+ TLS
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Live local subnet discovery (_adb-tls-connect._tcp) via Host Companion Bridge
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl transition-colors cursor-pointer hover:bg-slate-200/70 text-slate-500 hover:text-slate-900"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto bg-white">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">
              Live Wireless Debugging Endpoints ({discoveredDevices.length}):
            </span>
            <button
              onClick={handleTriggerScan}
              disabled={isScanning}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
              <span>{isScanning ? 'Querying adb mdns...' : 'Rescan Subnet'}</span>
            </button>
          </div>

          {pairingError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2 font-mono">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{pairingError}</span>
            </div>
          )}

          {/* Device Cards */}
          {discoveredDevices.length > 0 && (
            <div className="space-y-3">
              {discoveredDevices.map(device => (
                <div
                  key={device.id}
                  onClick={() => setSelectedDevice(device)}
                  className={`p-4 rounded-2xl border transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                    selectedDevice?.id === device.id
                      ? 'bg-blue-50/70 border-blue-400 ring-1 ring-blue-300'
                      : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Laptop className="w-4 h-4 text-blue-600" />
                      <span className="font-bold text-sm text-slate-900">
                        {device.model}
                      </span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                        {device.serviceType}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs font-mono text-slate-500">
                      <span>IP: {device.ip}:{device.connectPort}</span>
                      <span>Pair Port: :{device.pairingPort}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {device.status === 'connected' ? (
                      <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Paired
                      </span>
                    ) : (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedDevice(device);
                        }}
                        className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-[#0071e3] text-white hover:bg-[#0077ed] transition cursor-pointer"
                      >
                        Select to Pair
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Pairing Code Prompt (works with selected mDNS endpoint OR manual IP:Port) */}
          <form onSubmit={handlePairSubmit} className="p-5 rounded-2xl border bg-slate-50 border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <span className="font-bold text-xs uppercase tracking-wider text-slate-600">
                {selectedDevice ? `Pair ${selectedDevice.model}` : 'Direct Wireless Pair & Connect (ADB Host Bridge)'}
              </span>
              {selectedDevice && (
                <button
                  type="button"
                  onClick={() => setSelectedDevice(null)}
                  className="text-[11px] text-blue-600 hover:underline cursor-pointer font-medium"
                >
                  Use Manual IP
                </button>
              )}
            </div>

            {!selectedDevice && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono">
                <input
                  type="text"
                  value={manualIp}
                  onChange={e => setManualIp(e.target.value)}
                  placeholder="Phone LAN IP (e.g. 192.168.1.50)"
                  className="p-2.5 rounded-xl border bg-white border-slate-200 text-slate-900"
                />
                <input
                  type="text"
                  value={manualPairPort}
                  onChange={e => setManualPairPort(e.target.value.replace(/\D/g, ''))}
                  placeholder="Pairing Port"
                  className="p-2.5 rounded-xl border bg-white border-slate-200 text-slate-900"
                />
                <input
                  type="text"
                  value={manualConnectPort}
                  onChange={e => setManualConnectPort(e.target.value.replace(/\D/g, ''))}
                  placeholder="ADB Port (5555)"
                  className="p-2.5 rounded-xl border bg-white border-slate-200 text-slate-900"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs text-slate-600 block">
                Enter 6-Digit Wi-Fi Pairing Code (from Wireless Debugging &gt; Pair device with pairing code):
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={6}
                  value={pairingCode}
                  onChange={(e) => setPairingCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="6-digit code"
                  className="flex-1 p-3 rounded-xl font-mono text-center text-lg tracking-widest font-bold border bg-white border-slate-200 text-slate-900"
                />
                <button
                  type="submit"
                  disabled={isPairing || pairingCode.length < 6}
                  className="px-6 py-3 rounded-xl font-bold text-xs bg-[#0071e3] hover:bg-[#0077ed] text-white shadow-sm transition disabled:opacity-50 cursor-pointer flex items-center gap-2"
                >
                  {isPairing ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Executing adb pair...</span>
                    </>
                  ) : (
                    <>
                      <span>Pair &amp; Connect</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-white font-mono text-[11px] text-slate-600 border border-slate-200">
              Command: <span className="text-emerald-700 font-semibold">adb pair {(selectedDevice?.ip || manualIp || '<ip>')}:{(selectedDevice?.pairingPort || manualPairPort || '<port>')} {pairingCode || 'XXXXXX'}</span>
            </div>
          </form>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 text-slate-500 flex items-center justify-between text-[11px]">
          <span>Secure TLS 1.3 mutual auth over IEEE 802.11ax / 802.11be</span>
          <button
            onClick={onClose}
            className="font-medium hover:underline text-slate-700 cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
