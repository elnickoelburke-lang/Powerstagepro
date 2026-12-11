import { WizardExitTriggerConfig } from '../types';

export const TRIGGER_STORAGE_KEY = 'powerstage_wizard_exit_trigger_v1';

export const DEFAULT_TRIGGER_CONFIG: WizardExitTriggerConfig = {
  type: 'startup_immediate',
  intervalSeconds: 300, // 5 minutes default for interval mode
  triggerAppPackage: 'com.android.chrome',
  triggerAppName: 'Google Chrome',
  autoHomeOnExit: true,
  notifyOnExit: true,
};

export const COMMON_TRIGGER_APPS = [
  { name: 'Google Chrome', package: 'com.android.chrome', icon: 'chrome' },
  { name: 'Android Settings', package: 'com.android.settings', icon: 'settings' },
  { name: 'Camera', package: 'com.google.android.GoogleCamera', icon: 'camera' },
  { name: 'Google Play Store', package: 'com.android.vending', icon: 'play' },
  { name: 'Device Care / Samsung Settings', package: 'com.samsung.android.lool', icon: 'shield' },
  { name: 'Enterprise Kiosk / Custom App', package: 'org.chromium.webapk.powerstage', icon: 'app' },
];

export const COMMON_INTERVAL_PRESETS = [
  { label: '30 seconds', seconds: 30, description: 'Rapid staging verification' },
  { label: '1 minute', seconds: 60, description: 'Quick initial inspection' },
  { label: '2 minutes', seconds: 120, description: 'Allows quick initial boot logs' },
  { label: '5 minutes', seconds: 300, description: 'Standard enterprise setup window' },
  { label: '10 minutes', seconds: 600, description: 'Retail / In-store demonstration kiosk' },
  { label: '15 minutes', seconds: 900, description: 'Extended hardware burn-in test' },
];

export function loadTriggerPreferences(): WizardExitTriggerConfig {
  if (typeof window === 'undefined') {
    return DEFAULT_TRIGGER_CONFIG;
  }

  try {
    const raw = localStorage.getItem(TRIGGER_STORAGE_KEY);
    if (!raw) return DEFAULT_TRIGGER_CONFIG;
    const parsed = JSON.parse(raw);
    return {
      type: parsed.type || DEFAULT_TRIGGER_CONFIG.type,
      intervalSeconds: Number(parsed.intervalSeconds) || DEFAULT_TRIGGER_CONFIG.intervalSeconds,
      triggerAppPackage: parsed.triggerAppPackage || DEFAULT_TRIGGER_CONFIG.triggerAppPackage,
      triggerAppName: parsed.triggerAppName || DEFAULT_TRIGGER_CONFIG.triggerAppName,
      autoHomeOnExit: parsed.autoHomeOnExit !== false,
      notifyOnExit: parsed.notifyOnExit !== false,
    };
  } catch (err) {
    console.error('Failed to load trigger preferences from localStorage:', err);
    return DEFAULT_TRIGGER_CONFIG;
  }
}

export function saveTriggerPreferences(config: WizardExitTriggerConfig): void {
  if (typeof window === 'undefined') return;

  try {
    localStorage.setItem(TRIGGER_STORAGE_KEY, JSON.stringify(config));
  } catch (err) {
    console.error('Failed to save trigger preferences to localStorage:', err);
  }
}

export function formatIntervalLabel(seconds: number): string {
  if (seconds < 60) {
    return `${seconds} sec`;
  }
  const mins = Math.floor(seconds / 60);
  const remSec = seconds % 60;
  if (remSec === 0) {
    return `${mins} min${mins > 1 ? 's' : ''}`;
  }
  return `${mins}m ${remSec}s`;
}
