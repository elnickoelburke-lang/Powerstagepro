/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  DURABLE_FILES,
  readDurableJson,
  writeDurableJson,
  type PersistedSwitchboardRoomRecord,
} from './durableStore';

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 512 * 1024; // 512 KB cap per WebSocket message

export type SwitchboardPeerRole =
  | 'browser_console'
  | 'pocket_controller'
  | 'device_agent'
  | 'host_bridge';

export interface SwitchboardPeerSnapshot {
  peerId: string;
  role: SwitchboardPeerRole;
  deviceName: string;
  transports: string[];
  joinedAtIso: string;
  localIpHint?: string;
}

export interface LiveFleetStationSnapshot {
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

export interface LiveFleetEventRecord {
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

export interface FleetHubHandle {
  getStats: () => {
    activeRooms: number;
    activePeers: number;
    persistedRooms: number;
    fleetStations: number;
    fleetSubscribers: number;
  };
  getFleetSnapshot: () => {
    stations: LiveFleetStationSnapshot[];
    events: LiveFleetEventRecord[];
  };
  broadcastFleetEvent: (input: Omit<LiveFleetEventRecord, 'id' | 'timestampIso'>) => LiveFleetEventRecord;
}

interface ConnectedWsPeer extends SwitchboardPeerSnapshot {
  socket: Duplex;
  room: string;
  fleetSubscribed: boolean;
  fleetStationId?: string;
  rxBuffer: Buffer;
  closed: boolean;
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendText(socket: Duplex, obj: unknown): void {
  if (socket.destroyed || !socket.writable) return;
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  socket.write(encodeWsFrame(0x1, payload));
}

function sanitizeRoomCode(raw: unknown): string {
  const clean = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  return clean.slice(0, 24);
}

function sanitizeRole(raw: unknown): SwitchboardPeerRole {
  if (
    raw === 'browser_console' ||
    raw === 'pocket_controller' ||
    raw === 'device_agent' ||
    raw === 'host_bridge'
  ) {
    return raw;
  }
  return 'browser_console';
}

export function attachWsSwitchboard(server: HttpServer): FleetHubHandle {
  const rooms = new Map<string, Map<string, ConnectedWsPeer>>();
  const fleetSubscribers = new Set<ConnectedWsPeer>();
  const fleetStations = new Map<string, LiveFleetStationSnapshot>();
  const fleetEvents: LiveFleetEventRecord[] = [];
  const MAX_FLEET_STATIONS = 64;
  const MAX_FLEET_EVENTS = 60;

  const persistedRooms = readDurableJson<Record<string, PersistedSwitchboardRoomRecord>>(
    DURABLE_FILES.SWITCHBOARD_ROOMS,
    {}
  );

  const broadcastFleet = (message: unknown): void => {
    for (const sub of fleetSubscribers) {
      sendText(sub.socket, message);
    }
  };

  const broadcastFleetEvent = (
    input: Omit<LiveFleetEventRecord, 'id' | 'timestampIso'>
  ): LiveFleetEventRecord => {
    const allowedTypes = new Set<LiveFleetEventRecord['eventType']>([
      'certificate.signed',
      'staging.completed',
      'safety.gate',
      'recovery.triggered',
      'fleet.station_online',
      'fleet.telemetry',
    ]);
    const evt: LiveFleetEventRecord = {
      id: `fev_${crypto.randomBytes(5).toString('hex')}`,
      timestampIso: new Date().toISOString(),
      eventType: allowedTypes.has(input.eventType) ? input.eventType : 'fleet.telemetry',
      severity:
        input.severity === 'critical' || input.severity === 'warn' ? input.severity : 'info',
      stationName: String(input.stationName || 'PowerStage Server').trim().slice(0, 80),
      summary: String(input.summary || '').trim().slice(0, 260),
      targetDevice: input.targetDevice ? String(input.targetDevice).trim().slice(0, 100) : undefined,
    };
    fleetEvents.unshift(evt);
    if (fleetEvents.length > MAX_FLEET_EVENTS) {
      fleetEvents.length = MAX_FLEET_EVENTS;
    }
    broadcastFleet({
      type: 'fleet:event',
      event: evt,
    });
    return evt;
  };

  const getFleetSnapshot = () => ({
    stations: Array.from(fleetStations.values()),
    events: fleetEvents.slice(0, MAX_FLEET_EVENTS),
  });

  const syncPersistedRoom = (roomCode: string) => {
    const map = rooms.get(roomCode);
    const devices = map
      ? Array.from(new Set(Array.from(map.values()).map((p) => p.deviceName).filter(Boolean))).slice(0, 12)
      : persistedRooms[roomCode]?.recentDevices || [];
    persistedRooms[roomCode] = {
      room: roomCode,
      lastActiveIso: new Date().toISOString(),
      recentPeerCount: map ? map.size : 0,
      recentDevices: devices,
    };
    const keys = Object.keys(persistedRooms);
    if (keys.length > 100) {
      keys
        .sort((a, b) =>
          (persistedRooms[a]?.lastActiveIso || '').localeCompare(persistedRooms[b]?.lastActiveIso || '')
        )
        .slice(0, keys.length - 100)
        .forEach((oldKey) => {
          delete persistedRooms[oldKey];
        });
    }
    writeDurableJson(DURABLE_FILES.SWITCHBOARD_ROOMS, persistedRooms);
  };

  const snapshotRoom = (roomCode: string): SwitchboardPeerSnapshot[] => {
    const map = rooms.get(roomCode);
    if (!map) return [];
    return Array.from(map.values()).map((p) => ({
      peerId: p.peerId,
      role: p.role,
      deviceName: p.deviceName,
      transports: p.transports,
      joinedAtIso: p.joinedAtIso,
      localIpHint: p.localIpHint,
    }));
  };

  const broadcastRoom = (
    roomCode: string,
    message: unknown,
    excludePeerId?: string
  ): void => {
    const map = rooms.get(roomCode);
    if (!map) return;
    for (const peer of map.values()) {
      if (excludePeerId && peer.peerId === excludePeerId) continue;
      sendText(peer.socket, message);
    }
  };

  const removePeer = (peer: ConnectedWsPeer): void => {
    if (peer.closed) return;
    peer.closed = true;
    if (peer.room) {
      const map = rooms.get(peer.room);
      if (map) {
        map.delete(peer.peerId);
        if (map.size === 0) {
          rooms.delete(peer.room);
        } else {
          broadcastRoom(peer.room, {
            type: 'peer:left',
            room: peer.room,
            peerId: peer.peerId,
            peers: snapshotRoom(peer.room),
          });
        }
        syncPersistedRoom(peer.room);
      }
    }
    if (peer.fleetSubscribed) {
      fleetSubscribers.delete(peer);
    }
    if (peer.fleetStationId && fleetStations.has(peer.fleetStationId)) {
      const removedId = peer.fleetStationId;
      fleetStations.delete(removedId);
      broadcastFleet({
        type: 'fleet:station_removed',
        stationId: removedId,
        stations: Array.from(fleetStations.values()),
      });
    }
    try {
      if (!peer.socket.destroyed) peer.socket.destroy();
    } catch {
      // ignore socket cleanup error
    }
  };

  const handleJsonMessage = (peer: ConnectedWsPeer, rawText: string): void => {
    let msg: Record<string, any>;
    try {
      msg = JSON.parse(rawText);
    } catch {
      sendText(peer.socket, { type: 'error', error: 'Malformed JSON frame' });
      return;
    }

    const msgType = String(msg.type || '');

    if (msgType === 'ping') {
      sendText(peer.socket, { type: 'pong', ts: Date.now() });
      return;
    }

    if (msgType === 'fleet:subscribe') {
      peer.fleetSubscribed = true;
      fleetSubscribers.add(peer);
      sendText(peer.socket, {
        type: 'fleet:snapshot',
        selfPeerId: peer.peerId,
        stations: Array.from(fleetStations.values()),
        events: fleetEvents.slice(0, MAX_FLEET_EVENTS),
      });
      return;
    }

    if (msgType === 'fleet:station_heartbeat') {
      const cleanId =
        String(msg.stationId || peer.peerId)
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '')
          .slice(0, 48) || peer.peerId;
      if (!fleetStations.has(cleanId) && fleetStations.size >= MAX_FLEET_STATIONS) {
        sendText(peer.socket, { type: 'error', error: 'Fleet station capacity reached.' });
        return;
      }
      const isNewStation = !fleetStations.has(cleanId);
      peer.fleetStationId = cleanId;
      const usbEndpoints = Math.max(0, Math.min(256, Math.floor(Number(msg.usbEndpoints) || 0)));
      const unitsToday = Math.max(0, Math.min(100000, Math.floor(Number(msg.unitsToday) || 0)));
      const rawStatus = String(msg.status || 'idle');
      const status: LiveFleetStationSnapshot['status'] =
        rawStatus === 'active' || rawStatus === 'warning' ? rawStatus : 'idle';

      const station: LiveFleetStationSnapshot = {
        stationId: cleanId,
        peerId: peer.peerId,
        stationName: String(msg.stationName || 'Workshop Bench').trim().slice(0, 72) || 'Workshop Bench',
        technician: String(msg.technician || 'Active Operator').trim().slice(0, 64) || 'Active Operator',
        activeProfile: String(msg.activeProfile || 'Standby').trim().slice(0, 96) || 'Standby',
        usbEndpoints,
        unitsToday,
        status,
        transports: Array.isArray(msg.transports)
          ? msg.transports.map((t: unknown) => String(t).trim().slice(0, 28)).filter(Boolean).slice(0, 8)
          : [],
        lastHeartbeatIso: new Date().toISOString(),
      };
      fleetStations.set(cleanId, station);
      broadcastFleet({
        type: 'fleet:station_upsert',
        station,
        stations: Array.from(fleetStations.values()),
      });
      if (isNewStation) {
        broadcastFleetEvent({
          eventType: 'fleet.station_online',
          severity: 'info',
          stationName: station.stationName,
          summary: `${station.stationName} joined live fleet telemetry (${station.usbEndpoints} USB endpoint${station.usbEndpoints === 1 ? '' : 's'}).`,
        });
      }
      return;
    }

    if (msgType === 'fleet:event') {
      const summary = String(msg.summary || '').trim().slice(0, 260);
      if (!summary) return;
      broadcastFleetEvent({
        eventType: msg.eventType || 'fleet.telemetry',
        severity: msg.severity === 'critical' || msg.severity === 'warn' ? msg.severity : 'info',
        stationName: String(msg.stationName || peer.deviceName || 'Workshop Bench').trim().slice(0, 80),
        summary,
        targetDevice: msg.targetDevice ? String(msg.targetDevice).trim().slice(0, 100) : undefined,
      });
      return;
    }

    if (msgType === 'join') {
      const nextRoom = sanitizeRoomCode(msg.room);
      if (nextRoom.length < 4) {
        sendText(peer.socket, {
          type: 'error',
          error: 'Room code must be at least 4 alphanumeric characters.',
        });
        return;
      }

      // Leave previous room cleanly if re-joining
      if (peer.room && peer.room !== nextRoom) {
        const oldMap = rooms.get(peer.room);
        if (oldMap) {
          oldMap.delete(peer.peerId);
          if (oldMap.size === 0) {
            rooms.delete(peer.room);
          } else {
            broadcastRoom(peer.room, {
              type: 'peer:left',
              room: peer.room,
              peerId: peer.peerId,
              peers: snapshotRoom(peer.room),
            });
          }
        }
      }

      peer.room = nextRoom;
      peer.role = sanitizeRole(msg.role);
      peer.deviceName = String(msg.deviceName || peer.role).trim().slice(0, 64) || peer.role;
      peer.transports = Array.isArray(msg.transports)
        ? msg.transports.map((t: unknown) => String(t).slice(0, 32)).slice(0, 12)
        : [];
      peer.localIpHint = msg.localIpHint
        ? String(msg.localIpHint).trim().slice(0, 64)
        : undefined;

      let roomMap = rooms.get(nextRoom);
      if (!roomMap) {
        roomMap = new Map();
        rooms.set(nextRoom, roomMap);
      }
      roomMap.set(peer.peerId, peer);
      syncPersistedRoom(nextRoom);

      const peers = snapshotRoom(nextRoom);
      sendText(peer.socket, {
        type: 'room:state',
        room: nextRoom,
        selfPeerId: peer.peerId,
        peers,
      });

      broadcastRoom(
        nextRoom,
        {
          type: 'peer:joined',
          room: nextRoom,
          peer: {
            peerId: peer.peerId,
            role: peer.role,
            deviceName: peer.deviceName,
            transports: peer.transports,
            joinedAtIso: peer.joinedAtIso,
            localIpHint: peer.localIpHint,
          },
          peers,
        },
        peer.peerId
      );
      return;
    }

    if (!peer.room) {
      sendText(peer.socket, {
        type: 'error',
        error: 'Join a switchboard room before sending messages.',
      });
      return;
    }

    if (
      msgType === 'directive' ||
      msgType === 'directive_result' ||
      msgType === 'telemetry' ||
      msgType === 'handoff' ||
      msgType === 'host_rpc' ||
      msgType === 'host_rpc_result'
    ) {
      const envelope = {
        ...msg,
        room: peer.room,
        fromPeerId: peer.peerId,
        fromRole: peer.role,
        fromDeviceName: peer.deviceName,
        serverTs: Date.now(),
      };

      const targetPeerId = msg.targetPeerId ? String(msg.targetPeerId) : '';
      const roomMap = rooms.get(peer.room);
      if (!roomMap) return;

      if (msgType === 'host_rpc' && !targetPeerId) {
        let bridgeTarget: ConnectedWsPeer | undefined;
        for (const candidate of roomMap.values()) {
          if (candidate.peerId !== peer.peerId && candidate.role === 'host_bridge') {
            bridgeTarget = candidate;
            break;
          }
        }
        if (bridgeTarget) {
          sendText(bridgeTarget.socket, envelope);
        } else {
          sendText(peer.socket, {
            type: 'host_rpc_result',
            requestId: msg.requestId,
            ok: false,
            exitCode: -1,
            stdout: '',
            stderr: '',
            error: `No Host Bridge is currently connected in room ${peer.room}.`,
          });
        }
        return;
      }

      if (targetPeerId) {
        const target = roomMap.get(targetPeerId);
        if (target) {
          sendText(target.socket, envelope);
        } else {
          sendText(peer.socket, {
            type: msgType === 'host_rpc' ? 'host_rpc_result' : 'error',
            requestId: msg.requestId,
            ok: false,
            error: `Target peer ${targetPeerId} is offline.`,
          });
        }
      } else {
        broadcastRoom(peer.room, envelope, peer.peerId);
      }
      return;
    }

    if (msgType === 'update_transports') {
      peer.transports = Array.isArray(msg.transports)
        ? msg.transports.map((t: unknown) => String(t).slice(0, 32)).slice(0, 12)
        : peer.transports;
      if (msg.deviceName) {
        peer.deviceName = String(msg.deviceName).trim().slice(0, 64) || peer.deviceName;
      }
      broadcastRoom(peer.room, {
        type: 'room:state',
        room: peer.room,
        peers: snapshotRoom(peer.room),
      });
    }
  };

  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    if (pathname !== '/ws/switchboard') {
      return;
    }

