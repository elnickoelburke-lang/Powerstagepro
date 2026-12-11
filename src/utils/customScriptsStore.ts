/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Custom Script Studio Store & Export Formatter
 * Enables operators to author, save, share, download, and execute custom
 * multi-plane or platform-specific scripts built from scratch.
 */

export type CustomScriptTarget =
  | 'console_multi'
  | 'adb_shell'
  | 'termux_bash'
  | 'node_bridge'
  | 'powershell'
  | 'fastboot_sh';

export interface CustomScriptRecord {
  id: string;
  name: string;
  target: CustomScriptTarget;
  description: string;
  body: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface CustomScriptSnippetBlock {
  id: string;
  label: string;
  line: string;
}

export const CUSTOM_SCRIPT_TARGETS: Array<{
  id: CustomScriptTarget;
  label: string;
  extension: string;
  defaultPrefix: string;
  placeholder: string;
}> = [
  {
    id: 'console_multi',
    label: 'Multi-Plane Console (adb:/host:/fastboot:)',
    extension: 'psstage.txt',
    defaultPrefix: '',
    placeholder: '# Multi-plane PowerStage script\nbridge:status\nadb: getprop ro.product.model\nhost: adb devices -l',
  },
  {
    id: 'adb_shell',
    label: 'Android ADB Shell (.sh)',
    extension: 'sh',
    defaultPrefix: 'adb:',
    placeholder: '#!/system/bin/sh\ngetprop ro.product.model\nsettings get global device_provisioned',
  },
  {
    id: 'termux_bash',
    label: 'Termux / Linux Bash (.sh)',
    extension: 'sh',
    defaultPrefix: 'host:',
    placeholder: '#!/usr/bin/env bash\nadb devices -l\nuname -a',
  },
  {
    id: 'node_bridge',
    label: 'Workstation Node.js (.mjs)',
    extension: 'mjs',
    defaultPrefix: 'host:',
    placeholder: '# Node.js / Host Bridge commands or JS file export\nnode -v\nadb devices -l',
  },
  {
    id: 'powershell',
    label: 'Windows PowerShell (.ps1)',
    extension: 'ps1',
    defaultPrefix: 'host:',
    placeholder: '# PowerShell Workstation Script\nadb.exe devices -l',
  },
  {
    id: 'fastboot_sh',
    label: 'Fastboot Bootloader (.sh)',
    extension: 'sh',
    defaultPrefix: 'fastboot:',
    placeholder: '# Fastboot Bootloader Script\ngetvar unlocked\ngetvar current-slot',
  },
];

export const CUSTOM_SCRIPT_SNIPPETS: CustomScriptSnippetBlock[] = [
  {
    id: 'adb_identity',
    label: 'ADB: Identity & SDK',
    line: 'adb: echo "$(getprop ro.product.manufacturer) $(getprop ro.product.model) SDK=$(getprop ro.build.version.sdk) SN=$(getprop ro.serialno)"',
  },
  {
    id: 'adb_wizard_detect',
    label: 'ADB: Detect Setup Wizard',
    line: 'adb: echo "PROV=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete)" && dumpsys window windows | grep -E "mCurrentFocus|mFocusedApp" | head -n 2',
  },
  {
    id: 'adb_wizard_exit',
    label: 'ADB: Complete OOBE + Home',
    line: 'adb: settings put global device_provisioned 1 ; settings put secure user_setup_complete 1 ; am start -a android.intent.action.MAIN -c android.intent.category.HOME',
  },
  {
    id: 'adb_a11y_grant',
    label: 'ADB: Enable PowerStage A11y',
    line: 'adb: settings put secure enabled_accessibility_services com.powerstage.staging/.service.IntroScreenGuardAccessibilityService && settings put secure accessibility_enabled 1',
  },
  {
    id: 'adb_dpm_owner',
    label: 'ADB: Set Device Owner (dpm)',
    line: 'adb: dpm set-device-owner com.powerstage.staging/.PowerStageAdminReceiver',
  },
  {
    id: 'adb_pm_grant_secure',
    label: 'ADB: Grant WRITE_SECURE_SETTINGS',
    line: 'adb: pm grant com.powerstage.staging android.permission.WRITE_SECURE_SETTINGS',
  },
  {
    id: 'adb_appops_usage',
    label: 'ADB: AppOps Usage Stats',
    line: 'adb: appops set com.powerstage.staging GET_USAGE_STATS allow',
  },
  {
    id: 'host_adb_scan',
    label: 'Host: Scan Attached ADB',
    line: 'host: adb devices -l',
  },
  {
    id: 'fastboot_vars',
    label: 'Fastboot: Read All Vars',
    line: 'fastboot: getvar all',
  },
  {
    id: 'serial_at',
    label: 'Serial: AT Device Info',
    line: 'serial: AT+DEVCONINFO',
  },
];

const CUSTOM_SCRIPTS_STORAGE_KEY = 'powerstage_custom_scripts_v1';

export function sanitizeCustomScriptPayload(
  raw: Partial<CustomScriptRecord>
): CustomScriptRecord | null {
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
  const body = typeof raw.body === 'string' ? raw.body.trim().slice(0, 24000) : '';
  if (!name || !body) return null;

  const validTargets = new Set<CustomScriptTarget>(CUSTOM_SCRIPT_TARGETS.map((t) => t.id));
  const target: CustomScriptTarget =
    raw.target && validTargets.has(raw.target) ? raw.target : 'console_multi';

  const now = new Date().toISOString();
  const safeId =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim().replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 64)
      : `cscript_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  return {
    id: safeId,
    name,
    target,
    description:
      typeof raw.description === 'string'
        ? raw.description.trim().slice(0, 200)
        : 'Custom operator script',
    body,
    createdAtIso:
      typeof raw.createdAtIso === 'string' && raw.createdAtIso ? raw.createdAtIso : now,
    updatedAtIso: now,
  };
}

export function loadCustomScripts(): CustomScriptRecord[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(CUSTOM_SCRIPTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => sanitizeCustomScriptPayload(item))
      .filter((item): item is CustomScriptRecord => Boolean(item));
  } catch {
    return [];
  }
}

export function persistCustomScripts(scripts: CustomScriptRecord[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(CUSTOM_SCRIPTS_STORAGE_KEY, JSON.stringify(scripts.slice(0, 50)));
  } catch {
    // ignore storage errors
  }
}

export function saveCustomScript(raw: Partial<CustomScriptRecord>): {
  saved: CustomScriptRecord | null;
  all: CustomScriptRecord[];
} {
  const clean = sanitizeCustomScriptPayload(raw);
  const existing = loadCustomScripts();
  if (!clean) {
    return { saved: null, all: existing };
  }
  const idx = existing.findIndex((s) => s.id === clean.id);
  const next =
    idx >= 0
      ? existing.map((s) => (s.id === clean.id ? { ...clean, createdAtIso: s.createdAtIso } : s))
      : [clean, ...existing];
  persistCustomScripts(next);
  return { saved: clean, all: next };
}

export function deleteCustomScript(id: string): CustomScriptRecord[] {
  const existing = loadCustomScripts();
  const next = existing.filter((s) => s.id !== id);
  persistCustomScripts(next);
  return next;
}

export function getCustomScriptExtension(target: CustomScriptTarget): string {
  return CUSTOM_SCRIPT_TARGETS.find((t) => t.id === target)?.extension || 'txt';
}

export function extractRunnableCustomScriptLines(
  script: Pick<CustomScriptRecord, 'target' | 'body'>
): string[] {
  const meta = CUSTOM_SCRIPT_TARGETS.find((t) => t.id === script.target);
  const defaultPrefix = meta?.defaultPrefix || '';
  const hasExplicitPrefix =
    /^(both|all|adb|shell|fastboot|fb|ios|lockdown|serial|at|host|pc|hotspot|hs|switchboard|room|app|bridge|conn|connect|universal|usb|mtp|aoa|hid)\s*:/i;

  return script.body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => Boolean(line) && !line.startsWith('#') && !line.startsWith('//'))
    .map((line) => {
      if (!defaultPrefix || hasExplicitPrefix.test(line)) {
        return line;
      }
      return `${defaultPrefix} ${line}`;
    });
}

export function buildExportableScriptFile(script: CustomScriptRecord): {
  filename: string;
  content: string;
  mimeType: string;
} {
  const ext = getCustomScriptExtension(script.target);
  const slug = script.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'custom-script';
  const shebang =
    script.target === 'adb_shell'
      ? '#!/system/bin/sh\n'
      : script.target === 'termux_bash' || script.target === 'fastboot_sh'
        ? '#!/usr/bin/env bash\n'
        : '';
  const header = `# ${script.name}\n# Target: ${script.target}\n# ${script.description}\n\n`;
  const hasShebang = script.body.startsWith('#!');
  return {
    filename: `${slug}.${ext}`,
    content: `${hasShebang ? '' : shebang}${header}${script.body}\n`,
    mimeType:
      ext === 'mjs'
        ? 'text/javascript'
        : ext === 'sh'
          ? 'text/x-shellscript'
          : 'text/plain',
  };
}
