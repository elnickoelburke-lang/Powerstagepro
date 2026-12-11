/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type FloorPresetId =
  | 'all'
  | 'warehouse_staging'
  | 'it_mdm'
  | 'bench_repair'
  | 'forensic_wipe';

export type FloorObjectiveKey = 'single' | 'fleet' | 'refurb' | 'flashing' | 'compliance';

export interface FloorPresetDefinition {
  id: FloorPresetId;
  label: string;
  shortLabel: string;
  description: string;
  defaultTab: string;
  /** Group IDs shown in ConsoleSidebar.tsx; empty array means show all groups. */
  visibleGroups: string[];
  allowedObjectives: FloorObjectiveKey[];
  allowedTabs: string[];
}

export const FLOOR_PRESETS: FloorPresetDefinition[] = [
  {
    id: 'all',
    label: 'All Workbenches',
    shortLabel: 'All Tools',
    description: 'Full PowerStage Pro suite across warehouse, MDM, bench repair, and forensics.',
    defaultTab: 'staging',
    visibleGroups: [],
    allowedObjectives: [],
    allowedTabs: [],
  },
  {
    id: 'warehouse_staging',
    label: 'Warehouse Staging',
    shortLabel: 'Warehouse',
    description: 'Rapid OOBE exit, 6-Tap QR, multi-step playbooks, and pallet fleet staging.',
    defaultTab: 'staging',
    visibleGroups: ['workflows', 'connections'],
    allowedObjectives: ['single', 'fleet'],
    allowedTabs: [
      'staging',
      'custom-launcher',
      'job-workflows',
      'playbooks',
      'warehouse-hud',
      'switchboard',
      'bulk',
      'zerotouch',
      'unified-adb',
      'command-console',
      'setup-settings',
      'depot-ops',
      'qc',
      'mirror',
      'parts',
      'charging',
    ],
  },
  {
    id: 'it_mdm',
    label: 'IT & Cloud MDM',
    shortLabel: 'IT & MDM',
    description: 'Android AMAPI, Zero-Touch, Samsung KME, Apple ABM, and activation code studio.',
    defaultTab: 'mdm',
    visibleGroups: ['enterprise', 'workflows', 'security'],
    allowedObjectives: ['fleet', 'single', 'compliance'],
    allowedTabs: [
      'staging',
      'custom-launcher',
      'job-workflows',
      'playbooks',
      'mdm',
      'zerotouch',
      'knox-suite',
      'esim',
      'apn',
      'apk',
      'fleet-settings',
      'sdk-oem',
      'appmanager',
      'apple-ios',
      'compliance',
      'policy',
      'setup-settings',
    ],
  },
  {
    id: 'bench_repair',
    label: 'Bench Hardware Repair',
    shortLabel: 'Bench Lab',
    description: 'USB/Wireless ADB, Fastboot, Firmware hub, background agents, and command deck.',
    defaultTab: 'fastboot',
    visibleGroups: ['hardware', 'connections', 'developers'],
    allowedObjectives: ['flashing', 'single'],
    allowedTabs: [
      'staging',
      'playbooks',
      'switchboard',
      'unified-adb',
      'command-console',
      'sdk-oem',
      'dev',
      'oem-protocols',
      'odin',
      'fastboot',
      'edl',
      'mtk',
      'drivers',
      'firmware',
      'gsi-deployer',
      'qc',
      'parts',
      'charging',
      'mirror',
      'sysinternals',
      'appmanager',
      'hardware',
      'crash',
    ],
  },
  {
    id: 'forensic_wipe',
    label: 'DFIR & Sanitization',
    shortLabel: 'Forensics',
    description: 'Read-only logical extraction, NIST SP 800-88 erasure, and compliance reporting.',
    defaultTab: 'nist',
    visibleGroups: ['security', 'connections'],
    allowedObjectives: ['refurb', 'compliance'],
    allowedTabs: [
      'nist',
      'nist-warroom',
      'forensics',
      'forensic-ufd',
      'certs',
      'lock-analyzer',
      'blacklist',
      'csc',
      'debloat',
      'switchboard',
      'playbooks',
      'compliance',
      'legal',
    ],
  },
];

export function getFloorPresetDefinition(presetId: FloorPresetId): FloorPresetDefinition {
  return FLOOR_PRESETS.find((p) => p.id === presetId) || FLOOR_PRESETS[0];
}

export function isObjectiveVisibleInFloorPreset(
  presetId: FloorPresetId,
  objectiveKey: FloorObjectiveKey
): boolean {
  if (presetId === 'all') return true;
  const preset = getFloorPresetDefinition(presetId);
  if (preset.allowedObjectives.length === 0) return true;
  return preset.allowedObjectives.includes(objectiveKey);
}

export function isTabVisibleInFloorPreset(presetId: FloorPresetId, tabId: string): boolean {
  if (presetId === 'all' || tabId === 'master-menu' || tabId === 'it-breakthrough') return true;
  const preset = getFloorPresetDefinition(presetId);
  if (preset.allowedTabs.length === 0) return true;
  return preset.allowedTabs.includes(tabId);
}

export const FLOOR_PRESET_STORAGE_KEY = 'powerstage_floor_preset_v1';

export function loadStoredFloorPreset(): FloorPresetId {
  try {
    const raw = localStorage.getItem(FLOOR_PRESET_STORAGE_KEY);
    if (FLOOR_PRESETS.some((p) => p.id === raw)) {
      return raw as FloorPresetId;
    }
  } catch {
    // ignore storage errors
  }
  return 'all';
}

export function saveStoredFloorPreset(preset: FloorPresetId): void {
  try {
    localStorage.setItem(FLOOR_PRESET_STORAGE_KEY, preset);
  } catch {
    // ignore
  }
}
