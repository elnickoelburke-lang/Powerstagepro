/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Unified Bench, Workstation, Console, Hub & System Session Spine
 *
 * Converges every workspace view (Staging Hub, 16-Port Batch, Warehouse Multi-Bench,
 * Flashers, MDM/Zero-Touch QR, QC, Audits, Forensics, Command Lab, and Console Bridge)
 * onto one shared synchronized session synced with Transport Mesh, UMCF-5 Ledger,
 * Gemini Foreman, and Unified System Stream.
 */

import type { OEMProfile } from '../types';
import { OEM_PROFILES } from '../data/oemProfiles';
import {
  unifiedConsoleBridge,
  type UnifiedBridgeChannelId,
  type UnifiedConsoleBridgeSnapshot,
} from './unifiedConsoleBridge';
import { unifiedTransportMesh, type UnifiedMeshSnapshot } from './unifiedTransportMesh';
import { sharedUmcfEngine } from './powerStageUmcfEngine';
import { unifiedSystemStream } from './unifiedSystemStream';
import { geminiForeman } from './geminiForemanService';

export interface CrossBenchMilestone {
  id: string;
  timestampIso: string;
  bench: string;
  title: string;
  detail: string;
  ok: boolean;
}

export interface StagedProvisionHandoff {
  qrPayloadJson: string;
  hostScript: string;
  packageName: string;
  adminComponent: string;
  apkDownloadUrl?: string;
  wifiSsid?: string;
  generatedAtIso: string;
}

export interface ResetReceiptSummary {
  vector: string;
  sha256: string;
  hardwareExecuted: boolean;
  preserveEsim: boolean;
  timestampIso: string;
}

export interface UnifiedBenchSessionSnapshot {
  updatedAtIso: string;
  targetPlatform: 'android' | 'ios';
  selectedOem: OEMProfile;
  selectedSerial: string;
  deviceLabel: string;
  isDeviceProvisioned: boolean;
  adminActive: boolean;
  isDeviceOwner: boolean;
  adminComponentName: string;
  usbDebuggingEnabled: boolean;
  oemUnlockEnabled: boolean;
  bootState: string;
  primaryChannelId: UnifiedBridgeChannelId | null;
  primaryChannelLabel: string;
  recruitedLiaisonChannels: UnifiedBridgeChannelId[];
  liveChannelCount: number;
  hostOnline: boolean;
  umcfHistoryDepth: number;
  foremanOpenIssues: number;
  streamEventCount: number;
  stagedMdmPlatform: string;
  stagedApkPackage: string;
  stagedApkDownloadUrl: string;
  lastQcGrade: string | null;
  lastLockStatus: string | null;
  lastResetReceipt: ResetReceiptSummary | null;
  lastProvisionSummary: string | null;
  stagedHandoff: StagedProvisionHandoff | null;
  recentMilestones: CrossBenchMilestone[];
}

type BenchListener = (snap: UnifiedBenchSessionSnapshot) => void;

class UnifiedBenchSessionManager {
  private listeners = new Set<BenchListener>();
  private initialized = false;
  private cached: UnifiedBenchSessionSnapshot = {
    updatedAtIso: new Date().toISOString(),
    targetPlatform: 'android',
    selectedOem: OEM_PROFILES[0],
    selectedSerial: '',
    deviceLabel: 'No target attached',
    isDeviceProvisioned: false,
    adminActive: false,
    isDeviceOwner: false,
    adminComponentName: 'com.powerstage.staging/.PowerStageAdminReceiver',
    usbDebuggingEnabled: false,
    oemUnlockEnabled: false,
    bootState: 'setup_wizard',
    primaryChannelId: null,
    primaryChannelLabel: 'Standby',
    recruitedLiaisonChannels: [],
    liveChannelCount: 0,
    hostOnline: false,
    umcfHistoryDepth: 1,
    foremanOpenIssues: 0,
    streamEventCount: 0,
    stagedMdmPlatform: 'Android Enterprise + PowerStage DPC',
    stagedApkPackage: 'com.powerstage.staging',
    stagedApkDownloadUrl: '',
    lastQcGrade: null,
    lastLockStatus: null,
    lastResetReceipt: null,
    lastProvisionSummary: null,
    stagedHandoff: null,
    recentMilestones: [],
  };

  private ensureInit(): void {
    if (this.initialized) return;
    this.initialized = true;
    unifiedConsoleBridge.subscribe((bridgeSnap) => {
      this.syncFromBridge(bridgeSnap, unifiedTransportMesh.getSnapshot());
    });
    unifiedTransportMesh.subscribe((meshSnap) => {
      this.syncFromBridge(unifiedConsoleBridge.getSnapshot(), meshSnap);
    });
    sharedUmcfEngine.subscribeState(() => {
      this.cached = {
        ...this.cached,
        umcfHistoryDepth: sharedUmcfEngine.getHistoryDepth(),
        updatedAtIso: new Date().toISOString(),
      };
      this.emit();
    });
    unifiedSystemStream.subscribe((events) => {
      this.cached = {
        ...this.cached,
        streamEventCount: events.length,
      };
      this.emit();
    });
    geminiForeman.subscribe((f) => {
      this.cached = {
        ...this.cached,
        foremanOpenIssues: f.openIssueCount,
      };
      this.emit();
    });
  }

