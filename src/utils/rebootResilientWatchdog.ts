/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Breakthrough 2: Reboot-Resilient Cross-Transport Liaison Watchdog
 *
 * Persists an active reboot/handoff checkpoint across USB disconnects AND browser
 * reloads, automatically probes all live + wakeable companion channels (WebUSB ADB,
 * Host Bridge, Switchboard WSS, Fastboot, Serial AT) on a deterministic backoff
 * cadence, recruits backup lanes if the origin channel drops during reboot, and
 * emits real-time transition events back to the bench and lifecycle orchestrator.
 */

import { sharedWebUsbAdb } from './webUsbAdbTransport';
import { sharedWebUsbFastboot } from './webUsbFastbootTransport';
import { unifiedConsoleBridge, type UnifiedBridgeChannelId } from './unifiedConsoleBridge';
import { unifiedTransportMesh } from './unifiedTransportMesh';
import {
  resolveTransportLiaisonPlan,
  type LiaisonExecutionPlan,
} from './transportLiaisonLifecycle';
import { unifiedBenchSession, type StagedProvisionHandoff } from './unifiedBenchSession';

export type WatchdogPhase =
  | 'idle'
  | 'armed'
  | 'polling'
  | 'recovered'
  | 'timeout_fallback';

export interface RebootCheckpoint {
  id: string;
  originChannelId: UnifiedBridgeChannelId;
  wipeVector: string;
  deviceLabel: string;
  expectedSerial: string | null;
  armedAt: string;
  attemptCount: number;
  maxAttempts: number;
  lastProbeAt: string | null;
  recoveredChannelId: UnifiedBridgeChannelId | null;
  bootCompletedProp: string | null;
  liaisonPlan: LiaisonExecutionPlan;
  stagedHandoff: StagedProvisionHandoff | null;
  phase: WatchdogPhase;
  statusDetail: string;
}

const CHECKPOINT_STORAGE_KEY = 'powerstage_reboot_checkpoint_v1';

function readPersistedCheckpoint(): RebootCheckpoint | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CHECKPOINT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RebootCheckpoint;
    if (!parsed || !parsed.id || parsed.phase === 'idle') return null;
    return parsed;
  } catch {
    return null;
  }
}

function writePersistedCheckpoint(cp: RebootCheckpoint | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!cp) {
      localStorage.removeItem(CHECKPOINT_STORAGE_KEY);
    } else {
      localStorage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(cp));
    }
  } catch {
    // ignore storage errors
  }
}

export type WatchdogProbeExecutor = (cmd: string) => Promise<{
  ok: boolean;
  stdout: string;
  channelId?: UnifiedBridgeChannelId;
}>;

class RebootResilientWatchdogManager {
  private checkpoint: RebootCheckpoint | null = readPersistedCheckpoint();
  private listeners = new Set<(cp: RebootCheckpoint | null) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private customExecutor: WatchdogProbeExecutor | null = null;

