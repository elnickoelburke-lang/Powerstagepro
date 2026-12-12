/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Outbound Fleet Webhook Automation Engine
 * Dispatches HMAC-SHA256 signed JSON webhooks for real workshop events
 * (signed compliance certificates, staging batch runs, destructive safety gates,
 * and hardware failure recoveries) with strict SSRF & DNS-rebinding defenses.
 */

import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import {
  DURABLE_FILES,
  readDurableJson,
  writeDurableJson,
  type PersistedFleetWebhookRecord,
} from './durableStore';

export type FleetWebhookEventType =
  | 'certificate.signed'
  | 'staging.completed'
  | 'safety.gate'
  | 'recovery.triggered'
  | 'fleet.station_online'
  | 'webhook.test';

export const ALLOWED_WEBHOOK_EVENTS: ReadonlyArray<FleetWebhookEventType> = [
  'certificate.signed',
  'staging.completed',
  'safety.gate',
  'recovery.triggered',
  'fleet.station_online',
  'webhook.test',
];

export interface PublicFleetWebhookView {
  id: string;
  name: string;
  url: string;
  events: string[];
  hasSecret: boolean;
  enabled: boolean;
  createdAtIso: string;
  lastDeliveryAtIso?: string;
  lastStatusCode?: number;
  lastDeliveryOk?: boolean;
  lastError?: string;
}

export interface WebhookDeliveryResult {
  webhookId: string;
  deliveryId: string;
  event: string;
  ok: boolean;
  statusCode?: number;
  error?: string;
  deliveredAtIso: string;
}

const MAX_WEBHOOKS = 25;

/**
 * Checks whether an IPv4 or IPv6 address belongs to a private, loopback,
 * link-local, metadata, multicast, or reserved non-routable range.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) {
      return isPrivateOrReservedIp(mapped);
    }
  }

  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // fc00::/7 ULA
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    if (ip.startsWith('ff')) return true; // multicast
    return false;
  }

  return true;
}

/**
 * Synchronous validation of an outbound webhook URL (HTTPS only, public hostnames only).
 */
export function validateWebhookTargetUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl?: string;
  hostname?: string;
  reason?: string;
} {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 512) {
    return { valid: false, reason: 'Webhook URL must be between 1 and 512 characters.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Webhook URL is not a valid URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Outbound webhooks must use HTTPS.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Credentials in webhook URLs are not permitted.' };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname.length > 253) {
    return { valid: false, reason: 'Webhook hostname is missing or invalid.' };
  }

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal' ||
    hostname === 'metadata'
  ) {
    return { valid: false, reason: 'Local, internal, and metadata hosts are blocked.' };
  }

  const strippedHost = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(strippedHost) !== 0 && isPrivateOrReservedIp(strippedHost)) {
    return { valid: false, reason: 'Private, loopback, or link-local IP addresses are blocked.' };
  }

  if (!hostname.includes('.') && net.isIP(strippedHost) === 0) {
    return { valid: false, reason: 'Webhook hostname must be a public fully-qualified domain name.' };
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    hostname: strippedHost,
  };
}

/**
 * Resolves DNS right before outbound dispatch and rejects if any resolved address
 * points to a private, loopback, or metadata IP (blocks DNS rebinding).
 */
async function verifyResolvedHostIsPublic(hostname: string): Promise<{ ok: boolean; reason?: string }> {
  if (net.isIP(hostname) !== 0) {
    return isPrivateOrReservedIp(hostname)
      ? { ok: false, reason: 'Target IP is non-public.' }
      : { ok: true };
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length) {
      return { ok: false, reason: 'Webhook hostname did not resolve to any address.' };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { ok: false, reason: 'Webhook hostname resolved to a private or blocked address.' };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'DNS resolution failed for webhook hostname.' };
  }
}

