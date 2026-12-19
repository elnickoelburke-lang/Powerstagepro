/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Production Security Middleware
 * - Security response headers (iframe-compatible for preview & hardened against MIME sniffing)
 * - Strict same-origin CORS protection for `/api/*`
 * - Sliding-window IP rate limiters
 * - Cryptographic RS256 Firebase ID Token verification (zero Admin IAM calls needed)
 * - Admin RBAC & API key caller guards
 * - Stripe Checkout Session REST + HMAC-SHA256 Webhook verification
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

const BOOTSTRAP_ADMIN_EMAIL = 'elnickoelburke@gmail.com';
const FIREBASE_CERT_ENDPOINT =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

function loadDefaultFirebaseProjectId(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (parsed.projectId && typeof parsed.projectId === 'string') {
        return parsed.projectId.trim();
      }
    }
  } catch {
    // fallback below
  }
  return process.env.FIREBASE_PROJECT_ID?.trim() || 'gen-lang-client-0998131988';
}

export const DEFAULT_FIREBASE_PROJECT_ID = loadDefaultFirebaseProjectId();

export interface VerifiedCallerContext {
  kind: 'api_key' | 'firebase';
  uid?: string;
  email?: string;
  emailVerified: boolean;
  isAdmin: boolean;
}

export interface AuthenticatedRequest extends Request {
  callerAuth?: VerifiedCallerContext;
  rawBody?: Buffer;
}

export interface VerifiedFirebaseToken {
  uid: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
  claims: Record<string, unknown>;
}

// =========================================================================
// 1. HTTP Security Headers (AI Studio Preview iframe-compatible)
// =========================================================================
export function securityHeadersMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  // NOTE: Intentionally allow frame-ancestors * and omit X-Frame-Options so AI Studio preview iframe works.
  res.setHeader(
    'Content-Security-Policy',
    "base-uri 'self'; object-src 'none'; frame-ancestors *"
  );
  res.setHeader(
    'Permissions-Policy',
    'usb=*, serial=*, hid=*, bluetooth=*, camera=*, microphone=*, clipboard-read=*, clipboard-write=*, screen-wake-lock=*, display-capture=*'
  );

  const isHttps =
    req.secure || String(req.get('x-forwarded-proto') || '').toLowerCase().includes('https');
  if (isHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

// =========================================================================
// 2. Strict Same-Origin CORS Policy
// =========================================================================
function collectAllowedOrigins(req: Request): Set<string> {
  const allowed = new Set<string>();

  const hostHeaders = [req.get('x-forwarded-host'), req.get('host')];
  const protoHeader = String(req.get('x-forwarded-proto') || req.protocol || 'http')
    .split(',')[0]
    .trim()
    .toLowerCase();

  for (const rawHost of hostHeaders) {
    if (!rawHost) continue;
    const host = rawHost.split(',')[0].trim().toLowerCase();
    if (!host) continue;
    allowed.add(`https://${host}`);
    allowed.add(`http://${host}`);
    if (protoHeader === 'http' || protoHeader === 'https') {
      allowed.add(`${protoHeader}://${host}`);
    }
    if (host.startsWith('localhost:') || host.startsWith('127.0.0.1:')) {
      allowed.add('http://localhost:3000');
      allowed.add('http://127.0.0.1:3000');
      allowed.add('https://localhost:3000');
    }
  }

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    try {
      allowed.add(new URL(appUrl).origin.toLowerCase());
    } catch {
      // ignore invalid APP_URL
    }
  }

  return allowed;
}

export function strictOriginCorsMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): any {
  const origin = req.get('origin')?.trim();
  res.setHeader('Vary', 'Origin');

  if (!origin) {
    return next();
  }

  let normalizedOrigin = '';
  try {
    normalizedOrigin = new URL(origin).origin.toLowerCase();
  } catch {
    return res.status(403).json({
      error: 'Malformed Origin header rejected by strict CORS policy.',
      code: 'CORS_ORIGIN_REJECTED',
    });
  }

  const allowedOrigins = collectAllowedOrigins(req);
  if (!allowedOrigins.has(normalizedOrigin)) {
    return res.status(403).json({
      error: 'Cross-origin API request rejected by strict same-origin policy.',
      code: 'CORS_ORIGIN_REJECTED',
    });
  }

  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-API-Key, X-PowerStage-Client, X-PowerStage-Key, X-PowerStage-Token, Stripe-Signature'
  );
  res.setHeader('Access-Control-Max-Age', '600');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  return next();
}

