/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import stagingBenchImg from '../assets/images/isometric_staging_bench_1796236240206.jpg';
import loopbackBridgeImg from '../assets/images/isometric_loopback_bridge_1796236242725.jpg';
import playbookPipelineImg from '../assets/images/isometric_playbook_pipeline_1796236243937.jpg';
import warehouseFleetImg from '../assets/images/isometric_warehouse_fleet_1796236241209.jpg';
import forensicWipeImg from '../assets/images/isometric_forensic_wipe_1796236244408.jpg';

export type WorkbenchIllustrationId =
  | 'staging_bench'
  | 'loopback_bridge'
  | 'playbook_pipeline'
  | 'warehouse_fleet'
  | 'forensic_wipe';

export interface WorkbenchIllustrationSpec {
  id: WorkbenchIllustrationId;
  src: string;
  alt: string;
  eyebrow: string;
  title: string;
  caption: string;
  aspectClass: 'aspect-video' | 'aspect-4/3';
}

export const WORKBENCH_ILLUSTRATIONS: Record<
  WorkbenchIllustrationId,
  WorkbenchIllustrationSpec
> = {
  staging_bench: {
    id: 'staging_bench',
    src: stagingBenchImg,
    alt: 'Technical isometric rendering of a Day-0 Android hardware staging bench linking a workstation terminal via USB-C and QR provisioning matrix to an enterprise handset.',
    eyebrow: 'Day-0 Hardware Bridge',
    title: 'USB-C OTG · 6-Tap QR · Zero-Touch DPC',
    caption: 'Direct ADB, Fastboot, and pre-OS staging pathway from workstation to target handset.',
    aspectClass: 'aspect-video',
  },
  loopback_bridge: {
    id: 'loopback_bridge',
    src: loopbackBridgeImg,
    alt: 'Technical isometric rendering of powerstage-rpc/1.0 loopback bridge linking Android WebView and Termux daemon at 127.0.0.1:8765 over WebSocket and Hotspot TCP.',
    eyebrow: 'powerstage-rpc/1.0 Topology',
    title: 'WebView Bridge · 127.0.0.1:8765 · Switchboard WS',
    caption: 'Same-device loopback execution and encrypted Switchboard WebSocket command relay.',
    aspectClass: 'aspect-video',
  },
  playbook_pipeline: {
    id: 'playbook_pipeline',
    src: playbookPipelineImg,
    alt: 'Technical isometric rendering of an ordered multi-step staging playbook pipeline spanning ADB, Fastboot, and cloud sync stages.',
    eyebrow: 'Sequential Execution Graph',
    title: 'Ordered Planes · Latency Telemetry · Cloud Sync',
    caption: 'Deterministic step-by-step staging across ADB, Fastboot, Host WS, and Serial AT.',
    aspectClass: 'aspect-video',
  },
  warehouse_fleet: {
    id: 'warehouse_fleet',
    src: warehouseFleetImg,
    alt: 'Technical isometric rendering of a 16-port powered industrial USB hub orchestrating parallel Android depot staging alongside shift manifest telemetry.',
    eyebrow: 'Depot Hub Architecture',
    title: '16-Port Powered USB Matrix · Shift Manifest',
    caption: 'Parallel handset onboarding with per-port enumeration and CSV reconciliation.',
    aspectClass: 'aspect-video',
  },
  forensic_wipe: {
    id: 'forensic_wipe',
    src: forensicWipeImg,
    alt: 'Technical isometric rendering of NIST SP 800-88 cryptographic KeyMint erasure and tamper-evident SHA-256 certificate sealing for mobile forensics.',
    eyebrow: 'NIST SP 800-88 Rev. 1 · ADISA 8.0',
    title: 'KeyMint Purge · Tamper-Evident SHA-256 Vault',
    caption: 'Pre-wipe FRP readiness audit, cryptographic erasure, and verifiable evidence export.',
    aspectClass: 'aspect-4/3',
  },
};
