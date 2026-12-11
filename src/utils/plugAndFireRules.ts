/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Plug-and-Fire Autonomous Trigger Rules Engine.
 * Evaluates attached USB / ADB / Wi-Fi / Host devices immediately and executes
 * armed Custom Scripts with per-serial cooldown de-duplication.
 */

export type PlugAndFireVendorFilter =
  | 'any'
  | 'samsung'
  | 'google'
  | 'motorola'
  | 'xiaomi'
  | 'apple';

export type PlugAndFireTransportFilter = 'any' | 'usb' | 'wifi' | 'host';

export interface PlugAndFireRule {
  id: string;
  name: string;
  enabled: boolean;
  scriptId: string;
  matchVendor: PlugAndFireVendorFilter;
  matchSetupWizardOnly: boolean;
  matchTransport: PlugAndFireTransportFilter;
  cooldownSec: number;
  runCount: number;
  lastFiredAtIso?: string;
  lastMatchedSerial?: string;
  lastFiredAtBySerial: Record<string, number>;
}

export interface AttachedDeviceSignal {
  serial: string;
  vendorOrModel: string;
  transport: 'usb' | 'wifi' | 'host';
  inSetupWizard?: boolean;
}

const STORAGE_KEY = 'powerstage_plug_and_fire_rules_v1';