// =========================================================================
// 3. Bounded In-Memory Sliding-Window Rate Limiter
// =========================================================================
export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}

function resolveClientIp(req: Request): string {
  const xff = req.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0].trim();
    if (first) return first;
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function createRateLimiter(options: RateLimiterOptions) {
  const windowMs = Math.max(1000, options.windowMs);
  const maxRequests = Math.max(1, options.maxRequests);
  const hits = new Map<string, number[]>();

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): any {
    const now = Date.now();
    const cutoff = now - windowMs;
    const key = `${options.keyPrefix}:${resolveClientIp(req)}`;

    // Keep memory bounded under burst traffic
    if (hits.size > 5000) {
      for (const [entryKey, timestamps] of hits.entries()) {
        const fresh = timestamps.filter((t) => t > cutoff);
        if (fresh.length === 0) {
          hits.delete(entryKey);
        } else {
          hits.set(entryKey, fresh);
        }
      }
    }

    const recent = (hits.get(key) || []).filter((t) => t > cutoff);

    if (recent.length >= maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      res.setHeader('X-RateLimit-Limit', String(maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        error: 'Rate limit exceeded. Please wait before retrying this endpoint.',
        code: 'RATE_LIMITED',
        retryAfterSeconds,
      });
    }

    recent.push(now);
    hits.set(key, recent);

    const remaining = Math.max(0, maxRequests - recent.length);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil((now + windowMs) / 1000)));
    return next();
  };
}

// =========================================================================
// 4. Cryptographic Firebase ID Token Verification (RS256 + Google X.509 Certs)
// =========================================================================
let cachedCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;

async function fetchGoogleSecureTokenCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < cachedCerts.expiresAtMs) {
    return cachedCerts.certs;
  }

  const resp = await fetch(FIREBASE_CERT_ENDPOINT, {
    signal: AbortSignal.timeout(5000),
  });
  if (!resp.ok) {
    if (cachedCerts) return cachedCerts.certs;
    throw new Error(`Failed to fetch Firebase public certificates (HTTP ${resp.status})`);
  }

  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = {
    certs,
    expiresAtMs: now + Math.max(60, Math.min(86400, maxAgeSec)) * 1000,
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const json = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(json) as T;
}

