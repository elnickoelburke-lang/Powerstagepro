/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { executeLiveAdbShell, isAnyHardwareConnected } from './hardwareAdbBridge';
import { sharedHostWsClient, loadSavedBridgeAesKey } from './hostWebSocketClient';
import { loadHostBridgeConfig, pingHostBridge } from './dualPlaneCommandBus';
import { sharedSwitchboardRoom } from './switchboardRoomClient';

export type HotspotApiMode = 'local_only_hotspot' | 'system_tether_ap';

export interface HotspotInterfaceInfo {
  iface: string;
  ip: string;
  kind: string;
}

export interface AndroidHotspotHardwareProbe {
  probedAtIso: string;
  transport: string;
  model: string;
  sdkVersion: number;
  supportsLocalOnlyHotspot: boolean;
  wifiApStateSummary: string;
  interfaces: HotspotInterfaceInfo[];
  deviceOwnerSummary: string;
}

export interface HotspotTcpLogEntry {
  id: string;
  timestampIso: string;
  hostIp: string;
  port: number;
  commandType: 'ping' | 'adb_shell' | 'provision_trigger' | 'mode_toggle';
  commandLabel: string;
  ok: boolean;
  encrypted: boolean;
  output: string;
  latencyMs: number;
}

export interface HotspotControlState {
  enabled: boolean;
  port: number;
  apiMode: HotspotApiMode;
  allowAdbShell: boolean;
  allowProvisioningTriggers: boolean;
  requireAes256: boolean;
  autoStartOnBoot: boolean;
  targetGatewayIp: string;
  targetGatewayPort: number;
  tcpListenerActive: boolean;
  connectedPeers: number;
  recentCommands: number;
  isBusy: boolean;
  detectedInterfaces: HotspotInterfaceInfo[];
  androidHardware: AndroidHotspotHardwareProbe | null;
  lastActionResult: string | null;
  lastError: string | null;
  recentTcpLogs: HotspotTcpLogEntry[];
}

const HOTSPOT_CFG_STORAGE_KEY = 'powerstage_hotspot_control_cfg_v1';

interface PersistedHotspotConfig {
  enabled: boolean;
  port: number;
  apiMode: HotspotApiMode;
  allowAdbShell: boolean;
  allowProvisioningTriggers: boolean;
  requireAes256: boolean;
  autoStartOnBoot: boolean;
  targetGatewayIp: string;
  targetGatewayPort: number;
}

function loadPersistedConfig(): PersistedHotspotConfig {
  const defaults: PersistedHotspotConfig = {
    enabled: false,
    port: 9877,
    apiMode: 'local_only_hotspot',
    allowAdbShell: true,
    allowProvisioningTriggers: true,
    requireAes256: false,
    autoStartOnBoot: false,
    targetGatewayIp: '192.168.43.1',
    targetGatewayPort: 9877,
  };
  try {
    const raw = localStorage.getItem(HOTSPOT_CFG_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedHotspotConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      port:
        typeof parsed.port === 'number' && parsed.port >= 1024 && parsed.port <= 65535
          ? parsed.port
          : 9877,
      apiMode:
        parsed.apiMode === 'system_tether_ap' ? 'system_tether_ap' : 'local_only_hotspot',
      allowAdbShell: parsed.allowAdbShell !== false,
      allowProvisioningTriggers: parsed.allowProvisioningTriggers !== false,
      requireAes256: Boolean(parsed.requireAes256),
      autoStartOnBoot: Boolean(parsed.autoStartOnBoot),
      targetGatewayIp:
        typeof parsed.targetGatewayIp === 'string' && parsed.targetGatewayIp.trim()
          ? parsed.targetGatewayIp.trim()
          : '192.168.43.1',
      targetGatewayPort:
        typeof parsed.targetGatewayPort === 'number' &&
        parsed.targetGatewayPort >= 1024 &&
        parsed.targetGatewayPort <= 65535
          ? parsed.targetGatewayPort
          : 9877,
    };
  } catch {
    return defaults;
  }
}

