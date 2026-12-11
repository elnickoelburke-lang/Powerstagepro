/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Unified Mobile Control Framework (UMCF) Priority Dispatch,
 * Device Interception & Rollback Engine
 */

import type {
  DeviceInterceptorRule,
  DeviceMutationRequest,
  DeviceMutationResult,
  FrameInterceptorHook,
  InterceptedDeviceRecord,
  PlaneId,
  StreamFrame,
  StreamPriority,
  UMCFState,
} from './umcf.types';
import { unifiedSystemStream, type UnifiedStreamPlane } from './unifiedSystemStream';

type FrameListener = (frame: StreamFrame) => void;
type StateListener = (state: UMCFState) => void;
type InterceptorStateListener = () => void;

export type DeviceCommandDispatcher = (
  command: string,
  opts?: { preferredPlane?: string }
) => Promise<{
  ok: boolean;
  plane?: string;
  output?: string;
}>;

const PRIORITY_WEIGHT: Record<StreamPriority, number> = {
  REALTIME: 0,
  SYNC: 1,
  BACKGROUND: 2,
};

const INTERCEPTOR_RULES_STORAGE_KEY = 'powerstage_umcf_interceptor_rules_v1';

export const INITIAL_UMCF_STATE: UMCFState = {
  hardware: {
    radioActive: true,
    powerProfile: 'BALANCED',
    sensorLocks: [],
  },
  tools: {
    activeQueue: [],
    outputs: {},
  },
  telemetry: {
    lastCommittedId: null,
    pendingTransactions: [],
    planeHealth: {
      P1_HARDWARE: 'IDLE',
      P2_TRANSPORT: 'IDLE',
      P3_ORCHESTRATION: 'IDLE',
      P4_STATE: 'IDLE',
      P5_INTENT: 'IDLE',
    },
    metrics: {
      busLatencyMs: 0,
      activeStreams: 0,
    },
  },
};

export function createInitialUmcfState(): UMCFState {
  return structuredClone(INITIAL_UMCF_STATE);
}

function loadPersistedInterceptorRules(): DeviceInterceptorRule[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(INTERCEPTOR_RULES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DeviceInterceptorRule[]) : [];
  } catch {
    return [];
  }
}

function savePersistedInterceptorRules(rules: DeviceInterceptorRule[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(INTERCEPTOR_RULES_STORAGE_KEY, JSON.stringify(rules));
    }
  } catch {
    // ignore storage limits
  }
}

export class PowerStageUMCFEngine {
  private queue: StreamFrame[] = [];
  private listeners: Map<PlaneId | 'ALL', Set<FrameListener>> = new Map();
  private stateListeners: Set<StateListener> = new Set();
  private interceptorListeners: Set<InterceptorStateListener> = new Set();
  private interceptorHooks: Set<FrameInterceptorHook> = new Set();
  private interceptedDevices: Map<string, InterceptedDeviceRecord> = new Map();
  private interceptorRules: DeviceInterceptorRule[] = [];
  private stateHistory: UMCFState[] = [];
  private frameLog: StreamFrame[] = [];
  private currentState: UMCFState;
  private isProcessing = false;
  private mirrorToSystemStream: boolean;
  private persistRules: boolean;
  private commandDispatcher: DeviceCommandDispatcher | null = null;

  constructor(
    initialState: UMCFState = createInitialUmcfState(),
    options?: { mirrorToSystemStream?: boolean; persistRules?: boolean }
  ) {
    this.currentState = structuredClone(initialState);
    this.stateHistory.push(structuredClone(initialState));
    this.mirrorToSystemStream = options?.mirrorToSystemStream !== false;
    this.persistRules = options?.persistRules !== false;
    if (this.persistRules) {
      this.interceptorRules = loadPersistedInterceptorRules();
    }
  }

  public setCommandDispatcher(dispatcher: DeviceCommandDispatcher): void {
    this.commandDispatcher = dispatcher;
  }

  public registerInterceptorHook(hook: FrameInterceptorHook): () => void {
    this.interceptorHooks.add(hook);
    return () => {
      this.interceptorHooks.delete(hook);
    };
  }