export function sanitizePlugAndFireRule(
  raw: Partial<PlugAndFireRule>
): PlugAndFireRule | null {
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
  const scriptId = typeof raw.scriptId === 'string' ? raw.scriptId.trim().slice(0, 96) : '';
  if (!name || !scriptId) return null;

  const allowedVendors: PlugAndFireVendorFilter[] = [
    'any',
    'samsung',
    'google',
    'motorola',
    'xiaomi',
    'apple',
  ];
  const allowedTransports: PlugAndFireTransportFilter[] = ['any', 'usb', 'wifi', 'host'];

  const id =
    typeof raw.id === 'string' && raw.id.trim().length > 0
      ? raw.id.trim().slice(0, 64)
      : `pnf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  return {
    id,
    name,
    enabled: raw.enabled !== false,
    scriptId,
    matchVendor: allowedVendors.includes(raw.matchVendor as PlugAndFireVendorFilter)
      ? (raw.matchVendor as PlugAndFireVendorFilter)
      : 'any',
    matchSetupWizardOnly: Boolean(raw.matchSetupWizardOnly),
    matchTransport: allowedTransports.includes(
      raw.matchTransport as PlugAndFireTransportFilter
    )
      ? (raw.matchTransport as PlugAndFireTransportFilter)
      : 'any',
    cooldownSec: Math.max(5, Math.min(3600, Math.round(Number(raw.cooldownSec) || 45))),
    runCount: Math.max(0, Math.round(Number(raw.runCount) || 0)),
    lastFiredAtIso: typeof raw.lastFiredAtIso === 'string' ? raw.lastFiredAtIso : undefined,
    lastMatchedSerial:
      typeof raw.lastMatchedSerial === 'string' ? raw.lastMatchedSerial : undefined,
    lastFiredAtBySerial:
      raw.lastFiredAtBySerial && typeof raw.lastFiredAtBySerial === 'object'
        ? raw.lastFiredAtBySerial
        : {},
  };
}

export function loadPlugAndFireRules(): PlugAndFireRule[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => sanitizePlugAndFireRule(item))
      .filter((x): x is PlugAndFireRule => x !== null);
  } catch {
    return [];
  }
}

export const PLUG_AND_FIRE_UPDATED_EVENT = 'powerstage:plug-and-fire-updated';
export const PLUG_AND_FIRE_LOG_EVENT = 'powerstage:plug-and-fire-log';

let globalPlugAndFireLock = false;

export function tryAcquirePlugAndFireLock(): boolean {
  if (globalPlugAndFireLock) return false;
  globalPlugAndFireLock = true;
  return true;
}

export function releasePlugAndFireLock(): void {
  globalPlugAndFireLock = false;
}

export function emitPlugAndFireLog(notice: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(PLUG_AND_FIRE_LOG_EVENT, { detail: { notice } }));
  } catch {
    // ignore
  }
}

function notifyPlugAndFireUpdated(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(PLUG_AND_FIRE_UPDATED_EVENT));
  } catch {
    // ignore environments without CustomEvent
  }
}

export function savePlugAndFireRulesList(rules: PlugAndFireRule[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rules.slice(0, 40)));
  } catch {
    // ignore quota issues
  }
  notifyPlugAndFireUpdated();
}

export function upsertPlugAndFireRule(
  input: Partial<PlugAndFireRule>
): { saved: PlugAndFireRule | null; all: PlugAndFireRule[] } {
  const existing = loadPlugAndFireRules();
  const prev = input.id ? existing.find((r) => r.id === input.id) : undefined;
  const candidate = sanitizePlugAndFireRule({
    ...prev,
    ...input,
  });
  if (!candidate) return { saved: null, all: existing };
  const idx = existing.findIndex((r) => r.id === candidate.id);
  const next =
    idx >= 0
      ? existing.map((r, i) => (i === idx ? candidate : r))
      : [candidate, ...existing];
  savePlugAndFireRulesList(next);
  return { saved: candidate, all: next };
}

export function deletePlugAndFireRule(ruleId: string): PlugAndFireRule[] {
  const next = loadPlugAndFireRules().filter((r) => r.id !== ruleId);
  savePlugAndFireRulesList(next);
  return next;
}

export function evaluatePlugAndFireMatch(
  rule: PlugAndFireRule,
  signal: AttachedDeviceSignal,
  nowMs: number = Date.now()
): { matches: boolean; reason: string } {
  if (!rule.enabled) {
    return { matches: false, reason: 'Rule is paused' };
  }
  const cleanSerial = String(signal.serial || '').trim();
  if (!cleanSerial) {
    return { matches: false, reason: 'Missing device serial' };
  }
  if (rule.matchTransport !== 'any' && rule.matchTransport !== signal.transport) {
    return { matches: false, reason: `Transport mismatch (${signal.transport})` };
  }
  if (rule.matchVendor !== 'any') {
    const haystack = String(signal.vendorOrModel || '').toLowerCase();
    const vendorMatch =
      rule.matchVendor === 'google'
        ? haystack.includes('google') || haystack.includes('pixel')
        : haystack.includes(rule.matchVendor);
    if (!vendorMatch) {
      return { matches: false, reason: `Vendor filter "${rule.matchVendor}" not matched` };
    }
  }
  if (rule.matchSetupWizardOnly && signal.inSetupWizard === false) {
    return { matches: false, reason: 'Device already provisioned (not in Setup Wizard)' };
  }
  const lastFired = Number(rule.lastFiredAtBySerial?.[cleanSerial] || 0);
  const cooldownMs = rule.cooldownSec * 1000;
  if (lastFired > 0 && nowMs - lastFired < cooldownMs) {
    const remainingSec = Math.ceil((cooldownMs - (nowMs - lastFired)) / 1000);
    return { matches: false, reason: `Cooldown active (${remainingSec}s left)` };
  }
  return { matches: true, reason: 'Matched attach criteria' };
}

export function markPlugAndFireRuleExecuted(
  ruleId: string,
  serial: string,
  nowMs: number = Date.now()
): PlugAndFireRule[] {
  const rules = loadPlugAndFireRules();
  const next = rules.map((r) => {
    if (r.id !== ruleId) return r;
    return {
      ...r,
      runCount: r.runCount + 1,
      lastFiredAtIso: new Date(nowMs).toISOString(),
      lastMatchedSerial: serial,
      lastFiredAtBySerial: {
        ...r.lastFiredAtBySerial,
        [serial]: nowMs,
      },
    };
  });
  savePlugAndFireRulesList(next);
  return next;
}
