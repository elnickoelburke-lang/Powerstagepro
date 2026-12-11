/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type SwitchboardPeerRole =
  | 'browser_console'
  | 'pocket_controller'
  | 'device_agent'
  | 'host_bridge';

export interface SwitchboardPeer {
  peerId: string;
  role: SwitchboardPeerRole;
  deviceName: string;
  transports: string[];
  joinedAtIso: string;
  localIpHint?: string;
}

export interface SwitchboardTelemetryItem {
  id: string;
  timestamp: string;
  fromDeviceName: string;
  fromRole: SwitchboardPeerRole;
  kind: 'directive' | 'result' | 'telemetry' | 'handoff' | 'system';
  summary: string;
  detail?: string;
  ok?: boolean;
}

export interface SwitchboardRoomSnapshot {
  connected: boolean;
  connecting: boolean;
  room: string;
  selfPeerId: string;
  role: SwitchboardPeerRole;
  deviceName: string;
  peers: SwitchboardPeer[];
  feed: SwitchboardTelemetryItem[];
  error?: string;
}

type RoomListener = (snap: SwitchboardRoomSnapshot) => void;
type DirectiveHandler = (msg: {
  requestId: string;
  fromPeerId: string;
  fromDeviceName: string;
  action: string;
  payload: Record<string, any>;
}) => Promise<{ ok: boolean; output: string; data?: unknown }> | { ok: boolean; output: string; data?: unknown };

const STORAGE_ROOM_KEY = 'powerstage_switchboard_room_v1';

export function getOrCreateDefaultRoomCode(): string {
  try {
    const saved = localStorage.getItem(STORAGE_ROOM_KEY);
    if (saved && /^[A-Z0-9_-]{4,24}$/.test(saved)) return saved;
  } catch {
    // ignore
  }
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'PS';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  try {
    localStorage.setItem(STORAGE_ROOM_KEY, code);
  } catch {
    // ignore
  }
  return code;
}

export function saveRoomCode(room: string): void {
  try {
    localStorage.setItem(STORAGE_ROOM_KEY, room.toUpperCase());
  } catch {
    // ignore
  }
}

