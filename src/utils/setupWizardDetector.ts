/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { executeLiveAdbShell, isAnyHardwareConnected } from './hardwareAdbBridge';
import { dispatchNativeWebViewProtocol, isNativeWebViewAvailable } from './nativeWebViewBridge';
import { loadCustomWizardTargets } from './customWizardTargets';

export type DeviceSetupState = 'setup_wizard' | 'deferred_setup' | 'provisioned' | 'unknown';

export type AccessibilityNavigationMode = 'navigate_steps' | 'exit_direct' | 'auto';

export interface SetupWizardRawSignals {
  deviceProvisioned: string;
  userSetupComplete: string;
  setupWizardHasRun?: string;
  focusedWindowOutput: string;
  topActivityOutput?: string;
  activePidOutput: string;
}

export interface SetupWizardDetectionResult {
  checkedAtIso: string;
  transport: 'NATIVE_WEBVIEW' | 'WEBUSB_ADB' | 'HOST_BRIDGE_ADB' | 'NONE';
  state: DeviceSetupState;
  inSetupWizard: boolean;
  confidence: number;
  deviceProvisioned: boolean;
  userSetupComplete: boolean;
  setupWizardHasRun: boolean;
  focusedWindow: string;
  focusedPackage: string | null;
  activeWizardPackages: string[];
  matchedReasons: string[];
  recommendedAction: 'navigate_or_exit' | 'dismiss_deferred' | 'none' | 'connect_hardware';
  error?: string;
}

export interface AccessibilityPermissionStatus {
  checkedAtIso: string;
  transport: 'NATIVE_WEBVIEW' | 'WEBUSB_ADB' | 'HOST_BRIDGE_ADB' | 'NONE';
  accessibilityEnabled: boolean;
  isTargetServiceEnabled: boolean;
  targetComponent: string;
  enabledServices: string[];
  rawSettingValue: string;
  writeSecureSettingsGranted: boolean;
  error?: string;
}

export interface RequestAccessibilityPermissionResult {
  ok: boolean;
  method: 'already_enabled' | 'adb_secure_settings' | 'android_settings_intent' | 'native_webview' | 'failed';
  status: AccessibilityPermissionStatus;
  message: string;
  executedCommand?: string;
}

export interface UiAutomatorClickableNode {
  text: string;
  contentDesc: string;
  resourceId: string;
  className: string;
  packageName: string;
  bounds: { left: number; top: number; right: number; bottom: number };
  centerX: number;
  centerY: number;
  score: number;
  matchedKeyword: string;
}

export type AccountVerificationScreenKind =
  | 'none'
  | 'optional_google_signin'
  | 'mandatory_frp_lock'
  | 'enterprise_account_verification';

export interface AccountVerificationScreenGuard {
  kind: AccountVerificationScreenKind;
  shouldPauseAutomation: boolean;
  matchedSignals: string[];
  hasSkipOrOfflineOption: boolean;
  operatorActionRequired: string;
}

export interface SetupWizardNavigationStepResult {
  step: number;
  action: 'tap_node' | 'global_home' | 'exit_activity' | 'commit_flags' | 'paused_for_verification';
  label: string;
  packageName?: string;
  coordinates?: { x: number; y: number };
  command: string;
  ok: boolean;
}

export interface SetupWizardNavigationResult {
  ok: boolean;
  mode: AccessibilityNavigationMode;
  exitedSetupWizard: boolean;
  pausedForAccountVerification?: AccountVerificationScreenGuard;
  stepsExecuted: SetupWizardNavigationStepResult[];
  beforeDetection: SetupWizardDetectionResult;
  afterDetection: SetupWizardDetectionResult;
  message: string;
  error?: string;
}

export const DEFAULT_COMPANION_PACKAGE = 'com.powerstage.staging';
export const DEFAULT_ACCESSIBILITY_SERVICE_CLASS = '.service.IntroScreenGuardAccessibilityService';
export const DEFAULT_ACCESSIBILITY_COMPONENT = `${DEFAULT_COMPANION_PACKAGE}/${DEFAULT_ACCESSIBILITY_SERVICE_CLASS}`;

export const KNOWN_SETUP_WIZARD_PACKAGES: readonly string[] = [
  'com.google.android.setupwizard',
  'com.android.setupwizard',
  'com.android.provision',
  'com.sec.android.app.SecSetupWizard',
  'com.samsung.android.initialexperience.setupwizard',
  'com.miui.setupwizard',
  'com.miui.provision',
  'com.coloros.setupwizard',
  'com.oplus.oobe',
  'com.motorola.setup',
  'com.motorola.setupwizard',
  'com.motorola.blur.setup',
  'com.huawei.hwstartupguide',
  'com.sonyericsson.startupflagservice',
  'com.asus.provision',
  'com.transsion.setupwizard',
  'com.lg.setupwizard',
  'com.symbol.setupwizard',
];

export const DEFERRED_SETUP_PACKAGES: readonly string[] = [
  'com.google.android.setupwizard.deferred',
  'com.samsung.android.setupwizard.deferred',
  'com.google.android.onetimeinitializer',
  'com.google.android.apps.restore',
  'com.sec.android.easyMover',
];

const WIZARD_HEURISTIC_TOKENS = [
  'setupwizard',
  'secsetupwizard',
  'setup_wizard',
  'startupguide',
  'provision',
  'oobe',
  'deferredsetup',
] as const;

const HOME_LAUNCHER_TOKENS = [
  'launcher',
  'nexuslauncher',
  'trebuchet',
  'quickstep',
  'com.sec.android.app.launcher',
  'com.mi.android.globallauncher',
  'com.oppo.launcher',
  'com.motorola.launcher',
] as const;