  public subscribe(listener: (cp: RebootCheckpoint | null) => void): () => void {
    this.listeners.add(listener);
    listener(this.checkpoint);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getCheckpoint(): RebootCheckpoint | null {
    return this.checkpoint;
  }

  public setProbeExecutorForTests(exec: WatchdogProbeExecutor | null): void {
    this.customExecutor = exec;
  }

  private emit(): void {
    writePersistedCheckpoint(this.checkpoint);
    for (const listener of this.listeners) {
      try {
        listener(this.checkpoint);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  public armCheckpoint(input: {
    originChannelId: UnifiedBridgeChannelId | 'auto';
    wipeVector: string;
    deviceLabel: string;
    expectedSerial?: string | null;
    maxAttempts?: number;
    stagedHandoff?: StagedProvisionHandoff | null;
  }): RebootCheckpoint {
    const bridgeSnap = unifiedConsoleBridge.getSnapshot();
    const resolvedOrigin: UnifiedBridgeChannelId =
      input.originChannelId === 'auto'
        ? unifiedTransportMesh.getSnapshot().primaryChannelId || 'webusb_adb'
        : input.originChannelId;
    const liaisonPlan = resolveTransportLiaisonPlan(resolvedOrigin, bridgeSnap);
    const cp: RebootCheckpoint = {
      id: `ckpt_${Date.now().toString(36)}`,
      originChannelId: resolvedOrigin,
      wipeVector: input.wipeVector,
      deviceLabel: input.deviceLabel,
      expectedSerial: input.expectedSerial || null,
      armedAt: new Date().toISOString(),
      attemptCount: 0,
      maxAttempts: input.maxAttempts ?? 40,
      lastProbeAt: null,
      recoveredChannelId: null,
      bootCompletedProp: null,
      liaisonPlan,
      stagedHandoff: input.stagedHandoff ?? unifiedBenchSession.getSnapshot().stagedHandoff,
      phase: 'armed',
      statusDetail: `Checkpoint armed for ${input.deviceLabel}; liaison ready (${liaisonPlan.recruitedHelpers.join(' + ') || 'solo'}).`,
    };
    this.checkpoint = cp;
    this.emit();
    return cp;
  }

  public async probeRecoveryOnce(): Promise<{
    recovered: boolean;
    channelId: UnifiedBridgeChannelId | null;
    bootCompleted: string | null;
    detail: string;
  }> {
    if (!this.checkpoint) {
      return {
        recovered: false,
        channelId: null,
        bootCompleted: null,
        detail: 'No active reboot checkpoint armed.',
      };
    }

    const nextAttempt = this.checkpoint.attemptCount + 1;
    this.checkpoint = {
      ...this.checkpoint,
      phase: 'polling',
      attemptCount: nextAttempt,
      lastProbeAt: new Date().toISOString(),
    };

    try {
      let ok = false;
      let stdout = '';
      let matchedChannel: UnifiedBridgeChannelId | null = null;

      if (this.customExecutor) {
        const res = await this.customExecutor('getprop sys.boot_completed');
        ok = res.ok;
        stdout = res.stdout;
        matchedChannel = res.channelId || this.checkpoint.liaisonPlan.recruitedHelpers[0] || 'host_bridge';
      } else {
        // 1. Direct WebUSB ADB check first
        if (sharedWebUsbAdb.isConnected()) {
          const out = await sharedWebUsbAdb.shell('getprop sys.boot_completed').catch(() => '');
          if (out.trim() === '1') {
            ok = true;
            stdout = out.trim();
            matchedChannel = 'webusb_adb';
          }
        }

        // 2. If not direct WebUSB ADB, recruit best viable live liaison lane in mesh
        if (!ok) {
          const meshRes = await unifiedTransportMesh
            .executeWithMeshFailover('getprop sys.boot_completed')
            .catch(() => null);
          if (meshRes?.ok && meshRes.stdout.trim() === '1') {
            ok = true;
            stdout = meshRes.stdout.trim();
            matchedChannel = (meshRes.usedChannelId as UnifiedBridgeChannelId) || 'host_bridge';
          }
        }

        // 3. Detect if device came back stuck in Fastboot bootloader instead of OS
        if (!ok && sharedWebUsbFastboot.isConnected()) {
          const fbRes = await sharedWebUsbFastboot.command('getvar:product').catch(() => null);
          if (fbRes?.status === 'OKAY') {
            this.checkpoint = {
              ...this.checkpoint,
              phase: 'polling',
              statusDetail: `Device detected in Bootloader (${fbRes.payload || 'fastboot'}) — click Continue Boot or keep polling for Android OS.`,
            };
            this.emit();
            return {
              recovered: false,
              channelId: 'webusb_fastboot',
              bootCompleted: null,
              detail: this.checkpoint.statusDetail,
            };
          }
        }
      }

      if (ok && stdout.trim() === '1') {
        const ch = matchedChannel || 'host_bridge';
        this.checkpoint = {
          ...this.checkpoint,
          phase: 'recovered',
          recoveredChannelId: ch,
          bootCompletedProp: '1',
          statusDetail: `sys.boot_completed=1 confirmed via liaison channel ${ch} after ${nextAttempt} probe(s). Ready to finish provisioning.`,
        };
        this.stopPolling();
        this.emit();
        return {
          recovered: true,
          channelId: ch,
          bootCompleted: '1',
          detail: this.checkpoint.statusDetail,
        };
      }

      if (nextAttempt >= this.checkpoint.maxAttempts) {
        this.checkpoint = {
          ...this.checkpoint,
          phase: 'timeout_fallback',
          statusDetail:
            'USB/Bridge reconnect window elapsed. Scan the staged 6-Tap QR Code on the Welcome screen or run the Host Resume Script.',
        };
        this.stopPolling();
        this.emit();
        return {
          recovered: false,
          channelId: null,
          bootCompleted: null,
          detail: this.checkpoint.statusDetail,
        };
      }

      this.checkpoint = {
        ...this.checkpoint,
        statusDetail: `Probe #${nextAttempt}/${this.checkpoint.maxAttempts}: waiting for sys.boot_completed=1 across ${this.checkpoint.liaisonPlan.recruitedHelpers.join(', ') || 'mesh'}...`,
      };
      this.emit();
      return {
        recovered: false,
        channelId: null,
        bootCompleted: null,
        detail: this.checkpoint.statusDetail,
      };
    } catch (err: any) {
      this.checkpoint = {
        ...this.checkpoint,
        statusDetail: `Probe #${nextAttempt} error: ${err?.message || 'Transport unavailable'}`,
      };
      this.emit();
      return {
        recovered: false,
        channelId: null,
        bootCompleted: null,
        detail: this.checkpoint.statusDetail,
      };
    }
  }

  public startPolling(
    onRecovered?: (cp: RebootCheckpoint) => void,
    intervalMs = 4000
  ): void {
    this.stopPolling();
    void this.probeRecoveryOnce().then((res) => {
      if (res.recovered && this.checkpoint) {
        onRecovered?.(this.checkpoint);
      }
    });
    this.timer = setInterval(() => {
      if (!this.checkpoint || this.checkpoint.phase === 'recovered' || this.checkpoint.phase === 'timeout_fallback') {
        this.stopPolling();
        return;
      }
      void this.probeRecoveryOnce().then((res) => {
        if (res.recovered && this.checkpoint) {
          onRecovered?.(this.checkpoint);
        }
      });
    }, intervalMs);
  }

  public stopPolling(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public clearCheckpoint(): void {
    this.stopPolling();
    this.checkpoint = null;
    this.emit();
  }
}

export const rebootResilientWatchdog = new RebootResilientWatchdogManager();
