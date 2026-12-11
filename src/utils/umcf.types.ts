/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Unified Mobile Control Framework (UMCF) — Core Type Contracts
 */

export type PlaneId =
  | 'P1_HARDWARE'
  | 'P2_TRANSPORT'
  | 'P3_ORCHESTRATION'
  | 'P4_STATE'
  | 'P5_INTENT';

export type StreamPriority = 'REALTIME' | 'SYNC' | 'BACKGROUND';

export interface StreamFrame<T = unknown> {
  id: string;
  timestamp: number;
  source: PlaneId;
  target: PlaneId;
  priority: StreamPriority;
  action: string;
  payload: T;
  correlationId?: string; // Tracks multi-tool workflows & unfinished edits
}

export interface TelemetrySnapshot {
  lastCommittedId: string | null;
  pendingTransactions: string[];
  planeHealth: Record<PlaneId, 'IDLE' | 'ACTIVE' | 'DEGRADED'>;
  metrics: {
    busLatencyMs: number;
    activeStreams: number;
  };
}

export interface UMCFState {
  hardware: {
    radioActive: boolean;
    powerProfile: 'PERFORMANCE' | 'BALANCED' | 'ECO';
    sensorLocks: string[];
  };
  tools: {
    activeQueue: string[];
    outputs: Record<string, unknown>;
  };
  telemetry: TelemetrySnapshot;
}

export interface UmcfPlaneDescriptor {
  id: PlaneId;
  code: string;
  name: string;
  role: string;
  osiMapping: string;
}

export const UMCF_PLANE_DESCRIPTORS: UmcfPlaneDescriptor[] = [
  {
    id: 'P1_HARDWARE',
    code: 'P1',
    name: 'Hardware Substrate',
    role: 'USB-C PD, BootROM/Fastboot, WebSerial, WebHID, Radios & Sensor Locks',
    osiMapping: 'OSI L1 Physical',
  },
  {
    id: 'P2_TRANSPORT',
    code: 'P2',
    name: 'Transport & Stream Dispatch',
    role: 'Priority-Weighted Frame Queue (REALTIME/SYNC/BACKGROUND) + UDP/QUIC/SCTP/DCCP/TCP/WSS',
    osiMapping: 'OSI L2 Data Link + L3 Network + L4 Transport',
  },
  {
    id: 'P3_ORCHESTRATION',
    code: 'P3',
    name: 'Tool & Protocol Orchestration',
    role: 'ADB, ZTE/AMAPI, Samsung Knox, Apple ABM, Deflate/TLS/PSSS Codecs & Bridge Rules',
    osiMapping: 'OSI L5 Session + L6 Presentation',
  },
  {
    id: 'P4_STATE',
    code: 'P4',
    name: 'Immutable State & Rollback Ledger',
    role: 'Transactional Snapshots (max 50), Correlation Tracking, Telemetry Health & Safe Rollback',
    osiMapping: 'Cross-Layer Ledger + L5 Checkpoint State',
  },
  {
    id: 'P5_INTENT',
    code: 'P5',
    name: 'Fleet Intent & Autonomous Control',
    role: 'Operator Actions, Copilot / Foreman Auto-Heal, OOBE Exit & Compliance Enforcement',
    osiMapping: 'OSI L7 Application',
  },
];

export type InterceptedDeviceStatus =
  | 'attached'
  | 'intercepted'
  | 'mutating'
  | 'rolled_back'
  | 'detached';

export interface InterceptedDeviceRecord {
  id: string;
  label: string;
  serial?: string;
  channelId: string;
  targetPlane: string;
  mode: string;
  status: InterceptedDeviceStatus;
  capabilities: string[];
  attachedAtIso: string;
  lastSeenIso: string;
  mutationCount: number;
  lastMutation?: {
    command: string;
    ok: boolean;
    output: string;
    atIso: string;
    snapshotId?: string | null;
  };
}

export interface DeviceInterceptorRule {
  id: string;
  name: string;
  enabled: boolean;
  matchChannel: string; // channelId or 'any'
  matchPattern: string; // substring or '*'
  autoCommands: string[]; // executed in order upon device intercept
  setPowerProfile?: 'PERFORMANCE' | 'BALANCED' | 'ECO';
  createdAtIso: string;
  triggerCount: number;
  lastTriggeredIso?: string;
}

export interface DeviceMutationRequest {
  deviceId?: string;
  channelId?: string;
  plane?: string;
  command: string;
  description?: string;
  priority?: StreamPriority;
}

export interface DeviceMutationResult {
  ok: boolean;
  deviceId: string;
  plane: string;
  command: string;
  output: string;
  correlationId: string;
  snapshotBeforeId: string | null;
}

export type FrameInterceptorHook = (
  frame: StreamFrame
) => { allow: boolean; modifiedFrame?: StreamFrame; reason?: string };

