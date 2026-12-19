/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified Device Scanner & Pairing Hub
 * -------------------------------------------------------------------------
 * Consolidates every device scanning and pairing capability into 1 screen:
 *   1. All-in-One L1–L7 OSI & Direct USB / Serial / iOS Hardware Scanner
 *   2. Android 11+ Wireless Debugging mDNS (_adb-tls-connect._tcp.) & 6-Digit TLS Pairing
 *   3. LAN Network Radar & Wake-on-LAN
 *   4. Web Bluetooth (BLE) & WebHID Hardware Pairing
 *   5. Optical QR Two-Way Bridge, Switchboard Remote Room & 6-Tap Provisioning QR
 *   6. Live Camera Barcode / QR / IMEI Scanner (with Luhn validation)
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {
  Bluetooth,
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  Copy,
  Link2,
  QrCode,
  Radar,
  Radio,
  RefreshCw,
  Scan,
  ScanBarcode,
  ShieldCheck,
  Smartphone,
  Unplug,
  Usb,
  Wifi,
  Zap,
} from 'lucide-react';
import type { OEMProfile } from '../types';
import {
  runOsiSevenLayerDeviceScan,
  type DetectedOsiDevice,
  type OsiSevenLayerScanReport,
} from '../utils/osiDeviceScanner';
import {
  unifiedConsoleBridge,
  type UnifiedBridgeChannelId,
  type UnifiedConsoleBridgeSnapshot,
} from '../utils/unifiedConsoleBridge';
import {
  sharedHostWsClient,
  type HostWsSnapshot,
} from '../utils/hostWebSocketClient';
import {
  getOrCreateDefaultRoomCode,
  saveRoomCode,
  sharedSwitchboardRoom,
  type SwitchboardRoomSnapshot,
} from '../utils/switchboardRoomClient';
import {
  internalCentralBrainRuntime,
  parseAdbMdnsServicesOutput,
  type DiscoveredMdnsAdbService,
} from '../utils/internalCentralBrainRuntime';
import { setTargetSerial } from '../utils/hardwareAdbBridge';
import { formatHardwarePolicyError } from '../utils/hardwarePolicyGuard';
import { NetworkRadarAndWolPanel } from './NetworkRadarAndWolPanel';
import { BleAndHidPanel } from './BleAndHidPanel';
import { OpticalTwoWayBridgePanel } from './OpticalTwoWayBridgePanel';
import { validateLuhnImei } from './BarcodeImeiScannerModal';

type ScannerTrackId =
  | 'all_hardware'
  | 'wireless_mdns'
  | 'lan_radar'
  | 'ble_hid'
  | 'optical_room_qr'
  | 'camera_barcode';