    const upgradeHeader = String(req.headers['upgrade'] || '').toLowerCase();
    const wsKey = String(req.headers['sec-websocket-key'] || '');
    if (upgradeHeader !== 'websocket' || !wsKey) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const acceptHash = crypto
      .createHash('sha1')
      .update(wsKey + WS_MAGIC_GUID)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${acceptHash}`,
        '\r\n',
      ].join('\r\n')
    );

    const peer: ConnectedWsPeer = {
      peerId: `peer_${crypto.randomBytes(4).toString('hex')}`,
      role: 'browser_console',
      deviceName: 'Connecting...',
      transports: [],
      joinedAtIso: new Date().toISOString(),
      socket,
      room: '',
      fleetSubscribed: false,
      rxBuffer: Buffer.alloc(0),
      closed: false,
    };

    socket.on('data', (chunk: Buffer) => {
      peer.rxBuffer = Buffer.concat([peer.rxBuffer, chunk]);
      if (peer.rxBuffer.length > MAX_FRAME_BYTES * 2) {
        removePeer(peer);
        return;
      }

      while (peer.rxBuffer.length >= 2) {
        const b0 = peer.rxBuffer[0];
        const b1 = peer.rxBuffer[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;

        if (payloadLen === 126) {
          if (peer.rxBuffer.length < 4) break;
          payloadLen = peer.rxBuffer.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (peer.rxBuffer.length < 10) break;
          const bigLen = peer.rxBuffer.readBigUInt64BE(2);
          if (bigLen > BigInt(MAX_FRAME_BYTES)) {
            removePeer(peer);
            return;
          }
          payloadLen = Number(bigLen);
          offset = 10;
        }

        if (payloadLen > MAX_FRAME_BYTES) {
          removePeer(peer);
          return;
        }

        const maskBytes = masked ? 4 : 0;
        const frameTotal = offset + maskBytes + payloadLen;
        if (peer.rxBuffer.length < frameTotal) break;

        let payload = peer.rxBuffer.subarray(offset + maskBytes, frameTotal);
        if (masked) {
          const maskKey = peer.rxBuffer.subarray(offset, offset + 4);
          const unmasked = Buffer.allocUnsafe(payloadLen);
          for (let i = 0; i < payloadLen; i++) {
            unmasked[i] = payload[i] ^ maskKey[i % 4];
          }
          payload = unmasked;
        }

        peer.rxBuffer = peer.rxBuffer.subarray(frameTotal);

        if (opcode === 0x8) {
          // Close frame
          try {
            socket.write(encodeWsFrame(0x8, Buffer.alloc(0)));
          } catch {
            // ignore
          }
          removePeer(peer);
          return;
        } else if (opcode === 0x9) {
          // Ping -> Pong
          try {
            socket.write(encodeWsFrame(0xA, payload));
          } catch {
            // ignore
          }
        } else if (opcode === 0x1) {
          handleJsonMessage(peer, payload.toString('utf8'));
        }
      }
    });

    socket.on('close', () => removePeer(peer));
    socket.on('error', () => removePeer(peer));
  });

  return {
    getStats: () => {
      let activePeers = 0;
      for (const m of rooms.values()) activePeers += m.size;
      return {
        activeRooms: rooms.size,
        activePeers,
        persistedRooms: Object.keys(persistedRooms).length,
        fleetStations: fleetStations.size,
        fleetSubscribers: fleetSubscribers.size,
      };
    },
    getFleetSnapshot,
    broadcastFleetEvent,
  };
}
