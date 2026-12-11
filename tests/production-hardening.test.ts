/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Production Hardening, Security & Persistence Test Suite
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DURABLE_DATA_DIR,
  readDurableJson,
  writeDurableJson,
} from '../server/durableStore';
import {
  createRateLimiter,
  DEFAULT_FIREBASE_PROJECT_ID,
  isConfiguredAdminEmail,
  requireAdminCaller,
  requireAuthenticatedCaller,
  securityHeadersMiddleware,
  strictOriginCorsMiddleware,
  verifyJwtWithPublicKeyPem,
  verifyStripeWebhookSignature,
} from '../server/securityMiddleware';

function makeMockReq(opts: {
  headers?: Record<string, string>;
  method?: string;
  ip?: string;
  secure?: boolean;
} = {}): any {
  const normalizedHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(opts.headers || {})) {
    normalizedHeaders[k.toLowerCase()] = v;
  }
  return {
    method: opts.method || 'GET',
    ip: opts.ip || '10.20.30.40',
    secure: Boolean(opts.secure),
    protocol: opts.secure ? 'https' : 'http',
    socket: { remoteAddress: opts.ip || '10.20.30.40' },
    get(name: string) {
      return normalizedHeaders[name.toLowerCase()];
    },
  };
}

function makeMockRes(): any {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let jsonBody: unknown = undefined;
  let ended = false;
  return {
    headers,
    getStatus: () => statusCode,
    getJson: () => jsonBody,
    isEnded: () => ended,
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      jsonBody = payload;
      ended = true;
      return this;
    },
    end() {
      ended = true;
      return this;
    },
  };
}

