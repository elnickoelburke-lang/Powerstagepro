/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Offline Asymmetric Vendor Licensing (ECDSA P-256 / SHA-256 via WebCrypto).
 * Replaces plain-text license strings with cryptographically signed tokens
 * (`PSPRO1.<base64url_claims>.<base64url_ecdsa_sig>`) verified against an embedded
 * public key (plus optional enterprise-pinned issuer public key).
 */

import { getClientAuthHeaders } from './authHeaders';

export interface SignedLicenseClaims {
  v: 1;
  jti: string;
  org: string;
  tier: 'vip_trial' | 'enterprise_fleet' | 'unlimited';
  credits: number | 'unlimited';
  iat: string;
  exp?: string;
  benchId?: string;
  issuerKid: string;
}

export interface LicenseVerificationResult {
  valid: boolean;
  claims?: SignedLicenseClaims;
  trustedKeySource?:
    | 'Embedded Vendor Root Public Key'
    | 'Server Vendor Authority Public Key'
    | 'Pinned Enterprise Issuer Public Key';
  kid?: string;
  reason?: string;
}

export interface GeneratedIssuerKeypair {
  publicJwk: JsonWebKey;
  privateJwk: JsonWebKey;
  kid: string;
}

/**
 * Embedded PowerStage Pro Vendor Root Public Key (ECDSA NIST P-256).
 * Only the public coordinates (x, y) are embedded; the private signing scalar (`d`)
 * is never shipped inside the client bundle.
 */
export const EMBEDDED_VENDOR_ROOT_PUBLIC_JWK: JsonWebKey = {
  kty: 'EC',
  crv: 'P-256',
  x: 'K9-BtRdulnMl4okBImcV7za3x7FY72pR3v1ILv3I0tA',
  y: 'Xkxlzm_oS7PREf4oLhKOEyz23DYnMgA88ldfKuXGYKs',
  ext: true,
};

const PINNED_ENTERPRISE_PUBKEY_STORAGE_KEY = 'powerstage_pinned_ecdsa_p256_pub_v1';
const SERVER_VENDOR_PUBKEY_STORAGE_KEY = 'powerstage_server_ecdsa_p256_pub_v1';
const LOCAL_REVOKED_JTIS_STORAGE_KEY = 'powerstage_revoked_license_jtis_v1';
const WORKSTATION_BENCH_ID_STORAGE_KEY = 'powerstage_workstation_bench_id_v1';
const TOKEN_PREFIX = 'PSPRO1';

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64u: string): Uint8Array {
  const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

export function getWorkstationBenchId(): string {
  try {
    const existing = localStorage.getItem(WORKSTATION_BENCH_ID_STORAGE_KEY);
    if (existing && /^BENCH-[A-F0-9]{8}$/.test(existing)) {
      return existing;
    }
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(4)))
      .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
      .join('');
    const created = `BENCH-${rand}`;
    localStorage.setItem(WORKSTATION_BENCH_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return 'BENCH-LOCAL001';
  }
}

export function getRevokedLicenseJtis(): string[] {
  try {
    const raw = localStorage.getItem(LOCAL_REVOKED_JTIS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function revokeLicenseJtiLocally(jti: string): string[] {
  const clean = jti.trim();
  if (!clean) return getRevokedLicenseJtis();
  const next = Array.from(new Set([clean, ...getRevokedLicenseJtis()])).slice(0, 200);
  try {
    localStorage.setItem(LOCAL_REVOKED_JTIS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function loadCachedServerVendorPublicJwk(): JsonWebKey | null {
  try {
    const raw = localStorage.getItem(SERVER_VENDOR_PUBKEY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as JsonWebKey;
    if (parsed.kty === 'EC' && parsed.crv === 'P-256' && parsed.x && parsed.y) {
      return { kty: 'EC', crv: 'P-256', x: parsed.x, y: parsed.y, ext: true };
    }
  } catch {
    // ignore
  }
  return null;
}

export async function fetchServerVendorTrustAnchor(): Promise<{
  publicJwk: JsonWebKey | null;
  kid: string | null;
  revokedJtis: string[];
}> {
  try {
    const res = await fetch('/api/license/public-key');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      publicJwk?: JsonWebKey;
      kid?: string;
      revokedJtis?: string[];
    };
    if (data.publicJwk?.x && data.publicJwk?.y) {
      const cleanPublic: JsonWebKey = {
        kty: 'EC',
        crv: 'P-256',
        x: data.publicJwk.x,
        y: data.publicJwk.y,
        ext: true,
      };
      try {
        localStorage.setItem(SERVER_VENDOR_PUBKEY_STORAGE_KEY, JSON.stringify(cleanPublic));
        if (Array.isArray(data.revokedJtis)) {
          const merged = Array.from(new Set([...getRevokedLicenseJtis(), ...data.revokedJtis])).slice(0, 200);
          localStorage.setItem(LOCAL_REVOKED_JTIS_STORAGE_KEY, JSON.stringify(merged));
        }
      } catch {
        // ignore storage errors
      }
      return {
        publicJwk: cleanPublic,
        kid: data.kid || (await computePublicJwkThumbprint(cleanPublic)),
        revokedJtis: getRevokedLicenseJtis(),
      };
    }
  } catch {
    // fallback to offline cache
  }
  const cached = loadCachedServerVendorPublicJwk();
  return {
    publicJwk: cached,
    kid: cached ? await computePublicJwkThumbprint(cached) : null,
    revokedJtis: getRevokedLicenseJtis(),
  };
}

export async function issueServerSignedLicenseToken(params: {
  org: string;
  tier: SignedLicenseClaims['tier'];
  credits: number | 'unlimited';
  expiresDays?: number;
  benchId?: string;
}): Promise<{ token: string; claims: SignedLicenseClaims; publicJwk: JsonWebKey; kid: string }> {
  const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/license/issue', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        errBody.error ||
          'Sign in with a verified administrator account to issue server-signed enterprise licenses.'
      );
    }
    throw new Error(errBody.error || `Server license issuance failed (HTTP ${res.status})`);
  }
  const data = await res.json();
  if (data.publicJwk?.x && data.publicJwk?.y) {
    try {
      localStorage.setItem(
        SERVER_VENDOR_PUBKEY_STORAGE_KEY,
        JSON.stringify({ kty: 'EC', crv: 'P-256', x: data.publicJwk.x, y: data.publicJwk.y, ext: true })
      );
    } catch {
      // ignore
    }
  }
  return data;
}

export async function revokeLicenseJtiOnServer(jti: string, reason = 'Operator revocation'): Promise<string[]> {
  const updatedLocal = revokeLicenseJtiLocally(jti);
  try {
    const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/license/revoke', {
      method: 'POST',
      headers,
      body: JSON.stringify({ jti, reason }),
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.revokedJtis)) {
        const merged = Array.from(new Set([...updatedLocal, ...data.revokedJtis])).slice(0, 200);
        try {
          localStorage.setItem(LOCAL_REVOKED_JTIS_STORAGE_KEY, JSON.stringify(merged));
        } catch {
          // ignore
        }
        return merged;
      }
    }
  } catch {
    // offline revocation already stored locally
  }
  return updatedLocal;
}