export interface UnifiedScannerPairingHubProps {
  selectedProfile: OEMProfile;
  targetPlatform: 'android' | 'ios';
  onSelectDeviceSerial?: (serial: string) => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

const DIRECT_USB_CHANNELS: UnifiedBridgeChannelId[] = [
  'webusb_adb',
  'host_bridge',
  'webusb_fastboot',
  'apple_usbmuxd',
  'webserial_at',
  'webusb_universal',
  'webhid',
  'native_webview',
];

function statusTone(status: string): string {
  switch (status) {
    case 'connected':
    case 'detected':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'connecting':
    case 'ready':
    case 'detected_lan':
      return 'text-blue-600 dark:text-blue-400';
    case 'standby':
    case 'ready_profile':
      return 'text-zinc-500 dark:text-zinc-400';
    default:
      return 'text-zinc-400 dark:text-zinc-500';
  }
}

export const UnifiedScannerPairingHub: React.FC<UnifiedScannerPairingHubProps> = ({
  selectedProfile,
  targetPlatform,
  onSelectDeviceSerial,
  onLogTelemetry,
}) => {
  const [activeTrack, setActiveTrack] = useState<ScannerTrackId>('all_hardware');

  // Unified Hardware & OSI L1–L7 State
  const [bridgeSnap, setBridgeSnap] = useState<UnifiedConsoleBridgeSnapshot>(() =>
    unifiedConsoleBridge.getSnapshot()
  );
  const [hostWsSnap, setHostWsSnap] = useState<HostWsSnapshot>(() =>
    sharedHostWsClient.getSnapshot()
  );
  const [roomSnap, setRoomSnap] = useState<SwitchboardRoomSnapshot>(() =>
    sharedSwitchboardRoom.getSnapshot()
  );
  const [osiReport, setOsiReport] = useState<OsiSevenLayerScanReport | null>(null);
  const [isScanningAll, setIsScanningAll] = useState(false);
  const [busyChannelId, setBusyChannelId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Wireless ADB mDNS + 6-Digit TLS Pairing State
  const [mdnsServices, setMdnsServices] = useState<DiscoveredMdnsAdbService[]>([]);
  const [isScanningMdns, setIsScanningMdns] = useState(false);
  const [pairAddr, setPairAddr] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [connectAddr, setConnectAddr] = useState('');
  const [wirelessBusy, setWirelessBusy] = useState(false);
  const [wirelessOutput, setWirelessOutput] = useState<string | null>(null);

  // Switchboard Room + 6-Tap Provisioning QR State
  const [roomCodeInput, setRoomCodeInput] = useState<string>(() => getOrCreateDefaultRoomCode());
  const [roomQrUrl, setRoomQrUrl] = useState<string>('');
  const [sixTapWifiSsid, setSixTapWifiSsid] = useState('');
  const [sixTapWifiPass, setSixTapWifiPass] = useState('');
  const [sixTapDpcUrl, setSixTapDpcUrl] = useState(() =>
    typeof window !== 'undefined'
      ? `${window.location.origin}/dpc/powerstage-dpc.apk`
      : 'https://powerstage.app/dpc/powerstage-dpc.apk'
  );
  const [sixTapQrUrl, setSixTapQrUrl] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Camera Barcode / QR / IMEI Scanner State
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scannedValue, setScannedValue] = useState<string | null>(null);
  const [manualBarcode, setManualBarcode] = useState('');

  // Live subscriptions
  useEffect(() => {
    const unsubBridge = unifiedConsoleBridge.subscribe(setBridgeSnap);
    const unsubWs = sharedHostWsClient.subscribe(setHostWsSnap);
    const unsubRoom = sharedSwitchboardRoom.subscribe(setRoomSnap);
    return () => {
      unsubBridge();
      unsubWs();
      unsubRoom();
    };
  }, []);

  // Generate Switchboard join QR whenever room code changes
  useEffect(() => {
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://powerstage.app';
    const joinUrl = `${origin}/?room=${encodeURIComponent(roomCodeInput.trim().toUpperCase())}`;
    let alive = true;
    QRCode.toDataURL(joinUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (alive) setRoomQrUrl(url);
      })
      .catch(() => {
        if (alive) setRoomQrUrl('');
      });
    return () => {
      alive = false;
    };
  }, [roomCodeInput]);