function signTestRs256Jwt(
  privateKey: crypto.KeyObject,
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'RS256', typ: 'JWT', kid: 'test-kid' }
): string {
  const h = Buffer.from(JSON.stringify(header), 'utf8').toString('base64url');
  const p = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${h}.${p}`);
  signer.end();
  const sig = signer.sign(privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
}

async function runSuite() {
  // 1. Durable JSON persistence & path confinement inside .powerstage-data/
  const testFilename = 'unit-test-persistence.json';
  const expectedSafePath = path.join(DURABLE_DATA_DIR, testFilename);
  try {
    const ok = writeDurableJson(`../../escape/${testFilename}`, { count: 42, label: 'durable' });
    assert.equal(ok, true, 'writeDurableJson should confine filename inside DURABLE_DATA_DIR');
    assert.equal(fs.existsSync(expectedSafePath), true, 'persisted file must live inside DURABLE_DATA_DIR');
    const loaded = readDurableJson<{ count: number; label: string }>(testFilename, { count: 0, label: '' });
    assert.deepEqual(loaded, { count: 42, label: 'durable' });
  } finally {
    if (fs.existsSync(expectedSafePath)) {
      fs.unlinkSync(expectedSafePath);
    }
  }

  // 2. Sliding-window rate limiter enforcement (HTTP 429 + Retry-After)
  const limiter = createRateLimiter({ windowMs: 60_000, maxRequests: 2, keyPrefix: 'unit_test' });
  for (let i = 0; i < 2; i++) {
    let nextCalled = false;
    const res = makeMockRes();
    limiter(makeMockReq({ ip: '198.51.100.1' }), res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.equal(res.headers['x-ratelimit-limit'], '2');
  }
  {
    let nextCalled = false;
    const res = makeMockRes();
    limiter(makeMockReq({ ip: '198.51.100.1' }), res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.getStatus(), 429);
    assert.ok(Number(res.headers['retry-after']) >= 1);
  }

  // 3. Security headers & AI Studio iframe compatibility
  {
    const req = makeMockReq({ headers: { 'x-forwarded-proto': 'https' } });
    const res = makeMockRes();
    let nextCalled = false;
    securityHeadersMiddleware(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['referrer-policy'], 'strict-origin-when-cross-origin');
    assert.ok(res.headers['content-security-policy'].includes("object-src 'none'"));
    assert.ok(res.headers['permissions-policy'].includes('usb=*'));
    assert.ok(res.headers['strict-transport-security'].includes('max-age=31536000'));
    assert.equal(res.headers['x-frame-options'], undefined, 'Must not break preview iframe with X-Frame-Options');
  }

  // 4. Strict same-origin CORS policy
  {
    const sameOriginReq = makeMockReq({
      method: 'POST',
      headers: { host: 'bench.powerstage.internal', origin: 'https://bench.powerstage.internal' },
    });
    const sameRes = makeMockRes();
    let passedSame = false;
    strictOriginCorsMiddleware(sameOriginReq, sameRes, () => {
      passedSame = true;
    });
    assert.equal(passedSame, true);
    assert.equal(sameRes.headers['access-control-allow-origin'], 'https://bench.powerstage.internal');

    const evilReq = makeMockReq({
      method: 'POST',
      headers: { host: 'bench.powerstage.internal', origin: 'https://evil-attacker.example' },
    });
    const evilRes = makeMockRes();
    let passedEvil = false;
    strictOriginCorsMiddleware(evilReq, evilRes, () => {
      passedEvil = true;
    });
    assert.equal(passedEvil, false);
    assert.equal(evilRes.getStatus(), 403);
  }

  // 5. Stripe Webhook HMAC-SHA256 verification
  {
    const webhookSecret = 'whsec_unit_test_secret_12345';
    const payload = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_test_1' } } });
    const ts = 1_750_000_000;
    const validSig = crypto.createHmac('sha256', webhookSecret).update(`${ts}.${payload}`).digest('hex');
    const validHeader = `t=${ts},v1=${validSig}`;

    assert.equal(
      verifyStripeWebhookSignature(payload, validHeader, webhookSecret, 300, ts + 10).valid,
      true
    );
    assert.equal(
      verifyStripeWebhookSignature(payload, validHeader, 'wrong_secret', 300, ts + 10).valid,
      false
    );
    assert.equal(
      verifyStripeWebhookSignature(payload, validHeader, webhookSecret, 300, ts + 600).valid,
      false
    );
    assert.equal(
      verifyStripeWebhookSignature(payload.replace('cs_test_1', 'cs_tampered'), validHeader, webhookSecret, 300, ts + 10).valid,
      false
    );
  }

  // 6. Cryptographic RS256 Firebase ID token verification & Admin RBAC
  {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const nowSec = 1_750_000_000;
    const projectId = DEFAULT_FIREBASE_PROJECT_ID;

    const validToken = signTestRs256Jwt(privateKey, {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid_admin_001',
      email: 'elnickoelburke@gmail.com',
      email_verified: true,
      iat: nowSec - 60,
      exp: nowSec + 3600,
    });

    const verified = verifyJwtWithPublicKeyPem(validToken, publicPem, { projectId, nowSec });
    assert.equal(verified.uid, 'uid_admin_001');
    assert.equal(verified.emailVerified, true);
    assert.equal(isConfiguredAdminEmail(verified.email), true);
    assert.equal(isConfiguredAdminEmail('ELNICKOELBURKE@GMAIL.COM'), true);
    assert.equal(isConfiguredAdminEmail('random-user@example.com'), false);

    // Reject expired JWT
    const expiredToken = signTestRs256Jwt(privateKey, {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid_admin_001',
      iat: nowSec - 7200,
      exp: nowSec - 10,
    });
    assert.throws(() => verifyJwtWithPublicKeyPem(expiredToken, publicPem, { projectId, nowSec }));

    // Reject wrong audience JWT
    const wrongAudToken = signTestRs256Jwt(privateKey, {
      aud: 'other-project-id',
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid_admin_001',
      iat: nowSec - 10,
      exp: nowSec + 3600,
    });
    assert.throws(() => verifyJwtWithPublicKeyPem(wrongAudToken, publicPem, { projectId, nowSec }));

    // Reject forged signature
    const parts = validToken.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        sub: 'forged_uid',
        iat: nowSec - 10,
        exp: nowSec + 3600,
      }),
      'utf8'
    ).toString('base64url');
    assert.throws(() =>
      verifyJwtWithPublicKeyPem(`${parts[0]}.${forgedPayload}.${parts[2]}`, publicPem, { projectId, nowSec })
    );
  }

  // 7. Route auth middlewares reject unauthenticated callers & honor POWERSTAGE_API_KEY
  {
    const prevKey = process.env.POWERSTAGE_API_KEY;
    try {
      delete process.env.POWERSTAGE_API_KEY;
      const unauthRes = makeMockRes();
      let passed = false;
      await requireAuthenticatedCaller(makeMockReq(), unauthRes, () => {
        passed = true;
      });
      assert.equal(passed, false);
      assert.equal(unauthRes.getStatus(), 401);

      process.env.POWERSTAGE_API_KEY = 'unit-test-powerstage-secret-key';
      const apiReq = makeMockReq({ headers: { 'x-api-key': 'unit-test-powerstage-secret-key' } });
      const apiRes = makeMockRes();
      let adminPassed = false;
      await requireAdminCaller(apiReq, apiRes, () => {
        adminPassed = true;
      });
      assert.equal(adminPassed, true);
      assert.equal(apiReq.callerAuth.kind, 'api_key');
      assert.equal(apiReq.callerAuth.isAdmin, true);
    } finally {
      if (prevKey === undefined) delete process.env.POWERSTAGE_API_KEY;
      else process.env.POWERSTAGE_API_KEY = prevKey;
    }
  }

  console.log('ALL PRODUCTION HARDENING TESTS PASSED (7/7 suites)');
}

runSuite().catch((err) => {
  console.error('PRODUCTION HARDENING TEST FAILURE:', err);
  process.exit(1);
});
