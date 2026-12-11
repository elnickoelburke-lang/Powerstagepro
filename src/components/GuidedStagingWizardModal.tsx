/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Usb,
  Smartphone,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  X,
  ArrowRight,
  RefreshCw,
  Download,
  Copy,
  Check,
  Laptop,
  Zap,
  Key,
  Settings,
  Bell,
  ChevronLeft,
  Wifi,
  ExternalLink,
  Cpu,
  Terminal,
  Send,
  Upload,
  HardDrive,
  Folder,
  FileText,
  BatteryCharging,
  QrCode,
  Radio,
  Globe,
  Activity,
  Server,
  Volume2,
} from 'lucide-react';
import { OEMProfile } from '../types';
import {
  sharedWebUsbAdb,
  LiveAdbSessionInfo,
  AdbRsaKeyInfo,
} from '../utils/webUsbAdbTransport';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import {
  HostBridgeConfig,
  HostBridgeStatus,
  loadHostBridgeConfig,
  saveHostBridgeConfig,
  normalizeHostBridgeUrl,
  pingHostBridge,
  executeHostBridgeCommand,
  generateHostBridgeNodeScript,
  generateTermuxFindAndRunOneLiner,
} from '../utils/dualPlaneCommandBus';
import { sharedSwitchboardRoom } from '../utils/switchboardRoomClient';
import {
  unifiedConsoleBridge,
  type UnifiedBridgeChannelId,
  type UnifiedConsoleBridgeSnapshot,
} from '../utils/unifiedConsoleBridge';
import { unifiedTransportMesh } from '../utils/unifiedTransportMesh';
import { hotspotControlService } from '../utils/hotspotControlService';
import { networkTransportClient } from '../utils/networkTransportClient';
import type { TabKey } from './TopNav';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import {
  probeAnyUsbDevice,
  probeMtpDeviceInfo,
  sendFileViaMtp,
  switchPhoneToAoaAccessoryMode,
  probeUniversalHidDevices,
  testOpenHidDeviceSafe,
  closeUsbDeviceSafe,
  getSafeNavigatorUsb,
  getSafeNavigatorHid,
  safeHex,
  UniversalUsbProbeReport,
  HidProbeDeviceSummary,
} from '../utils/universalUsbConnector';
import { serialPortBridge, WebSerialPortBridge } from '../utils/webSerialManager';
import {
  sharedWebUsbFastboot,
  FastbootSessionInfo,
} from '../utils/webUsbFastbootTransport';
import { AnimatedSuccessCheckmark } from './AnimatedSuccessCheckmark';

export type StagingIntentId =
  | 'exit_setup'
  | 'flag_setup_complete'
  | 'launch_deferred_setup'
  | 'pair_usb'
  | 'alt_usb'
  | 'apply_permissions'
  | 'decline_setup_only'
  | 'shortcut_settings'
  | 'shortcut_notifications'
  | 'hub_setup';

export interface StagingIntentRequest {
  id: StagingIntentId;
  autoGrantPermissions?: boolean;
}

type WizardStage =
  | 'usb_connect'
  | 'alt_usb'
  | 'rsa_trust'
  | 'hch_setup'
  | 'adb_target'
  | 'confirm_intent'
  | 'executing'
  | 'completed'
  | 'error';

interface AdbTargetDevice {
  serial: string;
  state: 'device' | 'unauthorized' | 'offline' | 'unknown';
  detail: string;
}