export function signWebhookPayloadHmac(secret: string, bodyText: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(bodyText, 'utf8').digest('hex')}`;
}

export function verifyWebhookPayloadHmac(
  secret: string,
  bodyText: string,
  signatureHeader: string
): boolean {
  const expected = signWebhookPayloadHmac(secret, bodyText);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signatureHeader || ''), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function toPublicView(rec: PersistedFleetWebhookRecord): PublicFleetWebhookView {
  return {
    id: rec.id,
    name: rec.name,
    url: rec.url,
    events: rec.events,
    hasSecret: Boolean(rec.secret && rec.secret.length > 0),
    enabled: rec.enabled,
    createdAtIso: rec.createdAtIso,
    lastDeliveryAtIso: rec.lastDeliveryAtIso,
    lastStatusCode: rec.lastStatusCode,
    lastDeliveryOk: rec.lastDeliveryOk,
    lastError: rec.lastError,
  };
}

function loadWebhookRecords(): PersistedFleetWebhookRecord[] {
  const loaded = readDurableJson<PersistedFleetWebhookRecord[]>(DURABLE_FILES.FLEET_WEBHOOKS, []);
  return Array.isArray(loaded) ? loaded : [];
}

function saveWebhookRecords(records: PersistedFleetWebhookRecord[]): void {
  writeDurableJson(DURABLE_FILES.FLEET_WEBHOOKS, records.slice(0, MAX_WEBHOOKS), {
    restrictedMode: true,
  });
}

export function listFleetWebhooks(): PublicFleetWebhookView[] {
  return loadWebhookRecords().map(toPublicView);
}

export function registerFleetWebhook(input: {
  name: string;
  url: string;
  events?: string[];
  secret?: string;
}): { ok: boolean; webhook?: PublicFleetWebhookView; error?: string } {
  const check = validateWebhookTargetUrl(input.url);
  if (!check.valid || !check.normalizedUrl) {
    return { ok: false, error: check.reason || 'Invalid webhook URL.' };
  }

  const records = loadWebhookRecords();
  if (records.length >= MAX_WEBHOOKS) {
    return { ok: false, error: `Maximum of ${MAX_WEBHOOKS} webhooks reached.` };
  }

  const cleanName = String(input.name || 'Workshop Webhook').trim().slice(0, 80) || 'Workshop Webhook';
  const rawEvents = Array.isArray(input.events) && input.events.length > 0
    ? input.events
    : ['certificate.signed', 'staging.completed', 'safety.gate', 'recovery.triggered'];
  const allowedSet = new Set<string>(ALLOWED_WEBHOOK_EVENTS);
  const cleanEvents = Array.from(
    new Set(rawEvents.map((e) => String(e).trim()).filter((e) => allowedSet.has(e)))
  );
  if (cleanEvents.length === 0) {
    return { ok: false, error: 'Select at least one valid webhook event.' };
  }

  const cleanSecret =
    typeof input.secret === 'string' && input.secret.trim().length > 0
      ? input.secret.trim().slice(0, 128)
      : undefined;

  const created: PersistedFleetWebhookRecord = {
    id: `wh_${crypto.randomBytes(6).toString('hex')}`,
    name: cleanName,
    url: check.normalizedUrl,
    events: cleanEvents,
    secret: cleanSecret,
    enabled: true,
    createdAtIso: new Date().toISOString(),
  };

  records.unshift(created);
  saveWebhookRecords(records);
  return { ok: true, webhook: toPublicView(created) };
}

export function deleteFleetWebhook(id: string): boolean {
  const cleanId = String(id || '').trim();
  if (!cleanId) return false;
  const records = loadWebhookRecords();
  const next = records.filter((r) => r.id !== cleanId);
  if (next.length === records.length) return false;
  saveWebhookRecords(next);
  return true;
}

async function deliverSingleWebhook(
  rec: PersistedFleetWebhookRecord,
  event: FleetWebhookEventType,
  payloadData: Record<string, unknown>
): Promise<WebhookDeliveryResult> {
  const deliveryId = `dlv_${crypto.randomBytes(6).toString('hex')}`;
  const deliveredAtIso = new Date().toISOString();

  const urlCheck = validateWebhookTargetUrl(rec.url);
  if (!urlCheck.valid || !urlCheck.normalizedUrl || !urlCheck.hostname) {
    return {
      webhookId: rec.id,
      deliveryId,
      event,
      ok: false,
      error: urlCheck.reason || 'Webhook URL failed security validation.',
      deliveredAtIso,
    };
  }

  const dnsCheck = await verifyResolvedHostIsPublic(urlCheck.hostname);
  if (!dnsCheck.ok) {
    return {
      webhookId: rec.id,
      deliveryId,
      event,
      ok: false,
      error: dnsCheck.reason || 'DNS host validation blocked outbound request.',
      deliveredAtIso,
    };
  }

  const bodyText = JSON.stringify({
    deliveryId,
    event,
    timestampIso: deliveredAtIso,
    source: 'powerstage-pro',
    data: payloadData,
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'PowerStage-Pro-Webhook/1.0',
    'X-PowerStage-Event': event,
    'X-PowerStage-Delivery': deliveryId,
  };
  if (rec.secret) {
    headers['X-PowerStage-Signature-256'] = signWebhookPayloadHmac(rec.secret, bodyText);
  }

  try {
    const resp = await fetch(urlCheck.normalizedUrl, {
      method: 'POST',
      headers,
      body: bodyText,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });

    return {
      webhookId: rec.id,
      deliveryId,
      event,
      ok: resp.ok,
      statusCode: resp.status,
      error: resp.ok ? undefined : `Endpoint returned HTTP ${resp.status}`,
      deliveredAtIso,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Outbound webhook dispatch failed';
    return {
      webhookId: rec.id,
      deliveryId,
      event,
      ok: false,
      error: msg.slice(0, 180),
      deliveredAtIso,
    };
  }
}

function recordDeliveryOutcome(result: WebhookDeliveryResult): void {
  const records = loadWebhookRecords();
  const idx = records.findIndex((r) => r.id === result.webhookId);
  if (idx === -1) return;
  records[idx] = {
    ...records[idx],
    lastDeliveryAtIso: result.deliveredAtIso,
    lastStatusCode: result.statusCode,
    lastDeliveryOk: result.ok,
    lastError: result.error,
  };
  saveWebhookRecords(records);
}

export async function testFleetWebhookById(id: string): Promise<{
  found: boolean;
  result?: WebhookDeliveryResult;
}> {
  const cleanId = String(id || '').trim();
  const records = loadWebhookRecords();
  const rec = records.find((r) => r.id === cleanId);
  if (!rec) return { found: false };

  const result = await deliverSingleWebhook(rec, 'webhook.test', {
    message: 'PowerStage Pro live webhook connectivity check',
    webhookName: rec.name,
  });
  recordDeliveryOutcome(result);
  return { found: true, result };
}

export async function dispatchFleetWebhooks(
  event: FleetWebhookEventType,
  payloadData: Record<string, unknown>
): Promise<WebhookDeliveryResult[]> {
  const records = loadWebhookRecords().filter(
    (r) => r.enabled && (r.events.includes(event) || event === 'webhook.test')
  );
  if (records.length === 0) return [];

  const results = await Promise.all(
    records.map((rec) => deliverSingleWebhook(rec, event, payloadData))
  );
  for (const res of results) {
    recordDeliveryOutcome(res);
  }
  return results;
}