function savePersistedConfig(state: HotspotControlState): void {
  try {
    const cfg: PersistedHotspotConfig = {
      enabled: state.enabled,
      port: state.port,
      apiMode: state.apiMode,
      allowAdbShell: state.allowAdbShell,
      allowProvisioningTriggers: state.allowProvisioningTriggers,
      requireAes256: state.requireAes256,
      autoStartOnBoot: state.autoStartOnBoot,
      targetGatewayIp: state.targetGatewayIp,
      targetGatewayPort: state.targetGatewayPort,
    };
    localStorage.setItem(HOTSPOT_CFG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage failures
  }
}

function parseHotspotInterfacesFromIpShow(raw: string): HotspotInterfaceInfo[] {
  const results: HotspotInterfaceInfo[] = [];
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\d+:\s*([^\s:]+)\s+inet\s+(\d{1,3}(?:\.\d{1,3}){3})/);
    if (!m) continue;
    const iface = m[1];
    const ip = m[2];
    if (ip.startsWith('127.')) continue;
    const lower = iface.toLowerCase();
    const kind =
      lower.startsWith('ap') || lower.includes('swlan') || ip.startsWith('192.168.43.')
        ? 'android_hotspot'
        : lower.includes('rndis') || lower.includes('usb')
        ? 'usb_tether'
        : lower.startsWith('wlan')
        ? 'wifi'
        : 'lan';
    results.push({ iface, ip, kind });
  }
  return results;
}

type StateListener = (state: HotspotControlState) => void;

class HotspotControlService {
  private listeners = new Set<StateListener>();
  private state: HotspotControlState;

  constructor() {
    const cfg = loadPersistedConfig();
    this.state = {
      ...cfg,
      tcpListenerActive: false,
      connectedPeers: 0,
      recentCommands: 0,
      isBusy: false,
      detectedInterfaces: [],
      androidHardware: null,
      lastActionResult: null,
      lastError: null,
      recentTcpLogs: [],
    };
  }

  getState(): HotspotControlState {
    return this.state;
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<HotspotControlState>, persist = false): HotspotControlState {
    this.state = { ...this.state, ...patch };
    if (persist) {
      savePersistedConfig(this.state);
    }
    for (const fn of this.listeners) {
      try {
        fn(this.state);
      } catch {
        // ignore subscriber errors
      }
    }
    return this.state;
  }

