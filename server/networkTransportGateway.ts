/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Server Network Transport Gateway (UDP / QUIC / SCTP / DCCP)
 *
 * Provides live `node:dgram` UDP-socket listeners and binary RFC-aligned client
 * dispatchers for:
 *   - UDP Datagram RPC (PSUD/v1, default UDP :9880)
 *   - QUIC Multiplex (RFC 9000 v1/v2 Initial + Version Negotiation + 1-RTT Short Stream, UDP :9881)
 *   - SCTP Multi-Stream (RFC 4960 4-way INIT/COOKIE + DATA/SACK + CRC-32c over RFC 6951 UDP :9899)
 *   - DCCP Congestion (RFC 4340 Request/Response/DataAck + CCID-2/CCID-3 over RFC 6773 UDP :9898)
 *
 * Security hardening:
 *   - Strict SSRF host/port validation (blocks cloud metadata 169.254.169.254, link-local metadata,
 *     and rejects malformed/oversized targets).
 *   - ADB device control commands execute strictly via `execFile('adb', ...)` (never shell=true)
 *     and only when `allowAdbShell` is enabled on the local listener.
 */

import dgram from 'node:dgram';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import express, { type Request, type Response } from 'express';
import {
  buildSctpCookieAckChunk,
  buildSctpCookieEchoChunk,
  buildSctpDataChunk,
  buildSctpInitAckChunk,
  buildSctpInitChunk,
  buildSctpSackChunk,
  DCCP_SERVICE_CODE_PSTG,
  DCCP_TYPE,
  decodeDccpPacket,
  decodeQuicPacket,
  decodeSctpPacket,
  decodeUdpRpcPacket,
  encodeDccpPacket,
  encodeQuicInitialPacket,
  encodeQuicShortMuxPacket,
  encodeSctpPacket,
  encodeUdpRpcPacket,
  NETWORK_TRANSPORT_CATALOG,
  PS_UDP_FLAGS,
  QUIC_VERSION_1,
  QUIC_VERSION_2,
  SCTP_CHUNK,
  type DccpCcidProfile,
  type NetworkTransportProtocolId,
} from '../src/utils/networkTransportProtocols';

const execFileAsync = promisify(execFile);

export interface TransportFrameLogEntry {
  id: string;
  timestampIso: string;
  protocol: NetworkTransportProtocolId;
  direction: 'rx' | 'tx';
  peer: string;
  packetType: string;
  bytes: number;
  checksumOk?: boolean;
  summary: string;
}

export interface TransportListenerSnapshot {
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

export interface NetworkTransportGatewayStatus {
  ok: boolean;
  hostname: string;
  platform: string;
  kernelCapabilities: {
    dgramUdpAvailable: boolean;
    kernelSctpProcPresent: boolean;
    kernelDccpProcPresent: boolean;
    adbAvailable: boolean;
    encapsulationMode: string;
  };
  listeners: Record<NetworkTransportProtocolId, TransportListenerSnapshot>;
  recentFrames: TransportFrameLogEntry[];
}

export interface DispatchNetworkTransportParams {
  protocol: NetworkTransportProtocolId;
  targetHost?: string;
  targetPort?: number;
  command: string;
  streamId?: number;
  ccid?: DccpCcidProfile;
  quicVersion?: 'v1' | 'v2';
  padQuicInitial?: boolean;
  timeoutMs?: number;
  allowAdbShell?: boolean;
}

export interface DispatchNetworkTransportResult {
  ok: boolean;
  protocol: NetworkTransportProtocolId;
  targetHost: string;
  targetPort: number;
  boundLocalPort: number;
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

const VALID_PROTOCOLS: readonly NetworkTransportProtocolId[] = ['udp', 'quic', 'sctp', 'dccp'];

export function isValidProtocolId(val: unknown): val is NetworkTransportProtocolId {
  return typeof val === 'string' && VALID_PROTOCOLS.includes(val as NetworkTransportProtocolId);
}

/**
 * Validates target hostname/IPv4/IPv6 against SSRF metadata & invalid address ranges.
 */
export function validateTransportTarget(
  rawHost: string | undefined,
  rawPort: number | undefined,
  defaultPort: number
): { ok: true; host: string; port: number; isLoopbackOrPrivate: boolean } | { ok: false; error: string } {
  const host = (rawHost || '127.0.0.1').trim();
  if (!host || host.length > 253 || /[\s/\\?#@]/.test(host)) {
    return { ok: false, error: 'Invalid transport target host.' };
  }

  const lower = host.toLowerCase();
  if (
    lower === 'metadata.google.internal' ||
    lower === '169.254.169.254' ||
    lower.startsWith('169.254.') ||
    lower === '0.0.0.0' ||
    lower === '::' ||
    lower.includes('fd00:ec2::254')
  ) {
    return {
      ok: false,
      error: `Blocked restricted metadata or unspecified target host (${host}).`,
    };
  }

  const port = rawPort === undefined ? defaultPort : Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: `Invalid target port (${String(rawPort)}). Must be 1–65535.` };
  }