  // PLANE 2: Transport, Interception & Stream Dispatch
  public dispatch<T>(frame: Omit<StreamFrame<T>, 'id' | 'timestamp'>): string {
    let fullFrame: StreamFrame<T> = {
      ...frame,
      id:
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `umcf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: typeof performance !== 'undefined' ? performance.now() : Date.now(),
    };

    for (const hook of this.interceptorHooks) {
      try {
        const res = hook(fullFrame);
        if (!res.allow) {
          if (this.mirrorToSystemStream) {
            unifiedSystemStream.publish({
              sourceTool: 'UMCF/Interceptor',
              plane: 'osi',
              osiLayer: 5,
              level: 'warn',
              ok: false,
              action: `Intercepted & held ${frame.action}`,
              output: res.reason || 'Frame intercepted and paused by UMCF policy hook.',
            });
          }
          return fullFrame.id;
        }
        if (res.modifiedFrame) {
          fullFrame = res.modifiedFrame as StreamFrame<T>;
        }
      } catch {
        // isolate hook errors
      }
    }

    // Insert according to priority weight (REALTIME < SYNC < BACKGROUND)
    const insertIdx = this.queue.findIndex(
      (item) => PRIORITY_WEIGHT[item.priority] > PRIORITY_WEIGHT[fullFrame.priority]
    );

    if (insertIdx === -1) {
      this.queue.push(fullFrame);
    } else {
      this.queue.splice(insertIdx, 0, fullFrame);
    }

    // Track pending transaction in Plane 4
    if (
      fullFrame.correlationId &&
      !this.currentState.telemetry.pendingTransactions.includes(fullFrame.correlationId)
    ) {
      this.currentState.telemetry.pendingTransactions.push(fullFrame.correlationId);
    }

    this.flushQueue();
    return fullFrame.id;
  }

  private async flushQueue(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      while (this.queue.length > 0) {
        const frame = this.queue.shift()!;
        const start = typeof performance !== 'undefined' ? performance.now() : Date.now();

        this.frameLog.unshift(frame);
        if (this.frameLog.length > 100) {
          this.frameLog.length = 100;
        }

        // Update Plane 4 active metrics
        this.currentState.telemetry.planeHealth[frame.target] = 'ACTIVE';
        this.currentState.telemetry.metrics.activeStreams = this.queue.length + 1;

        // Notify target plane & global stream subscribers
        this.emit(frame.target, frame);
        this.emit('ALL', frame);

        // Commit state snapshot if action targets P4_STATE
        if (frame.target === 'P4_STATE') {
          this.commitSnapshot(frame);
        }

        const payloadObj =
          frame.payload && typeof frame.payload === 'object'
            ? (frame.payload as Record<string, unknown>)
            : null;
        const isFailure =
          Boolean(payloadObj?.ok === false) ||
          Boolean(payloadObj?.error) ||
          frame.action.toLowerCase().includes('error') ||
          frame.action.toLowerCase().includes('fail');

        this.currentState.telemetry.planeHealth[frame.target] = isFailure ? 'DEGRADED' : 'IDLE';
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - start;
        this.currentState.telemetry.metrics.busLatencyMs = Number(elapsed.toFixed(2));

        if (this.mirrorToSystemStream) {
          this.publishFrameToUnifiedStream(frame, isFailure);
        }
      }
    } finally {
      this.currentState.telemetry.metrics.activeStreams = 0;
      this.isProcessing = false;
      this.notifyStateListeners();
    }
  }

  private publishFrameToUnifiedStream(frame: StreamFrame, isFailure: boolean): void {
    const planeMap: Record<PlaneId, UnifiedStreamPlane> = {
      P1_HARDWARE: 'adb',
      P2_TRANSPORT: 'sctp',
      P3_ORCHESTRATION: 'osi',
      P4_STATE: 'foreman',
      P5_INTENT: 'app',
    };
    const detail =
      typeof frame.payload === 'string'
        ? frame.payload
        : frame.payload !== undefined
          ? JSON.stringify(frame.payload).slice(0, 240)
          : '';
    unifiedSystemStream.publish({
      sourceTool: `UMCF/${frame.source}`,
      plane: planeMap[frame.target] || 'app',
      action: `${frame.source}->${frame.target}:${frame.action}`,
      command: frame.correlationId ? `corr=${frame.correlationId}` : frame.priority,
      level: isFailure ? 'error' : frame.target === 'P4_STATE' ? 'success' : 'action',
      ok: !isFailure,
      modeTag: `UMCF_${frame.priority}`,
      output: detail
        ? `UMCF [${frame.priority}] ${frame.source} -> ${frame.target} :: ${frame.action} (${detail})`
        : `UMCF [${frame.priority}] ${frame.source} -> ${frame.target} :: ${frame.action}`,
      durationMs: Math.max(1, Math.round(this.currentState.telemetry.metrics.busLatencyMs)),
    });
  }

  // PLANE 4: Immutable Ledger & Rollback Recovery
  private commitSnapshot(frame: StreamFrame): void {
    const patch = (frame.payload && typeof frame.payload === 'object'
      ? (frame.payload as Partial<UMCFState>)
      : {}) as Partial<UMCFState>;

    this.currentState = {
      ...this.currentState,
      ...patch,
      hardware: {
        ...this.currentState.hardware,
        ...(patch.hardware || {}),
      },
      tools: {
        ...this.currentState.tools,
        ...(patch.tools || {}),
        outputs: {
          ...this.currentState.tools.outputs,
          ...(patch.tools?.outputs || {}),
        },
      },
      telemetry: {
        ...this.currentState.telemetry,
        ...(patch.telemetry || {}),
        planeHealth: {
          ...this.currentState.telemetry.planeHealth,
          ...(patch.telemetry?.planeHealth || {}),
        },
        metrics: {
          ...this.currentState.telemetry.metrics,
          ...(patch.telemetry?.metrics || {}),
        },
      },
    };

    if (frame.correlationId) {
      this.currentState.telemetry.pendingTransactions =
        this.currentState.telemetry.pendingTransactions.filter(
          (id) => id !== frame.correlationId
        );
    }

    this.currentState.telemetry.lastCommittedId = frame.id;
    this.stateHistory.push(structuredClone(this.currentState));

    // Cap history buffer at 50 snapshots
    if (this.stateHistory.length > 50) {
      this.stateHistory.shift();
    }
  }

  public rollbackToLastStable(): UMCFState {
    if (this.stateHistory.length > 1) {
      this.stateHistory.pop();
      this.currentState = structuredClone(
        this.stateHistory[this.stateHistory.length - 1]
      );
    }
    this.currentState.telemetry.pendingTransactions = [];
    for (const [key, dev] of this.interceptedDevices.entries()) {
      if (dev.status === 'mutating') {
        this.interceptedDevices.set(key, { ...dev, status: 'rolled_back' });
      }
    }
    this.notifyStateListeners();
    this.notifyInterceptorListeners();
    if (this.mirrorToSystemStream) {
      unifiedSystemStream.publish({
        sourceTool: 'UMCF/P4_STATE',
        plane: 'foreman',
        action: 'rollbackToLastStable',
        level: 'warn',
        ok: true,
        output: `UMCF rolled back to snapshot ${this.currentState.telemetry.lastCommittedId || 'genesis'} (${this.stateHistory.length} saved)`,
      });
    }
    return this.currentState;
  }

  // --- Universal Device Interception & Authorized State Mutation ---

  public syncAttachedDevices(
    devices: Array<{
      id: string;
      label: string;
      serial?: string;
      channelId: string;
      targetPlane: string;
      mode: string;
      capabilities?: string[];
    }>
  ): InterceptedDeviceRecord[] {
    const nowIso = new Date().toISOString();
    const activeIds = new Set<string>();
    const newlyIntercepted: InterceptedDeviceRecord[] = [];

    for (const incoming of devices) {
      const id = incoming.id || `${incoming.channelId}:${incoming.serial || incoming.label}`;
      activeIds.add(id);
      const existing = this.interceptedDevices.get(id);
      if (existing) {
        this.interceptedDevices.set(id, {
          ...existing,
          label: incoming.label,
          serial: incoming.serial ?? existing.serial,
          channelId: incoming.channelId,
          targetPlane: incoming.targetPlane,
          mode: incoming.mode,
          status: existing.status === 'detached' ? 'intercepted' : existing.status,
          lastSeenIso: nowIso,
        });
      } else {
        const record: InterceptedDeviceRecord = {
          id,
          label: incoming.label,
          serial: incoming.serial,
          channelId: incoming.channelId,
          targetPlane: incoming.targetPlane,
          mode: incoming.mode,
          status: 'intercepted',
          capabilities: incoming.capabilities || [incoming.mode, incoming.targetPlane],
          attachedAtIso: nowIso,
          lastSeenIso: nowIso,
          mutationCount: 0,
        };
        this.interceptedDevices.set(id, record);
        newlyIntercepted.push(record);
      }
    }

    // Mark disconnected entries detached while preserving audit history
    for (const [id, rec] of this.interceptedDevices.entries()) {
      if (!activeIds.has(id) && rec.status !== 'detached') {
        this.interceptedDevices.set(id, { ...rec, status: 'detached', lastSeenIso: nowIso });
      }
    }

    for (const rec of newlyIntercepted) {
      const corrId = `intercept-${rec.channelId}-${Date.now().toString(36)}`;
      this.dispatch({
        source: 'P1_HARDWARE',
        target: 'P2_TRANSPORT',
        priority: 'REALTIME',
        action: 'DEVICE_INTERCEPTED',
        correlationId: corrId,
        payload: {
          deviceId: rec.id,
          label: rec.label,
          channelId: rec.channelId,
          plane: rec.targetPlane,
        },
      });
      void this.applyMatchingInterceptorRules(rec);
    }

    this.notifyInterceptorListeners();
    return this.getInterceptedDevices();
  }

  public registerManualDeviceTarget(input: {
    id?: string;
    label: string;
    serial?: string;
    channelId: string;
    targetPlane: string;
    mode?: string;
    capabilities?: string[];
  }): InterceptedDeviceRecord {
    const nowIso = new Date().toISOString();
    const id = input.id || `${input.channelId}:${input.serial || input.label}`;
    const rec: InterceptedDeviceRecord = {
      id,
      label: input.label,
      serial: input.serial,
      channelId: input.channelId,
      targetPlane: input.targetPlane,
      mode: input.mode || 'manual_target',
      status: 'intercepted',
      capabilities: input.capabilities || [input.targetPlane, 'authorized_mutation'],
      attachedAtIso: nowIso,
      lastSeenIso: nowIso,
      mutationCount: 0,
    };
    this.interceptedDevices.set(id, rec);
    this.dispatch({
      source: 'P1_HARDWARE',
      target: 'P2_TRANSPORT',
      priority: 'REALTIME',
      action: 'DEVICE_INTERCEPTED',
      correlationId: `manual-${Date.now().toString(36)}`,
      payload: {
        deviceId: rec.id,
        label: rec.label,
        channelId: rec.channelId,
        plane: rec.targetPlane,
      },
    });
    void this.applyMatchingInterceptorRules(rec);
    this.notifyInterceptorListeners();
    return rec;
  }

  private async applyMatchingInterceptorRules(device: InterceptedDeviceRecord): Promise<void> {
    const matching = this.interceptorRules.filter((rule) => {
      if (!rule.enabled) return false;
      if (rule.matchChannel !== 'any' && rule.matchChannel !== device.channelId) {
        return false;
      }
      const pat = rule.matchPattern.trim().toLowerCase();
      if (!pat || pat === '*') return true;
      const hay = `${device.label} ${device.serial || ''} ${device.channelId} ${device.mode}`.toLowerCase();
      return hay.includes(pat);
    });

    if (matching.length === 0) return;

    for (const rule of matching) {
      if (rule.setPowerProfile) {
        this.dispatch({
          source: 'P5_INTENT',
          target: 'P1_HARDWARE',
          priority: 'REALTIME',
          action: 'SET_POWER_PROFILE',
          correlationId: `rule-${rule.id}`,
          payload: rule.setPowerProfile,
        });
      }
      for (const cmd of rule.autoCommands) {
        const clean = cmd.trim();
        if (!clean) continue;
        await this.mutateInterceptedDevice({
          deviceId: device.id,
          plane: device.targetPlane,
          command: clean,
          description: `Interceptor Rule: ${rule.name}`,
          priority: 'SYNC',
        });
      }
      rule.triggerCount += 1;
      rule.lastTriggeredIso = new Date().toISOString();
    }

    if (this.persistRules) {
      savePersistedInterceptorRules(this.interceptorRules);
    }
    this.notifyInterceptorListeners();
  }

  public addInterceptorRule(input: {
    name: string;
    matchChannel?: string;
    matchPattern?: string;
    autoCommands: string[];
    setPowerProfile?: 'PERFORMANCE' | 'BALANCED' | 'ECO';
    enabled?: boolean;
  }): DeviceInterceptorRule {
    const rule: DeviceInterceptorRule = {
      id: `ir_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: input.name.trim() || 'Authorized Attach Mutation Rule',
      enabled: input.enabled !== false,
      matchChannel: input.matchChannel || 'any',
      matchPattern: input.matchPattern?.trim() || '*',
      autoCommands: input.autoCommands.map((c) => c.trim()).filter(Boolean),
      setPowerProfile: input.setPowerProfile,
      createdAtIso: new Date().toISOString(),
      triggerCount: 0,
    };
    this.interceptorRules = [rule, ...this.interceptorRules];
    if (this.persistRules) {
      savePersistedInterceptorRules(this.interceptorRules);
    }
    this.dispatch({
      source: 'P5_INTENT',
      target: 'P3_ORCHESTRATION',
      priority: 'SYNC',
      action: 'REGISTER_INTERCEPTOR_RULE',
      correlationId: rule.id,
      payload: {
        name: rule.name,
        matchChannel: rule.matchChannel,
        commands: rule.autoCommands.length,
      },
    });
    this.notifyInterceptorListeners();
    return rule;
  }

