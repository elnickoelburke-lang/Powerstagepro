/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Unified System Stream Bus
 *
 * Zero-dependency reactive chronological event bus uniting every PowerStage tool,
 * hardware transport plane, OSI layer codec, UMCF state frame, and Foreman auto-heal
 * telemetry onto a single stream with automatic L1–L7 OSI classification.
 */

export type OsiLayerNum = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type UnifiedStreamPlane =
  | 'adb'
  | 'fastboot'
  | 'ios'
  | 'serial'
  | 'host'
  | 'hotspot'
  | 'switchboard'
  | 'udp'
  | 'quic'
  | 'sctp'
  | 'dccp'
  | 'osi'
  | 'universal'
  | 'hid'
  | 'foreman'
  | 'firebase'
  | 'runtime'
  | 'app';

export type UnifiedStreamLevel = 'info' | 'action' | 'success' | 'warn' | 'error';

export interface SystemStreamEvent {
  id: string;
  timestampIso: string;
  timestamp: number;
  elapsedMs: number;
  plane: UnifiedStreamPlane;
  sourceTool: string;
  level: UnifiedStreamLevel;
  action: string;
  command?: string;
  output: string;
  modeTag?: string;
  ok: boolean;
  durationMs: number;
  osiLayer: OsiLayerNum;
  osiCode: string;
  osiGroup: 'Media Layer (Lower)' | 'Host Layer (Upper)';
  osiHint: string;
  errorName?: string;
  repeatCount?: number;
}

export type UnifiedSystemEvent = SystemStreamEvent;

export interface PublishSystemStreamInput {
  sourceTool: string;
  plane?: UnifiedStreamPlane;
  level?: UnifiedStreamLevel;
  ok?: boolean;
  action: string;
  command?: string;
  output?: string;
  modeTag?: string;
  durationMs?: number;
  osiLayer?: OsiLayerNum;
  errorName?: string;
}

const OSI_LAYER_META: Record<
  OsiLayerNum,
  { code: string; name: string; group: 'Media Layer (Lower)' | 'Host Layer (Upper)'; defaultHint: string }
> = {
  1: {
    code: 'L1',
    name: 'Physical',
    group: 'Media Layer (Lower)',
    defaultHint: 'Verify USB-C data cable, OTG adapter, UART TX/RX baud, or RF/acoustic physical carrier.',
  },
  2: {
    code: 'L2',
    name: 'Data Link',
    group: 'Media Layer (Lower)',
    defaultHint: 'Check USB interface claims (adb kill-server), ARP neighbor entry, VLAN tag, or Ethernet FCS.',
  },
  3: {
    code: 'L3',
    name: 'Network',
    group: 'Media Layer (Lower)',
    defaultHint: 'Verify IPv4/IPv6 subnet, kernel routes, DNS resolver reachability, or ICMPv4 echo response.',
  },
  4: {
    code: 'L4',
    name: 'Transport',
    group: 'Media Layer (Lower)',
    defaultHint: 'Check TCP/UDP/QUIC/SCTP/DCCP socket listener state, port binding, or transport checksum.',
  },
  5: {
    code: 'L5',
    name: 'Session',
    group: 'Host Layer (Upper)',
    defaultHint: 'Inspect PSSS session checkpoint, ADB RSA key authorization dialog, or Switchboard room join.',
  },
  6: {
    code: 'L6',
    name: 'Presentation',
    group: 'Host Layer (Upper)',
    defaultHint: 'Verify TLS 1.3 cipher/certificate trust, AES-256-GCM envelope, ASN.1 DER, or Deflate RLE codec.',
  },
  7: {
    code: 'L7',
    name: 'Application',
    group: 'Host Layer (Upper)',
    defaultHint: 'Inspect ADB shell syntax, REST HTTP status/OAuth scopes, or OEM ZTE/Knox/ABM API payload.',
  },
};

