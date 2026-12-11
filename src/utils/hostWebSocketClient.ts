/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  AesGcmEnvelope,
  decryptAesGcmEnvelope,
  encryptAesGcmEnvelope,
} from './aes256GcmEnvelope';
import { sharedSwitchboardRoom } from './switchboardRoomClient';

export interface HostUsbAdbDevice {
  serial: string;
  state: string;
  model?: string;
  device?: string;
  transportId?: string;
}

export interface RadarHostMatch {
  ip: string;
  openPorts: { port: number; service: string }[];
  latencyMs: number;
}

export interface HostFileEntry {
  name: string;
  isDirectory: boolean;
  size: number;
  modifiedIso: string;
}

export interface PhoneFileEntry {
  name: string;
  isDirectory: boolean;
  permissions: string;
  sizeText: string;
}

export interface HostWsSnapshot {
  connected: boolean;
  authenticated: boolean;
  connecting: boolean;
  wsUrl: string;
  transportMode?: 'direct_ws' | 'wss_switchboard_relay';
  hostname?: string;
  platform?: string;
  arch?: string;
  benchRoot?: string;
  encryptionEnabled: boolean;
  latencyMs?: number;
  devices: HostUsbAdbDevice[];
  error?: string;
  lastHeartbeatAt?: string;
}

type SnapshotListener = (snapshot: HostWsSnapshot) => void;