  // Generate Android 6-Tap Enterprise Provisioning QR
  const sixTapJson = useMemo(() => {
    const payload: Record<string, unknown> = {
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME':
        'com.powerstage.staging/.AdminReceiver',
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': sixTapDpcUrl.trim(),
      'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': true,
      'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
    };
    if (sixTapWifiSsid.trim()) {
      payload['android.app.extra.PROVISIONING_WIFI_SSID'] = sixTapWifiSsid.trim();
      if (sixTapWifiPass.trim()) {
        payload['android.app.extra.PROVISIONING_WIFI_PASSWORD'] = sixTapWifiPass.trim();
        payload['android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE'] = 'WPA';
      }
    }
    return JSON.stringify(payload);
  }, [sixTapDpcUrl, sixTapWifiSsid, sixTapWifiPass]);

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(sixTapJson, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (alive) setSixTapQrUrl(url);
      })
      .catch(() => {
        if (alive) setSixTapQrUrl('');
      });
    return () => {
      alive = false;
    };
  }, [sixTapJson]);

  const handleScanMdns = useCallback(async () => {
    setIsScanningMdns(true);
    setWirelessOutput(null);
    try {
      const snap = sharedHostWsClient.getSnapshot();
      if (!snap.connected || !snap.authenticated) {
        setMdnsServices([]);
        setWirelessOutput(
          'Host Companion Bridge (127.0.0.1:8765) is offline. Start the local bridge or use the optional Native Android APK to query live LAN mDNS (_adb-tls-connect._tcp.).'
        );
        return;
      }
      const res = await sharedHostWsClient.execRawAdb('mdns services');
      if (!res.ok) {
        setWirelessOutput(res.error || res.stderr || 'adb mdns services returned an error.');
        return;
      }
      const parsed = parseAdbMdnsServicesOutput(res.stdout || '');
      setMdnsServices(parsed);
      setWirelessOutput(
        parsed.length > 0
          ? `Discovered ${parsed.length} mDNS Wireless ADB service(s) on local subnet.`
          : 'No active Wireless Debugging services advertised on local subnet yet.'
      );
      onLogTelemetry?.(
        parsed.length > 0 ? 'success' : 'info',
        `mDNS scan found ${parsed.length} Wireless ADB endpoint(s).`,
        'adb mdns services'
      );
    } catch (err: any) {
      setWirelessOutput(err?.message || 'mDNS scan failed.');
    } finally {
      setIsScanningMdns(false);
    }
  }, [onLogTelemetry]);

  const handleScanEverything = useCallback(async () => {
    setIsScanningAll(true);
    setErrorMessage(null);
    setStatusMessage('Scanning OSI L1–L7 layers, 14 hardware channels, and Wi-Fi mDNS…');
    try {
      const [report] = await Promise.all([
        runOsiSevenLayerDeviceScan({
          selectedOem: selectedProfile,
          targetPlatform,
          includeLiveNetworkProbes: false,
        }),
        handleScanMdns(),
      ]);
      setOsiReport(report);
      setStatusMessage(
        `Scan complete in ${report.totalDurationMs}ms · ${report.detectedLayerCount}/7 OSI layers active · ${report.devices.length} target(s) discovered.`
      );
      onLogTelemetry?.(
        'success',
        `Unified scan completed: ${report.devices.length} target(s), ${report.detectedLayerCount}/7 OSI layers.`,
        'scan --all-layers'
      );
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unified hardware scan failed.');
      setStatusMessage(null);
    } finally {
      setIsScanningAll(false);
    }
  }, [handleScanMdns, onLogTelemetry, selectedProfile, targetPlatform]);

  // Run an initial passive scan when opening the screen
  useEffect(() => {
    void handleScanEverything();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConnectChannel = async (channelId: UnifiedBridgeChannelId) => {
    setBusyChannelId(channelId);
    setErrorMessage(null);
    try {
      const res = await unifiedConsoleBridge.connectChannel(channelId);
      if (res.ok) {
        setStatusMessage(`${channelId}: ${res.message}`);
        onLogTelemetry?.('success', `${channelId}: ${res.message}`, `connect ${channelId}`);
      } else {
        setErrorMessage(`${channelId}: ${res.message}`);
        onLogTelemetry?.('warn', `${channelId}: ${res.message}`, `connect ${channelId}`);
      }
      await unifiedConsoleBridge.probeAllChannels(true);
    } catch (err: any) {
      setErrorMessage(err?.message || `Unable to connect ${channelId}.`);
    } finally {
      setBusyChannelId(null);
    }
  };

  const handleSelectDiscoveredDevice = (device: DetectedOsiDevice) => {
    const identifier = device.serial || device.ipAddress || device.id;
    setTargetSerial(identifier);
    onSelectDeviceSerial?.(identifier);
    setStatusMessage(`Active target locked to ${device.label} (${identifier}).`);
    onLogTelemetry?.('action', `Selected scanned target ${device.label} (${identifier})`);
  };

  const handleWirelessPairAndConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pairAddr.trim() || !pairCode.trim()) return;
    setWirelessBusy(true);
    setWirelessOutput(null);
    try {
      const res = await sharedHostWsClient.pairWirelessAdb(
        pairAddr.trim(),
        pairCode.trim(),
        connectAddr.trim() || undefined
      );
      setWirelessOutput(
        res.ok
          ? res.stdout || `Paired with ${pairAddr.trim()} cleanly.`
          : res.error || res.stderr || 'Wireless ADB pairing failed.'
      );
      if (res.ok) {
        setPairCode('');
        await handleScanMdns();
      }
      onLogTelemetry?.(
        res.ok ? 'success' : 'warn',
        `Wireless ADB pair ${pairAddr.trim()}: ${res.ok ? 'OK' : res.error || 'failed'}`,
        `adb pair ${pairAddr.trim()}`
      );
    } catch (err: any) {
      setWirelessOutput(err?.message || 'Wireless ADB pairing failed.');
    } finally {
      setWirelessBusy(false);
    }
  };

  const handleDirectWirelessConnect = async (endpoint: string) => {
    const clean = endpoint.trim();
    if (!clean) return;
    setWirelessBusy(true);
    setWirelessOutput(null);
    try {
      const res = await sharedHostWsClient.execRawAdb(`connect ${clean}`);
      const msg = (res.stdout || res.stderr || res.error || '').trim();
      setWirelessOutput(msg || (res.ok ? `Connected to ${clean}` : `Failed to connect to ${clean}`));
      if (res.ok) {
        await sharedHostWsClient.refreshDevices();
        setTargetSerial(clean);
        onSelectDeviceSerial?.(clean);
      }
      onLogTelemetry?.(
        res.ok ? 'success' : 'warn',
        `adb connect ${clean}: ${msg || (res.ok ? 'connected' : 'failed')}`,
        `adb connect ${clean}`
      );
    } catch (err: any) {
      setWirelessOutput(err?.message || `Failed to connect to ${clean}.`);
    } finally {
      setWirelessBusy(false);
    }
  };

  const handleAutoConnectAllWireless = async () => {
    setWirelessBusy(true);
    setWirelessOutput(null);
    try {
      const res = await sharedHostWsClient.autoConnectWirelessAdb();
      await internalCentralBrainRuntime.pollMdnsWirelessAdb();
      setWirelessOutput(res.stdout || (res.ok ? 'Wireless ADB endpoints connected.' : 'No Wireless Debugging endpoints responded.'));
      await handleScanMdns();
    } catch (err: any) {
      setWirelessOutput(err?.message || 'Auto-connect failed.');
    } finally {
      setWirelessBusy(false);
    }
  };

  const handleToggleRoom = async () => {
    if (roomSnap.connected) {
      sharedSwitchboardRoom.disconnect();
      setStatusMessage('Disconnected from Switchboard pairing room.');
      return;
    }
    const clean = roomCodeInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
    if (!clean) return;
    setRoomCodeInput(clean);
    saveRoomCode(clean);
    await internalCentralBrainRuntime.runOrderedPipeline(
      {
        domain: 'connect',
        channelId: 'switchboard_wss',
        operation: `switchboard:join:${clean}`,
        ownerFeature: 'UnifiedScannerPairingHub·Room',
      },
      async () => {
        sharedSwitchboardRoom.connect({
          room: clean,
          role: 'browser_console',
          deviceName: 'PowerStage Scanner Hub',
          transports: ['switchboard_wss'],
        });
      }
    );
    setStatusMessage(`Joined Switchboard room ${clean}.`);
    onLogTelemetry?.('action', `Joined Switchboard pairing room ${clean}`);
  };

  // Camera Barcode / QR / IMEI live scanner loop
  useEffect(() => {
    if (activeTrack !== 'camera_barcode' || !cameraActive) return;

    let stream: MediaStream | null = null;
    let timer: number | null = null;
    let cancelled = false;

    const start = async () => {
      setCameraError(null);
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Camera access is not available in this browser.');
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        const BarcodeDetectorCtor = (window as any).BarcodeDetector;
        const detector = BarcodeDetectorCtor
          ? new BarcodeDetectorCtor({
              formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'upc_a'],
            })
          : null;

        let inFlight = false;
        timer = window.setInterval(async () => {
          if (cancelled || inFlight) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (!video || !canvas || video.readyState < 2) return;
          inFlight = true;
          try {
            const w = video.videoWidth || 640;
            const h = video.videoHeight || 480;
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.drawImage(video, 0, 0, w, h);

            if (detector) {
              const codes = await detector.detect(canvas);
              if (cancelled) return;
              if (codes && codes.length > 0 && codes[0].rawValue) {
                setScannedValue(String(codes[0].rawValue));
                return;
              }
            }
            const imgData = ctx.getImageData(0, 0, w, h);
            const qr = jsQR(imgData.data, w, h);
            if (!cancelled && qr?.data) {
              setScannedValue(qr.data);
            }
          } catch {
            // Keep scanning frame-by-frame
          } finally {
            inFlight = false;
          }
        }, 350);
      } catch (err: any) {
        setCameraError(formatHardwarePolicyError('Camera', err));
        setCameraActive(false);
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [activeTrack, cameraActive]);

  const copyText = (text: string, key: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const liveChannelCount = useMemo(
    () => bridgeSnap.channels.filter((c) => c.status === 'connected').length,
    [bridgeSnap.channels]
  );

  const usbChannelCards = useMemo(
    () => bridgeSnap.channels.filter((c) => DIRECT_USB_CHANNELS.includes(c.id)),
    [bridgeSnap.channels]
  );

  const imeiIsValid = useMemo(() => {
    const val = (scannedValue || manualBarcode).trim();
    return val ? validateLuhnImei(val) : false;
  }, [scannedValue, manualBarcode]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5 text-zinc-900 dark:text-zinc-100">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            <Radar className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Unified Discovery &amp; Pairing</span>
            <span>·</span>
            <span>USB · mDNS · LAN · BLE/HID · QR · Camera</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Device Scanner &amp; Pairing Hub
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-3xl">
            Every scanning and pairing method in one screen — OSI L1–L7 hardware probing, USB-C/ADB/Fastboot,
            Android 11+ Wireless mDNS + 6-digit TLS pairing, LAN Radar &amp; Wake-on-LAN, Bluetooth/HID, Optical
            QR, Remote Switchboard Room, and Camera Barcode/IMEI scanning.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleScanEverything()}
            disabled={isScanningAll}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanningAll ? 'animate-spin' : ''}`} />
            {isScanningAll ? 'Scanning All Layers…' : 'Scan All Layers & Channels'}
          </button>
          <button
            type="button"
            onClick={() => void handleAutoConnectAllWireless()}
            disabled={wirelessBusy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:bg-zinc-50 dark:hover:bg-zinc-900 transition whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Wifi className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            Auto-Connect mDNS
          </button>
        </div>
      </div>

      {/* Feedback Strips */}
      {errorMessage && (
        <div className="px-4 py-2.5 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-2">
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="font-mono text-[11px] underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}
      {statusMessage && (
        <div className="px-4 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 text-xs text-zinc-700 dark:text-zinc-300 flex items-center justify-between gap-2">
          <span className="font-mono">{statusMessage}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="font-mono text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Compact 4-Metric Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5">
          <div className="text-xs text-zinc-500">Discovered Devices</div>
          <div className="mt-1 text-lg font-semibold font-mono tabular-nums">
            {osiReport?.devices.length ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-zinc-500">
            {osiReport?.detectedLayerCount ?? 0}/7 OSI layers live
          </div>
        </div>

        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5">
          <div className="text-xs text-zinc-500">Connected Transports</div>
          <div className="mt-1 text-lg font-semibold font-mono tabular-nums">
            {liveChannelCount} / {bridgeSnap.channels.length}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-zinc-500">
            Host Bridge: {hostWsSnap.authenticated ? 'Online' : 'Offline'}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5">
          <div className="text-xs text-zinc-500">Wireless mDNS Services</div>
          <div className="mt-1 text-lg font-semibold font-mono tabular-nums">
            {mdnsServices.length}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-zinc-500">
            _adb-tls-connect._tcp.
          </div>
        </div>

        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5">
          <div className="text-xs text-zinc-500">Switchboard Room</div>
          <div className="mt-1 text-lg font-semibold font-mono tabular-nums">
            {roomSnap.connected ? roomSnap.room : 'Standby'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-zinc-500">
            {roomSnap.peers.length} remote peer(s)
          </div>
        </div>
      </div>

      {/* Unified Track Selector */}
      <div className="flex flex-wrap items-center gap-1 border-b border-zinc-200 dark:border-zinc-800">
        {(
          [
            { id: 'all_hardware', label: 'All Hardware & OSI (L1–L7)', icon: Usb },
            { id: 'wireless_mdns', label: 'Wireless ADB & mDNS', icon: Wifi },
            { id: 'lan_radar', label: 'LAN Radar & Wake-on-LAN', icon: Radar },
            { id: 'ble_hid', label: 'BLE & HID Hardware', icon: Bluetooth },
            { id: 'optical_room_qr', label: 'Optical QR, Room & 6-Tap', icon: QrCode },
            { id: 'camera_barcode', label: 'Camera Barcode & IMEI', icon: ScanBarcode },
          ] as Array<{ id: ScannerTrackId; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTrack === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTrack(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 transition whitespace-nowrap shrink-0 -mb-px cursor-pointer ${
                active
                  ? 'border-blue-600 dark:border-blue-400 text-zinc-950 dark:text-zinc-50'
                  : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TRACK 1: ALL HARDWARE & OSI L1-L7 SCANNER */}
      {activeTrack === 'all_hardware' && (
        <section className="space-y-5">
          {/* Discovered Devices Table */}
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">Discovered Targets (Live Multi-Layer Scan)</h2>
                <p className="text-xs text-zinc-500">
                  USB, Host ADB, Wireless mDNS, LAN, and active device profiles merged in one list.
                </p>
              </div>
              <span className="text-xs font-mono text-zinc-500">
                {osiReport ? `${osiReport.devices.length} target(s)` : 'Scanning…'}
              </span>
            </div>

            {!osiReport || osiReport.devices.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-200 dark:border-zinc-800 p-5 text-xs text-zinc-500 text-center">
                No active hardware targets detected yet. Connect a USB cable below or switch to Wireless ADB &amp; mDNS.
              </div>
            ) : (
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg">
                {osiReport.devices.map((dev) => (
                  <div
                    key={dev.id}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 text-xs">
                        <Smartphone className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span className="font-semibold text-sm">{dev.label}</span>
                        <span className="text-zinc-400">·</span>
                        <span className={`font-mono uppercase font-medium ${statusTone(dev.connectionState)}`}>
                          {dev.connectionState.replace('_', ' ')}
                        </span>
                        <span className="text-zinc-400">·</span>
                        <span className="font-mono text-zinc-500">{dev.transportLabel}</span>
                      </div>
                      <div className="text-xs text-zinc-600 dark:text-zinc-400 truncate">
                        {dev.subtitle}
                        {dev.serial ? ` · Serial: ${dev.serial}` : ''}
                        {dev.ipAddress ? ` · IP: ${dev.ipAddress}` : ''}
                      </div>
                      <div className="text-[11px] font-mono text-zinc-500">
                        OSI Layers: {dev.detectedLayers.map((l) => `L${l}`).join(' · ')}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSelectDiscoveredDevice(dev)}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
                    >
                      Lock Target
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Direct USB / Serial / iOS / Native Hardware Pairing Deck */}
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3">
            <div>
              <h2 className="text-sm font-semibold">Direct Hardware &amp; Cable Pairing Channels</h2>
              <p className="text-xs text-zinc-500">
                Pair WebUSB ADB, Fastboot, Host Bridge (8765), Apple iOS usbmuxd, WebSerial UART, or WebHID directly.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {usbChannelCards.map((ch) => (
                <div
                  key={ch.id}
                  className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3.5 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold truncate">{ch.label}</span>
                      <span className={`text-[11px] font-mono uppercase shrink-0 ${statusTone(ch.status)}`}>
                        {ch.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-500 line-clamp-2">{ch.detail}</p>
                    <div className="text-[11px] font-mono text-zinc-400 truncate">
                      {ch.endpointSummary}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleConnectChannel(ch.id)}
                    disabled={busyChannelId !== null || ch.status === 'unsupported'}
                    className="w-full px-3 py-1.5 text-xs font-medium rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 transition whitespace-nowrap cursor-pointer"
                  >
                    {busyChannelId === ch.id
                      ? 'Pairing…'
                      : ch.status === 'connected'
                        ? 'Reconnect / Probe'
                        : 'Pair / Connect'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* OSI 7-Layer Health Strip */}
          {osiReport && (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">OSI 7-Layer Hardware Stack Probe (L1–L7)</h2>
                <span className="text-xs font-mono text-zinc-500">
                  {osiReport.detectedLayerCount} detected · {osiReport.readyLayerCount} ready
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2">
                {osiReport.layers.map((layer) => (
                  <div
                    key={layer.code}
                    className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="font-semibold">{layer.code}</span>
                      <span className={`text-[10px] uppercase ${statusTone(layer.status)}`}>
                        {layer.status}
                      </span>
                    </div>
                    <div className="text-xs font-medium truncate">{layer.name}</div>
                    <div className="text-[11px] text-zinc-500 line-clamp-2">{layer.summary}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* TRACK 2: WIRELESS ADB & mDNS DISCOVERY + 6-DIGIT TLS PAIRING */}
      {activeTrack === 'wireless_mdns' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Discovered mDNS Services */}
          <div className="lg:col-span-7 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">
                  Live Android 11+ Wireless mDNS Discovery (<code className="font-mono text-xs">adb mdns services</code>)
                </h2>
                <p className="text-xs text-zinc-500">
                  Detects <span className="font-mono">_adb-tls-connect._tcp.</span> and{' '}
                  <span className="font-mono">_adb-tls-pairing._tcp.</span> on your Wi-Fi subnet.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleScanMdns()}
                  disabled={isScanningMdns}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isScanningMdns ? 'animate-spin' : ''}`} />
                  Scan mDNS
                </button>
                <button
                  type="button"
                  onClick={() => void handleAutoConnectAllWireless()}
                  disabled={wirelessBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  Auto-Connect All
                </button>
              </div>
            </div>

            {wirelessOutput && (
              <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 text-xs font-mono text-zinc-700 dark:text-zinc-300">
                {wirelessOutput}
              </div>
            )}

            {mdnsServices.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-200 dark:border-zinc-800 p-6 text-xs text-zinc-500 text-center space-y-1">
                <div>No Wireless Debugging endpoints discovered on LAN yet.</div>
                <div className="text-[11px]">
                  On the phone: Developer Options → Wireless Debugging → ON (same Wi-Fi network as Host Bridge).
                </div>
              </div>
            ) : (
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg">
                {mdnsServices.map((svc) => {
                  const isPair = svc.serviceType === '_adb-tls-pairing._tcp';
                  return (
                    <div
                      key={`${svc.instanceName}-${svc.endpoint}`}
                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="text-xs font-mono font-semibold truncate">
                          {svc.instanceName}
                        </div>
                        <div className="text-xs font-mono text-zinc-500">
                          {svc.serviceType} · <span className="text-zinc-900 dark:text-zinc-100">{svc.endpoint}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (isPair) {
                            setPairAddr(svc.endpoint);
                          } else {
                            setConnectAddr(svc.endpoint);
                            void handleDirectWirelessConnect(svc.endpoint);
                          }
                        }}
                        disabled={wirelessBusy}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isPair ? 'Use for 6-Digit Pair' : 'Connect Now'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Host Bridge Connected Wireless Devices */}
            {hostWsSnap.devices.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <div className="text-xs font-mono uppercase tracking-wider text-zinc-500">
                  Active Host Bridge ADB Devices ({hostWsSnap.devices.length})
                </div>
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg">
                  {hostWsSnap.devices.map((d) => (
                    <div key={d.serial} className="px-3 py-2 flex items-center justify-between text-xs font-mono">
                      <span>
                        {d.serial} · <span className="text-emerald-600 dark:text-emerald-400">{d.state}</span>
                        {d.model ? ` · ${d.model}` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setTargetSerial(d.serial);
                          onSelectDeviceSerial?.(d.serial);
                          setStatusMessage(`Active target locked to ${d.serial}.`);
                        }}
                        className="text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                      >
                        Select
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 6-Digit TLS Pairing & Direct IP:Port Connect Form */}
          <div className="lg:col-span-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-5">
            <form onSubmit={handleWirelessPairAndConnect} className="space-y-3">
              <div>
                <h2 className="text-sm font-semibold">Android 11+ 6-Digit Wireless Pairing</h2>
                <p className="text-xs text-zinc-500">
                  On phone: Wireless Debugging → Pair device with pairing code.
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Pairing IP &amp; Port
                </label>
                <input
                  type="text"
                  placeholder="10.137.228.52:37841"
                  value={pairAddr}
                  onChange={(e) => setPairAddr(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  6-Digit Pairing Code
                </label>
                <input
                  type="text"
                  placeholder="482910"
                  value={pairCode}
                  onChange={(e) => setPairCode(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                  Connect IP &amp; Port (optional — auto-connects right after pairing)
                </label>
                <input
                  type="text"
                  placeholder="10.137.228.52:41721"
                  value={connectAddr}
                  onChange={(e) => setConnectAddr(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
              </div>
              <button
                type="submit"
                disabled={wirelessBusy}
                className="w-full px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition whitespace-nowrap cursor-pointer"
              >
                {wirelessBusy ? 'Pairing…' : 'Pair & Authorize Device'}
              </button>
            </form>

            <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 space-y-2.5">
              <div className="text-xs font-semibold">Direct TCP/TLS Connect (Already Paired)</div>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="10.137.228.52:41721"
                  value={connectAddr}
                  onChange={(e) => setConnectAddr(e.target.value)}
                  className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
                <button
                  type="button"
                  onClick={() => void handleDirectWirelessConnect(connectAddr)}
                  disabled={wirelessBusy || !connectAddr.trim()}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Connect
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TRACK 3: LAN NETWORK RADAR & WAKE-ON-LAN */}
      {activeTrack === 'lan_radar' && (
        <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5">
          <NetworkRadarAndWolPanel
            wsConnected={Boolean(hostWsSnap.connected && hostWsSnap.authenticated)}
            onLogTelemetry={onLogTelemetry}
          />
        </section>
      )}

      {/* TRACK 4: BLE & HID HARDWARE */}
      {activeTrack === 'ble_hid' && (
        <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5">
          <BleAndHidPanel onLogTelemetry={onLogTelemetry} />
        </section>
      )}

      {/* TRACK 5: OPTICAL QR, SWITCHBOARD ROOM & 6-TAP PROVISIONING QR */}
      {activeTrack === 'optical_room_qr' && (
        <section className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Remote Switchboard Room Pairing */}
            <div className="lg:col-span-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">Remote Switchboard Room Pairing</h2>
                  <p className="text-xs text-zinc-500">
                    Link remote devices or pocket controllers over WSS with a shared Room Code.
                  </p>
                </div>
                <span className={`text-xs font-mono uppercase ${roomSnap.connected ? 'text-emerald-600 dark:text-emerald-400' : 'text-zinc-500'}`}>
                  {roomSnap.connected ? 'Live' : 'Standby'}
                </span>
              </div>

              <div className="flex flex-col sm:flex-row gap-4 items-center">
                <div className="p-2 bg-white rounded-lg border border-zinc-200 shrink-0">
                  {roomQrUrl ? (
                    <img src={roomQrUrl} alt="Switchboard Room QR" className="w-36 h-36 object-contain" />
                  ) : (
                    <div className="w-36 h-36 flex items-center justify-center text-zinc-400">
                      <QrCode className="w-8 h-8" />
                    </div>
                  )}
                </div>
                <div className="flex-1 w-full space-y-2.5">
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    Room Code
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={roomCodeInput}
                      onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                      className="flex-1 px-3 py-2 text-xs font-mono uppercase rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    />
                    <button
                      type="button"
                      onClick={() => void handleToggleRoom()}
                      className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                        roomSnap.connected
                          ? 'border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400'
                          : 'bg-blue-600 hover:bg-blue-700 text-white'
                      }`}
                    >
                      {roomSnap.connected ? (
                        <span className="inline-flex items-center gap-1">
                          <Unplug className="w-3.5 h-3.5" /> Leave
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <Radio className="w-3.5 h-3.5" /> Join Room
                        </span>
                      )}
                    </button>
                  </div>
                  <div className="text-xs text-zinc-500 font-mono">
                    Peers in room: {roomSnap.peers.length}
                    {roomSnap.peers.length > 0 &&
                      ` (${roomSnap.peers.map((p) => p.deviceName).join(', ')})`}
                  </div>
                </div>
              </div>
            </div>

            {/* Android 6-Tap Enterprise Provisioning QR */}
            <div className="lg:col-span-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">Android 6-Tap Provisioning QR</h2>
                  <p className="text-xs text-zinc-500">
                    Tap the factory Welcome screen 6 times and scan to enroll Device Owner + Wi-Fi.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(sixTapJson, 'sixtap')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                >
                  {copiedKey === 'sixtap' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey === 'sixtap' ? 'Copied JSON' : 'Copy JSON'}
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-4 items-center">
                <div className="p-2 bg-white rounded-lg border border-zinc-200 shrink-0">
                  {sixTapQrUrl ? (
                    <img src={sixTapQrUrl} alt="Android 6-Tap Provisioning QR" className="w-36 h-36 object-contain" />
                  ) : (
                    <div className="w-36 h-36 flex items-center justify-center text-zinc-400">
                      <QrCode className="w-8 h-8" />
                    </div>
                  )}
                </div>
                <div className="flex-1 w-full space-y-2">
                  <input
                    type="text"
                    placeholder="Wi-Fi SSID (optional)"
                    value={sixTapWifiSsid}
                    onChange={(e) => setSixTapWifiSsid(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                  />
                  <input
                    type="password"
                    placeholder="Wi-Fi Password (optional)"
                    value={sixTapWifiPass}
                    onChange={(e) => setSixTapWifiPass(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                  />
                  <input
                    type="url"
                    placeholder="DPC APK Download URL"
                    value={sixTapDpcUrl}
                    onChange={(e) => setSixTapDpcUrl(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Animated Optical Two-Way QR Bridge */}
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5">
            <OpticalTwoWayBridgePanel
              selectedProfile={selectedProfile}
              onLogTelemetry={onLogTelemetry}
            />
          </div>
        </section>
      )}

      {/* TRACK 6: CAMERA BARCODE / QR / IMEI SCANNER */}
      {activeTrack === 'camera_barcode' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">Live Camera Barcode, QR &amp; IMEI Scanner</h2>
                <p className="text-xs text-zinc-500">
                  Reads device box barcodes, IMEI labels, serial stickers, and QR pairing payloads.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCameraActive((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                  cameraActive
                    ? 'border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400'
                    : 'bg-blue-600 hover:bg-blue-700 text-white'
                }`}
              >
                {cameraActive ? (
                  <>
                    <CameraOff className="w-3.5 h-3.5" /> Stop Camera
                  </>
                ) : (
                  <>
                    <Camera className="w-3.5 h-3.5" /> Start Camera
                  </>
                )}
              </button>
            </div>

            {cameraError && (
              <div className="p-3 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
                {cameraError}
              </div>
            )}

            <div className="relative aspect-video rounded-lg overflow-hidden bg-zinc-950 border border-zinc-800 flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
              />
              <canvas ref={canvasRef} className="hidden" />
              {!cameraActive && (
                <div className="text-center space-y-2 p-6 text-zinc-400">
                  <Scan className="w-8 h-8 mx-auto opacity-60" />
                  <div className="text-xs">Click Start Camera to scan barcodes, IMEIs, or QR codes</div>
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold">Decoded Result &amp; Luhn IMEI Verification</h2>
              <p className="text-xs text-zinc-500">
                Or paste/type a 15-digit IMEI or serial number manually.
              </p>
            </div>

            <input
              type="text"
              placeholder="Paste or scan IMEI / Serial / QR payload"
              value={scannedValue ?? manualBarcode}
              onChange={(e) => {
                setScannedValue(null);
                setManualBarcode(e.target.value);
              }}
              className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900"
            />

            {(scannedValue || manualBarcode.trim()) && (
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono text-zinc-500">Captured Value</span>
                  {imeiIsValid ? (
                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                      <ShieldCheck className="w-3.5 h-3.5" /> Valid 15-Digit IMEI (Luhn)
                    </span>
                  ) : (
                    <span className="font-mono text-zinc-500">Serial / Payload</span>
                  )}
                </div>
                <div className="font-mono text-xs break-all select-all">
                  {scannedValue || manualBarcode.trim()}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => copyText((scannedValue || manualBarcode).trim(), 'barcode')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 whitespace-nowrap cursor-pointer"
                  >
                    {copiedKey === 'barcode' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === 'barcode' ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const val = (scannedValue || manualBarcode).trim();
                      setTargetSerial(val);
                      onSelectDeviceSerial?.(val);
                      setStatusMessage(`Active target set to scanned ID ${val}.`);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap cursor-pointer"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    Use as Target ID
                  </button>
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 space-y-1">
              <div className="flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                Supports Code 128, Code 39, EAN-13, UPC-A, and QR Codes
              </div>
              <p>
                Automatically verifies 15-digit IMEIs with the IEEE Luhn checksum and lets you lock the scanned ID directly as your active staging target.
              </p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};

export default UnifiedScannerPairingHub;
