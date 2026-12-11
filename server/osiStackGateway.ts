/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Server OSI 7-Layer Stack Inspection & Live Probe Gateway (/api/osi/*)
 *
 * Security hardening:
 *   - DNS & TLS probes validate hostnames & resolved IPs against loopback, private,
 *     link-local, and cloud metadata ranges before dialing external TLS sockets.
 *   - TLS inspector uses verified certificate chains (`rejectUnauthorized: true`).
 *   - All `/api/osi/*` mutation/probe endpoints sit behind strictSensitiveLimiter.
 */

import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import dns from 'node:dns/promises';
import tls from 'node:tls';
import express, { type Request, type Response } from 'express';
import { networkTransportGateway } from './networkTransportGateway';
import {
  decapsulateOsiFrame,
  encapsulateOsiStack,
  OSI_LAYER_CATALOG,
  type OsiL4Choice,
  type OsiL6Mode,
  type OsiL7AppKind,
  type PhysicalMediumKind,
} from '../src/utils/osiLayerStack';

export interface OsiArpNeighbor {
  ipAddress: string;
  hwType: string;
  flags: string;
  macAddress: string;
  device: string;
}

export interface OsiKernelRoute {
  iface: string;
  destination: string;
  gateway: string;
  mask: string;
  flagsHex: string;
  metric: number;
}

export interface OsiNetworkInterfaceEntry {
  name: string;
  mac: string;
  family: string;
  address: string;
  netmask: string;
  cidr: string | null;
  internal: boolean;
}

function hexLeToIpv4(hexStr: string): string {
  if (!/^[0-9a-fA-F]{8}$/.test(hexStr)) return hexStr;
  const bytes = [
    parseInt(hexStr.slice(6, 8), 16),
    parseInt(hexStr.slice(4, 6), 16),
    parseInt(hexStr.slice(2, 4), 16),
    parseInt(hexStr.slice(0, 2), 16),
  ];
  return bytes.join('.');
}

function isRestrictedIpAddress(ip: string): boolean {
  const lower = ip.trim().toLowerCase();
  if (!lower) return true;
  if (lower === '::' || lower === '::1' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
    return true;
  }
  const v4 = lower.startsWith('::ffff:') ? lower.slice(7) : lower;
  if (!net.isIPv4(v4)) {
    // Non-IPv4 non-global or unhandled format -> treat conservatively as restricted if starts with invalid prefix
    return net.isIPv6(lower) ? lower.startsWith('::') : true;
  }
  const [a, b] = v4.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

/**
 * Strictly validates an outbound probe hostname against private/loopback/metadata SSRF ranges.
 */
export async function validatePublicProbeHost(
  rawHost: string,
  port = 443
): Promise<
  | { ok: true; hostname: string; resolvedIp: string; family: 4 | 6; port: number }
  | { ok: false; error: string }
> {
  const hostname = String(rawHost || '').trim().toLowerCase();
  if (
    !hostname ||
    hostname.length > 253 ||
    /[\s/\\?#@:]/.test(hostname) ||
    hostname === 'localhost' ||
    hostname === 'metadata.google.internal' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return {
      ok: false,
      error: `Hostname "${hostname || '(empty)'}" is restricted or invalid for external probes.`,
    };
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: `Invalid TCP port (${String(port)}).` };
  }

  if (net.isIP(hostname)) {
    if (isRestrictedIpAddress(hostname)) {
      return { ok: false, error: `Direct probes to loopback/private/metadata IP (${hostname}) are blocked.` };
    }
    return {
      ok: true,
      hostname,
      resolvedIp: hostname,
      family: net.isIPv6(hostname) ? 6 : 4,
      port,
    };
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records || records.length === 0) {
      return { ok: false, error: `DNS returned no records for ${hostname}.` };
    }
    for (const rec of records) {
      if (isRestrictedIpAddress(rec.address)) {
        return {
          ok: false,
          error: `Resolved IP (${rec.address}) for ${hostname} falls in a restricted network range.`,
        };
      }
    }
    const primary = records[0];
    return {
      ok: true,
      hostname,
      resolvedIp: primary.address,
      family: primary.family === 6 ? 6 : 4,
      port,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || `DNS resolution failed for ${hostname}` };
  }
}

export function readLinuxArpTable(): OsiArpNeighbor[] {
  try {
    if (!fs.existsSync('/proc/net/arp')) return [];
    const lines = fs.readFileSync('/proc/net/arp', 'utf8').trim().split(/\r?\n/);
    if (lines.length <= 1) return [];
    const out: OsiArpNeighbor[] = [];
    for (const line of lines.slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length >= 6) {
        out.push({
          ipAddress: cols[0],
          hwType: cols[1],
          flags: cols[2],
          macAddress: cols[3],
          device: cols[5],
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function readLinuxRoutingTable(): OsiKernelRoute[] {
  try {
    if (!fs.existsSync('/proc/net/route')) return [];
    const lines = fs.readFileSync('/proc/net/route', 'utf8').trim().split(/\r?\n/);
    if (lines.length <= 1) return [];
    const out: OsiKernelRoute[] = [];
    for (const line of lines.slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length >= 8) {
        out.push({
          iface: cols[0],
          destination: hexLeToIpv4(cols[1]),
          gateway: hexLeToIpv4(cols[2]),
          flagsHex: `0x${cols[3]}`,
          metric: Number(cols[6]) || 0,
          mask: hexLeToIpv4(cols[7]),
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function collectOsiRuntimeInspection() {
  const ifacesRaw = os.networkInterfaces();
  const interfaces: OsiNetworkInterfaceEntry[] = [];
  for (const [name, addrs] of Object.entries(ifacesRaw)) {
    if (!addrs) continue;
    for (const info of addrs) {
      interfaces.push({
        name,
        mac: info.mac,
        family: info.family,
        address: info.address,
        netmask: info.netmask,
        cidr: info.cidr ?? null,
        internal: info.internal,
      });
    }
  }

  const arpNeighbors = readLinuxArpTable();
  const routes = readLinuxRoutingTable();
  const transportStatus = networkTransportGateway.getStatus();
  const tlsCipherCount = tls.getCiphers().length;

  return {
    ok: true,
    timestampIso: new Date().toISOString(),
    hostname: os.hostname(),
    platform: `${os.platform()} ${os.release()} (${os.arch()})`,
    catalog: OSI_LAYER_CATALOG,
    layers: {
      l1_physical: {
        interfaceCount: Object.keys(ifacesRaw).length,
        physicalNics: Object.keys(ifacesRaw),
        rawPacketSocketAvailable: false,
        note: 'Browser manages USB-C/UART/HID/Acoustic hardware directly; server enumerates host network link interfaces.',
      },
      l2_datalink: {
        macAddresses: Array.from(new Set(interfaces.map((i) => `${i.name}=${i.mac}`))),
        arpNeighbors,
        ieee8023CodecReady: true,
      },
      l3_network: {
        interfaces,
        routes,
        dnsServers: dns.getServers(),
      },
      l4_transport: {
        encapsulationMode: transportStatus.kernelCapabilities.encapsulationMode,
        listeners: transportStatus.listeners,
      },
      l5_session: {
        activeSctpAssociations: Object.values(transportStatus.listeners).reduce(
          (sum, l) => sum + (l.protocol === 'sctp' ? l.handshakesCompleted : 0),
          0
        ),
        activeDccpSessions: transportStatus.listeners.dccp?.handshakesCompleted ?? 0,
        sessionCodec: 'PSSS v1 + Switchboard WSS + Host Token',
      },
      l6_presentation: {
        tlsVersionRange: `${tls.DEFAULT_MIN_VERSION}..${tls.DEFAULT_MAX_VERSION}`,
        supportedCipherSuitesCount: tlsCipherCount,
        asn1AndTlsCodecReady: true,
      },
      l7_application: {
        dnsResolverCount: dns.getServers().length,
        supportedProtocols: ['HTTP/REST', 'ADB', 'Fastboot', 'DNS/mDNS', 'Zero-Touch', 'Knox', 'Intune', 'ABM'],
      },
    },
  };
}

export async function probeDnsLayer7(rawHostname: string): Promise<{
  ok: boolean;
  hostname: string;
  aRecords?: string[];
  aaaaRecords?: string[];
  txtRecords?: string[][];
  durationMs: number;
  error?: string;
}> {
  const t0 = Date.now();
  const hostname = String(rawHostname || '').trim().toLowerCase();
  if (!hostname || hostname.length > 253 || !/^[a-z0-9.-]+$/.test(hostname)) {
    return {
      ok: false,
      hostname,
      durationMs: Date.now() - t0,
      error: 'Invalid hostname for Layer 7 DNS probe.',
    };
  }
  if (
    net.isIP(hostname) ||
    hostname === 'localhost' ||
    hostname === 'metadata.google.internal' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.arpa')
  ) {
    return {
      ok: false,
      hostname,
      durationMs: Math.max(1, Date.now() - t0),
      error: `Blocked restricted internal hostname or IP (${hostname}).`,
    };
  }

  try {
    const [aRecords, aaaaRecords, txtRecords] = await Promise.all([
      dns.resolve4(hostname).catch(() => []),
      dns.resolve6(hostname).catch(() => []),
      dns.resolveTxt(hostname).catch(() => []),
    ]);
    return {
      ok: aRecords.length > 0 || aaaaRecords.length > 0 || txtRecords.length > 0,
      hostname,
      aRecords,
      aaaaRecords,
      txtRecords: txtRecords.slice(0, 6),
      durationMs: Math.max(1, Date.now() - t0),
      error:
        aRecords.length === 0 && aaaaRecords.length === 0
          ? `No A or AAAA records returned for ${hostname}`
          : undefined,
    };
  } catch (err: any) {
    return {
      ok: false,
      hostname,
      durationMs: Math.max(1, Date.now() - t0),
      error: err?.message || 'DNS query failed.',
    };
  }
}

export async function probeTlsLayer6(
  rawHost: string,
  port = 443
): Promise<{
  ok: boolean;
  hostname: string;
  port: number;
  protocol?: string | null;
  cipher?: string;
  alpnProtocol?: string | false;
  authorized?: boolean;
  subjectCN?: string;
  issuerO?: string;
  validTo?: string;
  durationMs: number;
  error?: string;
}> {
  const t0 = Date.now();
  const check = await validatePublicProbeHost(rawHost, port);
  if (!check.ok) {
    return {
      ok: false,
      hostname: String(rawHost || ''),
      port,
      durationMs: Math.max(1, Date.now() - t0),
      error: check.error,
    };
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: any) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    const socket = tls.connect(
      {
        host: check.resolvedIp,
        port: check.port,
        servername: check.hostname,
        ALPNProtocols: ['h2', 'http/1.1'],
        rejectUnauthorized: true,
        timeout: 4500,
      },
      () => {
        const cert = socket.getPeerCertificate(false);
        const cipher = socket.getCipher();
        const proto = socket.getProtocol();
        const alpn = socket.alpnProtocol;
        const authorized = socket.authorized;
        socket.end();
        finish({
          ok: true,
          hostname: check.hostname,
          port: check.port,
          protocol: proto,
          cipher: cipher ? `${cipher.name} (${cipher.version})` : 'unknown',
          alpnProtocol: alpn,
          authorized,
          subjectCN: typeof cert?.subject?.CN === 'string' ? cert.subject.CN : undefined,
          issuerO: typeof cert?.issuer?.O === 'string' ? cert.issuer.O : undefined,
          validTo: typeof cert?.valid_to === 'string' ? cert.valid_to : undefined,
          durationMs: Math.max(1, Date.now() - t0),
        });
      }
    );

    socket.on('timeout', () => {
      socket.destroy();
      finish({
        ok: false,
        hostname: check.hostname,
        port: check.port,
        durationMs: Math.max(1, Date.now() - t0),
        error: `TLS handshake timed out reaching ${check.hostname}:${check.port}`,
      });
    });

    socket.on('error', (err) => {
      finish({
        ok: false,
        hostname: check.hostname,
        port: check.port,
        durationMs: Math.max(1, Date.now() - t0),
        error: err.message,
      });
    });
  });
}

export function createOsiStackRouter(options: {
  sensitiveLimiter?: express.RequestHandler;
} = {}) {
  const router = express.Router();
  const guard = options.sensitiveLimiter
    ? [options.sensitiveLimiter]
    : ([] as express.RequestHandler[]);

  router.get('/inspect', (_req: Request, res: Response) => {
    return res.json(collectOsiRuntimeInspection());
  });

  router.post('/encapsulate', ...guard, (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const payloadText = typeof body.payloadText === 'string' ? body.payloadText.slice(0, 1024) : 'getprop ro.product.model';
    const appKind = (['adb_json', 'dns_query', 'http_get'].includes(String(body.appKind))
      ? String(body.appKind)
      : 'adb_json') as OsiL7AppKind;
    const presentationMode = (['plain_utf8', 'tls_client_hello', 'asn1_der', 'deflate_rle'].includes(String(body.presentationMode))
      ? String(body.presentationMode)
      : 'tls_client_hello') as OsiL6Mode;
    const sessionOp = (['OPEN', 'KEEPALIVE', 'CHECKPOINT', 'DATA', 'CLOSE'].includes(String(body.sessionOp))
      ? String(body.sessionOp)
      : 'DATA') as 'OPEN' | 'KEEPALIVE' | 'CHECKPOINT' | 'DATA' | 'CLOSE';
    const checkpointSeq =
      typeof body.checkpointSeq === 'number' && Number.isInteger(body.checkpointSeq) && body.checkpointSeq >= 0
        ? body.checkpointSeq
        : 1;
    const l4Protocol = (['udp', 'tcp', 'quic', 'sctp', 'dccp'].includes(String(body.l4Protocol))
      ? String(body.l4Protocol)
      : 'sctp') as OsiL4Choice;
    const physicalMedium = (body.physicalMedium === 'usb_nrzi'
      ? 'usb_nrzi'
      : 'ethernet_802_3') as PhysicalMediumKind;

    const rawVlan = typeof body.vlanId === 'number' && Number.isInteger(body.vlanId)
      ? body.vlanId
      : undefined;
    const vlanId = rawVlan !== undefined && rawVlan >= 1 && rawVlan <= 4094 ? rawVlan : undefined;

    const stack = encapsulateOsiStack({
      appKind,
      payloadText,
      presentationMode,
      sessionOp,
      checkpointSeq,
      l4Protocol,
      srcIp: typeof body.srcIp === 'string' ? body.srcIp.slice(0, 64) : undefined,
      dstIp: typeof body.dstIp === 'string' ? body.dstIp.slice(0, 64) : undefined,
      srcMac: typeof body.srcMac === 'string' ? body.srcMac.slice(0, 32) : undefined,
      dstMac: typeof body.dstMac === 'string' ? body.dstMac.slice(0, 32) : undefined,
      sniHost: typeof body.sniHost === 'string' ? body.sniHost.slice(0, 253) : undefined,
      vlanId,
      physicalMedium,
    });

    const wireBytes = Uint8Array.from(Buffer.from(stack.wireHex, 'hex'));
    const roundtrip = decapsulateOsiFrame(wireBytes);

    return res.json({
      ok: stack.ok && roundtrip.ok,
      stack,
      decapsulated: {
        layersDecoded: roundtrip.layersDecoded,
        l2FcsValid: roundtrip.l2?.fcsValid,
        l3ChecksumValid: roundtrip.l3?.checksumValid,
        l4Summary: roundtrip.l4Summary,
        l4ChecksumOk: roundtrip.l4ChecksumOk,
        l5SessionId: roundtrip.l5?.sessionId,
        l6SniHost: roundtrip.l6?.sniHost,
        l7Text: roundtrip.l7Text,
      },
    });
  });

  router.post('/probe-dns', ...guard, async (req: Request, res: Response) => {
    const hostname = typeof req.body?.hostname === 'string' ? req.body.hostname : '';
    const result = await probeDnsLayer7(hostname);
    return res.status(result.ok ? 200 : 400).json(result);
  });

  router.post('/probe-tls', ...guard, async (req: Request, res: Response) => {
    const hostname = typeof req.body?.hostname === 'string' ? req.body.hostname : '';
    const port = req.body?.port !== undefined ? Number(req.body.port) : 443;
    const result = await probeTlsLayer6(hostname, port);
    return res.status(result.ok ? 200 : 400).json(result);
  });

  return router;
}