  public toggleInterceptorRule(ruleId: string): DeviceInterceptorRule[] {
    this.interceptorRules = this.interceptorRules.map((r) =>
      r.id === ruleId ? { ...r, enabled: !r.enabled } : r
    );
    if (this.persistRules) {
      savePersistedInterceptorRules(this.interceptorRules);
    }
    this.notifyInterceptorListeners();
    return this.getInterceptorRules();
  }

  public removeInterceptorRule(ruleId: string): DeviceInterceptorRule[] {
    this.interceptorRules = this.interceptorRules.filter((r) => r.id !== ruleId);
    if (this.persistRules) {
      savePersistedInterceptorRules(this.interceptorRules);
    }
    this.notifyInterceptorListeners();
    return this.getInterceptorRules();
  }

  public async mutateInterceptedDevice(
    req: DeviceMutationRequest,
    customDispatcher?: DeviceCommandDispatcher
  ): Promise<DeviceMutationResult> {
    const corrId = `mut-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const snapshotBeforeId = this.currentState.telemetry.lastCommittedId;
    const targetDevice =
      (req.deviceId ? this.interceptedDevices.get(req.deviceId) : undefined) ||
      Array.from(this.interceptedDevices.values()).find((d) => d.status !== 'detached');

    const deviceId = targetDevice?.id || req.deviceId || 'active-device';
    const targetPlane = req.plane || targetDevice?.targetPlane || 'auto';
    const command = req.command.trim();

    if (!command) {
      return {
        ok: false,
        deviceId,
        plane: targetPlane,
        command: '',
        output: 'Empty device change command rejected.',
        correlationId: corrId,
        snapshotBeforeId,
      };
    }

    if (targetDevice) {
      this.interceptedDevices.set(deviceId, { ...targetDevice, status: 'mutating' });
      this.notifyInterceptorListeners();
    }

    // Commit pre-mutation checkpoint in P4_STATE
    this.dispatch({
      source: 'P5_INTENT',
      target: 'P4_STATE',
      priority: req.priority || 'REALTIME',
      action: 'PRE_MUTATION_CHECKPOINT',
      correlationId: corrId,
      payload: {
        tools: {
          ...this.currentState.tools,
          activeQueue: Array.from(new Set([...this.currentState.tools.activeQueue, `mutate:${deviceId}`])),
        },
      },
    });

    const dispatcher = customDispatcher || this.commandDispatcher;
    let ok = false;
    let output = '';
    let resolvedPlane = targetPlane;

    if (dispatcher) {
      try {
        const res = await dispatcher(command, { preferredPlane: targetPlane });
        ok = Boolean(res.ok);
        output = String(res.output || (ok ? 'Device mutation applied.' : 'Device mutation failed.'));
        resolvedPlane = res.plane || targetPlane;
      } catch (err: any) {
        ok = false;
        output = err?.message || 'Transport dispatch failed during device change.';
      }
    } else {
      ok = false;
      output =
        'No active transport dispatcher attached. Connect USB ADB, Fastboot, Serial, Host Bridge, or Wireless channel first.';
    }

    const updatedState = this.getSnapshot();
    const mutationRecord = {
      command,
      ok,
      output,
      atIso: new Date().toISOString(),
      snapshotId: snapshotBeforeId,
    };

    if (targetDevice) {
      this.interceptedDevices.set(deviceId, {
        ...targetDevice,
        status: ok ? 'intercepted' : 'attached',
        lastSeenIso: mutationRecord.atIso,
        mutationCount: targetDevice.mutationCount + 1,
        lastMutation: mutationRecord,
      });
    }

    this.dispatch({
      source: 'P3_ORCHESTRATION',
      target: 'P4_STATE',
      priority: req.priority || 'SYNC',
      action: ok ? 'COMMIT_DEVICE_MUTATION' : 'RECORD_MUTATION_FAILURE',
      correlationId: corrId,
      payload: {
        tools: {
          activeQueue: updatedState.tools.activeQueue.filter((id) => id !== `mutate:${deviceId}`),
          outputs: {
            ...updatedState.tools.outputs,
            [`device:${deviceId}`]: {
              ...mutationRecord,
              description: req.description || 'Authorized device state change',
              plane: resolvedPlane,
              ok,
            },
          },
        },
      },
    });

    this.notifyInterceptorListeners();

    return {
      ok,
      deviceId,
      plane: resolvedPlane,
      command,
      output,
      correlationId: corrId,
      snapshotBeforeId,
    };
  }

  public getInterceptedDevices(): InterceptedDeviceRecord[] {
    return Array.from(this.interceptedDevices.values());
  }

  public getInterceptorRules(): DeviceInterceptorRule[] {
    return [...this.interceptorRules];
  }

  public subscribeInterceptors(listener: InterceptorStateListener): () => void {
    this.interceptorListeners.add(listener);
    return () => {
      this.interceptorListeners.delete(listener);
    };
  }

  private notifyInterceptorListeners(): void {
    this.interceptorListeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // isolate subscriber errors
      }
    });
  }

  public subscribe(target: PlaneId | 'ALL', listener: FrameListener): () => void {
    if (!this.listeners.has(target)) {
      this.listeners.set(target, new Set());
    }
    this.listeners.get(target)!.add(listener);
    return () => this.listeners.get(target)?.delete(listener);
  }

  public subscribeState(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.currentState);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private emit(target: PlaneId | 'ALL', frame: StreamFrame): void {
    this.listeners.get(target)?.forEach((fn) => {
      try {
        fn(frame);
      } catch {
        // isolate subscriber errors
      }
    });
  }

  private notifyStateListeners(): void {
    this.stateListeners.forEach((fn) => {
      try {
        fn(this.currentState);
      } catch {
        // isolate state listener errors
      }
    });
  }

  public getSnapshot(): UMCFState {
    return this.currentState;
  }

  public getHistoryDepth(): number {
    return this.stateHistory.length;
  }

  public getRecentFrames(limit = 25): StreamFrame[] {
    return this.frameLog.slice(0, limit);
  }
}

export function registerSystemPlanes(engine: PowerStageUMCFEngine): void {
  // PLANE 1: Hardware & Physical Control Handler
  engine.subscribe('P1_HARDWARE', (frame) => {
    if (frame.action === 'SET_POWER_PROFILE') {
      const profile = frame.payload as 'PERFORMANCE' | 'BALANCED' | 'ECO';
      const current = engine.getSnapshot();
      engine.dispatch({
        source: 'P1_HARDWARE',
        target: 'P4_STATE',
        priority: 'REALTIME',
        action: 'COMMIT_HARDWARE_STATE',
        correlationId: frame.correlationId,
        payload: {
          hardware: { ...current.hardware, powerProfile: profile },
        },
      });
    } else if (frame.action === 'TOGGLE_RADIO') {
      const radioActive = Boolean(frame.payload);
      const current = engine.getSnapshot();
      engine.dispatch({
        source: 'P1_HARDWARE',
        target: 'P4_STATE',
        priority: 'REALTIME',
        action: 'COMMIT_HARDWARE_RADIO',
        correlationId: frame.correlationId,
        payload: {
          hardware: { ...current.hardware, radioActive },
        },
      });
    }
  });

  // PLANE 2: Transport & Device Interception Handler
  engine.subscribe('P2_TRANSPORT', (frame) => {
    if (frame.action === 'DEVICE_INTERCEPTED') {
      const current = engine.getSnapshot();
      const lockLabel = String(
        (frame.payload as Record<string, unknown> | undefined)?.deviceId || 'device'
      );
      engine.dispatch({
        source: 'P2_TRANSPORT',
        target: 'P4_STATE',
        priority: 'SYNC',
        action: 'COMMIT_INTERCEPTED_DEVICE',
        correlationId: frame.correlationId,
        payload: {
          hardware: {
            ...current.hardware,
            sensorLocks: Array.from(new Set([...current.hardware.sensorLocks, lockLabel])).slice(-16),
          },
        },
      });
    }
  });

  // PLANE 3: Unified Tool & Multi-Stream Orchestrator
  engine.subscribe('P3_ORCHESTRATION', (frame) => {
    if (frame.action === 'EXECUTE_TOOL_PIPELINE') {
      const { toolId, params } = (frame.payload || {}) as {
        toolId: string;
        params?: Record<string, unknown>;
      };
      if (!toolId) return;
      const current = engine.getSnapshot();

      // 1. Register tool execution in queue
      engine.dispatch({
        source: 'P3_ORCHESTRATION',
        target: 'P4_STATE',
        priority: 'SYNC',
        action: 'QUEUE_TOOL',
        correlationId: frame.correlationId,
        payload: {
          tools: {
            ...current.tools,
            activeQueue: Array.from(new Set([...current.tools.activeQueue, toolId])),
          },
        },
      });

      // 2. Capture execution result & commit output + clear queue
      const result = {
        status: 'COMPLETED',
        executedAtIso: new Date().toISOString(),
        params: params || {},
      };
      const updated = engine.getSnapshot();
      engine.dispatch({
        source: 'P3_ORCHESTRATION',
        target: 'P4_STATE',
        priority: 'SYNC',
        action: 'COMMIT_TOOL_OUTPUT',
        correlationId: frame.correlationId,
        payload: {
          tools: {
            activeQueue: updated.tools.activeQueue.filter((id) => id !== toolId),
            outputs: { ...updated.tools.outputs, [toolId]: result },
          },
        },
      });
    }
  });
}

export const sharedUmcfEngine = new PowerStageUMCFEngine(createInitialUmcfState(), {
  mirrorToSystemStream: true,
});
registerSystemPlanes(sharedUmcfEngine);

// Keep sharedUmcfEngine telemetry planeHealth synchronized passively from unifiedSystemStream events
unifiedSystemStream.subscribe((events) => {
  const latest = events[0];
  if (!latest || latest.sourceTool.startsWith('UMCF/')) return;
  const st = sharedUmcfEngine.getSnapshot();
  const targetPlane: PlaneId =
    latest.osiLayer === 1
      ? 'P1_HARDWARE'
      : latest.osiLayer <= 4
        ? 'P2_TRANSPORT'
        : latest.osiLayer <= 6
          ? 'P3_ORCHESTRATION'
          : latest.plane === 'foreman'
            ? 'P4_STATE'
            : 'P5_INTENT';
  const isRealFailure = latest.level === 'error' || (!latest.ok && latest.level === 'warn');
  st.telemetry.planeHealth[targetPlane] = isRealFailure ? 'DEGRADED' : 'IDLE';
  st.tools.outputs[latest.sourceTool] = {
    action: latest.action,
    level: latest.level,
    ok: latest.ok,
    osiLayer: latest.osiLayer,
    at: latest.timestampIso,
  };
});
