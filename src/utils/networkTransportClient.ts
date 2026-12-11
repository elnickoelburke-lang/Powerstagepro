/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Network Transport Client Coordinator (UDP / QUIC / SCTP / DCCP)
 *
 * Bridges browser UI / command bus to:
 *   1. Host Workstation / Android Termux Companion WS bridge (`transport_*` RPCs) when connected
 *   2. Express Server `/api/transports/*` gateway (`node:dgram` native sockets + RFC codecs)
 *   3. Native Browser WebRTC `RTCDataChannel` (DTLS/SCTP over UDP) loopback & `WebTransport` probe
 */

import {
  NETWORK_TRANSPORT_CATALOG,
  parseTransportCommandTarget,
  type DccpCcidProfile,
  type NetworkChannelId,
  type NetworkTransportProtocolId,
} from './networkTransportProtocols';
import { sharedHostWsClient } from './hostWebSocketClient';
import { getClientAuthHeaders } from './authHeaders';
import { unifiedSystemStream } from './unifiedSystemStream';

export interface TransportListenerState {
  protocol: NetworkTransportProtocolId;
  label: string;
  rfcRef: string;
  encapsulation: string;
  active: boolean;
  requestedPort: number;
  boundPort: number;
  bindAddress: string;
  allowAdbShell: boolean;
  packetsRx: number;
  packetsTx: number;
  bytesRx: number;
  bytesTx: number;
  handshakesCompleted: number;
  lastError?: string;
}

export interface ServerTransportStatusSnapshot {
  ok: boolean;
  hostname: string;
  platform: string;
  kernelCapabilities: {
    dgramUdpAvailable: boolean;
    kernelSctpProcPresent: boolean;
    kernelDccpProcPresent: boolean;
    adbAvailable?: boolean;
    encapsulationMode: string;
  };
  listeners: Record<NetworkTransportProtocolId, TransportListenerSnapshotClient>;
  recentFrames: Array<{
    id: string;
    timestampIso: string;
    protocol: NetworkTransportProtocolId;
    direction: 'rx' | 'tx';
    peer: string;
    packetType: string;
    bytes: number;
    checksumOk?: boolean;
    summary: string;
  }>;
}

export type TransportListenerSnapshotClient = TransportListenerState;

export interface TransportDispatchOutcome {
  ok: boolean;
  via: 'host_bridge_dgram' | 'server_gateway_dgram';
  protocol: NetworkTransportProtocolId;
  targetHost: string;
  targetPort: number;
  durationMs: number;
  handshakeSteps: string[];
  bytesSent: number;
  bytesReceived: number;
  checksumVerified: boolean;
  packetSummary: string;
  stdout: string;
  responseJson?: Record<string, unknown>;
  error?: string;
}

export interface WebRtcSctpProbeResult {
  ok: boolean;
  supported: boolean;
  negotiatedProtocol: string;
  maxMessageSize: number;
  maxChannels: number;
  sctpTransportState: string;
  rttMs: number;
  echoedPayload: string;
  error?: string;
}

export interface WebTransportCapabilityResult {
  supported: boolean;
  secureContext: boolean;
  note: string;
}

export interface NetworkTransportPreferences {
  targetHost: string;
  ports: Record<NetworkTransportProtocolId, number>;
  sctpStreamId: number;
  dccpCcid: DccpCcidProfile;
  quicVersion: 'v1' | 'v2';
  padQuicInitial: boolean;
  preferHostBridgeForDgram: boolean;
}

export interface NetworkTransportClientState {
  prefs: NetworkTransportPreferences;
  serverStatus: ServerTransportStatusSnapshot | null;
  hostListenersActive: Record<NetworkTransportProtocolId, boolean>;
  hostListenerPorts: Record<NetworkTransportProtocolId, number>;
  lastDispatch: TransportDispatchOutcome | null;
  lastWebRtcProbe: WebRtcSctpProbeResult | null;
  lastWebTransportProbe: WebTransportCapabilityResult | null;
  busy: boolean;
  error?: string;
}