interface GuidedStagingWizardModalProps {
  intent: StagingIntentRequest | null;
  selectedProfile: OEMProfile;
  onClose: () => void;
  onOpenSixTapQr?: () => void;
  onOpenTransportTab?: (tab: TabKey) => void;
  onSetupExitCompleted: (telemetry: {
    durationMs: number;
    stdout: string;
    transportLabel: string;
  }) => void;
  onAdbConnected: (session?: LiveAdbSessionInfo | null) => void;
  onShortcutCompleted?: (shortcut: 'settings' | 'notifications') => void;
  onHostBridgeStatusChange?: (status: HostBridgeStatus) => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

interface IntentMeta {
  title: string;
  subtitle: string;
  confirmButtonLabel: string;
  confirmDescription: string;
  commandPreview?: string;
  completedTitle: string;
  icon: React.ComponentType<{ className?: string }>;
}

function getIntentMeta(intent: StagingIntentRequest, profile: OEMProfile): IntentMeta {
  switch (intent.id) {
    case 'exit_setup':
      return {
        title: 'Exit Setup Wizard & Open Home Screen',
        subtitle: `Direct staging for ${profile.name}`,
        confirmButtonLabel: 'Confirm: Exit Setup Wizard Now',
        confirmDescription: `Marks device_provisioned=1 and user_setup_complete=1, disables ${profile.setupPackage}, launches the Home screen, and verifies Android flags.`,
        completedTitle: 'Home Launcher Active',
        icon: Zap,
      };
    case 'flag_setup_complete':
      return {
        title: 'Flag Setup Complete (Settings Only)',
        subtitle: 'Clean 2-line ADB developer settings completion',
        confirmButtonLabel: 'Confirm: Write Setup Complete Flags',
        confirmDescription:
          'Sets user_setup_complete=1 and device_provisioned=1 via Android settings without disabling or force-stopping Setup Wizard packages.',
        commandPreview:
          'adb shell settings put secure user_setup_complete 1\nadb shell settings put global device_provisioned 1',
        completedTitle: 'Setup Flags Committed',
        icon: Terminal,
      };
    case 'launch_deferred_setup':
      return {
        title: 'Launch Deferred Setup Activity',
        subtitle: 'Developer ADB intent for Google Setup Wizard',
        confirmButtonLabel: 'Confirm: Launch Deferred Setup',
        confirmDescription:
          'Starts Google Setup Wizard deferred onboarding activity directly on the connected Android device.',
        commandPreview:
          'adb shell am start -a android.intent.action.MAIN -n com.google.android.setupwizard/.deferred.DeferredSetupWizardActivity',
        completedTitle: 'Deferred Setup Launched',
        icon: Send,
      };
    case 'pair_usb':
      return {
        title: 'Pair & Verify Target Phone',
        subtitle: 'Direct Chrome USB-C OTG or Local Hub link',
        confirmButtonLabel: 'Confirm: Verify Device Connection',
        confirmDescription: `Queries live model, serial number, and provisioning state on ${profile.name}.`,
        completedTitle: 'Phone Connected & Ready',
        icon: Usb,
      };
    case 'alt_usb':
      return {
        title: 'Alternative USB & Non-ADB Modes',
        subtitle: 'Connect via Serial AT Modem, Unfiltered USB / MTP / AOA, Fastboot, or WebHID',
        confirmButtonLabel: 'Confirm: Verify Device Connection',
        confirmDescription: `Inspects and communicates over non-ADB USB protocols on ${profile.name}.`,
        completedTitle: 'USB Hardware Link Verified',
        icon: Cpu,
      };
    case 'apply_permissions':
      return {
        title: 'Apply Staging Permission Policy',
        subtitle: `Grant PowerStage & disable ${profile.setupPackage}`,
        confirmButtonLabel: 'Confirm: Apply Permission Policy',
        confirmDescription: `Grants WRITE_SECURE_SETTINGS & GET_USAGE_STATS to PowerStage and declines ${profile.setupPackage} overlays.`,
        completedTitle: 'Permission Policy Applied',
        icon: Key,
      };
    case 'decline_setup_only':
      return {
        title: 'Decline Setup Wizard Only',
        subtitle: `Restrict ${profile.setupPackage}`,
        confirmButtonLabel: 'Confirm: Decline Setup Wizard',
        confirmDescription: `Disables ${profile.setupPackage} for user 0 and denies SYSTEM_ALERT_WINDOW on the attached handset.`,
        completedTitle: 'Setup Wizard Disabled',
        icon: Key,
      };
    case 'shortcut_settings':
      return {
        title: 'Open Target Phone Settings',
        subtitle: 'Remote Settings activity launch',
        confirmButtonLabel: 'Confirm: Open Android Settings',
        confirmDescription: 'Dispatches am start -a android.settings.SETTINGS directly to the connected phone.',
        completedTitle: 'Android Settings Opened',
        icon: Settings,
      };
    case 'shortcut_notifications':
      return {
        title: 'Expand Target Notification Shade',
        subtitle: 'Remote status bar control',
        confirmButtonLabel: 'Confirm: Expand Notifications',
        confirmDescription: 'Dispatches cmd statusbar expand-notifications directly to the connected phone.',
        completedTitle: 'Notifications Expanded',
        icon: Bell,
      };
    case 'hub_setup':
    default:
      return {
        title: 'Connect Local Hub or Companion',
        subtitle: 'Use Termux on this Android device, Wireless ADB, or Desktop PC',
        confirmButtonLabel: 'Confirm: Hub Link Ready',
        confirmDescription: 'Verifies live connection state and returns you to the Staging Hub ready to stage.',
        completedTitle: 'Hub Link Verified',
        icon: Laptop,
      };
  }
}

function extractPortFromUrl(url: string): number {
  try {
    const normalized = normalizeHostBridgeUrl(url);
    if (!normalized) return 8765;
    const parsed = new URL(normalized);
    if (parsed.port) {
      const n = Number(parsed.port);
      if (Number.isInteger(n) && n > 0 && n <= 65535) return n;
    }
  } catch {
    // use default port
  }
  return 8765;
}

function parseAdbDevicesOutput(stdout: string): AdbTargetDevice[] {
  const lines = (stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('List of devices') && !l.startsWith('*'));
  const devices: AdbTargetDevice[] = [];
  for (const line of lines) {
    const parts = line.split(/\s+/);
    if (parts.length >= 2) {
      const serial = parts[0];
      const rawState = parts[1];
      const state: AdbTargetDevice['state'] =
        rawState === 'device' || rawState === 'unauthorized' || rawState === 'offline'
          ? rawState
          : 'unknown';
      devices.push({
        serial,
        state,
        detail: parts.slice(2).join(' '),
      });
    }
  }
  return devices;
}

export const GuidedStagingWizardModal: React.FC<GuidedStagingWizardModalProps> = ({
  intent,
  selectedProfile,
  onClose,
  onOpenSixTapQr,
  onOpenTransportTab,
  onSetupExitCompleted,
  onAdbConnected,
  onShortcutCompleted,
  onHostBridgeStatusChange,
  onLogTelemetry,
}) => {
  const [stage, setStage] = useState<WizardStage>('usb_connect');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [usbSession, setUsbSession] = useState<LiveAdbSessionInfo | null>(() =>
    sharedWebUsbAdb.getSessionInfo()
  );
  const [pairedUsbCount, setPairedUsbCount] = useState<number>(0);
  const [isIframeBlockedUsb, setIsIframeBlockedUsb] = useState<boolean>(false);
  const [isWebUsbUnsupported, setIsWebUsbUnsupported] = useState<boolean>(false);
  const [isWebHidUnsupported, setIsWebHidUnsupported] = useState<boolean>(false);

  // Unified 14-Channel Transport Selector & Wireless/Protocol State
  const [bridgeSnapshot, setBridgeSnapshot] = useState<UnifiedConsoleBridgeSnapshot>(() =>
    unifiedConsoleBridge.getSnapshot()
  );
  const [transportFilter, setTransportFilter] = useState<
    'all' | 'wireless' | 'protocols' | 'usb'
  >('all');
  const [activeBridgeChannel, setActiveBridgeChannel] =
    useState<UnifiedBridgeChannelId | null>(null);
  const [connectingChannelId, setConnectingChannelId] =
    useState<UnifiedBridgeChannelId | null>(null);
  const [switchboardRoomInput, setSwitchboardRoomInput] = useState<string>(
    () => sharedSwitchboardRoom.getSnapshot().room || 'PSLAB01'
  );
  const [hotspotIpInput, setHotspotIpInput] = useState<string>(
    () => hotspotControlService.getState().targetGatewayIp || '192.168.43.1'
  );
  const [networkTargetIpInput, setNetworkTargetIpInput] = useState<string>(
    () => networkTransportClient.getState().prefs.targetHost || '127.0.0.1'
  );
  const [transportFeedback, setTransportFeedback] = useState<{
    ok: boolean;
    text: string;
    channelId?: UnifiedBridgeChannelId;
  } | null>(null);

  // Integrated Host Companion Hub (HCH) & Wireless ADB setup state
  const [hostConfig, setHostConfig] = useState<HostBridgeConfig>(() => loadHostBridgeConfig());
  const [hostStatus, setHostStatus] = useState<HostBridgeStatus>({ online: false });
  const [hchPlatform, setHchPlatform] = useState<'android_termux' | 'desktop'>('android_termux');
  const [showAdvancedConfig, setShowAdvancedConfig] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [hchCheckCount, setHchCheckCount] = useState<number>(0);

  // Hub ADB target pairing state (USB or Wireless Debugging)
  const [hubDevices, setHubDevices] = useState<AdbTargetDevice[]>([]);
  const [wirelessPairHost, setWirelessPairHost] = useState<string>('127.0.0.1:37000');
  const [wirelessPairCode, setWirelessPairCode] = useState<string>('');
  const [wirelessConnectHost, setWirelessConnectHost] = useState<string>('127.0.0.1:5555');
  const [wirelessStatus, setWirelessStatus] = useState<string>('');

  // Completion output
  const [completionInfo, setCompletionInfo] = useState<{
    durationMs: number;
    stdout: string;
    transportLabel: string;
  } | null>(null);

  // WebADB RSA confirmation & key management state
  const [rsaKeyInfo, setRsaKeyInfo] = useState<AdbRsaKeyInfo | null>(null);
  const [awaitingRsaTap, setAwaitingRsaTap] = useState<boolean>(false);
  const [isRotatingRsaKey, setIsRotatingRsaKey] = useState<boolean>(false);
  const [showPubKeyString, setShowPubKeyString] = useState<boolean>(false);
  const usbAttemptIdRef = useRef<number>(0);

  // Alternative non-ADB USB connection & MTP file push state
  const [altTab, setAltTab] = useState<'probe' | 'serial' | 'fastboot' | 'hid'>('probe');
  const [usbProbeReport, setUsbProbeReport] = useState<UniversalUsbProbeReport | null>(null);
  const rawProbedDeviceRef = useRef<any>(null);
  const [aoaSwitchNote, setAoaSwitchNote] = useState<string | null>(null);
  const [isPushingMtpFile, setIsPushingMtpFile] = useState<boolean>(false);
  const [mtpPushResult, setMtpPushResult] = useState<{ ok: boolean; text: string } | null>(null);
  const mtpFileInputRef = useRef<HTMLInputElement | null>(null);
  const [serialConnected, setSerialConnected] = useState<boolean>(() => serialPortBridge.isConnected());
  const [serialLogs, setSerialLogs] = useState<string[]>([]);
  const [atCommandInput, setAtCommandInput] = useState<string>('ATI');
  const [fastbootInfo, setFastbootInfo] = useState<FastbootSessionInfo | null>(() =>
    sharedWebUsbFastboot.getSessionInfo()
  );
  const [hidDevices, setHidDevices] = useState<HidProbeDeviceSummary[]>([]);
  const [hidTestStatus, setHidTestStatus] = useState<string | null>(null);
  const [altError, setAltError] = useState<string | null>(null);

  // Cancellation guard so pressing Exit at any moment cleanly aborts state updates
  const cancelledRef = useRef<boolean>(false);

  const handleExitWizard = useCallback(() => {
    cancelledRef.current = true;
    usbAttemptIdRef.current += 1;
    setIsBusy(false);
    setAwaitingRsaTap(false);
    setErrorMessage(null);
    void sharedWebUsbAdb.abortPendingConnect();
    if (rawProbedDeviceRef.current) {
      const stale = rawProbedDeviceRef.current;
      rawProbedDeviceRef.current = null;
      void closeUsbDeviceSafe(stale);
    }
    onClose();
  }, [onClose]);

  const inspectHubTargets = useCallback(
    async (cfg: HostBridgeConfig): Promise<AdbTargetDevice[]> => {
      try {
        const res = await executeHostBridgeCommand(cfg, 'adb devices -l');
        if (!res.ok) return [];
        const parsed = parseAdbDevicesOutput(res.stdout);
        if (!cancelledRef.current) {
          setHubDevices(parsed);
        }
        return parsed;
      } catch {
        return [];
      }
    },
    []
  );

  useEffect(() => {
    return () => {
      if (rawProbedDeviceRef.current) {
        const stale = rawProbedDeviceRef.current;
        rawProbedDeviceRef.current = null;
        void closeUsbDeviceSafe(stale);
      }
    };
  }, []);

  useEffect(() => {
    if (!intent) return;
    cancelledRef.current = false;
    setErrorMessage(null);
    setCompletionInfo(null);
    setIsBusy(false);
    setAwaitingRsaTap(false);
    setIsRotatingRsaKey(false);
    setShowPubKeyString(false);
    setIsIframeBlockedUsb(false);
    setWirelessStatus('');
    setAltError(null);
    setAoaSwitchNote(null);
    setMtpPushResult(null);
    setIsPushingMtpFile(false);
    setSerialConnected(serialPortBridge.isConnected());
    setFastbootInfo(sharedWebUsbFastboot.getSessionInfo());
    setTransportFeedback(null);
    setActiveBridgeChannel(null);
    setConnectingChannelId(null);
    setStage(
      intent.id === 'hub_setup'
        ? 'hch_setup'
        : intent.id === 'alt_usb'
        ? 'alt_usb'
        : 'usb_connect'
    );

    sharedWebUsbAdb
      .getRsaKeyInfo()
      .then((info) => {
        if (!cancelledRef.current) setRsaKeyInfo(info);
      })
      .catch(() => {});

    setHidTestStatus(null);
    const usb = getSafeNavigatorUsb();
    setIsWebUsbUnsupported(!usb);
    const hid = getSafeNavigatorHid();
    setIsWebHidUnsupported(!hid);

    const freshCfg = loadHostBridgeConfig();
    setHostConfig(freshCfg);

    const resolveInitialStage = async () => {
      try {
        if (usb) {
          const paired = await sharedWebUsbAdb.getPairedDevices();
          if (!cancelledRef.current) setPairedUsbCount(paired.length);
        }

        if (intent.id === 'alt_usb') {
          return;
        }

        if (intent.id === 'hub_setup') {
          const st = await pingHostBridge(freshCfg);
          if (cancelledRef.current) return;
          setHostStatus(st);
          onHostBridgeStatusChange?.(st);
          if (sharedWebUsbAdb.isConnected()) {
            setUsbSession(sharedWebUsbAdb.getSessionInfo());
          }
          if (st.online) {
            const targets = await inspectHubTargets(freshCfg);
            if (cancelledRef.current) return;
            const authorized = targets.find((d) => d.state === 'device');
            if (authorized) {
              setStage('confirm_intent');
            } else {
              setStage('adb_target');
            }
          } else {
            setStage('hch_setup');
          }
          return;
        }

        if (sharedWebUsbAdb.isConnected()) {
          setUsbSession(sharedWebUsbAdb.getSessionInfo());
          setStage('confirm_intent');
          return;
        }

        const st = await pingHostBridge(freshCfg);
        if (cancelledRef.current) return;
        setHostStatus(st);
        onHostBridgeStatusChange?.(st);
        if (st.online) {
          const targets = await inspectHubTargets(freshCfg);
          if (cancelledRef.current) return;
          if (targets.some((d) => d.state === 'device')) {
            setStage('confirm_intent');
            return;
          }
          if (targets.some((d) => d.state === 'unauthorized')) {
            setStage('rsa_trust');
            setStatusMessage('Target phone detected by Local Hub, waiting for "Allow USB debugging?" tap.');
            return;
          }
        }

        setStage('usb_connect');
        setStatusMessage(
          !usb
            ? 'WebUSB is unavailable in this browser view. Open in a direct Chrome tab or use Local Companion Hub below.'
            : 'Ready to pair a target Android handset via USB-C OTG cable.'
        );
      } catch (err: any) {
        if (!cancelledRef.current) {
          setStatusMessage(err?.message || 'Ready to connect target handset.');
        }
      }
    };

    void resolveInitialStage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent]);

  useEffect(() => {
    if (!intent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleExitWizard();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [intent, handleExitWizard]);

  if (!intent) return null;

  const meta = getIntentMeta(intent, selectedProfile);
  const HeaderIcon = meta.icon;
  const inIframe = typeof window !== 'undefined' && window.self !== window.top;

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleUpdateHostConfig = (patch: Partial<HostBridgeConfig>) => {
    const next = { ...hostConfig, ...patch };
    setHostConfig(next);
    saveHostBridgeConfig(next);
  };

  const handleConnectUsbOtg = async (preferExisting = false, allowRestart = false) => {
    if (isBusy && !allowRestart) return;
    const attemptId = ++usbAttemptIdRef.current;
    setIsBusy(true);
    setAwaitingRsaTap(false);
    setErrorMessage(null);
    setIsIframeBlockedUsb(false);
    await sharedWebUsbAdb.abortPendingConnect().catch(() => {});
    if (cancelledRef.current || usbAttemptIdRef.current !== attemptId) return;

    setStatusMessage(
      preferExisting
        ? 'Reconnecting and sending fresh WebADB CNXN + RSA key...'
        : 'Opening Chrome USB device selector...'
    );

    try {
      const session = await sharedWebUsbAdb.connectAndAuthenticate((msg) => {
        if (cancelledRef.current || usbAttemptIdRef.current !== attemptId) return;
        setStatusMessage(msg);
        const lower = msg.toLowerCase();
        if (lower.includes('allow') || lower.includes('rsa') || lower.includes('action required')) {
          setStage('rsa_trust');
          setAwaitingRsaTap(true);
        }
      }, preferExisting);

      if (cancelledRef.current || usbAttemptIdRef.current !== attemptId) return;

      setAwaitingRsaTap(false);
      setUsbSession(session);
      onAdbConnected(session);
      onLogTelemetry?.(
        'success',
        `Direct USB OTG connected to ${session.productName} (VID 0x${session.vendorId.toString(16)})`
      );

      if (intent.id === 'pair_usb') {
        setCompletionInfo({
          durationMs: 0,
          stdout: `Connected to ${session.productName} (${session.serialNumber}) via Direct Chrome WebUSB OTG.`,
          transportLabel: 'Direct USB-C OTG',
        });
        setStage('completed');
      } else {
        setStage('confirm_intent');
      }
    } catch (err: any) {
      if (cancelledRef.current || usbAttemptIdRef.current !== attemptId) return;
      setAwaitingRsaTap(false);
      if (err?.name === 'AbortError') {
        setStatusMessage('RSA wait cancelled. Tap Re-send RSA Popup Now whenever ready.');
        return;
      }
      const rawMsg = String(err?.message || 'USB connection failed.');
      const lowerMsg = rawMsg.toLowerCase();

      if (err?.name === 'NotFoundError') {
        setStage('usb_connect');
        setStatusMessage('No USB device picked. Select your target phone from the Chrome prompt when ready.');
      } else if (
        err?.name === 'SecurityError' ||
        lowerMsg.includes('permissions policy') ||
        lowerMsg.includes('disallowed by')
      ) {
        setIsIframeBlockedUsb(true);
        setErrorMessage(
          'Browser preview iframe blocks direct WebUSB access. Open this page in a full Chrome tab to use USB-C OTG directly, or try Serial AT Modem / Local Companion Hub.'
        );
        setStage('error');
      } else {
        setErrorMessage(
          lowerMsg.includes('unable to claim') || lowerMsg.includes('claiminterface')
            ? 'Another OS driver or app is holding the ADB USB interface. Try Non-ADB USB Modes (Serial AT Modem, AOA EP0, MTP) or Local Companion Hub.'
            : rawMsg
        );
        setStage('error');
      }
    } finally {
      if (!cancelledRef.current && usbAttemptIdRef.current === attemptId) {
        setIsBusy(false);
        setAwaitingRsaTap(false);
      }
    }
  };

  const handleResendRsaPrompt = async () => {
    setErrorMessage(null);
    const paired = await sharedWebUsbAdb.getPairedDevices().catch(() => []);
    if (!cancelledRef.current) setPairedUsbCount(paired.length);
    await handleConnectUsbOtg(paired.length > 0, true);
  };

  const handleRotateRsaKey = async () => {
    if (isRotatingRsaKey) return;
    setIsRotatingRsaKey(true);
    setErrorMessage(null);
    usbAttemptIdRef.current += 1;
    await sharedWebUsbAdb.abortPendingConnect().catch(() => {});
    try {
      const nextInfo = await sharedWebUsbAdb.regenerateRsaKey();
      if (cancelledRef.current) return;
      setRsaKeyInfo(nextInfo);
      setStatusMessage(`Generated fresh RSA-2048 key (${nextInfo.sha256Fingerprint.slice(0, 23)}...). Sending to phone...`);
      onLogTelemetry?.('info', `Rotated WebADB RSA-2048 key (${nextInfo.sha256Fingerprint})`);
      setIsRotatingRsaKey(false);
      const paired = await sharedWebUsbAdb.getPairedDevices().catch(() => []);
      if (!cancelledRef.current) setPairedUsbCount(paired.length);
      if (!hostStatus.online) {
        await handleConnectUsbOtg(paired.length > 0, true);
      }
    } catch (err: any) {
      if (!cancelledRef.current) {
        setIsRotatingRsaKey(false);
        setStatusMessage(err?.message || 'Could not regenerate RSA keypair.');
      }
    }
  };

  const handleCancelRsaWait = async () => {
    usbAttemptIdRef.current += 1;
    await sharedWebUsbAdb.abortPendingConnect().catch(() => {});
    if (!cancelledRef.current) {
      setIsBusy(false);
      setAwaitingRsaTap(false);
      setStatusMessage('RSA confirmation wait paused. Tap "Re-send RSA Popup Now" when ready.');
    }
  };

  useEffect(() => {
    if (!intent) return;
    const unsubData = serialPortBridge.onData((_bytes, text) => {
      const clean = text.replace(/\r+$/, '').trim();
      if (clean && !cancelledRef.current) {
        setSerialLogs((prev) => [...prev.slice(-30), `RX: ${clean}`]);
      }
    });
    const unsubStatus = serialPortBridge.onStatus((st) => {
      if (!cancelledRef.current) {
        setSerialConnected(st === 'connected');
      }
    });
    const unsubBridge = unifiedConsoleBridge.subscribe((snap) => {
      if (!cancelledRef.current) setBridgeSnapshot(snap);
    });
    return () => {
      unsubData();
      unsubStatus();
      unsubBridge();
    };
  }, [intent]);

  const handleSelectWizardTransport = async (channelId: UnifiedBridgeChannelId) => {
    setErrorMessage(null);
    setAltError(null);
    setTransportFeedback(null);

    if (channelId === 'webusb_adb') {
      await handleConnectUsbOtg(false);
      return;
    }
    if (channelId === 'webusb_universal') {
      setAltTab('probe');
      setStage('alt_usb');
      return;
    }
    if (channelId === 'webserial_at') {
      setAltTab('serial');
      setStage('alt_usb');
      return;
    }
    if (channelId === 'webusb_fastboot') {
      setAltTab('fastboot');
      setStage('alt_usb');
      return;
    }
    if (channelId === 'webhid') {
      setAltTab('hid');
      setStage('alt_usb');
      return;
    }

    setConnectingChannelId(channelId);
    try {
      if (channelId === 'hotspot_tcp' && hotspotIpInput.trim()) {
        hotspotControlService.updateConfig({
          targetGatewayIp: hotspotIpInput.trim(),
        });
      }
      if (
        (channelId === 'udp_datagram' ||
          channelId === 'quic_stream' ||
          channelId === 'sctp_multistream' ||
          channelId === 'dccp_datagram') &&
        networkTargetIpInput.trim()
      ) {
        networkTransportClient.updatePrefs({
          targetHost: networkTargetIpInput.trim(),
        });
      }

      const res = await unifiedConsoleBridge.connectChannel(channelId, {
        roomCode: switchboardRoomInput.trim().toUpperCase() || 'PSLAB01',
        hostConfig,
      });

      if (cancelledRef.current) return;

      if (res.ok) {
        setActiveBridgeChannel(channelId);
        unifiedTransportMesh.promoteChannel(channelId);
        onLogTelemetry?.('success', res.message);
        setTransportFeedback({ ok: true, text: res.message, channelId });

        if (channelId === 'host_bridge') {
          const st = await pingHostBridge(hostConfig, { force: true });
          if (!cancelledRef.current) {
            setHostStatus(st);
            onHostBridgeStatusChange?.(st);
            if (st.online) {
              const targets = await inspectHubTargets(hostConfig);
              const authorized = targets.find((d) => d.state === 'device');
              setStage(authorized ? 'confirm_intent' : 'adb_target');
            } else {
              setStage('hch_setup');
            }
          }
          return;
        }

        if (channelId === 'apple_usbmuxd') {
          if (intent?.id === 'pair_usb') {
            setCompletionInfo({
              durationMs: 1,
              stdout: res.message,
              transportLabel: 'Apple iOS usbmuxd USB',
            });
            setStage('completed');
          }
          return;
        }

        if (intent?.id === 'pair_usb') {
          setCompletionInfo({
            durationMs: 1,
            stdout: res.message,
            transportLabel:
              bridgeSnapshot.channels.find((c) => c.id === channelId)?.label ||
              channelId,
          });
          setStage('completed');
        }
      } else {
        setTransportFeedback({ ok: false, text: res.message, channelId });
        onLogTelemetry?.('warn', res.message);
        if (channelId === 'host_bridge') {
          setStage('hch_setup');
        }
      }
    } catch (err: any) {
      if (!cancelledRef.current) {
        setTransportFeedback({
          ok: false,
          text: err?.message || `Failed connecting ${channelId}.`,
          channelId,
        });
      }
    } finally {
      if (!cancelledRef.current) {
        setConnectingChannelId(null);
      }
    }
  };

  const handleUniversalUsbScan = async (usePairedOnly = false) => {
    if (isBusy) return;
    setIsBusy(true);
    setAltError(null);
    setAoaSwitchNote(null);
    try {
      const { report, rawDevice } = await probeAnyUsbDevice({
        useAlreadyPairedOnly: usePairedOnly,
        previousDevice: rawProbedDeviceRef.current,
        verifyInterfaceClaims: false,
      });
      if (cancelledRef.current) {
        await closeUsbDeviceSafe(rawDevice);
        return;
      }
      rawProbedDeviceRef.current = rawDevice;
      setUsbProbeReport(report);
      onLogTelemetry?.(
        report.openOk ? 'info' : 'warn',
        `USB Probe: ${report.productName} (${report.vidHex}:${report.pidHex}) · ${report.interfaces.length} interface(s) · Open=${report.openOk ? 'OK' : 'OS Locked'} · AOA=${report.aoaProbe.supported ? `v${report.aoaProbe.protocolVersion}` : 'No'}`
      );
    } catch (err: any) {
      if (cancelledRef.current) return;
      const rawMsg = String(err?.message || 'Unfiltered USB probe failed.');
      const lower = rawMsg.toLowerCase();
      if (err?.name === 'NotFoundError') {
        return;
      }
      if (
        err?.name === 'SecurityError' ||
        lower.includes('permissions policy') ||
        lower.includes('disallowed by')
      ) {
        setIsIframeBlockedUsb(true);
        setAltError(
          'This embedded preview frame blocks direct USB/Serial access. Tap "Open in Full Chrome Tab" below to unlock WebUSB, or use Local Companion Hub (Termux + Wireless ADB).'
        );
      } else {
        setAltError(rawMsg);
      }
    } finally {
      if (!cancelledRef.current) setIsBusy(false);
    }
  };

  const handleProbeMtpInfo = async () => {
    if (isBusy || !rawProbedDeviceRef.current || !usbProbeReport) return;
    const mtpIface = usbProbeReport.interfaces.find(
      (i) => i.isMtpOrPtp && i.hasBulkInOut && i.bulkInEndpoint !== undefined && i.bulkOutEndpoint !== undefined
    );
    if (!mtpIface || mtpIface.bulkInEndpoint === undefined || mtpIface.bulkOutEndpoint === undefined) {
      setAltError('No MTP/PTP bulk endpoints were found in the USB descriptors.');
      return;
    }
    setIsBusy(true);
    setAltError(null);
    try {
      const mtpRes = await probeMtpDeviceInfo(
        rawProbedDeviceRef.current,
        mtpIface.interfaceNumber,
        mtpIface.bulkInEndpoint,
        mtpIface.bulkOutEndpoint
      );
      if (cancelledRef.current) return;
      setUsbProbeReport((prev) => (prev ? { ...prev, mtpProbe: mtpRes } : prev));
      if (mtpRes.ok) {
        onLogTelemetry?.(
          'success',
          `MTP Session OK: ${mtpRes.manufacturer || ''} ${mtpRes.model || ''}${
            mtpRes.batteryPercent !== undefined ? ` · Battery ${mtpRes.batteryPercent}%` : ''
          }`
        );
      } else {
        setAltError(
          mtpRes.error ||
            'MTP interface is held by your OS file manager. Unmount/close Android File Transfer or try Serial AT / AOA.'
        );
      }
    } catch (err: any) {
      if (!cancelledRef.current) {
        setAltError(err?.message || 'MTP DeviceInfo query failed.');
      }
    } finally {
      if (!cancelledRef.current) setIsBusy(false);
    }
  };

  const handlePushFileViaMtp = async (fileName: string, fileBytes: Uint8Array) => {
    if (isBusy || isPushingMtpFile || !rawProbedDeviceRef.current || !usbProbeReport) return;
    const mtpIface = usbProbeReport.interfaces.find(
      (i) => i.isMtpOrPtp && i.hasBulkInOut && i.bulkInEndpoint !== undefined && i.bulkOutEndpoint !== undefined
    );
    if (!mtpIface || mtpIface.bulkInEndpoint === undefined || mtpIface.bulkOutEndpoint === undefined) {
      setAltError('No MTP bulk endpoints found. Re-scan with the phone unlocked and set to File Transfer (MTP).');
      return;
    }
    const targetStorageId = usbProbeReport.mtpProbe?.storages?.[0]?.storageId ?? 0x00010001;
    setIsPushingMtpFile(true);
    setAltError(null);
    setMtpPushResult(null);
    try {
      const pushRes = await sendFileViaMtp(
        rawProbedDeviceRef.current,
        mtpIface.interfaceNumber,
        mtpIface.bulkInEndpoint,
        mtpIface.bulkOutEndpoint,
        fileName,
        fileBytes,
        targetStorageId
      );
      if (cancelledRef.current) return;
      if (pushRes.ok) {
        const handleNote =
          pushRes.objectHandle !== undefined ? ` (Handle 0x${safeHex(pushRes.objectHandle, 8)})` : '';
        setMtpPushResult({
          ok: true,
          text: `Sent "${pushRes.fileName}" (${pushRes.bytesSent.toLocaleString()} bytes) directly to phone storage via MTP${handleNote}.`,
        });
        onLogTelemetry?.(
          'success',
          `MTP Push: ${pushRes.fileName} (${pushRes.bytesSent} bytes) transferred without ADB`
        );
        // Refresh MTP objects list cleanly so newly sent file appears
        const refreshed = await probeMtpDeviceInfo(
          rawProbedDeviceRef.current,
          mtpIface.interfaceNumber,
          mtpIface.bulkInEndpoint,
          mtpIface.bulkOutEndpoint
        ).catch(() => null);
        if (refreshed?.ok && !cancelledRef.current) {
          setUsbProbeReport((prev) => (prev ? { ...prev, mtpProbe: refreshed } : prev));
        }
      } else {
        setMtpPushResult({
          ok: false,
          text: pushRes.error || 'MTP transfer rejected by target phone or OS driver.',
        });
      }
    } catch (err: any) {
      if (!cancelledRef.current) {
        setMtpPushResult({
          ok: false,
          text: err?.message || 'MTP SendObject transfer failed.',
        });
      }
    } finally {
      if (!cancelledRef.current) setIsPushingMtpFile(false);
    }
  };

  const handleSwitchToAoa = async () => {
    if (isBusy || !rawProbedDeviceRef.current) return;
    setIsBusy(true);
    setAltError(null);
    setAoaSwitchNote(null);
    try {
      const res = await switchPhoneToAoaAccessoryMode(rawProbedDeviceRef.current);
      if (cancelledRef.current) return;
      if (res.switchedToAccessory) {
        setAoaSwitchNote(
          'AOA START (Req 53) accepted! The phone is re-enumerating in Accessory Bulk mode (VID 0x18D1). Re-scan USB in 2 seconds to inspect the new accessory endpoints.'
        );
        onLogTelemetry?.('success', 'Android Open Accessory (AOA) switch triggered over EP0 without ADB.');
      } else {
        setAltError(res.error || 'Phone did not enter AOA mode.');
      }
    } catch (err: any) {
      if (!cancelledRef.current) {
        setAltError(err?.message || 'Failed switching phone into AOA accessory mode.');
      }
    } finally {
      if (!cancelledRef.current) setIsBusy(false);
    }
  };

  const handleConnectSerialModem = async () => {
    if (isBusy) return;
    setIsBusy(true);
    setAltError(null);
    try {
      const res = await serialPortBridge.requestAndOpenPort(115200, true);
      if (cancelledRef.current) return;
      if (res.success && res.info) {
        setSerialConnected(true);
        const vid = res.info.usbVendorId ? `0x${safeHex(res.info.usbVendorId, 4)}` : 'CDC';
        const pid = res.info.usbProductId ? `0x${safeHex(res.info.usbProductId, 4)}` : 'COM';
        setSerialLogs((prev) => [...prev, `SYS: Opened Serial/Modem COM (${vid}:${pid}) @ 115200 bps`]);
        onLogTelemetry?.('success', `WebSerial COM/Modem opened (${vid}:${pid}) without ADB.`);
        const probe = await serialPortBridge.probeAtModemInfo();
        if (cancelledRef.current) return;
        if (probe.error) {
          setAltError(probe.error);
        } else if (probe.rawLines.length === 0) {
          setSerialLogs((prev) => [
            ...prev,
            'SYS: Port open. No AT echo yet — try sending ATI or open another modem COM port.',
          ]);
        }
      } else if (res.error) {
        const lower = res.error.toLowerCase();
        if (lower.includes('permissions policy') || lower.includes('disallowed by')) {
          setIsIframeBlockedUsb(true);
          setAltError(
            'This embedded preview frame blocks direct Serial COM access. Tap "Open in Full Chrome Tab" below.'
          );
        } else {
          setAltError(res.error);
        }
      }
    } catch (err: any) {
      if (!cancelledRef.current) {
        setAltError(err?.message || 'Serial COM connection failed.');
      }
    } finally {
      if (!cancelledRef.current) setIsBusy(false);
    }
  };

  const handleProbeSerialAt = async () => {
    if (isBusy || !serialConnected) return;
    setIsBusy(true);
    setAltError(null);
    try {
      const probe = await serialPortBridge.probeAtModemInfo();
      if (cancelledRef.current) return;
      if (probe.error) {
        setAltError(probe.error);
      } else if (probe.rawLines.length === 0) {
        setSerialLogs((prev) => [
          ...prev.slice(-30),
          'SYS: No AT response received on this COM port.',
        ]);
      }
    } catch (err: any) {
      if (!cancelledRef.current) {
        setAltError(err?.message || 'AT modem probe failed.');
      }
    } finally {
      if (!cancelledRef.current) setIsBusy(false);
    }
  };

  const handleSendSerialAt = async (cmdOverride?: string) => {
    const cmd = (cmdOverride ?? atCommandInput).trim();
    if (!cmd) return;
    setAltError(null);
    try {
      const ok = await serialPortBridge.write(`${cmd}\r\n`);
      if (ok) {
        setSerialLogs((prev) => [...prev.slice(-30), `TX: ${cmd}`]);
        if (!cmdOverride) setAtCommandInput('');
      } else {
        setAltError('Serial port not writable or disconnected.');
      }
    } catch (err: any) {
      setAltError(err?.message || 'Serial write failed.');
    }
  };

  const handleConnectFastbootProbe = async () => {
    if (isBusy) return;
    setIsBusy(true);
    setAltError(null);
    try {
      const info = await sharedWebUsbFastboot.connect((msg) => {
        if (!cancelledRef.current) setStatusMessage(msg);
      }, false);
      if (cancelledRef.current) return;
      setFastbootInfo(info);
      onLogTelemetry?.(
        'success',
        `Fastboot Bootloader connected (${info.productName}, unlocked=${info.variables['unlocked'] || 'unknown'})`
      );
    } catch (err: any) {
      if (cancelledRef.current) return;
      if (err?.name === 'NotFoundError') return;
      const rawMsg = String(err?.message || 'Fastboot USB probe failed.');
      const lower = rawMsg.toLowerCase();
      if (
        err?.name === 'SecurityError' ||
        lower.includes('permissions policy') ||
        lower.includes('disallowed by')
      ) {
        setIsIframeBlockedUsb(true);
        setAltError('Preview frame blocks WebUSB Fastboot. Open in a full Chrome tab to use Fastboot USB.');
      } else {
        setAltError(rawMsg);
      }
    } finally {
      if (!cancelledRef.current) setIsBusy(false);
    }
  };

  const handleProbeHid = async (useAlreadyPairedOnly = false) => {
    if (isBusy) return;
    setIsBusy(true);
    setAltError(null);
    setHidTestStatus(null);
    try {
      const list = await probeUniversalHidDevices(useAlreadyPairedOnly);
      if (cancelledRef.current) return;
      setHidDevices(list);
      if (useAlreadyPairedOnly && list.length === 0) {
        setHidTestStatus('No previously authorized WebHID devices found.');
      }
      onLogTelemetry?.('info', `WebHID scanned ${list.length} HID USB interface(s) safely.`);
    } catch (err: any) {
      if (cancelledRef.current) return;
      if (err?.name === 'NotFoundError') return;
      const rawMsg = String(err?.message || 'WebHID probe failed.');
      const lower = rawMsg.toLowerCase();
      if (
        err?.name === 'SecurityError' ||
        lower.includes('permissions policy') ||
        lower.includes('disallowed by')
      ) {
        setIsIframeBlockedUsb(true);
        setAltError('Preview frame blocks WebHID. Open in a full Chrome tab to scan HID devices.');
      } else {
        setAltError(rawMsg);
      }
    } finally {
      if (!cancelledRef.current) setIsBusy(false);
    }
  };

  const handleTestOpenHid = async (vid: number, pid: number) => {
    if (isBusy) return;
    setIsBusy(true);
    setAltError(null);
    setHidTestStatus(null);
    try {
      const res = await testOpenHidDeviceSafe(vid, pid);
      if (cancelledRef.current) return;
      if (res.ok) {
        setHidTestStatus(res.message);
        onLogTelemetry?.('success', res.message);
      } else {
        setHidTestStatus(res.message);
      }
    } catch (err: any) {
      if (!cancelledRef.current) {
        setHidTestStatus(err?.message || 'WebHID safe open check failed.');
      }
    } finally {
      if (!cancelledRef.current) setIsBusy(false);
    }
  };

  const handleTestHchConnection = async () => {
    if (isBusy) return;
    setIsBusy(true);
    setErrorMessage(null);

    const normalizedCfg: HostBridgeConfig = {
      url: normalizeHostBridgeUrl(hostConfig.url) || 'http://127.0.0.1:8765',
      token: (hostConfig.token || '').trim(),
    };

    try {
      const status = await pingHostBridge(normalizedCfg);
      if (cancelledRef.current) return;

      setHostStatus(status);
      setHchCheckCount((n) => n + 1);
      onHostBridgeStatusChange?.(status);

      if (status.online) {
        onLogTelemetry?.(
          'success',
          `Local Hub connected: ${status.hostname || 'local'} (${status.latencyMs ?? 1}ms)`
        );
        const targets = await inspectHubTargets(normalizedCfg);
        if (cancelledRef.current) return;

        const authorized = targets.find((d) => d.state === 'device');
        const unauthorized = targets.find((d) => d.state === 'unauthorized');
        if (authorized) {
          onAdbConnected(null);
          if (intent.id === 'hub_setup') {
            setCompletionInfo({
              durationMs: status.latencyMs ?? 1,
              stdout: `Local Hub live (${status.hostname || 'local'}) with authorized target: ${authorized.serial} ${authorized.detail}`.trim(),
              transportLabel: 'Local Companion Hub',
            });
            setStage('completed');
          } else {
            setStage('confirm_intent');
          }
        } else if (unauthorized) {
          setStatusMessage(`Hub sees ${unauthorized.serial}, waiting for RSA authorization on phone screen.`);
          setStage('rsa_trust');
        } else {
          setStage('adb_target');
        }
      } else {
        setErrorMessage(
          status.error ||
            'Companion Hub was not detected yet. Paste and run the 1-line start command in Termux or terminal, then tap Test & Verify Hub Connection.'
        );
      }
    } finally {
      if (!cancelledRef.current) {
        setIsBusy(false);
      }
    }
  };

  const handleRefreshHubDevices = async () => {
    if (isBusy) return;
    setIsBusy(true);
    setErrorMessage(null);
    setWirelessStatus('');

    const normalizedCfg: HostBridgeConfig = {
      url: normalizeHostBridgeUrl(hostConfig.url) || 'http://127.0.0.1:8765',
      token: (hostConfig.token || '').trim(),
    };

    try {
      const targets = await inspectHubTargets(normalizedCfg);
      if (cancelledRef.current) return;

      const authorized = targets.find((d) => d.state === 'device');
      const unauthorized = targets.find((d) => d.state === 'unauthorized');
      if (authorized) {
        onAdbConnected(null);
        setStage('confirm_intent');
      } else if (unauthorized) {
        setStatusMessage(`Phone ${unauthorized.serial} requires tapping "Allow USB debugging?" on its screen.`);
        setStage('rsa_trust');
      } else {
        setWirelessStatus('No authorized target phone detected in `adb devices` yet. Connect via USB OTG or Wireless Debugging below.');
      }
    } finally {
      if (!cancelledRef.current) {
        setIsBusy(false);
      }
    }
  };

  const handleWirelessPairAndConnect = async (mode: 'pair' | 'connect') => {
    if (isBusy) return;
    setIsBusy(true);
    setErrorMessage(null);
    setWirelessStatus('');

    const normalizedCfg: HostBridgeConfig = {
      url: normalizeHostBridgeUrl(hostConfig.url) || 'http://127.0.0.1:8765',
      token: (hostConfig.token || '').trim(),
    };

    try {
      if (mode === 'pair') {
        const endpoint = wirelessPairHost.trim();
        const code = wirelessPairCode.trim();
        if (!endpoint || !code) {
          setWirelessStatus('Enter both Pairing IP:Port and the 6-digit Wi-Fi pairing code.');
          return;
        }
        const pairRes = await executeHostBridgeCommand(
          normalizedCfg,
          `adb pair ${endpoint} ${code}`
        );
        if (cancelledRef.current) return;
        const msg = (pairRes.stdout || pairRes.stderr || pairRes.error || '').trim();
        setWirelessStatus(pairRes.ok ? `Paired: ${msg}` : `Pair check: ${msg || 'Verify IP:Port & code'}`);
      } else {
        const endpoint = wirelessConnectHost.trim();
        if (!endpoint) {
          setWirelessStatus('Enter the Connect IP:Port shown under Wireless Debugging.');
          return;
        }
        const connRes = await executeHostBridgeCommand(normalizedCfg, `adb connect ${endpoint}`);
        if (cancelledRef.current) return;
        const msg = (connRes.stdout || connRes.stderr || connRes.error || '').trim();
        setWirelessStatus(msg || 'Connection attempted.');
        const targets = await inspectHubTargets(normalizedCfg);
        if (cancelledRef.current) return;
        const authorized = targets.find((d) => d.state === 'device');
        if (authorized) {
          onAdbConnected(null);
          setStage('confirm_intent');
        }
      }
    } finally {
      if (!cancelledRef.current) {
        setIsBusy(false);
      }
    }
  };

  const runWizardShellCommand = async (cmd: string): Promise<{
    ok: boolean;
    stdout: string;
    error?: string;
    transportLabel: string;
    latencyMs?: number;
  }> => {
    if (activeBridgeChannel && activeBridgeChannel !== 'webusb_adb' && activeBridgeChannel !== 'host_bridge') {
      const meshRes = await unifiedTransportMesh.executeWithMeshFailover(cmd, {
        preferredChannel: activeBridgeChannel,
      });
      const channelLabel =
        bridgeSnapshot.channels.find((c) => c.id === activeBridgeChannel)?.label ||
        meshRes.transport ||
        activeBridgeChannel;
      return {
        ok: meshRes.ok,
        stdout: meshRes.stdout,
        error: meshRes.error,
        transportLabel: channelLabel,
        latencyMs: meshRes.latencyMs,
      };
    }

    const res = await executeLiveAdbShell(cmd);
    return {
      ok: res.ok,
      stdout: res.stdout,
      error: res.error,
      transportLabel:
        res.transport === 'WEBUSB_ADB'
          ? 'Direct USB-C OTG'
          : res.transport === 'NATIVE_WEBVIEW'
          ? 'Native Android WebView'
          : res.transport === 'SWITCHBOARD_WSS'
          ? 'Switchboard WSS Room'
          : res.transport === 'HOTSPOT_TCP'
          ? 'Hotspot TCP (9877)'
          : 'Local Companion Hub',
      latencyMs: res.latencyMs,
    };
  };

  const handleConfirmAndExecuteIntent = async () => {
    if (isBusy) return;
    setIsBusy(true);
    setStage('executing');
    setErrorMessage(null);
    const t0 = performance.now();

    try {
      if (intent.id === 'hub_setup') {
        const transportLabel = sharedWebUsbAdb.isConnected()
          ? 'Direct USB-C OTG'
          : activeBridgeChannel
          ? bridgeSnapshot.channels.find((c) => c.id === activeBridgeChannel)?.label || 'Unified Bridge'
          : 'Local Companion Hub';
        const authorized = hubDevices.find((d) => d.state === 'device');
        setCompletionInfo({
          durationMs: hostStatus.latencyMs ?? 1,
          stdout: authorized
            ? `${transportLabel} active with target ${authorized.serial} ${authorized.detail}`.trim()
            : `${transportLabel} active and verified.`,
          transportLabel,
        });
        setStage('completed');
        return;
      }

      if (intent.id === 'pair_usb') {
        let model = '';
        let resolvedLabel = 'Local Companion Hub';
        if (sharedWebUsbAdb.isConnected()) {
          model = await sharedWebUsbAdb.shell('getprop ro.product.model');
          resolvedLabel = 'Direct USB-C OTG';
        } else {
          const probeRes = await runWizardShellCommand('getprop ro.product.model');
          model = probeRes.stdout;
          resolvedLabel = probeRes.transportLabel;
        }
        if (cancelledRef.current) return;
        const durationMs = Math.round(performance.now() - t0);
        setCompletionInfo({
          durationMs,
          stdout: `Device verified: ${model?.trim() || selectedProfile.name}`,
          transportLabel: resolvedLabel,
        });
        setStage('completed');
        return;
      }

      if (intent.id === 'exit_setup') {
        if (sharedWebUsbAdb.isConnected()) {
          const result = await sharedWebUsbAdb.runProvisioningCompletionSequence([
            selectedProfile.setupPackage,
            ...selectedProfile.secondaryPackages,
          ]);
          if (cancelledRef.current) return;

          if (intent.autoGrantPermissions) {
            await sharedWebUsbAdb
              .shell(
                'pm grant com.powerstage.staging android.permission.WRITE_SECURE_SETTINGS 2>/dev/null || true ; appops set com.powerstage.staging GET_USAGE_STATS allow 2>/dev/null || true'
              )
              .catch(() => '');
          }
          if (cancelledRef.current) return;

          const outText = result.stdout || 'PROVISION_OK';
          if (outText.includes('PROV=0') && outText.includes('SETUP=0')) {
            throw new Error(
              `Android did not commit provisioning flags (${outText}). Check device policy restrictions or try unlocking security first.`
            );
          }

          const payload = {
            durationMs: Math.round(result.durationMs),
            stdout: outText,
            transportLabel: 'Direct USB-C OTG',
          };
          setCompletionInfo(payload);
          onSetupExitCompleted(payload);
          setStage('completed');
          return;
        }

        const uniquePkgs = Array.from(
          new Set(
            [
              selectedProfile.setupPackage,
              ...selectedProfile.secondaryPackages,
              'com.google.android.setupwizard',
              'com.sec.android.app.SecSetupWizard',
            ].filter(Boolean)
          )
        );
        const cmds = [
          'settings put global device_provisioned 1',
          'settings put secure user_setup_complete 1',
          'settings put global setup_wizard_has_run 1 2>/dev/null || true',
          ...uniquePkgs.map(
            (pkg) =>
              `(pm disable-user --user 0 ${pkg} 2>/dev/null || appops set ${pkg} SYSTEM_ALERT_WINDOW deny 2>/dev/null || true) ; (am force-stop ${pkg} 2>/dev/null || true)`
          ),
          'am start -W --user 0 -a android.intent.action.MAIN -c android.intent.category.HOME 2>/dev/null || am start -a android.intent.action.MAIN -c android.intent.category.HOME',
          'wm dismiss-keyguard 2>/dev/null || true',
          'input keyevent KEYCODE_HOME 2>/dev/null || true',
        ];
        if (intent.autoGrantPermissions) {
          cmds.push(
            'pm grant com.powerstage.staging android.permission.WRITE_SECURE_SETTINGS 2>/dev/null || true',
            'appops set com.powerstage.staging GET_USAGE_STATS allow 2>/dev/null || true'
          );
        }
        cmds.push('echo "PROV=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete) PROVISION_OK"');

        const res = await runWizardShellCommand(cmds.join(' ; '));
        if (cancelledRef.current) return;
        if (!res.ok) {
          throw new Error(
            res.error || 'Failed running setup exit commands on target phone. Ensure an authorized device is connected over USB, Hub, or an active network transport.'
          );
        }
        const payload = {
          durationMs: res.latencyMs ?? Math.round(performance.now() - t0),
          stdout: res.stdout || 'PROVISION_OK',
          transportLabel: res.transportLabel,
        };
        setCompletionInfo(payload);
        onSetupExitCompleted(payload);
        setStage('completed');
        return;
      }

      if (intent.id === 'flag_setup_complete') {
        const cmd =
          'settings put secure user_setup_complete 1 ; settings put global device_provisioned 1 ; echo "SETUP=$(settings get secure user_setup_complete) PROV=$(settings get global device_provisioned)"';
        const res = await runWizardShellCommand(cmd);
        if (cancelledRef.current) return;
        if (!res.ok) {
          throw new Error(
            res.error ||
              'Failed writing setup completion flags. Ensure an authorized device is connected over USB-C OTG, Local Hub, or a verified network transport.'
          );
        }
        const outText = res.stdout?.trim() || 'SETUP=1 PROV=1';
        if (outText.includes('PROV=0') && outText.includes('SETUP=0')) {
          throw new Error(
            `Android did not commit setup flags (${outText}). Check device policy restrictions.`
          );
        }
        const payload = {
          durationMs: res.latencyMs ?? Math.round(performance.now() - t0),
          stdout: outText,
          transportLabel: res.transportLabel,
        };
        onLogTelemetry?.(
          'success',
          `Flagged setup complete via ${res.transportLabel}`,
          'settings put secure user_setup_complete 1 ; settings put global device_provisioned 1'
        );
        setCompletionInfo(payload);
        onSetupExitCompleted(payload);
        setStage('completed');
        return;
      }

      if (intent.id === 'launch_deferred_setup') {
        const cmd =
          'am start -a android.intent.action.MAIN -n com.google.android.setupwizard/.deferred.DeferredSetupWizardActivity';
        const res = await runWizardShellCommand(cmd);
        if (cancelledRef.current) return;
        if (!res.ok) {
          throw new Error(
            res.error ||
              'Failed launching DeferredSetupWizardActivity. Verify Google Setup Wizard is installed and enabled on the target device.'
          );
        }
        onLogTelemetry?.(
          'success',
          `Launched DeferredSetupWizardActivity via ${res.transportLabel}`,
          cmd
        );
        setCompletionInfo({
          durationMs: res.latencyMs ?? Math.round(performance.now() - t0),
          stdout: res.stdout?.trim() || `Executed ${cmd}`,
          transportLabel: res.transportLabel,
        });
        setStage('completed');
        return;
      }

      if (intent.id === 'apply_permissions' || intent.id === 'decline_setup_only') {
        const cmd =
          intent.id === 'decline_setup_only'
            ? `pm disable-user --user 0 ${selectedProfile.setupPackage} ; appops set ${selectedProfile.setupPackage} SYSTEM_ALERT_WINDOW deny`
            : `pm grant com.powerstage.staging android.permission.WRITE_SECURE_SETTINGS 2>/dev/null || true ; appops set com.powerstage.staging GET_USAGE_STATS allow 2>/dev/null || true ; pm disable-user --user 0 ${selectedProfile.setupPackage} ; appops set ${selectedProfile.setupPackage} SYSTEM_ALERT_WINDOW deny`;

        const res = await runWizardShellCommand(cmd);
        if (cancelledRef.current) return;
        if (!res.ok) {
          throw new Error(res.error || 'Failed dispatching permission policy.');
        }
        onLogTelemetry?.('success', `Permission policy executed via ${res.transportLabel}`, cmd);
        setCompletionInfo({
          durationMs: res.latencyMs ?? Math.round(performance.now() - t0),
          stdout: res.stdout || 'Policy committed cleanly.',
          transportLabel: res.transportLabel,
        });
        setStage('completed');
        return;
      }

      if (intent.id === 'shortcut_settings' || intent.id === 'shortcut_notifications') {
        const cmd =
          intent.id === 'shortcut_settings'
            ? 'am start -a android.settings.SETTINGS'
            : 'cmd statusbar expand-notifications';
        const res = await runWizardShellCommand(cmd);
        if (cancelledRef.current) return;
        if (!res.ok) {
          throw new Error(res.error || `Failed dispatching ${cmd}`);
        }
        onShortcutCompleted?.(
          intent.id === 'shortcut_settings' ? 'settings' : 'notifications'
        );
        setCompletionInfo({
          durationMs: res.latencyMs ?? Math.round(performance.now() - t0),
          stdout: res.stdout || `Executed ${cmd}`,
          transportLabel: res.transportLabel,
        });
        setStage('completed');
      }
    } catch (err: any) {
      if (cancelledRef.current) return;
      setErrorMessage(err?.message || 'Hardware command did not complete.');
      setStage('error');
    } finally {
      if (!cancelledRef.current) {
        setIsBusy(false);
      }
    }
  };

  const bridgePort = extractPortFromUrl(hostConfig.url);
  const bridgeScript = generateHostBridgeNodeScript(hostConfig.token, bridgePort);
  const swOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';
  const termuxOneLiner = generateTermuxFindAndRunOneLiner(
    hostConfig.token,
    `${swOrigin.replace(/^http/, 'ws')}/ws/switchboard`,
    sharedSwitchboardRoom.getSnapshot().room
  );
  const desktopCommand = `POWERSTAGE_BRIDGE_TOKEN="${hostConfig.token}" node powerstage-host-bridge.mjs`;

  const authorizedHubTarget = hubDevices.find((d) => d.state === 'device');

  const stepLabel =
    stage === 'usb_connect'
      ? 'Step 1 of 3 · Connect Phone'
      : stage === 'alt_usb'
      ? 'Alternative USB · Non-ADB Protocols'
      : stage === 'rsa_trust'
      ? 'Step 2 of 3 · Allow on Target Phone'
      : stage === 'hch_setup'
      ? 'Companion Setup · Local Hub Link'
      : stage === 'adb_target'
      ? 'Step 2 · Pair Target Phone to Hub'
      : stage === 'confirm_intent'
      ? 'Final Step · Confirm Action'
      : stage === 'executing'
      ? 'Running on Connected Phone'
      : stage === 'completed'
      ? 'Completed'
      : 'Action Needed';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="guided-wizard-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/40 backdrop-blur-xs"
    >
      <div className="relative w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Mobile Sheet Handle */}
        <div className="sm:hidden pt-3 pb-1 flex justify-center bg-white">
          <div className="w-10 h-1.5 rounded-full bg-slate-300" />
        </div>

        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-white">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl border border-blue-200 bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <HeaderIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                <span className="font-medium text-blue-700">{stepLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{selectedProfile.name}</span>
              </div>
              <h2
                id="guided-wizard-title"
                className="text-base sm:text-lg font-bold tracking-tight text-slate-900 mt-0.5"
              >
                {meta.title}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={handleExitWizard}
            className="min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 shrink-0 transition cursor-pointer whitespace-nowrap"
            aria-label="Exit wizard and return to Staging Hub"
          >
            <X className="w-4 h-4" />
            <span>Exit</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1 text-sm bg-white">
          {/* STAGE 1: Direct USB-C OTG Connect */}
          {stage === 'usb_connect' && (
            <div className="space-y-4">
              {isWebUsbUnsupported ? (
                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
                  <p className="font-semibold text-slate-900">
                    Direct WebUSB is unavailable in this browser frame
                  </p>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    Open PowerStage Pro directly in Google Chrome (full tab) to use USB-C OTG cables, or tap the Local Companion Hub button below to connect via Termux &amp; Wireless ADB.
                  </p>
                  {typeof window !== 'undefined' && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] w-full px-4 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-900 text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="w-4 h-4 text-blue-600" />
                      <span>Open in Full Chrome Tab</span>
                    </a>
                  )}
                </div>
              ) : (
                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
                  <p className="font-semibold text-slate-900">
                    Connect your target phone directly using a USB-C OTG cable
                  </p>
                  <ol className="space-y-2 text-xs sm:text-sm text-slate-600 list-decimal list-inside leading-relaxed">
                    <li>
                      Plug the target phone into this Android device using a USB-C OTG adapter or cable.
                    </li>
                    <li>
                      On the target phone, enable <strong className="text-slate-900">USB Debugging</strong> and pick <strong className="text-slate-900">File Transfer (MTP)</strong>.
                    </li>
                    <li>
                      Tap the blue button below and pick the phone in Chrome&apos;s popup.
                    </li>
                  </ol>
                </div>
              )}

              {inIframe && !isWebUsbUnsupported && typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] w-full px-4 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
                >
                  <ExternalLink className="w-4 h-4 text-blue-600" />
                  <span>If USB picker is blocked by frame, open in full Chrome tab</span>
                </a>
              )}

              {pairedUsbCount > 0 && !isWebUsbUnsupported && (
                <button
                  type="button"
                  onClick={() => void handleConnectUsbOtg(true)}
                  disabled={isBusy}
                  className="min-h-[44px] w-full px-4 py-2.5 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 text-blue-600 ${isBusy ? 'animate-spin' : ''}`} />
                  <span>Reconnect Previously Paired USB Phone ({pairedUsbCount})</span>
                </button>
              )}

              {statusMessage && (
                <div className="p-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-600 font-mono">
                  {statusMessage}
                </div>
              )}

              <div className="pt-1 space-y-2 text-center">
                {onOpenSixTapQr && (
                  <button
                    type="button"
                    onClick={onOpenSixTapQr}
                    className="min-h-[44px] w-full px-4 py-2.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold transition cursor-pointer flex items-center justify-center gap-2"
                  >
                    <QrCode className="w-4 h-4 text-emerald-700" />
                    <span>No ADB / Factory Reset Phone? Provision via 6-Tap QR Camera</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage(null);
                    setAltError(null);
                    setStage('alt_usb');
                  }}
                  className="min-h-[44px] w-full px-4 py-2.5 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold transition cursor-pointer"
                >
                  ADB Disabled or Blocked? Use MTP, Serial AT, AOA or Fastboot (No ADB)
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage(null);
                    setStage('hch_setup');
                  }}
                  className="min-h-[44px] w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer"
                >
                  No OTG Cable or Blocked? Use Termux + Wireless ADB Hub
                </button>
              </div>

              {/* ALL TRANSPORT COMMUNICATIONS SELECTOR (14 CHANNELS + AIR-GAP) */}
              <div className="pt-3 border-t border-slate-200 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      All Transport Communications ({bridgeSnapshot.channels.length} Channels)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Connect directly over wireless relays, datagram/stream protocols, native bridges, or Apple/USB protocols.
                    </p>
                  </div>
                </div>

                {/* Category Filter Tabs */}
                <div className="p-1 bg-slate-100 rounded-xl grid grid-cols-4 gap-1 text-[11px]">
                  {(
                    [
                      { id: 'all', label: 'All (14)' },
                      { id: 'wireless', label: 'Wireless' },
                      { id: 'protocols', label: 'Net Proto' },
                      { id: 'usb', label: 'USB / iOS' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTransportFilter(f.id)}
                      className={`min-h-[34px] px-2 py-1 rounded-lg font-semibold transition cursor-pointer whitespace-nowrap ${
                        transportFilter === f.id
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {/* Quick Config Strip for Wireless & Network Transports */}
                {(transportFilter === 'all' ||
                  transportFilter === 'wireless' ||
                  transportFilter === 'protocols') && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                    <label className="space-y-1">
                      <span className="font-semibold text-slate-600 block">
                        Switchboard Room
                      </span>
                      <input
                        type="text"
                        value={switchboardRoomInput}
                        onChange={(e) =>
                          setSwitchboardRoomInput(e.target.value.toUpperCase())
                        }
                        placeholder="PSLAB01"
                        className="w-full min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-mono text-xs text-slate-900"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-slate-600 block">
                        Hotspot IP (9877)
                      </span>
                      <input
                        type="text"
                        value={hotspotIpInput}
                        onChange={(e) => setHotspotIpInput(e.target.value)}
                        placeholder="192.168.43.1"
                        className="w-full min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-mono text-xs text-slate-900"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-slate-600 block">
                        UDP/QUIC/SCTP/DCCP Host
                      </span>
                      <input
                        type="text"
                        value={networkTargetIpInput}
                        onChange={(e) => setNetworkTargetIpInput(e.target.value)}
                        placeholder="127.0.0.1"
                        className="w-full min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-mono text-xs text-slate-900"
                      />
                    </label>
                  </div>
                )}

                {transportFeedback && (
                  <div
                    className={`p-3 rounded-xl border text-xs space-y-2 ${
                      transportFeedback.ok
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                        : 'border-amber-200 bg-amber-50 text-amber-950'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {transportFeedback.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      )}
                      <span className="font-mono text-[11px] leading-relaxed">
                        {transportFeedback.text}
                      </span>
                    </div>
                    {transportFeedback.ok &&
                      transportFeedback.channelId &&
                      transportFeedback.channelId !== 'apple_usbmuxd' && (
                        <button
                          type="button"
                          onClick={() => setStage('confirm_intent')}
                          className="min-h-[38px] w-full px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <span>Continue to Action with Active Transport</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                  </div>
                )}

                {/* 14-Channel List */}
                <div className="space-y-1.5">
                  {bridgeSnapshot.channels
                    .filter((ch) => {
                      const isProto =
                        ch.id === 'udp_datagram' ||
                        ch.id === 'quic_stream' ||
                        ch.id === 'sctp_multistream' ||
                        ch.id === 'dccp_datagram';
                      if (transportFilter === 'protocols') return isProto;
                      if (transportFilter === 'wireless') {
                        return (
                          ch.id === 'switchboard_wss' ||
                          ch.id === 'hotspot_tcp' ||
                          ch.id === 'host_bridge' ||
                          ch.id === 'native_webview'
                        );
                      }
                      if (transportFilter === 'usb') {
                        return (
                          ch.id === 'webusb_adb' ||
                          ch.id === 'webusb_universal' ||
                          ch.id === 'webserial_at' ||
                          ch.id === 'webusb_fastboot' ||
                          ch.id === 'apple_usbmuxd' ||
                          ch.id === 'webhid'
                        );
                      }
                      return true;
                    })
                    .map((ch) => {
                      const isConnecting = connectingChannelId === ch.id;
                      const isActiveSelection = activeBridgeChannel === ch.id;
                      const statusText =
                        ch.status === 'connected'
                          ? 'Connected'
                          : ch.status === 'ready'
                          ? 'Ready'
                          : ch.status === 'unsupported'
                          ? 'Browser Restricted'
                          : 'Standby';
                      const statusClass =
                        ch.status === 'connected'
                          ? 'text-emerald-700'
                          : ch.status === 'ready'
                          ? 'text-blue-700'
                          : ch.status === 'unsupported'
                          ? 'text-slate-500'
                          : 'text-slate-600';

                      const IconComp =
                        ch.id === 'switchboard_wss' || ch.id === 'hotspot_tcp'
                          ? Wifi
                          : ch.id === 'udp_datagram' ||
                            ch.id === 'quic_stream' ||
                            ch.id === 'sctp_multistream' ||
                            ch.id === 'dccp_datagram'
                          ? Radio
                          : ch.id === 'host_bridge'
                          ? Server
                          : ch.id === 'native_webview'
                          ? Smartphone
                          : ch.id === 'webserial_at'
                          ? Terminal
                          : ch.id === 'webusb_fastboot'
                          ? Cpu
                          : ch.id === 'apple_usbmuxd'
                          ? Globe
                          : ch.id === 'webhid'
                          ? Activity
                          : Usb;

                      return (
                        <button
                          key={ch.id}
                          type="button"
                          disabled={isBusy || connectingChannelId !== null}
                          onClick={() => void handleSelectWizardTransport(ch.id)}
                          className={`w-full text-left p-2.5 rounded-xl border transition flex items-center justify-between gap-2.5 cursor-pointer disabled:opacity-60 ${
                            isActiveSelection || ch.status === 'connected'
                              ? 'border-emerald-300 bg-emerald-50/70 hover:bg-emerald-50'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                              <IconComp className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 truncate">
                                <span className="truncate">{ch.label}</span>
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {ch.detail || ch.endpointSummary}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className={`text-[11px] font-semibold whitespace-nowrap ${statusClass}`}>
                              {isConnecting ? 'Connecting...' : statusText}
                            </span>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                          </div>
                        </button>
                      );
                    })}
                </div>

                {/* Air-Gap Optical QR + Acoustic BFSK & Direct Wireless Pair */}
                {onOpenTransportTab && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onOpenTransportTab('switchboard')}
                      className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Volume2 className="w-4 h-4 text-blue-600 shrink-0" />
                      <span>Acoustic BFSK + Optical QR Pair</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenTransportTab('wireless-mdns')}
                      className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Wifi className="w-4 h-4 text-blue-600 shrink-0" />
                      <span>Wireless mDNS Pairing</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STAGE 1C: Alternative Non-ADB USB Protocols */}
          {stage === 'alt_usb' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700 leading-relaxed">
                <strong className="text-slate-900">No WebADB RSA confirmation required:</strong>{' '}
                Inspect raw USB descriptors (even in Charging/MTP mode), query{' '}
                <strong className="text-slate-900">Android Open Accessory (AOA)</strong> or{' '}
                <strong className="text-slate-900">MTP</strong>, talk to a phone&apos;s{' '}
                <strong className="text-slate-900">Serial / AT Modem COM port</strong>, or connect over{' '}
                <strong className="text-slate-900">Fastboot</strong> / <strong className="text-slate-900">WebHID</strong>.
              </div>

              <div className="p-1 bg-slate-100 rounded-xl grid grid-cols-2 sm:grid-cols-4 gap-1">
                {[
                  { id: 'probe', label: 'Any USB / MTP / AOA' },
                  { id: 'serial', label: 'Serial / AT Modem' },
                  { id: 'fastboot', label: 'Fastboot Bootloader' },
                  { id: 'hid', label: 'WebHID / Wireless' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setAltError(null);
                      setAltTab(tab.id as any);
                    }}
                    className={`min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      altTab === tab.id
                        ? 'bg-white text-blue-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {(inIframe || isIframeBlockedUsb) && typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] w-full px-4 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
                >
                  <ExternalLink className="w-4 h-4 text-blue-600" />
                  <span>Preview frame may block USB/Serial — Open in Full Chrome Tab</span>
                </a>
              )}

              {altError && (
                <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{altError}</span>
                </div>
              )}

              {altTab === 'probe' && (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => void handleUniversalUsbScan(false)}
                    disabled={isBusy || isWebUsbUnsupported}
                    className="min-h-[44px] w-full px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Usb className={`w-4 h-4 ${isBusy ? 'animate-spin' : ''}`} />
                    <span>
                      {isBusy ? 'Scanning USB Interfaces...' : 'Pick Any Plugged-In USB Phone (Unfiltered Scan)'}
                    </span>
                  </button>

                  {pairedUsbCount > 0 && !isWebUsbUnsupported && (
                    <button
                      type="button"
                      onClick={() => void handleUniversalUsbScan(true)}
                      disabled={isBusy}
                      className="min-h-[40px] w-full px-4 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isBusy ? 'animate-spin' : ''}`} />
                      <span>Inspect Previously Authorized USB Device ({pairedUsbCount})</span>
                    </button>
                  )}

                  {usbProbeReport && (
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900">
                            {usbProbeReport.productName}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {usbProbeReport.manufacturerName} · VID {usbProbeReport.vidHex} / PID{' '}
                            {usbProbeReport.pidHex} · USB {usbProbeReport.usbVersion}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-700 font-mono text-[10px] font-semibold">
                          {usbProbeReport.interfaces.length} iface(s)
                        </span>
                      </div>

                      <div className="p-2.5 rounded-lg border border-blue-200 bg-blue-50 text-blue-900 leading-relaxed">
                        {usbProbeReport.diagnosisSummary}
                      </div>

                      {!usbProbeReport.openOk && usbProbeReport.openError && (
                        <div className="p-2.5 rounded-lg border border-slate-300 bg-white text-[11px] text-slate-700">
                          <span className="font-semibold text-slate-900">OS Driver Note:</span> {usbProbeReport.openError}
                        </div>
                      )}

                      {usbProbeReport.mtpProbe?.ok && (
                        <div className="p-3 rounded-xl border border-blue-200 bg-white space-y-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-blue-800">
                              Live MTP 1.1 Session (No ADB / No RSA Required)
                            </span>
                            {usbProbeReport.mtpProbe.batteryPercent !== undefined && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800 font-mono text-[11px] font-semibold">
                                <BatteryCharging className="w-3.5 h-3.5 text-blue-600" />
                                <span>{usbProbeReport.mtpProbe.batteryPercent}% Battery</span>
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-[11px] text-slate-800">
                            <div>
                              <span className="text-slate-500">Device:</span>{' '}
                              {usbProbeReport.mtpProbe.friendlyName ||
                                `${usbProbeReport.mtpProbe.manufacturer || ''} ${usbProbeReport.mtpProbe.model || ''}`.trim() ||
                                'Android MTP'}
                            </div>
                            <div>
                              <span className="text-slate-500">Serial:</span>{' '}
                              {usbProbeReport.mtpProbe.serialNumber || 'N/A'}
                            </div>
                            <div className="sm:col-span-2">
                              <span className="text-slate-500">Firmware:</span>{' '}
                              {usbProbeReport.mtpProbe.deviceVersion || 'N/A'} ·{' '}
                              <span className="text-slate-500">Ops:</span>{' '}
                              {usbProbeReport.mtpProbe.supportedOpsCount ?? 0}
                            </div>
                          </div>

                          {usbProbeReport.mtpProbe.storages && usbProbeReport.mtpProbe.storages.length > 0 && (
                            <div className="space-y-1.5 pt-1 border-t border-slate-200">
                              <div className="text-[11px] font-semibold text-slate-700 flex items-center gap-1.5">
                                <HardDrive className="w-3.5 h-3.5 text-blue-600" />
                                <span>Phone Storage Volumes</span>
                              </div>
                              {usbProbeReport.mtpProbe.storages.map((st) => {
                                const totalGb = st.maxCapacityBytes
                                  ? (st.maxCapacityBytes / 1_073_741_824).toFixed(1)
                                  : '0.0';
                                const freeGb = st.freeSpaceBytes
                                  ? (st.freeSpaceBytes / 1_073_741_824).toFixed(1)
                                  : '0.0';
                                return (
                                  <div
                                    key={st.storageId}
                                    className="p-2 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 font-mono text-[11px]"
                                  >
                                    <span className="text-slate-800 font-semibold truncate">
                                      {st.description} ({st.volumeLabel})
                                    </span>
                                    <span className="text-blue-700 shrink-0 tabular-nums">
                                      {freeGb} GB free / {totalGb} GB {st.readOnly ? '· RO' : '· RW'}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {usbProbeReport.mtpProbe.rootObjects && usbProbeReport.mtpProbe.rootObjects.length > 0 && (
                            <div className="space-y-1 pt-1 border-t border-slate-200">
                              <div className="text-[11px] font-semibold text-slate-700">
                                Root Storage Folders &amp; Files ({usbProbeReport.mtpProbe.rootObjects.length})
                              </div>
                              <div className="max-h-28 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1 font-mono text-[11px]">
                                {usbProbeReport.mtpProbe.rootObjects.map((obj) => (
                                  <div
                                    key={obj.handle}
                                    className="px-2 py-1 rounded border border-slate-200 bg-slate-50 flex items-center gap-1.5 truncate"
                                  >
                                    {obj.isFolder ? (
                                      <Folder className="w-3 h-3 text-blue-600 shrink-0" />
                                    ) : (
                                      <FileText className="w-3 h-3 text-slate-500 shrink-0" />
                                    )}
                                    <span className="truncate text-slate-800">{obj.filename}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="pt-2 border-t border-slate-200 space-y-2">
                            <div className="text-[11px] font-semibold text-slate-800">
                              Push APK, Config, or Companion Bridge Directly to Phone Storage (MTP SendObject)
                            </div>
                            <input
                              ref={mtpFileInputRef}
                              type="file"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (!file) return;
                                e.target.value = '';
                                file
                                  .arrayBuffer()
                                  .then((buf) => void handlePushFileViaMtp(file.name, new Uint8Array(buf)))
                                  .catch((err) =>
                                    setMtpPushResult({
                                      ok: false,
                                      text: err?.message || 'Failed reading selected file.',
                                    })
                                  );
                              }}
                            />
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => mtpFileInputRef.current?.click()}
                                disabled={isPushingMtpFile || isBusy}
                                className="min-h-[40px] px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Upload className="w-3.5 h-3.5" />
                                <span>{isPushingMtpFile ? 'Sending via MTP...' : 'Send Any File / APK via MTP'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handlePushFileViaMtp(
                                    'powerstage-host-bridge.mjs',
                                    new TextEncoder().encode(bridgeScript)
                                  )
                                }
                                disabled={isPushingMtpFile || isBusy}
                                className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5 text-blue-600" />
                                <span>Push Bridge Script (.mjs)</span>
                              </button>
                            </div>

                            {mtpPushResult && (
                              <div
                                className={`p-2 rounded-lg border text-[11px] font-mono ${
                                  mtpPushResult.ok
                                    ? 'border-blue-200 bg-blue-50 text-blue-900'
                                    : 'border-rose-200 bg-rose-50 text-rose-800'
                                }`}
                              >
                                {mtpPushResult.text}
                              </div>
                            )}

                            <p className="text-[11px] text-slate-500 leading-relaxed">
                              MTP reads battery %, storage capacity, root files, and transfers APKs/scripts with zero RSA confirmation. Note: MTP cannot execute Android shell commands directly—open pushed APKs or scripts on the phone once transferred.
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5 max-h-40 overflow-y-auto">
                        {usbProbeReport.interfaces.map((iface) => (
                          <div
                            key={iface.interfaceNumber}
                            className="p-2 rounded-lg border border-slate-200 bg-white flex items-center justify-between gap-2 font-mono text-[11px]"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-800 truncate">
                                #{iface.interfaceNumber} · {iface.classification}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                Class 0x{safeHex(iface.interfaceClass)} / Sub 0x
                                {safeHex(iface.interfaceSubclass)} / Proto 0x
                                {safeHex(iface.interfaceProtocol)}
                              </div>
                            </div>
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] shrink-0 ${
                                iface.claimStatus === 'claimable'
                                  ? 'bg-blue-50 border-blue-200 text-blue-700'
                                  : 'bg-slate-100 border-slate-200 text-slate-600'
                              }`}
                            >
                              {iface.claimStatus === 'claimable'
                                ? 'Claimable'
                                : iface.claimStatus === 'os_managed'
                                ? 'OS Driver'
                                : iface.claimStatus === 'untested'
                                ? 'Detected'
                                : 'OS Held'}
                            </span>
                          </div>
                        ))}
                      </div>

                      {usbProbeReport.openOk &&
                        usbProbeReport.interfaces.some((i) => i.isMtpOrPtp && i.hasBulkInOut) && (
                          <button
                            type="button"
                            onClick={() => void handleProbeMtpInfo()}
                            disabled={isBusy}
                            className="min-h-[42px] w-full px-3 py-2 rounded-xl border border-blue-300 bg-white hover:bg-blue-50 text-blue-700 font-semibold text-xs cursor-pointer"
                          >
                            {usbProbeReport.mtpProbe?.ok
                              ? 'Refresh MTP Telemetry, Battery & Storage Folders'
                              : 'Inspect Phone via MTP (Battery, Storage, Files & Push — No ADB)'}
                          </button>
                        )}

                      {usbProbeReport.aoaProbe.supported && !usbProbeReport.isAoaAccessoryPid && (
                        <button
                          type="button"
                          onClick={() => void handleSwitchToAoa()}
                          disabled={isBusy}
                          className="min-h-[42px] w-full px-3 py-2 rounded-xl border border-blue-300 bg-white hover:bg-blue-50 text-blue-700 font-semibold text-xs cursor-pointer"
                        >
                          Switch Phone into AOA v{usbProbeReport.aoaProbe.protocolVersion} Accessory Mode (No ADB)
                        </button>
                      )}

                      {aoaSwitchNote && (
                        <div className="p-2.5 rounded-lg border border-blue-200 bg-blue-50 text-xs text-blue-900">
                          {aoaSwitchNote}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {altTab === 'serial' && (
                <div className="space-y-3">
                  {!WebSerialPortBridge.isSupported() ? (
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700 space-y-2.5">
                      <p>
                        WebSerial COM ports are only exposed on Desktop Chrome/Edge (Android browsers do not implement <code className="font-mono">navigator.serial</code>).
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setAltError(null);
                          setStage('hch_setup');
                        }}
                        className="min-h-[42px] w-full px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        Use Termux / Local Hub (Direct USB &amp; Wireless ADB)
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleConnectSerialModem()}
                          disabled={isBusy}
                          className="min-h-[44px] flex-1 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <Terminal className="w-4 h-4" />
                          <span>{serialConnected ? 'Switch / Re-pick COM Port' : 'Open Phone Serial / Modem COM Port'}</span>
                        </button>

                        {serialConnected && (
                          <button
                            type="button"
                            onClick={() => void handleProbeSerialAt()}
                            disabled={isBusy}
                            className="min-h-[44px] px-3 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold cursor-pointer"
                          >
                            Query ATI / Model / IMEI
                          </button>
                        )}
                      </div>

                      <div className="rounded-xl border border-slate-200 bg-slate-50 overflow-hidden">
                        <div className="p-2.5 max-h-36 overflow-y-auto font-mono text-[11px] text-slate-800 bg-white space-y-1">
                          {serialLogs.length === 0 ? (
                            <div className="text-slate-400">
                              Select your phone&apos;s Modem / CDC Serial / Diagnostic COM port above. Works on unlocked phones without USB Debugging.
                            </div>
                          ) : (
                            serialLogs.map((line, i) => (
                              <div key={i} className="break-all">
                                {line}
                              </div>
                            ))
                          )}
                        </div>

                        <div className="p-2 border-t border-slate-200 flex items-center gap-2">
                          <input
                            type="text"
                            value={atCommandInput}
                            onChange={(e) => setAtCommandInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleSendSerialAt();
                            }}
                            placeholder="AT command (ATI, AT+CGMM, AT+CGSN)"
                            className="flex-1 min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs text-slate-900"
                          />
                          <button
                            type="button"
                            disabled={!serialConnected || !atCommandInput.trim()}
                            onClick={() => void handleSendSerialAt()}
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>Send</span>
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {altTab === 'fastboot' && (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => void handleConnectFastbootProbe()}
                    disabled={isBusy || isWebUsbUnsupported}
                    className="min-h-[44px] w-full px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Cpu className="w-4 h-4" />
                    <span>Connect Bootloader / Fastboot USB (No RSA Keys)</span>
                  </button>

                  {fastbootInfo && (
                    <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50 text-xs text-blue-950 space-y-1 font-mono">
                      <div className="font-bold">
                        Connected: {fastbootInfo.productName} ({fastbootInfo.serialNumber})
                      </div>
                      <div>
                        Unlocked: {fastbootInfo.variables?.['unlocked'] || 'unknown'} · Slot:{' '}
                        {fastbootInfo.variables?.['current-slot'] || 'a'}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {altTab === 'hid' && (
                <div className="space-y-3">
                  {isWebHidUnsupported ? (
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700 space-y-2">
                      <div className="font-semibold text-slate-900">
                        WebHID (navigator.hid) is unavailable on this browser
                      </div>
                      <p className="leading-relaxed">
                        Android Chrome and embedded mobile browsers do not expose the desktop WebHID API. Use <strong className="text-slate-900">Any USB / MTP / AOA</strong> over OTG or <strong className="text-slate-900">Wireless Debugging / Local Hub</strong> below.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => void handleProbeHid(false)}
                          disabled={isBusy}
                          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <Usb className={`w-4 h-4 ${isBusy ? 'animate-spin' : ''}`} />
                          <span>Scan WebHID USB Interfaces</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleProbeHid(true)}
                          disabled={isBusy}
                          className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-blue-600" />
                          <span>Check Paired WebHID</span>
                        </button>
                      </div>

                      {hidTestStatus && (
                        <div className="p-2.5 rounded-lg border border-blue-200 bg-blue-50 text-xs text-blue-900 font-mono">
                          {hidTestStatus}
                        </div>
                      )}

                      {hidDevices.length > 0 && (
                        <div className="space-y-2 text-xs">
                          {hidDevices.map((d, idx) => (
                            <div
                              key={`${d.vendorId}-${d.productId}-${idx}`}
                              className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2 font-mono">
                                <span className="text-slate-900 font-semibold truncate">
                                  {d.productName}
                                </span>
                                <span className="text-blue-700 shrink-0">
                                  0x{safeHex(d.vendorId, 4)}:0x{safeHex(d.productId, 4)}
                                </span>
                              </div>

                              <div className="text-[11px] text-slate-600">
                                {d.statusNote}
                              </div>

                              {d.collections.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
                                  {d.collections.map((col, cIdx) => (
                                    <span
                                      key={cIdx}
                                      className={`px-2 py-0.5 rounded border ${
                                        col.isProtected
                                          ? 'border-slate-300 bg-white text-slate-600'
                                          : 'border-blue-200 bg-blue-50 text-blue-800'
                                      }`}
                                    >
                                      {col.label}
                                      {col.isProtected ? ' · OS Protected' : ''}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {d.canTestOpen && (
                                <button
                                  type="button"
                                  onClick={() => void handleTestOpenHid(d.vendorId, d.productId)}
                                  disabled={isBusy}
                                  className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-800 text-[11px] font-semibold cursor-pointer"
                                >
                                  Test Safe Open &amp; Release
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setErrorMessage(null);
                      setStage('hch_setup');
                    }}
                    className="min-h-[44px] w-full px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
                  >
                    Use Wireless Debugging (Wi-Fi ADB Pair) / Local Hub
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setAltError(null);
                  setStage('usb_connect');
                }}
                className="min-h-[44px] w-full px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Back to Standard USB-C OTG Setup</span>
              </button>
            </div>
          )}

          {/* STAGE 2: Phone Screen RSA Trust Prompt */}
          {stage === 'rsa_trust' && (
            <div className="space-y-3">
              <div className="p-4 rounded-xl border border-blue-200 bg-blue-50 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-blue-900 font-bold">
                    <Smartphone className="w-5 h-5 text-blue-600 shrink-0" />
                    <span>Confirm WebADB RSA Prompt on Phone</span>
                  </div>
                  {awaitingRsaTap && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-blue-200 text-blue-700 text-[11px] font-semibold">
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      <span>Listening</span>
                    </span>
                  )}
                </div>

                <ol className="text-xs text-blue-950 space-y-1 list-decimal list-inside leading-relaxed">
                  <li>
                    Keep the target phone <strong className="font-semibold">unlocked</strong> and set USB mode to <strong className="font-semibold">File Transfer (MTP)</strong>.
                  </li>
                  <li>
                    Tap <strong className="font-semibold">Allow</strong> on <strong className="font-semibold">&ldquo;Allow USB debugging?&rdquo;</strong> and check <strong className="font-semibold">Always allow from this computer</strong>.
                  </li>
                  <li>
                    If no popup appears within 5 seconds, tap <strong className="font-semibold">Re-send RSA Popup Now</strong> or rotate a fresh keypair below.
                  </li>
                </ol>

                {statusMessage && (
                  <div className="p-2 rounded-lg border border-blue-200 bg-white text-xs font-mono text-blue-900">
                    {statusMessage}
                  </div>
                )}
              </div>

              {rsaKeyInfo && (
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                      <Key className="w-3.5 h-3.5 text-blue-600" />
                      <span>WebADB RSA-2048 Key Fingerprint</span>
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {rsaKeyInfo.keyLabel}
                    </span>
                  </div>

                  <div className="p-2 rounded-lg border border-slate-200 bg-white font-mono text-[11px] text-slate-800 break-all">
                    SHA-256: {rsaKeyInfo.sha256Fingerprint}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopy(rsaKeyInfo.publicKeyString, 'adb_pubkey')}
                      className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'adb_pubkey' ? (
                        <Check className="w-3.5 h-3.5 text-blue-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-slate-600" />
                      )}
                      <span>{copiedKey === 'adb_pubkey' ? 'Copied adbkey.pub' : 'Copy adbkey.pub'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowPubKeyString((v) => !v)}
                      className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer"
                    >
                      {showPubKeyString ? 'Hide Public Key' : 'View adbkey.pub'}
                    </button>
                  </div>

                  {showPubKeyString && (
                    <div className="p-2 rounded-lg border border-slate-200 bg-white font-mono text-[10px] text-slate-600 break-all max-h-24 overflow-y-auto">
                      {rsaKeyInfo.publicKeyString}
                    </div>
                  )}
                </div>
              )}

              {!hostStatus.online && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleResendRsaPrompt()}
                    className="min-h-[44px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Re-send RSA Popup Now</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleRotateRsaKey()}
                    disabled={isRotatingRsaKey}
                    className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Key className="w-3.5 h-3.5 text-blue-600" />
                    <span>{isRotatingRsaKey ? 'Rotating RSA Key...' : 'New RSA Key & Re-prompt'}</span>
                  </button>
                </div>
              )}

              {awaitingRsaTap && (
                <button
                  type="button"
                  onClick={() => void handleCancelRsaWait()}
                  className="min-h-[40px] w-full px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Pause / Cancel RSA Wait
                </button>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void handleCancelRsaWait();
                    setErrorMessage(null);
                    setAltError(null);
                    setStage('alt_usb');
                  }}
                  className="min-h-[44px] px-3 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold cursor-pointer"
                >
                  Use MTP / Serial AT / AOA (No RSA)
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void handleCancelRsaWait();
                    setErrorMessage(null);
                    setStage('hch_setup');
                  }}
                  className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer"
                >
                  Switch to Wireless ADB Hub
                </button>
              </div>
            </div>
          )}

          {/* STAGE 1B: Integrated Host Companion Hub Setup */}
          {stage === 'hch_setup' && (
            <div className="space-y-4">
              <div className="p-1 bg-slate-100 rounded-xl grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => setHchPlatform('android_termux')}
                  className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    hchPlatform === 'android_termux'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  This Android Device (Termux)
                </button>
                <button
                  type="button"
                  onClick={() => setHchPlatform('desktop')}
                  className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    hchPlatform === 'desktop'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Laptop / Desktop PC
                </button>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900">
                    {hchPlatform === 'android_termux'
                      ? '1-Paste Android Termux Hub Setup'
                      : 'Run Host Bridge on Computer'}
                  </span>
                  {hchCheckCount > 0 && (
                    <span className="font-mono text-slate-500 tabular-nums">
                      Check #{hchCheckCount}
                    </span>
                  )}
                </div>

                {hchPlatform === 'android_termux' ? (
                  <ol className="space-y-2 text-xs text-slate-600 list-decimal list-inside leading-relaxed">
                    <li>Tap <strong className="text-slate-900">Download .mjs Script</strong> (Android Chrome saves it to <code className="font-mono text-slate-800">/sdcard/Download</code>, not <code className="font-mono text-slate-800">~/downloads</code>).</li>
                    <li>Tap <strong className="text-slate-900">Copy Termux Auto-Start</strong>, open <strong className="text-slate-900">Termux</strong>, paste, and press Enter (installs Node + ADB and finds your file automatically).</li>
                    <li>Return here and tap <strong className="text-slate-900">Test &amp; Verify Hub Connection</strong>.</li>
                  </ol>
                ) : (
                  <ol className="space-y-2 text-xs text-slate-600 list-decimal list-inside leading-relaxed">
                    <li>Tap <strong className="text-slate-900">Download .mjs Script</strong> to save <code className="font-mono text-slate-800">powerstage-host-bridge.mjs</code>.</li>
                    <li>Open a terminal in your Downloads folder, paste the start command, and press Enter.</li>
                    <li>Tap <strong className="text-slate-900">Test &amp; Verify Hub Connection</strong> below.</li>
                  </ol>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(
                        hchPlatform === 'android_termux' ? termuxOneLiner : desktopCommand,
                        'hch_cmd'
                      )
                    }
                    className="min-h-[44px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {copiedKey === 'hch_cmd' ? (
                      <Check className="w-4 h-4" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                    <span>
                      {copiedKey === 'hch_cmd'
                        ? 'Command Copied!'
                        : hchPlatform === 'android_termux'
                        ? 'Copy 1-Line Termux Setup'
                        : 'Copy Start Command'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(bridgeScript, 'powerstage-host-bridge.mjs', 'text/javascript')
                    }
                    className="min-h-[44px] px-3 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-blue-600" />
                    <span>Download .mjs Script</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAdvancedConfig((v) => !v)}
                  className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                >
                  {showAdvancedConfig ? 'Hide URL & Token Options' : 'Edit Hub URL or Token'}
                </button>

                {showAdvancedConfig && (
                  <div className="space-y-2.5 pt-2 border-t border-slate-200 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">
                        Local Hub URL
                      </label>
                      <input
                        type="text"
                        value={hostConfig.url}
                        onChange={(e) => handleUpdateHostConfig({ url: e.target.value })}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">
                        Session Token
                      </label>
                      <input
                        type="text"
                        value={hostConfig.token}
                        onChange={(e) => handleUpdateHostConfig({ token: e.target.value })}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>

              {errorMessage && (
                <div className="p-3.5 rounded-xl border border-slate-300 bg-slate-50 text-xs text-slate-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {intent.id !== 'hub_setup' && (
                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage(null);
                    setStage('usb_connect');
                  }}
                  className="min-h-[44px] w-full px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Try Direct USB-C OTG Cable Instead</span>
                </button>
              )}
            </div>
          )}

          {/* STAGE 2B: Hub Connected, Pair Target Phone via Wireless Debugging or USB */}
          {stage === 'adb_target' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50 text-xs text-blue-900 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>Local Hub Online ({hostStatus.hostname || 'local'})</span>
                </div>
                <span className="font-mono tabular-nums">{hostStatus.latencyMs ?? 1}ms</span>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="flex items-center gap-2 font-semibold text-slate-900 text-sm">
                  <Wifi className="w-4 h-4 text-blue-600" />
                  <span>Connect Target Phone via Wireless Debugging</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  On the target phone open <strong className="text-slate-900">Developer options &rarr; Wireless debugging</strong>. First pair with IP:Port &amp; 6-digit code, then connect using the main IP:Port shown on Wireless debugging.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  <input
                    type="text"
                    value={wirelessPairHost}
                    onChange={(e) => setWirelessPairHost(e.target.value)}
                    placeholder="Pair IP:Port"
                    className="sm:col-span-2 min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono text-xs"
                  />
                  <input
                    type="text"
                    value={wirelessPairCode}
                    onChange={(e) => setWirelessPairCode(e.target.value)}
                    placeholder="6-digit code"
                    className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleWirelessPairAndConnect('pair')}
                  disabled={isBusy}
                  className="min-h-[44px] w-full px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold cursor-pointer"
                >
                  Step A · Run Wireless ADB Pair
                </button>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs pt-2 border-t border-slate-200">
                  <input
                    type="text"
                    value={wirelessConnectHost}
                    onChange={(e) => setWirelessConnectHost(e.target.value)}
                    placeholder="Connect IP:Port (e.g. 192.168.1.50:41235)"
                    className="sm:col-span-2 min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void handleWirelessPairAndConnect('connect')}
                    disabled={isBusy}
                    className="min-h-[44px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Step B · Connect
                  </button>
                </div>

                {wirelessStatus && (
                  <div className="p-2.5 rounded-lg border border-slate-200 bg-white font-mono text-xs text-slate-700">
                    {wirelessStatus}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STAGE 3: Confirm Live Intent Execution */}
          {stage === 'confirm_intent' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-blue-200 bg-blue-50 space-y-2">
                <div className="flex items-center gap-2 text-blue-900 font-bold text-sm">
                  <ShieldCheck className="w-5 h-5 text-blue-600 shrink-0" />
                  <span>
                    {usbSession
                      ? `Connected: ${usbSession.productName}`
                      : authorizedHubTarget
                      ? `Connected: ${authorizedHubTarget.serial}`
                      : hostStatus.online
                      ? `Connected: ${hostStatus.hostname || 'Local Companion Hub'}`
                      : 'Live Hardware Link Ready'}
                  </span>
                </div>
                <div className="text-xs font-mono text-blue-800 flex flex-wrap items-center gap-2">
                  <span>
                    {usbSession ? 'Direct USB-C OTG' : 'Local Companion Hub'}
                  </span>
                  {usbSession && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        VID 0x{safeHex(usbSession.vendorId, 4)}
                      </span>
                    </>
                  )}
                  {hostStatus.online && hostStatus.latencyMs !== undefined && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{hostStatus.latencyMs}ms</span>
                    </>
                  )}
                </div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
                <div className="font-semibold text-slate-900 text-sm">
                  Confirm Action on Target Phone
                </div>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  {meta.confirmDescription}
                </p>
                {meta.commandPreview && (
                  <pre className="p-3 rounded-lg border border-slate-200 bg-white font-mono text-[11px] text-slate-800 overflow-x-auto whitespace-pre-wrap break-all">
                    {meta.commandPreview}
                  </pre>
                )}
              </div>
            </div>
          )}

          {/* STAGE 3B: Executing */}
          {stage === 'executing' && (
            <div className="p-6 rounded-xl border border-slate-200 bg-slate-50 flex flex-col items-center text-center space-y-3">
              <RefreshCw className="w-8 h-8 text-blue-600 animate-spin" />
              <div className="font-semibold text-slate-900">Sending Live Command to Phone...</div>
              <p className="text-xs text-slate-600">
                Keep the USB-C OTG cable or Wireless Hub link active until confirmation appears.
              </p>
            </div>
          )}

          {/* STAGE 4: Completed */}
          {stage === 'completed' && completionInfo && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50 space-y-2">
                <div className="flex items-center gap-2 text-emerald-950 font-bold text-base">
                  <AnimatedSuccessCheckmark sizeClass="w-5 h-5" />
                  <span>{meta.completedTitle}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-emerald-800 font-mono">
                  <span>{completionInfo.transportLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{completionInfo.durationMs}ms</span>
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 font-mono text-xs text-slate-800 break-words">
                {completionInfo.stdout}
              </div>
            </div>
          )}

          {/* ERROR STAGE */}
          {stage === 'error' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 space-y-2">
                <div className="flex items-center gap-2 text-rose-900 font-bold">
                  <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                  <span>Connection Interrupted</span>
                </div>
                <p className="text-xs sm:text-sm text-rose-800 leading-relaxed">
                  {errorMessage || 'Could not reach target hardware.'}
                </p>
              </div>

              {isIframeBlockedUsb && typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] w-full px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Open in Full Chrome Tab (Unlock WebUSB OTG)</span>
                </a>
              )}

              <button
                type="button"
                onClick={() => {
                  setErrorMessage(null);
                  setAltError(null);
                  setStage('alt_usb');
                }}
                className="min-h-[44px] w-full px-4 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold cursor-pointer"
              >
                Switch Transport: Try Serial AT Modem, Unfiltered USB / AOA, or Fastboot
              </button>

              <button
                type="button"
                onClick={() => {
                  setErrorMessage(null);
                  setStage('hch_setup');
                }}
                className="min-h-[44px] w-full px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Use Local Companion Hub (Termux + Wireless ADB)
              </button>
            </div>
          )}
        </div>

        {/* Thumb-Zone Footer Actions: Always 1 Next Correlating Action + Exit Toggle */}
        <div className="p-4 sm:px-5 sm:py-4 border-t border-slate-200 bg-slate-50 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={handleExitWizard}
            className="min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer whitespace-nowrap"
          >
            <X className="w-4 h-4" />
            <span>{stage === 'completed' ? 'Back to Staging Hub' : 'Exit & Return to Menu'}</span>
          </button>

          {stage === 'usb_connect' && (
            <button
              type="button"
              onClick={() =>
                isWebUsbUnsupported
                  ? setStage('hch_setup')
                  : void handleConnectUsbOtg(false)
              }
              disabled={isBusy}
              className="min-h-[48px] flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-xs whitespace-nowrap"
            >
              <Usb className={`w-4 h-4 ${isBusy ? 'animate-spin' : ''}`} />
              <span>
                {isWebUsbUnsupported
                  ? 'Setup Local Companion Hub'
                  : isBusy
                  ? 'Opening USB Selector...'
                  : 'Connect Phone via USB-C OTG'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}

          {stage === 'alt_usb' && (
            <button
              type="button"
              onClick={() => {
                if (altTab === 'probe') void handleUniversalUsbScan();
                else if (altTab === 'serial') void handleConnectSerialModem();
                else if (altTab === 'fastboot') void handleConnectFastbootProbe();
                else if (isWebHidUnsupported) setStage('hch_setup');
                else void handleProbeHid(false);
              }}
              disabled={isBusy}
              className="min-h-[48px] flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-xs whitespace-nowrap"
            >
              <Usb className={`w-4 h-4 ${isBusy ? 'animate-spin' : ''}`} />
              <span>
                {altTab === 'probe'
                  ? 'Scan Any USB Phone'
                  : altTab === 'serial'
                  ? 'Open Serial / Modem COM'
                  : altTab === 'fastboot'
                  ? 'Connect Fastboot USB'
                  : isWebHidUnsupported
                  ? 'Open Wireless ADB / Hub'
                  : 'Scan WebHID USB'}
              </span>
            </button>
          )}

          {stage === 'rsa_trust' && (
            <button
              type="button"
              onClick={() =>
                hostStatus.online
                  ? void handleRefreshHubDevices()
                  : void handleResendRsaPrompt()
              }
              disabled={hostStatus.online ? isBusy : isRotatingRsaKey}
              className="min-h-[48px] flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-xs whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${awaitingRsaTap || isBusy ? 'animate-spin' : ''}`} />
              <span>
                {hostStatus.online
                  ? isBusy
                    ? 'Checking Hub Authorization...'
                    : 'Check Phone Trust Now'
                  : awaitingRsaTap
                  ? 'Re-send RSA Popup Now'
                  : 'Send RSA Prompt to Phone'}
              </span>
            </button>
          )}

          {stage === 'hch_setup' && (
            <button
              type="button"
              onClick={() => void handleTestHchConnection()}
              disabled={isBusy}
              className="min-h-[48px] flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-xs whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${isBusy ? 'animate-spin' : ''}`} />
              <span>{isBusy ? 'Checking Local Hub...' : 'Test & Verify Hub Connection'}</span>
            </button>
          )}

          {stage === 'adb_target' && (
            <button
              type="button"
              onClick={() => void handleRefreshHubDevices()}
              disabled={isBusy}
              className="min-h-[48px] flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-xs whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${isBusy ? 'animate-spin' : ''}`} />
              <span>{isBusy ? 'Scanning ADB Targets...' : 'Check Connected Phones'}</span>
            </button>
          )}

          {stage === 'confirm_intent' && (
            <button
              type="button"
              onClick={() => void handleConfirmAndExecuteIntent()}
              disabled={isBusy}
              className="min-h-[48px] flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-xs whitespace-nowrap"
            >
              <Check className="w-4 h-4" />
              <span>{meta.confirmButtonLabel}</span>
            </button>
          )}

          {stage === 'error' && (
            <button
              type="button"
              onClick={() => {
                setErrorMessage(null);
                setStage('usb_connect');
              }}
              className="min-h-[48px] flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-xs whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry USB-C OTG Connection</span>
            </button>
          )}

          {stage === 'completed' && (
            <button
              type="button"
              onClick={handleExitWizard}
              className="min-h-[48px] flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-xs whitespace-nowrap"
            >
              <AnimatedSuccessCheckmark variant="on-primary" sizeClass="w-4 h-4" />
              <span>Done</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
