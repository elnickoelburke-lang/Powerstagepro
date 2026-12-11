/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Local-first workspace preferences store (zero sign-in required).
 * Persists Simple Mode vs Full Hardware Lab complexity mode, pinned starter/favorite
 * stations, recent launches, and category accordion states in localStorage.
 */

import type { TabKey } from '../components/TopNav';
import type { CentralModalActionId } from '../constants/centralUiRegistry';

export type WorkspaceComplexityMode = 'simple' | 'advanced';

export type CategoryRowId =
  | 'quick_actions'
  | 'connect'
  | 'stage'
  | 'hardware'
  | 'fleet'
  | 'compliance';

export const COMPLEXITY_STORAGE_KEY = 'powerstage_workspace_complexity_v1';
export const UI_MODE_STORAGE_KEY = 'powerstage_ui_mode_v1';
export const PINNED_STATIONS_STORAGE_KEY = 'powerstage_pinned_stations_v1';
export const RECENT_STATIONS_STORAGE_KEY = 'powerstage_recent_stations_v1';
export const EXPANDED_ROWS_STORAGE_KEY = 'powerstage_expanded_rows_v1';

export const DEFAULT_STARTER_PINS: string[] = [
  'tab:file-transfer',
  'tab:staging',
  'tab:qc',
  'tab:nist',
];

export const DEFAULT_EXPANDED_ROWS: Record<CategoryRowId, boolean> = {
  quick_actions: true,
  connect: true,
  stage: true,
  hardware: false,
  fleet: false,
  compliance: true,
};

export const ESSENTIAL_WORKBENCH_IDS: ReadonlySet<TabKey> = new Set<TabKey>([
  'command-console',
  'unified-adb',
  'file-transfer',
  'staging',
  'custom-launcher',
  'job-workflows',
  'playbooks',
  'qc',
  'charging',
  'mirror',
  'appmanager',
  'apple-ios',
  'firmware',
  'drivers',
  'apk',
  'wireless-mdns',
  'nist',
  'lock-analyzer',
  'blacklist',
  'certs',
  'debloat',
]);

export const ESSENTIAL_MODAL_IDS: ReadonlySet<CentralModalActionId> =
  new Set<CentralModalActionId>([
    'wireless_mdns',
    'connection_history',
    'diagnostics',
    'qc_suite',
    'charging_pd',
    'screen_mirror',
    'recovery_triage',
    'factory_reset',
    'apple_ios',
    'itunes_unpair',
    'barcode_scanner',
    'bulk_apk',
    'fleet_settings',
    'nist_wipe',
    'blacklist_imei',
    'resale_certs',
    'asset_labels',
    'ai_copilot',
    'tutorial',
  ]);

export const ESSENTIAL_ACTION_IDS: ReadonlySet<string> = new Set<string>([
  'unify_everything',
  'lifecycle_reset_provision',
  'oobe_exit',
  'inject_custom_launcher',
  'open_custom_launcher',
  'open_job_workflows',
  'run_ready_to_use_workflow',
  'probe_identity',
  'battery_thermal',
  'list_packages',
  'reboot_system',
  'open_file_transfer',
  'open_console_bridge',
  'open_copilot',
]);

export function isWorkbenchEssential(id: TabKey): boolean {
  return ESSENTIAL_WORKBENCH_IDS.has(id);
}

export function isModalEssential(id: CentralModalActionId): boolean {
  return ESSENTIAL_MODAL_IDS.has(id);
}

export function isActionEssential(id: string): boolean {
  return ESSENTIAL_ACTION_IDS.has(id);
}

export function isTileKeyEssential(key: string): boolean {
  if (key.startsWith('tab:')) {
    return isWorkbenchEssential(key.slice(4) as TabKey);
  }
  if (key.startsWith('modal:')) {
    return isModalEssential(key.slice(6) as CentralModalActionId);
  }
  if (key.startsWith('action:')) {
    return isActionEssential(key.slice(7));
  }
  return false;
}

export function loadWorkspaceComplexityMode(): WorkspaceComplexityMode {
  try {
    const saved = localStorage.getItem(COMPLEXITY_STORAGE_KEY);
    if (saved === 'simple' || saved === 'advanced') return saved;
    const legacyUiMode = localStorage.getItem(UI_MODE_STORAGE_KEY);
    if (legacyUiMode === 'engineering') return 'advanced';
  } catch {
    // ignore SSR / storage access errors
  }
  return 'simple';
}

export function saveWorkspaceComplexityMode(mode: WorkspaceComplexityMode): void {
  try {
    localStorage.setItem(COMPLEXITY_STORAGE_KEY, mode);
    localStorage.setItem(
      UI_MODE_STORAGE_KEY,
      mode === 'advanced' ? 'engineering' : 'operator'
    );
  } catch {
    // ignore
  }
}

export function loadPinnedStations(): string[] {
  try {
    const raw = localStorage.getItem(PINNED_STATIONS_STORAGE_KEY);
    if (raw === null) return [...DEFAULT_STARTER_PINS];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string').slice(0, 8);
    }
  } catch {
    // ignore
  }
  return [...DEFAULT_STARTER_PINS];
}

export function savePinnedStations(pins: string[]): string[] {
  const unique = Array.from(
    new Set(pins.filter((item) => typeof item === 'string' && item.trim().length > 0))
  ).slice(0, 8);
  try {
    localStorage.setItem(PINNED_STATIONS_STORAGE_KEY, JSON.stringify(unique));
  } catch {
    // ignore
  }
  return unique;
}

export function togglePinnedStation(current: string[], key: string): string[] {
  if (current.includes(key)) {
    return savePinnedStations(current.filter((item) => item !== key));
  }
  return savePinnedStations([key, ...current]);
}

export function loadRecentStations(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_STATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string').slice(0, 6);
    }
  } catch {
    // ignore
  }
  return [];
}

export function recordRecentStation(current: string[], key: string): string[] {
  const next = [key, ...current.filter((item) => item !== key)].slice(0, 6);
  try {
    localStorage.setItem(RECENT_STATIONS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function loadExpandedCategoryRows(): Record<CategoryRowId, boolean> {
  try {
    const raw = localStorage.getItem(EXPANDED_ROWS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_EXPANDED_ROWS };
    const parsed = JSON.parse(raw) as Partial<Record<CategoryRowId, boolean>>;
    return {
      quick_actions:
        typeof parsed.quick_actions === 'boolean'
          ? parsed.quick_actions
          : DEFAULT_EXPANDED_ROWS.quick_actions,
      connect:
        typeof parsed.connect === 'boolean' ? parsed.connect : DEFAULT_EXPANDED_ROWS.connect,
      stage: typeof parsed.stage === 'boolean' ? parsed.stage : DEFAULT_EXPANDED_ROWS.stage,
      hardware:
        typeof parsed.hardware === 'boolean' ? parsed.hardware : DEFAULT_EXPANDED_ROWS.hardware,
      fleet: typeof parsed.fleet === 'boolean' ? parsed.fleet : DEFAULT_EXPANDED_ROWS.fleet,
      compliance:
        typeof parsed.compliance === 'boolean'
          ? parsed.compliance
          : DEFAULT_EXPANDED_ROWS.compliance,
    };
  } catch {
    return { ...DEFAULT_EXPANDED_ROWS };
  }
}

export function saveExpandedCategoryRows(
  rows: Record<CategoryRowId, boolean>
): Record<CategoryRowId, boolean> {
  try {
    localStorage.setItem(EXPANDED_ROWS_STORAGE_KEY, JSON.stringify(rows));
  } catch {
    // ignore
  }
  return rows;
}