const STORAGE_KEY = 'powerstage_network_transport_prefs_v1';

const DEFAULT_PREFS: NetworkTransportPreferences = {
  targetHost: '127.0.0.1',
  ports: {
    udp: 9880,
    quic: 9881,
    sctp: 9899,
    dccp: 9898,
  },
  sctpStreamId: 1,
  dccpCcid: 2,
  quicVersion: 'v1',
  padQuicInitial: true,
  preferHostBridgeForDgram: true,
};

function loadPrefs(): NetworkTransportPreferences {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_PREFS, ports: { ...DEFAULT_PREFS.ports } };
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS, ports: { ...DEFAULT_PREFS.ports } };
    const parsed = JSON.parse(raw) as Partial<NetworkTransportPreferences>;
    return {
      targetHost: typeof parsed.targetHost === 'string' && parsed.targetHost.trim() ? parsed.targetHost.trim() : '127.0.0.1',
      ports: {
        udp: Number(parsed.ports?.udp) || 9880,
        quic: Number(parsed.ports?.quic) || 9881,
        sctp: Number(parsed.ports?.sctp) || 9899,
        dccp: Number(parsed.ports?.dccp) || 9898,
      },
      sctpStreamId: Number.isInteger(parsed.sctpStreamId) ? Math.max(0, Math.min(15, Number(parsed.sctpStreamId))) : 1,
      dccpCcid: parsed.dccpCcid === 3 ? 3 : 2,
      quicVersion: parsed.quicVersion === 'v2' ? 'v2' : 'v1',
      padQuicInitial: parsed.padQuicInitial !== false,
      preferHostBridgeForDgram: parsed.preferHostBridgeForDgram !== false,
    };
  } catch {
    return { ...DEFAULT_PREFS, ports: { ...DEFAULT_PREFS.ports } };
  }
}

function savePrefs(prefs: NetworkTransportPreferences): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    }
  } catch {
    // ignore
  }
}

export function protocolIdToChannelId(proto: NetworkTransportProtocolId): NetworkChannelId {
  return NETWORK_TRANSPORT_CATALOG[proto].channelId;
}

export function channelIdToProtocolId(channelId: NetworkChannelId): NetworkTransportProtocolId {
  switch (channelId) {
    case 'udp_datagram':
      return 'udp';
    case 'quic_stream':
      return 'quic';
    case 'sctp_multistream':
      return 'sctp';
    case 'dccp_datagram':
      return 'dccp';
  }
}

class NetworkTransportClientManager {
  private state: NetworkTransportClientState = {
    prefs: loadPrefs(),
    serverStatus: null,
    hostListenersActive: { udp: false, quic: false, sctp: false, dccp: false },
    hostListenerPorts: { udp: 9880, quic: 9881, sctp: 9899, dccp: 9898 },
    lastDispatch: null,
    lastWebRtcProbe: null,
    lastWebTransportProbe: null,
    busy: false,
  };

  private listeners = new Set<(s: NetworkTransportClientState) => void>();

  public getState(): NetworkTransportClientState {
    return this.state;
  }

