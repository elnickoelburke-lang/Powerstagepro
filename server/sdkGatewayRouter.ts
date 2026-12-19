/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express, { Request, Response, NextFunction } from 'express';
import http2 from 'node:http2';
import dns from 'node:dns/promises';
import net from 'node:net';
import { createHmac, createPrivateKey, randomBytes, randomUUID, sign as nodeCryptoSign, timingSafeEqual, webcrypto } from 'node:crypto';
import { GoogleAuth, OAuth2Client } from 'google-auth-library';

const subtle = webcrypto.subtle;

export interface SdkDispatchAuditEntry {
  id: string;
  timestampIso: string;
  vendor: 'google_android' | 'gcp' | 'samsung_knox' | 'apple_enterprise';
  module: string;
  action: string;
  status: number;
  ok: boolean;
  durationMs: number;
  target: string;
}

const MAX_SDK_AUDIT = 120;
const sdkAuditRingBuffer: SdkDispatchAuditEntry[] = [];

function recordSdkAudit(entry: Omit<SdkDispatchAuditEntry, 'id' | 'timestampIso'>): void {
  sdkAuditRingBuffer.unshift({
    id: `sdkaud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestampIso: new Date().toISOString(),
    ...entry,
  });
  if (sdkAuditRingBuffer.length > MAX_SDK_AUDIT) {
    sdkAuditRingBuffer.length = MAX_SDK_AUDIT;
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function isSameOriginBrowserRequest(req: Request): boolean {
  const expectedHosts = new Set<string>();
  for (const raw of [req.get('x-forwarded-host'), req.get('host')]) {
    if (!raw) continue;
    const first = raw.split(',')[0].trim().toLowerCase();
    if (first) expectedHosts.add(first);
  }
  const appUrl = (process.env.APP_URL || '').trim();
  if (appUrl) {
    try {
      expectedHosts.add(new URL(appUrl).host.toLowerCase());
    } catch {
      // ignore invalid APP_URL
    }
  }
  if (expectedHosts.size === 0) return false;

  const origin = (req.get('origin') || '').trim();
  if (origin) {
    try {
      return expectedHosts.has(new URL(origin).host.toLowerCase());
    } catch {
      return false;
    }
  }

  const referer = (req.get('referer') || '').trim();
  if (referer) {
    try {
      return expectedHosts.has(new URL(referer).host.toLowerCase());
    } catch {
      return false;
    }
  }

  if (
    (req.method === 'GET' || req.method === 'HEAD') &&
    (req.get('sec-fetch-site') || '').trim().toLowerCase() === 'same-origin'
  ) {
    return true;
  }

  return false;
}

function requireOptionalApiKey(req: Request, res: Response, next: NextFunction): any {
  const configuredKey = (process.env.POWERSTAGE_API_KEY || '').trim();
  if (!configuredKey) {
    return next();
  }
  const authHeader = (req.get('authorization') || '').trim();
  const xApiKey = (req.get('x-api-key') || '').trim();
  const sdkKey = (req.get('x-powerstage-key') || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';

  if (
    (xApiKey && safeTimingEqual(xApiKey, configuredKey)) ||
    (sdkKey && safeTimingEqual(sdkKey, configuredKey)) ||
    (bearerToken && safeTimingEqual(bearerToken, configuredKey)) ||
    isSameOriginBrowserRequest(req)
  ) {
    return next();
  }

  return res.status(401).json({
    ok: false,
    error: 'Missing or invalid PowerStage API key.',
    code: 'UNAUTHORIZED_SDK_KEY',
  });
}

export function isPrivateOrBlockedIp(ip: string): boolean {
  if (!ip) return true;
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) {
    return true;
  }
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  const parts = v4.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export async function assertPublicHttpsFqdnUrl(urlStr: string): Promise<URL> {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS carrier SM-DP+ endpoints are permitted.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('Only standard HTTPS port 443 is permitted for carrier SM-DP+ proxy calls.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || net.isIP(host)) {
    throw new Error('Literal IP hosts are blocked for upstream carrier API calls.');
  }
  if (
    !host.includes('.') ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.arpa') ||
    host.endsWith('.lan')
  ) {
    throw new Error(`Hostname "${host}" is blocked as a local or non-public FQDN.`);
  }
  const resolved = await dns.lookup(host, { all: true });
  if (!resolved.length || resolved.some((r) => isPrivateOrBlockedIp(r.address))) {
    throw new Error(`DNS resolution for "${host}" resolved to a private or blocked IP address.`);
  }
  return parsed;
}

async function assertPublicAllowlistedHost(urlStr: string, allowedHosts: Set<string>, wildcardSuffix?: string): Promise<URL> {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS endpoints are permitted.');
  }
  const host = parsed.hostname.toLowerCase();
  if (net.isIP(host)) {
    throw new Error('Literal IP hosts are blocked for upstream vendor calls.');
  }
  const matchesAllowlist =
    allowedHosts.has(host) ||
    (wildcardSuffix ? host.endsWith(wildcardSuffix) && !host.startsWith('.') && !host.startsWith('-') : false);
  if (!matchesAllowlist) {
    throw new Error(`Hostname "${host}" is outside the verified vendor allowlist.`);
  }
  const resolved = await dns.lookup(host, { all: true });
  if (!resolved.length || resolved.some((r) => isPrivateOrBlockedIp(r.address))) {
    throw new Error(`DNS resolution for "${host}" resolved to a blocked address.`);
  }
  return parsed;
}

function extractGoogleAuthFromRequest(req: Request): {
  mode: 'oauth_bearer' | 'service_account' | 'none';
  bearerToken?: string;
  oauth2Client?: OAuth2Client;
  serviceAccountCredentials?: Record<string, unknown>;
  googleAuth?: GoogleAuth;
  projectId: string;
} {
  const body = (req.body || {}) as {
    projectId?: string;
    oauthAccessToken?: string;
    serviceAccountJson?: string;
  };
  const authHeader = (req.get('authorization') || '').trim();
  const headerBearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const token = String(body.oauthAccessToken || headerBearer || '').trim();
  const projectId = String(body.projectId || process.env.GCP_PROJECT_ID || '').trim();

  const rawSaJson = String(body.serviceAccountJson || process.env.GCP_SERVICE_ACCOUNT_JSON || '').trim();
  if (rawSaJson) {
    try {
      const credentials = JSON.parse(rawSaJson) as Record<string, unknown>;
      const resolvedProject = projectId || String(credentials.project_id || '');
      const googleAuth = new GoogleAuth({
        credentials,
        scopes: [
          'https://www.googleapis.com/auth/cloud-platform',
          'https://www.googleapis.com/auth/androidmanagement',
          'https://www.googleapis.com/auth/androidworkzerotouchemm',
        ],
      });
      return {
        mode: 'service_account',
        serviceAccountCredentials: credentials,
        googleAuth,
        projectId: resolvedProject,
      };
    } catch {
      throw new Error('Invalid Google Cloud Service Account JSON payload.');
    }
  }

  if (token) {
    const oauth2Client = new OAuth2Client();
    oauth2Client.setCredentials({ access_token: token });
    return {
      mode: 'oauth_bearer',
      bearerToken: token,
      oauth2Client,
      projectId,
    };
  }

  return {
    mode: 'none',
    projectId,
  };
}

async function getGoogleAccessToken(ctx: ReturnType<typeof extractGoogleAuthFromRequest>): Promise<string> {
  if (ctx.bearerToken) return ctx.bearerToken;
  if (ctx.googleAuth) {
    const token = await ctx.googleAuth.getAccessToken();
    if (token) return token;
  }
  throw new Error('Unable to acquire Google Cloud OAuth2 access token.');
}

async function googleRestJson<T = any>(
  ctx: ReturnType<typeof extractGoogleAuthFromRequest>,
  url: string,
  init: { method?: string; body?: unknown; contentType?: string } = {}
): Promise<T> {
  const token = await getGoogleAccessToken(ctx);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  let payloadBody: string | undefined;
  if (init.body !== undefined) {
    headers['Content-Type'] = init.contentType || 'application/json';
    payloadBody = typeof init.body === 'string' ? init.body : JSON.stringify(init.body);
  }
  const resp = await fetch(url, {
    method: init.method || 'GET',
    headers,
    body: payloadBody,
    signal: AbortSignal.timeout(15000),
  });
  const text = await resp.text();
  let parsed: any = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text.slice(0, 2000) };
    }
  }
  if (!resp.ok) {
    const msg = parsed?.error?.message || parsed?.error_description || `Google API HTTP ${resp.status}`;
    const err: any = new Error(msg);
    err.status = resp.status;
    err.code = resp.status;
    throw err;
  }
  return parsed as T;
}

function signEs256Jwt(params: {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  privateKeyP8: string;
}): string {
  const normalizedPem = params.privateKeyP8.replace(/\\n/g, '\n').trim();
  const keyObj = createPrivateKey({ key: normalizedPem, format: 'pem' });
  if (keyObj.asymmetricKeyType !== 'ec') {
    throw new Error('Apple ES256 signing requires an EC P-256 PKCS#8 (.p8) private key.');
  }
  const hB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(params.header)));
  const pB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(params.payload)));
  const signingInput = `${hB64}.${pB64}`;
  const sig = nodeCryptoSign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: keyObj,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${bytesToBase64Url(sig)}`;
}

function signKnoxJwt(params: {
  clientIdentifier: string;
  privateKeyPem: string;
  publicKeyB64?: string;
  validityMinutes?: number;
}): { jwt: string; algorithm: 'RS512' | 'ES256' } {
  const normalizedPem = params.privateKeyPem.replace(/\\n/g, '\n').trim();
  const keyObj = createPrivateKey({ key: normalizedPem, format: 'pem' });
  const keyType = keyObj.asymmetricKeyType;
  if (keyType !== 'rsa' && keyType !== 'ec') {
    throw new Error(`Unsupported Knox key type "${keyType || 'unknown'}". Expected RSA or EC PKCS#8 PEM.`);
  }
  const alg: 'RS512' | 'ES256' = keyType === 'rsa' ? 'RS512' : 'ES256';
  const nowSec = Math.floor(Date.now() / 1000);
  const ttlMin = Math.min(Math.max(Number(params.validityMinutes || 30), 1), 30);

  const header = { alg, typ: 'JWT' };
  const payload: Record<string, unknown> = {
    clientIdentifier: params.clientIdentifier.trim(),
    iat: nowSec,
    exp: nowSec + ttlMin * 60,
    jti: `pspro_${nowSec}_${bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(6)))}`,
  };
  if (params.publicKeyB64?.trim()) {
    payload.publicKey = params.publicKeyB64.trim();
  }

  const hB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(header)));
  const pB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signingInput = `${hB64}.${pB64}`;
  const sig =
    alg === 'RS512'
      ? nodeCryptoSign('sha512', Buffer.from(signingInput, 'utf8'), keyObj)
      : nodeCryptoSign('sha256', Buffer.from(signingInput, 'utf8'), {
          key: keyObj,
          dsaEncoding: 'ieee-p1363',
        });

  return {
    jwt: `${signingInput}.${bytesToBase64Url(sig)}`,
    algorithm: alg,
  };
}

const KNOX_ALLOWLIST = new Set([
  'kcs.samsungknox.com',
  'us-kcs-api.samsungknox.com',
  'eu-kcs-api.samsungknox.com',
  'ap-kcs-api.samsungknox.com',
  'kcs-api.samsungknox.com',
  'kme.samsungknox.com',
  'kg.samsungknox.com',
  'efota.samsungknox.com',
]);

const APPLE_AUTH_ALLOWLIST = new Set(['account.apple.com']);
const APPLE_ABM_ALLOWLIST = new Set(['api-business.apple.com', 'api-school.apple.com']);
const APPLE_APNS_ALLOWLIST = new Set(['api.push.apple.com', 'api.sandbox.push.apple.com']);

const SAFE_GCP_ID_REGEX = /^[a-zA-Z0-9._:-]{1,128}$/;

export interface AmapiPubsubEvent {
  id: string;
  receivedAtIso: string;
  publishTime?: string;
  messageId?: string;
  notificationType: string;
  enterpriseName: string;
  deviceName: string;
  subscription?: string;
  attributes: Record<string, string>;
  payload: unknown;
}

const MAX_AMAPI_PUBSUB_EVENTS = 80;
const amapiPubsubEvents: AmapiPubsubEvent[] = [];
const amapiSseClients = new Set<Response>();

function broadcastAmapiPubsubEvent(event: AmapiPubsubEvent): void {
  const frame = `event: amapi_event\ndata: ${JSON.stringify(event)}\n\n`;
  for (const client of amapiSseClients) {
    try {
      client.write(frame);
    } catch {
      amapiSseClients.delete(client);
    }
  }
}

