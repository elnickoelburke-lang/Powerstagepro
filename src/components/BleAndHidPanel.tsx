/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  Bluetooth,
  Check,
  Copy,
  Download,
  Keyboard,
  MousePointerClick,
  RefreshCw,
  Send,
  Unplug,
} from 'lucide-react';
import { generatePocketSwitchboardBundle } from '../data/pocketSwitchboardCode';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import { sharedSwitchboardRoom } from '../utils/switchboardRoomClient';
import { unifiedTransportMesh } from '../utils/unifiedTransportMesh';
import {
  formatHardwarePolicyError,
  requestBluetoothDeviceSafe,
} from '../utils/hardwarePolicyGuard';

interface BleCharacteristicInfo {
  uuid: string;
  serviceUuid: string;
  properties: string[];
  canRead: boolean;
  canWrite: boolean;
  lastValueText?: string;
  lastValueHex?: string;
  charRef: any;
}

interface BleAndHidPanelProps {
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

function bufferToHex(buf: DataView): string {
  const bytes: string[] = [];
  for (let i = 0; i < buf.byteLength; i++) {
    bytes.push(buf.getUint8(i).toString(16).padStart(2, '0').toUpperCase());
  }
  return bytes.join(' ');
}

function bufferToSafeText(buf: DataView): string {
  try {
    const raw = new TextDecoder('utf-8', { fatal: false }).decode(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    return raw.replace(/[^\x20-\x7E]/g, '.');
  } catch {
    return '';
  }
}

export const BleAndHidPanel: React.FC<BleAndHidPanelProps> = ({ onLogTelemetry }) => {
  const [customServiceUuid, setCustomServiceUuid] = useState<string>('');
  const [bleDeviceName, setBleDeviceName] = useState<string | null>(null);
  const [bleServer, setBleServer] = useState<any>(null);
  const [bleChars, setBleChars] = useState<BleCharacteristicInfo[]>([]);
  const [bleStatus, setBleStatus] = useState<string | null>(null);
  const [isScanningBle, setIsScanningBle] = useState<boolean>(false);
  const [writePayloads, setWritePayloads] = useState<Record<string, string>>({});

  // Wireless Remote Keyboard & Mouse State
  const [remoteText, setRemoteText] = useState<string>('');
  const [remoteTargetMode, setRemoteTargetMode] = useState<'room' | 'adb'>('adb');
  const [remoteStatus, setRemoteStatus] = useState<string | null>(null);
  const [copiedHid, setCopiedHid] = useState<boolean>(false);

  const hidFile = useMemo(
    () =>
      generatePocketSwitchboardBundle().find((f) => f.id === 'pocket_bt_hid') ||
      generatePocketSwitchboardBundle()[0],
    []
  );

  const handleScanBle = async () => {
    const bt = (navigator as any).bluetooth;
    if (!bt || typeof bt.requestDevice !== 'function') {
      setBleStatus(
        'Your current browser does not turn on Web Bluetooth (use Chrome or Edge on desktop or Android over HTTPS/localhost).'
      );
      return;
    }

    setIsScanningBle(true);
    setBleStatus('Opening browser Bluetooth Low Energy device picker...');
    try {
      const optionalServices: string[] = [
        'generic_access',
        'device_information',
        'battery_service',
        'heart_rate',
        'environmental_sensing',
        '0000ffe0-0000-1000-8000-00805f9b34fb',
        '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
      ];
      const extra = customServiceUuid.trim().toLowerCase();
      if (extra) optionalServices.push(extra);

      const device = await requestBluetoothDeviceSafe(bt, {
        acceptAllDevices: true,
        optionalServices,
      });

      setBleStatus(`Connecting to ${device.name || 'Unnamed BLE Gadget'}...`);
      const server = await device.gatt.connect();
      setBleServer(server);
      setBleDeviceName(device.name || device.id || 'BLE Gadget');

      const services = await server.getPrimaryServices();
      const discovered: BleCharacteristicInfo[] = [];
      for (const svc of services) {
        const chars = await svc.getCharacteristics().catch(() => []);
        for (const ch of chars) {
          const props: string[] = [];
          if (ch.properties.read) props.push('READ');
          if (ch.properties.write) props.push('WRITE');
          if (ch.properties.writeWithoutResponse) props.push('WRITE_NR');
          if (ch.properties.notify) props.push('NOTIFY');
          discovered.push({
            uuid: ch.uuid,
            serviceUuid: svc.uuid,
            properties: props,
            canRead: Boolean(ch.properties.read),
            canWrite: Boolean(ch.properties.write || ch.properties.writeWithoutResponse),
            charRef: ch,
          });
        }
      }
      setBleChars(discovered);
      const summary = `Connected to BLE "${device.name || device.id}" · found ${services.length} service(s) and ${discovered.length} data channel(s).`;
      setBleStatus(summary);
      onLogTelemetry?.('success', summary);
    } catch (err: any) {
      setBleStatus(formatHardwarePolicyError(err, 'WebBluetooth'));
    } finally {
      setIsScanningBle(false);
    }
  };

  const handleDisconnectBle = () => {
    try {
      bleServer?.disconnect?.();
    } catch {
      // ignore
    }
    setBleServer(null);
    setBleDeviceName(null);
    setBleChars([]);
    setBleStatus('Disconnected from Bluetooth Low Energy gadget.');
  };

  const handleReadBleChar = async (item: BleCharacteristicInfo) => {
    try {
      const view: DataView = await item.charRef.readValue();
      const hex = bufferToHex(view);
      const text = bufferToSafeText(view);
      setBleChars((prev) =>
        prev.map((c) =>
          c.uuid === item.uuid && c.serviceUuid === item.serviceUuid
            ? { ...c, lastValueHex: hex, lastValueText: text }
            : c
        )
      );
      onLogTelemetry?.('info', `BLE Read ${item.uuid}: ${text} (${hex})`);
    } catch (err: any) {
      setBleStatus(`Could not read ${item.uuid}: ${err?.message || 'Read blocked by device'}`);
    }
  };

  const handleWriteBleChar = async (item: BleCharacteristicInfo) => {
    const key = `${item.serviceUuid}:${item.uuid}`;
    const raw = (writePayloads[key] || '').trim();
    if (!raw) return;
    try {
      const bytes = new TextEncoder().encode(raw);
      if (item.charRef.properties.writeWithoutResponse) {
        await item.charRef.writeValueWithoutResponse(bytes);
      } else {
        await item.charRef.writeValue(bytes);
      }
      setBleStatus(`Sent "${raw}" to BLE channel ${item.uuid}.`);
      onLogTelemetry?.('success', `BLE Write ${item.uuid} <- "${raw}"`);
    } catch (err: any) {
      setBleStatus(`Write failed: ${err?.message || 'Rejected by device'}`);
    }
  };

  const dispatchRemoteAction = async (label: string, adbCommand: string, hidAction: string, payload: Record<string, any>) => {
    setRemoteStatus(`Sending "${label}"...`);
    if (remoteTargetMode === 'room') {
      const snap = sharedSwitchboardRoom.getSnapshot();
      const target = snap.peers.find(
        (p) => p.peerId !== snap.selfPeerId && (p.role === 'pocket_controller' || p.role === 'device_agent')
      );
      if (!snap.connected || !target) {
        setRemoteStatus('Join the Switchboard Room with your phone first, or switch target to "USB / Host ADB".');
        return;
      }
      const res = await sharedSwitchboardRoom.sendDirective(hidAction, payload, target.peerId);
      setRemoteStatus(`${label}: ${res.output}`);
      return;
    }

    const meshRes = await unifiedTransportMesh.executeWithMeshFailover(adbCommand);
    if (meshRes.ok) {
      setRemoteStatus(meshRes.stdout || `Sent "${label}" via ${meshRes.transport}.`);
      return;
    }

    setRemoteStatus(
      meshRes.error ||
        'Connect your WebSocket Host Bridge (:8765), On-Device WebView, Switchboard Room, or USB phone first.'
    );
  };

  const handleSendRemoteText = async () => {
    const clean = remoteText.trim();
    if (!clean) return;
    const shellSafe = clean.replace(/[^a-zA-Z0-9 .,_\-@#]/g, '');
    await dispatchRemoteAction(
      `Type "${clean}"`,
      `input text "${shellSafe.replace(/ /g, '%s')}"`,
      'BLUETOOTH_HID_TYPE',
      { text: clean }
    );
    setRemoteText('');
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* LEFT: LIVE BLUETOOTH LOW ENERGY (BLE / GATT) SCANNER */}
        <section className="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                Short-Range Wireless Explorer
              </div>
              <h2 className="text-base font-bold text-slate-900">
                Bluetooth Low Energy (BLE) Scanner &amp; Reader
              </h2>
            </div>
            {bleServer ? (
              <button
                type="button"
                onClick={handleDisconnectBle}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5 cursor-pointer"
              >
                <Unplug className="w-3.5 h-3.5" />
                <span>Disconnect {bleDeviceName}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isScanningBle}
                onClick={() => void handleScanBle()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Bluetooth className="w-3.5 h-3.5" />
                <span>{isScanningBle ? 'Scanning...' : 'Scan Nearby BLE Devices'}</span>
              </button>
            )}
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            Scan for nearby low-energy Bluetooth gadgets (trackers, smart sensors, printers, beacons, or diagnostic boards), inspect their live data channels, and read or send messages directly from your browser.
          </p>

          <div className="text-xs">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Optional Extra Bluetooth Service UUID (if scanning a custom hardware board)
            </label>
            <input
              type="text"
              placeholder="e.g. 0000ffe0-0000-1000-8000-00805f9b34fb"
              value={customServiceUuid}
              onChange={(e) => setCustomServiceUuid(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
            />
          </div>

          {bleStatus && (
            <div className="p-3 rounded-xl border border-blue-200 bg-blue-50 text-xs text-blue-950">
              {bleStatus}
            </div>
          )}

          {bleChars.length > 0 && (
            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
              {bleChars.map((ch) => {
                const key = `${ch.serviceUuid}:${ch.uuid}`;
                return (
                  <div
                    key={key}
                    className="p-3 rounded-2xl border border-slate-200 bg-slate-50 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-mono font-semibold text-slate-900 break-all">
                          Channel: {ch.uuid}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          Service: {ch.serviceUuid} · [{ch.properties.join(', ') || 'NONE'}]
                        </div>
                      </div>
                      {ch.canRead && (
                        <button
                          type="button"
                          onClick={() => void handleReadBleChar(ch)}
                          className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-semibold text-slate-800 flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Read</span>
                        </button>
                      )}
                    </div>

                    {(ch.lastValueText !== undefined || ch.lastValueHex !== undefined) && (
                      <div className="p-2 rounded-lg bg-white border border-slate-200 font-mono text-[11px] text-slate-800">
                        <div>Text: {ch.lastValueText || '(non-text)'}</div>
                        <div className="text-slate-500">Hex: {ch.lastValueHex || '--'}</div>
                      </div>
                    )}

                    {ch.canWrite && (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          placeholder="Type text to send to this channel..."
                          value={writePayloads[key] || ''}
                          onChange={(e) =>
                            setWritePayloads((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                          className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => void handleWriteBleChar(ch)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Send className="w-3 h-3" />
                          <span>Write</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* RIGHT: WIRELESS KEYBOARD & MOUSE REMOTE (ANDROID HID + ADB REMOTE) */}
        <section className="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                Zero-App Target Control (HID &amp; Remote Input)
              </div>
              <h2 className="text-base font-bold text-slate-900">
                Wireless Keyboard &amp; Trackpad Remote
              </h2>
            </div>
            <select
              value={remoteTargetMode}
              onChange={(e) => setRemoteTargetMode(e.target.value as 'room' | 'adb')}
              className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-900"
            >
              <option value="adb">Send to Plugged-In Phone (ADB)</option>
              <option value="room">Beam to Pocket Phone (BT HID Room)</option>
            </select>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            Control a locked phone, smart TV, or computer even if its screen is cracked or has no software installed. Use live ADB input now, or load <code className="font-mono">BluetoothHidController.kt</code> on a spare phone to make it pretend to be a real Bluetooth keyboard and mouse.
          </p>

          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Type words or PIN to inject onto the target screen..."
              value={remoteText}
              onChange={(e) => setRemoteText(e.target.value)}
              className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900"
            />
            <button
              type="button"
              onClick={() => void handleSendRemoteText()}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Keyboard className="w-3.5 h-3.5" />
              <span>Type Text</span>
            </button>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-xs">
            {(
              [
                { label: 'Enter', adb: 'input keyevent 66', hid: 'KEY_ENTER' },
                { label: 'Back', adb: 'input keyevent 4', hid: 'KEY_ESC' },
                { label: 'Home', adb: 'input keyevent 3', hid: 'KEY_HOME' },
                { label: 'Wake', adb: 'input keyevent 224', hid: 'KEY_WAKE' },
                { label: 'Vol +', adb: 'input keyevent 24', hid: 'KEY_VOL_UP' },
                { label: 'Tab', adb: 'input keyevent 61', hid: 'KEY_TAB' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.label}
                type="button"
                onClick={() =>
                  void dispatchRemoteAction(btn.label, btn.adb, 'BLUETOOTH_HID_KEY', { key: btn.hid })
                }
                className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-800 cursor-pointer"
              >
                {btn.label}
              </button>
            ))}
          </div>

          {/* Directional Navigation / Tap Pad */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
            <div className="space-y-1">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <MousePointerClick className="w-4 h-4 text-blue-600" />
                <span>Navigation &amp; Cursor Pad</span>
              </div>
              <p className="text-[11px] text-slate-600 max-w-xs">
                Move selection highlight or tap center of screen without touching cracked glass.
              </p>
            </div>
            <div className="grid grid-cols-3 gap-1.5 w-40">
              <div />
              <button
                type="button"
                onClick={() =>
                  void dispatchRemoteAction('Up', 'input keyevent 19', 'BLUETOOTH_HID_MOUSE', { dx: 0, dy: -45 })
                }
                className="py-1.5 rounded-lg bg-white border border-slate-300 font-bold text-slate-800 cursor-pointer"
              >
                Up
              </button>
              <div />
              <button
                type="button"
                onClick={() =>
                  void dispatchRemoteAction('Left', 'input keyevent 21', 'BLUETOOTH_HID_MOUSE', { dx: -45, dy: 0 })
                }
                className="py-1.5 rounded-lg bg-white border border-slate-300 font-bold text-slate-800 cursor-pointer"
              >
                Left
              </button>
              <button
                type="button"
                onClick={() =>
                  void dispatchRemoteAction('Click / Tap', 'input keyevent 23', 'BLUETOOTH_HID_MOUSE', { dx: 0, dy: 0, click: true })
                }
                className="py-1.5 rounded-lg bg-blue-600 text-white font-bold cursor-pointer"
              >
                Tap
              </button>
              <button
                type="button"
                onClick={() =>
                  void dispatchRemoteAction('Right', 'input keyevent 22', 'BLUETOOTH_HID_MOUSE', { dx: 45, dy: 0 })
                }
                className="py-1.5 rounded-lg bg-white border border-slate-300 font-bold text-slate-800 cursor-pointer"
              >
                Right
              </button>
              <div />
              <button
                type="button"
                onClick={() =>
                  void dispatchRemoteAction('Down', 'input keyevent 20', 'BLUETOOTH_HID_MOUSE', { dx: 0, dy: 45 })
                }
                className="py-1.5 rounded-lg bg-white border border-slate-300 font-bold text-slate-800 cursor-pointer"
              >
                Down
              </button>
              <div />
            </div>
          </div>

          {remoteStatus && (
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 font-mono text-xs text-slate-800">
              {remoteStatus}
            </div>
          )}
        </section>
      </div>

      {/* Native Android Classic Bluetooth HID Controller Preview */}
      <section className="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-blue-600">
              Android Pocket Switchboard Hardware Module
            </div>
            <h3 className="text-sm font-bold text-slate-900">
              {hidFile.filename} — Classic Bluetooth Wireless Keyboard &amp; Mouse Mode
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(hidFile.content);
                setCopiedHid(true);
                setTimeout(() => setCopiedHid(false), 1800);
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 flex items-center gap-1.5 cursor-pointer"
            >
              {copiedHid ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>Copy Kotlin</span>
            </button>
            <button
              type="button"
              onClick={() => downloadBlob(hidFile.content, hidFile.filename, 'text/plain')}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download {hidFile.filename}</span>
            </button>
          </div>
        </div>
        <pre className="p-4 rounded-2xl bg-slate-950 text-slate-100 font-mono text-xs overflow-x-auto max-h-72 leading-relaxed">
          {hidFile.content}
        </pre>
      </section>
    </div>
  );
};
