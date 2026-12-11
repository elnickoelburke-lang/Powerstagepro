/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cable,
  Check,
  ChevronDown,
  Copy,
  Download,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Usb,
  Wifi,
  Zap,
} from 'lucide-react';
import {
  generateHostBridgeNodeScript,
  generateLinuxBridgeLauncherSh,
  generateMacLinuxOneLinerSh,
  generateTermuxFindAndRunOneLiner,
  generateWindowsBridgeLauncherPs1,
  generateWindowsOneLinerPs,
  loadHostBridgeConfig,
} from '../utils/dualPlaneCommandBus';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import { sharedSwitchboardRoom } from '../utils/switchboardRoomClient';
import { unifiedLifecycleTrigger } from '../utils/transportLiaisonLifecycle';
import {
  CONNECTION_TRACK_META,
  getVerifiedLiveChannels,
  unifiedConsoleBridge,
  type ConnectionTrackId,
  type UnifiedBridgeChannelId,
  type UnifiedConsoleBridgeSnapshot,
} from '../utils/unifiedConsoleBridge';

interface ConnectionSelectorPillProps {
  onOpenConsoleBridge?: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

function getSwitchboardWsUrl(): string {
  if (typeof window === 'undefined') return 'ws://127.0.0.1:3000/ws/switchboard';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/switchboard`;
}

export const ConnectionSelectorPill: React.FC<ConnectionSelectorPillProps> = ({
  onOpenConsoleBridge,
  onLogTelemetry,
}) => {
  const [snap, setSnap] = useState<UnifiedConsoleBridgeSnapshot>(() =>
    unifiedConsoleBridge.getSnapshot()
  );
  const [isOpen, setIsOpen] = useState(false);
  const [trackFilter, setTrackFilter] = useState<ConnectionTrackId>('all');
  const [isAutoPicking, setIsAutoPicking] = useState(false);
  const [busyChannelId, setBusyChannelId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return unifiedConsoleBridge.subscribe(setSnap);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [isOpen]);

  const liveChannels = useMemo(() => getVerifiedLiveChannels(snap.channels), [snap.channels]);
  const activeChannelMeta = useMemo(() => {
    if (snap.activeChannel !== 'auto') {
      return snap.channels.find((c) => c.id === snap.activeChannel) || null;
    }
    return liveChannels[0] || null;
  }, [snap.activeChannel, snap.channels, liveChannels]);

  const primaryDeviceLabel = useMemo(() => {
    if (snap.allDevices.length > 0) {
      const selected = snap.allDevices.find(
        (d) => d.serial && d.serial === snap.selectedAdbSerial
      );
      return selected?.label || snap.allDevices[0].label;
    }
    if (snap.hostStatus.online && snap.hostStatus.hostname) {
      return snap.hostStatus.hostname;
    }
    return '';
  }, [snap.allDevices, snap.selectedAdbSerial, snap.hostStatus]);

  const pillChannelText = activeChannelMeta
    ? `${snap.autoFallbackEnabled ? 'Auto' : 'Manual'} · ${activeChannelMeta.shortLabel}`
    : liveChannels.length > 0
      ? `Auto · ${liveChannels[0].shortLabel}`
      : 'Connect Link';

  const filteredChannels = useMemo(() => {
    if (trackFilter === 'all') return snap.channels;
    return snap.channels.filter((ch) => ch.track === trackFilter);
  }, [snap.channels, trackFilter]);

  const hostCfg = loadHostBridgeConfig();
  const roomCode = snap.roomSnapshot.room || 'PSLAB01';
  const switchboardWsUrl = getSwitchboardWsUrl();

  const handleCopyCommand = async (id: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setFeedback({ ok: true, text: `Copied ${label} launcher command.` });
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2200);
    } catch {
      setFeedback({ ok: false, text: 'Clipboard write blocked by browser.' });
    }
  };

  const handleDownloadMjs = () => {
    const script = generateHostBridgeNodeScript(hostCfg.token, 8765);
    downloadBlob(script, 'powerstage-host-bridge.mjs', 'text/javascript');
    setFeedback({
      ok: true,
      text: 'Downloaded powerstage-host-bridge.mjs. Paste any 1-line command below to start.',
    });
  };

  const handleDownloadWinPs1 = () => {
    const ps1 = generateWindowsBridgeLauncherPs1(
      hostCfg.token,
      8765,
      switchboardWsUrl,
      roomCode
    );
    downloadBlob(ps1, 'launch-powerstage-bridge.ps1', 'text/plain');
    setFeedback({
      ok: true,
      text: 'Downloaded launch-powerstage-bridge.ps1 (with pre-wired Switchboard WSS tunnel).',
    });
  };

  const handleDownloadUnixSh = () => {
    const sh = generateLinuxBridgeLauncherSh(hostCfg.token, 8765, switchboardWsUrl, roomCode);
    downloadBlob(sh, 'launch-powerstage-bridge.sh', 'text/x-shellscript');
    setFeedback({
      ok: true,
      text: 'Downloaded launch-powerstage-bridge.sh (with pre-wired Switchboard WSS tunnel) for macOS / Linux.',
    });
  };

  const handleAutoPick = async () => {
    setIsAutoPicking(true);
    setFeedback(null);
    try {
      const res = await unifiedConsoleBridge.autoPickBestChannel({
        connectLocalIfNeeded: true,
        preferExisting: true,
      });
      setFeedback({ ok: Boolean(res.pickedChannel), text: res.reason });
      onLogTelemetry?.(
        res.pickedChannel ? 'success' : 'warn',
        res.reason,
        'bridge:autopick'
      );
      if (res.pickedChannel) {
        setTimeout(() => setIsOpen(false), 750);
      }
    } finally {
      setIsAutoPicking(false);
    }
  };

  const handleConnectToggle = async (channelId: UnifiedBridgeChannelId, isConnected: boolean) => {
    setBusyChannelId(`conn:${channelId}`);
    setFeedback(null);
    try {
      const res = isConnected
        ? await unifiedConsoleBridge.disconnectChannel(channelId)
        : await unifiedConsoleBridge.connectChannel(channelId);
      setFeedback({ ok: res.ok, text: res.message });
      onLogTelemetry?.(res.ok ? 'success' : 'warn', res.message, `bridge:${isConnected ? 'disconnect' : 'connect'} ${channelId}`);
    } finally {
      setBusyChannelId(null);
    }
  };

  const handleToggleUsbDebug = async (channelId: UnifiedBridgeChannelId, current: boolean) => {
    setBusyChannelId(`usb:${channelId}`);
    try {
      const res = await unifiedConsoleBridge.toggleChannelUsbDebugging(channelId, !current, hostCfg);
      setFeedback({ ok: res.ok, text: res.message });
      onLogTelemetry?.(res.ok ? 'action' : 'warn', res.message);
    } finally {
      setBusyChannelId(null);
    }
  };

  const handleToggleAdbAuth = async (channelId: UnifiedBridgeChannelId, current: boolean) => {
    setBusyChannelId(`auth:${channelId}`);
    try {
      const res = await unifiedConsoleBridge.toggleChannelAdbAuth(channelId, !current, hostCfg);
      setFeedback({ ok: res.ok, text: res.message });
      onLogTelemetry?.(res.ok ? 'action' : 'warn', res.message);
    } finally {
      setBusyChannelId(null);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        className={`h-8 px-2.5 sm:px-3 rounded-lg border text-xs font-medium flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
          liveChannels.length > 0
            ? 'border-emerald-300 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/35 text-slate-900 dark:text-slate-100 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/55'
            : 'border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
        title={snap.lastAutoPickReason || 'Collapsible Connection Selector & Autopicker'}
      >
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
            snap.isProbing || isAutoPicking
              ? 'bg-amber-500'
              : liveChannels.length > 0
                ? 'bg-emerald-500'
                : 'bg-slate-400 dark:bg-slate-600'
          }`}
          aria-hidden="true"
        />
        <span className="font-semibold truncate max-w-[140px] sm:max-w-[180px]">
          {pillChannelText}
        </span>
        <span className="hidden sm:inline text-slate-400 dark:text-slate-600" aria-hidden="true">
          ·
        </span>
        <span className="hidden sm:inline font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
          {liveChannels.length} live
        </span>
        {primaryDeviceLabel && (
          <>
            <span className="hidden lg:inline text-slate-400 dark:text-slate-600" aria-hidden="true">
              ·
            </span>
            <span className="hidden lg:inline text-[11px] text-slate-600 dark:text-slate-300 truncate max-w-[140px]">
              {primaryDeviceLabel}
            </span>
          </>
        )}
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-500 dark:text-slate-400 transition-transform ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Connection Selector and Autopicker"
          className="fixed sm:absolute left-2 right-2 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 top-14 sm:top-10 z-50 w-auto sm:w-[680px] max-w-[calc(100vw-1rem)] max-h-[82vh] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Header & Auto-Pick Row */}
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Cable className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <h3 className="font-[family-name:var(--font-display)] text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Connection Selector &amp; Autopicker
                </h3>
                <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                  {liveChannels.length}/14 live
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {snap.lastAutoPickReason || 'Priority auto-pick & live channel failover across USB, Local Host, and Wireless.'}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleAutoPick()}
                disabled={isAutoPicking}
                className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{isAutoPicking ? 'Auto-Picking…' : 'Auto-Pick Best Live'}</span>
              </button>
              <button
                type="button"
                onClick={() => unifiedConsoleBridge.setAutoFallbackEnabled(!snap.autoFallbackEnabled)}
                aria-pressed={snap.autoFallbackEnabled}
                className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  snap.autoFallbackEnabled
                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                }`}
                title="Automatically fail over to next live channel if the active link drops"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Fallback {snap.autoFallbackEnabled ? 'ON' : 'OFF'}</span>
              </button>
              <button
                type="button"
                onClick={() => void unifiedConsoleBridge.probeAllChannels(true)}
                disabled={snap.isProbing}
                aria-label="Re-probe all channels"
                className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer transition-colors"
                title="Probe all 14 channels"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${snap.isProbing ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
            {feedback && (
              <div
                className={`px-4 py-2 text-xs flex items-center justify-between gap-2 ${
                  feedback.ok
                    ? 'bg-emerald-50/80 dark:bg-emerald-950/35 text-emerald-800 dark:text-emerald-200'
                    : 'bg-amber-50/80 dark:bg-amber-950/35 text-amber-800 dark:text-amber-200'
                }`}
              >
                <span className="truncate">{feedback.text}</span>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  className="text-[11px] font-semibold opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Zero-Friction Local Bridge Autonomous Launcher Section */}
            <div className="px-4 py-3 space-y-2.5 bg-white dark:bg-slate-950">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <Terminal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Local Bridge Quick-Pair
                  </span>
                  <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span
                    className={`font-mono text-[11px] ${
                      snap.hostStatus.online
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {snap.hostStatus.online
                      ? `Online (${snap.hostStatus.via || 'ws'} · ${snap.hostStatus.resolvedUrl || hostCfg.url})`
                      : `Standby (${hostCfg.url}) — Auto-pairs token on launch`}
                  </span>
                </div>
                {onOpenConsoleBridge && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      onOpenConsoleBridge();
                    }}
                    className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Full Bridge Console
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleDownloadMjs}
                  className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                  <span>Bridge (.mjs)</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadWinPs1}
                  className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Windows .ps1</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadUnixSh}
                  className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Mac/Linux .sh</span>
                </button>

                <span className="text-slate-300 dark:text-slate-700 mx-0.5" aria-hidden="true">
                  |
                </span>

                <button
                  type="button"
                  onClick={() =>
                    void handleCopyCommand(
                      'win',
                      generateWindowsOneLinerPs(hostCfg.token, switchboardWsUrl, roomCode, 8765),
                      'Windows PowerShell'
                    )
                  }
                  className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedId === 'win' ? (
                    <Check className="w-3 h-3 text-emerald-500" />
                  ) : (
                    <Copy className="w-3 h-3 text-slate-400" />
                  )}
                  <span>Copy PS1 Cmd</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyCommand(
                      'unix',
                      generateMacLinuxOneLinerSh(hostCfg.token, switchboardWsUrl, roomCode, 8765),
                      'macOS / Linux'
                    )
                  }
                  className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedId === 'unix' ? (
                    <Check className="w-3 h-3 text-emerald-500" />
                  ) : (
                    <Copy className="w-3 h-3 text-slate-400" />
                  )}
                  <span>Copy Unix Cmd</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyCommand(
                      'termux',
                      generateTermuxFindAndRunOneLiner(hostCfg.token, switchboardWsUrl, roomCode),
                      'Android Termux'
                    )
                  }
                  className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedId === 'termux' ? (
                    <Check className="w-3 h-3 text-emerald-500" />
                  ) : (
                    <Copy className="w-3 h-3 text-slate-400" />
                  )}
                  <span>Copy Termux Cmd</span>
                </button>
                {!snap.roomSnapshot.connected && (
                  <button
                    type="button"
                    onClick={() => {
                      sharedSwitchboardRoom.connect({
                        room: roomCode,
                        role: 'browser_console',
                        deviceName: 'PowerStage Browser Console',
                        transports: liveChannels.map((c) => c.id),
                      });
                      setFeedback({
                        ok: true,
                        text: `Joined Switchboard WSS Room ${roomCode} so remote/local bridge tunnels attach automatically.`,
                      });
                    }}
                    className="h-7 px-2.5 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-[11px] font-semibold text-blue-700 dark:text-blue-300 inline-flex items-center gap-1 cursor-pointer"
                    title="Attach to pre-wired Switchboard WSS room"
                  >
                    <Wifi className="w-3 h-3" />
                    <span>Join Tunnel {roomCode}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Active Target Device Picker (when multiple devices attached) */}
            {snap.allDevices.length > 0 && (
              <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50 dark:bg-slate-900/30">
                <div className="flex items-center gap-2 text-xs">
                  <Usb className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Target Device ({snap.allDevices.length})
                  </span>
                </div>
                <select
                  aria-label="Select target attached device"
                  value={snap.selectedAdbSerial || snap.allDevices[0]?.serial || ''}
                  onChange={(e) => unifiedConsoleBridge.selectAdbSerial(e.target.value)}
                  className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-mono text-slate-800 dark:text-slate-100"
                >
                  {snap.allDevices.map((dev) => (
                    <option key={dev.id} value={dev.serial || dev.id}>
                      {dev.label} · {dev.mode}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Track Filters */}
            <div className="px-4 py-2 flex items-center gap-1.5 overflow-x-auto bg-white dark:bg-slate-950">
              {CONNECTION_TRACK_META.map((trk) => {
                const isSelected = trackFilter === trk.id;
                return (
                  <button
                    key={trk.id}
                    type="button"
                    onClick={() => setTrackFilter(trk.id)}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      isSelected
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900'
                    }`}
                  >
                    {trk.shortLabel}
                  </button>
                );
              })}
            </div>

            {/* 14-Channel Compact Architectural List */}
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {filteredChannels.map((ch) => {
                const isLive = ch.status === 'connected';
                const isActiveRoute = snap.activeChannel === ch.id;
                const connBusy = busyChannelId === `conn:${ch.id}`;
                const usbBusy = busyChannelId === `usb:${ch.id}`;
                const authBusy = busyChannelId === `auth:${ch.id}`;

                return (
                  <div
                    key={ch.id}
                    className={`px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors ${
                      isActiveRoute ? 'bg-blue-50/40 dark:bg-blue-950/20' : 'hover:bg-slate-50/70 dark:hover:bg-slate-900/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            isLive
                              ? 'bg-emerald-500'
                              : ch.status === 'connecting'
                                ? 'bg-amber-500'
                                : ch.status === 'ready'
                                  ? 'bg-blue-500'
                                  : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        />
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {ch.label}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                          ·
                        </span>
                        <span
                          className={`text-[11px] font-medium ${
                            isLive
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {ch.statusText}
                        </span>
                        {typeof ch.latencyMs === 'number' && (
                          <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                            {ch.latencyMs}ms
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate pl-4 mt-0.5">
                        {ch.endpointSummary}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1 pl-4 sm:pl-0 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleUsbDebug(ch.id, ch.usbDebuggingEnabled)}
                        disabled={usbBusy}
                        className={`h-7 px-2 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                          ch.usbDebuggingEnabled
                            ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/30'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                        title="Toggle USB Debugging flag on channel"
                      >
                        USB {ch.usbDebuggingEnabled ? 'ON' : 'OFF'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleAdbAuth(ch.id, ch.adbAuthEnabled)}
                        disabled={authBusy}
                        className={`h-7 px-2 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                          ch.adbAuthEnabled
                            ? 'border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 bg-blue-50/60 dark:bg-blue-950/30'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                        title="Toggle ADB Auth key authorization on channel"
                      >
                        Auth {ch.adbAuthEnabled ? 'ON' : 'OFF'}
                      </button>
                      <button
                        type="button"
                        onClick={() => unifiedConsoleBridge.setActiveChannel(ch.id)}
                        className={`h-7 px-2 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors ${
                          isActiveRoute
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {isActiveRoute ? 'Routed' : 'Route'}
                      </button>
                      {(ch.supportsConnect || ch.supportsDisconnect) && (
                        <button
                          type="button"
                          disabled={connBusy}
                          onClick={() => void handleConnectToggle(ch.id, isLive)}
                          className={`h-7 px-2.5 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                            isLive
                              ? 'border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                              : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90'
                          }`}
                        >
                          {connBusy ? '…' : isLive ? 'Disconnect' : 'Connect'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIsOpen(false);
                          unifiedLifecycleTrigger.openForChannel(ch.id);
                        }}
                        aria-label={`Reset and Stage via ${ch.label}`}
                        title="1-Click Connect -> Pair -> Elevate -> Reset -> Provision"
                        className="h-7 w-7 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
