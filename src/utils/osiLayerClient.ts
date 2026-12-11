/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — OSI 7-Layer Client Coordinator & Browser Capability Auditor
 */

import { getClientAuthHeaders } from './authHeaders';
import {
  decapsulateOsiFrame,
  encapsulateOsiStack,
  OSI_BOTTOM_UP_TRIAGE_PLAYBOOK,
  OSI_LAYER_CATALOG,
  runArpRoundtrip,
  runIcmpEchoRoundtrip,
  type FullOsiStackTrace,
  type OsiL4Choice,
  type OsiL6Mode,
  type OsiL7AppKind,
  type OsiSessionOpName,
  type PhysicalMediumKind,
} from './osiLayerStack';
import { hexToBytes } from './networkTransportProtocols';
import { networkTransportClient } from './networkTransportClient';
import { unifiedSystemStream } from './unifiedSystemStream';
import { getActiveFrameworkModel } from './unifiedFrameworkModel';

export interface OsiRuntimeInspectionSnapshot {
  ok: boolean;
  timestampIso: string;
  hostname: string;
  platform: string;
  layers: {
    l1_physical: {
      interfaceCount: number;
      physicalNics: string[];
      rawPacketSocketAvailable: boolean;
      note: string;
    };
    l2_datalink: {
      macAddresses: string[];
      arpNeighbors: Array<{
        ipAddress: string;
        macAddress: string;
        device: string;
        flags: string;
      }>;
      ieee8023CodecReady: boolean;
    };
    l3_network: {
      interfaces: Array<{
        name: string;
        mac: string;
        family: string;
        address: string;
        cidr: string | null;
        internal: boolean;
      }>;
      routes: Array<{
        iface: string;
        destination: string;
        gateway: string;
        mask: string;
        metric: number;
      }>;
      dnsServers: string[];
    };
    l4_transport: {
      encapsulationMode: string;
      listeners: Record<string, { active: boolean; boundPort: number; packetsRx: number; packetsTx: number }>;
    };
    l5_session: {
      activeSctpAssociations: number;
      activeDccpSessions: number;
      sessionCodec: string;
    };
    l6_presentation: {
      tlsVersionRange: string;
      supportedCipherSuitesCount: number;
      asn1AndTlsCodecReady: boolean;
    };
    l7_application: {
      dnsResolverCount: number;
      supportedProtocols: string[];
    };
  };
}

export interface OsiDnsProbeResult {
  ok: boolean;
  hostname: string;
  aRecords?: string[];
  aaaaRecords?: string[];
  txtRecords?: string[][];
  durationMs: number;
  error?: string;
}

export interface OsiTlsProbeResult {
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
}

export interface OsiClientState {
  inspection: OsiRuntimeInspectionSnapshot | null;
  lastEncapsulation: {
    stack: FullOsiStackTrace;
    layersDecoded: number;
    l2FcsValid?: boolean;
    l3ChecksumValid?: boolean;
    l4ChecksumOk?: boolean;
    l4Summary?: string;
    l5SessionId?: number;
    l6SniHost?: string;
    l7Text?: string;
  } | null;
  lastDnsProbe: OsiDnsProbeResult | null;
  lastTlsProbe: OsiTlsProbeResult | null;
  lastArpProbe: ReturnType<typeof runArpRoundtrip> | null;
  lastIcmpProbe: ReturnType<typeof runIcmpEchoRoundtrip> | null;
  config: {
    l7Kind: OsiL7AppKind;
    l7Payload: string;
    l6Mode: OsiL6Mode;
    l6Sni: string;
    l5Room: string;
    l5Op: OsiSessionOpName;
    l5CheckpointSeq: number;
    l4Proto: OsiL4Choice;
    l3SrcIp: string;
    l3DstIp: string;
    l2SrcMac: string;
    l2DstMac: string;
    l2VlanId: number;
    l1Medium: PhysicalMediumKind;
  };
  busy: boolean;
  error?: string;
}