export function classifyOsiLayerForEvent(input: {
  plane?: string;
  action?: string;
  message?: string;
  output?: string;
  errorName?: string;
  explicitLayer?: OsiLayerNum;
}): {
  layer: OsiLayerNum;
  code: string;
  name: string;
  group: 'Media Layer (Lower)' | 'Host Layer (Upper)';
  hint: string;
} {
  let layer: OsiLayerNum | undefined = input.explicitLayer;
  const hay = `${input.plane || ''} ${input.action || ''} ${input.message || ''} ${input.output || ''} ${input.errorName || ''}`.toLowerCase();

  if (!layer) {
    if (
      hay.includes('webusb') ||
      hay.includes('fastboot') ||
      hay.includes('serial') ||
      hay.includes('uart') ||
      hay.includes('nrzi') ||
      hay.includes('cable') ||
      hay.includes('phy') ||
      hay.includes('usb') ||
      hay.includes('hid')
    ) {
      layer = hay.includes('claim') || hay.includes('interface') || hay.includes('arp') || hay.includes('mac') || hay.includes('vlan') ? 2 : 1;
    } else if (
      hay.includes('arp') ||
      hay.includes('fcs') ||
      hay.includes('ethernet') ||
      hay.includes('802.3') ||
      hay.includes('interface') ||
      hay.includes('unable to claim')
    ) {
      layer = 2;
    } else if (
      hay.includes('icmp') ||
      hay.includes('ipv4') ||
      hay.includes('route') ||
      hay.includes('subnet') ||
      hay.includes('192.168.') ||
      hay.includes('127.0.0.1')
    ) {
      layer = 3;
    } else if (
      hay.includes('udp') ||
      hay.includes('quic') ||
      hay.includes('sctp') ||
      hay.includes('dccp') ||
      hay.includes('tcp') ||
      hay.includes('hotspot') ||
      hay.includes('webrtc') ||
      hay.includes('socket') ||
      hay.includes('econnrefused')
    ) {
      layer = 4;
    } else if (
      hay.includes('psss') ||
      hay.includes('session') ||
      hay.includes('unauthorized') ||
      hay.includes('rsa') ||
      hay.includes('switchboard') ||
      hay.includes('websocket') ||
      hay.includes('wss')
    ) {
      layer = 5;
    } else if (
      hay.includes('tls') ||
      hay.includes('ssl') ||
      hay.includes('cipher') ||
      hay.includes('deflate') ||
      hay.includes('asn.1') ||
      hay.includes('aes-256') ||
      hay.includes('ecdsa') ||
      hay.includes('x509')
    ) {
      layer = 6;
    } else {
      layer = 7;
    }
  }

  const meta = OSI_LAYER_META[layer];
  return {
    layer,
    code: meta.code,
    name: meta.name,
    group: meta.group,
    hint: meta.defaultHint,
  };
}

type StreamListener = (events: SystemStreamEvent[]) => void;

const MAX_STREAM_EVENTS = 250;

class UnifiedSystemStreamBus {
  private events: SystemStreamEvent[] = [];
  private listeners = new Set<StreamListener>();
  private bootTs = typeof performance !== 'undefined' ? performance.now() : Date.now();

  public getEvents(): SystemStreamEvent[] {
    return this.events;
  }

  public clear(): void {
    this.events = [];
    this.notify();
  }

  public subscribe(listener: StreamListener): () => void {
    this.listeners.add(listener);
    listener(this.events);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public publish(input: PublishSystemStreamInput): SystemStreamEvent {
    const now = Date.now();
    const elapsedMs = Math.max(
      0,
      Math.round((typeof performance !== 'undefined' ? performance.now() : now) - this.bootTs)
    );
    const plane: UnifiedStreamPlane = input.plane || 'app';
    const level: UnifiedStreamLevel =
      input.level || (input.ok === false ? 'error' : 'info');
    const ok = input.ok !== undefined ? input.ok : level !== 'error';
    const output = (input.output ?? '').trim() || input.action;

    const osi = classifyOsiLayerForEvent({
      plane,
      action: input.action,
      output,
      errorName: input.errorName,
      explicitLayer: input.osiLayer,
    });

    const latest = this.events[0];
    if (
      latest &&
      latest.plane === plane &&
      latest.sourceTool === input.sourceTool &&
      latest.action === input.action &&
      latest.output === output &&
      latest.ok === ok &&
      now - latest.timestamp < 15_000
    ) {
      const updated: SystemStreamEvent = {
        ...latest,
        timestampIso: new Date(now).toISOString(),
        timestamp: now,
        elapsedMs,
        durationMs: input.durationMs ?? latest.durationMs,
        repeatCount: (latest.repeatCount || 1) + 1,
      };
      this.events = [updated, ...this.events.slice(1)];
      this.notify();
      return updated;
    }

    const event: SystemStreamEvent = {
      id:
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `uss_${now}_${Math.random().toString(36).slice(2, 7)}`,
      timestampIso: new Date(now).toISOString(),
      timestamp: now,
      elapsedMs,
      plane,
      sourceTool: input.sourceTool,
      level,
      action: input.action,
      command: input.command,
      output,
      modeTag: input.modeTag,
      ok,
      durationMs: Math.max(1, Math.round(input.durationMs ?? 1)),
      osiLayer: osi.layer,
      osiCode: osi.code,
      osiGroup: osi.group,
      osiHint: osi.hint,
      errorName: input.errorName,
      repeatCount: 1,
    };

    this.events = [event, ...this.events].slice(0, MAX_STREAM_EVENTS);
    this.notify();
    return event;
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener(this.events);
      } catch {
        // isolate subscriber errors
      }
    }
  }
}

export const unifiedSystemStream = new UnifiedSystemStreamBus();