export function createSdkGatewayRouter() {
  const router = express.Router();

  // =========================================================================
  // 1. Unified SDK Status & Audit Ring Buffer
  // =========================================================================
  router.get('/status', (_req: Request, res: Response): any => {
    return res.json({
      ok: true,
      serverTimeIso: new Date().toISOString(),
      environmentConfig: {
        gcpProjectConfigured: Boolean((process.env.GCP_PROJECT_ID || '').trim()),
        gcpServiceAccountConfigured: Boolean((process.env.GCP_SERVICE_ACCOUNT_JSON || '').trim()),
        knoxClientConfigured: Boolean((process.env.KNOX_CLIENT_ID || '').trim() && (process.env.KNOX_PRIVATE_KEY || '').trim()),
        knoxTokenConfigured: Boolean((process.env.KNOX_ACCESS_TOKEN || '').trim()),
        appleAbmConfigured: Boolean(
          (process.env.APPLE_ABM_CLIENT_ID || '').trim() &&
            (process.env.APPLE_ABM_KEY_ID || '').trim() &&
            (process.env.APPLE_ABM_PRIVATE_KEY_P8 || '').trim()
        ),
        appleApnsConfigured: Boolean(
          (process.env.APPLE_APNS_TEAM_ID || '').trim() &&
            (process.env.APPLE_APNS_KEY_ID || '').trim() &&
            (process.env.APPLE_APNS_PRIVATE_KEY_P8 || '').trim()
        ),
      },
      installedSdks: {
        googleCloudStorage: '@google-cloud/storage',
        googleCloudKms: '@google-cloud/kms',
        googleCloudLogging: '@google-cloud/logging',
        googleApis: 'googleapis (androidmanagement v1, androiddeviceprovisioning v1, iam v1, cloudresourcemanager v3)',
        samsungKnox: 'KCS OAuth JWT (RS512/ES256) · KME · Knox Guard · AssetLink (KAI) · E-FOTA',
        appleEnterprise: 'ABM/ASM ES256 client_assertion · Node HTTP/2 APNs · DDM Declarative Compiler',
        mdmActivationCodes: 'Multi-UEM Activation Code Studio & Deploy Engine (AMAPI · Intune · SOTI · WS1 · Esper · KME · Apple .mobileconfig)',
      },
      recentAudits: sdkAuditRingBuffer.slice(0, 40),
    });
  });

  // =========================================================================
  // 2. Google Cloud Storage (@google-cloud/storage)
  // =========================================================================
  router.post('/gcp/storage', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const body = (req.body || {}) as {
      action?: 'list_buckets' | 'list_objects' | 'upload_manifest';
      projectId?: string;
      bucketName?: string;
      prefix?: string;
      objectName?: string;
      manifestPayload?: unknown;
    };

    try {
      const ctx = extractGoogleAuthFromRequest(req);
      if (ctx.mode === 'none') {
        return res.status(401).json({
          ok: false,
          error: 'Google OAuth sign-in or server GCP Service Account is required for Cloud Storage.',
          code: 'MISSING_GCP_AUTH',
        });
      }
      if (!ctx.projectId || !SAFE_GCP_ID_REGEX.test(ctx.projectId)) {
        return res.status(400).json({ ok: false, error: 'Valid Google Cloud Project ID is required.', code: 'INVALID_GCP_PROJECT' });
      }

      const action = body.action || 'list_buckets';

      if (action === 'list_buckets') {
        const resp = await googleRestJson<{ items?: Array<Record<string, any>> }>(
          ctx,
          `https://storage.googleapis.com/storage/v1/b?project=${encodeURIComponent(ctx.projectId)}&maxResults=30`
        );
        const result = (resp.items || []).map((b) => ({
          name: b.name,
          location: b.location || 'US',
          storageClass: b.storageClass || 'STANDARD',
          timeCreated: b.timeCreated || '',
        }));
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'gcp', module: 'Cloud Storage', action, status: 200, ok: true, durationMs, target: ctx.projectId });
        return res.json({ ok: true, action, projectId: ctx.projectId, durationMs, data: result });
      }

      const bucketName = String(body.bucketName || '').trim();
      if (!bucketName || !/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(bucketName)) {
        return res.status(400).json({ ok: false, error: 'Valid GCS bucket name is required.', code: 'INVALID_BUCKET_NAME' });
      }

      if (action === 'list_objects') {
        const prefixParam =
          typeof body.prefix === 'string' && body.prefix
            ? `&prefix=${encodeURIComponent(body.prefix.slice(0, 128))}`
            : '';
        const resp = await googleRestJson<{ items?: Array<Record<string, any>> }>(
          ctx,
          `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucketName)}/o?maxResults=40${prefixParam}`
        );
        const result = (resp.items || []).map((f) => ({
          name: f.name,
          size: Number(f.size || 0),
          contentType: f.contentType || 'application/octet-stream',
          updated: f.updated || '',
        }));
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'gcp', module: 'Cloud Storage', action, status: 200, ok: true, durationMs, target: bucketName });
        return res.json({ ok: true, action, bucketName, durationMs, data: result });
      }

      if (action === 'upload_manifest') {
        const safeObjectName = String(body.objectName || `powerstage-manifests/manifest-${Date.now()}.json`)
          .replace(/^\/+/, '')
          .slice(0, 180);
        const content = JSON.stringify(
          {
            source: 'PowerStage Pro sdk.oem',
            uploadedAtIso: new Date().toISOString(),
            projectId: ctx.projectId,
            manifest: body.manifestPayload ?? {},
          },
          null,
          2
        );
        await googleRestJson(
          ctx,
          `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucketName)}/o?uploadType=media&name=${encodeURIComponent(safeObjectName)}`,
          { method: 'POST', body: content, contentType: 'application/json' }
        );
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'gcp', module: 'Cloud Storage', action, status: 200, ok: true, durationMs, target: `${bucketName}/${safeObjectName}` });
        return res.json({
          ok: true,
          action,
          bucketName,
          objectName: safeObjectName,
          bytes: Buffer.byteLength(content, 'utf8'),
          durationMs,
        });
      }

      return res.status(400).json({ ok: false, error: `Unsupported Cloud Storage action "${action}".` });
    } catch (err: any) {
      const durationMs = Date.now() - started;
      const status = typeof err?.code === 'number' && err.code >= 400 ? err.code : 502;
      recordSdkAudit({ vendor: 'gcp', module: 'Cloud Storage', action: body.action || 'list_buckets', status, ok: false, durationMs, target: body.projectId || 'gcp' });
      return res.status(status).json({
        ok: false,
        durationMs,
        error: err?.message || 'Google Cloud Storage SDK request failed.',
        code: 'GCP_STORAGE_ERROR',
      });
    }
  });

  // =========================================================================
  // 3. Google Cloud KMS (@google-cloud/kms)
  // =========================================================================
  router.post('/gcp/kms', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const body = (req.body || {}) as {
      action?: 'list_keyrings' | 'list_keys' | 'sign_digest';
      projectId?: string;
      locationId?: string;
      keyRingId?: string;
      cryptoKeyId?: string;
      cryptoKeyVersion?: string;
      payloadText?: string;
    };

    try {
      const ctx = extractGoogleAuthFromRequest(req);
      if (ctx.mode === 'none') {
        return res.status(401).json({
          ok: false,
          error: 'Google OAuth sign-in or server GCP Service Account is required for Cloud KMS.',
          code: 'MISSING_GCP_AUTH',
        });
      }
      if (!ctx.projectId || !SAFE_GCP_ID_REGEX.test(ctx.projectId)) {
        return res.status(400).json({ ok: false, error: 'Valid Google Cloud Project ID is required.', code: 'INVALID_GCP_PROJECT' });
      }

      const locationId = String(body.locationId || 'global').trim();
      if (!SAFE_GCP_ID_REGEX.test(locationId)) {
        return res.status(400).json({ ok: false, error: 'Invalid KMS location ID.' });
      }

      const action = body.action || 'list_keyrings';
      const parent = `projects/${ctx.projectId}/locations/${locationId}`;

      if (action === 'list_keyrings') {
        const resp = await googleRestJson<{ keyRings?: Array<Record<string, any>> }>(
          ctx,
          `https://cloudkms.googleapis.com/v1/${parent}/keyRings?pageSize=30`
        );
        const result = (resp.keyRings || []).map((kr) => ({ name: kr.name, createTime: kr.createTime }));
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'gcp', module: 'Cloud KMS', action, status: 200, ok: true, durationMs, target: parent });
        return res.json({ ok: true, action, durationMs, data: result });
      }

      const keyRingId = String(body.keyRingId || '').trim();
      if (!keyRingId || !SAFE_GCP_ID_REGEX.test(keyRingId)) {
        return res.status(400).json({ ok: false, error: 'Valid KMS keyRingId is required.' });
      }

      if (action === 'list_keys') {
        const krPath = `${parent}/keyRings/${keyRingId}`;
        const resp = await googleRestJson<{ cryptoKeys?: Array<Record<string, any>> }>(
          ctx,
          `https://cloudkms.googleapis.com/v1/${krPath}/cryptoKeys?pageSize=30`
        );
        const result = (resp.cryptoKeys || []).map((k) => ({
          name: k.name,
          purpose: k.purpose,
          algorithm: k.versionTemplate?.algorithm,
        }));
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'gcp', module: 'Cloud KMS', action, status: 200, ok: true, durationMs, target: krPath });
        return res.json({ ok: true, action, durationMs, data: result });
      }

      if (action === 'sign_digest') {
        const cryptoKeyId = String(body.cryptoKeyId || '').trim();
        const version = String(body.cryptoKeyVersion || '1').trim();
        if (!cryptoKeyId || !SAFE_GCP_ID_REGEX.test(cryptoKeyId) || !/^[0-9]{1,8}$/.test(version)) {
          return res.status(400).json({ ok: false, error: 'Valid cryptoKeyId and numeric version are required.' });
        }
        const keyVersionName = `${parent}/keyRings/${keyRingId}/cryptoKeys/${cryptoKeyId}/cryptoKeyVersions/${version}`;
        const rawPayload = String(body.payloadText || `PowerStage-Attestation-${new Date().toISOString()}`);
        const digestBuf = Buffer.from(await subtle.digest('SHA-256', new TextEncoder().encode(rawPayload)));
        const signResponse = await googleRestJson<{ signature?: string; verifiedDigestCrc32c?: boolean }>(
          ctx,
          `https://cloudkms.googleapis.com/v1/${keyVersionName}:asymmetricSign`,
          {
            method: 'POST',
            body: { digest: { sha256: digestBuf.toString('base64') } },
          }
        );
        const sigBase64 = typeof signResponse.signature === 'string' ? signResponse.signature : '';
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'gcp', module: 'Cloud KMS', action, status: 200, ok: true, durationMs, target: keyVersionName });
        return res.json({
          ok: true,
          action,
          keyVersionName,
          sha256Hex: digestBuf.toString('hex'),
          signatureBase64: sigBase64,
          verifiedDigestCrc32c: signResponse.verifiedDigestCrc32c,
          durationMs,
        });
      }

      return res.status(400).json({ ok: false, error: `Unsupported Cloud KMS action "${action}".` });
    } catch (err: any) {
      const durationMs = Date.now() - started;
      const status = typeof err?.code === 'number' && err.code >= 400 ? err.code : 502;
      recordSdkAudit({ vendor: 'gcp', module: 'Cloud KMS', action: body.action || 'list_keyrings', status, ok: false, durationMs, target: body.projectId || 'gcp' });
      return res.status(status).json({
        ok: false,
        durationMs,
        error: err?.message || 'Google Cloud KMS SDK request failed.',
        code: 'GCP_KMS_ERROR',
      });
    }
  });

  // =========================================================================
  // 4. Google Cloud Logging (@google-cloud/logging)
  // =========================================================================
  router.post('/gcp/logging', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const body = (req.body || {}) as {
      action?: 'list_entries' | 'write_entry';
      projectId?: string;
      logName?: string;
      filter?: string;
      severity?: 'INFO' | 'NOTICE' | 'WARNING' | 'ERROR';
      payload?: Record<string, unknown>;
    };

    try {
      const ctx = extractGoogleAuthFromRequest(req);
      if (ctx.mode === 'none') {
        return res.status(401).json({
          ok: false,
          error: 'Google OAuth sign-in or server GCP Service Account is required for Cloud Logging.',
          code: 'MISSING_GCP_AUTH',
        });
      }
      if (!ctx.projectId || !SAFE_GCP_ID_REGEX.test(ctx.projectId)) {
        return res.status(400).json({ ok: false, error: 'Valid Google Cloud Project ID is required.', code: 'INVALID_GCP_PROJECT' });
      }

      const action = body.action || 'list_entries';

      if (action === 'list_entries') {
        const resp = await googleRestJson<{ entries?: Array<Record<string, any>> }>(
          ctx,
          'https://logging.googleapis.com/v2/entries:list',
          {
            method: 'POST',
            body: {
              resourceNames: [`projects/${ctx.projectId}`],
              ...(typeof body.filter === 'string' && body.filter.trim()
                ? { filter: body.filter.trim().slice(0, 400) }
                : {}),
              pageSize: 25,
              orderBy: 'timestamp desc',
            },
          }
        );
        const result = (resp.entries || []).map((e) => ({
          timestamp: e.timestamp,
          severity: e.severity || 'DEFAULT',
          logName: e.logName,
          data: e.jsonPayload ?? e.textPayload ?? e.protoPayload ?? null,
        }));
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'gcp', module: 'Cloud Logging', action, status: 200, ok: true, durationMs, target: ctx.projectId });
        return res.json({ ok: true, action, projectId: ctx.projectId, durationMs, data: result });
      }

      if (action === 'write_entry') {
        const logId = String(body.logName || 'powerstage-fleet-audit')
          .replace(/[^a-zA-Z0-9_.-]/g, '-')
          .slice(0, 80);
        await googleRestJson(
          ctx,
          'https://logging.googleapis.com/v2/entries:write',
          {
            method: 'POST',
            body: {
              logName: `projects/${ctx.projectId}/logs/${encodeURIComponent(logId)}`,
              resource: { type: 'global' },
              entries: [
                {
                  severity: body.severity || 'INFO',
                  jsonPayload: {
                    source: 'PowerStage Pro sdk.oem',
                    recordedAtIso: new Date().toISOString(),
                    ...(body.payload || {}),
                  },
                },
              ],
            },
          }
        );
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'gcp', module: 'Cloud Logging', action, status: 200, ok: true, durationMs, target: logId });
        return res.json({ ok: true, action, projectId: ctx.projectId, logName: logId, durationMs });
      }

      return res.status(400).json({ ok: false, error: `Unsupported Cloud Logging action "${action}".` });
    } catch (err: any) {
      const durationMs = Date.now() - started;
      const status = typeof err?.code === 'number' && err.code >= 400 ? err.code : 502;
      recordSdkAudit({ vendor: 'gcp', module: 'Cloud Logging', action: body.action || 'list_entries', status, ok: false, durationMs, target: body.projectId || 'gcp' });
      return res.status(status).json({
        ok: false,
        durationMs,
        error: err?.message || 'Google Cloud Logging SDK request failed.',
        code: 'GCP_LOGGING_ERROR',
      });
    }
  });

  // =========================================================================
  // 5. Google Cloud IAM & Resource Manager (googleapis)
  // =========================================================================
  router.post('/gcp/iam', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const body = (req.body || {}) as {
      action?: 'list_service_accounts' | 'test_permissions' | 'get_policy';
      projectId?: string;
      permissions?: string[];
    };

    try {
      const ctx = extractGoogleAuthFromRequest(req);
      if (ctx.mode === 'none') {
        return res.status(401).json({
          ok: false,
          error: 'Google OAuth sign-in or server GCP Service Account is required for Cloud IAM.',
          code: 'MISSING_GCP_AUTH',
        });
      }
      if (!ctx.projectId || !SAFE_GCP_ID_REGEX.test(ctx.projectId)) {
        return res.status(400).json({ ok: false, error: 'Valid Google Cloud Project ID is required.', code: 'INVALID_GCP_PROJECT' });
      }

      const action = body.action || 'list_service_accounts';

      if (action === 'list_service_accounts') {
        const data = await googleRestJson<{ accounts?: unknown[] }>(
          ctx,
          `https://iam.googleapis.com/v1/projects/${encodeURIComponent(ctx.projectId)}/serviceAccounts?pageSize=30`
        );
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'gcp', module: 'Cloud IAM', action, status: 200, ok: true, durationMs, target: ctx.projectId });
        return res.json({ ok: true, action, projectId: ctx.projectId, durationMs, data: data.accounts || [] });
      }

      if (action === 'test_permissions') {
        const perms = Array.isArray(body.permissions) && body.permissions.length > 0
          ? body.permissions.slice(0, 20).map((p) => String(p))
          : ['storage.buckets.list', 'cloudkms.keyRings.list', 'logging.logEntries.list', 'iam.serviceAccounts.list'];
        const data = await googleRestJson(
          ctx,
          `https://cloudresourcemanager.googleapis.com/v3/projects/${encodeURIComponent(ctx.projectId)}:testIamPermissions`,
          { method: 'POST', body: { permissions: perms } }
        );
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'gcp', module: 'Cloud IAM', action, status: 200, ok: true, durationMs, target: ctx.projectId });
        return res.json({ ok: true, action, projectId: ctx.projectId, durationMs, data });
      }

      if (action === 'get_policy') {
        const data = await googleRestJson(
          ctx,
          `https://cloudresourcemanager.googleapis.com/v3/projects/${encodeURIComponent(ctx.projectId)}:getIamPolicy`,
          { method: 'POST', body: {} }
        );
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'gcp', module: 'Cloud IAM', action, status: 200, ok: true, durationMs, target: ctx.projectId });
        return res.json({ ok: true, action, projectId: ctx.projectId, durationMs, data });
      }

      return res.status(400).json({ ok: false, error: `Unsupported Cloud IAM action "${action}".` });
    } catch (err: any) {
      const durationMs = Date.now() - started;
      const status = typeof err?.status === 'number' ? err.status : 502;
      recordSdkAudit({ vendor: 'gcp', module: 'Cloud IAM', action: body.action || 'list_service_accounts', status, ok: false, durationMs, target: body.projectId || 'gcp' });
      return res.status(status).json({
        ok: false,
        durationMs,
        error: err?.message || 'Google Cloud IAM request failed.',
        code: 'GCP_IAM_ERROR',
      });
    }
  });

  // =========================================================================
  // 6. Android Management API (EMM) + Super Enrollment Lifecycle via googleapis
  // =========================================================================
  function escapeHtmlSafe(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeAmapiPolicyResource(enterprise: string, rawPolicy?: string): string | undefined {
    const cleaned = String(rawPolicy || '').trim();
    if (!cleaned) return undefined;
    if (/^enterprises\/[a-zA-Z0-9_-]{3,80}\/policies\/[a-zA-Z0-9_.-]{1,80}$/.test(cleaned)) {
      return cleaned;
    }
    const shortId = cleaned.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 80);
    if (!shortId) return undefined;
    return `${enterprise}/policies/${shortId}`;
  }

  router.get('/android/emm/signup-callback', (req: Request, res: Response): any => {
    const rawToken = typeof req.query.enterpriseToken === 'string' ? req.query.enterpriseToken.trim().slice(0, 512) : '';
    const safeHtmlToken = escapeHtmlSafe(rawToken || 'MISSING_ENTERPRISE_TOKEN');
    const serializedToken = JSON.stringify(rawToken)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\//g, '\\u002f');

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Android Enterprise Signup Callback</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 32px 16px; }
    .card { max-width: 520px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 24px; }
    h1 { font-size: 16px; margin: 0 0 8px; }
    p { font-size: 13px; color: #475569; margin: 0 0 16px; line-height: 1.5; }
    .token-box { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; background: #0f172a; color: #f8fafc; padding: 12px; border-radius: 8px; word-break: break-all; margin-bottom: 16px; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
    button { height: 36px; padding: 0 14px; border-radius: 8px; border: 1px solid #cbd5e1; background: #ffffff; color: #0f172a; font-size: 12px; font-weight: 600; cursor: pointer; }
    button.primary { background: #2563eb; border-color: #2563eb; color: #ffffff; }
    .status { font-size: 12px; color: #059669; margin-top: 10px; font-weight: 600; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Google Android Enterprise Signup Token</h1>
    <p>${rawToken ? 'Your Google Enterprise onboarding callback succeeded. Returning token to PowerStage Pro...' : 'No enterpriseToken query parameter was found on this callback URL.'}</p>
    <div class="token-box" id="tok">${safeHtmlToken}</div>
    <div class="actions">
      <button class="primary" type="button" id="copyBtn">Copy Enterprise Token</button>
      <button type="button" onclick="window.close()">Close Window</button>
    </div>
    <div class="status" id="statusMsg"></div>
  </div>
  <script>
    (function () {
      var token = ${serializedToken};
      var statusEl = document.getElementById('statusMsg');
      if (token && window.opener && window.opener !== window) {
        try {
          window.opener.postMessage({ type: 'POWERSTAGE_AMAPI_ENTERPRISE_TOKEN', enterpriseToken: token }, window.location.origin);
          if (statusEl) statusEl.textContent = 'Sent token back to PowerStage Pro opener tab.';
          setTimeout(function () { try { window.close(); } catch (e) {} }, 1200);
        } catch (e) {
          if (statusEl) statusEl.textContent = 'Copy the token above and paste it into the Enterprise Onboarding Wizard.';
        }
      }
      var copyBtn = document.getElementById('copyBtn');
      if (copyBtn) {
        copyBtn.addEventListener('click', function () {
          if (navigator.clipboard && token) {
            navigator.clipboard.writeText(token).then(function () {
              if (statusEl) statusEl.textContent = 'Copied token to clipboard.';
            });
          }
        });
      }
    })();
  </script>
</body>
</html>`);
  });

  // =========================================================================
  // 6b. Real-Time AMAPI Cloud Pub/Sub Push Webhook & Live SSE Event Stream
  // =========================================================================
  router.post('/android/emm/pubsub', (req: Request, res: Response): any => {
    const started = Date.now();
    const configuredToken = (process.env.POWERSTAGE_PUBSUB_TOKEN || '').trim();
    const authHeader = (req.get('authorization') || '').trim();
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const headerTok = (req.get('x-powerstage-pubsub-token') || '').trim();
    const queryTok = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const suppliedTok = bearer || headerTok || queryTok;

    const authorized = configuredToken
      ? Boolean(suppliedTok && safeTimingEqual(suppliedTok, configuredToken)) || isSameOriginBrowserRequest(req)
      : isSameOriginBrowserRequest(req);

    if (!authorized) {
      return res.status(401).json({
        ok: false,
        error: configuredToken
          ? 'Invalid or missing Pub/Sub verification token.'
          : 'POWERSTAGE_PUBSUB_TOKEN is unset; external webhook POSTs are blocked unless dispatched same-origin.',
        code: 'UNAUTHORIZED_PUBSUB_WEBHOOK',
      });
    }

    const body = (req.body || {}) as {
      message?: {
        data?: string;
        messageId?: string;
        publishTime?: string;
        attributes?: Record<string, string>;
      };
      subscription?: string;
      notificationType?: string;
      enterpriseName?: string;
      deviceName?: string;
      payload?: unknown;
    };

    const attributes: Record<string, string> = {};
    if (body.message?.attributes && typeof body.message.attributes === 'object') {
      for (const [k, v] of Object.entries(body.message.attributes)) {
        if (typeof v === 'string') {
          attributes[String(k).slice(0, 64)] = v.slice(0, 256);
        }
      }
    }

    let decodedPayload: any = body.payload ?? null;
    if (typeof body.message?.data === 'string' && body.message.data.trim()) {
      try {
        const rawDecoded = Buffer.from(body.message.data.trim(), 'base64').toString('utf8');
        try {
          decodedPayload = JSON.parse(rawDecoded);
        } catch {
          decodedPayload = rawDecoded.slice(0, 4096);
        }
      } catch {
        decodedPayload = { rawBase64: body.message.data.slice(0, 256) };
      }
    }

    const deviceNameCandidate =
      (decodedPayload && typeof decodedPayload === 'object' && typeof decodedPayload.name === 'string'
        ? decodedPayload.name
        : '') ||
      (decodedPayload && typeof decodedPayload === 'object' && typeof decodedPayload.deviceName === 'string'
        ? decodedPayload.deviceName
        : '') ||
      attributes.deviceName ||
      body.deviceName ||
      '';

    const enterpriseFromDevice =
      typeof deviceNameCandidate === 'string' && deviceNameCandidate.startsWith('enterprises/')
        ? deviceNameCandidate.split('/').slice(0, 2).join('/')
        : '';

    const enterpriseName =
      (decodedPayload && typeof decodedPayload === 'object' && typeof decodedPayload.enterpriseName === 'string'
        ? decodedPayload.enterpriseName
        : '') ||
      attributes.enterpriseName ||
      body.enterpriseName ||
      enterpriseFromDevice ||
      'enterprises/unknown';

    const notificationType =
      attributes.notificationType ||
      (decodedPayload && typeof decodedPayload === 'object' && typeof decodedPayload.notificationType === 'string'
        ? decodedPayload.notificationType
        : '') ||
      body.notificationType ||
      (decodedPayload && typeof decodedPayload === 'object' && decodedPayload.appliedState ? 'STATUS_REPORT' : 'AMAPI_PUSH');

    const eventRecord: AmapiPubsubEvent = {
      id: `psub_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`,
      receivedAtIso: new Date().toISOString(),
      publishTime: body.message?.publishTime,
      messageId: body.message?.messageId,
      notificationType: String(notificationType).slice(0, 64),
      enterpriseName: String(enterpriseName).slice(0, 128),
      deviceName: String(deviceNameCandidate).slice(0, 180),
      subscription: typeof body.subscription === 'string' ? body.subscription.slice(0, 200) : undefined,
      attributes,
      payload: decodedPayload,
    };

    amapiPubsubEvents.unshift(eventRecord);
    if (amapiPubsubEvents.length > MAX_AMAPI_PUBSUB_EVENTS) {
      amapiPubsubEvents.length = MAX_AMAPI_PUBSUB_EVENTS;
    }

    broadcastAmapiPubsubEvent(eventRecord);

    recordSdkAudit({
      vendor: 'google_android',
      module: 'AMAPI Pub/Sub',
      action: eventRecord.notificationType,
      status: 200,
      ok: true,
      durationMs: Date.now() - started,
      target: eventRecord.deviceName || eventRecord.enterpriseName,
    });

    return res.status(200).json({ ok: true, event: eventRecord });
  });

  router.get('/android/emm/events', requireOptionalApiKey, (req: Request, res: Response): any => {
    const wantsStream =
      req.query.stream === '1' ||
      req.query.stream === 'true' ||
      (req.get('accept') || '').includes('text/event-stream');

    if (wantsStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      amapiSseClients.add(res);
      res.write(`event: snapshot\ndata: ${JSON.stringify(amapiPubsubEvents.slice(0, 40))}\n\n`);

      const keepAliveTimer = setInterval(() => {
        try {
          res.write(`: keepalive ${Date.now()}\n\n`);
        } catch {
          clearInterval(keepAliveTimer);
          amapiSseClients.delete(res);
        }
      }, 20000);

      req.on('close', () => {
        clearInterval(keepAliveTimer);
        amapiSseClients.delete(res);
      });
      return;
    }

    return res.json({
      ok: true,
      count: amapiPubsubEvents.length,
      events: amapiPubsubEvents,
    });
  });

  router.post('/android/emm', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const body = (req.body || {}) as {
      action?:
        | 'create_signup_url'
        | 'create_enterprise'
        | 'get_enterprise'
        | 'list_enterprises'
        | 'list_policies'
        | 'get_policy'
        | 'patch_policy'
        | 'delete_policy'
        | 'list_enrollment_tokens'
        | 'create_enrollment_token'
        | 'delete_enrollment_token'
        | 'list_devices'
        | 'get_device'
        | 'patch_device'
        | 'issue_device_command';
      projectId?: string;
      callbackUrl?: string;
      signupUrlName?: string;
      enterpriseToken?: string;
      enterpriseDisplayName?: string;
      enterpriseId?: string;
      policyName?: string;
      policyJson?: Record<string, unknown>;
      tokenName?: string;
      durationSeconds?: number;
      oneTimeOnly?: boolean;
      allowPersonalUsage?: 'PERSONAL_USAGE_ALLOWED' | 'PERSONAL_USAGE_DISALLOWED' | 'PERSONAL_USAGE_DISALLOWED_USERLESS';
      additionalData?: string;
      deviceName?: string;
      deviceState?: 'ACTIVE' | 'DISABLED';
      disabledReason?: string;
      commandType?: 'LOCK' | 'REBOOT' | 'RESET_PASSWORD' | 'RELINQUISH_OWNERSHIP' | 'START_LOST_MODE' | 'STOP_LOST_MODE' | 'WIPE';
      newPassword?: string;
      confirmWipe?: boolean;
      lostModeMessage?: string;
      lostModePhoneNumber?: string;
      lostModeOrganization?: string;
    };

    try {
      const ctx = extractGoogleAuthFromRequest(req);
      if (ctx.mode === 'none') {
        return res.status(401).json({
          ok: false,
          error: 'Google OAuth sign-in or server Service Account is required for Android Management API.',
          code: 'MISSING_GOOGLE_AUTH',
        });
      }

      const AM_BASE = 'https://androidmanagement.googleapis.com/v1';
      const action = body.action || 'list_enterprises';

      if (action === 'create_signup_url') {
        const projectId = ctx.projectId;
        if (!projectId || !SAFE_GCP_ID_REGEX.test(projectId)) {
          return res.status(400).json({ ok: false, error: 'Valid Google Cloud Project ID is required to generate an AMAPI signup URL.' });
        }
        const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
        const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
        const defaultCallback = `${proto}://${host}/api/sdk/android/emm/signup-callback`;
        let callbackUrl = defaultCallback;
        if (typeof body.callbackUrl === 'string' && body.callbackUrl.trim()) {
          const parsedCb = new URL(body.callbackUrl.trim());
          if (parsedCb.protocol === 'https:' || parsedCb.hostname === 'localhost') {
            callbackUrl = parsedCb.toString();
          }
        }
        const data = await googleRestJson(
          ctx,
          `${AM_BASE}/signupUrls?projectId=${encodeURIComponent(projectId)}&callbackUrl=${encodeURIComponent(callbackUrl)}`,
          { method: 'POST', body: {} }
        );
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: projectId });
        return res.json({ ok: true, action, projectId, callbackUrl, durationMs, data });
      }

      if (action === 'create_enterprise') {
        const projectId = ctx.projectId;
        const signupUrlName = String(body.signupUrlName || '').trim();
        const enterpriseToken = String(body.enterpriseToken || '').trim();
        const enterpriseDisplayName = String(body.enterpriseDisplayName || 'PowerStage Managed Enterprise').trim().slice(0, 120);
        if (!projectId || !SAFE_GCP_ID_REGEX.test(projectId)) {
          return res.status(400).json({ ok: false, error: 'Valid Google Cloud Project ID is required.' });
        }
        if (!signupUrlName.startsWith('signupUrls/') || !enterpriseToken) {
          return res.status(400).json({ ok: false, error: 'signupUrlName ("signupUrls/...") and enterpriseToken are required to bind an Enterprise.' });
        }
        const data = await googleRestJson<{ name?: string }>(
          ctx,
          `${AM_BASE}/enterprises?projectId=${encodeURIComponent(projectId)}&signupUrlName=${encodeURIComponent(signupUrlName)}&enterpriseToken=${encodeURIComponent(enterpriseToken)}&agreementAccepted=true`,
          { method: 'POST', body: { enterpriseDisplayName } }
        );
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: data.name || projectId });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'list_enterprises') {
        const projectId = ctx.projectId;
        if (!projectId) {
          return res.status(400).json({ ok: false, error: 'Google Cloud Project ID is required to list EMM enterprises.' });
        }
        const data = await googleRestJson(
          ctx,
          `${AM_BASE}/enterprises?projectId=${encodeURIComponent(projectId)}&pageSize=25`
        );
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: projectId });
        return res.json({ ok: true, action, durationMs, data });
      }

      const enterprise = String(body.enterpriseId || '').trim();
      if (!enterprise || !/^enterprises\/[a-zA-Z0-9_-]{3,80}$/.test(enterprise)) {
        return res.status(400).json({
          ok: false,
          error: 'Enterprise resource name must match "enterprises/<id>".',
          code: 'INVALID_ENTERPRISE_ID',
        });
      }

      if (action === 'get_enterprise') {
        const data = await googleRestJson(ctx, `${AM_BASE}/${enterprise}`);
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: enterprise });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'list_policies') {
        const data = await googleRestJson(ctx, `${AM_BASE}/${enterprise}/policies?pageSize=30`);
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: enterprise });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'get_policy') {
        const fullPolicy = normalizeAmapiPolicyResource(enterprise, body.policyName);
        if (!fullPolicy) {
          return res.status(400).json({ ok: false, error: 'Valid policy ID or path is required.' });
        }
        const data = await googleRestJson(ctx, `${AM_BASE}/${fullPolicy}`);
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: fullPolicy });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'patch_policy') {
        const fullPolicy = normalizeAmapiPolicyResource(enterprise, body.policyName || 'default');
        if (!fullPolicy || !body.policyJson || typeof body.policyJson !== 'object' || Array.isArray(body.policyJson)) {
          return res.status(400).json({ ok: false, error: 'Valid policyName and JSON policy object are required.' });
        }
        const data = await googleRestJson(ctx, `${AM_BASE}/${fullPolicy}`, {
          method: 'PATCH',
          body: body.policyJson,
        });
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: fullPolicy });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'delete_policy') {
        const fullPolicy = normalizeAmapiPolicyResource(enterprise, body.policyName);
        if (!fullPolicy) {
          return res.status(400).json({ ok: false, error: 'Valid policy ID or path is required to delete.' });
        }
        const data = await googleRestJson(ctx, `${AM_BASE}/${fullPolicy}`, { method: 'DELETE' });
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: fullPolicy });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'list_enrollment_tokens') {
        const data = await googleRestJson(ctx, `${AM_BASE}/${enterprise}/enrollmentTokens?pageSize=50`);
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: enterprise });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'create_enrollment_token') {
        const normalizedPolicy = normalizeAmapiPolicyResource(enterprise, body.policyName);
        const durationSec = Math.min(Math.max(Math.round(Number(body.durationSeconds || 3600)), 60), 7776000);
        const allowPersonal =
          body.allowPersonalUsage === 'PERSONAL_USAGE_DISALLOWED' ||
          body.allowPersonalUsage === 'PERSONAL_USAGE_DISALLOWED_USERLESS'
            ? body.allowPersonalUsage
            : 'PERSONAL_USAGE_ALLOWED';

        const data = await googleRestJson(ctx, `${AM_BASE}/${enterprise}/enrollmentTokens`, {
          method: 'POST',
          body: {
            duration: `${durationSec}s`,
            ...(normalizedPolicy ? { policyName: normalizedPolicy } : {}),
            allowPersonalUsage: allowPersonal,
            ...(typeof body.oneTimeOnly === 'boolean' ? { oneTimeOnly: body.oneTimeOnly } : {}),
            ...(typeof body.additionalData === 'string' && body.additionalData.trim()
              ? { additionalData: body.additionalData.trim().slice(0, 512) }
              : {}),
          },
        });
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: normalizedPolicy || enterprise });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'delete_enrollment_token') {
        const rawTokName = String(body.tokenName || '').trim();
        const fullTok = rawTokName.startsWith(`${enterprise}/enrollmentTokens/`)
          ? rawTokName
          : `${enterprise}/enrollmentTokens/${rawTokName.replace(/[^a-zA-Z0-9_-]/g, '')}`;
        if (!/^enterprises\/[a-zA-Z0-9_-]+\/enrollmentTokens\/[a-zA-Z0-9_-]+$/.test(fullTok)) {
          return res.status(400).json({ ok: false, error: 'Valid enrollmentToken resource name is required.' });
        }
        const data = await googleRestJson(ctx, `${AM_BASE}/${fullTok}`, { method: 'DELETE' });
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: fullTok });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'list_devices') {
        const data = await googleRestJson(ctx, `${AM_BASE}/${enterprise}/devices?pageSize=50`);
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: enterprise });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'get_device') {
        const devName = String(body.deviceName || '').trim();
        if (!devName || !/^enterprises\/[a-zA-Z0-9_-]+\/devices\/[a-zA-Z0-9_-]+$/.test(devName)) {
          return res.status(400).json({ ok: false, error: 'Device name must match "enterprises/<id>/devices/<deviceId>".' });
        }
        const data = await googleRestJson(ctx, `${AM_BASE}/${devName}`);
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: devName });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'patch_device') {
        const devName = String(body.deviceName || '').trim();
        if (!devName || !/^enterprises\/[a-zA-Z0-9_-]+\/devices\/[a-zA-Z0-9_-]+$/.test(devName)) {
          return res.status(400).json({ ok: false, error: 'Device name must match "enterprises/<id>/devices/<deviceId>".' });
        }
        const requestBody: Record<string, unknown> = {};
        const maskFields: string[] = [];
        const normalizedPolicy = normalizeAmapiPolicyResource(enterprise, body.policyName);
        if (normalizedPolicy) {
          requestBody.policyName = normalizedPolicy;
          maskFields.push('policyName');
        }
        if (body.deviceState === 'ACTIVE' || body.deviceState === 'DISABLED') {
          requestBody.state = body.deviceState;
          maskFields.push('state');
        }
        if (typeof body.disabledReason === 'string' && body.disabledReason.trim()) {
          requestBody.disabledReason = { defaultMessage: body.disabledReason.trim().slice(0, 240) };
          maskFields.push('disabledReason');
        }
        if (maskFields.length === 0) {
          return res.status(400).json({ ok: false, error: 'Provide policyName or deviceState to patch device.' });
        }
        const data = await googleRestJson(
          ctx,
          `${AM_BASE}/${devName}?updateMask=${encodeURIComponent(maskFields.join(','))}`,
          { method: 'PATCH', body: requestBody }
        );
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action, status: 200, ok: true, durationMs, target: devName });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'issue_device_command') {
        const devName = String(body.deviceName || '').trim();
        if (!devName || !/^enterprises\/[a-zA-Z0-9_-]+\/devices\/[a-zA-Z0-9_-]+$/.test(devName)) {
          return res.status(400).json({ ok: false, error: 'Device name must match "enterprises/<id>/devices/<deviceId>".' });
        }
        const cmdType = body.commandType || 'LOCK';
        if (cmdType === 'WIPE' && body.confirmWipe !== true) {
          return res.status(400).json({ ok: false, error: 'Factory WIPE command requires explicit confirmWipe: true confirmation.' });
        }
        const commandBody: Record<string, unknown> = { type: cmdType };
        if (cmdType === 'RESET_PASSWORD' && typeof body.newPassword === 'string' && body.newPassword.trim()) {
          commandBody.newPassword = body.newPassword.trim().slice(0, 64);
          commandBody.flags = ['REQUIRE_ENTRY'];
        } else if (cmdType === 'START_LOST_MODE') {
          commandBody.startLostModeParams = {
            lostMessage: { defaultMessage: String(body.lostModeMessage || 'This corporate device is locked. Contact IT Security.').slice(0, 200) },
            ...(body.lostModePhoneNumber?.trim()
              ? { lostPhoneNumber: { defaultMessage: body.lostModePhoneNumber.trim().slice(0, 32) } }
              : {}),
            ...(body.lostModeOrganization?.trim()
              ? { lostOrganization: { defaultMessage: body.lostModeOrganization.trim().slice(0, 80) } }
              : {}),
          };
        }

        const data = await googleRestJson(ctx, `${AM_BASE}/${devName}:issueCommand`, {
          method: 'POST',
          body: commandBody,
        });
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action: `${action}:${cmdType}`, status: 200, ok: true, durationMs, target: devName });
        return res.json({ ok: true, action, durationMs, data });
      }

      return res.status(400).json({ ok: false, error: `Unsupported EMM action "${action}".` });
    } catch (err: any) {
      const durationMs = Date.now() - started;
      const status = typeof err?.status === 'number' ? err.status : 502;
      recordSdkAudit({ vendor: 'google_android', module: 'Android Management EMM', action: body.action || 'list_enterprises', status, ok: false, durationMs, target: body.enterpriseId || body.projectId || 'emm' });
      return res.status(status).json({
        ok: false,
        durationMs,
        error: err?.message || 'Android Management API request failed.',
        code: 'ANDROID_EMM_ERROR',
      });
    }
  });

  // =========================================================================
  // 6b. Custom afw# DPC Readiness & APK Checksum Converter
  // =========================================================================
  router.post('/android/afw/prepare-dpc', requireOptionalApiKey, (req: Request, res: Response): any => {
    const started = Date.now();
    const body = (req.body || {}) as {
      customTag?: string;
      packageName?: string;
      adminReceiverClass?: string;
      downloadUrl?: string;
      sha256CertFingerprintHex?: string;
      enrollmentServerUrl?: string;
      wifiSsid?: string;
    };

    const rawTag = String(body.customTag || 'myfleet').trim().replace(/^afw#/i, '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
    if (rawTag.length < 2) {
      return res.status(400).json({ ok: false, error: 'Custom afw# identifier tag must be at least 2 alphanumeric characters.' });
    }
    const afwCode = `afw#${rawTag}`;
    const packageName = String(body.packageName || 'com.enterprise.customdpc').trim().replace(/[^a-zA-Z0-9._]/g, '').slice(0, 120) || 'com.enterprise.customdpc';
    const rawReceiver = String(body.adminReceiverClass || '.DeviceAdminReceiver').trim().replace(/[^a-zA-Z0-9._$]/g, '').slice(0, 120) || '.DeviceAdminReceiver';
    const receiverFqcn = rawReceiver.startsWith('.') ? `${packageName}${rawReceiver}` : rawReceiver.includes('.') ? rawReceiver : `${packageName}.${rawReceiver}`;
    const componentName = rawReceiver.startsWith('.') ? `${packageName}/${rawReceiver}` : `${packageName}/${receiverFqcn}`;
    const downloadUrl = String(body.downloadUrl || `https://mdm.enterprise.local/apk/${rawTag}-dpc-release.apk`).trim().slice(0, 320);
    const enrollmentServerUrl = String(body.enrollmentServerUrl || 'https://mdm.enterprise.local/enroll').trim().slice(0, 320);

    const cleanHex = String(body.sha256CertFingerprintHex || '').replace(/[:\s-]/g, '').toLowerCase();
    let signatureChecksum = '';
    let isPlaceholderChecksum = false;
    if (cleanHex) {
      if (!/^[a-f0-9]{64}$/.test(cleanHex)) {
        return res.status(400).json({ ok: false, error: 'SHA-256 signing certificate fingerprint must be exactly 64 hex characters (32 bytes).' });
      }
      signatureChecksum = bytesToBase64Url(Buffer.from(cleanHex, 'hex'));
    } else {
      isPlaceholderChecksum = true;
      signatureChecksum = 'REPLACE_WITH_BASE64URL_OF_APK_SIGNING_SHA256';
    }

    const androidManifestXml = `<!-- AndroidManifest.xml excerpt required for Play EMM DPC Registration (${afwCode}) -->
<application>
  <receiver
    android:name="${receiverFqcn}"
    android:permission="android.permission.BIND_DEVICE_ADMIN"
    android:exported="true">
    <meta-data
      android:name="android.app.device_admin"
      android:resource="@xml/device_admin_receiver" />
    <intent-filter>
      <action android:name="android.app.action.DEVICE_ADMIN_ENABLED" />
    </intent-filter>
  </receiver>

  <!-- Android 10+ Unified Provisioning Mode Activity -->
  <activity
    android:name="${packageName}.GetProvisioningModeActivity"
    android:permission="android.permission.BIND_DEVICE_ADMIN"
    android:exported="true">
    <intent-filter>
      <action android:name="android.app.action.GET_PROVISIONING_MODE" />
      <category android:name="android.intent.category.DEFAULT" />
    </intent-filter>
  </activity>

  <!-- Post-Provisioning Policy Compliance Handoff -->
  <activity
    android:name="${packageName}.AdminPolicyComplianceActivity"
    android:permission="android.permission.BIND_DEVICE_ADMIN"
    android:exported="true">
    <intent-filter>
      <action android:name="android.app.action.ADMIN_POLICY_COMPLIANCE" />
      <category android:name="android.intent.category.DEFAULT" />
    </intent-filter>
  </activity>
</application>`;

    const sixTapQrPayload: Record<string, unknown> = {
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': componentName,
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': downloadUrl,
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM': signatureChecksum,
      'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
      ...(body.wifiSsid?.trim() ? { 'android.app.extra.PROVISIONING_WIFI_SSID': body.wifiSsid.trim().slice(0, 64) } : {}),
      'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': {
        afwTag: afwCode,
        server: enrollmentServerUrl,
      },
    };

    const playDpcRegistrationDossier = {
      requestedAfwIdentifier: afwCode,
      dpcPackageName: packageName,
      deviceAdminReceiver: receiverFqcn,
      signingCertSha256Hex: cleanHex || 'PENDING_KEYTOOL_PRINTCERT',
      base64UrlSignatureChecksum: signatureChecksum,
      apkDownloadLocation: downloadUrl,
      globalActivationRequirement: 'Requires Google Play EMM DPC registration & approval by Google Android Enterprise to resolve globally during OOBE Google Sign-In. Immediate factory staging works today via the 6-Tap QR JSON above or ADB Device Owner.',
      verificationChecklist: [
        '1. Sign release APK with Google Play App Signing or dedicated enterprise keystore.',
        '2. Run `apksigner verify --print-certs release.apk` and paste the 64-hex SHA-256 digest here.',
        '3. Declare GET_PROVISIONING_MODE and ADMIN_POLICY_COMPLIANCE exported activities in AndroidManifest.xml.',
        '4. Publish release APK to Google Play Console (Closed/Production) and submit this Dossier to Google Android Enterprise.',
      ],
    };

    const adbStageCommands = [
      `# Immediate local test before global Google afw# registration approval:`,
      `adb install -r ${rawTag}-dpc-release.apk`,
      `adb shell dpm set-device-owner --name "${afwCode}" ${componentName}`,
    ];

    const durationMs = Date.now() - started;
    recordSdkAudit({ vendor: 'google_android', module: 'Custom afw# DPC Prep', action: 'prepare_dpc', status: 200, ok: true, durationMs, target: afwCode });

    return res.json({
      ok: true,
      afwCode,
      packageName,
      componentName,
      signatureChecksum,
      isPlaceholderChecksum,
      androidManifestXml,
      sixTapQrPayload,
      playDpcRegistrationDossier,
      adbStageCommands,
      durationMs,
    });
  });

  // =========================================================================
  // 7. Android Zero-Touch Enrollment API (androiddeviceprovisioning)
  // =========================================================================
  router.post('/android/zte', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const body = (req.body || {}) as {
      action?: 'list_customers' | 'list_vendors' | 'find_devices' | 'claim_device' | 'batch_claim_devices';
      partnerId?: string;
      customerId?: string;
      imei?: string;
      serialNumber?: string;
      manufacturer?: string;
      configurationId?: string;
      devices?: Array<{ imei?: string; serialNumber?: string; manufacturer?: string }>;
    };

    try {
      const ctx = extractGoogleAuthFromRequest(req);
      if (ctx.mode === 'none') {
        return res.status(401).json({
          ok: false,
          error: 'Google OAuth sign-in is required for Android Zero-Touch Enrollment API.',
          code: 'MISSING_GOOGLE_AUTH',
        });
      }

      const ZTE_BASE = 'https://androiddeviceprovisioning.googleapis.com/v1';
      const action = body.action || 'list_customers';

      if (action === 'list_customers') {
        const data = await googleRestJson(ctx, `${ZTE_BASE}/customers?pageSize=25`);
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Zero-Touch ZTE', action, status: 200, ok: true, durationMs, target: 'customers' });
        return res.json({ ok: true, action, durationMs, data });
      }

      const partnerId = String(body.partnerId || '').replace(/[^0-9]/g, '');
      if (!partnerId) {
        return res.status(400).json({ ok: false, error: 'Numeric Google Zero-Touch Reseller Partner ID is required.' });
      }

      if (action === 'list_vendors') {
        const data = await googleRestJson(ctx, `${ZTE_BASE}/partners/${partnerId}/vendors`);
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Zero-Touch ZTE', action, status: 200, ok: true, durationMs, target: `partners/${partnerId}` });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'find_devices') {
        const data = await googleRestJson(ctx, `${ZTE_BASE}/partners/${partnerId}/devices:findByIdentifier`, {
          method: 'POST',
          body: {
            deviceIdentifier: {
              ...(body.imei ? { imei: String(body.imei).trim() } : {}),
              ...(body.serialNumber ? { serialNumber: String(body.serialNumber).trim() } : {}),
              ...(body.manufacturer ? { manufacturer: String(body.manufacturer).trim() } : {}),
            },
          },
        });
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Zero-Touch ZTE', action, status: 200, ok: true, durationMs, target: body.imei || body.serialNumber || partnerId });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'claim_device') {
        const customerId = String(body.customerId || '').replace(/[^0-9]/g, '');
        if (!customerId) {
          return res.status(400).json({ ok: false, error: 'Numeric Zero-Touch customerId is required to claim hardware.' });
        }
        const data = await googleRestJson(ctx, `${ZTE_BASE}/partners/${partnerId}/devices:claim`, {
          method: 'POST',
          body: {
            customerId,
            sectionType: 'SECTION_TYPE_ZERO_TOUCH',
            deviceIdentifier: {
              ...(body.imei ? { imei: String(body.imei).trim() } : {}),
              ...(body.serialNumber ? { serialNumber: String(body.serialNumber).trim() } : {}),
              ...(body.manufacturer ? { manufacturer: String(body.manufacturer).trim() } : {}),
            },
          },
        });
        const durationMs = Date.now() - started;
        recordSdkAudit({ vendor: 'google_android', module: 'Zero-Touch ZTE', action, status: 200, ok: true, durationMs, target: body.imei || body.serialNumber || customerId });
        return res.json({ ok: true, action, durationMs, data });
      }

      if (action === 'batch_claim_devices') {
        const customerId = String(body.customerId || '').replace(/[^0-9]/g, '');
        if (!customerId) {
          return res.status(400).json({ ok: false, error: 'Numeric Zero-Touch customerId is required for batch claiming.' });
        }
        const rawDevices = Array.isArray(body.devices) ? body.devices.slice(0, 50) : [];
        if (rawDevices.length === 0) {
          return res.status(400).json({ ok: false, error: 'Provide up to 50 devices with IMEI or Serial Number.' });
        }
        const results: Array<{
          index: number;
          identifier: string;
          ok: boolean;
          status: number;
          deviceId?: string;
          deviceName?: string;
          error?: string;
        }> = [];

        for (let i = 0; i < rawDevices.length; i += 1) {
          const item = rawDevices[i] || {};
          const imei = item.imei ? String(item.imei).trim().slice(0, 48) : '';
          const serialNumber = item.serialNumber ? String(item.serialNumber).trim().slice(0, 64) : '';
          const manufacturer = item.manufacturer ? String(item.manufacturer).trim().slice(0, 64) : body.manufacturer ? String(body.manufacturer).trim().slice(0, 64) : '';
          const identifier = imei || serialNumber || `row-${i + 1}`;
          if (!imei && !serialNumber) {
            results.push({ index: i, identifier, ok: false, status: 400, error: 'Missing IMEI and serialNumber.' });
            continue;
          }
          try {
            const claimData = await googleRestJson<{ deviceId?: string; deviceName?: string }>(
              ctx,
              `${ZTE_BASE}/partners/${partnerId}/devices:claim`,
              {
                method: 'POST',
                body: {
                  customerId,
                  sectionType: 'SECTION_TYPE_ZERO_TOUCH',
                  deviceIdentifier: {
                    ...(imei ? { imei } : {}),
                    ...(serialNumber ? { serialNumber } : {}),
                    ...(manufacturer ? { manufacturer } : {}),
                  },
                },
              }
            );
            results.push({
              index: i,
              identifier,
              ok: true,
              status: 200,
              deviceId: claimData.deviceId || undefined,
              deviceName: claimData.deviceName || undefined,
            });
          } catch (claimErr: any) {
            results.push({
              index: i,
              identifier,
              ok: false,
              status: typeof claimErr?.status === 'number' ? claimErr.status : 502,
              error: claimErr?.message || 'Zero-Touch claim rejected.',
            });
          }
        }

        const succeeded = results.filter((r) => r.ok).length;
        const failed = results.length - succeeded;
        const durationMs = Date.now() - started;
        recordSdkAudit({
          vendor: 'google_android',
          module: 'Zero-Touch ZTE',
          action: 'batch_claim_devices',
          status: succeeded > 0 ? 200 : 502,
          ok: succeeded > 0,
          durationMs,
          target: `${customerId} (${succeeded}/${results.length})`,
        });
        return res.status(succeeded > 0 ? 200 : 502).json({
          ok: succeeded > 0,
          action,
          durationMs,
          summary: { total: results.length, succeeded, failed },
          results,
        });
      }

      return res.status(400).json({ ok: false, error: `Unsupported Zero-Touch action "${action}".` });
    } catch (err: any) {
      const durationMs = Date.now() - started;
      const status = typeof err?.status === 'number' ? err.status : 502;
      recordSdkAudit({ vendor: 'google_android', module: 'Zero-Touch ZTE', action: body.action || 'list_customers', status, ok: false, durationMs, target: body.partnerId || 'zte' });
      return res.status(status).json({
        ok: false,
        durationMs,
        error: err?.message || 'Android Zero-Touch API request failed.',
        code: 'ANDROID_ZTE_ERROR',
      });
    }
  });

  // =========================================================================
  // 8. Samsung Knox Cloud & AssetLink / KAI Gateway
  // =========================================================================
  router.post('/samsung/token', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const body = (req.body || {}) as {
      regionOrigin?: string;
      clientIdentifier?: string;
      privateKeyPem?: string;
      publicKeyB64?: string;
      validityMinutes?: number;
      exchangeLive?: boolean;
    };

    const clientId = String(body.clientIdentifier || process.env.KNOX_CLIENT_ID || '').trim();
    const privPem = String(body.privateKeyPem || process.env.KNOX_PRIVATE_KEY || '').trim();
    if (!clientId || !privPem) {
      return res.status(400).json({ ok: false, error: 'Knox Client Identifier and PKCS#8 Private Key PEM are required.' });
    }

    try {
      const regionUrl = await assertPublicAllowlistedHost(
        String(body.regionOrigin || 'https://kcs.samsungknox.com').trim(),
        KNOX_ALLOWLIST,
        '.samsungknox.com'
      );
      const signed = signKnoxJwt({
        clientIdentifier: clientId,
        privateKeyPem: privPem,
        publicKeyB64: body.publicKeyB64,
        validityMinutes: body.validityMinutes,
      });

      if (!body.exchangeLive) {
        return res.json({
          ok: true,
          mode: 'jwt_assertion_signed',
          algorithm: signed.algorithm,
          clientIdentifierJwt: signed.jwt,
          tokenEndpoint: `${regionUrl.origin}/ams/v1/users/accesstoken`,
        });
      }

      const tokenEndpoint = `${regionUrl.origin}/ams/v1/users/accesstoken`;
      const upstream = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          clientIdentifierJwt: signed.jwt,
          ...(body.publicKeyB64?.trim() ? { base64EncodedStringPublicKey: body.publicKeyB64.trim() } : {}),
          validityForAccessTokenInMinutes: Math.min(Math.max(Number(body.validityMinutes || 30), 1), 30),
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      const rawText = (await upstream.text()).slice(0, 16384);
      let parsed: unknown = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }
      const durationMs = Date.now() - started;
      recordSdkAudit({ vendor: 'samsung_knox', module: 'Knox Auth', action: 'token_exchange', status: upstream.status, ok: upstream.ok, durationMs, target: regionUrl.hostname });
      return res.status(upstream.ok ? 200 : upstream.status).json({
        ok: upstream.ok,
        algorithm: signed.algorithm,
        status: upstream.status,
        durationMs,
        endpoint: tokenEndpoint,
        clientIdentifierJwt: signed.jwt,
        data: parsed ?? rawText.slice(0, 1200),
      });
    } catch (err: any) {
      const durationMs = Date.now() - started;
      recordSdkAudit({ vendor: 'samsung_knox', module: 'Knox Auth', action: 'token_exchange', status: 502, ok: false, durationMs, target: 'samsungknox.com' });
      return res.status(502).json({ ok: false, durationMs, error: err?.message || 'Samsung Knox Auth exchange failed.' });
    }
  });

  router.post('/samsung/dispatch', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const body = (req.body || {}) as {
      regionOrigin?: string;
      accessToken?: string;
      clientIdentifier?: string;
      service?: 'kme' | 'kg' | 'assetlink' | 'efota' | 'kc';
      action?: string;
      payload?: Record<string, unknown>;
    };

    const token = String(body.accessToken || process.env.KNOX_ACCESS_TOKEN || '').trim();
    if (!token) {
      return res.status(400).json({ ok: false, error: 'Active Samsung Knox Access Token is required.' });
    }

    try {
      const regionUrl = await assertPublicAllowlistedHost(
        String(body.regionOrigin || 'https://kcs.samsungknox.com').trim(),
        KNOX_ALLOWLIST,
        '.samsungknox.com'
      );

      const p = body.payload || {};
      const service = body.service || 'assetlink';
      const action = body.action || 'kai_devices';
      let url = '';
      let method: 'GET' | 'POST' = 'GET';
      let reqBody: string | undefined;

      if (service === 'assetlink') {
        if (action === 'kai_alerts') {
          url = `${regionUrl.origin}/kcs/v1/kai/alerts?pageNum=0&pageSize=20`;
        } else if (action === 'kai_telemetry') {
          url = `${regionUrl.origin}/kcs/v1/kai/telemetry/devices`;
          method = 'POST';
          reqBody = JSON.stringify({ pageNum: 0, pageSize: 20, ...p });
        } else {
          url = `${regionUrl.origin}/kcs/v1/kai/devices?pageNum=0&pageSize=20`;
        }
      } else if (service === 'kme') {
        if (action === 'list_profiles') url = `${regionUrl.origin}/kcs/v1/kme/profiles?pageNum=0&pageSize=20`;
        else if (action === 'upload_devices') {
          url = `${regionUrl.origin}/kcs/v1/kme/devices/upload`;
          method = 'POST';
          reqBody = JSON.stringify(p);
        } else if (action === 'unassign_devices') {
          url = `${regionUrl.origin}/kcs/v1/kme/devices/unassign`;
          method = 'POST';
          reqBody = JSON.stringify(p);
        } else {
          url = `${regionUrl.origin}/kcs/v1.1/kme/devices/list?pageNum=0&pageSize=20`;
        }
      } else if (service === 'kg') {
        if (action === 'kg_authorization') {
          url = `${regionUrl.origin}/kcs/v1.1/kg/authorization`;
        } else if (['kg_lock', 'kg_unlock', 'kg_blink', 'kg_complete'].includes(action)) {
          const suffix = action.replace('kg_', '');
          url = `${regionUrl.origin}/kcs/v1.1/kg/devices/${suffix}`;
          method = 'POST';
          reqBody = JSON.stringify(p);
        } else {
          url = `${regionUrl.origin}/kcs/v1.1/kg/devices/list`;
          method = 'POST';
          reqBody = JSON.stringify({ pageNum: 0, pageSize: 20, ...p });
        }
      } else if (service === 'efota') {
        url = `${regionUrl.origin}/kcs/v1/efota/campaigns?pageNum=0&pageSize=20`;
      } else if (service === 'kc') {
        url = `${regionUrl.origin}/kcs/v1/kc/profiles?pageNum=0&pageSize=20`;
      } else {
        return res.status(400).json({ ok: false, error: `Unsupported Samsung service "${service}".` });
      }

      const headers: Record<string, string> = {
        'x-knox-apitoken': token,
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      };
      const cid = String(body.clientIdentifier || process.env.KNOX_CLIENT_ID || '').trim();
      if (cid) headers['x-knox-client-id'] = cid;
      if (reqBody) headers['Content-Type'] = 'application/json';

      const upstream = await fetch(url, {
        method,
        headers,
        body: reqBody,
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      const rawText = (await upstream.text()).slice(0, 32768);
      let parsed: unknown = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }
      const durationMs = Date.now() - started;
      recordSdkAudit({ vendor: 'samsung_knox', module: service.toUpperCase(), action, status: upstream.status, ok: upstream.ok, durationMs, target: regionUrl.hostname });
      return res.status(upstream.ok ? 200 : upstream.status).json({
        ok: upstream.ok,
        service,
        action,
        status: upstream.status,
        durationMs,
        endpoint: url,
        data: parsed ?? rawText.slice(0, 2000),
      });
    } catch (err: any) {
      const durationMs = Date.now() - started;
      recordSdkAudit({ vendor: 'samsung_knox', module: (body.service || 'samsung').toUpperCase(), action: body.action || 'dispatch', status: 502, ok: false, durationMs, target: 'samsungknox.com' });
      return res.status(502).json({ ok: false, durationMs, error: err?.message || 'Samsung Knox upstream request failed.' });
    }
  });

  // =========================================================================
  // 9. Apple Business Manager (ABM) & Apple School Manager (ASM) API
  // =========================================================================
  router.post('/apple/abm/token', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const body = (req.body || {}) as {
      platform?: 'business' | 'school';
      clientId?: string;
      keyId?: string;
      privateKeyP8?: string;
      exchangeLive?: boolean;
    };

    const clientId = String(body.clientId || process.env.APPLE_ABM_CLIENT_ID || '').trim();
    const keyId = String(body.keyId || process.env.APPLE_ABM_KEY_ID || '').trim();
    const p8Pem = String(body.privateKeyP8 || process.env.APPLE_ABM_PRIVATE_KEY_P8 || '').trim();
    const scope = body.platform === 'school' ? 'school.api' : 'business.api';

    if (!clientId || !keyId || !p8Pem) {
      return res.status(400).json({
        ok: false,
        error: 'Apple Client ID, Key ID (kid), and ES256 .p8 Private Key are required.',
        code: 'MISSING_APPLE_ABM_CREDS',
      });
    }

    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const assertionJwt = signEs256Jwt({
        header: { alg: 'ES256', kid: keyId, typ: 'JWT' },
        payload: {
          sub: clientId,
          aud: 'https://account.apple.com/auth/oauth2/v2/token',
          iat: nowSec,
          exp: nowSec + 86400 * 30,
          jti: randomUUID(),
          iss: clientId,
        },
        privateKeyP8: p8Pem,
      });

      if (!body.exchangeLive) {
        return res.json({
          ok: true,
          mode: 'es256_client_assertion_signed',
          scope,
          tokenEndpoint: 'https://account.apple.com/auth/oauth2/v2/token',
          clientAssertion: assertionJwt,
        });
      }

      const authUrl = await assertPublicAllowlistedHost('https://account.apple.com/auth/oauth2/v2/token', APPLE_AUTH_ALLOWLIST);
      const formParams = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: assertionJwt,
        scope,
      });

      const upstream = await fetch(authUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: formParams.toString(),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      const rawText = (await upstream.text()).slice(0, 16384);
      let parsed: unknown = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }
      const durationMs = Date.now() - started;
      recordSdkAudit({ vendor: 'apple_enterprise', module: body.platform === 'school' ? 'ASM Auth' : 'ABM Auth', action: 'client_assertion_exchange', status: upstream.status, ok: upstream.ok, durationMs, target: 'account.apple.com' });
      return res.status(upstream.ok ? 200 : upstream.status).json({
        ok: upstream.ok,
        scope,
        status: upstream.status,
        durationMs,
        clientAssertion: assertionJwt,
        data: parsed ?? rawText.slice(0, 1200),
      });
    } catch (err: any) {
      const durationMs = Date.now() - started;
      recordSdkAudit({ vendor: 'apple_enterprise', module: 'ABM/ASM Auth', action: 'client_assertion_exchange', status: 502, ok: false, durationMs, target: 'account.apple.com' });
      return res.status(502).json({ ok: false, durationMs, error: err?.message || 'Apple ES256 token exchange failed.' });
    }
  });

  router.post('/apple/abm/dispatch', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const body = (req.body || {}) as {
      platform?: 'business' | 'school';
      accessToken?: string;
      action?: 'list_org_devices' | 'get_org_device' | 'list_mdm_servers' | 'list_mdm_server_devices' | 'assign_mdm_devices';
      serialNumber?: string;
      mdmServerId?: string;
      deviceIds?: string[];
    };

    const token = String(body.accessToken || '').trim();
    if (!token) {
      return res.status(400).json({ ok: false, error: 'Active Apple ABM/ASM Bearer Access Token is required.' });
    }

    const baseHost = body.platform === 'school' ? 'https://api-school.apple.com' : 'https://api-business.apple.com';
    const action = body.action || 'list_org_devices';

    try {
      const originUrl = await assertPublicAllowlistedHost(baseHost, APPLE_ABM_ALLOWLIST);
      let targetPath = '/v1/orgDevices?limit=25';
      let method: 'GET' | 'POST' = 'GET';
      let reqBody: string | undefined;

      if (action === 'get_org_device') {
        const serial = encodeURIComponent(String(body.serialNumber || '').trim());
        if (!serial) return res.status(400).json({ ok: false, error: 'Device serialNumber is required.' });
        targetPath = `/v1/orgDevices/${serial}`;
      } else if (action === 'list_mdm_servers') {
        targetPath = '/v1/mdmServers?limit=25';
      } else if (action === 'list_mdm_server_devices') {
        const sid = encodeURIComponent(String(body.mdmServerId || '').trim());
        if (!sid) return res.status(400).json({ ok: false, error: 'mdmServerId is required.' });
        targetPath = `/v1/mdmServers/${sid}/relationships/devices?limit=50`;
      } else if (action === 'assign_mdm_devices') {
        const sid = String(body.mdmServerId || '').trim();
        const ids = Array.isArray(body.deviceIds) ? body.deviceIds.map((d) => String(d).trim()).filter(Boolean) : [];
        if (!sid || ids.length === 0) {
          return res.status(400).json({ ok: false, error: 'mdmServerId and deviceIds array are required.' });
        }
        targetPath = '/v1/orgDeviceActivities';
        method = 'POST';
        reqBody = JSON.stringify({
          data: {
            type: 'orgDeviceActivities',
            attributes: { activityType: 'ASSIGN_DEVICES' },
            relationships: {
              mdmServer: { data: { type: 'mdmServers', id: sid } },
              devices: { data: ids.slice(0, 100).map((id) => ({ type: 'orgDevices', id })) },
            },
          },
        });
      }

      const fullUrl = `${originUrl.origin}${targetPath}`;
      const upstream = await fetch(fullUrl, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(reqBody ? { 'Content-Type': 'application/json' } : {}),
        },
        body: reqBody,
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      const rawText = (await upstream.text()).slice(0, 32768);
      let parsed: unknown = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }
      const durationMs = Date.now() - started;
      recordSdkAudit({ vendor: 'apple_enterprise', module: body.platform === 'school' ? 'ASM API' : 'ABM API', action, status: upstream.status, ok: upstream.ok, durationMs, target: originUrl.hostname });
      return res.status(upstream.ok ? 200 : upstream.status).json({
        ok: upstream.ok,
        action,
        status: upstream.status,
        durationMs,
        endpoint: fullUrl,
        data: parsed ?? rawText.slice(0, 2000),
      });
    } catch (err: any) {
      const durationMs = Date.now() - started;
      recordSdkAudit({ vendor: 'apple_enterprise', module: 'ABM/ASM API', action, status: 502, ok: false, durationMs, target: baseHost });
      return res.status(502).json({ ok: false, durationMs, error: err?.message || 'Apple ABM/ASM API dispatch failed.' });
    }
  });

  // =========================================================================
  // 10. Apple Push Notification service (APNs HTTP/2) Provider Dispatch
  // =========================================================================
  router.post('/apple/apns/push', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const body = (req.body || {}) as {
      environment?: 'production' | 'sandbox';
      teamId?: string;
      keyId?: string;
      topic?: string;
      privateKeyP8?: string;
      deviceToken?: string;
      pushType?: 'mdm' | 'background' | 'alert';
      pushMagic?: string;
      customPayload?: Record<string, unknown>;
      dryRunSignOnly?: boolean;
    };

    const teamId = String(body.teamId || process.env.APPLE_APNS_TEAM_ID || '').trim();
    const keyId = String(body.keyId || process.env.APPLE_APNS_KEY_ID || '').trim();
    const topic = String(body.topic || process.env.APPLE_APNS_TOPIC || '').trim();
    const p8Pem = String(body.privateKeyP8 || process.env.APPLE_APNS_PRIVATE_KEY_P8 || '').trim();
    const deviceToken = String(body.deviceToken || '').replace(/\s+/g, '').trim();

    if (!teamId || !keyId || !topic || !p8Pem) {
      return res.status(400).json({
        ok: false,
        error: 'APNs Team ID, Key ID, Topic (MDM Push Cert/Bundle ID), and ES256 .p8 key are required.',
        code: 'MISSING_APNS_CREDS',
      });
    }
    if (!/^[a-fA-F0-9]{64,200}$/.test(deviceToken)) {
      return res.status(400).json({
        ok: false,
        error: 'deviceToken must be a valid hexadecimal APNs device token (64-200 hex chars).',
        code: 'INVALID_APNS_TOKEN',
      });
    }

    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const apnsJwt = signEs256Jwt({
        header: { alg: 'ES256', kid: keyId },
        payload: { iss: teamId, iat: nowSec },
        privateKeyP8: p8Pem,
      });

      const pushType = body.pushType || 'mdm';
      const jsonPayload =
        pushType === 'mdm'
          ? { mdm: String(body.pushMagic || randomUUID()).trim() }
          : body.customPayload || { aps: { 'content-available': 1 } };

      const apnsOrigin =
        body.environment === 'sandbox' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';

      if (body.dryRunSignOnly) {
        return res.json({
          ok: true,
          mode: 'apns_jwt_signed_dry_run',
          endpoint: `${apnsOrigin}/3/device/${deviceToken}`,
          topic,
          pushType,
          providerJwt: apnsJwt,
          payload: jsonPayload,
        });
      }

      const verifiedOrigin = await assertPublicAllowlistedHost(apnsOrigin, APPLE_APNS_ALLOWLIST);
      const rawBody = JSON.stringify(jsonPayload);

      const apnsResult = await new Promise<{ status: number; apnsId: string; body: string }>((resolve, reject) => {
        const client = http2.connect(verifiedOrigin.origin);
        const timeoutTimer = setTimeout(() => {
          try {
            client.close();
          } catch {}
          reject(new Error('APNs HTTP/2 connection timed out after 10s.'));
        }, 10000);

        client.on('error', (err) => {
          clearTimeout(timeoutTimer);
          try {
            client.close();
          } catch {}
          reject(err);
        });

        const h2Req = client.request({
          ':method': 'POST',
          ':path': `/3/device/${deviceToken}`,
          authorization: `bearer ${apnsJwt}`,
          'apns-topic': topic,
          'apns-push-type': pushType,
          'apns-priority': pushType === 'background' ? '5' : '10',
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(rawBody),
        });

        let status = 0;
        let apnsId = '';
        let respData = '';

        h2Req.on('response', (headers) => {
          status = Number(headers[':status'] || 0);
          apnsId = String(headers['apns-id'] || '');
        });
        h2Req.on('data', (chunk) => {
          respData += String(chunk);
        });
        h2Req.on('end', () => {
          clearTimeout(timeoutTimer);
          try {
            client.close();
          } catch {}
          resolve({ status, apnsId, body: respData.slice(0, 2000) });
        });
        h2Req.on('error', (err) => {
          clearTimeout(timeoutTimer);
          try {
            client.close();
          } catch {}
          reject(err);
        });

        h2Req.write(rawBody);
        h2Req.end();
      });

      const durationMs = Date.now() - started;
      const ok = apnsResult.status >= 200 && apnsResult.status < 300;
      recordSdkAudit({ vendor: 'apple_enterprise', module: 'APNs HTTP/2', action: `push:${pushType}`, status: apnsResult.status || 502, ok, durationMs, target: verifiedOrigin.hostname });

      let parsedApnsBody: unknown = { accepted: ok };
      if (apnsResult.body) {
        try {
          parsedApnsBody = JSON.parse(apnsResult.body);
        } catch {
          parsedApnsBody = { raw: apnsResult.body };
        }
      }

      return res.status(ok ? 200 : apnsResult.status || 502).json({
        ok,
        status: apnsResult.status,
        apnsId: apnsResult.apnsId,
        durationMs,
        endpoint: `${verifiedOrigin.origin}/3/device/${deviceToken}`,
        data: parsedApnsBody,
      });
    } catch (err: any) {
      const durationMs = Date.now() - started;
      recordSdkAudit({ vendor: 'apple_enterprise', module: 'APNs HTTP/2', action: 'push', status: 502, ok: false, durationMs, target: 'push.apple.com' });
      return res.status(502).json({ ok: false, durationMs, error: err?.message || 'APNs HTTP/2 dispatch failed.' });
    }
  });

  // =========================================================================
  // 11. Apple Declarative Device Management (DDM) Declaration Compiler
  // =========================================================================
  router.post('/apple/ddm/compile', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    try {
      const body = (req.body || {}) as {
        declarationType?: 'passcode' | 'software_update' | 'status_subscription' | 'activation_bundle';
        identifier?: string;
        minimumPasscodeLength?: number;
        requireAlphanumeric?: boolean;
        targetOsVersion?: string;
        enforceLocalDateTime?: string;
        udid?: string;
      };

      const declType = body.declarationType || 'passcode';
      const identifier = String(body.identifier || `com.powerstage.ddm.${declType}`).trim().slice(0, 120);
      let declaration: Record<string, unknown>;

      if (declType === 'software_update') {
        declaration = {
          Type: 'com.apple.configuration.softwareupdate.enforcement.specific',
          Identifier: identifier,
          ServerToken: '',
          Payload: {
            TargetOSVersion: String(body.targetOsVersion || '18.3').trim(),
            TargetLocalDateTime: String(body.enforceLocalDateTime || '2026-12-15T22:00:00').trim(),
            DetailsURL: 'https://support.apple.com/en-us/HT201222',
          },
        };
      } else if (declType === 'status_subscription') {
        declaration = {
          Type: 'com.apple.configuration.management.status-subscriptions',
          Identifier: identifier,
          ServerToken: '',
          Payload: {
            StatusItems: [
              { Name: 'device.identifier.serial-number' },
              { Name: 'device.identifier.udid' },
              { Name: 'device.operating-system.version' },
              { Name: 'passcode.is-compliant' },
              { Name: 'security.certificate.list' },
            ],
          },
        };
      } else if (declType === 'activation_bundle') {
        declaration = {
          Type: 'com.apple.activation.simple',
          Identifier: identifier,
          ServerToken: '',
          Payload: {
            StandardConfigurations: [
              'com.powerstage.ddm.passcode',
              'com.powerstage.ddm.software_update',
              'com.powerstage.ddm.status_subscription',
            ],
          },
        };
      } else {
        declaration = {
          Type: 'com.apple.configuration.passcode.settings',
          Identifier: identifier,
          ServerToken: '',
          Payload: {
            MinimumLength: Math.min(Math.max(Number(body.minimumPasscodeLength || 6), 4), 16),
            RequireAlphanumericPasscode: Boolean(body.requireAlphanumeric),
            MaximumInactivityInMinutes: 5,
            MaximumFailedAttempts: 6,
          },
        };
      }

      const canonicalPayload = JSON.stringify(declaration.Payload);
      const tokenHash = Buffer.from(await subtle.digest('SHA-256', new TextEncoder().encode(`${identifier}:${canonicalPayload}`)))
        .toString('hex')
        .slice(0, 24);
      declaration.ServerToken = `st_${tokenHash}`;

      const cmdUuid = `DDM-${Date.now().toString(36).toUpperCase()}`;
      const mdmPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CommandUUID</key><string>${cmdUuid}</string>
  <key>Command</key>
  <dict>
    <key>RequestType</key><string>DeclarativeManagement</string>
    <key>Data</key><data>${Buffer.from(JSON.stringify({ SyncTokens: { DeclarationsToken: declaration.ServerToken, Timestamp: new Date().toISOString() } }), 'utf8').toString('base64')}</data>
  </dict>
  ${body.udid?.trim() ? `<key>UDID</key><string>${body.udid.trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 64)}</string>` : ''}
</dict>
</plist>`;

      return res.json({
        ok: true,
        declaration,
        serverToken: declaration.ServerToken,
        declarativeManagementPlist: mdmPlist,
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'DDM compilation failed.' });
    }
  });

  // =========================================================================
  // 12. MDM Activation Code Creation, Lifecycle & Multi-Channel Deployment
  // =========================================================================
  type MdmActivationPlatform =
    | 'intune'
    | 'android_amapi'
    | 'soti'
    | 'workspace_one'
    | 'esper'
    | 'samsung_kme'
    | 'apple_abm_mdm'
    | 'custom_dpc';

  interface MdmActivationDeploymentLog {
    id: string;
    deployedAtIso: string;
    channel: string;
    target: string;
    ok: boolean;
    summary: string;
  }

  interface CustomSettingDirective {
    namespace: 'global' | 'secure' | 'system';
    key: string;
    value: string;
  }

  interface CustomPresettingsBundle {
    settings: CustomSettingDirective[];
    disablePackages: string[];
    kioskPackage?: string;
    skipSetupWizard?: boolean;
    customJson?: Record<string, unknown>;
  }

  interface CarrierSimPreset {
    carrierName?: string;
    apn?: string;
    mcc?: string;
    mnc?: string;
    protocol?: 'IPV4V6' | 'IPV4' | 'IPV6';
    smdpHost?: string;
    lpaMatchingId?: string;
    lpaString?: string;
  }

  interface MdmActivationCodeRecord {
    id: string;
    activationCode: string;
    afwCode: string;
    platform: MdmActivationPlatform;
    label: string;
    siteOrFleet: string;
    enterpriseName?: string;
    policyName?: string;
    dpcPackage: string;
    dpcComponent: string;
    downloadUrl: string;
    signatureChecksum: string;
    enrollmentServerUrl: string;
    groupId: string;
    wifiSsid: string;
    targetSerialOrImei: string;
    maxUses: number;
    usedCount: number;
    status: 'active' | 'deployed' | 'expired' | 'revoked';
    createdAtIso: string;
    expiresAtIso: string;
    revokedAtIso?: string;
    createdBy: string;
    signatureHex: string;
    liveAmapiTokenValue?: string;
    liveAmapiTokenName?: string;
    liveAmapiQrCode?: string;
    customPresettings: CustomPresettingsBundle;
    carrierPreset?: CarrierSimPreset;
    qrPayload: Record<string, unknown>;
    appleMobileConfigXml: string;
    stageNowXml: string;
    adbDeployCommands: string[];
    deployments: MdmActivationDeploymentLog[];
  }

  const MAX_ACTIVATION_CODES = 250;
  const mdmActivationCodes = new Map<string, MdmActivationCodeRecord>();
  const ephemeralActivationHmacKey = randomBytes(32);

  function getActivationHmacSecret(): string | Buffer {
    const envSecret = (process.env.POWERSTAGE_SIGNING_SECRET || '').trim();
    return envSecret || ephemeralActivationHmacKey;
  }

  function escapeXml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function sanitizeActivationText(val: unknown, maxLen = 180): string {
    return String(val ?? '')
      .replace(/[\r\n\t]/g, ' ')
      .trim()
      .slice(0, maxLen);
  }

  const PLATFORM_DEFAULTS: Record<
    MdmActivationPlatform,
    {
      prefix: string;
      afwCode: string;
      dpcPackage: string;
      dpcComponent: string;
      downloadUrl: string;
      signatureChecksum: string;
      defaultServerUrl: string;
    }
  > = {
    intune: {
      prefix: 'INTUNE',
      afwCode: 'afw#setup',
      dpcPackage: 'com.google.android.apps.work.clouddpc',
      dpcComponent: 'com.google.android.apps.work.clouddpc/.receivers.CloudDeviceAdminReceiver',
      downloadUrl: 'https://play.google.com/managed/downloadManagingApp?identifier=setup',
      signatureChecksum: 'I5YvS0O5hXY46mb01BlRjq4oJJGs2kuUcHvVkAPEXlg',
      defaultServerUrl: 'https://enrollment.manage.microsoft.com',
    },
    android_amapi: {
      prefix: 'AMAPI',
      afwCode: 'afw#setup',
      dpcPackage: 'com.google.android.apps.work.clouddpc',
      dpcComponent: 'com.google.android.apps.work.clouddpc/.receivers.CloudDeviceAdminReceiver',
      downloadUrl: 'https://play.google.com/managed/downloadManagingApp?identifier=setup',
      signatureChecksum: 'I5YvS0O5hXY46mb01BlRjq4oJJGs2kuUcHvVkAPEXlg',
      defaultServerUrl: 'https://androidmanagement.googleapis.com/v1',
    },
    soti: {
      prefix: 'SOTI',
      afwCode: 'afw#mobicontrol',
      dpcPackage: 'net.soti.mobicontrol.androidwork',
      dpcComponent: 'net.soti.mobicontrol.androidwork/.DeviceAdminReceiver',
      downloadUrl: 'https://soti.net/apk/MobiControlAgent.apk',
      signatureChecksum: '',
      defaultServerUrl: 'https://mobicontrol.enterprise.local/mc',
    },
    workspace_one: {
      prefix: 'WS1',
      afwCode: 'afw#hub',
      dpcPackage: 'com.airwatch.androidagent',
      dpcComponent: 'com.airwatch.androidagent/com.airwatch.agent.DeviceAdministratorReceiver',
      downloadUrl: 'https://packages.omnissa.com/hub/android/IntelligentHub.apk',
      signatureChecksum: '',
      defaultServerUrl: 'https://ds.awmdm.com/DeviceServices',
    },
    esper: {
      prefix: 'ESPER',
      afwCode: 'afw#esper',
      dpcPackage: 'io.esper.agent',
      dpcComponent: 'io.esper.agent/.DeviceAdminReceiver',
      downloadUrl: 'https://play.google.com/managed/downloadManagingApp?identifier=esper',
      signatureChecksum: '',
      defaultServerUrl: 'https://api.esper.cloud/v1',
    },
    samsung_kme: {
      prefix: 'KNOX',
      afwCode: 'afw#knox',
      dpcPackage: 'com.sec.knox.kmm',
      dpcComponent: 'com.sec.knox.kmm/.DeviceAdminReceiver',
      downloadUrl: 'https://kcs.samsungknox.com/kme/agent.apk',
      signatureChecksum: '',
      defaultServerUrl: 'https://kcs.samsungknox.com/kcs/v1.1/kme',
    },
    apple_abm_mdm: {
      prefix: 'APPLE',
      afwCode: 'apple-mdm-enroll',
      dpcPackage: 'com.apple.mdm',
      dpcComponent: 'com.apple.mdm.DeclarativeManagement',
      downloadUrl: 'https://api-business.apple.com/v1/mdmServers',
      signatureChecksum: '',
      defaultServerUrl: 'https://mdm.enterprise.local/mdm/checkin',
    },
    custom_dpc: {
      prefix: 'DPC',
      afwCode: 'afw#testdpc',
      dpcPackage: 'com.afwsamples.testdpc',
      dpcComponent: 'com.afwsamples.testdpc/com.afwsamples.testdpc.DeviceAdminReceiver',
      downloadUrl: 'https://testdpc-latest-apk.appspot.com',
      signatureChecksum: 'gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w=',
      defaultServerUrl: 'https://mdm.enterprise.local/enroll',
    },
  };

  function generateShortActivationCode(prefix: string): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = randomBytes(8);
    let seg1 = '';
    let seg2 = '';
    for (let i = 0; i < 4; i++) {
      seg1 += alphabet[bytes[i] % alphabet.length];
      seg2 += alphabet[bytes[i + 4] % alphabet.length];
    }
    return `PS-${prefix}-${seg1}-${seg2}`;
  }

  function refreshActivationStatus(rec: MdmActivationCodeRecord): MdmActivationCodeRecord {
    if (rec.status !== 'revoked' && Date.now() > Date.parse(rec.expiresAtIso)) {
      rec.status = 'expired';
    }
    return rec;
  }

  router.get('/mdm/activation-codes', (req: Request, res: Response): any => {
    const statusFilter = sanitizeActivationText(req.query.status, 32).toLowerCase();
    const platformFilter = sanitizeActivationText(req.query.platform, 32).toLowerCase();

    const all = Array.from(mdmActivationCodes.values())
      .map(refreshActivationStatus)
      .sort((a, b) => Date.parse(b.createdAtIso) - Date.parse(a.createdAtIso));

    const counts = {
      total: all.length,
      active: all.filter((c) => c.status === 'active').length,
      deployed: all.filter((c) => c.status === 'deployed').length,
      expired: all.filter((c) => c.status === 'expired').length,
      revoked: all.filter((c) => c.status === 'revoked').length,
    };

    const filtered = all.filter((item) => {
      if (statusFilter && statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (platformFilter && platformFilter !== 'all' && item.platform !== platformFilter) return false;
      return true;
    });

    return res.json({
      ok: true,
      counts,
      codes: filtered,
    });
  });

  router.get('/mdm/activation-codes/resolve/:code', (req: Request, res: Response): any => {
    const codeParam = sanitizeActivationText(req.params.code, 96).toUpperCase();
    if (!codeParam) {
      return res.status(400).json({ ok: false, error: 'Activation code is required.' });
    }
    const found = Array.from(mdmActivationCodes.values())
      .map(refreshActivationStatus)
      .find((c) => c.activationCode.toUpperCase() === codeParam || c.id.toUpperCase() === codeParam);

    if (!found) {
      return res.status(404).json({ ok: false, error: 'Activation code not found.', code: 'ACTIVATION_NOT_FOUND' });
    }
    if (found.status === 'revoked') {
      return res.status(410).json({ ok: false, error: 'Activation code has been revoked.', code: 'ACTIVATION_REVOKED' });
    }
    if (found.status === 'expired') {
      return res.status(410).json({ ok: false, error: 'Activation code has expired.', code: 'ACTIVATION_EXPIRED' });
    }
    if (found.usedCount >= found.maxUses) {
      return res.status(409).json({ ok: false, error: 'Activation code has reached max uses.', code: 'ACTIVATION_EXHAUSTED' });
    }

    return res.json({
      ok: true,
      activation: {
        id: found.id,
        activationCode: found.activationCode,
        afwCode: found.afwCode,
        platform: found.platform,
        label: found.label,
        siteOrFleet: found.siteOrFleet,
        dpcComponent: found.dpcComponent,
        enrollmentServerUrl: found.enrollmentServerUrl,
        remainingUses: Math.max(0, found.maxUses - found.usedCount),
        expiresAtIso: found.expiresAtIso,
        customPresettings: found.customPresettings,
        carrierPreset: found.carrierPreset,
        qrPayload: found.qrPayload,
      },
    });
  });

  router.post('/mdm/activation-codes', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const body = (req.body || {}) as {
      platform?: MdmActivationPlatform;
      label?: string;
      siteOrFleet?: string;
      customAfwTag?: string;
      dpcPackage?: string;
      dpcComponent?: string;
      downloadUrl?: string;
      signatureChecksum?: string;
      enrollmentServerUrl?: string;
      groupId?: string;
      wifiSsid?: string;
      targetSerialOrImei?: string;
      maxUses?: number;
      ttlHours?: number;
      createdBy?: string;
      issueLiveAmapiToken?: boolean;
      enterpriseId?: string;
      policyName?: string;
      oneTimeOnly?: boolean;
      allowPersonalUsage?: 'PERSONAL_USAGE_ALLOWED' | 'PERSONAL_USAGE_DISALLOWED' | 'PERSONAL_USAGE_DISALLOWED_USERLESS';
      customPresettings?: {
        settings?: Array<{ namespace?: string; key?: string; value?: string }>;
        disablePackages?: string[];
        kioskPackage?: string;
        skipSetupWizard?: boolean;
        customJson?: Record<string, unknown>;
      };
      carrierPreset?: {
        carrierName?: string;
        apn?: string;
        mcc?: string;
        mnc?: string;
        protocol?: string;
        smdpHost?: string;
        lpaMatchingId?: string;
      };
    };

    const platform: MdmActivationPlatform =
      body.platform && body.platform in PLATFORM_DEFAULTS ? body.platform : 'intune';
    const defaults = PLATFORM_DEFAULTS[platform];

    const customTagCleaned = sanitizeActivationText(body.customAfwTag || '', 40)
      .replace(/^afw#/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    const effectiveAfwCode =
      platform === 'custom_dpc' && customTagCleaned.length >= 2 ? `afw#${customTagCleaned}` : defaults.afwCode;

    const label = sanitizeActivationText(body.label || `${defaults.prefix} Fleet Enrollment`, 100);
    const siteOrFleet = sanitizeActivationText(body.siteOrFleet || 'Staging Depot AU-01', 80);
    const dpcPackage = sanitizeActivationText(body.dpcPackage || defaults.dpcPackage, 140);
    const dpcComponent = sanitizeActivationText(body.dpcComponent || defaults.dpcComponent, 200);
    const downloadUrl = sanitizeActivationText(body.downloadUrl || defaults.downloadUrl, 320);
    const signatureChecksum = sanitizeActivationText(body.signatureChecksum || defaults.signatureChecksum, 128);
    const enrollmentServerUrl = sanitizeActivationText(body.enrollmentServerUrl || defaults.defaultServerUrl, 320);
    const groupId = sanitizeActivationText(body.groupId || siteOrFleet, 80);
    const wifiSsid = sanitizeActivationText(body.wifiSsid || '', 64);
    const targetSerialOrImei = sanitizeActivationText(body.targetSerialOrImei || '', 80);
    const createdBy = sanitizeActivationText(body.createdBy || 'Operator', 100);
    const maxUses = Math.min(Math.max(Math.floor(Number(body.maxUses || 25)), 1), 10000);
    const ttlHours = Math.min(Math.max(Math.floor(Number(body.ttlHours || 72)), 1), 8760);

    const safeIdentifierRegex = /^[a-zA-Z0-9._-]+$/;
    const rawSettings = Array.isArray(body.customPresettings?.settings) ? body.customPresettings!.settings : [];
    const sanitizedSettings: CustomSettingDirective[] = rawSettings
      .slice(0, 20)
      .map((s) => ({
        namespace: (s.namespace === 'secure' || s.namespace === 'system' ? s.namespace : 'global') as
          | 'global'
          | 'secure'
          | 'system',
        key: sanitizeActivationText(s.key, 80).replace(/[^a-zA-Z0-9._-]/g, ''),
        value: sanitizeActivationText(s.value, 120).replace(/[^a-zA-Z0-9._:/@-]/g, ''),
      }))
      .filter((s) => Boolean(s.key) && Boolean(s.value));

    const skipSetupWizard = Boolean(body.customPresettings?.skipSetupWizard);
    if (skipSetupWizard) {
      if (!sanitizedSettings.some((s) => s.namespace === 'global' && s.key === 'device_provisioned')) {
        sanitizedSettings.push({ namespace: 'global', key: 'device_provisioned', value: '1' });
      }
      if (!sanitizedSettings.some((s) => s.namespace === 'secure' && s.key === 'user_setup_complete')) {
        sanitizedSettings.push({ namespace: 'secure', key: 'user_setup_complete', value: '1' });
      }
    }

    const disablePackages = (Array.isArray(body.customPresettings?.disablePackages) ? body.customPresettings!.disablePackages : [])
      .slice(0, 15)
      .map((p) => sanitizeActivationText(p, 120))
      .filter((p) => safeIdentifierRegex.test(p));

    const kioskPackageRaw = sanitizeActivationText(body.customPresettings?.kioskPackage || '', 120);
    const kioskPackage = kioskPackageRaw && safeIdentifierRegex.test(kioskPackageRaw) ? kioskPackageRaw : undefined;

    const customPresettings: CustomPresettingsBundle = {
      settings: sanitizedSettings,
      disablePackages,
      ...(kioskPackage ? { kioskPackage } : {}),
      skipSetupWizard,
      ...(body.customPresettings?.customJson && typeof body.customPresettings.customJson === 'object'
        ? { customJson: body.customPresettings.customJson }
        : {}),
    };

    const rawCarrier = body.carrierPreset;
    const apnClean = sanitizeActivationText(rawCarrier?.apn || '', 80).replace(/[^a-zA-Z0-9._-]/g, '');
    const smdpClean = sanitizeActivationText(rawCarrier?.smdpHost || '', 120).replace(/[^a-zA-Z0-9.-]/g, '');
    const matchingClean = sanitizeActivationText(rawCarrier?.lpaMatchingId || '', 120).replace(/[^a-zA-Z0-9._-]/g, '');
    const mccClean = sanitizeActivationText(rawCarrier?.mcc || '', 6).replace(/[^0-9]/g, '');
    const mncClean = sanitizeActivationText(rawCarrier?.mnc || '', 6).replace(/[^0-9]/g, '');
    const carrierNameClean = sanitizeActivationText(rawCarrier?.carrierName || '', 80);
    const protocolClean =
      rawCarrier?.protocol === 'IPV4' || rawCarrier?.protocol === 'IPV6' ? rawCarrier.protocol : 'IPV4V6';

    const hasCarrierPreset = Boolean(apnClean || smdpClean || carrierNameClean);
    const lpaString = smdpClean
      ? `LPA:1$${smdpClean}$${matchingClean || 'PENDING_MATCHING_ID'}`
      : undefined;
    const carrierPreset: CarrierSimPreset | undefined = hasCarrierPreset
      ? {
          carrierName: carrierNameClean || 'Custom Enterprise Carrier',
          ...(apnClean ? { apn: apnClean } : {}),
          ...(mccClean ? { mcc: mccClean } : {}),
          ...(mncClean ? { mnc: mncClean } : {}),
          protocol: protocolClean,
          ...(smdpClean ? { smdpHost: smdpClean } : {}),
          ...(matchingClean ? { lpaMatchingId: matchingClean } : {}),
          ...(lpaString ? { lpaString } : {}),
        }
      : undefined;

    const enterpriseNameClean = sanitizeActivationText(body.enterpriseId || '', 96);
    const normalizedPolicyName =
      enterpriseNameClean && /^enterprises\/[a-zA-Z0-9_-]{3,80}$/.test(enterpriseNameClean)
        ? normalizeAmapiPolicyResource(enterpriseNameClean, body.policyName)
        : sanitizeActivationText(body.policyName || '', 160) || undefined;

    let liveAmapiTokenValue: string | undefined;
    let liveAmapiTokenName: string | undefined;
    let liveAmapiQrCode: string | undefined;
    if (body.issueLiveAmapiToken) {
      if (!/^enterprises\/[a-zA-Z0-9_-]{3,80}$/.test(enterpriseNameClean)) {
        return res.status(400).json({
          ok: false,
          error: 'Valid Android Management enterprise ID ("enterprises/<id>") is required to issue a live AMAPI token.',
          code: 'INVALID_ENTERPRISE_ID',
        });
      }
      const ctx = extractGoogleAuthFromRequest(req);
      if (ctx.mode === 'none') {
        return res.status(401).json({
          ok: false,
          error: 'Google OAuth sign-in or server Service Account is required to issue a live AMAPI enrollment token.',
          code: 'MISSING_GOOGLE_AUTH',
        });
      }
      const allowPersonal =
        body.allowPersonalUsage === 'PERSONAL_USAGE_DISALLOWED' ||
        body.allowPersonalUsage === 'PERSONAL_USAGE_DISALLOWED_USERLESS'
          ? body.allowPersonalUsage
          : 'PERSONAL_USAGE_ALLOWED';
      const amData = await googleRestJson<{ value?: string; name?: string; qrCode?: string }>(
        ctx,
        `https://androidmanagement.googleapis.com/v1/${enterpriseNameClean}/enrollmentTokens`,
        {
          method: 'POST',
          body: {
            duration: `${Math.min(Math.max(ttlHours * 3600, 60), 7776000)}s`,
            ...(normalizedPolicyName ? { policyName: normalizedPolicyName } : {}),
            allowPersonalUsage: allowPersonal,
            ...(typeof body.oneTimeOnly === 'boolean' ? { oneTimeOnly: body.oneTimeOnly } : {}),
          },
        }
      );
      liveAmapiTokenValue = amData.value || undefined;
      liveAmapiTokenName = amData.name || undefined;
      liveAmapiQrCode = amData.qrCode || undefined;
    }

    const id = `mdmact_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
    const activationCode = liveAmapiTokenValue ? liveAmapiTokenValue : generateShortActivationCode(defaults.prefix);
    const createdAtIso = new Date().toISOString();
    const expiresAtIso = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();

    const sigInput = `${id}|${activationCode}|${platform}|${dpcComponent}|${expiresAtIso}`;
    const signatureHex = createHmac('sha256', getActivationHmacSecret()).update(sigInput).digest('hex');

    let qrPayload: Record<string, unknown> = {
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': dpcComponent,
      ...(downloadUrl ? { 'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': downloadUrl } : {}),
      ...(signatureChecksum
        ? { 'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM': signatureChecksum }
        : {}),
      'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
      'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': true,
      ...(wifiSsid ? { 'android.app.extra.PROVISIONING_WIFI_SSID': wifiSsid } : {}),
      'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': {
        'com.google.android.apps.work.clouddpc.EXTRA_ENROLLMENT_TOKEN': activationCode,
        activationCode,
        afwCode: effectiveAfwCode,
        server: enrollmentServerUrl,
        gid: groupId,
        site: siteOrFleet,
        platform,
        ...(customPresettings.settings.length > 0 || customPresettings.disablePackages.length > 0
          ? { customPresettings }
          : {}),
        ...(carrierPreset ? { carrierPreset } : {}),
      },
    };

    if (liveAmapiQrCode) {
      try {
        const parsedAmapiQr = JSON.parse(liveAmapiQrCode) as Record<string, unknown>;
        qrPayload = {
          ...parsedAmapiQr,
          ...(wifiSsid ? { 'android.app.extra.PROVISIONING_WIFI_SSID': wifiSsid } : {}),
          'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': {
            ...((parsedAmapiQr['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'] as Record<string, unknown>) || {}),
            ...(customPresettings.settings.length > 0 || customPresettings.disablePackages.length > 0
              ? { customPresettings }
              : {}),
            ...(carrierPreset ? { carrierPreset } : {}),
          },
        };
      } catch {
        // retain constructed QR payload
      }
    }

    const profileUuid = randomUUID().toUpperCase();
    const mdmPayloadUuid = randomUUID().toUpperCase();
    const apnPayloadUuid = randomUUID().toUpperCase();
    const checkinUrl = enrollmentServerUrl.startsWith('https://')
      ? enrollmentServerUrl
      : 'https://mdm.enterprise.local/mdm/checkin';
    const appleCellularPayloadXml = carrierPreset?.apn
      ? `
    <dict>
      <key>APNs</key>
      <array>
        <dict>
          <key>Name</key>
          <string>${escapeXml(carrierPreset.apn)}</string>
          <key>DefaultProtocolMask</key>
          <integer>3</integer>
          <key>AllowedProtocolMask</key>
          <integer>3</integer>
        </dict>
      </array>
      <key>AttachAPN</key>
      <dict>
        <key>Name</key>
        <string>${escapeXml(carrierPreset.apn)}</string>
      </dict>
      <key>PayloadDescription</key>
      <string>${escapeXml(`Carrier APN Profile: ${carrierPreset.carrierName || carrierPreset.apn}`)}</string>
      <key>PayloadDisplayName</key>
      <string>${escapeXml(carrierPreset.carrierName || carrierPreset.apn)}</string>
      <key>PayloadIdentifier</key>
      <string>${escapeXml(`com.powerstage.cellular.${id}`)}</string>
      <key>PayloadType</key>
      <string>com.apple.cellular</string>
      <key>PayloadUUID</key>
      <string>${apnPayloadUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>`
      : '';
    const appleMobileConfigXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>AccessRights</key>
      <integer>8191</integer>
      <key>CheckInURL</key>
      <string>${escapeXml(checkinUrl)}</string>
      <key>ServerURL</key>
      <string>${escapeXml(checkinUrl)}</string>
      <key>Topic</key>
      <string>${escapeXml(`com.apple.mgmt.External.${groupId.replace(/[^a-zA-Z0-9.-]/g, '').toLowerCase() || 'powerstage'}`)}</string>
      <key>ActivationCode</key>
      <string>${escapeXml(activationCode)}</string>
      <key>PayloadDescription</key>
      <string>${escapeXml(`MDM Activation Profile: ${label}`)}</string>
      <key>PayloadDisplayName</key>
      <string>${escapeXml(`${label} (${siteOrFleet})`)}</string>
      <key>PayloadIdentifier</key>
      <string>${escapeXml(`com.powerstage.mdm.${id}`)}</string>
      <key>PayloadOrganization</key>
      <string>${escapeXml(siteOrFleet)}</string>
      <key>PayloadType</key>
      <string>com.apple.mdm</string>
      <key>PayloadUUID</key>
      <string>${mdmPayloadUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>SignMessage</key>
      <true/>
      <key>UseDevelopmentAPNS</key>
      <false/>
    </dict>${appleCellularPayloadXml}
  </array>
  <key>PayloadDisplayName</key>
  <string>${escapeXml(`PowerStage MDM Activation — ${label}`)}</string>
  <key>PayloadIdentifier</key>
  <string>${escapeXml(`com.powerstage.profile.${id}`)}</string>
  <key>PayloadRemovalDisallowed</key>
  <true/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${profileUuid}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>`;

    const stageNowXml = `<?xml version="1.0" encoding="utf-8"?>
<wap-provisioningdoc>
  <characteristic type="Profile" version="1.0">
    <parm name="ProfileName" value="${escapeXml(label)}" />
    <characteristic type="Intent" version="4.3">
      <parm name="Action" value="StartActivity" />
      <parm name="Package" value="${escapeXml(dpcPackage)}" />
      <parm name="ExtraName" value="activationCode" />
      <parm name="ExtraValue" value="${escapeXml(activationCode)}" />
    </characteristic>
    <characteristic type="Settings">
      <parm name="enrollment_server" value="${escapeXml(enrollmentServerUrl)}" />
      <parm name="fleet_group" value="${escapeXml(groupId)}" />
    </characteristic>
  </characteristic>
</wap-provisioningdoc>`;

    const safePkg = dpcComponent.replace(/[^a-zA-Z0-9._/$]/g, '');
    const safeCode = activationCode.replace(/[^a-zA-Z0-9._:-]/g, '');
    const adbDeployCommands: string[] =
      platform === 'samsung_kme'
        ? [
            `dpm set-device-owner --name "PowerStage MDM" ${safePkg}`,
            `am broadcast -a com.sec.knox.action.KME_ENROLL_CHECK --es activation_code "${safeCode}" --es profile "${escapeXml(groupId)}"`,
          ]
        : platform === 'apple_abm_mdm'
        ? [
            `# Install generated .mobileconfig via Apple Configurator CLI or ABM Push:`,
            `cfgutil install-profile ${id}.mobileconfig`,
          ]
        : [
            `dpm set-device-owner --name "PowerStage MDM" ${safePkg}`,
            `am broadcast -a com.powerstage.mdm.ACTION_ACTIVATE --es activation_code "${safeCode}" --es server_url "${enrollmentServerUrl.replace(/[^a-zA-Z0-9:/._-]/g, '')}"`,
          ];

    for (const s of customPresettings.settings) {
      adbDeployCommands.push(`settings put ${s.namespace} ${s.key} ${s.value}`);
    }
    for (const pkg of customPresettings.disablePackages) {
      adbDeployCommands.push(`pm disable-user --user 0 ${pkg}`);
    }
    if (customPresettings.kioskPackage) {
      adbDeployCommands.push(`cmd package set-home-activity ${customPresettings.kioskPackage}`);
    }
    if (carrierPreset?.apn && carrierPreset.mcc && carrierPreset.mnc) {
      const numeric = `${carrierPreset.mcc}${carrierPreset.mnc}`;
      const apnName = (carrierPreset.carrierName || carrierPreset.apn).replace(/[^a-zA-Z0-9 ._-]/g, '');
      adbDeployCommands.push(
        `content insert --uri content://telephony/carriers --bind name:s:"${apnName}" --bind apn:s:"${carrierPreset.apn}" --bind mcc:s:"${carrierPreset.mcc}" --bind mnc:s:"${carrierPreset.mnc}" --bind numeric:s:"${numeric}" --bind type:s:"default,supl,mms" --bind protocol:s:"${carrierPreset.protocol || 'IPV4V6'}"`
      );
    }
    if (carrierPreset?.lpaString) {
      adbDeployCommands.push(`cmd phone download-esim "${carrierPreset.lpaString}"`);
    }

    const record: MdmActivationCodeRecord = {
      id,
      activationCode,
      afwCode: effectiveAfwCode,
      platform,
      label,
      siteOrFleet,
      ...(enterpriseNameClean ? { enterpriseName: enterpriseNameClean } : {}),
      ...(normalizedPolicyName ? { policyName: normalizedPolicyName } : {}),
      dpcPackage,
      dpcComponent,
      downloadUrl,
      signatureChecksum,
      enrollmentServerUrl,
      groupId,
      wifiSsid,
      targetSerialOrImei,
      maxUses,
      usedCount: 0,
      status: 'active',
      createdAtIso,
      expiresAtIso,
      createdBy,
      signatureHex,
      liveAmapiTokenValue,
      liveAmapiTokenName,
      liveAmapiQrCode,
      customPresettings,
      ...(carrierPreset ? { carrierPreset } : {}),
      qrPayload,
      appleMobileConfigXml,
      stageNowXml,
      adbDeployCommands,
      deployments: [],
    };

    mdmActivationCodes.set(id, record);
    if (mdmActivationCodes.size > MAX_ACTIVATION_CODES) {
      const oldestKey = mdmActivationCodes.keys().next().value;
      if (oldestKey) mdmActivationCodes.delete(oldestKey);
    }

    const durationMs = Date.now() - started;
    recordSdkAudit({
      vendor: platform === 'apple_abm_mdm' ? 'apple_enterprise' : platform === 'samsung_kme' ? 'samsung_knox' : 'google_android',
      module: 'MDM Activation',
      action: `create:${platform}`,
      status: 201,
      ok: true,
      durationMs,
      target: activationCode,
    });

    return res.status(201).json({
      ok: true,
      durationMs,
      code: record,
    });
  });

  router.post('/mdm/activation-codes/:id/deploy', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const codeId = sanitizeActivationText(req.params.id, 96);
    const body = (req.body || {}) as {
      channel?: 'qr_nfc_bench' | 'usb_adb' | 'android_emm_push' | 'samsung_kme_push' | 'apple_abm_assign' | 'mobileconfig_download';
      targetIdentifier?: string;
      adbTransportSummary?: string;
      enterpriseId?: string;
      deviceName?: string;
      knoxRegionOrigin?: string;
      knoxAccessToken?: string;
      appleAbmToken?: string;
      appleMdmServerId?: string;
      appleDeviceIds?: string[];
      fallbackRecord?: Partial<MdmActivationCodeRecord>;
    };

    let found = mdmActivationCodes.get(codeId);
    if (!found && body.fallbackRecord && body.fallbackRecord.activationCode) {
      const fb = body.fallbackRecord;
      const fbPlatform: MdmActivationPlatform =
        fb.platform && fb.platform in PLATFORM_DEFAULTS ? fb.platform : 'intune';
      const fbDefaults = PLATFORM_DEFAULTS[fbPlatform];
      found = {
        id: codeId,
        activationCode: sanitizeActivationText(fb.activationCode, 160),
        afwCode: sanitizeActivationText(fb.afwCode || fbDefaults.afwCode, 64),
        platform: fbPlatform,
        label: sanitizeActivationText(fb.label || 'Cloud Activation', 120),
        siteOrFleet: sanitizeActivationText(fb.siteOrFleet || 'Depot', 100),
        enterpriseName: fb.enterpriseName ? sanitizeActivationText(fb.enterpriseName, 96) : undefined,
        policyName: fb.policyName ? sanitizeActivationText(fb.policyName, 160) : undefined,
        dpcPackage: sanitizeActivationText(fb.dpcPackage || fbDefaults.dpcPackage, 140),
        dpcComponent: sanitizeActivationText(fb.dpcComponent || fbDefaults.dpcComponent, 200),
        downloadUrl: sanitizeActivationText(fb.downloadUrl || fbDefaults.downloadUrl, 320),
        signatureChecksum: sanitizeActivationText(fb.signatureChecksum || '', 128),
        enrollmentServerUrl: sanitizeActivationText(fb.enrollmentServerUrl || fbDefaults.defaultServerUrl, 320),
        groupId: sanitizeActivationText(fb.groupId || 'FLEET', 80),
        wifiSsid: sanitizeActivationText(fb.wifiSsid || '', 64),
        targetSerialOrImei: sanitizeActivationText(fb.targetSerialOrImei || '', 80),
        maxUses: Math.min(Math.max(Number(fb.maxUses || 25), 1), 10000),
        usedCount: Math.max(Number(fb.usedCount || 0), 0),
        status: fb.status === 'revoked' || fb.status === 'expired' || fb.status === 'deployed' ? fb.status : 'active',
        createdAtIso: sanitizeActivationText(fb.createdAtIso || new Date().toISOString(), 64),
        expiresAtIso: sanitizeActivationText(fb.expiresAtIso || new Date(Date.now() + 72 * 3600 * 1000).toISOString(), 64),
        createdBy: sanitizeActivationText(fb.createdBy || 'Operator', 100),
        signatureHex: sanitizeActivationText(fb.signatureHex || '', 128),
        customPresettings: (fb.customPresettings as CustomPresettingsBundle) || { settings: [], disablePackages: [] },
        carrierPreset: fb.carrierPreset as CarrierSimPreset | undefined,
        qrPayload: (fb.qrPayload as Record<string, unknown>) || {},
        appleMobileConfigXml: typeof fb.appleMobileConfigXml === 'string' ? fb.appleMobileConfigXml : '',
        stageNowXml: typeof fb.stageNowXml === 'string' ? fb.stageNowXml : '',
        adbDeployCommands: Array.isArray(fb.adbDeployCommands) ? fb.adbDeployCommands : [],
        deployments: Array.isArray(fb.deployments) ? fb.deployments : [],
      };
      mdmActivationCodes.set(codeId, found);
    }

    if (!found) {
      return res.status(404).json({ ok: false, error: 'Activation code not found.', code: 'ACTIVATION_NOT_FOUND' });
    }
    refreshActivationStatus(found);
    if (found.status === 'revoked') {
      return res.status(410).json({ ok: false, error: 'Cannot deploy a revoked activation code.' });
    }
    if (found.status === 'expired') {
      return res.status(410).json({ ok: false, error: 'Cannot deploy an expired activation code.' });
    }
    if (found.usedCount >= found.maxUses) {
      return res.status(409).json({ ok: false, error: 'Activation code usage limit reached.' });
    }

    const channel = body.channel || 'qr_nfc_bench';
    const targetIdentifier = sanitizeActivationText(body.targetIdentifier || found.targetSerialOrImei || found.siteOrFleet, 120);
    let upstreamResult: unknown = null;

    try {
      if (channel === 'android_emm_push') {
        const enterprise = sanitizeActivationText(body.enterpriseId || '', 96);
        const devName = sanitizeActivationText(body.deviceName || '', 160);
        const ctx = extractGoogleAuthFromRequest(req);
        if (ctx.mode === 'none') {
          return res.status(401).json({ ok: false, error: 'Google OAuth sign-in is required for Android EMM live push.' });
        }
        if (!/^enterprises\/[a-zA-Z0-9_-]{3,80}$/.test(enterprise)) {
          return res.status(400).json({ ok: false, error: 'Valid enterpriseId ("enterprises/<id>") is required.' });
        }
        if (devName && /^enterprises\/[a-zA-Z0-9_-]+\/devices\/[a-zA-Z0-9_-]+$/.test(devName)) {
          upstreamResult = await googleRestJson(
            ctx,
            `https://androidmanagement.googleapis.com/v1/${devName}:issueCommand`,
            { method: 'POST', body: { type: 'LOCK' } }
          );
        } else {
          const normalizedPol = normalizeAmapiPolicyResource(enterprise, found.policyName);
          upstreamResult = await googleRestJson(
            ctx,
            `https://androidmanagement.googleapis.com/v1/${enterprise}/enrollmentTokens`,
            {
              method: 'POST',
              body: {
                duration: '3600s',
                ...(normalizedPol ? { policyName: normalizedPol } : {}),
                allowPersonalUsage: 'PERSONAL_USAGE_ALLOWED',
              },
            }
          );
        }
      } else if (channel === 'samsung_kme_push') {
        const knoxToken = sanitizeActivationText(body.knoxAccessToken || process.env.KNOX_ACCESS_TOKEN || '', 2048);
        if (!knoxToken) {
          return res.status(400).json({ ok: false, error: 'Samsung Knox Access Token is required for live KME push.' });
        }
        const regionUrl = await assertPublicAllowlistedHost(
          String(body.knoxRegionOrigin || 'https://kcs.samsungknox.com').trim(),
          KNOX_ALLOWLIST,
          '.samsungknox.com'
        );
        const upstream = await fetch(`${regionUrl.origin}/kcs/v1/kme/devices/upload`, {
          method: 'POST',
          headers: {
            'x-knox-apitoken': knoxToken,
            Authorization: `Bearer ${knoxToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            profileId: found.groupId,
            activationCode: found.activationCode,
            deviceList: targetIdentifier ? [{ imei: targetIdentifier }] : [],
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        });
        const raw = (await upstream.text()).slice(0, 8192);
        upstreamResult = { status: upstream.status, ok: upstream.ok, body: raw };
        if (!upstream.ok) {
          return res.status(upstream.status).json({ ok: false, error: 'Samsung KME upload returned non-2xx.', data: upstreamResult });
        }
      } else if (channel === 'apple_abm_assign') {
        const abmToken = sanitizeActivationText(body.appleAbmToken || '', 4096);
        const sid = sanitizeActivationText(body.appleMdmServerId || '', 120);
        const devIds = Array.isArray(body.appleDeviceIds)
          ? body.appleDeviceIds.map((d) => sanitizeActivationText(d, 80)).filter(Boolean)
          : targetIdentifier
          ? [targetIdentifier]
          : [];
        if (!abmToken || !sid || devIds.length === 0) {
          return res.status(400).json({ ok: false, error: 'Apple ABM token, MDM Server ID, and device IDs are required.' });
        }
        const originUrl = await assertPublicAllowlistedHost('https://api-business.apple.com', APPLE_ABM_ALLOWLIST);
        const upstream = await fetch(`${originUrl.origin}/v1/orgDeviceActivities`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${abmToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            data: {
              type: 'orgDeviceActivities',
              attributes: { activityType: 'ASSIGN_DEVICES' },
              relationships: {
                mdmServer: { data: { type: 'mdmServers', id: sid } },
                devices: { data: devIds.slice(0, 100).map((id) => ({ type: 'orgDevices', id })) },
              },
            },
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        });
        const raw = (await upstream.text()).slice(0, 8192);
        upstreamResult = { status: upstream.status, ok: upstream.ok, body: raw };
        if (!upstream.ok) {
          return res.status(upstream.status).json({ ok: false, error: 'Apple ABM assignment returned non-2xx.', data: upstreamResult });
        }
      }

      found.usedCount += 1;
      found.status = 'deployed';
      const depLog: MdmActivationDeploymentLog = {
        id: `dep_${Date.now().toString(36)}_${randomBytes(2).toString('hex')}`,
        deployedAtIso: new Date().toISOString(),
        channel,
        target: targetIdentifier,
        ok: true,
        summary: body.adbTransportSummary
          ? sanitizeActivationText(body.adbTransportSummary, 220)
          : `Deployed ${found.activationCode} via ${channel} to ${targetIdentifier}`,
      };
      found.deployments.unshift(depLog);
      if (found.deployments.length > 40) found.deployments.length = 40;

      const durationMs = Date.now() - started;
      recordSdkAudit({
        vendor: found.platform === 'apple_abm_mdm' ? 'apple_enterprise' : found.platform === 'samsung_kme' ? 'samsung_knox' : 'google_android',
        module: 'MDM Activation',
        action: `deploy:${channel}`,
        status: 200,
        ok: true,
        durationMs,
        target: `${found.activationCode} -> ${targetIdentifier}`,
      });

      return res.json({
        ok: true,
        durationMs,
        code: found,
        deployment: depLog,
        upstreamResult,
      });
    } catch (err: any) {
      const durationMs = Date.now() - started;
      recordSdkAudit({
        vendor: 'google_android',
        module: 'MDM Activation',
        action: `deploy:${channel}`,
        status: 502,
        ok: false,
        durationMs,
        target: found.activationCode,
      });
      return res.status(502).json({ ok: false, durationMs, error: err?.message || 'MDM activation deployment failed.' });
    }
  });

  router.post('/mdm/activation-codes/:id/revoke', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const codeId = sanitizeActivationText(req.params.id, 96);
    const body = (req.body || {}) as {
      revokeLiveAmapiToken?: boolean;
      enterpriseId?: string;
      tokenName?: string;
      fallbackRecord?: Partial<MdmActivationCodeRecord>;
    };
    let found = mdmActivationCodes.get(codeId);
    if (!found && body.fallbackRecord && body.fallbackRecord.activationCode) {
      const fb = body.fallbackRecord;
      const fbPlatform: MdmActivationPlatform =
        fb.platform && fb.platform in PLATFORM_DEFAULTS ? fb.platform : 'intune';
      const fbDefaults = PLATFORM_DEFAULTS[fbPlatform];
      found = {
        id: codeId,
        activationCode: sanitizeActivationText(fb.activationCode, 160),
        afwCode: sanitizeActivationText(fb.afwCode || fbDefaults.afwCode, 64),
        platform: fbPlatform,
        label: sanitizeActivationText(fb.label || 'Cloud Activation', 120),
        siteOrFleet: sanitizeActivationText(fb.siteOrFleet || 'Depot', 100),
        dpcPackage: sanitizeActivationText(fb.dpcPackage || fbDefaults.dpcPackage, 140),
        dpcComponent: sanitizeActivationText(fb.dpcComponent || fbDefaults.dpcComponent, 200),
        downloadUrl: sanitizeActivationText(fb.downloadUrl || fbDefaults.downloadUrl, 320),
        signatureChecksum: sanitizeActivationText(fb.signatureChecksum || '', 128),
        enrollmentServerUrl: sanitizeActivationText(fb.enrollmentServerUrl || fbDefaults.defaultServerUrl, 320),
        groupId: sanitizeActivationText(fb.groupId || 'FLEET', 80),
        wifiSsid: sanitizeActivationText(fb.wifiSsid || '', 64),
        targetSerialOrImei: sanitizeActivationText(fb.targetSerialOrImei || '', 80),
        maxUses: Math.min(Math.max(Number(fb.maxUses || 25), 1), 10000),
        usedCount: Math.max(Number(fb.usedCount || 0), 0),
        status: 'active',
        createdAtIso: sanitizeActivationText(fb.createdAtIso || new Date().toISOString(), 64),
        expiresAtIso: sanitizeActivationText(fb.expiresAtIso || new Date().toISOString(), 64),
        createdBy: sanitizeActivationText(fb.createdBy || 'Operator', 100),
        signatureHex: sanitizeActivationText(fb.signatureHex || '', 128),
        customPresettings: (fb.customPresettings as CustomPresettingsBundle) || { settings: [], disablePackages: [] },
        carrierPreset: fb.carrierPreset as CarrierSimPreset | undefined,
        qrPayload: (fb.qrPayload as Record<string, unknown>) || {},
        appleMobileConfigXml: typeof fb.appleMobileConfigXml === 'string' ? fb.appleMobileConfigXml : '',
        stageNowXml: typeof fb.stageNowXml === 'string' ? fb.stageNowXml : '',
        adbDeployCommands: Array.isArray(fb.adbDeployCommands) ? fb.adbDeployCommands : [],
        deployments: Array.isArray(fb.deployments) ? fb.deployments : [],
      };
      mdmActivationCodes.set(codeId, found);
    }
    if (!found) {
      return res.status(404).json({ ok: false, error: 'Activation code not found.' });
    }
    if (body.revokeLiveAmapiToken && body.tokenName) {
      try {
        const ctx = extractGoogleAuthFromRequest(req);
        if (ctx.mode !== 'none') {
          await googleRestJson(
            ctx,
            `https://androidmanagement.googleapis.com/v1/${String(body.tokenName).trim()}`,
            { method: 'DELETE' }
          );
        }
      } catch {
        // Proceed with local ledger revocation even if AMAPI token already expired
      }
    }
    found.status = 'revoked';
    found.revokedAtIso = new Date().toISOString();
    recordSdkAudit({
      vendor: found.platform === 'apple_abm_mdm' ? 'apple_enterprise' : found.platform === 'samsung_kme' ? 'samsung_knox' : 'google_android',
      module: 'MDM Activation',
      action: 'revoke',
      status: 200,
      ok: true,
      durationMs: 1,
      target: found.activationCode,
    });
    return res.json({ ok: true, code: found });
  });

  // =========================================================================
  // 11. Live Carrier SM-DP+ eSIM Allocation Proxy (SSRF-Hardened)
  // =========================================================================
  router.post('/esim/allocate', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const started = Date.now();
    const body = (req.body || {}) as {
      carrierApiUrl?: string;
      bearerToken?: string;
      apiKeyHeaderName?: string;
      apiKeyHeaderValue?: string;
      eid?: string;
      iccid?: string;
      imei?: string;
      profileType?: string;
      payloadOverrides?: Record<string, unknown>;
    };

    const rawUrl = String(body.carrierApiUrl || '').trim();
    if (!rawUrl) {
      return res.status(400).json({
        ok: false,
        error: 'Carrier SM-DP+ API URL (https://...) is required.',
        code: 'MISSING_CARRIER_API_URL',
      });
    }

    try {
      const targetUrl = await assertPublicHttpsFqdnUrl(rawUrl);

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (typeof body.bearerToken === 'string' && body.bearerToken.trim()) {
        headers.Authorization = `Bearer ${body.bearerToken.trim().slice(0, 2048)}`;
      }
      if (
        typeof body.apiKeyHeaderName === 'string' &&
        /^[a-zA-Z0-9-]{2,64}$/.test(body.apiKeyHeaderName.trim()) &&
        typeof body.apiKeyHeaderValue === 'string' &&
        body.apiKeyHeaderValue.trim()
      ) {
        headers[body.apiKeyHeaderName.trim()] = body.apiKeyHeaderValue.trim().slice(0, 2048);
      }

      const upstreamBody: Record<string, unknown> = {
        ...(body.eid?.trim() ? { eid: body.eid.trim().slice(0, 64) } : {}),
        ...(body.iccid?.trim() ? { iccid: body.iccid.trim().slice(0, 32) } : {}),
        ...(body.imei?.trim() ? { imei: body.imei.trim().slice(0, 24) } : {}),
        ...(body.profileType?.trim() ? { profileType: body.profileType.trim().slice(0, 64) } : {}),
        ...(body.payloadOverrides && typeof body.payloadOverrides === 'object' && !Array.isArray(body.payloadOverrides)
          ? body.payloadOverrides
          : {}),
      };

      const upstream = await fetch(targetUrl.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify(upstreamBody),
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
      });

      const rawText = (await upstream.text()).slice(0, 16384);
      let parsed: any = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }

      const durationMs = Date.now() - started;

      if (!upstream.ok) {
        recordSdkAudit({
          vendor: 'google_android',
          module: 'SM-DP+ eSIM Proxy',
          action: 'allocate',
          status: upstream.status,
          ok: false,
          durationMs,
          target: targetUrl.hostname,
        });
        return res.status(upstream.status).json({
          ok: false,
          durationMs,
          error: parsed?.error || parsed?.message || `Carrier SM-DP+ API returned HTTP ${upstream.status}.`,
          data: parsed ?? rawText,
        });
      }

      const src = (parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed) || {};
      let lpaString = String(src.lpaString || src.lpa || src.activationCodeString || '').trim();
      let smdpAddress = String(src.smdpAddress || src.smdp || src.smdpFqdn || '').trim();
      let matchingId = String(src.matchingId || src.activationCode || '').trim();
      let confirmationCode = String(src.confirmationCode || '').trim();
      const iccid = String(src.iccid || body.iccid || '').trim();

      if (lpaString.startsWith('LPA:1$')) {
        const parts = lpaString.split('$');
        if (!smdpAddress && parts[1]) smdpAddress = parts[1];
        if (!matchingId && parts[2]) matchingId = parts[2];
        if (!confirmationCode && parts[3]) confirmationCode = parts[3];
      } else if (smdpAddress && matchingId) {
        lpaString = `LPA:1$${smdpAddress}$${matchingId}${confirmationCode ? '$' + confirmationCode : ''}`;
      }

      recordSdkAudit({
        vendor: 'google_android',
        module: 'SM-DP+ eSIM Proxy',
        action: 'allocate',
        status: 200,
        ok: Boolean(smdpAddress || lpaString),
        durationMs,
        target: targetUrl.hostname,
      });

      if (!smdpAddress && !lpaString) {
        return res.status(502).json({
          ok: false,
          durationMs,
          error: 'Carrier API succeeded but did not return smdpAddress or LPA activation code.',
          data: parsed ?? rawText,
        });
      }

      return res.json({
        ok: true,
        durationMs,
        smdpAddress,
        matchingId,
        confirmationCode,
        iccid,
        lpaString,
        raw: parsed ?? rawText,
      });
    } catch (err: any) {
      const durationMs = Date.now() - started;
      const isValidationError =
        err instanceof TypeError ||
        /only https|standard https|literal ip|blocked|private|fqdn/i.test(String(err?.message || ''));
      const status = isValidationError ? 400 : 502;
      recordSdkAudit({
        vendor: 'google_android',
        module: 'SM-DP+ eSIM Proxy',
        action: 'allocate',
        status,
        ok: false,
        durationMs,
        target: rawUrl.slice(0, 64),
      });
      return res.status(status).json({
        ok: false,
        durationMs,
        error: err?.message || 'Carrier SM-DP+ allocation proxy failed.',
        code: isValidationError ? 'INVALID_CARRIER_URL' : 'CARRIER_SMDP_ERROR',
      });
    }
  });

  return router;
}
