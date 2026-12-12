/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Real-Time Multi-Bench Fleet WebSocket Client
 * Connects to /ws/switchboard on the active origin, subscribes to server-authoritative
 * multi-bench presence and live events with automatic backoff reconnect, and publishes
 * this workstation's real hardware/USB telemetry without simulation.
 */

export interface LiveFleetStation {
  stationId: string;
  peerId: string;
  stationName: string;
  technician: string;
  activeProfile: string;
  usbEndpoints: number;
  unitsToday: number;
  status: 'active' | 'idle' | 'warning';
  transports: string[];
  lastHeartbeatIso: string;
}

export interface LiveFleetEvent {
  id: string;
  timestampIso: string;
  eventType:
    | 'certificate.signed'
    | 'staging.completed'
    | 'safety.gate'
    | 'recovery.triggered'
    | 'fleet.station_online'
    | 'fleet.telemetry';
  severity: 'info' | 'warn' | 'critical';
  stationName: string;
  summary: string;
  targetDevice?: string;
}

export interface FleetStationHeartbeatInput {
  stationId: string;
  stationName: string;
  technician: string;
  activeProfile: string;
  usbEndpoints: number;
  unitsToday: number;
  status: 'active' | 'idle' | 'warning';
  transports: string[];
}

export interface FleetRealtimeCallbacks {
  onConnectionState: (state: 'connecting' | 'connected' | 'reconnecting' | 'disconnected') => void;
  onSnapshot: (stations: LiveFleetStation[], events: LiveFleetEvent[]) => void;
  onStationsUpdated: (stations: LiveFleetStation[]) => void;
  onEvent: (event: LiveFleetEvent) => void;
}

const STATION_ID_STORAGE_KEY = 'powerstage_fleet_station_id_v1';

export function getOrCreateLocalStationId(): string {
  try {
    const existing = localStorage.getItem(STATION_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,40}$/.test(existing)) return existing;
    const created = `bench_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(STATION_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `bench_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function buildFleetWebSocketUrl(): string {
  if (typeof window === 'undefined') return 'ws://127.0.0.1:3000/ws/switchboard';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/switchboard`;
}

export class FleetRealtimeClient {
  private ws: WebSocket | null = null;
  private disposed = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lastHeartbeat: FleetStationHeartbeatInput | null = null;
  private callbacks: FleetRealtimeCallbacks;

  constructor(callbacks: FleetRealtimeCallbacks) {
    this.callbacks = callbacks;
  }

  public connect(): void {
    if (this.disposed) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.callbacks.onConnectionState(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

    try {
      const ws = new WebSocket(buildFleetWebSocketUrl());
      this.ws = ws;

      ws.onopen = () => {
        if (this.disposed) {
          ws.close();
          return;
        }
        this.reconnectAttempt = 0;
        this.callbacks.onConnectionState('connected');
        this.sendRaw({ type: 'fleet:subscribe' });
        if (this.lastHeartbeat) {
          this.sendRaw({ type: 'fleet:station_heartbeat', ...this.lastHeartbeat });
        }
      };

      ws.onmessage = (evt) => {
        if (this.disposed) return;
        try {
          const msg = JSON.parse(String(evt.data || '{}'));
          if (msg.type === 'fleet:snapshot') {
            this.callbacks.onSnapshot(
              Array.isArray(msg.stations) ? msg.stations : [],
              Array.isArray(msg.events) ? msg.events : []
            );
          } else if (msg.type === 'fleet:station_upsert' || msg.type === 'fleet:station_removed') {
            if (Array.isArray(msg.stations)) {
              this.callbacks.onStationsUpdated(msg.stations);
            }
          } else if (msg.type === 'fleet:event' && msg.event) {
            this.callbacks.onEvent(msg.event as LiveFleetEvent);
          }
        } catch {
          // Ignore malformed non-JSON frame
        }
      };

      ws.onclose = () => {
        if (this.disposed) return;
        this.ws = null;
        this.scheduleReconnect();
      };

      ws.onerror = () => {
        if (this.disposed) return;
        try {
          ws.close();
        } catch {
          // ignore
        }
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed) return;
    this.reconnectAttempt += 1;
    this.callbacks.onConnectionState('reconnecting');
    const delayMs = Math.min(15000, 1000 * Math.pow(1.6, Math.min(this.reconnectAttempt, 6)));
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      if (!this.disposed) this.connect();
    }, delayMs);
  }

  private sendRaw(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  public sendStationHeartbeat(input: FleetStationHeartbeatInput): boolean {
    this.lastHeartbeat = input;
    return this.sendRaw({
      type: 'fleet:station_heartbeat',
      ...input,
    });
  }

  public sendFleetEvent(input: {
    eventType: LiveFleetEvent['eventType'];
    severity?: 'info' | 'warn' | 'critical';
    stationName: string;
    summary: string;
    targetDevice?: string;
  }): boolean {
    return this.sendRaw({
      type: 'fleet:event',
      ...input,
    });
  }

  public dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.callbacks.onConnectionState('disconnected');
  }
}