interface PendingRpc {
  resolve: (data: any) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const AES_KEY_STORAGE = 'powerstage_bridge_aes_key_v1';

export function loadSavedBridgeAesKey(): string {
  try {
    return (localStorage.getItem(AES_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function saveBridgeAesKey(keyHex: string): void {
  try {
    if (!keyHex.trim()) {
      localStorage.removeItem(AES_KEY_STORAGE);
    } else {
      localStorage.setItem(AES_KEY_STORAGE, keyHex.trim());
    }
  } catch {
    // ignore
  }
}

export function httpToWsUrl(baseUrl: string): string {
  let clean = (baseUrl || 'http://127.0.0.1:8765').trim().replace(/\/+$/, '');
  clean = clean.replace(/^(?:https?|wss?):\/\/(wss?:\/\/)/i, '$1');
  if (clean.startsWith('https://')) return `wss://${clean.slice(8)}`;
  if (clean.startsWith('http://')) return `ws://${clean.slice(7)}`;
  if (clean.startsWith('wss://') || clean.startsWith('ws://')) return clean;
  return `ws://${clean}`;
}

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

class HostWebSocketClient {
  private ws: WebSocket | null = null;
  private relayToken = '';
  private pending = new Map<string, PendingRpc>();
  private listeners = new Set<SnapshotListener>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private inFlightConnect: { wsUrl: string; promise: Promise<HostWsSnapshot> } | null = null;
  private aesKeyHex: string = loadSavedBridgeAesKey();
  private useEncryption: boolean = Boolean(loadSavedBridgeAesKey());
  private snapshot: HostWsSnapshot = {
    connected: false,
    authenticated: false,
    connecting: false,
    wsUrl: 'ws://127.0.0.1:8765',
    encryptionEnabled: Boolean(loadSavedBridgeAesKey()),
    devices: [],
  };

  getSnapshot(): HostWsSnapshot {
    return this.snapshot;
  }

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private updateSnapshot(patch: Partial<HostWsSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const fn of this.listeners) {
      try {
        fn(this.snapshot);
      } catch {
        // ignore listener exceptions
      }
    }
  }

  setEncryptionConfig(enabled: boolean, keyHex: string): void {
    const cleanKey = keyHex.trim();
    this.aesKeyHex = cleanKey;
    this.useEncryption = Boolean(enabled && /^[0-9a-fA-F]{64}$/.test(cleanKey));
    saveBridgeAesKey(this.useEncryption ? cleanKey : '');
    this.updateSnapshot({ encryptionEnabled: this.useEncryption });
    if (this.isReady()) {
      if (this.snapshot.transportMode === 'wss_switchboard_relay') {
        void sharedSwitchboardRoom
          .sendHostRpc({
            token: this.relayToken,
            payload: {
              type: 'set_aes_key',
              aesKeyHex: this.useEncryption ? cleanKey : '',
            },
          })
          .then((res) => {
            if (typeof res.aesActive === 'boolean') {
              this.updateSnapshot({ encryptionEnabled: res.aesActive });
            }
          });
      } else if (this.ws) {
        this.ws.send(
          JSON.stringify({
            type: 'set_aes_key',
            aesKeyHex: this.useEncryption ? cleanKey : '',
          })
        );
      }
    }
  }

  isReady(): boolean {
    if (this.snapshot.transportMode === 'wss_switchboard_relay') {
      return Boolean(
        this.snapshot.connected &&
          this.snapshot.authenticated &&
          sharedSwitchboardRoom.hasHostBridgePeer()
      );
    }
    return Boolean(
      this.ws &&
        this.ws.readyState === WebSocket.OPEN &&
        this.snapshot.connected &&
        this.snapshot.authenticated
    );
  }

  disconnect(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error('WebSocket disconnected'));
    }
    this.pending.clear();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.relayToken = '';
    this.updateSnapshot({
      connected: false,
      authenticated: false,
      connecting: false,
      transportMode: undefined,
      devices: [],
    });
  }

  private async unwrapRelayResult(raw: Record<string, any>): Promise<Record<string, any>> {
    if (raw?.envelope && this.useEncryption && /^[0-9a-fA-F]{64}$/.test(this.aesKeyHex)) {
      try {
        const decrypted = await decryptAesGcmEnvelope(
          this.aesKeyHex,
          raw.envelope as AesGcmEnvelope
        );
        return { ...raw, ...decrypted };
      } catch (err: any) {
        return {
          ok: false,
          exitCode: 1,
          stdout: '',
          stderr: '',
          error: err?.message || 'AES-256-GCM decryption failed over Switchboard tunnel.',
        };
      }
    }
    return raw;
  }

  private async tryConnectSwitchboardRelay(
    token: string,
    fallbackDisplayUrl: string
  ): Promise<HostWsSnapshot> {
    if (!sharedSwitchboardRoom.hasHostBridgePeer()) {
      this.updateSnapshot({
        connected: false,
        authenticated: false,
        connecting: false,
        transportMode: undefined,
        error: `No Host Bridge is connected in Switchboard Room ${sharedSwitchboardRoom.getSnapshot().room}.`,
      });
      return this.snapshot;
    }

    const t0 = performance.now();
    const rawRes = await sharedSwitchboardRoom.sendHostRpc(
      {
        token: token.trim(),
        payload: {
          type: 'auth_check',
          aesKeyHex: this.useEncryption ? this.aesKeyHex : undefined,
        },
      },
      6000
    );
    const res = await this.unwrapRelayResult(rawRes);

    if (!res.ok) {
      this.updateSnapshot({
        connected: false,
        authenticated: false,
        connecting: false,
        transportMode: undefined,
        error:
          res.error ||
          res.stderr ||
          'Switchboard encrypted tunnel rejected bridge credentials.',
      });
      return this.snapshot;
    }

    this.relayToken = token.trim();
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    const roomName = sharedSwitchboardRoom.getSnapshot().room;

    this.updateSnapshot({
      connected: true,
      authenticated: true,
      connecting: false,
      wsUrl: `wss-tunnel://room/${roomName} (${fallbackDisplayUrl})`,
      transportMode: 'wss_switchboard_relay',
      hostname: res.hostname,
      platform: res.platform,
      arch: res.arch,
      benchRoot: res.benchRoot,
      encryptionEnabled: Boolean(res.aesActive ?? this.useEncryption),
      latencyMs,
      devices: Array.isArray(res.devices) ? res.devices : [],
      error: undefined,
      lastHeartbeatAt: new Date().toLocaleTimeString(),
    });

    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(async () => {
      if (this.snapshot.transportMode !== 'wss_switchboard_relay') return;
      if (!sharedSwitchboardRoom.hasHostBridgePeer()) {
        this.disconnect();
        this.updateSnapshot({ error: 'Host Bridge left the Switchboard WSS tunnel.' });
        return;
      }
      const pingT0 = Date.now();
      const pingRes = await this.unwrapRelayResult(
        await sharedSwitchboardRoom.sendHostRpc(
          {
            token: this.relayToken,
            payload: { type: 'ping', clientTs: pingT0 },
          },
          5000
        )
      );
      if (pingRes.ok !== false) {
        this.updateSnapshot({
          latencyMs: Math.max(1, Date.now() - pingT0),
          lastHeartbeatAt: new Date().toLocaleTimeString(),
        });
      }
    }, 12000);

    return this.snapshot;
  }

  private connectDirectWs(
    wsUrl: string,
    token: string,
    timeoutMs: number
  ): Promise<{ snap: HostWsSnapshot; authRejected: boolean }> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (snap: HostWsSnapshot, authRejected = false) => {
        if (settled) return;
        settled = true;
        resolve({ snap, authRejected });
      };

      const connectTimer = setTimeout(() => {
        this.updateSnapshot({
          connected: false,
          authenticated: false,
          connecting: false,
          transportMode: undefined,
          error: `WebSocket handshake timed out connecting to ${wsUrl}.`,
        });
        try {
          this.ws?.close();
        } catch {
          // ignore
        }
        done(this.snapshot, false);
      }, timeoutMs);

      try {
        const socket = new WebSocket(wsUrl);
        this.ws = socket;
        const t0 = performance.now();

        socket.onopen = () => {
          socket.send(
            JSON.stringify({
              type: 'auth',
              token: token.trim(),
              aesKeyHex: this.useEncryption ? this.aesKeyHex : undefined,
            })
          );
        };

        socket.onmessage = async (evt) => {
          let msg: Record<string, any>;
          try {
            msg = JSON.parse(String(evt.data || '{}'));
          } catch {
            return;
          }

          if (msg.type === 'encrypted_rpc' && msg.envelope && this.useEncryption && this.aesKeyHex) {
            try {
              msg = await decryptAesGcmEnvelope(this.aesKeyHex, msg.envelope as AesGcmEnvelope);
            } catch (err: any) {
              this.updateSnapshot({ error: err?.message || 'AES-256-GCM decryption failed.' });
              return;
            }
          }

          if (msg.type === 'auth_ok') {
            clearTimeout(connectTimer);
            const latencyMs = Math.max(1, Math.round(performance.now() - t0));
            this.updateSnapshot({
              connected: true,
              authenticated: true,
              connecting: false,
              wsUrl,
              transportMode: 'direct_ws',
              hostname: msg.hostname,
              platform: msg.platform,
              arch: msg.arch,
              benchRoot: msg.benchRoot,
              encryptionEnabled: Boolean(msg.aesActive ?? this.useEncryption),
              latencyMs,
              devices: Array.isArray(msg.devices) ? msg.devices : [],
              error: undefined,
              lastHeartbeatAt: new Date().toLocaleTimeString(),
            });

            if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = setInterval(() => {
              if (this.isReady() && this.snapshot.transportMode === 'direct_ws') {
                this.ws?.send(JSON.stringify({ type: 'ping', clientTs: Date.now() }));
              }
            }, 12000);

            done(this.snapshot, false);
            return;
          }

          if (msg.type === 'auth_error') {
            clearTimeout(connectTimer);
            const errMsg = msg.error || 'Bridge token rejected by Host WebSocket Companion.';
            this.updateSnapshot({
              connected: false,
              authenticated: false,
              connecting: false,
              transportMode: undefined,
              error: errMsg,
            });
            try {
              socket.close();
            } catch {
              // ignore
            }
            done(this.snapshot, true);
            return;
          }

          if (msg.type === 'pong') {
            const latencyMs =
              typeof msg.clientTs === 'number'
                ? Math.max(1, Math.round(Date.now() - msg.clientTs))
                : this.snapshot.latencyMs;
            this.updateSnapshot({
              latencyMs,
              lastHeartbeatAt: new Date().toLocaleTimeString(),
            });
            return;
          }

          if (msg.type === 'aes_key_ack') {
            this.updateSnapshot({
              encryptionEnabled: Boolean(msg.aesActive),
            });
            return;
          }

          if (msg.type === 'devices_update') {
            this.updateSnapshot({
              devices: Array.isArray(msg.devices) ? msg.devices : [],
              lastHeartbeatAt: new Date().toLocaleTimeString(),
            });
            return;
          }

          if (msg.id && this.pending.has(String(msg.id))) {
            const item = this.pending.get(String(msg.id))!;
            this.pending.delete(String(msg.id));
            clearTimeout(item.timer);
            item.resolve(msg);
          }
        };

        socket.onerror = () => {
          clearTimeout(connectTimer);
          this.updateSnapshot({
            connected: false,
            authenticated: false,
            connecting: false,
            transportMode: undefined,
            error: `Connection refused at ${wsUrl}.`,
          });
          done(this.snapshot, false);
        };

        socket.onclose = () => {
          if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
          }
          for (const [, p] of this.pending) {
            clearTimeout(p.timer);
            p.reject(new Error('Host WebSocket connection closed.'));
          }
          this.pending.clear();
          this.ws = null;
          this.updateSnapshot({
            connected: false,
            authenticated: false,
            connecting: false,
            transportMode: undefined,
          });
          done(this.snapshot, false);
        };
      } catch (err: any) {
        clearTimeout(connectTimer);
        this.updateSnapshot({
          connected: false,
          authenticated: false,
          connecting: false,
          transportMode: undefined,
          error: err?.message || 'WebSocket connection failed.',
        });
        done(this.snapshot, false);
      }
    });
  }

  async connect(baseUrl: string, token: string, timeoutMs = 4500): Promise<HostWsSnapshot> {
    const wsUrl = httpToWsUrl(baseUrl);
    if (
      this.isReady() &&
      (this.snapshot.wsUrl === wsUrl ||
        this.snapshot.transportMode === 'wss_switchboard_relay')
    ) {
      return this.snapshot;
    }

    if (this.inFlightConnect && this.inFlightConnect.wsUrl === wsUrl) {
      return this.inFlightConnect.promise;
    }

    const promise = (async (): Promise<HostWsSnapshot> => {
      this.disconnect();
      this.updateSnapshot({
        connecting: true,
        wsUrl,
        error: undefined,
      });

      // Guard against Chrome Mixed Content / Private Network Access errors when connecting to LAN ws:// from an https:// origin
      let parsedHostname = '';
      try {
        parsedHostname = new URL(wsUrl).hostname;
      } catch {
        parsedHostname = '';
      }
      const isHttpsOrigin =
        typeof window !== 'undefined' && window.location?.protocol === 'https:';
      const isBlockedLanWs =
        isHttpsOrigin && wsUrl.startsWith('ws://') && parsedHostname && !isLoopbackHost(parsedHostname);

      if (isBlockedLanWs) {
        if (sharedSwitchboardRoom.hasHostBridgePeer()) {
          return this.tryConnectSwitchboardRelay(token, wsUrl);
        }
        this.updateSnapshot({
          connected: false,
          authenticated: false,
          connecting: false,
          transportMode: undefined,
          error: `Chrome blocks unencrypted ws:// to ${parsedHostname} from an https:// page (Mixed Content). Either copy the Switchboard-linked Termux/Bridge command to tunnel over wss:// automatically, or run "cloudflared tunnel --url http://127.0.0.1:8765" and paste the https://*.trycloudflare.com URL.`,
        });
        return this.snapshot;
      }

      // Try primary address, 127.0.0.1 <-> localhost, plus automatic fallback ports (8766/8767) if 8765 was held by another app
      const candidates = [wsUrl];
      if (wsUrl.includes('://127.0.0.1')) {
        candidates.push(wsUrl.replace('://127.0.0.1', '://localhost'));
      } else if (wsUrl.includes('://localhost')) {
        candidates.push(wsUrl.replace('://localhost', '://127.0.0.1'));
      }
      if (/:8765(\/|$)/.test(wsUrl) && (wsUrl.includes('://127.0.0.1') || wsUrl.includes('://localhost'))) {
        candidates.push('ws://127.0.0.1:8766', 'ws://127.0.0.1:8767');
      }

      for (const candidate of candidates) {
        const { snap, authRejected } = await this.connectDirectWs(candidate, token, timeoutMs);
        if (snap.connected && snap.authenticated) {
          return snap;
        }
        if (authRejected) {
          try {
            const httpBase = candidate.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
            const parsedCand = new URL(httpBase);
            if (isLoopbackHost(parsedCand.hostname)) {
              const pairRes = await fetch(`${httpBase}/pair`, {
                method: 'POST',
                cache: 'no-store',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason: 'ws_auto_pair' }),
                signal: AbortSignal.timeout(1500),
              });
              if (pairRes.ok) {
                const pairJson = (await pairRes.json().catch(() => ({}))) as Record<string, any>;
                if (pairJson?.ok && typeof pairJson.token === 'string' && pairJson.token.trim()) {
                  const syncedToken = pairJson.token.trim();
                  try {
                    localStorage.setItem(
                      'powerstage_host_bridge_v1',
                      JSON.stringify({ url: httpBase, token: syncedToken })
                    );
                  } catch {
                    // ignore storage errors
                  }
                  const retry = await this.connectDirectWs(candidate, syncedToken, timeoutMs);
                  if (retry.snap.connected && retry.snap.authenticated) {
                    return retry.snap;
                  }
                }
              }
            }
          } catch {
            // Fall back to standard auth rejection if loopback /pair is restricted
          }
          return snap;
        }
      }

      // Direct local WS failed — automatically use Switchboard WSS relay if a host_bridge peer is present
      if (sharedSwitchboardRoom.hasHostBridgePeer()) {
        return this.tryConnectSwitchboardRelay(token, wsUrl);
      }

      this.updateSnapshot({
        connected: false,
        authenticated: false,
        connecting: false,
        transportMode: undefined,
        error: `Connection refused on ${wsUrl}. If running on Android Termux, enable Wake-Lock (termux-wake-lock) so Android keeps port 8765 alive, pass --lan to bind 0.0.0.0 across Wi-Fi devices, or join this Switchboard Room for an encrypted wss:// tunnel.`,
      });
      return this.snapshot;
    })();

    this.inFlightConnect = { wsUrl, promise };
    try {
      return await promise;
    } finally {
      if (this.inFlightConnect?.promise === promise) {
        this.inFlightConnect = null;
      }
    }
  }

  async sendRpc<T extends Record<string, any> = Record<string, any>>(
    payload: Record<string, unknown>,
    timeoutMs = 15000
  ): Promise<
    T & {
      ok: boolean;
      exitCode: number;
      stdout: string;
      stderr: string;
      durationMs?: number;
      devices?: HostUsbAdbDevice[];
      error?: string;
    }
  > {
    if (!this.isReady()) {
      return {
        ok: false,
        exitCode: -1,
        stdout: '',
        stderr: '',
        error: 'Host WebSocket Companion is not connected.',
      } as any;
    }

    const id = `ws_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const fullPayload = { ...payload, id };
    const useAes = Boolean(this.useEncryption && /^[0-9a-fA-F]{64}$/.test(this.aesKeyHex));

    if (this.snapshot.transportMode === 'wss_switchboard_relay') {
      const rpcBody = useAes
        ? {
            token: this.relayToken,
            envelope: await encryptAesGcmEnvelope(this.aesKeyHex, fullPayload),
          }
        : {
            token: this.relayToken,
            payload: fullPayload,
          };
      const rawMsg = await sharedSwitchboardRoom.sendHostRpc(rpcBody, timeoutMs);
      const msg = await this.unwrapRelayResult(rawMsg);
      return {
        ...msg,
        ok: Boolean(msg.ok),
        exitCode: typeof msg.exitCode === 'number' ? msg.exitCode : msg.ok ? 0 : 1,
        stdout: String(msg.stdout || ''),
        stderr: String(msg.stderr || ''),
        durationMs: typeof msg.durationMs === 'number' ? msg.durationMs : undefined,
        devices: Array.isArray(msg.devices) ? msg.devices : undefined,
        error: msg.error ? String(msg.error) : undefined,
      } as any;
    }

    if (!this.ws) {
      return {
        ok: false,
        exitCode: -1,
        stdout: '',
        stderr: '',
        error: 'Host WebSocket socket is closed.',
      } as any;
    }

    let wireMessage: string;
    if (useAes) {
      const envelope = await encryptAesGcmEnvelope(this.aesKeyHex, fullPayload);
      wireMessage = JSON.stringify({ type: 'encrypted_rpc', envelope });
    } else {
      wireMessage = JSON.stringify(fullPayload);
    }

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({
          ok: false,
          exitCode: -1,
          stdout: '',
          stderr: '',
          error: `Host WebSocket command timed out (${Math.round(timeoutMs / 1000)}s).`,
        } as any);
      }, timeoutMs);

      this.pending.set(id, {
        timer,
        resolve: (msg) => {
          resolve({
            ...msg,
            ok: Boolean(msg.ok),
            exitCode: typeof msg.exitCode === 'number' ? msg.exitCode : msg.ok ? 0 : 1,
            stdout: String(msg.stdout || ''),
            stderr: String(msg.stderr || ''),
            durationMs: typeof msg.durationMs === 'number' ? msg.durationMs : undefined,
            devices: Array.isArray(msg.devices) ? msg.devices : undefined,
            error: msg.error ? String(msg.error) : undefined,
          });
        },
        reject: (err) => {
          resolve({
            ok: false,
            exitCode: -1,
            stdout: '',
            stderr: '',
            error: err.message,
          } as any);
        },
      });

      this.ws!.send(wireMessage);
    });
  }

  async execAdbShell(command: string, serial?: string) {
    return this.sendRpc({
      type: 'adb_shell',
      command: command.replace(/^adb\s+shell\s+/i, '').trim(),
      serial: serial || undefined,
    });
  }

  async execRawAdb(adbArgs: string, serial?: string) {
    return this.sendRpc({
      type: 'adb_raw',
      adbArgs: adbArgs.trim(),
      serial: serial || undefined,
    });
  }

  async refreshDevices() {
    const res = await this.sendRpc({ type: 'adb_devices' }, 8000);
    if (res.ok && Array.isArray(res.devices)) {
      this.updateSnapshot({ devices: res.devices });
    }
    return res;
  }

  async execHostCommand(command: string) {
    return this.sendRpc({
      type: 'host_exec',
      command,
    });
  }

  async scanLanRadar(cidrPrefix?: string) {
    return this.sendRpc<{
      subnets?: string[];
      hosts?: RadarHostMatch[];
    }>({ type: 'radar_scan', cidrPrefix: cidrPrefix || undefined }, 25000);
  }

  async sendWakeOnLan(macAddress: string, broadcastIp = '255.255.255.255') {
    return this.sendRpc({
      type: 'wol_send',
      macAddress,
      broadcastIp,
    });
  }

  async listHostFiles(relPath = '') {
    return this.sendRpc<{
      currentPath?: string;
      benchRoot?: string;
      entries?: HostFileEntry[];
    }>({ type: 'fs_list', relPath });
  }

  async mkdirHostDir(relPath: string) {
    return this.sendRpc({ type: 'fs_mkdir', relPath });
  }

  async deleteHostPath(relPath: string) {
    return this.sendRpc({ type: 'fs_delete', relPath });
  }

  async writeHostTextFile(relPath: string, contentBase64: string) {
    return this.sendRpc({ type: 'fs_write', relPath, contentBase64 }, 60000);
  }

  async readHostFileBase64(relPath: string) {
    return this.sendRpc<{
      name?: string;
      relPath?: string;
      size?: number;
      sha256?: string;
      contentBase64?: string;
    }>({ type: 'fs_read', relPath }, 60000);
  }

  async adbListFiles(remotePath = '/sdcard', serial?: string) {
    return this.sendRpc<{
      remotePath?: string;
      entries?: PhoneFileEntry[];
    }>({ type: 'adb_ls', remotePath, serial: serial || undefined });
  }

  async adbMakeDir(remotePath: string, serial?: string) {
    return this.sendRpc<{ remotePath?: string }>({
      type: 'adb_mkdir',
      remotePath,
      serial: serial || undefined,
    });
  }

  async adbDeleteFile(remotePath: string, serial?: string) {
    return this.sendRpc<{ remotePath?: string }>({
      type: 'adb_rm',
      remotePath,
      serial: serial || undefined,
    });
  }

  async adbPushFile(localRelPath: string, remotePath: string, serial?: string) {
    return this.sendRpc(
      { type: 'adb_push', localRelPath, remotePath, serial: serial || undefined },
      60000
    );
  }

  async adbPullFile(remotePath: string, localRelPath: string, serial?: string) {
    return this.sendRpc(
      { type: 'adb_pull', remotePath, localRelPath, serial: serial || undefined },
      60000
    );
  }

  async runSafeScript(
    scriptId: string,
    role: 'viewer' | 'operator' | 'admin',
    serial?: string
  ) {
    return this.sendRpc({
      type: 'safe_script',
      scriptId,
      role,
      serial: serial || undefined,
    });
  }

  async probeNexusHost(hostIp: string, port = 9876, payload: Record<string, unknown> = { action: 'ping' }) {
    return this.sendRpc({
      type: 'nexus_bridge',
      hostIp,
      port,
      payload,
    });
  }

  async getHotspotControlStatus() {
    return this.sendRpc<{
      active?: boolean;
      port?: number;
      allowAdbShell?: boolean;
      allowProvisioningTriggers?: boolean;
      hotspotInterfaces?: Array<{ iface: string; ip: string; kind: string }>;
      connectedPeers?: number;
      recentCommands?: number;
    }>({ type: 'hotspot_control_status' });
  }

  async startHotspotControl(options: {
    port?: number;
    allowAdbShell?: boolean;
    allowProvisioningTriggers?: boolean;
  } = {}) {
    return this.sendRpc<{
      active?: boolean;
      port?: number;
      allowAdbShell?: boolean;
      allowProvisioningTriggers?: boolean;
      hotspotInterfaces?: Array<{ iface: string; ip: string; kind: string }>;
    }>({
      type: 'hotspot_control_start',
      port: options.port ?? 9877,
      allowAdbShell: options.allowAdbShell ?? true,
      allowProvisioningTriggers: options.allowProvisioningTriggers ?? true,
    });
  }

  async stopHotspotControl() {
    return this.sendRpc<{ active?: boolean }>({ type: 'hotspot_control_stop' });
  }

  async sendHotspotTcpCommand(
    hostIp: string,
    port = 9877,
    payload: Record<string, unknown> = { type: 'ping' },
    useAes = false
  ) {
    return this.sendRpc<{
      hostIp?: string;
      port?: number;
      responseJson?: Record<string, unknown>;
    }>({
      type: 'hotspot_send_command',
      hostIp,
      port,
      payload,
      useAes,
    });
  }

  async pairWirelessAdb(
    pairAddr: string,
    pairingCode: string,
    connectAddr?: string
  ) {
    const res = await this.sendRpc<{
      pairAddr?: string;
      connectAddr?: string;
      devices?: Array<{ serial: string; state: string; model?: string; device?: string; transportId?: string }>;
    }>(
      {
        type: 'adb_pair',
        pairAddr: pairAddr.trim(),
        pairingCode: pairingCode.trim(),
        connectAddr: connectAddr?.trim() || undefined,
      },
      20000
    );
    if (res.ok && Array.isArray(res.devices)) {
      this.updateSnapshot({ devices: res.devices });
    }
    return res;
  }

  async autoConnectWirelessAdb() {
    const rpcRes = await this.sendRpc<{
      connectedEndpoints?: string[];
      devices?: Array<{ serial: string; state: string; model?: string; device?: string; transportId?: string }>;
    }>({ type: 'adb_mdns_autoconnect' }, 14000);
    if (rpcRes.ok && Array.isArray(rpcRes.devices)) {
      this.updateSnapshot({ devices: rpcRes.devices });
      return rpcRes;
    }
    // Fallback workaround if user is still running an older downloaded .mjs without adb_mdns_autoconnect
    if (/unknown/i.test(rpcRes.stderr || rpcRes.error || '') || !rpcRes.stdout) {
      const mdns = await this.execRawAdb('mdns services');
      const lines = (mdns.stdout || '').split(/\r?\n/).filter(Boolean);
      const endpoints: string[] = [];
      for (const ln of lines) {
        if (/_adb-tls-connect\._tcp/i.test(ln) || !/_adb-tls-pairing\._tcp/i.test(ln)) {
          const m = ln.match(/((?:\d{1,3}\.){3}\d{1,3}:\d{2,5})/);
          if (m && m[1]) endpoints.push(m[1]);
        }
      }
      endpoints.push('127.0.0.1:5555');
      for (const ep of Array.from(new Set(endpoints))) {
        await this.execRawAdb(`connect ${ep}`).catch(() => null);
      }
      const ref = await this.refreshDevices();
      const ready = (ref.devices || []).filter((d) => d.state === 'device');
      return {
        ...ref,
        ok: ready.length > 0,
        stdout:
          ready.length > 0
            ? `Auto-connected ${ready.map((d) => d.serial).join(', ')}`
            : 'No Wireless Debugging endpoints responded yet.',
      };
    }
    return rpcRes;
  }

  async getNetworkTransportStatus() {
    return this.sendRpc<{
      listeners?: Record<
        'udp' | 'quic' | 'sctp' | 'dccp',
        { active: boolean; boundPort: number; packetsRx: number; packetsTx: number }
      >;
    }>({ type: 'transport_status' });
  }

  async startNetworkTransportListeners(
    protocols: Array<'udp' | 'quic' | 'sctp' | 'dccp'> = ['udp', 'quic', 'sctp', 'dccp'],
    ports?: Partial<Record<'udp' | 'quic' | 'sctp' | 'dccp', number>>,
    allowAdbShell = true
  ) {
    return this.sendRpc<{
      listeners?: Record<
        'udp' | 'quic' | 'sctp' | 'dccp',
        { active: boolean; boundPort: number; packetsRx: number; packetsTx: number }
      >;
    }>({
      type: 'transport_start',
      protocols,
      ports,
      allowAdbShell,
    });
  }

  async stopNetworkTransportListeners(
    protocols: Array<'udp' | 'quic' | 'sctp' | 'dccp'> = ['udp', 'quic', 'sctp', 'dccp']
  ) {
    return this.sendRpc<{
      listeners?: Record<
        'udp' | 'quic' | 'sctp' | 'dccp',
        { active: boolean; boundPort: number; packetsRx: number; packetsTx: number }
      >;
    }>({
      type: 'transport_stop',
      protocols,
    });
  }

  async dispatchNetworkTransportCommand(opts: {
    protocol: 'udp' | 'quic' | 'sctp' | 'dccp';
    targetHost: string;
    targetPort: number;
    command: string;
    streamId?: number;
    ccid?: 2 | 3;
    quicVersion?: 'v1' | 'v2';
  }) {
    return this.sendRpc<{
      protocol?: 'udp' | 'quic' | 'sctp' | 'dccp';
      targetHost?: string;
      targetPort?: number;
      handshakeSteps?: string[];
      bytesSent?: number;
      bytesReceived?: number;
      checksumVerified?: boolean;
      packetSummary?: string;
      responseJson?: Record<string, unknown>;
      listeners?: Record<
        'udp' | 'quic' | 'sctp' | 'dccp',
        { active: boolean; boundPort: number; packetsRx: number; packetsTx: number }
      >;
    }>({
      type: 'transport_dispatch',
      ...opts,
    });
  }
}

export const sharedHostWsClient = new HostWebSocketClient();