export async function computePublicJwkThumbprint(jwk: JsonWebKey): Promise<string> {
  const canonical = JSON.stringify({
    crv: jwk.crv || 'P-256',
    kty: jwk.kty || 'EC',
    x: jwk.x || '',
    y: jwk.y || '',
  });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function loadPinnedEnterprisePublicJwk(): JsonWebKey | null {
  try {
    const raw = localStorage.getItem(PINNED_ENTERPRISE_PUBKEY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as JsonWebKey;
    if (parsed.kty === 'EC' && parsed.crv === 'P-256' && parsed.x && parsed.y) {
      return {
        kty: 'EC',
        crv: 'P-256',
        x: parsed.x,
        y: parsed.y,
        ext: true,
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function savePinnedEnterprisePublicJwk(publicJwk: JsonWebKey | null): void {
  try {
    if (!publicJwk) {
      localStorage.removeItem(PINNED_ENTERPRISE_PUBKEY_STORAGE_KEY);
      return;
    }
    const cleanPublic: JsonWebKey = {
      kty: 'EC',
      crv: 'P-256',
      x: publicJwk.x,
      y: publicJwk.y,
      ext: true,
    };
    localStorage.setItem(PINNED_ENTERPRISE_PUBKEY_STORAGE_KEY, JSON.stringify(cleanPublic));
  } catch {
    // ignore storage errors
  }
}

export async function generateIssuerEcdsaP256Keypair(): Promise<GeneratedIssuerKeypair> {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const publicJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const kid = await computePublicJwkThumbprint(publicJwk);
  return { publicJwk, privateJwk, kid };
}

export async function signLicenseClaimsWithPrivateJwk(
  privateJwkInput: JsonWebKey,
  params: {
    org: string;
    tier: SignedLicenseClaims['tier'];
    credits: number | 'unlimited';
    expiresDays?: number;
    benchId?: string;
  }
): Promise<{ token: string; claims: SignedLicenseClaims }> {
  const cleanPrivate: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x: privateJwkInput.x,
    y: privateJwkInput.y,
    d: privateJwkInput.d,
    ext: true,
  };

  if (!cleanPrivate.d || !cleanPrivate.x || !cleanPrivate.y) {
    throw new Error('Issuer ECDSA P-256 private JWK must contain x, y, and private scalar d.');
  }

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    cleanPrivate,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const kid = await computePublicJwkThumbprint(cleanPrivate);
  const now = new Date();
  const expIso =
    params.expiresDays && params.expiresDays > 0
      ? new Date(now.getTime() + params.expiresDays * 86400 * 1000).toISOString()
      : undefined;

  const claims: SignedLicenseClaims = {
    v: 1,
    jti: `lic_${Date.now().toString(36)}_${bytesToBase64Url(crypto.getRandomValues(new Uint8Array(4)))}`,
    org: params.org.trim() || 'Authorized Enterprise Organization',
    tier: params.tier,
    credits: params.credits,
    iat: now.toISOString(),
    ...(expIso ? { exp: expIso } : {}),
    ...(params.benchId && params.benchId.trim() ? { benchId: params.benchId.trim() } : {}),
    issuerKid: kid,
  };

  const payloadJson = JSON.stringify(claims);
  const payloadB64u = bytesToBase64Url(new TextEncoder().encode(payloadJson));
  const signingInput = `${TOKEN_PREFIX}.${payloadB64u}`;
  const sigBuffer = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    new TextEncoder().encode(signingInput)
  );
  const sigB64u = bytesToBase64Url(new Uint8Array(sigBuffer));

  return {
    token: `${signingInput}.${sigB64u}`,
    claims,
  };
}

async function verifySignatureAgainstPublicJwk(
  publicJwk: JsonWebKey,
  signingInput: string,
  sigBytes: Uint8Array
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: publicJwk.x,
      y: publicJwk.y,
      ext: true,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify']
  );
  return crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    toArrayBuffer(sigBytes),
    new TextEncoder().encode(signingInput)
  );
}

/**
 * Offline asymmetric ECDSA P-256 signature verification.
 * Rejects unsigned legacy plain-text keys, revoked JTIs, bench mismatches, and tampered payloads.
 */
export async function verifySignedLicenseToken(
  rawToken: string,
  explicitPublicJwk?: JsonWebKey | null
): Promise<LicenseVerificationResult> {
  const trimmed = rawToken.trim();
  if (!trimmed) {
    return { valid: false, reason: 'Enter a signed ECDSA P-256 license token.' };
  }

  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
    return {
      valid: false,
      reason:
        'Unsigned or invalid token format. Plain-text keys are disabled; token must start with "PSPRO1.<payload>.<ecdsa_sig>".',
    };
  }

  let claims: SignedLicenseClaims;
  let sigBytes: Uint8Array;
  try {
    const payloadBytes = base64UrlToBytes(parts[1]);
    claims = JSON.parse(new TextDecoder().decode(payloadBytes)) as SignedLicenseClaims;
    sigBytes = base64UrlToBytes(parts[2]);
  } catch {
    return { valid: false, reason: 'Malformed Base64URL encoding or JSON claims inside license token.' };
  }

  if (claims.v !== 1 || !claims.org || !claims.tier || !claims.jti || !claims.issuerKid) {
    return { valid: false, reason: 'Incomplete signed license claims structure.' };
  }

  if (getRevokedLicenseJtis().includes(claims.jti)) {
    return { valid: false, reason: `License token ${claims.jti} has been revoked in the active CRL.` };
  }

  if (claims.benchId) {
    const localBenchId = getWorkstationBenchId();
    if (claims.benchId !== localBenchId) {
      return {
        valid: false,
        reason: `License is hardware-bound to ${claims.benchId}, which does not match this workstation (${localBenchId}).`,
      };
    }
  }

  if (claims.exp) {
    const expMs = Date.parse(claims.exp);
    if (!Number.isNaN(expMs) && Date.now() > expMs) {
      return { valid: false, reason: `Signed license expired on ${claims.exp}.` };
    }
  }

  const signingInput = `${parts[0]}.${parts[1]}`;

  // 1. Check Embedded Vendor Root Public Key
  try {
    const rootOk = await verifySignatureAgainstPublicJwk(
      EMBEDDED_VENDOR_ROOT_PUBLIC_JWK,
      signingInput,
      sigBytes
    );
    if (rootOk) {
      const rootKid = await computePublicJwkThumbprint(EMBEDDED_VENDOR_ROOT_PUBLIC_JWK);
      return {
        valid: true,
        claims,
        trustedKeySource: 'Embedded Vendor Root Public Key',
        kid: rootKid,
      };
    }
  } catch {
    // continue to server/pinned keys
  }

  // 2. Check Server Vendor Authority Public Key (cached from /api/license/public-key)
  const serverPub = loadCachedServerVendorPublicJwk();
  if (serverPub) {
    try {
      const serverOk = await verifySignatureAgainstPublicJwk(serverPub, signingInput, sigBytes);
      if (serverOk) {
        const serverKid = await computePublicJwkThumbprint(serverPub);
        return {
          valid: true,
          claims,
          trustedKeySource: 'Server Vendor Authority Public Key',
          kid: serverKid,
        };
      }
    } catch {
      // continue to pinned key
    }
  }

  // 3. Check Pinned Enterprise Public Key (explicit override or saved in workstation trust store)
  const pinnedPub = explicitPublicJwk || loadPinnedEnterprisePublicJwk();
  if (pinnedPub) {
    try {
      const enterpriseOk = await verifySignatureAgainstPublicJwk(pinnedPub, signingInput, sigBytes);
      if (enterpriseOk) {
        const pinnedKid = await computePublicJwkThumbprint(pinnedPub);
        return {
          valid: true,
          claims,
          trustedKeySource: 'Pinned Enterprise Issuer Public Key',
          kid: pinnedKid,
        };
      }
    } catch {
      // fall through
    }
  }

  return {
    valid: false,
    reason:
      'ECDSA P-256 signature verification failed against Embedded Vendor Root, Server Vendor Authority, and Pinned Enterprise keys.',
  };
}