export function verifyJwtWithPublicKeyPem(
  token: string,
  publicKeyPem: string | crypto.KeyObject,
  options?: {
    projectId?: string;
    nowSec?: number;
  }
): VerifiedFirebaseToken {
  const trimmed = token.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT structure.');
  }

  const [headerB64u, payloadB64u, sigB64u] = parts;
  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64u);
    payload = decodeBase64UrlJson<Record<string, unknown>>(payloadB64u);
  } catch {
    throw new Error('Unable to parse JWT header or payload.');
  }

  if (header.alg !== 'RS256') {
    throw new Error(`Unsupported JWT algorithm "${header.alg || ''}".`);
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64u}.${payloadB64u}`);
  verifier.end();
  const sigBuf = Buffer.from(sigB64u, 'base64url');
  const signatureOk = verifier.verify(publicKeyPem, sigBuf);
  if (!signatureOk) {
    throw new Error('Firebase ID token RS256 signature verification failed.');
  }

  const projectId = (options?.projectId || DEFAULT_FIREBASE_PROJECT_ID).trim();
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);

  if (payload.aud !== projectId) {
    throw new Error('Firebase ID token audience mismatch.');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Firebase ID token issuer mismatch.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
    throw new Error('Firebase ID token missing valid subject (uid).');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Firebase ID token has expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Firebase ID token issued-at timestamp is invalid.');
  }
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) {
    throw new Error('Firebase ID token auth_time timestamp is invalid.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: payload.email_verified === true,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    claims: payload,
  };
}

export async function verifyFirebaseIdToken(
  token: string,
  options?: { projectId?: string; nowSec?: number }
): Promise<VerifiedFirebaseToken> {
  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }

  let header: { kid?: string; alg?: string };
  try {
    header = decodeBase64UrlJson<{ kid?: string; alg?: string }>(parts[0]);
  } catch {
    throw new Error('Malformed Firebase ID token header.');
  }

  if (!header.kid) {
    throw new Error('Firebase ID token missing key identifier (kid).');
  }

  let certs = await fetchGoogleSecureTokenCerts(false);
  let pem = certs[header.kid];
  if (!pem) {
    certs = await fetchGoogleSecureTokenCerts(true);
    pem = certs[header.kid];
  }

  if (!pem) {
    throw new Error(`No matching Firebase signing certificate found for kid "${header.kid}".`);
  }

  return verifyJwtWithPublicKeyPem(token, pem, options);
}

// =========================================================================
// 5. Admin Allowlist & Route Authorization Guards
// =========================================================================
export function getConfiguredAdminEmails(): Set<string> {
  const extra = (process.env.POWERSTAGE_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return new Set([BOOTSTRAP_ADMIN_EMAIL.toLowerCase(), ...extra]);
}

export function isConfiguredAdminEmail(email?: string | null): boolean {
  if (!email || typeof email !== 'string') return false;
  return getConfiguredAdminEmails().has(email.trim().toLowerCase());
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match ? match[1].trim() : null;
}

function sha256Digest(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function isValidServerApiKey(req: Request): boolean {
  const configuredKey = process.env.POWERSTAGE_API_KEY?.trim();
  if (!configuredKey) return false;

  const headerKey = req.get('x-api-key')?.trim();
  const bearerKey = extractBearerToken(req);
  const candidate = headerKey || bearerKey || '';
  if (!candidate) return false;

  return crypto.timingSafeEqual(sha256Digest(candidate), sha256Digest(configuredKey));
}

async function resolveCallerContext(req: Request): Promise<VerifiedCallerContext | null> {
  if (isValidServerApiKey(req)) {
    return {
      kind: 'api_key',
      emailVerified: true,
      isAdmin: true,
    };
  }

  const bearer = extractBearerToken(req);
  if (!bearer) return null;

  const verified = await verifyFirebaseIdToken(bearer);
  return {
    kind: 'firebase',
    uid: verified.uid,
    email: verified.email,
    emailVerified: verified.emailVerified,
    isAdmin: verified.emailVerified && isConfiguredAdminEmail(verified.email),
  };
}

export async function requireAuthenticatedCaller(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<any> {
  try {
    const caller = await resolveCallerContext(req);
    if (!caller) {
      return res.status(401).json({
        error: 'Authentication required. Sign in with Firebase or supply a valid POWERSTAGE_API_KEY.',
        code: 'AUTH_REQUIRED',
      });
    }
    req.callerAuth = caller;
    return next();
  } catch (err: any) {
    return res.status(401).json({
      error: err?.message || 'Invalid or expired authentication token.',
      code: 'AUTH_INVALID',
    });
  }
}

export async function requireAdminCaller(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<any> {
  try {
    const caller = await resolveCallerContext(req);
    if (!caller) {
      return res.status(401).json({
        error: 'Administrator authentication required.',
        code: 'AUTH_REQUIRED',
      });
    }
    if (!caller.isAdmin) {
      return res.status(403).json({
        error:
          'Verified administrator privileges are required for this sensitive operation.',
        code: 'ADMIN_REQUIRED',
      });
    }
    req.callerAuth = caller;
    return next();
  } catch (err: any) {
    return res.status(401).json({
      error: err?.message || 'Invalid or expired authentication token.',
      code: 'AUTH_INVALID',
    });
  }
}

// =========================================================================
// 6. Stripe Checkout REST & Webhook HMAC-SHA256 Signature Verification
// =========================================================================
export function verifyStripeWebhookSignature(
  rawBody: Buffer | string,
  sigHeader: string,
  webhookSecret: string,
  toleranceSec = 300,
  nowSec?: number
): { valid: boolean; reason?: string; timestamp?: number } {
  if (!sigHeader || !webhookSecret) {
    return { valid: false, reason: 'Missing Stripe-Signature header or webhook secret.' };
  }

  const parts = sigHeader.split(',').map((p) => p.trim());
  let timestamp: number | undefined;
  const v1Sigs: string[] = [];

  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k === 't') {
      const parsed = Number(v);
      if (Number.isFinite(parsed)) timestamp = parsed;
    } else if (k === 'v1' && v) {
      v1Sigs.push(v.toLowerCase());
    }
  }

  if (timestamp === undefined || v1Sigs.length === 0) {
    return { valid: false, reason: 'Malformed Stripe-Signature header components.' };
  }

  const effectiveNow = nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(effectiveNow - timestamp) > toleranceSec) {
    return { valid: false, reason: 'Stripe webhook timestamp outside replay tolerance window.' };
  }

  const payloadString = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const signedPayload = `${timestamp}.${payloadString}`;
  const expectedHex = crypto
    .createHmac('sha256', webhookSecret)
    .update(signedPayload, 'utf8')
    .digest('hex')
    .toLowerCase();
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  for (const candidateHex of v1Sigs) {
    if (candidateHex.length !== expectedHex.length || !/^[0-9a-f]+$/.test(candidateHex)) {
      continue;
    }
    const candidateBuf = Buffer.from(candidateHex, 'hex');
    if (candidateBuf.length === expectedBuf.length && crypto.timingSafeEqual(candidateBuf, expectedBuf)) {
      return { valid: true, timestamp };
    }
  }

  return { valid: false, reason: 'Stripe webhook HMAC-SHA256 signature mismatch.' };
}

export interface StripeCheckoutCreateParams {
  secretKey: string;
  planId: string;
  planName: string;
  amountCents: number;
  currency?: string;
  recurringInterval?: 'month' | 'year';
  priceId?: string;
  customerEmail?: string;
  org: string;
  benchId?: string;
  uid?: string;
  successUrl: string;
  cancelUrl: string;
}

export async function createStripeCheckoutSession(
  params: StripeCheckoutCreateParams
): Promise<{ id: string; url: string }> {
  const form = new URLSearchParams();
  form.set('mode', params.recurringInterval ? 'subscription' : 'payment');
  form.set('success_url', params.successUrl);
  form.set('cancel_url', params.cancelUrl);

  if (params.customerEmail) {
    form.set('customer_email', params.customerEmail);
  }

  form.set('metadata[planId]', params.planId);
  form.set('metadata[org]', params.org.slice(0, 120));
  if (params.benchId) form.set('metadata[benchId]', params.benchId.slice(0, 64));
  if (params.uid) form.set('metadata[uid]', params.uid.slice(0, 128));

  if (params.priceId) {
    form.set('line_items[0][price]', params.priceId);
    form.set('line_items[0][quantity]', '1');
  } else {
    form.set('line_items[0][price_data][currency]', params.currency || 'usd');
    form.set('line_items[0][price_data][unit_amount]', String(params.amountCents));
    form.set('line_items[0][price_data][product_data][name]', params.planName);
    if (params.recurringInterval) {
      form.set('line_items[0][price_data][recurring][interval]', params.recurringInterval);
    }
    form.set('line_items[0][quantity]', '1');
  }

  const resp = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
    signal: AbortSignal.timeout(12000),
  });

  const data = (await resp.json().catch(() => ({}))) as any;
  if (!resp.ok || !data?.id || !data?.url) {
    throw new Error(data?.error?.message || `Stripe Checkout API error (HTTP ${resp.status})`);
  }

  return { id: String(data.id), url: String(data.url) };
}

export async function retrieveStripeCheckoutSession(
  secretKey: string,
  sessionId: string
): Promise<{
  id: string;
  payment_status: string;
  status: string;
  amount_total?: number;
  customer_details?: { email?: string };
  metadata?: Record<string, string>;
}> {
  const cleanId = sessionId.trim();
  if (!cleanId || !/^cs_[a-zA-Z0-9_]+$/.test(cleanId)) {
    throw new Error('Invalid Stripe Checkout Session identifier.');
  }

  const resp = await fetch(
    `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(cleanId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${secretKey}`,
      },
      signal: AbortSignal.timeout(10000),
    }
  );
  const data = (await resp.json().catch(() => ({}))) as any;
  if (!resp.ok || !data?.id) {
    throw new Error(data?.error?.message || `Unable to retrieve Stripe session (HTTP ${resp.status})`);
  }
  return data;
}
