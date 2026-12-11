import { CustomWizardTarget } from '../types';

const STORAGE_KEY = 'powerstage_custom_wizard_targets';

export const DEFAULT_WIZARD_TARGETS: CustomWizardTarget[] = [
  {
    id: 'samsung-sec-setup',
    packageName: 'com.sec.android.app.SecSetupWizard',
    friendlyName: 'Samsung One UI Setup Wizard',
    manufacturer: 'Samsung',
    isEnabled: true,
    isDefault: true,
    description: 'Main setup wizard on Samsung Galaxy devices (One UI 3/4/5/6/7).',
    secondaryPackages: ['com.sec.android.app.setupwizardlegalprovider', 'com.samsung.android.knox.kpe'],
    addedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'google-setup-wizard',
    packageName: 'com.google.android.setupwizard',
    friendlyName: 'Google Pixel / Stock AOSP Setup Wizard',
    manufacturer: 'Google',
    isEnabled: true,
    isDefault: true,
    description: 'Standard Android out-of-box setup wizard for Google Pixel and stock AOSP.',
    secondaryPackages: ['com.android.provision', 'com.google.android.apps.restore'],
    addedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'xiaomi-miui-setup',
    packageName: 'com.miui.setupwizard',
    friendlyName: 'Xiaomi HyperOS / MIUI Setup Wizard',
    manufacturer: 'Xiaomi',
    isEnabled: true,
    isDefault: true,
    description: 'Xiaomi, Redmi, and POCO first-boot account and telemetry wizard.',
    secondaryPackages: ['com.xiaomi.discover', 'com.miui.provision'],
    addedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'coloros-setup-wizard',
    packageName: 'com.coloros.setupwizard',
    friendlyName: 'Oppo / OnePlus / Realme ColorOS Setup Wizard',
    manufacturer: 'OnePlus / Oppo',
    isEnabled: true,
    isDefault: true,
    description: 'ColorOS and OxygenOS out-of-box setup environment.',
    secondaryPackages: ['com.oplus.oobe', 'com.google.android.setupwizard'],
    addedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'motorola-setup-wizard',
    packageName: 'com.motorola.setupwizard',
    friendlyName: 'Motorola MyUX Setup Wizard',
    manufacturer: 'Motorola',
    isEnabled: true,
    isDefault: true,
    description: 'Motorola and Lenovo HelloUI / MyUX device initialization wizard.',
    secondaryPackages: ['com.motorola.blur.setup', 'com.google.android.setupwizard'],
    addedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'zebra-symbol-setup',
    packageName: 'com.symbol.setupwizard',
    friendlyName: 'Zebra / Honeywell Enterprise POS Wizard',
    manufacturer: 'Zebra Enterprise',
    isEnabled: true,
    isDefault: true,
    description: 'Rugged enterprise barcode terminal and POS staging wizard.',
    secondaryPackages: ['com.symbol.emdk.emdkservice', 'com.google.android.setupwizard'],
    addedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'samsung-initial-experience',
    packageName: 'com.samsung.android.initialexperience.setupwizard',
    friendlyName: 'Samsung Initial Experience Suite',
    manufacturer: 'Samsung',
    isEnabled: true,
    isDefault: true,
    description: 'Secondary carrier-branded staging wizard on select Galaxy models.',
    secondaryPackages: ['com.sec.android.app.easysetup'],
    addedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'carrier-setup-wizard',
    packageName: 'com.verizon.mips.services',
    friendlyName: 'Carrier Provisioning & Telemetry Wizard',
    manufacturer: 'Carrier / Telecom',
    isEnabled: false,
    isDefault: true,
    description: 'Carrier network onboarding and bloatware staging assistant.',
    secondaryPackages: ['com.att.iqi', 'com.tmobile.pr.mytmobile'],
    addedAt: '2026-01-01T00:00:00Z',
  }
];

export const loadCustomWizardTargets = (): CustomWizardTarget[] => {
  if (typeof window === 'undefined') return DEFAULT_WIZARD_TARGETS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_WIZARD_TARGETS));
      return DEFAULT_WIZARD_TARGETS;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
    return DEFAULT_WIZARD_TARGETS;
  } catch (err) {
    console.error('Failed to load custom wizard targets from localStorage:', err);
    return DEFAULT_WIZARD_TARGETS;
  }
};

export const saveCustomWizardTargets = (targets: CustomWizardTarget[]): void => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(targets));
  } catch (err) {
    console.error('Failed to save custom wizard targets to localStorage:', err);
  }
};

export const isPackageInTargetList = (
  packageName: string, 
  targets: CustomWizardTarget[]
): { isMatched: boolean; matchedTarget?: CustomWizardTarget } => {
  if (!packageName) return { isMatched: false };
  const cleanPkg = packageName.trim().toLowerCase();
  
  const matched = targets.find(t => 
    t.isEnabled && (
      t.packageName.toLowerCase() === cleanPkg ||
      (t.secondaryPackages && t.secondaryPackages.some(s => s.toLowerCase() === cleanPkg))
    )
  );

  return {
    isMatched: !!matched,
    matchedTarget: matched
  };
};