const NAVIGATION_ACTION_PRIORITY: Array<{ pattern: RegExp; weight: number; label: string }> = [
  { pattern: /\b(finish|done|get started|start using|complete)\b/i, weight: 100, label: 'finish' },
  { pattern: /\b(skip anyway|skip for now|skip|ignore|no thanks|not now)\b/i, weight: 90, label: 'skip' },
  { pattern: /\b(set up offline|continue offline|use without account|don't copy|dont copy)\b/i, weight: 88, label: 'offline_skip' },
  { pattern: /\b(i agree|agree|accept|allow|understand|got it|ok)\b/i, weight: 80, label: 'agree' },
  { pattern: /\b(more|scroll down)\b/i, weight: 75, label: 'more' },
  { pattern: /\b(next|continue|start|let's go|lets go|begin)\b/i, weight: 70, label: 'next' },
];

const NAVIGATION_RESOURCE_ID_HINTS: Array<{ token: string; weight: number; label: string }> = [
  { token: 'suc_navbar_next', weight: 78, label: 'suc_navbar_next' },
  { token: 'sud_navbar_next', weight: 78, label: 'sud_navbar_next' },
  { token: 'suc_layout_footer', weight: 65, label: 'suc_layout_footer' },
  { token: 'next_button', weight: 76, label: 'next_button' },
  { token: 'skip_button', weight: 86, label: 'skip_button' },
  { token: 'agree_button', weight: 82, label: 'agree_button' },
  { token: 'start_button', weight: 74, label: 'start_button' },
  { token: 'btn_next', weight: 76, label: 'btn_next' },
  { token: 'btn_skip', weight: 86, label: 'btn_skip' },
];

export function sanitizePackageToken(input: string, fallback = DEFAULT_COMPANION_PACKAGE): string {
  const cleaned = (input || '').trim();
  if (/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(cleaned)) {
    return cleaned;
  }
  return fallback;
}

export function sanitizeAndroidComponentName(
  input: string,
  fallback = DEFAULT_ACCESSIBILITY_COMPONENT
): string {
  const cleaned = (input || '').trim();
  if (/^[a-zA-Z][a-zA-Z0-9_.]*\/\.?[a-zA-Z0-9_.$]+$/.test(cleaned)) {
    return cleaned;
  }
  return fallback;
}

export function parseFocusWindowPackage(focusOutput: string): {
  focusedLine: string;
  focusedPackage: string | null;
  focusedActivity: string | null;
} {
  const lines = (focusOutput || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    // Matches forms like: mCurrentFocus=Window{abc u0 com.google.android.setupwizard/com.google.android.setupwizard.MainActivity}
    const compMatch = line.match(/([a-zA-Z][a-zA-Z0-9_.]*)\/([a-zA-Z0-9_.$]+)/);
    if (compMatch) {
      return {
        focusedLine: line,
        focusedPackage: compMatch[1],
        focusedActivity: `${compMatch[1]}/${compMatch[2]}`,
      };
    }
  }

  return {
    focusedLine: lines[0] || '',
    focusedPackage: null,
    focusedActivity: null,
  };
}

export function getMergedSetupWizardWatchlist(extraPackages: string[] = []): string[] {
  const customTargets = loadCustomWizardTargets()
    .filter((t) => t.isEnabled)
    .flatMap((t) => [t.packageName, ...(t.secondaryPackages || [])]);

  return Array.from(
    new Set(
      [...KNOWN_SETUP_WIZARD_PACKAGES, ...DEFERRED_SETUP_PACKAGES, ...customTargets, ...extraPackages]
        .map((p) => p.trim())
        .filter((p) => /^[a-zA-Z][a-zA-Z0-9_.]*$/.test(p))
    )
  );
}

/**
 * Pure multi-signal evaluator determining if an Android device is currently
 * in the 'Setup Wizard' (or 'Deferred Setup') state vs already Provisioned.
 */
export function evaluateSetupWizardSignals(
  raw: SetupWizardRawSignals,
  extraPackages: string[] = [],
  transport: SetupWizardDetectionResult['transport'] = 'HOST_BRIDGE_ADB'
): SetupWizardDetectionResult {
  const provVal = raw.deviceProvisioned.trim();
  const setupVal = raw.userSetupComplete.trim();
  const hasRunVal = (raw.setupWizardHasRun || '').trim();

  const deviceProvisioned = provVal === '1';
  const userSetupComplete = setupVal === '1';
  const setupWizardHasRun = hasRunVal === '1';

  const combinedFocus = [raw.focusedWindowOutput, raw.topActivityOutput || ''].filter(Boolean).join('\n');
  const { focusedLine, focusedPackage, focusedActivity } = parseFocusWindowPackage(combinedFocus);
  const focusLower = `${focusedLine} ${focusedActivity || ''}`.toLowerCase();

  const watchlist = getMergedSetupWizardWatchlist(extraPackages);
  const watchlistLower = new Set(watchlist.map((w) => w.toLowerCase()));
  const deferredLower = new Set(DEFERRED_SETUP_PACKAGES.map((w) => w.toLowerCase()));

  const activeWizardPackages = Array.from(
    new Set(
      (raw.activePidOutput || '')
        .split(/\r?\n/)
        .map((line) => line.trim().split(':')[0]?.trim() || '')
        .filter(Boolean)
    )
  );

  const matchedReasons: string[] = [];
  let wizardScore = 0;
  let deferredScore = 0;

  if (provVal === '0') {
    wizardScore += 35;
    matchedReasons.push('Settings.Global.device_provisioned=0');
  }
  if (setupVal === '0') {
    wizardScore += 35;
    matchedReasons.push('Settings.Secure.user_setup_complete=0');
  }

  if (focusedPackage) {
    const pkgLower = focusedPackage.toLowerCase();
    if (deferredLower.has(pkgLower) || focusLower.includes('deferredsetup')) {
      deferredScore += 55;
      matchedReasons.push(`Foreground window is deferred onboarding (${focusedPackage})`);
    } else if (
      watchlistLower.has(pkgLower) ||
      WIZARD_HEURISTIC_TOKENS.some((tok) => focusLower.includes(tok))
    ) {
      wizardScore += 45;
      matchedReasons.push(`Foreground window focus matches Setup Wizard (${focusedActivity || focusedPackage})`);
    }
  }

  if (activeWizardPackages.length > 0) {
    const hasPrimaryProc = activeWizardPackages.some((p) => !deferredLower.has(p.toLowerCase()));
    if (hasPrimaryProc) {
      wizardScore += 20;
      matchedReasons.push(`Active Setup Wizard process running (${activeWizardPackages.join(', ')})`);
    } else {
      deferredScore += 25;
      matchedReasons.push(`Active deferred setup process running (${activeWizardPackages.join(', ')})`);
    }
  }

  const isHomeFocused = HOME_LAUNCHER_TOKENS.some((t) => focusLower.includes(t));
  if (deviceProvisioned && userSetupComplete && isHomeFocused && wizardScore === 0 && deferredScore === 0) {
    matchedReasons.push(`Device provisioned=1, user_setup_complete=1, launcher focused (${focusedPackage || 'Home'})`);
  }

  let state: DeviceSetupState = 'unknown';
  let confidence = 0;

  if (wizardScore >= 35) {
    state = 'setup_wizard';
    confidence = Math.min(100, wizardScore);
  } else if (deferredScore >= 40) {
    state = 'deferred_setup';
    confidence = Math.min(100, deferredScore + (userSetupComplete ? 20 : 0));
  } else if (deviceProvisioned && userSetupComplete) {
    state = 'provisioned';
    confidence = isHomeFocused ? 98 : 88;
  } else if (provVal === 'null' || setupVal === 'null' || (!provVal && !setupVal)) {
    state = focusedPackage && WIZARD_HEURISTIC_TOKENS.some((t) => focusLower.includes(t))
      ? 'setup_wizard'
      : 'unknown';
    confidence = state === 'setup_wizard' ? 65 : 20;
  } else {
    state = !deviceProvisioned || !userSetupComplete ? 'setup_wizard' : 'provisioned';
    confidence = 60;
  }

  const inSetupWizard = state === 'setup_wizard' || state === 'deferred_setup';
  const recommendedAction: SetupWizardDetectionResult['recommendedAction'] =
    state === 'setup_wizard'
      ? 'navigate_or_exit'
      : state === 'deferred_setup'
        ? 'dismiss_deferred'
        : state === 'provisioned'
          ? 'none'
          : 'connect_hardware';

  return {
    checkedAtIso: new Date().toISOString(),
    transport,
    state,
    inSetupWizard,
    confidence,
    deviceProvisioned,
    userSetupComplete,
    setupWizardHasRun,
    focusedWindow: focusedLine || '(unavailable)',
    focusedPackage,
    activeWizardPackages,
    matchedReasons,
    recommendedAction,
  };
}

/**
 * Parses Settings.Secure.enabled_accessibility_services (`:`-delimited components).
 */
export function parseEnabledAccessibilityServices(rawValue: string): string[] {
  const cleaned = (rawValue || '').trim();
  if (!cleaned || cleaned === 'null' || cleaned === 'none') return [];
  return Array.from(
    new Set(
      cleaned
        .split(':')
        .map((entry) => entry.trim())
        .filter((entry) => entry.includes('/'))
    )
  );
}

/**
 * Normalizes `pkg/.cls` vs `pkg/pkg.cls` component forms for equality comparisons.
 */
export function normalizeComponentName(component: string): string {
  const clean = (component || '').trim();
  const slashIdx = clean.indexOf('/');
  if (slashIdx <= 0) return clean;
  const pkg = clean.slice(0, slashIdx);
  const cls = clean.slice(slashIdx + 1);
  if (cls.startsWith('.')) {
    return `${pkg}/${pkg}${cls}`;
  }
  return clean;
}

export function isAccessibilityComponentEnabled(
  enabledList: string[],
  targetComponent: string
): boolean {
  const normalizedTarget = normalizeComponentName(targetComponent);
  return enabledList.some(
    (entry) =>
      entry === targetComponent ||
      normalizeComponentName(entry) === normalizedTarget
  );
}

/**
 * Adds or removes an AccessibilityService component from `enabled_accessibility_services`
 * without clobbering existing services (e.g., TalkBack or enterprise assistants).
 */
export function buildMergedAccessibilityServicesValue(
  existingRaw: string,
  targetComponent: string,
  enable: boolean
): string {
  const safeTarget = sanitizeAndroidComponentName(targetComponent);
  const current = parseEnabledAccessibilityServices(existingRaw);
  const normalizedTarget = normalizeComponentName(safeTarget);

  const filtered = current.filter(
    (item) => item !== safeTarget && normalizeComponentName(item) !== normalizedTarget
  );

  if (enable) {
    filtered.push(safeTarget);
  }

  return filtered.length > 0 ? filtered.join(':') : 'null';
}

/**
 * Pure parser for `uiautomator dump` XML nodes to find actionable Setup Wizard
 * navigation controls (Next, Skip, Agree, More, Continue, Finish, Set up offline).
 */
export function parseUiAutomatorNodes(xmlContent: string): UiAutomatorClickableNode[] {
  if (!xmlContent || !xmlContent.includes('<node')) return [];

  const nodeRegex = /<node\b([^>]+?)\/?>/g;
  const attrRegex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  const candidates: UiAutomatorClickableNode[] = [];

  let match: RegExpExecArray | null;
  while ((match = nodeRegex.exec(xmlContent)) !== null) {
    const attrs: Record<string, string> = {};
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRegex.exec(match[1])) !== null) {
      attrs[attrMatch[1]] = attrMatch[2];
    }

    const enabled = attrs['enabled'] !== 'false';
    const clickable = attrs['clickable'] === 'true';
    const text = (attrs['text'] || '').trim();
    const contentDesc = (attrs['content-desc'] || '').trim();
    const resourceId = (attrs['resource-id'] || '').trim();
    const className = (attrs['class'] || '').trim();
    const packageName = (attrs['package'] || '').trim();
    const boundsRaw = attrs['bounds'] || '';

    const boundsMatch = boundsRaw.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/);
    if (!enabled || !boundsMatch) continue;

    const left = Number(boundsMatch[1]);
    const top = Number(boundsMatch[2]);
    const right = Number(boundsMatch[3]);
    const bottom = Number(boundsMatch[4]);
    if (right <= left || bottom <= top) continue;

    const combinedText = `${text} ${contentDesc}`.trim();
    let score = 0;
    let matchedKeyword = '';

    for (const rule of NAVIGATION_ACTION_PRIORITY) {
      if (combinedText && rule.pattern.test(combinedText)) {
        score = rule.weight;
        matchedKeyword = rule.label;
        break;
      }
    }

    if (score === 0 && resourceId) {
      const idLower = resourceId.toLowerCase();
      for (const hint of NAVIGATION_RESOURCE_ID_HINTS) {
        if (idLower.includes(hint.token)) {
          score = hint.weight;
          matchedKeyword = hint.label;
          break;
        }
      }
    }

    if (score === 0) continue;

    // Slight boost if node is directly clickable button rather than plain text label
    if (clickable) score += 10;
    if (className.toLowerCase().includes('button')) score += 5;

    candidates.push({
      text,
      contentDesc,
      resourceId,
      className,
      packageName,
      bounds: { left, top, right, bottom },
      centerX: Math.round((left + right) / 2),
      centerY: Math.round((top + bottom) / 2),
      score,
      matchedKeyword,
    });
  }

  return candidates.sort((a, b) => b.score - a.score);
}

const MANDATORY_FRP_TEXT_RULES: Array<{ pattern: RegExp; signal: string }> = [
  { pattern: /\bthis device was reset\b/i, signal: 'FRP reset lock notice ("This device was reset")' },
  { pattern: /\bpreviously synced on this device\b/i, signal: 'Synced Google Account requirement' },
  { pattern: /\bverify your account\b/i, signal: 'Mandatory "Verify your account" prompt' },
  { pattern: /\bverify it['’]?s you\b/i, signal: 'Identity verification lock ("Verify it\'s you")' },
  {
    pattern: /\ban unauthorized attempt (?:was|has been) made to reset your device\b/i,
    signal: 'OEM Factory Reset Protection warning',
  },
  { pattern: /\bverify (?:the )?(?:previous |synced )?(?:google )?account\b/i, signal: 'Previous Google account verification lock' },
  { pattern: /\benter (?:your )?previous pin\b/i, signal: 'Post-reset previous PIN challenge' },
];

const ENTERPRISE_VERIFICATION_TEXT_RULES: Array<{ pattern: RegExp; signal: string }> = [
  {
    pattern: /\bthis device belongs to your (?:it|organization|company|admin)\b/i,
    signal: 'Organization-owned device notice',
  },
  {
    pattern: /\bmanaged by your (?:organization|company|it admin)\b/i,
    signal: 'Managed organization enrollment screen',
  },
  { pattern: /\bzero-touch enrollment\b/i, signal: 'Google Zero-Touch Enrollment screen' },
];

const OPTIONAL_SIGNIN_TEXT_RULES: Array<{ pattern: RegExp; signal: string }> = [
  { pattern: /\bsign in\b/i, signal: 'Google Sign-in screen' },
  { pattern: /\bwith your google account\b/i, signal: 'Google Account sign-in prompt' },
  { pattern: /\badd your account\b/i, signal: 'Add account onboarding step' },
];

/**
 * Inspects a UiAutomator XML dump and focused window/activity string to distinguish
 * mandatory Factory Reset Protection (FRP) or enterprise verification locks (which must
 * pause automation safely) from optional Setup Wizard sign-in screens that expose Skip/Offline.
 */
export function inspectUiHierarchyForAccountLock(
  xmlContent: string,
  focusedActivityOrPackage?: string | null
): AccountVerificationScreenGuard {
  const focusLower = (focusedActivityOrPackage || '').toLowerCase();
  const clickableNodes = parseUiAutomatorNodes(xmlContent);
  const hasSkipOrOfflineOption = clickableNodes.some(
    (node) => node.matchedKeyword === 'skip' || node.matchedKeyword === 'offline_skip'
  );

  const visibleTexts: string[] = [];
  const packages = new Set<string>();
  const resourceIds: string[] = [];

  if (xmlContent && xmlContent.includes('<node')) {
    const nodeRegex = /<node\b([^>]+?)\/?>/g;
    const attrRegex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
    let match: RegExpExecArray | null;
    while ((match = nodeRegex.exec(xmlContent)) !== null) {
      const attrs: Record<string, string> = {};
      let attrMatch: RegExpExecArray | null;
      while ((attrMatch = attrRegex.exec(match[1])) !== null) {
        attrs[attrMatch[1]] = attrMatch[2];
      }
      if (attrs['text']) visibleTexts.push(attrs['text'].trim());
      if (attrs['content-desc']) visibleTexts.push(attrs['content-desc'].trim());
      if (attrs['package']) packages.add(attrs['package'].trim().toLowerCase());
      if (attrs['resource-id']) resourceIds.push(attrs['resource-id'].trim().toLowerCase());
    }
  }

  const combinedText = visibleTexts.join(' \n ');
  const frpSignals: string[] = [];
  for (const rule of MANDATORY_FRP_TEXT_RULES) {
    if (rule.pattern.test(combinedText)) {
      frpSignals.push(rule.signal);
    }
  }

  if (
    /\buse my google account instead\b/i.test(combinedText) &&
    (!hasSkipOrOfflineOption || frpSignals.length > 0)
  ) {
    frpSignals.push('Post-reset Google account fallback challenge');
  }

  if (
    focusLower.includes('frp') ||
    focusLower.includes('factoryresetprotection') ||
    focusLower.includes('accountrequired') ||
    resourceIds.some((id) => id.includes('frp'))
  ) {
    frpSignals.push(`FRP component active (${focusedActivityOrPackage || 'frp_ui'})`);
  }

  const isGmsAuthContext =
    packages.has('com.google.android.gms') ||
    focusLower.includes('com.google.android.gms/.auth') ||
    focusLower.includes('gms.auth');

  if (frpSignals.length > 0) {
    return {
      kind: 'mandatory_frp_lock',
      shouldPauseAutomation: true,
      matchedSignals: Array.from(new Set(frpSignals)),
      hasSkipOrOfflineOption,
      operatorActionRequired:
        'Factory Reset Protection (FRP) screen detected. Automation paused safely: sign in with the previously synced Google Account on-device or complete authorized enterprise unclaim before continuing.',
    };
  }

  const enterpriseSignals: string[] = [];
  for (const rule of ENTERPRISE_VERIFICATION_TEXT_RULES) {
    if (rule.pattern.test(combinedText)) {
      enterpriseSignals.push(rule.signal);
    }
  }
  if (
    packages.has('com.google.android.apps.work.oobconfig') ||
    focusLower.includes('com.google.android.apps.work.oobconfig')
  ) {
    enterpriseSignals.push('Zero-Touch / Work oobconfig provisioning package active');
  }

  if (enterpriseSignals.length > 0) {
    return {
      kind: 'enterprise_account_verification',
      shouldPauseAutomation: true,
      matchedSignals: Array.from(new Set(enterpriseSignals)),
      hasSkipOrOfflineOption,
      operatorActionRequired:
        'Enterprise or Zero-Touch verification screen detected. Automation paused safely: sign in with an authorized work account or unclaim the device in your MDM / Zero-Touch portal.',
    };
  }

  const optionalSignals: string[] = [];
  for (const rule of OPTIONAL_SIGNIN_TEXT_RULES) {
    if (rule.pattern.test(combinedText)) {
      optionalSignals.push(rule.signal);
    }
  }

  if ((optionalSignals.length > 0 || isGmsAuthContext) && !hasSkipOrOfflineOption) {
    return {
      kind: 'mandatory_frp_lock',
      shouldPauseAutomation: true,
      matchedSignals: Array.from(
        new Set([
          ...optionalSignals,
          'Account authentication prompt active without Skip or Offline option',
        ])
      ),
      hasSkipOrOfflineOption: false,
      operatorActionRequired:
        'Google account verification prompt detected with no Skip/Offline option. Automation paused safely so the operator can authenticate on-device.',
    };
  }

  if (optionalSignals.length > 0 || (isGmsAuthContext && hasSkipOrOfflineOption)) {
    return {
      kind: 'optional_google_signin',
      shouldPauseAutomation: false,
      matchedSignals: Array.from(
        new Set([...optionalSignals, 'Skip or Set up offline button present'])
      ),
      hasSkipOrOfflineOption: true,
      operatorActionRequired:
        'Optional Google sign-in prompt detected with Skip/Offline available; safe to continue Setup Wizard navigation.',
    };
  }

  return {
    kind: 'none',
    shouldPauseAutomation: false,
    matchedSignals: [],
    hasSkipOrOfflineOption,
    operatorActionRequired: '',
  };
}

/**
 * Probes attached device (via Native WebView bridge or ADB) to determine
 * whether it is currently in the 'Setup Wizard' state.
 */
export async function detectSetupWizardState(opts?: {
  extraPackages?: string[];
}): Promise<SetupWizardDetectionResult> {
  if (isNativeWebViewAvailable()) {
    const rpcRes = dispatchNativeWebViewProtocol('exec_directive', {
      action: 'DETECT_SETUP_WIZARD',
      extraPackages: opts?.extraPackages || [],
    });
    if (rpcRes.ok && rpcRes.stdout) {
      try {
        const parsed = JSON.parse(rpcRes.stdout) as Partial<SetupWizardDetectionResult>;
        if (parsed && parsed.state) {
          return {
            checkedAtIso: new Date().toISOString(),
            transport: 'NATIVE_WEBVIEW',
            state: parsed.state,
            inSetupWizard: Boolean(parsed.inSetupWizard),
            confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 90,
            deviceProvisioned: Boolean(parsed.deviceProvisioned),
            userSetupComplete: Boolean(parsed.userSetupComplete),
            setupWizardHasRun: Boolean(parsed.setupWizardHasRun),
            focusedWindow: String(parsed.focusedWindow || ''),
            focusedPackage: parsed.focusedPackage ? String(parsed.focusedPackage) : null,
            activeWizardPackages: Array.isArray(parsed.activeWizardPackages)
              ? parsed.activeWizardPackages.map(String)
              : [],
            matchedReasons: Array.isArray(parsed.matchedReasons)
              ? parsed.matchedReasons.map(String)
              : [],
            recommendedAction: parsed.recommendedAction || 'none',
          };
        }
      } catch {
        // Fall through to shell-based detection
      }
    }
  }

  const conn = await isAnyHardwareConnected();
  if (!conn.connected) {
    return {
      checkedAtIso: new Date().toISOString(),
      transport: 'NONE',
      state: 'unknown',
      inSetupWizard: false,
      confidence: 0,
      deviceProvisioned: false,
      userSetupComplete: false,
      setupWizardHasRun: false,
      focusedWindow: '(no hardware connected)',
      focusedPackage: null,
      activeWizardPackages: [],
      matchedReasons: ['Connect a target handset via WebUSB ADB or Host Bridge to inspect live Setup Wizard state.'],
      recommendedAction: 'connect_hardware',
      error: 'No active Android transport connected.',
    };
  }

  const watchlist = getMergedSetupWizardWatchlist(opts?.extraPackages || []);
  const [provRes, setupRes, hasRunRes, focusRes, topActRes, pidRes] = await Promise.all([
    executeLiveAdbShell('settings get global device_provisioned'),
    executeLiveAdbShell('settings get secure user_setup_complete'),
    executeLiveAdbShell('settings get global setup_wizard_has_run'),
    executeLiveAdbShell('dumpsys window displays 2>/dev/null | grep -E "mCurrentFocus|mFocusedApp" | head -n 4'),
    executeLiveAdbShell('dumpsys activity activities 2>/dev/null | grep -E "mResumedActivity|topResumedActivity" | head -n 3'),
    executeLiveAdbShell(
      `for p in ${watchlist.join(' ')}; do pid=$(pidof "$p" 2>/dev/null); if [ -n "$pid" ]; then echo "$p:$pid"; fi; done`
    ),
  ]);

  const transport: SetupWizardDetectionResult['transport'] =
    provRes.transport === 'WEBUSB_ADB'
      ? 'WEBUSB_ADB'
      : provRes.transport === 'NATIVE_WEBVIEW'
        ? 'NATIVE_WEBVIEW'
        : provRes.transport === 'HOST_BRIDGE_ADB'
          ? 'HOST_BRIDGE_ADB'
          : 'NONE';

  return evaluateSetupWizardSignals(
    {
      deviceProvisioned: provRes.stdout || '',
      userSetupComplete: setupRes.stdout || '',
      setupWizardHasRun: hasRunRes.stdout || '',
      focusedWindowOutput: focusRes.stdout || '',
      topActivityOutput: topActRes.stdout || '',
      activePidOutput: pidRes.stdout || '',
    },
    opts?.extraPackages || [],
    transport
  );
}

/**
 * Checks whether Android Accessibility permission & service binding are active
 * for the PowerStage Companion AccessibilityService.
 */
export async function getAccessibilityPermissionStatus(
  targetComponent = DEFAULT_ACCESSIBILITY_COMPONENT
): Promise<AccessibilityPermissionStatus> {
  const safeComponent = sanitizeAndroidComponentName(targetComponent);
  const targetPkg = sanitizePackageToken(safeComponent.split('/')[0]);

  if (isNativeWebViewAvailable()) {
    const rpcRes = dispatchNativeWebViewProtocol('exec_directive', {
      action: 'CHECK_ACCESSIBILITY_PERMISSION',
      component: safeComponent,
    });
    if (rpcRes.ok && rpcRes.stdout) {
      try {
        const parsed = JSON.parse(rpcRes.stdout) as Partial<AccessibilityPermissionStatus>;
        const enabledServices = Array.isArray(parsed.enabledServices)
          ? parsed.enabledServices.map(String)
          : parseEnabledAccessibilityServices(String(parsed.rawSettingValue || ''));
        return {
          checkedAtIso: new Date().toISOString(),
          transport: 'NATIVE_WEBVIEW',
          accessibilityEnabled: Boolean(parsed.accessibilityEnabled),
          isTargetServiceEnabled:
            typeof parsed.isTargetServiceEnabled === 'boolean'
              ? parsed.isTargetServiceEnabled
              : isAccessibilityComponentEnabled(enabledServices, safeComponent),
          targetComponent: safeComponent,
          enabledServices,
          rawSettingValue: String(parsed.rawSettingValue || ''),
          writeSecureSettingsGranted: Boolean(parsed.writeSecureSettingsGranted),
        };
      } catch {
        // Fall through to ADB shell check
      }
    }
  }

  const conn = await isAnyHardwareConnected();
  if (!conn.connected) {
    return {
      checkedAtIso: new Date().toISOString(),
      transport: 'NONE',
      accessibilityEnabled: false,
      isTargetServiceEnabled: false,
      targetComponent: safeComponent,
      enabledServices: [],
      rawSettingValue: '',
      writeSecureSettingsGranted: false,
      error: 'No active Android transport connected.',
    };
  }

  const [enabledFlagRes, servicesRes, permRes] = await Promise.all([
    executeLiveAdbShell('settings get secure accessibility_enabled'),
    executeLiveAdbShell('settings get secure enabled_accessibility_services'),
    executeLiveAdbShell(
      `dumpsys package ${targetPkg} 2>/dev/null | grep -E "android.permission.WRITE_SECURE_SETTINGS: granted=" | head -n 1`
    ),
  ]);

  const rawSettingValue = (servicesRes.stdout || '').trim();
  const enabledServices = parseEnabledAccessibilityServices(rawSettingValue);
  const accessibilityEnabled = (enabledFlagRes.stdout || '').trim() === '1';
  const isTargetServiceEnabled =
    accessibilityEnabled && isAccessibilityComponentEnabled(enabledServices, safeComponent);
  const writeSecureSettingsGranted = (permRes.stdout || '').includes('granted=true');

  const transport: AccessibilityPermissionStatus['transport'] =
    servicesRes.transport === 'WEBUSB_ADB'
      ? 'WEBUSB_ADB'
      : servicesRes.transport === 'NATIVE_WEBVIEW'
        ? 'NATIVE_WEBVIEW'
        : servicesRes.transport === 'HOST_BRIDGE_ADB'
          ? 'HOST_BRIDGE_ADB'
          : 'NONE';

  return {
    checkedAtIso: new Date().toISOString(),
    transport,
    accessibilityEnabled,
    isTargetServiceEnabled,
    targetComponent: safeComponent,
    enabledServices,
    rawSettingValue,
    writeSecureSettingsGranted,
  };
}

/**
 * Requests and applies Android Accessibility permissions for Setup Wizard navigation:
 * - Over Native WebView: opens Accessibility Settings with service highlight OR commits via WRITE_SECURE_SETTINGS.
 * - Over ADB: grants WRITE_SECURE_SETTINGS and non-destructively enables the AccessibilityService component
 *   (or launches `Settings.ACTION_ACCESSIBILITY_SETTINGS` for interactive operator confirmation).
 */
export async function requestAccessibilityPermission(opts?: {
  targetComponent?: string;
  strategy?: 'auto_adb_then_ui' | 'adb_secure_settings' | 'settings_ui';
}): Promise<RequestAccessibilityPermissionResult> {
  const safeComponent = sanitizeAndroidComponentName(
    opts?.targetComponent || DEFAULT_ACCESSIBILITY_COMPONENT
  );
  const targetPkg = sanitizePackageToken(safeComponent.split('/')[0]);
  const strategy = opts?.strategy || 'auto_adb_then_ui';

  if (isNativeWebViewAvailable()) {
    const rpcRes = dispatchNativeWebViewProtocol('exec_directive', {
      action: 'REQUEST_ACCESSIBILITY_PERMISSION',
      component: safeComponent,
      strategy,
    });
    const status = await getAccessibilityPermissionStatus(safeComponent);
    return {
      ok: rpcRes.ok,
      method: 'native_webview',
      status,
      message: rpcRes.stdout || rpcRes.error || 'Dispatched Accessibility permission request on-device.',
    };
  }

  const currentStatus = await getAccessibilityPermissionStatus(safeComponent);
  if (currentStatus.transport === 'NONE') {
    return {
      ok: false,
      method: 'failed',
      status: currentStatus,
      message: 'Connect a handset via WebUSB ADB or Host Companion Bridge before requesting Accessibility permission.',
    };
  }

  if (currentStatus.isTargetServiceEnabled && strategy !== 'settings_ui') {
    return {
      ok: true,
      method: 'already_enabled',
      status: currentStatus,
      message: `AccessibilityService ${safeComponent} is already active.`,
    };
  }

  if (strategy === 'settings_ui') {
    const cmd = 'am start -W -a android.settings.ACCESSIBILITY_SETTINGS';
    const res = await executeLiveAdbShell(cmd);
    const refreshed = await getAccessibilityPermissionStatus(safeComponent);
    return {
      ok: res.ok,
      method: res.ok ? 'android_settings_intent' : 'failed',
      status: refreshed,
      message: res.ok
        ? 'Opened Android Accessibility Settings on device for user approval.'
        : res.error || 'Could not launch Android Accessibility Settings.',
      executedCommand: cmd,
    };
  }

  // Strategy: grant WRITE_SECURE_SETTINGS and non-destructively append component to enabled_accessibility_services
  const mergedServices = buildMergedAccessibilityServicesValue(
    currentStatus.rawSettingValue,
    safeComponent,
    true
  );

  const cmd = [
    `pm grant ${targetPkg} android.permission.WRITE_SECURE_SETTINGS 2>/dev/null || true`,
    `settings put secure enabled_accessibility_services "${mergedServices}"`,
    'settings put secure accessibility_enabled 1',
  ].join(' && ');

  const execRes = await executeLiveAdbShell(cmd);
  const afterStatus = await getAccessibilityPermissionStatus(safeComponent);

  if (execRes.ok && afterStatus.isTargetServiceEnabled) {
    return {
      ok: true,
      method: 'adb_secure_settings',
      status: afterStatus,
      message: `Granted WRITE_SECURE_SETTINGS and activated ${safeComponent} without disturbing existing accessibility services.`,
      executedCommand: cmd,
    };
  }

  // Fallback to launching Settings.ACTION_ACCESSIBILITY_SETTINGS on screen if secure settings write was restricted
  if (strategy === 'auto_adb_then_ui') {
    const fallbackCmd = 'am start -W -a android.settings.ACCESSIBILITY_SETTINGS';
    const uiRes = await executeLiveAdbShell(fallbackCmd);
    const refreshed = await getAccessibilityPermissionStatus(safeComponent);
    return {
      ok: uiRes.ok,
      method: uiRes.ok ? 'android_settings_intent' : 'failed',
      status: refreshed,
      message: uiRes.ok
        ? `ADB secure-settings write was restricted; opened Accessibility Settings UI so the operator can toggle ${safeComponent}.`
        : uiRes.error || execRes.error || 'Accessibility permission request failed.',
      executedCommand: `${cmd} || ${fallbackCmd}`,
    };
  }

  return {
    ok: false,
    method: 'failed',
    status: afterStatus,
    message: execRes.error || 'Failed to enable AccessibilityService via secure settings.',
    executedCommand: cmd,
  };
}

/**
 * Programmatically navigates through visible Setup Wizard screens (Next / Skip / Agree / Finish)
 * using Accessibility / UI hierarchy inspection, or exits the Setup Wizard directly.
 * Always pauses safely if a mandatory Factory Reset Protection (FRP) or enterprise account
 * verification lock screen is detected.
 */
export async function navigateOrExitSetupWizardViaAccessibility(opts?: {
  mode?: AccessibilityNavigationMode;
  targetWizardPackage?: string;
  maxSteps?: number;
  targetComponent?: string;
  shellExecutor?: (cmd: string) => Promise<{
    ok: boolean;
    stdout: string;
    stderr?: string;
    error?: string;
    transport?: string;
  }>;
}): Promise<SetupWizardNavigationResult> {
  const mode: AccessibilityNavigationMode = opts?.mode || 'auto';
  const maxSteps = Math.max(1, Math.min(12, opts?.maxSteps ?? 6));
  const safeWizardPkg = opts?.targetWizardPackage
    ? sanitizePackageToken(opts.targetWizardPackage, 'com.google.android.setupwizard')
    : 'com.google.android.setupwizard';
  const safeComponent = sanitizeAndroidComponentName(
    opts?.targetComponent || DEFAULT_ACCESSIBILITY_COMPONENT
  );
  const exec = opts?.shellExecutor || executeLiveAdbShell;

  const detectViaExec = async (): Promise<SetupWizardDetectionResult> => {
    if (!opts?.shellExecutor) {
      return detectSetupWizardState({ extraPackages: [safeWizardPkg] });
    }
    const watchlist = getMergedSetupWizardWatchlist([safeWizardPkg]);
    const [provRes, setupRes, hasRunRes, focusRes, topActRes, pidRes] = await Promise.all([
      exec('settings get global device_provisioned'),
      exec('settings get secure user_setup_complete'),
      exec('settings get global setup_wizard_has_run'),
      exec('dumpsys window displays 2>/dev/null | grep -E "mCurrentFocus|mFocusedApp" | head -n 4'),
      exec('dumpsys activity activities 2>/dev/null | grep -E "mResumedActivity|topResumedActivity" | head -n 3'),
      exec(`for p in ${watchlist.join(' ')}; do pid=$(pidof "$p" 2>/dev/null); if [ -n "$pid" ]; then echo "$p:$pid"; fi; done`),
    ]);
    return evaluateSetupWizardSignals(
      {
        deviceProvisioned: provRes.stdout || '',
        userSetupComplete: setupRes.stdout || '',
        setupWizardHasRun: hasRunRes.stdout || '',
        focusedWindowOutput: focusRes.stdout || '',
        topActivityOutput: topActRes.stdout || '',
        activePidOutput: pidRes.stdout || '',
      },
      [safeWizardPkg],
      'HOST_BRIDGE_ADB'
    );
  };

  const beforeDetection = await detectViaExec();

  if (!opts?.shellExecutor && isNativeWebViewAvailable()) {
    const rpcRes = dispatchNativeWebViewProtocol('exec_directive', {
      action: 'NAVIGATE_OR_EXIT_SETUP',
      mode,
      targetWizardPackage: safeWizardPkg,
      component: safeComponent,
    });
    const afterDetection = await detectViaExec();
    return {
      ok: rpcRes.ok,
      mode,
      exitedSetupWizard: !afterDetection.inSetupWizard,
      stepsExecuted: [
        {
          step: 1,
          action: mode === 'exit_direct' ? 'global_home' : 'tap_node',
          label: 'Native AccessibilityService Dispatch',
          packageName: safeWizardPkg,
          command: `PowerStageNative.dispatchProtocol(NAVIGATE_OR_EXIT_SETUP, mode=${mode})`,
          ok: rpcRes.ok,
        },
      ],
      beforeDetection,
      afterDetection,
      message: rpcRes.stdout || rpcRes.error || 'Dispatched on-device Accessibility Setup Wizard navigation.',
      error: rpcRes.ok ? undefined : rpcRes.error,
    };
  }

  if (beforeDetection.transport === 'NONE') {
    return {
      ok: false,
      mode,
      exitedSetupWizard: false,
      stepsExecuted: [],
      beforeDetection,
      afterDetection: beforeDetection,
      message: 'Connect a device via WebUSB ADB or Host Bridge first.',
      error: 'No active Android transport connected.',
    };
  }

  const stepsExecuted: SetupWizardNavigationStepResult[] = [];
  let lastDumpedXml = '';

  const buildPausedResult = (
    guard: AccountVerificationScreenGuard,
    stepNum: number
  ): SetupWizardNavigationResult => {
    stepsExecuted.push({
      step: stepNum,
      action: 'paused_for_verification',
      label:
        guard.kind === 'enterprise_account_verification'
          ? 'Paused: Enterprise Account Verification'
          : 'Paused: FRP / Account Verification Lock',
      packageName: beforeDetection.focusedPackage || undefined,
      command: 'GUARDRAIL_HALT_ON_FRP_OR_ACCOUNT_LOCK',
      ok: false,
    });
    return {
      ok: false,
      mode,
      exitedSetupWizard: false,
      pausedForAccountVerification: guard,
      stepsExecuted,
      beforeDetection,
      afterDetection: beforeDetection,
      message: guard.operatorActionRequired,
      error: guard.operatorActionRequired,
    };
  };

  // Step 1: Traverse UI hierarchy via Accessibility-backed uiautomator dump when stepping through UI
  if (mode === 'navigate_steps' || mode === 'auto') {
    for (let step = 1; step <= maxSteps; step++) {
      const dumpRes = await exec(
        'uiautomator dump /data/local/tmp/ps_setup_tree.xml >/dev/null 2>&1 && cat /data/local/tmp/ps_setup_tree.xml && rm -f /data/local/tmp/ps_setup_tree.xml'
      );
      lastDumpedXml = dumpRes.stdout || '';

      const lockGuard = inspectUiHierarchyForAccountLock(
        lastDumpedXml,
        beforeDetection.focusedWindow
      );
      if (lockGuard.shouldPauseAutomation) {
        return buildPausedResult(lockGuard, step);
      }

      const nodes = parseUiAutomatorNodes(lastDumpedXml);
      const topCandidate = nodes[0];
      if (!topCandidate) {
        break;
      }

      const tapCmd = `input tap ${topCandidate.centerX} ${topCandidate.centerY}`;
      const tapRes = await exec(tapCmd);
      stepsExecuted.push({
        step,
        action: 'tap_node',
        label: topCandidate.text || topCandidate.contentDesc || topCandidate.matchedKeyword,
        packageName: topCandidate.packageName || undefined,
        coordinates: { x: topCandidate.centerX, y: topCandidate.centerY },
        command: tapCmd,
        ok: tapRes.ok,
      });

      if (!tapRes.ok) break;
      await new Promise((r) => setTimeout(r, opts?.shellExecutor ? 10 : 650));

      const midCheck = await detectViaExec();
      if (!midCheck.inSetupWizard) {
        return {
          ok: true,
          mode,
          exitedSetupWizard: true,
          stepsExecuted,
          beforeDetection,
          afterDetection: midCheck,
          message: `Completed Setup Wizard via ${stepsExecuted.length} Accessibility UI navigation step(s).`,
        };
      }
    }
  }

  // Guardrail check before direct exit: never issue OOBE exit flags if FRP or enterprise verification is on screen
  if (mode === 'exit_direct' || mode === 'auto') {
    if (!lastDumpedXml) {
      const directDump = await exec(
        'uiautomator dump /data/local/tmp/ps_setup_tree.xml >/dev/null 2>&1 && cat /data/local/tmp/ps_setup_tree.xml && rm -f /data/local/tmp/ps_setup_tree.xml'
      );
      lastDumpedXml = directDump.stdout || '';
    }
    const preExitGuard = inspectUiHierarchyForAccountLock(
      lastDumpedXml,
      beforeDetection.focusedWindow
    );
    if (preExitGuard.shouldPauseAutomation) {
      return buildPausedResult(preExitGuard, stepsExecuted.length + 1);
    }

    const activeWizards = Array.from(
      new Set([
        safeWizardPkg,
        ...beforeDetection.activeWizardPackages,
        ...(beforeDetection.focusedPackage && beforeDetection.inSetupWizard
          ? [beforeDetection.focusedPackage]
          : []),
      ])
    ).map((p) => sanitizePackageToken(p, safeWizardPkg));

    const exitCmd = [
      'settings put global device_provisioned 1',
      'settings put secure user_setup_complete 1',
      'settings put global setup_wizard_has_run 1 2>/dev/null || true',
      ...activeWizards.map((p) => `am force-stop ${p} 2>/dev/null || true`),
      'am start -n com.google.android.setupwizard/.SetupWizardExitActivity 2>/dev/null || true',
      'am start -W -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000',
    ].join(' && ');

    const exitRes = await exec(exitCmd);
    stepsExecuted.push({
      step: stepsExecuted.length + 1,
      action: 'exit_activity',
      label: 'Commit Setup Flags + Launch Exit/Home',
      packageName: safeWizardPkg,
      command: exitCmd,
      ok: exitRes.ok,
    });
  }

  const afterDetection = await detectViaExec();
  const exitedSetupWizard = !afterDetection.inSetupWizard;

  return {
    ok: stepsExecuted.some((s) => s.ok),
    mode,
    exitedSetupWizard,
    stepsExecuted,
    beforeDetection,
    afterDetection,
    message: exitedSetupWizard
      ? `Device exited Setup Wizard state (${stepsExecuted.length} action(s) executed).`
      : `Executed ${stepsExecuted.length} navigation step(s); current state: ${afterDetection.state}.`,
  };
}