  const isLoopback = lower === '127.0.0.1' || lower === 'localhost' || lower === '::1';
  const isPrivateV4 =
    net.isIPv4(host) &&
    (host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('127.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host));

  return {
    ok: true,
    host,
    port,
    isLoopbackOrPrivate: isLoopback || isPrivateV4,
  };
}

function splitAdbArgsSafely(rawArgs: string): string[] {
  const tokens: string[] = [];
  const clean = rawArgs.trim().slice(0, 512);
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

class NetworkTransportGateway {
  private sockets = new Map<NetworkTransportProtocolId, dgram.Socket>();
  private state = new Map<NetworkTransportProtocolId, TransportListenerSnapshot>();
  private recentFrames: TransportFrameLogEntry[] = [];
  private sctpSessions = new Map<string, { serverTag: number; serverTsn: number; cookie: string }>();
  private dccpSessions = new Map<string, { serverSeq: number; ccid: DccpCcidProfile }>();
  private udpSeq = 1;
  private adbBinaryAvailable = false;

  constructor() {
    void execFileAsync('adb', ['version'], { timeout: 1500 })
      .then(() => {
        this.adbBinaryAvailable = true;
      })
      .catch(() => {
        this.adbBinaryAvailable = false;
      });
    for (const proto of VALID_PROTOCOLS) {
      const meta = NETWORK_TRANSPORT_CATALOG[proto];
      this.state.set(proto, {
        protocol: proto,
        label: meta.label,
        rfcRef: meta.rfcRef,
        encapsulation: meta.encapsulation,
        active: false,
        requestedPort: meta.defaultPort,
        boundPort: meta.defaultPort,
        bindAddress: '0.0.0.0',
        allowAdbShell: true,
        packetsRx: 0,
        packetsTx: 0,
        bytesRx: 0,
        bytesTx: 0,
        handshakesCompleted: 0,
      });
    }
  }

  private recordFrame(entry: Omit<TransportFrameLogEntry, 'id' | 'timestampIso'>): void {
    this.recentFrames.unshift({
      id: `nf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestampIso: new Date().toISOString(),
      ...entry,
    });
    if (this.recentFrames.length > 60) {
      this.recentFrames.length = 60;
    }
  }

  public getStatus(): NetworkTransportGatewayStatus {
    const listeners = {} as Record<NetworkTransportProtocolId, TransportListenerSnapshot>;
    for (const proto of VALID_PROTOCOLS) {
      listeners[proto] = { ...this.state.get(proto)! };
    }
    return {
      ok: true,
      hostname: os.hostname(),
      platform: `${os.platform()} ${os.release()}`,
      kernelCapabilities: {
        dgramUdpAvailable: true,
        kernelSctpProcPresent: fs.existsSync('/proc/net/sctp'),
        kernelDccpProcPresent: fs.existsSync('/proc/net/dccp'),
        adbAvailable: this.adbBinaryAvailable,
        encapsulationMode:
          'Native node:dgram UDP + RFC 9000 QUIC + RFC 6951 SCTP/UDP + RFC 6773 DCCP/UDP',
      },
      listeners,
      recentFrames: [...this.recentFrames],
    };
  }

  public getRecentFrames(): TransportFrameLogEntry[] {
    return [...this.recentFrames];
  }

  /**
   * Executes a mobile/device control command received by a verified protocol listener.
   */
  private async handleInboundDeviceCommand(
    protocol: NetworkTransportProtocolId,
    rawCmd: string,
    payloadJson: Record<string, unknown> | undefined,
    allowAdbShell: boolean
  ): Promise<Record<string, unknown>> {
    const cmdText = String(
      (payloadJson && typeof payloadJson.command === 'string' ? payloadJson.command : rawCmd) || 'ping'
    ).trim();
    const action = String(
      (payloadJson && typeof payloadJson.action === 'string' ? payloadJson.action : '') || ''
    )
      .trim()
      .toLowerCase();

    if (action === 'ping' || /^ping$/i.test(cmdText)) {
      return {
        ok: true,
        action: 'pong',
        protocol,
        hostname: os.hostname(),
        platform: os.platform(),
        timestampIso: new Date().toISOString(),
        stdout: `PONG via ${protocol.toUpperCase()} (${os.hostname()})`,
      };
    }

    if (action === 'protocol_probe' || /^probe$/i.test(cmdText)) {
      return {
        ok: true,
        action: 'protocol_probe',
        protocol,
        rfcRef: NETWORK_TRANSPORT_CATALOG[protocol].rfcRef,
        hostname: os.hostname(),
        listenersActive: VALID_PROTOCOLS.filter((p) => this.state.get(p)?.active),
        stdout: `${NETWORK_TRANSPORT_CATALOG[protocol].label} live (${NETWORK_TRANSPORT_CATALOG[protocol].rfcRef})`,
      };
    }

    if (action === 'adb_devices' || /^adb\s+devices$/i.test(cmdText)) {
      if (!allowAdbShell) {
        return { ok: false, error: 'ADB shell execution disabled on listener.' };
      }
      try {
        const { stdout } = await execFileAsync('adb', ['devices', '-l'], { timeout: 4500 });
        return { ok: true, action: 'adb_devices', protocol, stdout: stdout.trim() };
      } catch (err: any) {
        return {
          ok: true,
          action: 'adb_devices',
          protocol,
          adbInstalled: false,
          stdout:
            err?.code === 'ENOENT'
              ? `[Listener ${protocol.toUpperCase()} active on ${os.hostname()}] Local container has no 'adb' binary — pair this listener with Workstation/Termux Host Bridge to bridge attached USB/Wi-Fi phones.`
              : err?.message || 'adb devices returned empty list',
        };
      }
    }

    if (
      action === 'adb_shell' ||
      action === 'input_keyevent' ||
      action === 'oobe_complete' ||
      /^adb\s+/i.test(cmdText) ||
      /^(getprop|settings|am|pm|input|wm|dumpsys)\b/i.test(cmdText)
    ) {
      if (!allowAdbShell) {
        return {
          ok: false,
          error: `ADB command rejected because allowAdbShell is false on ${protocol.toUpperCase()} listener.`,
        };
      }

      const cleanShellCmd =
        action === 'oobe_complete'
          ? 'settings put global device_provisioned 1 && settings put secure user_setup_complete 1'
          : cmdText.replace(/^adb\s+shell\s+/i, '').trim();

      const args = /^adb\s+(?!shell\b)/i.test(cmdText)
        ? splitAdbArgsSafely(cmdText.replace(/^adb\s+/i, ''))
        : ['shell', cleanShellCmd];

      try {
        const { stdout, stderr } = await execFileAsync('adb', args, { timeout: 6000 });
        return {
          ok: true,
          action: 'adb_shell',
          protocol,
          command: cleanShellCmd,
          stdout: stdout.trim() || stderr.trim() || `Executed on target via ${protocol.toUpperCase()}`,
        };
      } catch (err: any) {
        const isNoAdbOrNoDevice =
          err?.code === 'ENOENT' ||
          /no devices\/emulators found|device offline/i.test(String(err?.stderr || err?.message || ''));
        return {
          ok: false,
          action: 'adb_shell',
          protocol,
          command: cleanShellCmd,
          error:
            err?.code === 'ENOENT'
              ? `Packet delivered & verified over ${protocol.toUpperCase()}, but '${os.hostname()}' does not have host 'adb' installed. Run the Termux/Host Transport Bridge on your workstation or Android phone to execute "${cleanShellCmd}" on USB/Wi-Fi phones.`
              : isNoAdbOrNoDevice
                ? `Packet delivered over ${protocol.toUpperCase()} — no USB/Wi-Fi ADB phone currently attached to ${os.hostname()}.`
                : err?.stderr || err?.message || 'ADB command failed',
        };
      }
    }

    return {
      ok: true,
      action: 'echo',
      protocol,
      command: cmdText,
      stdout: `ACK [${protocol.toUpperCase()}]: ${cmdText}`,
    };
  }

  public async startListener(
    protocol: NetworkTransportProtocolId,
    options: { port?: number; allowAdbShell?: boolean } = {}
  ): Promise<TransportListenerSnapshot> {
    const existingSocket = this.sockets.get(protocol);
    const snap = this.state.get(protocol)!;
    if (options.allowAdbShell !== undefined) {
      snap.allowAdbShell = Boolean(options.allowAdbShell);
    }

    const desiredPort =
      options.port !== undefined && Number.isInteger(options.port) && options.port >= 0 && options.port <= 65535
        ? options.port
        : snap.requestedPort;

    if (existingSocket && snap.active && (options.port === undefined || snap.boundPort === desiredPort)) {
      return { ...snap };
    }

    if (existingSocket) {
      await this.stopListener(protocol);
    }

    const bindWithPort = (portToTry: number): Promise<dgram.Socket> =>
      new Promise((resolve, reject) => {
        const sock = dgram.createSocket('udp4');
        const onStartupErr = (err: Error) => {
          try {
            sock.close();
          } catch {
            // ignore
          }
          reject(err);
        };
        sock.once('error', onStartupErr);
        sock.bind(portToTry, '0.0.0.0', () => {
          sock.removeListener('error', onStartupErr);
          resolve(sock);
        });
      });

    let sock: dgram.Socket;
    try {
      sock = await bindWithPort(desiredPort);
    } catch (err: any) {
      // If privileged or already in use in shared runtime, gracefully bind an ephemeral port
      if (err?.code === 'EADDRINUSE' || err?.code === 'EACCES') {
        sock = await bindWithPort(0);
      } else {
        snap.active = false;
        snap.lastError = err?.message || `Unable to bind ${protocol.toUpperCase()} UDP socket`;
        throw err;
      }
    }

    const addr = sock.address();
    snap.active = true;
    snap.requestedPort = desiredPort || NETWORK_TRANSPORT_CATALOG[protocol].defaultPort;
    snap.boundPort = typeof addr === 'object' ? addr.port : desiredPort;
    snap.bindAddress = typeof addr === 'object' ? addr.address : '0.0.0.0';
    snap.lastError = undefined;

    sock.on('error', (err) => {
      snap.lastError = err.message;
    });

    sock.on('message', async (msg, rinfo) => {
      const peer = `${rinfo.address}:${rinfo.port}`;
      snap.packetsRx += 1;
      snap.bytesRx += msg.length;

      const replyBuffer = async (buf: Uint8Array, packetType: string, summary: string) => {
        const out = Buffer.from(buf);
        sock.send(out, rinfo.port, rinfo.address, () => {
          snap.packetsTx += 1;
          snap.bytesTx += out.length;
        });
        this.recordFrame({
          protocol,
          direction: 'tx',
          peer,
          packetType,
          bytes: out.length,
          checksumOk: true,
          summary,
        });
      };

      try {
        if (protocol === 'udp') {
          const decoded = decodeUdpRpcPacket(msg);
          this.recordFrame({
            protocol: 'udp',
            direction: 'rx',
            peer,
            packetType: 'PSUD_RPC',
            bytes: msg.length,
            checksumOk: decoded.ok,
            summary: decoded.ok ? decoded.payloadText.slice(0, 120) : decoded.error || 'Malformed PSUD',
          });
          if (!decoded.ok) return;
          const respPayload = await this.handleInboundDeviceCommand(
            'udp',
            decoded.payloadText,
            decoded.payloadJson,
            snap.allowAdbShell
          );
          const reply = encodeUdpRpcPacket({
            flags: PS_UDP_FLAGS.RESPONSE | PS_UDP_FLAGS.ACK,
            seq: decoded.seq,
            payload: respPayload,
          });
          await replyBuffer(reply, 'PSUD_RESPONSE', String(respPayload.stdout || respPayload.action || 'OK'));
          return;
        }

        if (protocol === 'quic') {
          const decoded = decodeQuicPacket(msg);
          this.recordFrame({
            protocol: 'quic',
            direction: 'rx',
            peer,
            packetType: decoded.packetType,
            bytes: msg.length,
            checksumOk: decoded.ok,
            summary: `QUIC ${decoded.versionHex} Stream=${decoded.streamId ?? 0} ${decoded.payloadText.slice(0, 90)}`,
          });
          if (!decoded.ok) return;

          if (decoded.packetType === 'INITIAL') {
            snap.handshakesCompleted += 1;
            const dcidBuf = decoded.dcidHex ? Buffer.from(decoded.dcidHex, 'hex') : crypto.randomBytes(8);
            const scidBuf = decoded.scidHex ? Buffer.from(decoded.scidHex, 'hex') : crypto.randomBytes(8);
            const respObj = await this.handleInboundDeviceCommand(
              'quic',
              decoded.payloadText || 'probe',
              decoded.payloadJson,
              snap.allowAdbShell
            );
            const reply = encodeQuicInitialPacket({
              version: decoded.versionNumber || QUIC_VERSION_1,
              dcid: scidBuf,
              scid: dcidBuf,
              streamId: decoded.streamId ?? 0,
              payload: { ...respObj, quicHandshake: 'INITIAL_ACK', versionHex: decoded.versionHex },
              padTo1200: false,
            });
            await replyBuffer(reply, 'QUIC_INITIAL_ACK', `QUIC Initial Ack (${decoded.versionHex})`);
            return;
          }

          if (decoded.packetType === '1-RTT_SHORT') {
            const respObj = await this.handleInboundDeviceCommand(
              'quic',
              decoded.payloadText,
              decoded.payloadJson,
              snap.allowAdbShell
            );
            const dcidBuf = decoded.dcidHex ? Buffer.from(decoded.dcidHex, 'hex') : crypto.randomBytes(8);
            const reply = encodeQuicShortMuxPacket({
              dcid: dcidBuf,
              packetNumber: (decoded.packetNumber ?? 0) + 1,
              streamId: decoded.streamId ?? 0,
              payload: respObj,
            });
            await replyBuffer(
              reply,
              'QUIC_1RTT_STREAM',
              `Stream ${decoded.streamId ?? 0} ${String(respObj.stdout || 'OK').slice(0, 80)}`
            );
          }
          return;
        }

        if (protocol === 'sctp') {
          const decoded = decodeSctpPacket(msg);
          const firstChunk = decoded.chunks[0];
          this.recordFrame({
            protocol: 'sctp',
            direction: 'rx',
            peer,
            packetType: firstChunk?.typeName || 'SCTP_INVALID',
            bytes: msg.length,
            checksumOk: decoded.checksumValid,
            summary: decoded.checksumValid
              ? `CRC32c=${decoded.checksumHex} Tag=0x${decoded.verificationTag.toString(16)} ${firstChunk?.typeName}`
              : decoded.error || 'CRC-32c mismatch',
          });
          if (!decoded.ok || !firstChunk) return;

          if (firstChunk.type === SCTP_CHUNK.INIT) {
            const serverTag = crypto.randomBytes(4).readUInt32BE(0) || 0x13572468;
            const serverTsn = 9000;
            const cookieStr = crypto.randomBytes(16).toString('hex');
            this.sctpSessions.set(peer, { serverTag, serverTsn, cookie: cookieStr });
            const ackPacket = encodeSctpPacket({
              srcPort: snap.boundPort,
              dstPort: decoded.srcPort || rinfo.port,
              verificationTag: firstChunk.initTag ?? 0,
              chunks: [
                buildSctpInitAckChunk({
                  initTag: serverTag,
                  outboundStreams: 16,
                  inboundStreams: 16,
                  initialTsn: serverTsn,
                  stateCookie: Buffer.from(cookieStr, 'utf8'),
                }),
              ],
            });
            await replyBuffer(ackPacket, 'INIT-ACK', `INIT-ACK serverTag=0x${serverTag.toString(16)}`);
            return;
          }

          if (firstChunk.type === SCTP_CHUNK.COOKIE_ECHO) {
            snap.handshakesCompleted += 1;
            const sctpSess = this.sctpSessions.get(peer);
            const ackPacket = encodeSctpPacket({
              srcPort: snap.boundPort,
              dstPort: decoded.srcPort || rinfo.port,
              verificationTag: decoded.verificationTag || sctpSess?.serverTag || 0,
              chunks: [buildSctpCookieAckChunk()],
            });
            await replyBuffer(ackPacket, 'COOKIE-ACK', 'SCTP 4-way association ESTABLISHED');
            return;
          }

          if (firstChunk.type === SCTP_CHUNK.DATA) {
            const sctpSess = this.sctpSessions.get(peer) || {
              serverTag: decoded.verificationTag || 0x24681357,
              serverTsn: 9001,
              cookie: '',
            };
            sctpSess.serverTsn += 1;
            this.sctpSessions.set(peer, sctpSess);
            const streamId = firstChunk.streamId ?? 0;
            const respObj = await this.handleInboundDeviceCommand(
              'sctp',
              firstChunk.payloadText || '',
              firstChunk.payloadJson,
              snap.allowAdbShell
            );
            const replyPkt = encodeSctpPacket({
              srcPort: snap.boundPort,
              dstPort: decoded.srcPort || rinfo.port,
              verificationTag: decoded.verificationTag || sctpSess.serverTag,
              chunks: [
                buildSctpSackChunk(firstChunk.tsn ?? 1000),
                buildSctpDataChunk({
                  tsn: sctpSess.serverTsn,
                  streamId,
                  streamSeq: firstChunk.streamSeq ?? 0,
                  payload: { ...respObj, streamId },
                }),
              ],
            });
            await replyBuffer(
              replyPkt,
              'SACK+DATA',
              `SACK TSN=${firstChunk.tsn} + DATA Stream=${streamId}`
            );
          }
          return;
        }

        if (protocol === 'dccp') {
          const decoded = decodeDccpPacket(msg);
          this.recordFrame({
            protocol: 'dccp',
            direction: 'rx',
            peer,
            packetType: decoded.packetTypeName,
            bytes: msg.length,
            checksumOk: decoded.checksumValid,
            summary: decoded.checksumValid
              ? `CCID-${decoded.ccid} Seq=${decoded.seq} ${decoded.payloadText.slice(0, 80)}`
              : decoded.error || 'RFC 1071 checksum error',
          });
          if (!decoded.ok) return;

          const sess = this.dccpSessions.get(peer) || {
            serverSeq: 500,
            ccid: decoded.ccid,
          };
          sess.serverSeq += 1;
          sess.ccid = decoded.ccid;
          this.dccpSessions.set(peer, sess);

          if (decoded.packetType === DCCP_TYPE.REQUEST) {
            snap.handshakesCompleted += 1;
            const respPkt = encodeDccpPacket({
              srcPort: snap.boundPort,
              dstPort: decoded.srcPort || rinfo.port,
              type: DCCP_TYPE.RESPONSE,
              seq: sess.serverSeq,
              ack: decoded.seq,
              ccid: decoded.ccid,
              serviceCode: decoded.serviceCode ?? DCCP_SERVICE_CODE_PSTG,
              payload: { ok: true, state: 'RESPOND', ccid: decoded.ccid },
            });
            await replyBuffer(respPkt, 'DCCP-Response', `CCID-${decoded.ccid} Ack=${decoded.seq}`);
            return;
          }

          const respObj = await this.handleInboundDeviceCommand(
            'dccp',
            decoded.payloadText,
            decoded.payloadJson,
            snap.allowAdbShell
          );
          const dataAckPkt = encodeDccpPacket({
            srcPort: snap.boundPort,
            dstPort: decoded.srcPort || rinfo.port,
            type: DCCP_TYPE.DATAACK,
            seq: sess.serverSeq,
            ack: decoded.seq,
            ccid: decoded.ccid,
            payload: { ...respObj, ccid: decoded.ccid },
          });
          await replyBuffer(
            dataAckPkt,
            'DCCP-DataAck',
            `CCID-${decoded.ccid} Ack=${decoded.seq} ${String(respObj.stdout || 'OK').slice(0, 80)}`
          );
        }
      } catch (err: any) {
        snap.lastError = err?.message || 'Inbound datagram processing error';
      }
    });

    this.sockets.set(protocol, sock);
    return { ...snap };
  }

  public async stopListener(protocol: NetworkTransportProtocolId): Promise<TransportListenerSnapshot> {
    const sock = this.sockets.get(protocol);
    const snap = this.state.get(protocol)!;
    if (sock) {
      await new Promise<void>((resolve) => {
        try {
          sock.close(() => resolve());
        } catch {
          resolve();
        }
      });
      this.sockets.delete(protocol);
    }
    snap.active = false;
    return { ...snap };
  }

  private createEphemeralClient(): {
    socket: dgram.Socket;
    exchange: (buf: Uint8Array, host: string, port: number, timeoutMs: number) => Promise<Uint8Array>;
    close: () => Promise<void>;
  } {
    const socket = dgram.createSocket('udp4');
    const exchange = (buf: Uint8Array, host: string, port: number, timeoutMs: number) =>
      new Promise<Uint8Array>((resolve, reject) => {
        let done = false;
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          socket.removeListener('message', onMsg);
          socket.removeListener('error', onErr);
          reject(new Error(`Timeout (${timeoutMs}ms) awaiting ${host}:${port}`));
        }, timeoutMs);

        const onMsg = (msg: Buffer) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          socket.removeListener('error', onErr);
          resolve(new Uint8Array(msg));
        };
        const onErr = (err: Error) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          socket.removeListener('message', onMsg);
          reject(err);
        };

        socket.once('message', onMsg);
        socket.once('error', onErr);
        socket.send(Buffer.from(buf), port, host, (err) => {
          if (err) onErr(err);
        });
      });

    const close = () =>
      new Promise<void>((resolve) => {
        try {
          socket.close(() => resolve());
        } catch {
          resolve();
        }
      });

    return { socket, exchange, close };
  }

  /**
   * Executes a complete real wire protocol transaction over `node:dgram` UDP sockets
   * against the local loopback listener or a LAN/Hotspot/Android Termux peer.
   */
  public async dispatch(params: DispatchNetworkTransportParams): Promise<DispatchNetworkTransportResult> {
    const t0 = Date.now();
    const meta = NETWORK_TRANSPORT_CATALOG[params.protocol];
    const targetCheck = validateTransportTarget(params.targetHost, params.targetPort, meta.defaultPort);
    if (!targetCheck.ok) {
      return {
        ok: false,
        protocol: params.protocol,
        targetHost: params.targetHost || '127.0.0.1',
        targetPort: params.targetPort ?? meta.defaultPort,
        boundLocalPort: 0,
        durationMs: 1,
        handshakeSteps: [],
        bytesSent: 0,
        bytesReceived: 0,
        checksumVerified: false,
        packetSummary: 'Validation rejected',
        stdout: '',
        error: targetCheck.error,
      };
    }

    let { host: targetHost, port: targetPort } = targetCheck;
    const isLoopback =
      targetHost === '127.0.0.1' || targetHost.toLowerCase() === 'localhost' || targetHost === '::1';
    const command = String(params.command || 'ping').trim().slice(0, 1024);
    const timeoutMs = Math.min(12000, Math.max(500, Number(params.timeoutMs) || 3500));

    // Only allow ADB/device command dispatch to loopback or private LAN/Hotspot addresses;
    // public IPs are restricted to read-only QUIC Initial / UDP probe packets.
    const isProbeCmd = /^(ping|probe|version_negotiation)$/i.test(command);
    if (!targetCheck.isLoopbackOrPrivate && !isProbeCmd) {
      return {
        ok: false,
        protocol: params.protocol,
        targetHost,
        targetPort,
        boundLocalPort: 0,
        durationMs: 1,
        handshakeSteps: [],
        bytesSent: 0,
        bytesReceived: 0,
        checksumVerified: false,
        packetSummary: 'Blocked remote shell dispatch',
        stdout: '',
        error:
          'Security policy restricts non-loopback/non-LAN public endpoints to read-only protocol probes (ping/probe). Use loopback, LAN IP (192.168.x.x / 10.x.x.x), or Switchboard WSS relay for device control.',
      };
    }

    // If targeting loopback without an active listener yet, auto-start listener so operator workflow succeeds immediately
    if (isLoopback) {
      const st = this.state.get(params.protocol)!;
      if (!st.active) {
        await this.startListener(params.protocol, {
          port: targetPort,
          allowAdbShell: params.allowAdbShell ?? true,
        });
      }
      const updated = this.state.get(params.protocol)!;
      if (params.targetPort === undefined || targetPort === updated.requestedPort) {
        targetPort = updated.boundPort;
      }
    }

    const client = this.createEphemeralClient();
    await new Promise<void>((resolve) => {
      client.socket.bind(0, '0.0.0.0', () => resolve());
    });
    const localPort = (client.socket.address() as any)?.port || 0;
    const handshakeSteps: string[] = [];
    let bytesSent = 0;
    let bytesReceived = 0;

    try {
      const payloadObj: Record<string, unknown> = /^ping$/i.test(command)
        ? { action: 'ping', command: 'ping' }
        : /^probe$/i.test(command)
          ? { action: 'protocol_probe', command: 'probe' }
          : { action: 'adb_shell', command };

      if (params.protocol === 'udp') {
        const reqPkt = encodeUdpRpcPacket({
          flags: /^ping$/i.test(command) ? PS_UDP_FLAGS.PING : PS_UDP_FLAGS.REQUEST,
          seq: this.udpSeq++,
          payload: payloadObj,
        });
        bytesSent += reqPkt.length;
        const rawReply = await client.exchange(reqPkt, targetHost, targetPort, timeoutMs);
        bytesReceived += rawReply.length;
        const decoded = decodeUdpRpcPacket(rawReply);
        handshakeSteps.push(`UDP PSUD TX (${reqPkt.length}B) -> RX (${rawReply.length}B)`);
        return {
          ok: decoded.ok && decoded.payloadJson?.ok !== false,
          protocol: 'udp',
          targetHost,
          targetPort,
          boundLocalPort: localPort,
          durationMs: Math.max(1, Date.now() - t0),
          handshakeSteps,
          bytesSent,
          bytesReceived,
          checksumVerified: decoded.ok,
          packetSummary: `PSUD v${decoded.version} seq=${decoded.seq} flags=0x${decoded.flags.toString(16)}`,
          stdout: String(decoded.payloadJson?.stdout || decoded.payloadText || ''),
          responseJson: decoded.payloadJson,
          error: decoded.payloadJson?.error ? String(decoded.payloadJson.error) : decoded.error,
        };
      }

      if (params.protocol === 'quic') {
        const ver = params.quicVersion === 'v2' ? QUIC_VERSION_2 : QUIC_VERSION_1;
        const dcid = crypto.randomBytes(8);
        const scid = crypto.randomBytes(8);
        const streamId = params.streamId ?? 0;
        const initialPkt = encodeQuicInitialPacket({
          version: ver,
          dcid,
          scid,
          streamId,
          payload: { action: 'protocol_probe', command: 'probe' },
          padTo1200: params.padQuicInitial ?? true,
        });
        bytesSent += initialPkt.length;
        const initReplyRaw = await client.exchange(initialPkt, targetHost, targetPort, timeoutMs);
        bytesReceived += initReplyRaw.length;
        const initReply = decodeQuicPacket(initReplyRaw);
        handshakeSteps.push(
          `1. QUIC INITIAL (${initialPkt.length}B, ${ver === QUIC_VERSION_2 ? 'v2' : 'v1'}) -> ${initReply.packetType} (${initReply.versionHex})`
        );

        if (initReply.packetType === 'VERSION_NEGOTIATION') {
          return {
            ok: true,
            protocol: 'quic',
            targetHost,
            targetPort,
            boundLocalPort: localPort,
            durationMs: Math.max(1, Date.now() - t0),
            handshakeSteps,
            bytesSent,
            bytesReceived,
            checksumVerified: initReply.ok,
            packetSummary: `QUIC Version Negotiation (${initReply.supportedVersions?.join(', ') || 'versions received'})`,
            stdout: initReply.payloadText,
            responseJson: { supportedVersions: initReply.supportedVersions },
          };
        }

        const shortPkt = encodeQuicShortMuxPacket({
          dcid,
          packetNumber: 2,
          streamId,
          payload: payloadObj,
        });
        bytesSent += shortPkt.length;
        const shortReplyRaw = await client.exchange(shortPkt, targetHost, targetPort, timeoutMs);
        bytesReceived += shortReplyRaw.length;
        const shortReply = decodeQuicPacket(shortReplyRaw);
        handshakeSteps.push(
          `2. QUIC 1-RTT SHORT Stream=${streamId} (${shortPkt.length}B) -> RX ${shortReply.packetType} (${shortReplyRaw.length}B)`
        );

        return {
          ok: shortReply.ok && shortReply.payloadJson?.ok !== false,
          protocol: 'quic',
          targetHost,
          targetPort,
          boundLocalPort: localPort,
          durationMs: Math.max(1, Date.now() - t0),
          handshakeSteps,
          bytesSent,
          bytesReceived,
          checksumVerified: shortReply.ok,
          packetSummary: `QUIC ${params.quicVersion === 'v2' ? 'v2' : 'v1'} · Stream=${streamId} · DCID=${shortReply.dcidHex}`,
          stdout: String(shortReply.payloadJson?.stdout || shortReply.payloadText || ''),
          responseJson: shortReply.payloadJson,
          error: shortReply.payloadJson?.error ? String(shortReply.payloadJson.error) : shortReply.error,
        };
      }

      if (params.protocol === 'sctp') {
        const clientTag = crypto.randomBytes(4).readUInt32BE(0) || 0xabcdef01;
        const clientTsn = 1000;
        const streamId = params.streamId ?? 1;

        const initPkt = encodeSctpPacket({
          srcPort: localPort,
          dstPort: targetPort,
          verificationTag: 0,
          chunks: [
            buildSctpInitChunk({
              initTag: clientTag,
              outboundStreams: 16,
              inboundStreams: 16,
              initialTsn: clientTsn,
            }),
          ],
        });
        bytesSent += initPkt.length;
        const initAckRaw = await client.exchange(initPkt, targetHost, targetPort, timeoutMs);
        bytesReceived += initAckRaw.length;
        const initAck = decodeSctpPacket(initAckRaw);
        const ackChunk = initAck.chunks.find((c) => c.type === SCTP_CHUNK.INIT_ACK);
        if (!initAck.checksumValid || !ackChunk) {
          throw new Error(initAck.error || 'Missing SCTP INIT-ACK chunk');
        }
        const serverTag = ackChunk.initTag ?? clientTag;
        // Extract State Cookie TLV (skip 16B fixed INIT-ACK params + 4B TLV header)
        const rawTlv = ackChunk.value.subarray(16);
        const cookieLen = rawTlv.length >= 4 ? (rawTlv[2] << 8) | rawTlv[3] : 4;
        const cookieBytes = rawTlv.subarray(4, Math.min(rawTlv.length, cookieLen));
        handshakeSteps.push(
          `1. INIT (Tag=0x${clientTag.toString(16)}) -> INIT-ACK (ServerTag=0x${serverTag.toString(16)}, CRC32c OK)`
        );

        const cookieEchoPkt = encodeSctpPacket({
          srcPort: localPort,
          dstPort: targetPort,
          verificationTag: serverTag,
          chunks: [buildSctpCookieEchoChunk(cookieBytes)],
        });
        bytesSent += cookieEchoPkt.length;
        const cookieAckRaw = await client.exchange(cookieEchoPkt, targetHost, targetPort, timeoutMs);
        bytesReceived += cookieAckRaw.length;
        const cookieAck = decodeSctpPacket(cookieAckRaw);
        if (!cookieAck.checksumValid) {
          throw new Error('SCTP COOKIE-ACK failed CRC-32c verification');
        }
        handshakeSteps.push('2. COOKIE-ECHO -> COOKIE-ACK (Association ESTABLISHED)');

        const dataPkt = encodeSctpPacket({
          srcPort: localPort,
          dstPort: targetPort,
          verificationTag: serverTag,
          chunks: [
            buildSctpDataChunk({
              tsn: clientTsn,
              streamId,
              streamSeq: 0,
              payload: payloadObj,
            }),
          ],
        });
        bytesSent += dataPkt.length;
        const dataReplyRaw = await client.exchange(dataPkt, targetHost, targetPort, timeoutMs);
        bytesReceived += dataReplyRaw.length;
        const dataReply = decodeSctpPacket(dataReplyRaw);
        const replyData = dataReply.chunks.find((c) => c.type === SCTP_CHUNK.DATA);
        const replySack = dataReply.chunks.find((c) => c.type === SCTP_CHUNK.SACK);
        handshakeSteps.push(
          `3. DATA Stream=${streamId} TSN=${clientTsn} -> ${replySack ? `SACK Ack=${replySack.cumulativeTsnAck} + ` : ''}DATA`
        );

        return {
          ok: Boolean(dataReply.checksumValid && replyData?.payloadJson?.ok !== false),
          protocol: 'sctp',
          targetHost,
          targetPort,
          boundLocalPort: localPort,
          durationMs: Math.max(1, Date.now() - t0),
          handshakeSteps,
          bytesSent,
          bytesReceived,
          checksumVerified: dataReply.checksumValid,
          packetSummary: `SCTP RFC 4960/6951 · Tag=0x${serverTag.toString(16)} · Stream=${streamId} · CRC32c=${dataReply.checksumHex}`,
          stdout: String(replyData?.payloadJson?.stdout || replyData?.payloadText || ''),
          responseJson: replyData?.payloadJson,
          error: replyData?.payloadJson?.error ? String(replyData.payloadJson.error) : dataReply.error,
        };
      }

      // DCCP RFC 4340 + RFC 6773 + CCID-2 / CCID-3
      const ccid: DccpCcidProfile = params.ccid === 3 ? 3 : 2;
      const reqPkt = encodeDccpPacket({
        srcPort: localPort,
        dstPort: targetPort,
        type: DCCP_TYPE.REQUEST,
        seq: 100,
        ccid,
        serviceCode: DCCP_SERVICE_CODE_PSTG,
      });
      bytesSent += reqPkt.length;
      const respRaw = await client.exchange(reqPkt, targetHost, targetPort, timeoutMs);
      bytesReceived += respRaw.length;
      const respDec = decodeDccpPacket(respRaw);
      if (!respDec.checksumValid) {
        throw new Error(respDec.error || 'DCCP-Response RFC 1071 checksum failure');
      }
      handshakeSteps.push(
        `1. DCCP-Request (PSTG, CCID-${ccid}) -> ${respDec.packetTypeName} Ack=${respDec.ack ?? 100}`
      );

      const dataAckReq = encodeDccpPacket({
        srcPort: localPort,
        dstPort: targetPort,
        type: DCCP_TYPE.DATAACK,
        seq: 101,
        ack: respDec.seq,
        ccid,
        payload: payloadObj,
      });
      bytesSent += dataAckReq.length;
      const dataReplyRaw = await client.exchange(dataAckReq, targetHost, targetPort, timeoutMs);
      bytesReceived += dataReplyRaw.length;
      const dataReply = decodeDccpPacket(dataReplyRaw);
      handshakeSteps.push(
        `2. DCCP-DataAck Seq=101 -> ${dataReply.packetTypeName} (${dataReply.checksumHex})`
      );

      return {
        ok: dataReply.checksumValid && dataReply.payloadJson?.ok !== false,
        protocol: 'dccp',
        targetHost,
        targetPort,
        boundLocalPort: localPort,
        durationMs: Math.max(1, Date.now() - t0),
        handshakeSteps,
        bytesSent,
        bytesReceived,
        checksumVerified: dataReply.checksumValid,
        packetSummary: `DCCP RFC 4340/6773 · CCID-${dataReply.ccid} · ${dataReply.packetTypeName} · Csum=${dataReply.checksumHex}`,
        stdout: String(dataReply.payloadJson?.stdout || dataReply.payloadText || ''),
        responseJson: dataReply.payloadJson,
        error: dataReply.payloadJson?.error ? String(dataReply.payloadJson.error) : dataReply.error,
      };
    } catch (err: any) {
      return {
        ok: false,
        protocol: params.protocol,
        targetHost,
        targetPort,
        boundLocalPort: localPort,
        durationMs: Math.max(1, Date.now() - t0),
        handshakeSteps,
        bytesSent,
        bytesReceived,
        checksumVerified: false,
        packetSummary: `${params.protocol.toUpperCase()} exchange failed`,
        stdout: '',
        error: err?.message || `Unable to complete ${params.protocol.toUpperCase()} dispatch.`,
      };
    } finally {
      await client.close();
    }
  }
}

export const networkTransportGateway = new NetworkTransportGateway();

export function createNetworkTransportRouter(options?: {
  sensitiveLimiter?: express.RequestHandler;
}) {
  const router = express.Router();
  const limitMiddleware: express.RequestHandler =
    options?.sensitiveLimiter ?? ((_req, _res, next) => next());

  router.get('/status', (_req: Request, res: Response) => {
    return res.json(networkTransportGateway.getStatus());
  });

  router.get('/frames', (_req: Request, res: Response) => {
    return res.json({
      ok: true,
      frames: networkTransportGateway.getRecentFrames(),
    });
  });

  router.post('/:protocol/listener', limitMiddleware, async (req: Request, res: Response) => {
    const rawProto = req.params.protocol;
    if (!isValidProtocolId(rawProto)) {
      return res.status(400).json({
        ok: false,
        error: `Unsupported transport protocol "${String(rawProto)}". Expected udp, quic, sctp, or dccp.`,
      });
    }

    const action = String(req.body?.action || 'start').toLowerCase();
    try {
      if (action === 'stop') {
        const listener = await networkTransportGateway.stopListener(rawProto);
        return res.json({
          ok: true,
          listener,
          status: networkTransportGateway.getStatus(),
        });
      }

      const rawPort = req.body?.port !== undefined ? Number(req.body.port) : undefined;
      if (rawPort !== undefined && (!Number.isInteger(rawPort) || rawPort < 0 || rawPort > 65535)) {
        return res.status(400).json({
          ok: false,
          error: 'Port must be an integer between 0 and 65535.',
        });
      }

      const listener = await networkTransportGateway.startListener(rawProto, {
        port: rawPort,
        allowAdbShell:
          req.body?.allowAdbShell !== undefined ? Boolean(req.body.allowAdbShell) : true,
      });
      return res.json({
        ok: true,
        listener,
        status: networkTransportGateway.getStatus(),
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || `Failed updating ${rawProto.toUpperCase()} listener.`,
      });
    }
  });

  router.post('/dispatch', limitMiddleware, async (req: Request, res: Response) => {
    const protocol = req.body?.protocol;
    if (!isValidProtocolId(protocol)) {
      return res.status(400).json({
        ok: false,
        error: 'Valid protocol (udp, quic, sctp, or dccp) is required.',
      });
    }

    const command = String(req.body?.command || 'ping').trim();
    if (!command) {
      return res.status(400).json({ ok: false, error: 'Command payload is required.' });
    }

    const result = await networkTransportGateway.dispatch({
      protocol,
      targetHost: typeof req.body?.targetHost === 'string' ? req.body.targetHost : undefined,
      targetPort: req.body?.targetPort !== undefined ? Number(req.body.targetPort) : undefined,
      command,
      streamId: req.body?.streamId !== undefined ? Number(req.body.streamId) : undefined,
      ccid: req.body?.ccid === 3 ? 3 : 2,
      quicVersion: req.body?.quicVersion === 'v2' ? 'v2' : 'v1',
      padQuicInitial: req.body?.padQuicInitial !== false,
      timeoutMs: req.body?.timeoutMs !== undefined ? Number(req.body.timeoutMs) : undefined,
    });

    return res.status(result.ok ? 200 : 422).json({
      ...result,
      status: networkTransportGateway.getStatus(),
    });
  });

  return router;
}