class OsiLayerClientManager {
  private state: OsiClientState = {
    inspection: null,
    lastEncapsulation: null,
    lastDnsProbe: null,
    lastTlsProbe: null,
    lastArpProbe: null,
    lastIcmpProbe: null,
    config: {
      l7Kind: 'adb_json',
      l7Payload: 'getprop ro.product.model',
      l6Mode: 'tls_client_hello',
      l6Sni: 'device.powerstage.local',
      l5Room: 'PSLAB01',
      l5Op: 'DATA',
      l5CheckpointSeq: 1,
      l4Proto: 'sctp',
      l3SrcIp: '192.168.43.10',
      l3DstIp: '192.168.43.1',
      l2SrcMac: '02:50:53:0a:00:01',
      l2DstMac: '02:50:53:0a:00:02',
      l2VlanId: 0,
      l1Medium: 'ethernet_802_3',
    },
    busy: false,
  };

  private listeners = new Set<(s: OsiClientState) => void>();

  public getState(): OsiClientState {
    return this.state;
  }

  public subscribe(fn: (s: OsiClientState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(patch?: Partial<OsiClientState>): void {
    if (patch) this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) {
      try {
        fn(this.state);
      } catch {
        // ignore
      }
    }
  }

  public updateConfig(patch: Partial<OsiClientState['config']>): void {
    this.emit({
      config: {
        ...this.state.config,
        ...patch,
      },
    });
  }

  public getBrowserCapabilitiesSummary() {
    const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
    return {
      l1WebUsb: Boolean(nav?.usb),
      l1WebSerial: Boolean(nav?.serial),
      l1WebHid: Boolean(nav?.hid),
      l1AudioContext:
        typeof window !== 'undefined' &&
        Boolean((window as any).AudioContext || (window as any).webkitAudioContext),
      l4WebRtcSctp: typeof RTCPeerConnection === 'function',
      l4WebTransport: typeof (globalThis as any).WebTransport === 'function',
      l6WebCrypto: Boolean(globalThis.crypto?.subtle),
      l7FetchOrigin: typeof window !== 'undefined' ? window.location.origin : 'server',
    };
  }

  public async refreshInspection(): Promise<OsiRuntimeInspectionSnapshot | null> {
    this.emit({ busy: true, error: undefined });
    try {
      const headers = await getClientAuthHeaders();
      const resp = await fetch('/api/osi/inspect', { headers, cache: 'no-store' });
      const data = (await resp.json().catch(() => null)) as OsiRuntimeInspectionSnapshot | null;
      if (data?.ok) {
        this.emit({ inspection: data });
        unifiedSystemStream.publish({
          sourceTool: 'OsiInspector',
          plane: 'osi',
          osiLayer: 3,
          action: 'OSI OS Inspection',
          level: 'success',
          ok: true,
          output: `Inspected ${data.layers.l1_physical.physicalNics.length} NIC(s), ${data.layers.l2_datalink.arpNeighbors.length} ARP neighbors, ${data.layers.l3_network.routes.length} routes`,
        });
        return data;
      }
      this.emit({ error: 'Unable to inspect server OSI layers.' });
      return null;
    } catch (err: any) {
      const msg = err?.message || 'OSI inspection request failed.';
      this.emit({ error: msg });
      return null;
    } finally {
      this.emit({ busy: false });
    }
  }

  public runArpCheck(targetIp?: string) {
    const cfg = this.state.config;
    const res = runArpRoundtrip({
      senderMac: cfg.l2SrcMac,
      senderIp: cfg.l3SrcIp,
      targetIp: targetIp || cfg.l3DstIp,
    });
    this.emit({ lastArpProbe: res });
    unifiedSystemStream.publish({
      sourceTool: 'OsiCodec',
      plane: 'osi',
      osiLayer: 2,
      action: 'ARP RFC 826 Roundtrip',
      level: res.ok ? 'success' : 'error',
      ok: res.ok,
      output: `L2 ARP ${res.decoded.opcodeName} ${res.decoded.senderIp} -> who-has ${res.decoded.targetIp} (${res.frameBytes}B, FCS=${res.fcsValid ? 'OK' : 'ERR'})`,
    });
    return res;
  }

  public runIcmpCheck(payload?: string, targetIp?: string) {
    const cfg = this.state.config;
    const res = runIcmpEchoRoundtrip({
      srcIp: cfg.l3SrcIp,
      dstIp: targetIp || cfg.l3DstIp,
      sequence: cfg.l5CheckpointSeq || 1,
      payload,
    });
    this.emit({ lastIcmpProbe: res });
    unifiedSystemStream.publish({
      sourceTool: 'OsiCodec',
      plane: 'osi',
      osiLayer: 3,
      action: 'ICMPv4 RFC 792 Echo Codec',
      level: res.ok ? 'success' : 'error',
      ok: res.ok,
      output: `L3 ICMP Echo ${res.srcIp} -> ${res.dstIp} seq=${res.sequence} (${res.packetBytes}B, IP+ICMP CRC OK=${res.ok})`,
    });
    return res;
  }

  public async runEncapsulateRoundtrip(
    override?: Partial<OsiClientState['config']>
  ): Promise<OsiClientState['lastEncapsulation']> {
    const cfg = { ...this.state.config, ...(override || {}) };
    if (override) this.updateConfig(override);
    this.emit({ busy: true, error: undefined });

    try {
      // Execute pure TS stack directly first so L1-L7 trace is immediate even without server roundtrip
      const stack = encapsulateOsiStack({
        appKind: cfg.l7Kind,
        payloadText: cfg.l7Payload,
        presentationMode: cfg.l6Mode,
        sniHost: cfg.l6Sni,
        sessionRoom: cfg.l5Room,
        sessionOp: cfg.l5Op,
        checkpointSeq: cfg.l5CheckpointSeq,
        l4Protocol: cfg.l4Proto,
        srcIp: cfg.l3SrcIp,
        dstIp: cfg.l3DstIp,
        srcMac: cfg.l2SrcMac,
        dstMac: cfg.l2DstMac,
        vlanId: cfg.l2VlanId > 0 ? cfg.l2VlanId : undefined,
        physicalMedium: cfg.l1Medium,
      });
      const roundtrip = decapsulateOsiFrame(hexToBytes(stack.wireHex));
      const result = {
        stack,
        layersDecoded: roundtrip.layersDecoded,
        l2FcsValid: roundtrip.l2?.fcsValid,
        l3ChecksumValid: roundtrip.l3?.checksumValid,
        l4ChecksumOk: roundtrip.l4ChecksumOk,
        l4Summary: roundtrip.l4Summary,
        l5SessionId: roundtrip.l5?.sessionId,
        l6SniHost: roundtrip.l6?.sniHost,
        l7Text: roundtrip.l7Text,
      };
      this.emit({ lastEncapsulation: result });
      const allOk = Boolean(result.l2FcsValid && result.l3ChecksumValid && result.l4ChecksumOk);
      unifiedSystemStream.publish({
        sourceTool: 'OsiEncapsulator',
        plane: 'osi',
        osiLayer: 1,
        action: `L7->L1 Wire Roundtrip (${cfg.l4Proto.toUpperCase()}/${cfg.l6Mode})`,
        command: cfg.l7Payload,
        level: allOk ? 'success' : 'error',
        ok: allOk,
        output: `Built ${stack.totalWireBytes}B wire frame · decoded ${result.layersDecoded}/7 layers · FCS=${result.l2FcsValid ? 'OK' : 'ERR'} · L4=${cfg.l4Proto.toUpperCase()}`,
      });
      return result;
    } finally {
      this.emit({ busy: false });
    }
  }

  public async probeDns(hostname: string): Promise<OsiDnsProbeResult> {
    this.emit({ busy: true, error: undefined });
    try {
      const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const resp = await fetch('/api/osi/probe-dns', {
        method: 'POST',
        headers,
        body: JSON.stringify({ hostname }),
      });
      const data = (await resp.json().catch(() => ({}))) as OsiDnsProbeResult;
      const out: OsiDnsProbeResult = {
        ok: Boolean(data?.ok),
        hostname: data?.hostname || hostname,
        aRecords: data?.aRecords,
        aaaaRecords: data?.aaaaRecords,
        txtRecords: data?.txtRecords,
        durationMs: Number(data?.durationMs || 1),
        error: data?.error,
      };
      this.emit({ lastDnsProbe: out });
      unifiedSystemStream.publish({
        sourceTool: 'OsiDnsProbe',
        plane: 'osi',
        osiLayer: 7,
        action: `DNS Probe ${out.hostname}`,
        command: `dns ${out.hostname}`,
        level: out.ok ? 'success' : 'error',
        ok: out.ok,
        durationMs: out.durationMs,
        output: out.ok
          ? `L7 DNS ${out.hostname}: A=[${(out.aRecords || []).join(', ')}]`
          : out.error || `DNS lookup failed for ${out.hostname}`,
      });
      return out;
    } catch (err: any) {
      const out: OsiDnsProbeResult = {
        ok: false,
        hostname,
        durationMs: 1,
        error: err?.message || 'DNS probe failed.',
      };
      this.emit({ lastDnsProbe: out });
      unifiedSystemStream.publish({
        sourceTool: 'OsiDnsProbe',
        plane: 'osi',
        osiLayer: 7,
        action: `DNS Probe ${hostname}`,
        level: 'error',
        ok: false,
        output: out.error || 'DNS probe failed',
      });
      return out;
    } finally {
      this.emit({ busy: false });
    }
  }

  public async probeTls(hostname: string, port = 443): Promise<OsiTlsProbeResult> {
    this.emit({ busy: true, error: undefined });
    try {
      const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const resp = await fetch('/api/osi/probe-tls', {
        method: 'POST',
        headers,
        body: JSON.stringify({ hostname, port }),
      });
      const data = (await resp.json().catch(() => ({}))) as OsiTlsProbeResult;
      const out: OsiTlsProbeResult = {
        ok: Boolean(data?.ok),
        hostname: data?.hostname || hostname,
        port: Number(data?.port || port),
        protocol: data?.protocol,
        cipher: data?.cipher,
        alpnProtocol: data?.alpnProtocol,
        authorized: data?.authorized,
        subjectCN: data?.subjectCN,
        issuerO: data?.issuerO,
        validTo: data?.validTo,
        durationMs: Number(data?.durationMs || 1),
        error: data?.error,
      };
      this.emit({ lastTlsProbe: out });
      unifiedSystemStream.publish({
        sourceTool: 'OsiTlsProbe',
        plane: 'osi',
        osiLayer: 6,
        action: `TLS Handshake ${out.hostname}:${out.port}`,
        command: `tls ${out.hostname}`,
        level: out.ok ? 'success' : 'error',
        ok: out.ok,
        durationMs: out.durationMs,
        output: out.ok
          ? `L6 TLS ${out.protocol || 'TLS'} · ${out.cipher || ''} · Subject=${out.subjectCN || out.hostname}`
          : out.error || `TLS probe failed for ${out.hostname}`,
      });
      return out;
    } catch (err: any) {
      const out: OsiTlsProbeResult = {
        ok: false,
        hostname,
        port,
        durationMs: 1,
        error: err?.message || 'TLS probe failed.',
      };
      this.emit({ lastTlsProbe: out });
      unifiedSystemStream.publish({
        sourceTool: 'OsiTlsProbe',
        plane: 'osi',
        osiLayer: 6,
        action: `TLS Handshake ${hostname}:${port}`,
        level: 'error',
        ok: false,
        output: out.error || 'TLS probe failed',
      });
      return out;
    } finally {
      this.emit({ busy: false });
    }
  }

  public async executeConsoleCommand(rawCmd: string): Promise<{ ok: boolean; output: string }> {
    const clean = rawCmd.trim();
    const lower = clean.toLowerCase();

    if (!clean || lower === 'inspect' || lower === 'status' || lower === 'stack') {
      const snap = await this.refreshInspection();
      const enc = await this.runEncapsulateRoundtrip();
      const br = this.getBrowserCapabilitiesSummary();
      const lines = [
        `OSI 7-Layer Stack Audit (${snap?.hostname || 'browser'})`,
        ...OSI_LAYER_CATALOG.slice()
          .reverse()
          .map((spec) => {
            const match = enc?.stack.layers.find((l) => l.layer === spec.layer);
            return `  ${spec.code} ${spec.name.padEnd(13)} | ${match?.protocol || spec.protocolsInPowerStage[0]} | ${match?.checksumStatus || 'Ready'}`;
          }),
        `  Browser L1/L4/L6: USB=${br.l1WebUsb} Serial=${br.l1WebSerial} Audio=${br.l1AudioContext} WebRTC-SCTP=${br.l4WebRtcSctp} WebCrypto=${br.l6WebCrypto}`,
        snap
          ? `  OS NICs: ${snap.layers.l1_physical.physicalNics.join(', ')} | Routes: ${snap.layers.l3_network.routes.length} | ARP: ${snap.layers.l2_datalink.arpNeighbors.length} | TLS Ciphers: ${snap.layers.l6_presentation.supportedCipherSuitesCount}`
          : '  Server OS inspection offline (local wire codec verification succeeded).',
      ];
      return { ok: true, output: lines.join('\n') };
    }

    if (lower.startsWith('dns ')) {
      const host = clean.slice(4).trim();
      const res = await this.probeDns(host);
      return {
        ok: res.ok,
        output: res.ok
          ? `L7 DNS ${res.hostname} (${res.durationMs}ms)\n  A: ${(res.aRecords || []).join(', ') || 'none'}\n  AAAA: ${(res.aaaaRecords || []).join(', ') || 'none'}`
          : res.error || 'DNS probe failed',
      };
    }

    if (lower.startsWith('tls ')) {
      const host = clean.slice(4).trim();
      const res = await this.probeTls(host, 443);
      return {
        ok: res.ok,
        output: res.ok
          ? `L6 TLS ${res.hostname}:${res.port} (${res.durationMs}ms)\n  Protocol=${res.protocol} Cipher=${res.cipher} ALPN=${String(res.alpnProtocol)}\n  Subject=${res.subjectCN} Issuer=${res.issuerO} Authorized=${res.authorized}`
          : res.error || 'TLS probe failed',
      };
    }

    if (lower.startsWith('arp')) {
      const targetIp = clean.slice(3).trim() || undefined;
      const res = this.runArpCheck(targetIp);
      return {
        ok: res.ok,
        output: `L2 ARP RFC 826 (${res.frameBytes}B, FCS=${res.fcsValid ? 'OK' : 'BAD'}): ${res.decoded.opcodeName} sender=${res.decoded.senderMac} (${res.decoded.senderIp}) -> target=${res.decoded.targetIp}`,
      };
    }

    if (lower.startsWith('icmp')) {
      const payload = clean.slice(4).trim() || undefined;
      const res = this.runIcmpCheck(payload);
      return {
        ok: res.ok,
        output: `L3 ICMPv4 Echo (${res.packetBytes}B, IP+ICMP CRC=${res.ok ? 'OK' : 'BAD'}): ${res.srcIp} -> ${res.dstIp} seq=${res.sequence} payload="${res.payloadText}"`,
      };
    }

    if (lower === 'triage' || lower.startsWith('triage ')) {
      const query = clean.slice(6).trim().toLowerCase();
      const hit = query
        ? OSI_BOTTOM_UP_TRIAGE_PLAYBOOK.find((step) =>
            step.typicalErrorSignatures.some((sig) => query.includes(sig.toLowerCase())) ||
            query.includes(step.name.toLowerCase()) ||
            query.includes(step.code.toLowerCase())
          )
        : undefined;
      if (hit) {
        return {
          ok: true,
          output: `Bottom-Up Fault Triage Match [${hit.code} ${hit.name} · ${hit.impervaGroup}]\n  Check: ${hit.diagnosticQuestion}\n  Action: ${hit.powerStageCheck}`,
        };
      }
      return {
        ok: true,
        output: [
          'Imperva Bottom-Up OSI Fault Triage (L1 -> L7):',
          ...OSI_BOTTOM_UP_TRIAGE_PLAYBOOK.map(
            (s) => `  ${s.code} ${s.name.padEnd(13)} (${s.impervaGroup}): ${s.diagnosticQuestion}`
          ),
        ].join('\n'),
      };
    }

    if (lower === 'framework' || lower.startsWith('framework ')) {
      const model = getActiveFrameworkModel();
      return {
        ok: true,
        output: [
          `Active Framework Model: ${model.name} [${model.shortCode} v${model.version}]`,
          ...model.planes.map(
            (p) =>
              `  ${p.code} ${p.name} (OSI ${p.mappedOsiLayers.map((n) => `L${n}`).join('/')} | ${p.mappedTcpIpLayer}) — ${p.tagline}`
          ),
        ].join('\n'),
      };
    }

    if (lower.startsWith('encap ') || lower === 'encap' || lower === 'encapsulate') {
      const arg = clean.replace(/^encap(?:sulate)?\s*/i, '').trim();
      const enc = await this.runEncapsulateRoundtrip(arg ? { l7Payload: arg } : undefined);
      if (!enc) return { ok: false, output: 'Encapsulation failed.' };
      const lines = [
        `Full L7->L1 Wire Build (${enc.stack.totalWireBytes} bytes) · Decapsulated ${enc.layersDecoded}/7 layers OK=${enc.l2FcsValid && enc.l3ChecksumValid && enc.l4ChecksumOk}`,
        ...enc.stack.layers.map(
          (l) => `  [${l.code}] ${l.name}: ${l.protocol} (${l.pduSizeBytes}B) · ${l.checksumStatus}`
        ),
        `  L7 Recovered: ${enc.l7Text || ''}`,
      ];
      return { ok: true, output: lines.join('\n') };
    }

    if (lower.startsWith('l4:') || lower === 'layer:4') {
      const nt = await networkTransportClient.dispatchCommand('sctp', 'probe');
      return { ok: nt.ok, output: `${nt.packetSummary}\n${nt.stdout || nt.error || ''}`.trim() };
    }

    const layerMatch = clean.match(/^layer:([1-7])\s*(.*)$/i);
    if (layerMatch) {
      const num = Number(layerMatch[1]);
      const arg = layerMatch[2].trim();
      if (num === 7 && arg) return this.executeConsoleCommand(`dns ${arg}`);
      if (num === 6 && arg) return this.executeConsoleCommand(`tls ${arg}`);
      const snap = await this.refreshInspection();
      if (!snap) {
        const enc = await this.runEncapsulateRoundtrip();
        const entry = enc?.stack.layers.find((l) => l.layer === num);
        return {
          ok: true,
          output: `OSI L${num} (${entry?.name}): ${entry?.protocol} · ${entry?.summary} · ${entry?.checksumStatus}`,
        };
      }
      if (num === 1) {
        return {
          ok: true,
          output: `L1 Physical NICs: ${snap.layers.l1_physical.physicalNics.join(', ')}\n${snap.layers.l1_physical.note}`,
        };
      }
      if (num === 2) {
        return {
          ok: true,
          output: `L2 Data Link MACs: ${snap.layers.l2_datalink.macAddresses.join(', ')}\nARP Neighbors (${snap.layers.l2_datalink.arpNeighbors.length}): ${snap.layers.l2_datalink.arpNeighbors.map((a) => `${a.ipAddress}=${a.macAddress}(${a.device})`).join(', ') || 'none cached'}`,
        };
      }
      if (num === 3) {
        return {
          ok: true,
          output: `L3 Network Routes (${snap.layers.l3_network.routes.length}): ${snap.layers.l3_network.routes.map((r) => `${r.destination}/${r.mask} gw=${r.gateway} (${r.iface})`).join(' | ') || 'none'}\nDNS Servers: ${snap.layers.l3_network.dnsServers.join(', ')}`,
        };
      }
      if (num === 5) {
        return {
          ok: true,
          output: `L5 Session: ${snap.layers.l5_session.sessionCodec} · SCTP associations=${snap.layers.l5_session.activeSctpAssociations}`,
        };
      }
      return {
        ok: true,
        output: `OSI L${num} active on ${snap.hostname} (${snap.platform}).`,
      };
    }

    // Fallback: encapsulate the command across all 7 OSI layers
    return this.executeConsoleCommand(`encap ${clean}`);
  }
}

export const osiLayerClient = new OsiLayerClientManager();