  private pushTcpLog(entry: Omit<HotspotTcpLogEntry, 'id' | 'timestampIso'>): void {
    const full: HotspotTcpLogEntry = {
      ...entry,
      id: `hstcp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestampIso: new Date().toISOString(),
    };
    this.emit({
      recentTcpLogs: [full, ...this.state.recentTcpLogs].slice(0, 30),
    });
  }

  updateConfig(
    patch: Partial<
      Pick<
        HotspotControlState,
        | 'port'
        | 'apiMode'
        | 'allowAdbShell'
        | 'allowProvisioningTriggers'
        | 'requireAes256'
        | 'autoStartOnBoot'
        | 'targetGatewayIp'
        | 'targetGatewayPort'
      >
    >
  ): HotspotControlState {
    const nextPort =
      typeof patch.port === 'number'
        ? Math.min(65535, Math.max(1024, Math.floor(patch.port)))
        : this.state.port;
    const nextTargetPort =
      typeof patch.targetGatewayPort === 'number'
        ? Math.min(65535, Math.max(1024, Math.floor(patch.targetGatewayPort)))
        : this.state.targetGatewayPort;
    return this.emit(
      {
        ...patch,
        port: nextPort,
        targetGatewayPort: nextTargetPort,
      },
      true
    );
  }

  async refreshBridgeHotspotStatus(): Promise<HotspotControlState> {
    if (!sharedHostWsClient.isReady()) {
      return this.emit({ tcpListenerActive: false });
    }
    const res = await sharedHostWsClient.getHotspotControlStatus();
    if (!res.ok) {
      return this.emit({
        lastError: res.error || res.stderr || 'Failed to read Host Bridge hotspot status.',
      });
    }
    return this.emit({
      tcpListenerActive: Boolean(res.active),
      detectedInterfaces: Array.isArray(res.hotspotInterfaces)
        ? res.hotspotInterfaces
        : this.state.detectedInterfaces,
      connectedPeers: typeof res.connectedPeers === 'number' ? res.connectedPeers : 0,
      recentCommands: typeof res.recentCommands === 'number' ? res.recentCommands : 0,
      lastError: null,
    });
  }

  async probeAndroidHotspotHardware(): Promise<AndroidHotspotHardwareProbe | null> {
    this.emit({ isBusy: true, lastError: null });
    try {
      const probeCmd = [
        'echo "MODEL=$(getprop ro.product.manufacturer) $(getprop ro.product.model)"',
        'echo "SDK=$(getprop ro.build.version.sdk)"',
        'echo "---IP---"',
        'ip -4 -o addr show 2>/dev/null | grep -E "ap|swlan|wlan|rndis|usb" || true',
        'echo "---WIFI---"',
        'dumpsys wifi 2>/dev/null | grep -E "mWifiApState|SoftAp|LocalOnly" | head -n 8 || true',
        'echo "---DPM---"',
        'dpm list-owners 2>/dev/null || echo "none"',
      ].join('; ');

      const res = await executeLiveAdbShell(probeCmd);
      if (!res.ok) {
        this.emit({
          isBusy: false,
          lastError:
            res.error ||
            'Connect an Android phone via WebUSB ADB or Host Bridge to probe Android WifiManager Hotspot APIs.',
        });
        return null;
      }

      const raw = res.stdout || '';
      const modelMatch = raw.match(/MODEL=(.*)/);
      const sdkMatch = raw.match(/SDK=(\d+)/);
      const ipSection = raw.split('---IP---')[1]?.split('---WIFI---')[0] || '';
      const wifiSection = raw.split('---WIFI---')[1]?.split('---DPM---')[0] || '';
      const dpmSection = raw.split('---DPM---')[1] || '';

      const sdkVersion = sdkMatch ? Number(sdkMatch[1]) : 0;
      const interfaces = parseHotspotInterfacesFromIpShow(ipSection);
      const probe: AndroidHotspotHardwareProbe = {
        probedAtIso: new Date().toISOString(),
        transport: res.transport,
        model: modelMatch ? modelMatch[1].trim() || 'Android Device' : 'Android Device',
        sdkVersion,
        supportsLocalOnlyHotspot: sdkVersion >= 26,
        wifiApStateSummary:
          wifiSection.trim() ||
          (sdkVersion >= 26
            ? 'WifiManager.startLocalOnlyHotspot API supported (no active SoftAP lease yet)'
            : 'Requires API 26+ for LocalOnlyHotspot'),
        interfaces,
        deviceOwnerSummary: dpmSection.trim() || 'No active Device Owner',
      };

      const apIp = interfaces.find((i) => i.kind === 'android_hotspot')?.ip;
      this.emit(
        {
          isBusy: false,
          androidHardware: probe,
          detectedInterfaces:
            interfaces.length > 0 ? interfaces : this.state.detectedInterfaces,
          targetGatewayIp: apIp || this.state.targetGatewayIp,
          lastActionResult: `Probed ${probe.model} (API ${sdkVersion}) via ${res.transport}.`,
          lastError: null,
        },
        Boolean(apIp)
      );
      return probe;
    } catch (err: any) {
      this.emit({
        isBusy: false,
        lastError: err?.message || 'Android hotspot probe failed.',
      });
      return null;
    }
  }

  async openAndroidTetherSettings(): Promise<{ ok: boolean; message: string }> {
    const res = await executeLiveAdbShell(
      'am start -a android.settings.TETHER_SETTINGS || am start -a android.settings.WIRELESS_SETTINGS'
    );
    const msg = res.ok
      ? `Opened Hotspot & Tethering settings on attached Android device (${res.transport}).`
      : res.error || 'No Android device attached to open Tether Settings.';
    this.emit({
      lastActionResult: res.ok ? msg : this.state.lastActionResult,
      lastError: res.ok ? null : msg,
    });
    return { ok: res.ok, message: msg };
  }

  async setControlHotspotEnabled(enabled: boolean): Promise<HotspotControlState> {
    const t0 = Date.now();
    this.emit({ enabled, isBusy: true, lastError: null }, true);
    const notes: string[] = [];

    // 1. Sync Host Companion TCP listener if connected (or try quick reconnect)
    if (!sharedHostWsClient.isReady()) {
      const cfg = loadHostBridgeConfig();
      await pingHostBridge(cfg);
    }

    if (sharedHostWsClient.isReady()) {
      const bridgeRes = enabled
        ? await sharedHostWsClient.startHotspotControl({
            port: this.state.port,
            allowAdbShell: this.state.allowAdbShell,
            allowProvisioningTriggers: this.state.allowProvisioningTriggers,
          })
        : await sharedHostWsClient.stopHotspotControl();

      if (bridgeRes.ok) {
        const nextIfaces =
          'hotspotInterfaces' in bridgeRes && Array.isArray(bridgeRes.hotspotInterfaces)
            ? bridgeRes.hotspotInterfaces
            : this.state.detectedInterfaces;
        this.emit({
          tcpListenerActive: enabled,
          detectedInterfaces: nextIfaces,
        });
        notes.push(
          enabled
            ? `Host Bridge TCP listener bound on port ${this.state.port}`
            : 'Host Bridge TCP listener stopped'
        );
      } else if (bridgeRes.error) {
        notes.push(`Host Bridge warning: ${bridgeRes.error}`);
      }
    } else {
      this.emit({ tcpListenerActive: false });
      notes.push(
        enabled
          ? `Host Bridge offline — start bridge with "--lan --hotspot" to listen on TCP ${this.state.port}`
          : 'Control Hotspot disabled locally'
      );
    }

    // 2. Dispatch START_HOTSPOT_CONTROL / STOP_HOTSPOT_CONTROL to Switchboard Room device_agent if joined
    const roomSnap = sharedSwitchboardRoom.getSnapshot();
    const agentPeer = roomSnap.peers.find(
      (p) =>
        p.peerId !== roomSnap.selfPeerId &&
        (p.role === 'device_agent' || p.role === 'pocket_controller')
    );
    if (roomSnap.connected && agentPeer) {
      const directiveAction = enabled ? 'START_HOTSPOT_CONTROL' : 'STOP_HOTSPOT_CONTROL';
      const dirRes = await sharedSwitchboardRoom.sendDirective(
        directiveAction,
        {
          port: this.state.port,
          apiMode: this.state.apiMode,
        },
        agentPeer.peerId
      );
      notes.push(
        dirRes.ok
          ? `Room peer ${agentPeer.deviceName}: ${dirRes.output}`
          : `Room peer ${agentPeer.deviceName} failed: ${dirRes.output}`
      );
    }

    // 3. Dispatch intent to PowerStageAgentService via USB/Host ADB when attached
    const hw = await isAnyHardwareConnected();
    if (hw.connected) {
      const actionConst = enabled
        ? 'com.powerstage.agent.START_HOTSPOT_CONTROL'
        : 'com.powerstage.agent.STOP_HOTSPOT_CONTROL';
      const adbRes = await executeLiveAdbShell(
        `am start-foreground-service -n com.powerstage.agent/.PowerStageAgentService -a ${actionConst} --ei port ${this.state.port} 2>/dev/null || am startservice -n com.powerstage.agent/.PowerStageAgentService -a ${actionConst} --ei port ${this.state.port} 2>/dev/null || echo "AGENT_NOT_INSTALLED"`
      );
      if (adbRes.ok) {
        const cleaned = adbRes.stdout.trim();
        if (cleaned.includes('AGENT_NOT_INSTALLED')) {
          notes.push(
            this.state.apiMode === 'system_tether_ap' && enabled
              ? 'PowerStageAgent APK not installed on device; opening Android Tether settings fallback'
              : 'PowerStageAgent APK not yet installed on attached phone (install APK from Kotlin source below for native LocalOnlyHotspot API)'
          );
          if (enabled && this.state.apiMode === 'system_tether_ap') {
            await this.openAndroidTetherSettings();
          }
        } else {
          notes.push(`ADB Intent -> PowerStageAgentService (${actionConst})`);
        }
      }
      if (enabled) {
        await this.probeAndroidHotspotHardware();
      }
    }

    const summary = notes.join(' · ') || (enabled ? 'Control Hotspot enabled.' : 'Control Hotspot disabled.');
    this.pushTcpLog({
      hostIp: this.state.targetGatewayIp,
      port: this.state.port,
      commandType: 'mode_toggle',
      commandLabel: enabled ? 'ENABLE Control Hotspot' : 'DISABLE Control Hotspot',
      ok: true,
      encrypted: this.state.requireAes256 && Boolean(loadSavedBridgeAesKey()),
      output: summary,
      latencyMs: Math.max(1, Date.now() - t0),
    });

    return this.emit({
      isBusy: false,
      lastActionResult: summary,
    });
  }

  async sendTcpCommand(params: {
    hostIp: string;
    port: number;
    type: 'ping' | 'adb_shell' | 'provision_trigger';
    command?: string;
    trigger?: string;
    useAes?: boolean;
  }): Promise<{ ok: boolean; output: string }> {
    const t0 = Date.now();
    const ip = params.hostIp.trim() || this.state.targetGatewayIp;
    const port = params.port || this.state.targetGatewayPort || 9877;
    const useAes = Boolean(params.useAes ?? this.state.requireAes256) && Boolean(loadSavedBridgeAesKey());

    if (!sharedHostWsClient.isReady()) {
      const cfg = loadHostBridgeConfig();
      await pingHostBridge(cfg);
    }

    if (!sharedHostWsClient.isReady()) {
      const msg =
        'Host Bridge WebSocket is offline. Browsers cannot open raw TCP sockets directly; connect the Host Companion (or Termux bridge) so PowerStage can dispatch TCP frames to the hotspot host.';
      this.pushTcpLog({
        hostIp: ip,
        port,
        commandType: params.type,
        commandLabel:
          params.type === 'adb_shell'
            ? params.command || 'adb_shell'
            : params.type === 'provision_trigger'
            ? params.trigger || 'flag_setup_complete'
            : 'ping',
        ok: false,
        encrypted: useAes,
        output: msg,
        latencyMs: Math.max(1, Date.now() - t0),
      });
      this.emit({ lastError: msg });
      return { ok: false, output: msg };
    }

    const payload: Record<string, unknown> =
      params.type === 'adb_shell'
        ? { type: 'adb_shell', command: (params.command || 'getprop ro.product.model').trim() }
        : params.type === 'provision_trigger'
        ? { type: 'provision_trigger', trigger: (params.trigger || 'flag_setup_complete').trim() }
        : { type: 'ping' };

    this.emit({ isBusy: true, lastError: null });
    const res = await sharedHostWsClient.sendHotspotTcpCommand(ip, port, payload, useAes);
    const out = [res.stdout.trim(), res.stderr.trim(), res.error].filter(Boolean).join('\n');
    const finalOutput = out || (res.ok ? 'TCP command acknowledged.' : 'TCP dispatch failed.');

    this.pushTcpLog({
      hostIp: ip,
      port,
      commandType: params.type,
      commandLabel:
        params.type === 'adb_shell'
          ? String(payload.command)
          : params.type === 'provision_trigger'
          ? `trigger:${String(payload.trigger)}`
          : 'ping',
      ok: res.ok,
      encrypted: useAes,
      output: finalOutput,
      latencyMs: res.durationMs ?? Math.max(1, Date.now() - t0),
    });

    this.emit({
      isBusy: false,
      lastActionResult: res.ok ? finalOutput : this.state.lastActionResult,
      lastError: res.ok ? null : finalOutput,
    });

    return { ok: res.ok, output: finalOutput };
  }

  clearTcpLogs(): void {
    this.emit({ recentTcpLogs: [] });
  }
}

export const hotspotControlService = new HotspotControlService();
