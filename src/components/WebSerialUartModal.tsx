/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Usb,
  Terminal,
  Send,
  PlugZap,
  Unplug,
  Cpu,
  Trash2,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import {
  serialPortBridge,
  WebSerialPortBridge,
  KNOWN_SILICON_VENDORS,
  type SerialBaudRate,
  type SerialPortInfo,
} from '../utils/webSerialManager';

interface WebSerialUartModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDark?: boolean;
}

interface SerialRxLine {
  id: string;
  ts: string;
  dir: 'RX' | 'TX' | 'SYS';
  text: string;
  hex?: string;
}

const BAUD_OPTIONS: SerialBaudRate[] = [
  9600,
  19200,
  38400,
  57600,
  115200,
  230400,
  460800,
  921600,
];

function bytesToHexPreview(bytes: Uint8Array): string {
  return Array.from(bytes.slice(0, 24))
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

export const WebSerialUartModal: React.FC<WebSerialUartModalProps> = ({
  isOpen,
  onClose,
}) => {
  const isSupported = WebSerialPortBridge.isSupported();
  const [baudRate, setBaudRate] = useState<SerialBaudRate>(115200);
  const [connected, setConnected] = useState<boolean>(serialPortBridge.isConnected());
  const [portInfo, setPortInfo] = useState<SerialPortInfo | null>(null);
  const [statusNote, setStatusNote] = useState<string>('Standby — awaiting WebSerial COM selection');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [allowAllPorts, setAllowAllPorts] = useState<boolean>(true);
  const [commandInput, setCommandInput] = useState<string>('ATI');
  const [appendCrlf, setAppendCrlf] = useState<boolean>(true);
  const [rxLogs, setRxLogs] = useState<SerialRxLine[]>([
    {
      id: 'init_sys',
      ts: new Date().toLocaleTimeString(),
      dir: 'SYS',
      text: 'WebSerial UART, AT Modem & VCOM Hardware Bridge ready. Select a COM/Modem port to communicate without ADB.',
    },
  ]);

  const terminalEndRef = useRef<HTMLDivElement>(null);

  const appendLog = (dir: 'RX' | 'TX' | 'SYS', text: string, hex?: string) => {
    setRxLogs((prev) => [
      ...prev.slice(-240),
      {
        id: `${Date.now()}_${crypto.randomUUID().slice(0, 6)}`,
        ts: new Date().toLocaleTimeString(),
        dir,
        text,
        hex,
      },
    ]);
  };

  useEffect(() => {
    if (!isOpen) return;
    setConnected(serialPortBridge.isConnected());

    const unsubData = serialPortBridge.onData((bytes, text) => {
      appendLog('RX', text.replace(/\r?\n$/, '') || `[${bytes.byteLength} binary bytes]`, bytesToHexPreview(bytes));
    });
    const unsubStatus = serialPortBridge.onStatus((status, details) => {
      if (status === 'connected') {
        setConnected(true);
        setErrorMsg(null);
        setStatusNote(details || `Connected @ ${serialPortBridge.getBaudRate()} bps`);
        appendLog('SYS', details || 'Physical COM port opened');
      } else if (status === 'disconnected') {
        setConnected(false);
        setStatusNote(details || 'COM port disconnected');
        appendLog('SYS', details || 'Serial stream closed');
      } else if (status === 'error') {
        setErrorMsg(details || 'WebSerial transport error');
        appendLog('SYS', `ERROR: ${details || 'Port acquisition failed'}`);
      }
    });

    return () => {
      unsubData();
      unsubStatus();
    };
  }, [isOpen]);

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [rxLogs]);

  if (!isOpen) return null;

  const handleConnect = async () => {
    setErrorMsg(null);
    const res = await serialPortBridge.requestAndOpenPort(baudRate, allowAllPorts);
    if (res.success && res.info) {
      setPortInfo(res.info);
      setConnected(true);
      const matchedVendor = KNOWN_SILICON_VENDORS.find((v) => v.vid === res.info?.usbVendorId);
      appendLog(
        'SYS',
        `Opened VID:0x${(res.info.usbVendorId ?? 0).toString(16).padStart(4, '0').toUpperCase()} PID:0x${(res.info.usbProductId ?? 0).toString(16).padStart(4, '0').toUpperCase()} (${matchedVendor?.name || 'Phone Modem / CDC Serial'}) @ ${baudRate} bps`
      );
    } else if (res.error) {
      setErrorMsg(res.error);
    }
  };

  const handleDisconnect = async () => {
    await serialPortBridge.disconnect();
    setPortInfo(null);
    setConnected(false);
  };

  const handleSendCommand = async (raw?: string) => {
    const cmd = (raw ?? commandInput).trim();
    if (!cmd) return;
    const payload = appendCrlf ? `${cmd}\r\n` : cmd;
    const ok = await serialPortBridge.write(payload);
    if (ok) {
      appendLog('TX', cmd);
      if (!raw) setCommandInput('');
    } else {
      setErrorMsg('COM port is not writable or disconnected.');
    }
  };

  const handleAtProbe = async () => {
    setErrorMsg(null);
    appendLog('TX', 'ATI ; AT+CGMI ; AT+CGMM ; AT+CGSN');
    const res = await serialPortBridge.probeAtModemInfo();
    if (res.error) {
      setErrorMsg(res.error);
    } else if (!res.ok) {
      appendLog('SYS', 'No AT modem reply received on this port (try another COM port or baud rate).');
    }
  };

  const handleSendSaharaHello = async () => {
    setErrorMsg(null);
    const ok = await serialPortBridge.sendSaharaHelloHandshake();
    if (ok) {
      appendLog('TX', 'SAHARA HELLO_REQ (Cmd 0x01 · 48B v2.1)', '01 00 00 00 30 00 00 00 02 00 00 00 01 00 00 00');
    } else {
      setErrorMsg('Open a COM/VCOM port first to transmit Qualcomm Sahara HELLO_REQ packet.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-3 sm:p-5">
      <div className="w-full max-w-4xl rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
              <Usb className="w-4 h-4 text-blue-600" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold tracking-tight truncate text-slate-900">
                WebSerial COM, AT Modem &amp; VCOM Hardware Bridge
              </h2>
              <p className="text-[11px] font-mono text-slate-500 truncate">
                Direct Chrome/Edge Serial COM · Phone Modems (No ADB Needed) · Qualcomm Sahara · MTK VCOM
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-mono font-semibold whitespace-nowrap shrink-0 ${
                connected
                  ? 'bg-blue-50 border-blue-200 text-blue-700'
                  : 'bg-slate-100 border-slate-200 text-slate-600'
              }`}
            >
              {connected ? `CONNECTED · ${baudRate} BPS` : 'PORT CLOSED'}
            </span>
            <button
              onClick={onClose}
              aria-label="Close WebSerial Bridge"
              className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 bg-white">
          {!isSupported && (
            <div className="p-3 rounded-lg border border-slate-300 bg-slate-50 text-slate-800 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-slate-700 shrink-0" />
              <span>
                WebSerial API is unavailable in this browser context. Launch inside Google Chrome, Microsoft Edge, or Chromium v89+ over HTTPS/localhost to claim physical COM ports.
              </span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Controls Bar */}
          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
            <div className="md:col-span-3">
              <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-1">
                UART Baud Rate
              </label>
              <select
                value={baudRate}
                disabled={connected}
                onChange={(e) => setBaudRate(Number(e.target.value) as SerialBaudRate)}
                className="w-full px-2.5 py-1.5 rounded-lg border bg-white border-slate-300 text-slate-900 text-xs font-mono tabular-nums"
              >
                {BAUD_OPTIONS.map((b) => (
                  <option key={b} value={b}>
                    {b.toLocaleString()} bps
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-4">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-1">
                Session State
              </div>
              <div className="text-xs font-mono truncate flex items-center gap-1.5 text-slate-800">
                {connected ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                ) : (
                  <Cpu className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
                <span className="truncate">
                  {portInfo
                    ? `VID 0x${(portInfo.usbVendorId ?? 0).toString(16).padStart(4, '0').toUpperCase()} · ${statusNote}`
                    : statusNote}
                </span>
              </div>
              <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allowAllPorts}
                  disabled={connected}
                  onChange={(e) => setAllowAllPorts(e.target.checked)}
                  className="accent-blue-600"
                />
                <span>Show all COM / Modem ports (unfiltered)</span>
              </label>
            </div>

            <div className="md:col-span-5 flex flex-wrap items-center justify-end gap-2">
              {!connected ? (
                <button
                  onClick={handleConnect}
                  disabled={!isSupported}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <PlugZap className="w-3.5 h-3.5" />
                  Connect COM / Modem Port
                </button>
              ) : (
                <button
                  onClick={handleDisconnect}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <Unplug className="w-3.5 h-3.5" />
                  Close COM Port
                </button>
              )}

              <button
                onClick={handleAtProbe}
                disabled={!connected}
                className="px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 disabled:opacity-40 text-blue-800 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                Auto AT Probe
              </button>

              <button
                onClick={handleSendSaharaHello}
                disabled={!connected}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-800 text-xs font-mono font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                Sahara HELLO
              </button>
            </div>
          </div>

          {/* Silicon VID Filter Directory */}
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mb-2">
              Recognized Silicon &amp; Phone Modem Bridges ({KNOWN_SILICON_VENDORS.length} Presets · Unfiltered Enabled: {allowAllPorts ? 'Yes' : 'No'})
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
              {KNOWN_SILICON_VENDORS.map((v) => (
                <div
                  key={v.vid}
                  className={`px-2.5 py-1.5 rounded border text-[11px] flex items-center justify-between gap-2 ${
                    portInfo?.usbVendorId === v.vid
                      ? 'border-blue-300 bg-blue-50 text-blue-900 font-semibold'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  <span className="truncate">{v.name}</span>
                  <span className="font-mono text-[10px] text-blue-700 shrink-0 tabular-nums">
                    0x{v.vid.toString(16).padStart(4, '0').toUpperCase()}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Live UART Console */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-200 bg-slate-100/80 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-[11px] font-mono text-slate-800 font-semibold">
                <Terminal className="w-3.5 h-3.5 text-blue-600" />
                <span>Live UART RX/TX Console</span>
              </div>
              <div className="flex items-center gap-2">
                {['ATI', 'AT+CGMI', 'AT+CGMM', 'AT+CGSN', 'help'].map((preset) => (
                  <button
                    key={preset}
                    disabled={!connected}
                    onClick={() => handleSendCommand(preset)}
                    className="px-2 py-0.5 rounded border border-slate-300 bg-white hover:border-blue-500 text-[10px] font-mono text-slate-700 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
                <button
                  onClick={() => setRxLogs([])}
                  className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-900 cursor-pointer"
                  title="Clear console"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="h-52 overflow-y-auto p-3 font-mono text-[11px] space-y-1 text-slate-800 bg-white">
              {rxLogs.map((line) => (
                <div key={line.id} className="flex items-start gap-2 leading-relaxed">
                  <span className="text-slate-400 tabular-nums shrink-0">{line.ts}</span>
                  <span
                    className={`px-1 rounded text-[9px] font-bold shrink-0 ${
                      line.dir === 'TX'
                        ? 'bg-slate-100 border border-slate-300 text-slate-800'
                        : line.dir === 'RX'
                        ? 'bg-blue-50 border border-blue-200 text-blue-700'
                        : 'bg-slate-50 border border-slate-200 text-slate-600'
                    }`}
                  >
                    {line.dir}
                  </span>
                  <div className="min-w-0 break-all">
                    <span>{line.text}</span>
                    {line.hex && (
                      <span className="ml-2 text-[10px] text-slate-500">[{line.hex}]</span>
                    )}
                  </div>
                </div>
              ))}
              <div ref={terminalEndRef} />
            </div>

            <div className="p-2.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSendCommand();
                }}
                placeholder="Enter AT command or UART shell payload (e.g. ATI, AT+CGMM, AT+CGSN)..."
                className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-500"
              />
              <label className="flex items-center gap-1.5 text-[11px] font-mono text-slate-600 select-none cursor-pointer">
                <input
                  type="checkbox"
                  checked={appendCrlf}
                  onChange={(e) => setAppendCrlf(e.target.checked)}
                  className="accent-blue-600"
                />
                +CRLF
              </label>
              <button
                onClick={() => handleSendCommand()}
                disabled={!connected || !commandInput.trim()}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Transmit
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