  public subscribe(listener: (s: NetworkTransportClientState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch?: Partial<NetworkTransportClientState>): void {
    if (patch) {
      this.state = { ...this.state, ...patch };
    }
    for (const fn of this.listeners) {
      try {
        fn(this.state);
      } catch {
        // ignore listener failure
      }
    }
  }

  public updatePrefs(patch: Partial<NetworkTransportPreferences>): void {
    const nextPrefs: NetworkTransportPreferences = {
      ...this.state.prefs,
      ...patch,
      ports: {
        ...this.state.prefs.ports,
        ...(patch.ports || {}),
      },
    };
    savePrefs(nextPrefs);
    this.emit({ prefs: nextPrefs });
  }

  public async refreshStatus(): Promise<ServerTransportStatusSnapshot | null> {
    try {
      const headers = await getClientAuthHeaders();
      const resp = await fetch('/api/transports/status', { headers, cache: 'no-store' });
      const data = (await resp.json().catch(() => null)) as ServerTransportStatusSnapshot | null;
      if (data?.ok) {
        this.emit({ serverStatus: data, error: undefined });
      }
      if (sharedHostWsClient.isReady()) {
        const hostRes = await sharedHostWsClient.getNetworkTransportStatus().catch(() => null);
        if (hostRes?.ok && hostRes.listeners) {
          this.emit({
            hostListenersActive: {
              udp: Boolean(hostRes.listeners.udp?.active),
              quic: Boolean(hostRes.listeners.quic?.active),
              sctp: Boolean(hostRes.listeners.sctp?.active),
              dccp: Boolean(hostRes.listeners.dccp?.active),
            },
            hostListenerPorts: {
              udp: Number(hostRes.listeners.udp?.boundPort) || 9880,
              quic: Number(hostRes.listeners.quic?.boundPort) || 9881,
              sctp: Number(hostRes.listeners.sctp?.boundPort) || 9899,
              dccp: Number(hostRes.listeners.dccp?.boundPort) || 9898,
            },
          });
        }
      }
      return data;
    } catch (err: any) {
      this.emit({ error: err?.message || 'Unable to query /api/transports/status' });
      return null;
    }
  }

  public async setServerListener(
    protocol: NetworkTransportProtocolId,
    action: 'start' | 'stop',
    port?: number
  ): Promise<{ ok: boolean; error?: string }> {
    this.emit({ busy: true, error: undefined });
    try {
      const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const resp = await fetch(`/api/transports/${protocol}/listener`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action,
          port: port ?? this.state.prefs.ports[protocol],
          allowAdbShell: true,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (data?.status) {
        this.emit({ serverStatus: data.status });
      }
      return { ok: Boolean(resp.ok && data?.ok), error: data?.error };
    } catch (err: any) {
      const msg = err?.message || 'Failed toggling server transport listener.';
      this.emit({ error: msg });
      return { ok: false, error: msg };
    } finally {
      this.emit({ busy: false });
    }
  }

  public async setHostListeners(
    action: 'start' | 'stop',
    protocols: NetworkTransportProtocolId[] = ['udp', 'quic', 'sctp', 'dccp']
  ): Promise<{ ok: boolean; message: string }> {
    if (!sharedHostWsClient.isReady()) {
      return { ok: false, message: 'Host WebSocket Bridge is not connected.' };
    }
    this.emit({ busy: true });
    try {
      const res =
        action === 'start'
          ? await sharedHostWsClient.startNetworkTransportListeners(protocols, this.state.prefs.ports)
          : await sharedHostWsClient.stopNetworkTransportListeners(protocols);
      if (res.ok && res.listeners) {
        this.emit({
          hostListenersActive: {
            udp: Boolean(res.listeners.udp?.active),
            quic: Boolean(res.listeners.quic?.active),
            sctp: Boolean(res.listeners.sctp?.active),
            dccp: Boolean(res.listeners.dccp?.active),
          },
          hostListenerPorts: {
            udp: Number(res.listeners.udp?.boundPort) || 9880,
            quic: Number(res.listeners.quic?.boundPort) || 9881,
            sctp: Number(res.listeners.sctp?.boundPort) || 9899,
            dccp: Number(res.listeners.dccp?.boundPort) || 9898,
          },
        });
      }
      return {
        ok: Boolean(res.ok),
        message: res.stdout || res.stderr || res.error || `${action} host listeners finished.`,
      };
    } finally {
      this.emit({ busy: false });
    }
  }

  public async dispatchCommand(
    protocol: NetworkTransportProtocolId,
    rawInput: string,
    overrideOpts?: {
      targetHost?: string;
      targetPort?: number;
      streamId?: number;
      ccid?: DccpCcidProfile;
      quicVersion?: 'v1' | 'v2';
      forceRoute?: 'host' | 'server' | 'auto';
    }
  ): Promise<TransportDispatchOutcome> {
    const defaultPort = this.state.prefs.ports[protocol] ?? NETWORK_TRANSPORT_CATALOG[protocol].defaultPort;
    const parsed = parseTransportCommandTarget(
      rawInput,
      overrideOpts?.targetHost || this.state.prefs.targetHost,
      overrideOpts?.targetPort ?? defaultPort
    );

    const streamId = overrideOpts?.streamId ?? (protocol === 'sctp' ? this.state.prefs.sctpStreamId : 0);
    const ccid = overrideOpts?.ccid ?? this.state.prefs.dccpCcid;
    const quicVersion = overrideOpts?.quicVersion ?? this.state.prefs.quicVersion;
    const routeChoice = overrideOpts?.forceRoute || 'auto';

    const shouldUseHost =
      sharedHostWsClient.isReady() &&
      (routeChoice === 'host' || (routeChoice === 'auto' && this.state.prefs.preferHostBridgeForDgram));

    this.emit({ busy: true, error: undefined });
    try {
      if (shouldUseHost) {
        const res = await sharedHostWsClient.dispatchNetworkTransportCommand({
          protocol,
          targetHost: parsed.targetHost,
          targetPort: parsed.targetPort,
          command: parsed.command,
          streamId,
          ccid,
          quicVersion,
        });
        const outcome: TransportDispatchOutcome = {
          ok: Boolean(res.ok),
          via: 'host_bridge_dgram',
          protocol,
          targetHost: res.targetHost || parsed.targetHost,
          targetPort: res.targetPort || parsed.targetPort,
          durationMs: res.durationMs || 1,
          handshakeSteps: Array.isArray(res.handshakeSteps) ? res.handshakeSteps : [],
          bytesSent: Number(res.bytesSent || 0),
          bytesReceived: Number(res.bytesReceived || 0),
          checksumVerified: res.checksumVerified !== false,
          packetSummary: String(res.packetSummary || `${protocol.toUpperCase()} via Host Bridge`),
          stdout: res.stdout || '',
          responseJson: res.responseJson,
          error: res.error || res.stderr || undefined,
        };
        if (res.listeners) {
          this.emit({
            hostListenersActive: {
              udp: Boolean(res.listeners.udp?.active),
              quic: Boolean(res.listeners.quic?.active),
              sctp: Boolean(res.listeners.sctp?.active),
              dccp: Boolean(res.listeners.dccp?.active),
            },
          });
        }
        this.emit({ lastDispatch: outcome });
        const isHostNoAdb =
          !outcome.ok &&
          outcome.checksumVerified &&
          /(does not have host 'adb'|no usb\/wi-fi adb phone|no devices\/emulators found)/i.test(
            outcome.error || ''
          );
        unifiedSystemStream.publish({
          sourceTool: 'NetworkTransportClient',
          plane: protocol,
          osiLayer: isHostNoAdb ? 7 : 4,
          level: outcome.ok ? 'success' : isHostNoAdb ? 'warn' : 'error',
          ok: outcome.ok || isHostNoAdb,
          action: `${protocol.toUpperCase()} Host Dgram (${parsed.targetHost}:${parsed.targetPort})`,
          command: parsed.command,
          durationMs: outcome.durationMs,
          output: outcome.ok
            ? `${outcome.packetSummary} (${outcome.bytesSent}B tx / ${outcome.bytesReceived}B rx)`
            : outcome.error || outcome.packetSummary,
        });
        return outcome;
      }

      const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const resp = await fetch('/api/transports/dispatch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          protocol,
          targetHost: parsed.targetHost,
          targetPort: parsed.targetPort,
          command: parsed.command,
          streamId,
          ccid,
          quicVersion,
          padQuicInitial: this.state.prefs.padQuicInitial,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (data?.status) {
        this.emit({ serverStatus: data.status });
      }
      const outcome: TransportDispatchOutcome = {
        ok: Boolean(resp.ok && data?.ok),
        via: 'server_gateway_dgram',
        protocol,
        targetHost: data?.targetHost || parsed.targetHost,
        targetPort: Number(data?.targetPort || parsed.targetPort),
        durationMs: Number(data?.durationMs || 1),
        handshakeSteps: Array.isArray(data?.handshakeSteps) ? data.handshakeSteps : [],
        bytesSent: Number(data?.bytesSent || 0),
        bytesReceived: Number(data?.bytesReceived || 0),
        checksumVerified: Boolean(data?.checksumVerified),
        packetSummary: String(data?.packetSummary || `${protocol.toUpperCase()} via Server Gateway`),
        stdout: String(data?.stdout || ''),
        responseJson: data?.responseJson,
        error: data?.error ? String(data.error) : undefined,
      };
      this.emit({ lastDispatch: outcome });
      const isServerNoAdb =
        !outcome.ok &&
        outcome.checksumVerified &&
        /(does not have host 'adb'|no usb\/wi-fi adb phone)/i.test(outcome.error || '');
      unifiedSystemStream.publish({
        sourceTool: 'NetworkTransportClient',
        plane: protocol,
        osiLayer: isServerNoAdb ? 7 : 4,
        level: outcome.ok ? 'success' : isServerNoAdb ? 'warn' : 'error',
        ok: outcome.ok || isServerNoAdb,
        action: `${protocol.toUpperCase()} Server Gateway (${outcome.targetHost}:${outcome.targetPort})`,
        command: parsed.command,
        durationMs: outcome.durationMs,
        output: outcome.ok
          ? `${outcome.packetSummary} (${outcome.bytesSent}B tx / ${outcome.bytesReceived}B rx)`
          : outcome.error || outcome.packetSummary,
      });
      return outcome;
    } catch (err: any) {
      const outcome: TransportDispatchOutcome = {
        ok: false,
        via: shouldUseHost ? 'host_bridge_dgram' : 'server_gateway_dgram',
        protocol,
        targetHost: parsed.targetHost,
        targetPort: parsed.targetPort,
        durationMs: 1,
        handshakeSteps: [],
        bytesSent: 0,
        bytesReceived: 0,
        checksumVerified: false,
        packetSummary: `${protocol.toUpperCase()} dispatch failed`,
        stdout: '',
        error: err?.message || 'Transport dispatch failed.',
      };
      this.emit({ lastDispatch: outcome, error: outcome.error });
      unifiedSystemStream.publish({
        sourceTool: 'NetworkTransportClient',
        plane: protocol,
        osiLayer: 4,
        level: 'error',
        ok: false,
        action: `${protocol.toUpperCase()} Dispatch Error`,
        command: parsed.command,
        output: outcome.error || 'Transport dispatch failed.',
      });
      return outcome;
    } finally {
      this.emit({ busy: false });
    }
  }

  /**
   * Executes a genuine browser-native WebRTC `RTCDataChannel` (SCTP over DTLS/UDP) loopback
   * handshake between two local `RTCPeerConnection` instances inside Chrome/Samsung Internet.
   */
  public async probeBrowserWebRtcSctpLoopback(): Promise<WebRtcSctpProbeResult> {
    if (typeof RTCPeerConnection === 'undefined') {
      const res: WebRtcSctpProbeResult = {
        ok: false,
        supported: false,
        negotiatedProtocol: 'unavailable',
        maxMessageSize: 0,
        maxChannels: 0,
        sctpTransportState: 'unsupported',
        rttMs: 0,
        echoedPayload: '',
        error: 'RTCPeerConnection unavailable in this runtime.',
      };
      this.emit({ lastWebRtcProbe: res });
      return res;
    }

    const pc1 = new RTCPeerConnection();
    const pc2 = new RTCPeerConnection();

    try {
      const t0 = performance.now();
      const dc1 = pc1.createDataChannel('powerstage-sctp', {
        ordered: true,
        protocol: 'powerstage-sctp/v1',
      });

      pc1.onicecandidate = (e) => {
        if (e.candidate) void pc2.addIceCandidate(e.candidate).catch(() => {});
      };
      pc2.onicecandidate = (e) => {
        if (e.candidate) void pc1.addIceCandidate(e.candidate).catch(() => {});
      };

      const echoed = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WebRTC SCTP loopback timed out (4s)')), 4000);
        pc2.ondatachannel = (ev) => {
          const dc2 = ev.channel;
          dc2.onmessage = (msgEvt) => {
            dc2.send(`ACK:${String(msgEvt.data)}`);
          };
        };
        dc1.onopen = () => {
          dc1.send('POWERSTAGE_SCTP_PING');
        };
        dc1.onmessage = (msgEvt) => {
          clearTimeout(timer);
          resolve(String(msgEvt.data));
        };

        void (async () => {
          const offer = await pc1.createOffer();
          await pc1.setLocalDescription(offer);
          await pc2.setRemoteDescription(offer);
          const answer = await pc2.createAnswer();
          await pc2.setLocalDescription(answer);
          await pc1.setRemoteDescription(answer);
        })().catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      const rttMs = Math.max(1, Math.round(performance.now() - t0));
      const sctp = (pc1 as any).sctp;
      const res: WebRtcSctpProbeResult = {
        ok: true,
        supported: true,
        negotiatedProtocol: 'UDP/DTLS/SCTP (WebRTC RTCDataChannel)',
        maxMessageSize: Number(sctp?.maxMessageSize || 262144),
        maxChannels: Number(sctp?.maxChannels || 65535),
        sctpTransportState: String(sctp?.state || 'connected'),
        rttMs,
        echoedPayload: echoed,
      };
      this.emit({ lastWebRtcProbe: res });
      unifiedSystemStream.publish({
        sourceTool: 'WebRtcSctpProbe',
        plane: 'sctp',
        osiLayer: 4,
        level: 'success',
        ok: true,
        action: 'WebRTC DTLS/SCTP Loopback',
        durationMs: rttMs,
        output: `${res.negotiatedProtocol} · state=${res.sctpTransportState} · echo=${res.echoedPayload} (${rttMs}ms)`,
      });
      return res;
    } catch (err: any) {
      const res: WebRtcSctpProbeResult = {
        ok: false,
        supported: true,
        negotiatedProtocol: 'UDP/DTLS/SCTP',
        maxMessageSize: 0,
        maxChannels: 0,
        sctpTransportState: 'failed',
        rttMs: 0,
        echoedPayload: '',
        error: err?.message || 'WebRTC SCTP DataChannel loopback failed.',
      };
      this.emit({ lastWebRtcProbe: res });
      unifiedSystemStream.publish({
        sourceTool: 'WebRtcSctpProbe',
        plane: 'sctp',
        osiLayer: 4,
        level: 'error',
        ok: false,
        action: 'WebRTC DTLS/SCTP Loopback',
        output: res.error || 'WebRTC SCTP DataChannel loopback failed.',
      });
      return res;
    } finally {
      try {
        pc1.close();
        pc2.close();
      } catch {
        // ignore
      }
    }
  }

  public probeBrowserWebTransportCapability(): WebTransportCapabilityResult {
    const supported = typeof (globalThis as any).WebTransport === 'function';
    const secureContext =
      typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true;
    const res: WebTransportCapabilityResult = {
      supported,
      secureContext,
      note: supported
        ? 'Browser exposes WebTransport (HTTP/3 QUIC streams & unreliable datagrams). Use server/Host QUIC socket or HTTPS WebTransport server on :443.'
        : 'Browser WebTransport API not exposed here (e.g. Samsung Internet / restricted WebView) — QUIC RFC 9000 v1/v2 packets are still actively driven via Server Gateway & Host Bridge UDP :9881.',
    };
    this.emit({ lastWebTransportProbe: res });
    return res;
  }
}

export const networkTransportClient = new NetworkTransportClientManager();