class SwitchboardRoomClient {
  private ws: WebSocket | null = null;
  private listeners = new Set<RoomListener>();
  private directiveHandler: DirectiveHandler | null = null;
  private pendingDirectives = new Map<
    string,
    { resolve: (res: { ok: boolean; output: string; data?: any }) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private pendingHostRpcs = new Map<
    string,
    { resolve: (res: Record<string, any>) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private snapshot: SwitchboardRoomSnapshot = {
    connected: false,
    connecting: false,
    room: getOrCreateDefaultRoomCode(),
    selfPeerId: '',
    role: 'browser_console',
    deviceName: 'PowerStage Browser Console',
    peers: [],
    feed: [],
  };

  getSnapshot(): SwitchboardRoomSnapshot {
    return this.snapshot;
  }

  subscribe(listener: RoomListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setDirectiveHandler(handler: DirectiveHandler | null): void {
    this.directiveHandler = handler;
  }

  private emit(patch: Partial<SwitchboardRoomSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const fn of this.listeners) {
      try {
        fn(this.snapshot);
      } catch {
        // ignore
      }
    }
  }

  private appendFeed(item: Omit<SwitchboardTelemetryItem, 'id' | 'timestamp'>): void {
    const entry: SwitchboardTelemetryItem = {
      id: `sw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleTimeString(),
      ...item,
    };
    this.emit({
      feed: [entry, ...this.snapshot.feed].slice(0, 60),
    });
  }

  disconnect(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    for (const [, p] of this.pendingDirectives) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, output: 'Disconnected from switchboard room.' });
    }
    this.pendingDirectives.clear();
    for (const [, p] of this.pendingHostRpcs) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, exitCode: -1, stdout: '', stderr: '', error: 'Disconnected from switchboard room.' });
    }
    this.pendingHostRpcs.clear();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.emit({ connected: false, connecting: false, peers: [] });
  }

  connect(opts: {
    room: string;
    role: SwitchboardPeerRole;
    deviceName: string;
    transports: string[];
  }): void {
    const cleanRoom = opts.room.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanRoom.length < 4) {
      this.emit({ error: 'Room code must be at least 4 characters.' });
      return;
    }
    saveRoomCode(cleanRoom);
    this.disconnect();
    this.emit({
      connecting: true,
      room: cleanRoom,
      role: opts.role,
      deviceName: opts.deviceName,
      error: undefined,
    });

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/switchboard`;
    const socket = new WebSocket(wsUrl);
    this.ws = socket;

    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          type: 'join',
          room: cleanRoom,
          role: opts.role,
          deviceName: opts.deviceName,
          transports: opts.transports,
        })
      );
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'ping' }));
        }
      }, 15000);
    };

    socket.onmessage = async (evt) => {
      let msg: Record<string, any>;
      try {
        msg = JSON.parse(String(evt.data || '{}'));
      } catch {
        return;
      }

      if (msg.type === 'room:state') {
        this.emit({
          connected: true,
          connecting: false,
          room: msg.room || cleanRoom,
          selfPeerId: msg.selfPeerId || this.snapshot.selfPeerId,
          peers: Array.isArray(msg.peers) ? msg.peers : [],
          error: undefined,
        });
        return;
      }

      if (msg.type === 'peer:joined') {
        this.emit({
          peers: Array.isArray(msg.peers) ? msg.peers : this.snapshot.peers,
        });
        if (msg.peer) {
          this.appendFeed({
            fromDeviceName: msg.peer.deviceName,
            fromRole: msg.peer.role,
            kind: 'system',
            ok: true,
            summary: `Joined room ${cleanRoom} (${(msg.peer.transports || []).join(', ') || 'Wi-Fi WebSocket'})`,
          });
        }
        return;
      }

      if (msg.type === 'peer:left') {
        this.emit({
          peers: Array.isArray(msg.peers) ? msg.peers : this.snapshot.peers,
        });
        this.appendFeed({
          fromDeviceName: msg.peerId || 'Peer',
          fromRole: 'device_agent',
          kind: 'system',
          summary: `Disconnected from room ${cleanRoom}`,
        });
        return;
      }

      if (msg.type === 'directive') {
        this.appendFeed({
          fromDeviceName: msg.fromDeviceName || 'Console',
          fromRole: msg.fromRole || 'browser_console',
          kind: 'directive',
          summary: `Received directive: ${msg.action}`,
          detail: msg.payload ? JSON.stringify(msg.payload) : undefined,
        });

        if (this.directiveHandler && msg.requestId) {
          try {
            const res = await this.directiveHandler({
              requestId: String(msg.requestId),
              fromPeerId: String(msg.fromPeerId || ''),
              fromDeviceName: String(msg.fromDeviceName || 'Console'),
              action: String(msg.action || ''),
              payload: (msg.payload || {}) as Record<string, any>,
            });
            socket.send(
              JSON.stringify({
                type: 'directive_result',
                targetPeerId: msg.fromPeerId,
                requestId: msg.requestId,
                action: msg.action,
                ok: res.ok,
                output: res.output,
                data: res.data,
              })
            );
          } catch (err: any) {
            socket.send(
              JSON.stringify({
                type: 'directive_result',
                targetPeerId: msg.fromPeerId,
                requestId: msg.requestId,
                action: msg.action,
                ok: false,
                output: err?.message || 'Directive execution failed.',
              })
            );
          }
        }
        return;
      }

      if (msg.type === 'directive_result') {
        this.appendFeed({
          fromDeviceName: msg.fromDeviceName || 'Remote Peer',
          fromRole: msg.fromRole || 'device_agent',
          kind: 'result',
          ok: Boolean(msg.ok),
          summary: `${msg.action || 'Directive'}: ${msg.ok ? 'Completed' : 'Failed'}`,
          detail: msg.output ? String(msg.output) : undefined,
        });

        if (msg.requestId && this.pendingDirectives.has(String(msg.requestId))) {
          const item = this.pendingDirectives.get(String(msg.requestId))!;
          this.pendingDirectives.delete(String(msg.requestId));
          clearTimeout(item.timer);
          item.resolve({
            ok: Boolean(msg.ok),
            output: String(msg.output || ''),
            data: msg.data,
          });
        }
        return;
      }

      if (msg.type === 'host_rpc_result') {
        if (msg.requestId && this.pendingHostRpcs.has(String(msg.requestId))) {
          const item = this.pendingHostRpcs.get(String(msg.requestId))!;
          this.pendingHostRpcs.delete(String(msg.requestId));
          clearTimeout(item.timer);
          item.resolve(msg);
        }
        return;
      }

      if (msg.type === 'telemetry' || msg.type === 'handoff') {
        this.appendFeed({
          fromDeviceName: msg.fromDeviceName || 'Remote Device',
          fromRole: msg.fromRole || 'pocket_controller',
          kind: msg.type === 'handoff' ? 'handoff' : 'telemetry',
          ok: msg.ok !== false,
          summary: String(msg.summary || msg.action || 'Update'),
          detail: msg.detail ? String(msg.detail) : undefined,
        });
        return;
      }

      if (msg.type === 'error') {
        this.emit({ error: String(msg.error || 'Switchboard error') });
      }
    };

    socket.onerror = () => {
      this.emit({
        connected: false,
        connecting: false,
        error: 'Unable to reach /ws/switchboard WebSocket room server.',
      });
    };

    socket.onclose = () => {
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      this.ws = null;
      this.emit({ connected: false, connecting: false });
    };
  }

  updateTransports(transports: string[], deviceName?: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type: 'update_transports',
        transports,
        deviceName,
      })
    );
  }

  sendTelemetry(summary: string, detail?: string, ok = true): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type: 'telemetry',
        summary,
        detail,
        ok,
      })
    );
  }

  async sendDirective(
    action: string,
    payload: Record<string, any> = {},
    targetPeerId?: string,
    timeoutMs = 15000
  ): Promise<{ ok: boolean; output: string; data?: any }> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return {
        ok: false,
        output: 'Join the Switchboard WebSocket Room first to send directives.',
      };
    }

    const requestId = `dir_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    this.appendFeed({
      fromDeviceName: this.snapshot.deviceName,
      fromRole: this.snapshot.role,
      kind: 'directive',
      summary: `Sent ${action}${targetPeerId ? ` -> ${targetPeerId}` : ' (broadcast)'}`,
      detail: Object.keys(payload).length > 0 ? JSON.stringify(payload) : undefined,
    });

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingDirectives.delete(requestId);
        resolve({
          ok: false,
          output: `Timed out waiting for response to ${action}.`,
        });
      }, timeoutMs);

      this.pendingDirectives.set(requestId, { resolve, timer });
      this.ws!.send(
        JSON.stringify({
          type: 'directive',
          requestId,
          targetPeerId: targetPeerId || undefined,
          action,
          payload,
        })
      );
    });
  }

  hasHostBridgePeer(): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.snapshot.connected) {
      return false;
    }
    return this.snapshot.peers.some(
      (p) => p.peerId !== this.snapshot.selfPeerId && p.role === 'host_bridge'
    );
  }

  async sendHostRpc(
    body: { token: string; payload?: Record<string, unknown>; envelope?: unknown },
    timeoutMs = 15000
  ): Promise<Record<string, any>> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.snapshot.connected) {
      return {
        ok: false,
        exitCode: -1,
        stdout: '',
        stderr: '',
        error: 'Switchboard WebSocket room is not connected.',
      };
    }

    const bridgePeer = this.snapshot.peers.find(
      (p) => p.peerId !== this.snapshot.selfPeerId && p.role === 'host_bridge'
    );
    if (!bridgePeer) {
      return {
        ok: false,
        exitCode: -1,
        stdout: '',
        stderr: '',
        error: `No Host Bridge peer is in Switchboard room ${this.snapshot.room}.`,
      };
    }

    const requestId = `hrpc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pendingHostRpcs.delete(requestId);
        resolve({
          ok: false,
          exitCode: -1,
          stdout: '',
          stderr: '',
          error: `Switchboard Host Bridge RPC timed out (${Math.round(timeoutMs / 1000)}s).`,
        });
      }, timeoutMs);

      this.pendingHostRpcs.set(requestId, { resolve, timer });
      this.ws!.send(
        JSON.stringify({
          type: 'host_rpc',
          requestId,
          targetPeerId: bridgePeer.peerId,
          token: body.token,
          ...(body.envelope ? { envelope: body.envelope } : { payload: body.payload }),
        })
      );
    });
  }
}

export const sharedSwitchboardRoom = new SwitchboardRoomClient();