  private syncFromBridge(
    bridgeSnap: UnifiedConsoleBridgeSnapshot,
    meshSnap: UnifiedMeshSnapshot
  ): void {
    const activeTarget =
      bridgeSnap.adbTargets.find((t) => t.serial === bridgeSnap.selectedAdbSerial) ||
      bridgeSnap.adbTargets[0];
    const fallbackDevice = bridgeSnap.allDevices[0];
    const derivedLabel =
      meshSnap.convergedDeviceLabel ||
      activeTarget?.label ||
      fallbackDevice?.label ||
      this.cached.selectedOem.name;
    const hostUp =
      bridgeSnap.hostStatus.online ||
      bridgeSnap.channels.some((c) => c.id === 'host_bridge' && c.status === 'connected');

    this.cached = {
      ...this.cached,
      updatedAtIso: new Date().toISOString(),
      selectedSerial: bridgeSnap.selectedAdbSerial || activeTarget?.serial || '',
      deviceLabel: derivedLabel,
      primaryChannelId: meshSnap.primaryChannelId,
      primaryChannelLabel: meshSnap.primaryLabel,
      liveChannelCount: bridgeSnap.connectedCount,
      hostOnline: hostUp,
      umcfHistoryDepth: sharedUmcfEngine.getHistoryDepth(),
    };
    this.emit();
  }

  public getSnapshot(): UnifiedBenchSessionSnapshot {
    this.ensureInit();
    return this.cached;
  }

  public subscribe(listener: BenchListener): () => void {
    this.ensureInit();
    this.listeners.add(listener);
    listener(this.cached);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public syncAppState(patch: {
    targetPlatform?: 'android' | 'ios';
    selectedOem?: OEMProfile;
    isDeviceProvisioned?: boolean;
    adminActive?: boolean;
    isDeviceOwner?: boolean;
    adminComponentName?: string;
    usbDebuggingEnabled?: boolean;
    oemUnlockEnabled?: boolean;
    bootState?: string;
  }): void {
    this.ensureInit();
    const pkg = patch.adminComponentName
      ? patch.adminComponentName.split('/')[0] || this.cached.stagedApkPackage
      : this.cached.stagedApkPackage;
    this.cached = {
      ...this.cached,
      ...patch,
      stagedApkPackage: pkg,
      updatedAtIso: new Date().toISOString(),
    };
    this.emit();
  }

  public setRecruitedLiaisons(channels: UnifiedBridgeChannelId[]): void {
    this.ensureInit();
    this.cached = {
      ...this.cached,
      recruitedLiaisonChannels: Array.from(new Set(channels)),
      updatedAtIso: new Date().toISOString(),
    };
    this.emit();
  }

  public setStagedHandoff(handoff: StagedProvisionHandoff | null): void {
    this.ensureInit();
    this.cached = {
      ...this.cached,
      stagedHandoff: handoff,
      stagedApkPackage: handoff?.packageName || this.cached.stagedApkPackage,
      stagedApkDownloadUrl: handoff?.apkDownloadUrl ?? this.cached.stagedApkDownloadUrl,
      updatedAtIso: new Date().toISOString(),
    };
    this.emit();
  }

  public recordBenchMilestone(input: {
    bench: string;
    title: string;
    detail: string;
    ok: boolean;
    qcGrade?: string;
    lockStatus?: string;
    resetReceipt?: ResetReceiptSummary;
    provisionSummary?: string;
  }): void {
    this.ensureInit();
    const entry: CrossBenchMilestone = {
      id: `ms_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestampIso: new Date().toISOString(),
      bench: input.bench,
      title: input.title,
      detail: input.detail,
      ok: input.ok,
    };

    this.cached = {
      ...this.cached,
      updatedAtIso: entry.timestampIso,
      lastQcGrade: input.qcGrade ?? this.cached.lastQcGrade,
      lastLockStatus: input.lockStatus ?? this.cached.lastLockStatus,
      lastResetReceipt: input.resetReceipt ?? this.cached.lastResetReceipt,
      lastProvisionSummary: input.provisionSummary ?? this.cached.lastProvisionSummary,
      recentMilestones: [entry, ...this.cached.recentMilestones].slice(0, 20),
    };

    const isOfflineStandbyDetail =
      !input.ok &&
      /no live hardware|hardware required|host bridge|no physical|standby|waiting for/i.test(
        `${input.title} ${input.detail}`
      );
    unifiedSystemStream.publish({
      sourceTool: `UnifiedBench/${input.bench}`,
      plane: 'app',
      osiLayer: 7,
      level: input.ok ? 'success' : isOfflineStandbyDetail ? 'info' : 'warn',
      ok: input.ok || isOfflineStandbyDetail,
      action: input.title,
      output: input.detail,
    });

    sharedUmcfEngine.dispatch({
      source: 'P5_INTENT',
      target: 'P4_STATE',
      priority: 'SYNC',
      action: 'COMMIT_BENCH_MILESTONE',
      correlationId: entry.id,
      payload: {
        tools: {
          outputs: {
            [`bench:${input.bench}`]: entry,
          },
        },
      },
    });

    this.emit();
  }

  private emit(): void {
    for (const fn of this.listeners) {
      try {
        fn(this.cached);
      } catch {
        // isolate subscriber errors
      }
    }
  }
}

export const unifiedBenchSession = new UnifiedBenchSessionManager();
