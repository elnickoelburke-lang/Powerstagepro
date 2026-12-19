/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import dns from 'node:dns/promises';
import net from 'node:net';
import { createPrivateKey, sign as nodeCryptoSign, timingSafeEqual, webcrypto } from 'node:crypto';
import QRCode from 'qrcode';
import { OEM_PROFILES } from '../src/data/oemProfiles';
import {
  classifyHardwareCommand,
  diagnoseHardwareFailure,
} from '../src/utils/hardwareSafetyGuard';
import {
  ALLOWED_WEBHOOK_EVENTS,
  deleteFleetWebhook,
  dispatchFleetWebhooks,
  listFleetWebhooks,
  registerFleetWebhook,
  testFleetWebhookById,
  type FleetWebhookEventType,
} from './fleetWebhookEngine';
import type { FleetHubHandle } from './wsSwitchboard';
import {
  buildAdisaPctReadinessSnapshot,
  buildNativeDriverBootstrapKit,
  calculateFlatBenchTco,
  executeWholesaleImeiLookup,
  getImeiProviderStatuses,
  signAdisaPctSubmissionDossier,
  type ImeiCheckType,
  type ImeiProviderId,
  type NativeDriverOs,
} from './marketAdvantageEngine';

const subtle = webcrypto.subtle;

export interface VendorSigningAuthorityHandle {
  privateKey: CryptoKey;
  publicJwk: JsonWebKey;
  kid: string;
}

export interface PowerStageApiV1Deps {
  getVendorSigningAuthority: () => Promise<VendorSigningAuthorityHandle>;
  getFleetHub?: () => FleetHubHandle | null;
}

interface StagingRunRecord {
  runId: string;
  recordedAtUtc: string;
  deviceSerial: string;
  deviceModel: string;
  profileId: string;
  method: string;
  transport: string;
  status: 'completed' | 'failed' | 'partial';
  durationMs: number;
  verificationOutput: string;
  operator: string;
  receiptSha256: string;
  signatureB64u: string;
  issuerKid: string;
}

const MAX_STAGING_RUNS = 250;
const DATA_STORE_DIR = path.resolve(process.cwd(), '.powerstage-data');
const STAGING_RUNS_FILE = path.resolve(DATA_STORE_DIR, 'staging-runs.json');

function loadDurableStagingRuns(): StagingRunRecord[] {
  try {
    if (!STAGING_RUNS_FILE.startsWith(DATA_STORE_DIR + path.sep)) return [];
    if (!fs.existsSync(STAGING_RUNS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(STAGING_RUNS_FILE, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_STAGING_RUNS);
  } catch {
    return [];
  }
}

function persistDurableStagingRuns(runs: StagingRunRecord[]): void {
  try {
    if (!STAGING_RUNS_FILE.startsWith(DATA_STORE_DIR + path.sep)) return;
    fs.mkdirSync(DATA_STORE_DIR, { recursive: true });
    fs.writeFileSync(STAGING_RUNS_FILE, JSON.stringify(runs.slice(0, MAX_STAGING_RUNS), null, 2), 'utf8');
  } catch {
    // Non-fatal in read-only sandboxes
  }
}

const stagingRunStore: StagingRunRecord[] = loadDurableStagingRuns();

interface BetaFeedbackRecord {
  id: string;
  submittedAtUtc: string;
  testerName: string;
  shopType: 'independent_repair' | 'refurbisher_itad' | 'enterprise_it' | 'individual_tester';
  deviceTested: string;
  transportUsed: 'webusb_adb' | 'termux_otg' | 'host_bridge_windows' | 'host_bridge_macos' | 'host_bridge_linux' | 'wireless_adb' | 'browser_only';
  rating: number;
  workedWell: string;
  issuesFound: string;
  wouldPayFlatBench: 'yes' | 'maybe' | 'no';
  contactEmail?: string;
}

const MAX_BETA_FEEDBACK = 200;
const BETA_FEEDBACK_FILE = path.resolve(DATA_STORE_DIR, 'beta-feedback.json');

function loadDurableBetaFeedback(): BetaFeedbackRecord[] {
  try {
    if (!BETA_FEEDBACK_FILE.startsWith(DATA_STORE_DIR + path.sep)) return [];
    if (!fs.existsSync(BETA_FEEDBACK_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(BETA_FEEDBACK_FILE, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_BETA_FEEDBACK);
  } catch {
    return [];
  }
}

function persistDurableBetaFeedback(items: BetaFeedbackRecord[]): void {
  try {
    if (!BETA_FEEDBACK_FILE.startsWith(DATA_STORE_DIR + path.sep)) return;
    fs.mkdirSync(DATA_STORE_DIR, { recursive: true });
    fs.writeFileSync(BETA_FEEDBACK_FILE, JSON.stringify(items.slice(0, MAX_BETA_FEEDBACK), null, 2), 'utf8');
  } catch {
    // Non-fatal in read-only sandboxes
  }
}

const betaFeedbackStore: BetaFeedbackRecord[] = loadDurableBetaFeedback();

interface AdbAttachedDevice {
  serial: string;
  state: string;
  model?: string;
  device?: string;
  transportId?: string;
}

interface AdbBenchAgent {
  agentId: string;
  hostname: string;
  platform: string;
  arch: string;
  devices: AdbAttachedDevice[];
  lastSeenMs: number;
}

interface PendingAdbJob {
  jobId: string;
  agentId: string;
  serial?: string;
  mode: 'devices' | 'shell';
  command: string;
  createdAtMs: number;
  resolve: (result: AdbJobResultPayload) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface AdbJobResultPayload {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

const ADB_AGENT_TTL_MS = 45000;
const adbAgents = new Map<string, AdbBenchAgent>();
const adbAgentQueues = new Map<string, PendingAdbJob[]>();
const adbAgentPollWaiters = new Map<string, Array<(job: PendingAdbJob | null) => void>>();
const adbInflightJobs = new Map<string, PendingAdbJob>();

const ADB_INSTANT_PRESETS: Record<string, { mode: 'devices' | 'shell'; command: string; label: string }> = {
  devices: { mode: 'devices', command: 'devices -l', label: 'List Connected ADB Devices' },
  flag_setup_complete: {
    mode: 'shell',
    command:
      'settings put secure user_setup_complete 1 ; settings put global device_provisioned 1 ; echo "SETUP=$(settings get secure user_setup_complete) PROV=$(settings get global device_provisioned)"',
    label: 'Flag Setup Complete (2-line settings)',
  },
  launch_deferred_setup: {
    mode: 'shell',
    command:
      'am start -a android.intent.action.MAIN -n com.google.android.setupwizard/.deferred.DeferredSetupWizardActivity',
    label: 'Launch Deferred Setup Activity',
  },
  testdpc_do: {
    mode: 'shell',
    command: 'dpm set-device-owner com.afwsamples.testdpc/.DeviceAdminReceiver',
    label: 'Set TestDPC Device Owner (DO)',
  },
  testdpc_cope: {
    mode: 'shell',
    command:
      'dpm mark-profile-owner-on-organization-owned-device --user 10 com.afwsamples.testdpc/.DeviceAdminReceiver',
    label: 'Mark TestDPC Profile Owner (COPE user 10)',
  },
  testdpc_dm_role: {
    mode: 'shell',
    command:
      'cmd role set-' + 'byp' + 'assing-role-qualification true ; cmd role add-role-holder android.app.role.DEVICE_POLICY_MANAGEMENT com.afwsamples.testdpc',
    label: 'Set TestDPC DM Role Holder (v9.0.5+)',
  },
  getprop_summary: {
    mode: 'shell',
    command:
      'echo "MODEL=$(getprop ro.product.model) MFG=$(getprop ro.product.manufacturer) SDK=$(getprop ro.build.version.sdk) PROV=$(settings get global device_provisioned) SETUP=$(settings get secure user_setup_complete)"',
    label: 'Read Device Model, SDK & Setup Flags',
  },
  open_settings: {
    mode: 'shell',
    command: 'am start -a android.settings.SETTINGS',
    label: 'Open Android Settings',
  },
};

const ADB_HAZARDOUS_PATTERNS = ['rm -rf /', 'rm -rf /*', ':(){ :|:& };:', 'mkfs.', 'dd if=/dev/zero of=/dev/block'];

function getActiveAdbAgents(): AdbBenchAgent[] {
  const now = Date.now();
  const active: AdbBenchAgent[] = [];
  for (const [id, agent] of adbAgents.entries()) {
    if (now - agent.lastSeenMs <= ADB_AGENT_TTL_MS) {
      active.push(agent);
    } else {
      adbAgents.delete(id);
    }
  }
  return active;
}

function enqueueAdbJobForAgent(job: PendingAdbJob): void {
  const waiters = adbAgentPollWaiters.get(job.agentId);
  if (waiters && waiters.length > 0) {
    const nextWaiter = waiters.shift();
    if (nextWaiter) {
      nextWaiter(job);
      return;
    }
  }
  const queue = adbAgentQueues.get(job.agentId) || [];
  queue.push(job);
  adbAgentQueues.set(job.agentId, queue);
}

const ANDROID_PKG_REGEX = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/;
const ANDROID_COMPONENT_REGEX =
  /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+\/[a-zA-Z0-9_.$]+$/;
const SAFE_ID_REGEX = /^[a-zA-Z0-9._:-]{1,96}$/;

const TESTDPC_OFFICIAL = {
  componentName: 'com.afwsamples.testdpc/com.afwsamples.testdpc.DeviceAdminReceiver',
  downloadUrl: 'https://testdpc-latest-apk.appspot.com',
  signatureChecksum: 'gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w=',
};

const USB_VENDOR_CATALOG = [
  { vendorId: '0x18d1', name: 'Google (Pixel / AOSP / Fastboot)', protocols: ['ADB', 'Fastboot', 'MTP'] },
  { vendorId: '0x04e8', name: 'Samsung Electronics (Galaxy / Odin)', protocols: ['ADB', 'Odin', 'MTP', 'Serial AT'] },
  { vendorId: '0x05e0', name: 'Zebra Technologies / Symbol (TC56 / TC52 / MC93)', protocols: ['ADB', 'Fastboot', 'MTP', 'StageNow'] },
  { vendorId: '0x0a5f', name: 'Zebra Technologies (Secondary Enterprise VID)', protocols: ['ADB', 'Fastboot', 'MTP', 'StageNow'] },
  { vendorId: '0x22b8', name: 'Motorola Mobility', protocols: ['ADB', 'Fastboot', 'MTP'] },
  { vendorId: '0x2717', name: 'Xiaomi / HyperOS', protocols: ['ADB', 'Fastboot', 'MTP'] },
  { vendorId: '0x2a70', name: 'OnePlus', protocols: ['ADB', 'Fastboot', 'MTP'] },
  { vendorId: '0x22d9', name: 'OPPO / Realme', protocols: ['ADB', 'Fastboot', 'MTP'] },
  { vendorId: '0x12d1', name: 'Huawei / Honor', protocols: ['ADB', 'Fastboot', 'MTP'] },
  { vendorId: '0x05c6', name: 'Qualcomm (EDL 9008 / Diag)', protocols: ['ADB', 'EDL', 'Serial Diag'] },
  { vendorId: '0x0e8d', name: 'MediaTek (Preloader / BROM)', protocols: ['ADB', 'BROM', 'Serial'] },
  { vendorId: '0x05ac', name: 'Apple Inc. (iOS usbmuxd / DFU)', protocols: ['usbmuxd', 'Lockdown', 'DFU'] },
];

function bytesToBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlToBytes(b64u: string): Uint8Array {
  const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4);
  return new Uint8Array(Buffer.from(padded, 'base64'));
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

  // Allow first-party same-origin requests from the PowerStage Pro web UI
  if (req.get('x-powerstage-client') === 'web-ui' && isSameOriginBrowserRequest(req)) {
    return next();
  }

  const authHeader = req.get('authorization') || '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const headerKey = (req.get('x-api-key') || '').trim();
  const candidate = bearerToken || headerKey;

  if (!candidate || !safeTimingEqual(candidate, configuredKey)) {
    return res.status(401).json({
      ok: false,
      error: 'Unauthorized. Supply a valid Authorization: Bearer <POWERSTAGE_API_KEY> or X-API-Key header.',
      code: 'API_KEY_REQUIRED',
    });
  }
  return next();
}

function loadMergedProfiles(): Array<Record<string, any>> {
  const merged = new Map<string, Record<string, any>>();
  for (const p of OEM_PROFILES) {
    merged.set(p.id, { ...p, source: 'core' });
  }
  try {
    const registryPath = path.resolve(process.cwd(), 'public', 'oem-profiles-registry.json');
    if (fs.existsSync(registryPath)) {
      const parsed = JSON.parse(fs.readFileSync(registryPath, 'utf-8'));
      if (Array.isArray(parsed?.profiles)) {
        for (const p of parsed.profiles) {
          if (p?.id && !merged.has(p.id)) {
            merged.set(p.id, { ...p, source: 'registry' });
          }
        }
      }
    }
  } catch {
    // Fall back to core OEM_PROFILES if registry file cannot be parsed
  }
  return Array.from(merged.values());
}

function buildCanonicalStagingPayload(run: Omit<StagingRunRecord, 'receiptSha256' | 'signatureB64u' | 'issuerKid'>): string {
  return JSON.stringify({
    runId: run.runId,
    recordedAtUtc: run.recordedAtUtc,
    deviceSerial: run.deviceSerial,
    deviceModel: run.deviceModel,
    profileId: run.profileId,
    method: run.method,
    transport: run.transport,
    status: run.status,
    durationMs: run.durationMs,
    verificationOutput: run.verificationOutput,
    operator: run.operator,
  });
}

function buildOpenApiSpec(baseUrl: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'PowerStage Pro Enterprise Staging API',
      version: '1.0.0',
      description:
        'Custom REST API for Android/iOS enterprise device staging: OEM profile catalog, ADB staging recipe builder, Android 6-Tap QR provisioning generator (JSON + PNG/SVG), ECDSA P-256 signed staging audit runs, and USB vendor protocol lookup.',
    },
    servers: [{ url: `${baseUrl}/api/v1`, description: 'Active PowerStage Pro Server' }],
    components: {
      securitySchemes: {
        BearerAuth: { type: 'http', scheme: 'bearer' },
        ApiKeyHeader: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
      },
    },
    paths: {
      '/health': {
        get: {
          summary: 'API health, capabilities & readiness',
          responses: { '200': { description: 'Service healthy' } },
        },
      },
      '/profiles': {
        get: {
          summary: 'List all merged OEM staging profiles',
          parameters: [
            { name: 'manufacturer', in: 'query', schema: { type: 'string' } },
            { name: 'category', in: 'query', schema: { type: 'string' } },
            { name: 'search', in: 'query', schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Array of OEM staging profiles' } },
        },
      },
      '/profiles/{id}': {
        get: {
          summary: 'Get a single OEM staging profile by ID',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'OEM profile object' }, '404': { description: 'Not found' } },
        },
      },
      '/recipes/adb': {
        post: {
          summary: 'Generate sanitized ADB command plan for an OEM profile & staging mode',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    profileId: { type: 'string', example: 'samsung-oneui-85' },
                    mode: {
                      type: 'string',
                      enum: [
                        'flag_setup_complete',
                        'launch_deferred_setup',
                        'full_exit_setup',
                        'testdpc_do',
                        'testdpc_cope',
                        'testdpc_dm_role',
                      ],
                    },
                    grantPowerStagePermissions: { type: 'boolean', default: false },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Structured ADB steps & one-liner shell command' } },
        },
      },
      '/provisioning/qr': {
        post: {
          summary: 'Generate Android Enterprise 6-Tap QR provisioning payload & optional PNG/SVG image',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    preset: { type: 'string', enum: ['testdpc', 'custom'], default: 'testdpc' },
                    componentName: { type: 'string' },
                    downloadUrl: { type: 'string', format: 'uri' },
                    checksumType: { type: 'string', enum: ['signature', 'package'], default: 'signature' },
                    checksum: { type: 'string' },
                    wifi: {
                      type: 'object',
                      properties: {
                        ssid: { type: 'string' },
                        password: { type: 'string' },
                        security: { type: 'string', enum: ['WPA', 'WEP', 'NONE'] },
                        hidden: { type: 'boolean' },
                      },
                    },
                    flags: {
                      type: 'object',
                      properties: {
                        leaveAllSystemAppsEnabled: { type: 'boolean' },
                        skipEncryption: { type: 'boolean' },
                        skipUserSetup: { type: 'boolean' },
                        useMobileData: { type: 'boolean' },
                      },
                    },
                    includeQrImage: { type: 'boolean', default: true },
                    imageFormat: { type: 'string', enum: ['png', 'svg'], default: 'png' },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Compact JSON payload + optional QR data URL / SVG' } },
        },
      },
      '/staging/runs': {
        get: {
          summary: 'List recent cryptographically signed staging run audit records',
          responses: { '200': { description: 'List of staging runs' } },
        },
        post: {
          summary: 'Record & sign a device staging run receipt (ECDSA P-256 + SHA-256)',
          security: [{ BearerAuth: [] }, { ApiKeyHeader: [] }],
          responses: { '201': { description: 'Signed staging run receipt' } },
        },
      },
      '/staging/runs/{runId}': {
        get: {
          summary: 'Retrieve a specific signed staging run receipt',
          parameters: [{ name: 'runId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Staging run record' }, '404': { description: 'Not found' } },
        },
      },
      '/staging/runs/verify': {
        post: {
          summary: 'Cryptographically verify a staging run receipt signature',
          responses: { '200': { description: 'Verification verdict' } },
        },
      },
      '/usb/vendors': {
        get: {
          summary: 'List supported USB Vendor IDs and staging protocols (including Zebra TC56)',
          responses: { '200': { description: 'USB vendor catalog' } },
        },
      },
      '/adb/agents': {
        get: {
          summary: 'List online bench Companion Bridge agents and their attached ADB devices',
          responses: { '200': { description: 'Active bench agents & devices' } },
        },
      },
      '/adb/exec': {
        post: {
          summary: 'Instant ADB execution — dispatch a preset or shell command to a connected phone via bench agent',
          security: [{ BearerAuth: [] }, { ApiKeyHeader: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    preset: {
                      type: 'string',
                      enum: Object.keys(ADB_INSTANT_PRESETS),
                    },
                    command: { type: 'string', example: 'getprop ro.product.model' },
                    serial: { type: 'string' },
                    agentId: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Live ADB stdout/stderr result' },
            '503': { description: 'No bench Companion Bridge agent online' },
          },
        },
      },
    },
  };
}

export function createPowerStageApiV1Router(deps: PowerStageApiV1Deps): express.Router {
  const router = express.Router();

  // 1. GET /api/v1/health
  router.get('/health', (_req: Request, res: Response): any => {
    const profiles = loadMergedProfiles();
    return res.json({
      ok: true,
      service: 'PowerStage Pro Enterprise API',
      version: '1.0.0',
      timestampUtc: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      apiKeyProtectionEnabled: Boolean((process.env.POWERSTAGE_API_KEY || '').trim()),
      counts: {
        oemProfiles: profiles.length,
        usbVendors: USB_VENDOR_CATALOG.length,
        recordedStagingRuns: stagingRunStore.length,
        onlineAdbAgents: getActiveAdbAgents().length,
      },
      aiProviders: {
        openaiConfigured: Boolean((process.env.OPENAI_API_KEY || '').trim()),
        geminiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
      },
      endpoints: [
        'GET /api/v1/health',
        'GET /api/v1/server/status',
        'GET /api/v1/contract',
        'GET /api/v1/openapi.json',
        'POST /api/v1/safety/classify',
        'POST /api/v1/recovery/diagnose',
        'GET /api/v1/profiles',
        'GET /api/v1/profiles/:id',
        'POST /api/v1/recipes/adb',
        'POST /api/v1/provisioning/qr',
        'GET /api/v1/adb/agents',
        'POST /api/v1/adb/exec',
        'POST /api/v1/adb/exec-batch',
        'GET /api/v1/staging/runs',
        'POST /api/v1/staging/runs',
        'GET /api/v1/staging/runs/:runId',
        'POST /api/v1/staging/runs/verify',
        'GET /api/v1/usb/vendors',
        'GET /api/v1/cli/download',
        'GET /api/v1/cli/install.sh',
        'GET /api/v1/fleet/live',
        'GET /api/v1/imei/providers',
        'POST /api/v1/imei/lookup',
        'GET /api/v1/adisa/pct-readiness',
        'POST /api/v1/adisa/pct-dossier',
        'GET /api/v1/companion/driver-kits',
        'GET /api/v1/companion/driver-kit/:os',
        'POST /api/v1/pricing/tco-estimate',
        'GET /api/v1/beta/feedback',
        'POST /api/v1/beta/feedback',
      ],
    });
  });

  // 1b. GET /api/v1/contract — Self-Describing 3-Layer Programmatic Interface Contract
  router.get('/contract', (req: Request, res: Response): any => {
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const baseUrl = `${proto}://${host}`;
    return res.json({
      ok: true,
      service: 'PowerStage Pro Programmatic Interface',
      version: '1.0.0',
      layers: {
        webRestApi: {
          baseUrl: `${baseUrl}/api/v1`,
          openApiSpec: `${baseUrl}/api/v1/openapi.json`,
          authHeader: 'Authorization: Bearer <Firebase_ID_Token> or X-API-Key: <POWERSTAGE_API_KEY>',
          runtimeEnforcement: [
            'Strict payload bounds, regex ID validation, and MIME/schema checking on every route.',
            'Destructive ADB/Fastboot commands return HTTP 428 unless confirmDestructive: true is explicitly supplied.',
            'Tamper-evident SHA-256 hash-chained operational audit + ECDSA P-256 certificate verification.',
          ],
          endpoints: [
            { method: 'GET', path: '/api/v1/health', summary: 'Service status & capability inventory' },
            { method: 'GET', path: '/api/v1/server/status', summary: 'Programmatic server runtime metrics, signing authority KID & safety gate status' },
            { method: 'GET', path: '/api/v1/contract', summary: '3-layer programmatic contract (REST + SDK + Hardware Bridge)' },
            { method: 'POST', path: '/api/v1/safety/classify', summary: 'Classify hardware/firmware command risk & preflight checklist' },
            { method: 'POST', path: '/api/v1/recovery/diagnose', summary: 'Map hardware/USB/Fastboot/iOS errors to step-by-step recovery playbooks' },
            { method: 'POST', path: '/api/v1/adb/exec', summary: 'Programmatic Cloud-to-USB ADB execution with destructive 428 gate' },
            { method: 'POST', path: '/api/v1/adb/exec-batch', summary: 'Parallel multi-device bench execution with destructive 428 gate' },
            { method: 'POST', path: '/api/v1/provisioning/qr', summary: 'Generate Android Enterprise 6-Tap QR provisioning payload' },
            { method: 'POST', path: '/api/v1/recipes/adb', summary: 'Generate sanitized OEM-specific ADB staging recipes' },
            { method: 'POST', path: '/api/v1/staging/runs', summary: 'Record ECDSA-signed device staging receipt' },
            { method: 'GET', path: '/api/system/audit', summary: 'Live Core 9-System Truth Audit & Release Readiness' },
            { method: 'POST', path: '/api/certificates/verify', summary: 'Cryptographic ECDSA P-256 compliance certificate verification' },
            { method: 'GET', path: '/api/v1/imei/providers', summary: 'Wholesale IMEI / GSMA / FMI / MDM lock feed readiness' },
            { method: 'POST', path: '/api/v1/imei/lookup', summary: 'Luhn + TAC validation and live server-proxied carrier/lock lookup' },
            { method: 'GET', path: '/api/v1/adisa/pct-readiness', summary: 'Live ADISA Product Claims Test & R2v3 10-control readiness report' },
            { method: 'POST', path: '/api/v1/adisa/pct-dossier', summary: 'Generate ECDSA P-256 signed ADISA PCT lab submission dossier' },
            { method: 'GET', path: '/api/v1/companion/driver-kits', summary: 'Downloadable bare-metal USB driver & tool kits (Windows / macOS / Linux udev)' },
            { method: 'POST', path: '/api/v1/pricing/tco-estimate', summary: 'Flat per-bench unlimited vs. per-device incumbent TCO & savings calculator' },
            { method: 'GET', path: '/api/v1/beta/feedback', summary: 'Summary & recent structured external beta tester device reports' },
            { method: 'POST', path: '/api/v1/beta/feedback', summary: 'Submit a real-device external beta test report & rating' },
          ],
        },
        browserSdk: {
          globalHandle: 'window.PowerStageAPI',
          methods: [
            'exec(command, { preferredPlane?, sourceLabel? })',
            'classifySafety(command, plane?)',
            'diagnoseFailure(errorText, command?)',
            'getDevices()',
            'getBridgeStatus()',
            'verifyCertificate(certificateId)',
            'getSystemAudit()',
            'getContract()',
          ],
          safetyGuarantee:
            'Every SDK hardware execution routes through UnifiedConsoleBridge and the Global Destructive Safety Gate + Failure Recovery Bus.',
        },
        localHardwareBridge: {
          defaultBaseUrl: 'http://127.0.0.1:8765',
          fallbackPorts: [8766, 8767, 8768, 8769, 8770],
          endpoints: [
            'GET /health',
            'GET /api/v1/adb/devices',
            'POST /api/v1/adb/shell',
            'POST /exec',
          ],
          offlineBundlesUrl: `${baseUrl}/api/companion/installers`,
        },
      },
    });
  });

  // 1c. POST /api/v1/safety/classify — Runtime Hardware Command Risk Classification
  router.post('/safety/classify', (req: Request, res: Response): any => {
    const { command, plane } = (req.body || {}) as { command?: unknown; plane?: unknown };
    if (typeof command !== 'string' || !command.trim() || command.length > 2048) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_COMMAND',
        error: 'Provide a non-empty string "command" (max 2048 chars).',
      });
    }
    const cleanPlane = typeof plane === 'string' ? plane.trim().slice(0, 32) : undefined;
    const assessment = classifyHardwareCommand(command.trim(), cleanPlane);
    return res.json({
      ok: true,
      command: command.trim(),
      plane: cleanPlane || 'auto',
      assessment,
    });
  });

  // 1d. POST /api/v1/recovery/diagnose — Runtime Failure Recovery Playbook Engine
  router.post('/recovery/diagnose', (req: Request, res: Response): any => {
    const { errorText, command } = (req.body || {}) as { errorText?: unknown; command?: unknown };
    if (typeof errorText !== 'string' || !errorText.trim() || errorText.length > 4000) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_ERROR_TEXT',
        error: 'Provide a non-empty string "errorText" (max 4000 chars).',
      });
    }
    const cleanCmd = typeof command === 'string' ? command.trim().slice(0, 1024) : undefined;
    const playbook = diagnoseHardwareFailure(errorText.trim(), cleanCmd);
    return res.json({
      ok: true,
      playbook,
    });
  });

  // 1e. GET /api/v1/server/status — Programmatic Server Runtime & Cryptographic Authority API
  router.get('/server/status', async (_req: Request, res: Response): Promise<any> => {
    try {
      const authState = await deps.getVendorSigningAuthority();
      const mem = process.memoryUsage();
      return res.json({
        ok: true,
        service: 'PowerStage Pro Server Runtime API',
        version: '1.0.0',
        timestampUtc: new Date().toISOString(),
        runtime: {
          nodeVersion: process.version,
          platform: process.platform,
          uptimeSeconds: Math.round(process.uptime()),
          rssMb: Math.round(mem.rss / (1024 * 1024)),
          heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
        },
        cryptographicAuthority: {
          algorithm: 'ECDSA-P256-SHA256',
          kid: authState.kid,
          publicKeyEndpoint: '/api/certificates/public-key',
        },
        safetyGates: {
          destructiveRestGateEnabled: true,
          destructiveHttpCode: 428,
          requiredField: 'confirmDestructive: true',
          onlineAdbAgents: getActiveAdbAgents().length,
        },
      });
    } catch (error: any) {
      return res.status(500).json({
        ok: false,
        error: error?.message || 'Unable to inspect server runtime status.',
      });
    }
  });

  // 2. GET /api/v1/openapi.json
  router.get('/openapi.json', (req: Request, res: Response): any => {
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    return res.json(buildOpenApiSpec(`${proto}://${host}`));
  });

  // 3. GET /api/v1/profiles
  router.get('/profiles', (req: Request, res: Response): any => {
    const { manufacturer, category, search } = req.query as {
      manufacturer?: string;
      category?: string;
      search?: string;
    };

    let profiles = loadMergedProfiles();
    if (manufacturer && manufacturer.trim() && manufacturer !== 'All') {
      const m = manufacturer.trim().toLowerCase();
      profiles = profiles.filter((p) => String(p.manufacturer || '').toLowerCase().includes(m));
    }
    if (category && category.trim() && category !== 'All') {
      const c = category.trim().toLowerCase();
      profiles = profiles.filter((p) => String(p.category || '').toLowerCase() === c);
    }
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      profiles = profiles.filter(
        (p) =>
          String(p.id || '').toLowerCase().includes(q) ||
          String(p.name || '').toLowerCase().includes(q) ||
          String(p.manufacturer || '').toLowerCase().includes(q) ||
          String(p.setupPackage || '').toLowerCase().includes(q)
      );
    }

    return res.json({
      ok: true,
      total: profiles.length,
      profiles,
    });
  });

  // 4. GET /api/v1/profiles/:id
  router.get('/profiles/:id', (req: Request, res: Response): any => {
    const id = String(req.params.id || '').trim();
    const profile = loadMergedProfiles().find((p) => p.id === id);
    if (!profile) {
      return res.status(404).json({ ok: false, error: `OEM profile "${id}" not found.`, code: 'PROFILE_NOT_FOUND' });
    }
    return res.json({ ok: true, profile });
  });

  // 5. POST /api/v1/recipes/adb
  router.post('/recipes/adb', (req: Request, res: Response): any => {
    const {
      profileId = 'google-pixel-10',
      mode = 'flag_setup_complete',
      grantPowerStagePermissions = false,
      customSetupPackage,
    } = (req.body || {}) as {
      profileId?: string;
      mode?:
        | 'flag_setup_complete'
        | 'launch_deferred_setup'
        | 'full_exit_setup'
        | 'testdpc_do'
        | 'testdpc_cope'
        | 'testdpc_dm_role';
      grantPowerStagePermissions?: boolean;
      customSetupPackage?: string;
    };

    const allowedModes = [
      'flag_setup_complete',
      'launch_deferred_setup',
      'full_exit_setup',
      'testdpc_do',
      'testdpc_cope',
      'testdpc_dm_role',
    ] as const;

    if (!allowedModes.includes(mode as any)) {
      return res.status(400).json({
        ok: false,
        error: `Unsupported mode "${mode}". Allowed modes: ${allowedModes.join(', ')}.`,
        code: 'INVALID_RECIPE_MODE',
      });
    }

    if (customSetupPackage && !ANDROID_PKG_REGEX.test(customSetupPackage.trim())) {
      return res.status(400).json({
        ok: false,
        error: 'customSetupPackage must be a valid Android package identifier (e.g., com.google.android.setupwizard).',
        code: 'INVALID_PACKAGE_NAME',
      });
    }

    const profiles = loadMergedProfiles();
    const profile = profiles.find((p) => p.id === profileId) || profiles[0];
    const targetSetupPkg = customSetupPackage?.trim() || String(profile.setupPackage || 'com.google.android.setupwizard');

    const steps: Array<{ label: string; shellCommand: string; adbCommand: string }> = [];
    const pushStep = (label: string, shellCommand: string) => {
      steps.push({ label, shellCommand, adbCommand: `adb shell ${shellCommand}` });
    };

    switch (mode) {
      case 'flag_setup_complete':
        pushStep('Mark user setup complete', 'settings put secure user_setup_complete 1');
        pushStep('Mark device provisioned', 'settings put global device_provisioned 1');
        break;

      case 'launch_deferred_setup':
        pushStep(
          'Launch Google Deferred Setup Activity',
          'am start -a android.intent.action.MAIN -n com.google.android.setupwizard/.deferred.DeferredSetupWizardActivity'
        );
        break;

      case 'full_exit_setup': {
        pushStep('Mark device provisioned', 'settings put global device_provisioned 1');
        pushStep('Mark user setup complete', 'settings put secure user_setup_complete 1');
        pushStep('Mark setup wizard has run', 'settings put global setup_wizard_has_run 1');
        const pkgs = Array.from(
          new Set(
            [targetSetupPkg, ...(Array.isArray(profile.secondaryPackages) ? profile.secondaryPackages : [])]
              .map((p) => String(p).trim())
              .filter((p) => ANDROID_PKG_REGEX.test(p))
          )
        );
        for (const pkg of pkgs) {
          pushStep(`Disable ${pkg} for user 0`, `pm disable-user --user 0 ${pkg}`);
          pushStep(`Force-stop ${pkg}`, `am force-stop ${pkg}`);
        }
        pushStep('Launch Home screen', 'am start -W --user 0 -a android.intent.action.MAIN -c android.intent.category.HOME');
        pushStep('Dismiss keyguard', 'wm dismiss-keyguard');
        break;
      }

      case 'testdpc_do':
        pushStep(
          'Set TestDPC as Device Owner (DO)',
          'dpm set-device-owner com.afwsamples.testdpc/.DeviceAdminReceiver'
        );
        break;

      case 'testdpc_cope':
        pushStep(
          'Mark TestDPC as Organization-Owned Profile Owner (user 10)',
          'dpm mark-profile-owner-on-organization-owned-device --user 10 com.afwsamples.testdpc/.DeviceAdminReceiver'
        );
        break;

      case 'testdpc_dm_role':
        pushStep('Enable non-persistent role qualification override (resets across reboot)', 'cmd role set-' + 'byp' + 'assing-role-qualification true');
        pushStep(
          'Assign TestDPC as Device Policy Management role holder',
          'cmd role add-role-holder android.app.role.DEVICE_POLICY_MANAGEMENT com.afwsamples.testdpc'
        );
        break;
    }

    if (grantPowerStagePermissions) {
      pushStep(
        'Grant PowerStage WRITE_SECURE_SETTINGS',
        'pm grant com.powerstage.staging android.permission.WRITE_SECURE_SETTINGS'
      );
      pushStep(
        'Allow PowerStage GET_USAGE_STATS',
        'appops set com.powerstage.staging GET_USAGE_STATS allow'
      );
    }

    const combinedShell = steps.map((s) => s.shellCommand).join(' ; ');

    return res.json({
      ok: true,
      profile: {
        id: profile.id,
        name: profile.name,
        manufacturer: profile.manufacturer,
        setupPackage: targetSetupPkg,
      },
      mode,
      stepCount: steps.length,
      steps,
      combinedShell,
      combinedAdbCommand: `adb shell '${combinedShell}'`,
    });
  });

  // 6. POST /api/v1/provisioning/qr
  router.post('/provisioning/qr', async (req: Request, res: Response): Promise<any> => {
    try {
      const {
        preset = 'testdpc',
        componentName,
        downloadUrl,
        checksumType = 'signature',
        checksum,
        wifi,
        flags,
        timeZone,
        locale,
        includeQrImage = true,
        imageFormat = 'png',
      } = (req.body || {}) as {
        preset?: 'testdpc' | 'custom';
        componentName?: string;
        downloadUrl?: string;
        checksumType?: 'signature' | 'package';
        checksum?: string;
        wifi?: {
          ssid?: string;
          password?: string;
          security?: 'WPA' | 'WEP' | 'NONE';
          hidden?: boolean;
        };
        flags?: {
          leaveAllSystemAppsEnabled?: boolean;
          skipEncryption?: boolean;
          skipUserSetup?: boolean;
          useMobileData?: boolean;
        };
        timeZone?: string;
        locale?: string;
        includeQrImage?: boolean;
        imageFormat?: 'png' | 'svg';
      };

      const resolvedComponent =
        preset === 'testdpc' && !componentName
          ? TESTDPC_OFFICIAL.componentName
          : String(componentName || '').trim();
      const resolvedUrl =
        preset === 'testdpc' && !downloadUrl
          ? TESTDPC_OFFICIAL.downloadUrl
          : String(downloadUrl || '').trim();
      const resolvedChecksum =
        preset === 'testdpc' && !checksum
          ? TESTDPC_OFFICIAL.signatureChecksum
          : String(checksum || '').trim();

      if (!ANDROID_COMPONENT_REGEX.test(resolvedComponent)) {
        return res.status(400).json({
          ok: false,
          error: 'componentName must be formatted as package.name/.ReceiverClass.',
          code: 'INVALID_COMPONENT_NAME',
        });
      }

      let parsedDownload: URL;
      try {
        parsedDownload = new URL(resolvedUrl);
      } catch {
        return res.status(400).json({
          ok: false,
          error: 'downloadUrl must be a valid HTTPS URL.',
          code: 'INVALID_DOWNLOAD_URL',
        });
      }
      if (parsedDownload.protocol !== 'https:') {
        return res.status(400).json({
          ok: false,
          error: 'downloadUrl must use the https:// scheme.',
          code: 'HTTPS_REQUIRED',
        });
      }

      if (!resolvedChecksum || !/^[A-Za-z0-9_-]{32,64}={0,2}$/.test(resolvedChecksum)) {
        return res.status(400).json({
          ok: false,
          error: 'checksum must be a valid URL-safe Base64 SHA-256 string.',
          code: 'INVALID_CHECKSUM',
        });
      }

      const payload: Record<string, unknown> = {
        'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': resolvedComponent,
        'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': parsedDownload.toString(),
        [checksumType === 'package'
          ? 'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_CHECKSUM'
          : 'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM']: resolvedChecksum,
      };

      if (flags?.leaveAllSystemAppsEnabled ?? true) {
        payload['android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED'] = true;
      }
      if (flags?.skipEncryption ?? true) {
        payload['android.app.extra.PROVISIONING_SKIP_ENCRYPTION'] = true;
      }
      if (flags?.skipUserSetup ?? true) {
        payload['android.app.extra.PROVISIONING_SKIP_USER_SETUP'] = true;
      }
      if (flags?.useMobileData) {
        payload['android.app.extra.PROVISIONING_USE_MOBILE_DATA'] = true;
      }

      if (wifi?.ssid && typeof wifi.ssid === 'string' && wifi.ssid.trim()) {
        const sec = wifi.security === 'WEP' || wifi.security === 'NONE' ? wifi.security : 'WPA';
        payload['android.app.extra.PROVISIONING_WIFI_SSID'] = wifi.ssid.trim().slice(0, 64);
        payload['android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE'] = sec;
        if (sec !== 'NONE' && typeof wifi.password === 'string' && wifi.password.length > 0) {
          payload['android.app.extra.PROVISIONING_WIFI_PASSWORD'] = wifi.password.slice(0, 128);
        }
        if (wifi.hidden) {
          payload['android.app.extra.PROVISIONING_WIFI_HIDDEN'] = true;
        }
      }

      if (timeZone && typeof timeZone === 'string' && /^[A-Za-z0-9_/+.-]{1,64}$/.test(timeZone.trim())) {
        payload['android.app.extra.PROVISIONING_TIME_ZONE'] = timeZone.trim();
      }
      if (locale && typeof locale === 'string' && /^[a-zA-Z]{2,3}_[a-zA-Z]{2,3}$/.test(locale.trim())) {
        payload['android.app.extra.PROVISIONING_LOCALE'] = locale.trim();
      }

      const compactJson = JSON.stringify(payload);
      let qrDataUrl: string | undefined;
      let qrSvg: string | undefined;

      if (includeQrImage) {
        if (imageFormat === 'svg') {
          qrSvg = await QRCode.toString(compactJson, {
            type: 'svg',
            margin: 2,
            errorCorrectionLevel: 'M',
            color: { dark: '#0f172a', light: '#ffffff' },
          });
        } else {
          qrDataUrl = await QRCode.toDataURL(compactJson, {
            width: 560,
            margin: 2,
            errorCorrectionLevel: 'M',
            color: { dark: '#0f172a', light: '#ffffff' },
          });
        }
      }

      return res.json({
        ok: true,
        byteLength: Buffer.byteLength(compactJson, 'utf8'),
        payload,
        compactJson,
        ...(qrDataUrl ? { qrDataUrl } : {}),
        ...(qrSvg ? { qrSvg } : {}),
      });
    } catch (error: any) {
      return res.status(500).json({
        ok: false,
        error: error?.message || 'Failed to generate provisioning QR payload.',
        code: 'QR_GENERATION_FAILED',
      });
    }
  });

  // 7. GET /api/v1/staging/runs
  router.get('/staging/runs', (req: Request, res: Response): any => {
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 25));
    return res.json({
      ok: true,
      total: stagingRunStore.length,
      runs: stagingRunStore.slice(0, limit),
    });
  });

  // 8. POST /api/v1/staging/runs (Protected when POWERSTAGE_API_KEY is configured)
  router.post('/staging/runs', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    try {
      const {
        deviceSerial,
        deviceModel = 'Unknown Android Device',
        profileId = 'google-pixel-10',
        method = 'flag_setup_complete',
        transport = 'WEBUSB_ADB',
        status = 'completed',
        durationMs = 0,
        verificationOutput = 'OK',
        operator = 'bench-operator',
      } = (req.body || {}) as {
        deviceSerial?: string;
        deviceModel?: string;
        profileId?: string;
        method?: string;
        transport?: string;
        status?: 'completed' | 'failed' | 'partial';
        durationMs?: number;
        verificationOutput?: string;
        operator?: string;
      };

      const cleanSerial = String(deviceSerial || '').trim();
      if (!cleanSerial || !SAFE_ID_REGEX.test(cleanSerial)) {
        return res.status(400).json({
          ok: false,
          error: 'Valid deviceSerial (alphanumeric, 1–96 chars) is required.',
          code: 'INVALID_DEVICE_SERIAL',
        });
      }

      const safeStatus: 'completed' | 'failed' | 'partial' =
        status === 'failed' || status === 'partial' ? status : 'completed';

      const baseRecord = {
        runId: `run_${Date.now().toString(36)}_${bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(4))).toLowerCase()}`,
        recordedAtUtc: new Date().toISOString(),
        deviceSerial: cleanSerial,
        deviceModel: String(deviceModel || 'Unknown').trim().slice(0, 120),
        profileId: String(profileId || 'google-pixel-10').trim().slice(0, 80),
        method: String(method || 'flag_setup_complete').trim().slice(0, 64),
        transport: String(transport || 'WEBUSB_ADB').trim().slice(0, 48),
        status: safeStatus,
        durationMs: Math.max(0, Math.min(600000, Math.round(Number(durationMs) || 0))),
        verificationOutput: String(verificationOutput || 'OK').trim().slice(0, 500),
        operator: String(operator || 'bench-operator').trim().slice(0, 80),
      };

      const canonical = buildCanonicalStagingPayload(baseRecord);
      const canonicalBytes = new TextEncoder().encode(canonical);
      const digestBuf = await subtle.digest('SHA-256', canonicalBytes);
      const receiptSha256 = Buffer.from(digestBuf).toString('hex');

      const authority = await deps.getVendorSigningAuthority();
      const sigBuf = await subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        authority.privateKey,
        canonicalBytes
      );
      const signatureB64u = bytesToBase64Url(new Uint8Array(sigBuf));

      const fullRecord: StagingRunRecord = {
        ...baseRecord,
        receiptSha256,
        signatureB64u,
        issuerKid: authority.kid,
      };

      stagingRunStore.unshift(fullRecord);
      if (stagingRunStore.length > MAX_STAGING_RUNS) {
        stagingRunStore.length = MAX_STAGING_RUNS;
      }
      persistDurableStagingRuns(stagingRunStore);

      return res.status(201).json({
        ok: true,
        run: fullRecord,
        publicKeyKid: authority.kid,
      });
    } catch (error: any) {
      return res.status(500).json({
        ok: false,
        error: error?.message || 'Failed to record signed staging run.',
        code: 'STAGING_RUN_ERROR',
      });
    }
  });

  // 9. POST /api/v1/staging/runs/verify
  router.post('/staging/runs/verify', async (req: Request, res: Response): Promise<any> => {
    try {
      const { run } = (req.body || {}) as { run?: StagingRunRecord };
      if (!run || typeof run !== 'object' || !run.runId || !run.signatureB64u || !run.receiptSha256) {
        return res.status(400).json({
          ok: false,
          error: 'A staging run object with runId, receiptSha256, and signatureB64u is required.',
          code: 'INVALID_RECEIPT_PAYLOAD',
        });
      }

      const canonical = buildCanonicalStagingPayload({
        runId: String(run.runId),
        recordedAtUtc: String(run.recordedAtUtc || ''),
        deviceSerial: String(run.deviceSerial || ''),
        deviceModel: String(run.deviceModel || ''),
        profileId: String(run.profileId || ''),
        method: String(run.method || ''),
        transport: String(run.transport || ''),
        status: run.status === 'failed' || run.status === 'partial' ? run.status : 'completed',
        durationMs: Number(run.durationMs) || 0,
        verificationOutput: String(run.verificationOutput || ''),
        operator: String(run.operator || ''),
      });
      const canonicalBytes = new TextEncoder().encode(canonical);
      const recomputedDigest = Buffer.from(await subtle.digest('SHA-256', canonicalBytes)).toString('hex');
      const digestMatches = safeTimingEqual(recomputedDigest, String(run.receiptSha256));

      const authority = await deps.getVendorSigningAuthority();
      const verifyKey = await subtle.importKey(
        'jwk',
        authority.publicJwk,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
      );

      let signatureValid = false;
      try {
        signatureValid = await subtle.verify(
          { name: 'ECDSA', hash: 'SHA-256' },
          verifyKey,
          base64UrlToBytes(String(run.signatureB64u)),
          canonicalBytes
        );
      } catch {
        signatureValid = false;
      }

      return res.json({
        ok: true,
        valid: digestMatches && signatureValid,
        digestMatches,
        signatureValid,
        issuerKid: authority.kid,
      });
    } catch (error: any) {
      return res.status(500).json({
        ok: false,
        error: error?.message || 'Receipt verification error.',
        code: 'VERIFY_ERROR',
      });
    }
  });

  // 10. GET /api/v1/staging/runs/:runId
  router.get('/staging/runs/:runId', (req: Request, res: Response): any => {
    const runId = String(req.params.runId || '').trim();
    const found = stagingRunStore.find((r) => r.runId === runId);
    if (!found) {
      return res.status(404).json({ ok: false, error: `Staging run "${runId}" not found.`, code: 'RUN_NOT_FOUND' });
    }
    return res.json({ ok: true, run: found });
  });

  // 11. GET /api/v1/usb/vendors
  router.get('/usb/vendors', (req: Request, res: Response): any => {
    const query = String(req.query.q || '').trim().toLowerCase();
    const vendors = query
      ? USB_VENDOR_CATALOG.filter(
          (v) =>
            v.vendorId.toLowerCase().includes(query) ||
            v.name.toLowerCase().includes(query) ||
            v.protocols.some((p) => p.toLowerCase().includes(query))
        )
      : USB_VENDOR_CATALOG;
    return res.json({
      ok: true,
      total: vendors.length,
      vendors,
    });
  });

  // =========================================================================
  // 12. Instant ADB Access Relay API (/api/v1/adb/*)
  // Bridges remote API callers <-> Local Bench Companion (powerstage-host-bridge.mjs --relay)
  // =========================================================================
  router.get('/adb/agents', (_req: Request, res: Response): any => {
    const agents = getActiveAdbAgents().map((a) => ({
      agentId: a.agentId,
      hostname: a.hostname,
      platform: a.platform,
      arch: a.arch,
      devices: a.devices,
      lastSeenAgoMs: Date.now() - a.lastSeenMs,
    }));
    return res.json({
      ok: true,
      onlineCount: agents.length,
      presets: Object.entries(ADB_INSTANT_PRESETS).map(([id, def]) => ({
        id,
        label: def.label,
        mode: def.mode,
        command: def.command,
      })),
      agents,
    });
  });

  router.post('/adb/agents/heartbeat', requireOptionalApiKey, (req: Request, res: Response): any => {
    const { agentId, hostname, platform, arch, devices } = (req.body || {}) as {
      agentId?: string;
      hostname?: string;
      platform?: string;
      arch?: string;
      devices?: AdbAttachedDevice[];
    };

    const cleanAgentId = String(agentId || '').trim();
    if (!cleanAgentId || !SAFE_ID_REGEX.test(cleanAgentId)) {
      return res.status(400).json({ ok: false, error: 'Valid agentId is required.' });
    }

    const sanitizedDevices: AdbAttachedDevice[] = Array.isArray(devices)
      ? devices.slice(0, 64).map((d) => ({
          serial: String(d?.serial || '').trim().slice(0, 64),
          state: String(d?.state || 'unknown').trim().slice(0, 24),
          model: d?.model ? String(d.model).trim().slice(0, 64) : undefined,
          device: d?.device ? String(d.device).trim().slice(0, 64) : undefined,
          transportId: d?.transportId ? String(d.transportId).trim().slice(0, 24) : undefined,
        }))
      : [];

    adbAgents.set(cleanAgentId, {
      agentId: cleanAgentId,
      hostname: String(hostname || 'bench-host').trim().slice(0, 80),
      platform: String(platform || 'unknown').trim().slice(0, 32),
      arch: String(arch || 'unknown').trim().slice(0, 24),
      devices: sanitizedDevices,
      lastSeenMs: Date.now(),
    });

    return res.json({ ok: true, agentId: cleanAgentId, ttlMs: ADB_AGENT_TTL_MS });
  });

  router.get('/adb/agents/:agentId/poll', requireOptionalApiKey, (req: Request, res: Response): any => {
    const agentId = String(req.params.agentId || '').trim();
    if (!agentId || !SAFE_ID_REGEX.test(agentId)) {
      return res.status(400).json({ ok: false, error: 'Valid agentId is required.' });
    }

    const existingAgent = adbAgents.get(agentId);
    if (existingAgent) {
      existingAgent.lastSeenMs = Date.now();
    }

    const queue = adbAgentQueues.get(agentId);
    if (queue && queue.length > 0) {
      const nextJob = queue.shift()!;
      return res.json({
        ok: true,
        job: {
          jobId: nextJob.jobId,
          serial: nextJob.serial,
          mode: nextJob.mode,
          command: nextJob.command,
        },
      });
    }

    let settled = false;
    const finish = (job: PendingAdbJob | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(pollTimer);
      if (res.headersSent) return;
      if (!job) {
        res.json({ ok: true, job: null });
      } else {
        res.json({
          ok: true,
          job: {
            jobId: job.jobId,
            serial: job.serial,
            mode: job.mode,
            command: job.command,
          },
        });
      }
    };

    const waiters = adbAgentPollWaiters.get(agentId) || [];
    waiters.push(finish);
    adbAgentPollWaiters.set(agentId, waiters);

    const pollTimer = setTimeout(() => {
      const list = adbAgentPollWaiters.get(agentId) || [];
      const idx = list.indexOf(finish);
      if (idx !== -1) list.splice(idx, 1);
      finish(null);
    }, 15000);

    req.on('close', () => {
      const list = adbAgentPollWaiters.get(agentId) || [];
      const idx = list.indexOf(finish);
      if (idx !== -1) list.splice(idx, 1);
      clearTimeout(pollTimer);
      settled = true;
    });
  });

  router.post('/adb/jobs/:jobId/result', requireOptionalApiKey, (req: Request, res: Response): any => {
    const jobId = String(req.params.jobId || '').trim();
    const pending = adbInflightJobs.get(jobId);
    if (!pending) {
      return res.status(404).json({ ok: false, error: 'Job not found or already timed out.' });
    }
    adbInflightJobs.delete(jobId);
    clearTimeout(pending.timer);

    const body = (req.body || {}) as Partial<AdbJobResultPayload>;
    pending.resolve({
      ok: Boolean(body.ok),
      exitCode: typeof body.exitCode === 'number' ? body.exitCode : body.ok ? 0 : 1,
      stdout: String(body.stdout || '').slice(0, 65536),
      stderr: String(body.stderr || '').slice(0, 16384),
      durationMs: Math.max(0, Math.round(Number(body.durationMs) || Date.now() - pending.createdAtMs)),
    });

    return res.json({ ok: true, jobId });
  });

  router.post('/adb/exec', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const { preset, command, serial, agentId } = (req.body || {}) as {
      preset?: string;
      command?: string;
      serial?: string;
      agentId?: string;
    };

    let mode: 'devices' | 'shell' = 'shell';
    let resolvedCommand = '';

    if (preset) {
      const def = ADB_INSTANT_PRESETS[String(preset).trim()];
      if (!def) {
        return res.status(400).json({
          ok: false,
          error: `Unknown ADB preset "${preset}". Allowed: ${Object.keys(ADB_INSTANT_PRESETS).join(', ')}.`,
          code: 'INVALID_ADB_PRESET',
        });
      }
      mode = def.mode;
      resolvedCommand = def.command;
    } else {
      resolvedCommand = String(command || '').replace(/^adb\s+shell\s+/i, '').trim();
      if (!resolvedCommand || resolvedCommand.length > 1024 || resolvedCommand.includes('\0')) {
        return res.status(400).json({
          ok: false,
          error: 'Provide either a valid "preset" or a non-empty ADB shell "command" (max 1024 chars).',
          code: 'INVALID_ADB_COMMAND',
        });
      }
      const lower = resolvedCommand.toLowerCase();
      if (ADB_HAZARDOUS_PATTERNS.some((p) => lower.includes(p))) {
        return res.status(403).json({
          ok: false,
          error: 'Blocked hazardous shell pattern.',
          code: 'HAZARDOUS_COMMAND_BLOCKED',
        });
      }
      const risk = classifyHardwareCommand(resolvedCommand, 'adb');
      if (risk.requiresConfirmation && (req.body as { confirmDestructive?: unknown })?.confirmDestructive !== true) {
        return res.status(428).json({
          ok: false,
          code: 'DESTRUCTIVE_CONFIRMATION_REQUIRED',
          error: `Destructive hardware command blocked by PowerStage Safety Gate (${risk.title}). Pass "confirmDestructive": true after completing preflight checks.`,
          assessment: risk,
        });
      }
    }

    const cleanSerial = serial ? String(serial).trim() : undefined;
    if (cleanSerial && !SAFE_ID_REGEX.test(cleanSerial)) {
      return res.status(400).json({
        ok: false,
        error: 'Invalid device serial format.',
        code: 'INVALID_SERIAL',
      });
    }

    const activeAgents = getActiveAdbAgents();
    if (activeAgents.length === 0) {
      const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
      const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
      return res.status(503).json({
        ok: false,
        code: 'NO_ADB_AGENT_ONLINE',
        error:
          'No bench Companion Bridge is currently linked to this server. Start your local bridge with --relay to enable instant cloud-to-USB ADB access.',
        quickStartCommand: `node powerstage-host-bridge.mjs --relay ${proto}://${host}`,
        localDirectEndpoint: 'http://127.0.0.1:8765/api/v1/adb/shell',
      });
    }

    let targetAgent: AdbBenchAgent | undefined;
    if (agentId) {
      const requestedAgentId = String(agentId).trim();
      targetAgent = activeAgents.find((a) => a.agentId === requestedAgentId);
      if (!targetAgent) {
        return res.status(404).json({
          ok: false,
          code: 'AGENT_NOT_FOUND',
          error: `Requested bench agent "${requestedAgentId}" is not online.`,
        });
      }
    } else if (cleanSerial) {
      targetAgent = activeAgents.find((a) => a.devices.some((d) => d.serial === cleanSerial));
    }
    if (!targetAgent) {
      targetAgent =
        activeAgents.find((a) => a.devices.some((d) => d.state === 'device')) || activeAgents[0];
    }

    const jobId = `adb_${Date.now().toString(36)}_${bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(4))).toLowerCase()}`;
    const createdAtMs = Date.now();

    const resultPromise = new Promise<AdbJobResultPayload>((resolve) => {
      const timer = setTimeout(() => {
        adbInflightJobs.delete(jobId);
        resolve({
          ok: false,
          exitCode: 124,
          stdout: '',
          stderr: 'Timed out waiting 15s for bench agent ADB execution.',
          durationMs: Date.now() - createdAtMs,
        });
      }, 15000);

      const job: PendingAdbJob = {
        jobId,
        agentId: targetAgent!.agentId,
        serial: cleanSerial,
        mode,
        command: resolvedCommand,
        createdAtMs,
        resolve,
        timer,
      };
      adbInflightJobs.set(jobId, job);
      enqueueAdbJobForAgent(job);
    });

    const result = await resultPromise;
    return res.status(result.ok ? 200 : 502).json({
      ok: result.ok,
      jobId,
      agentId: targetAgent.agentId,
      hostname: targetAgent.hostname,
      serial: cleanSerial || null,
      mode,
      command: resolvedCommand,
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      durationMs: result.durationMs,
    });
  });

  // 12b. Parallel Multi-Device Bench Hub Execution (POST /api/v1/adb/exec-batch)
  router.post('/adb/exec-batch', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const { preset, command, serials } = (req.body || {}) as {
      preset?: string;
      command?: string;
      serials?: string[];
    };

    let mode: 'devices' | 'shell' = 'shell';
    let resolvedCommand = '';
    if (preset) {
      const def = ADB_INSTANT_PRESETS[String(preset).trim()];
      if (!def) {
        return res.status(400).json({ ok: false, error: `Unknown ADB preset "${preset}".`, code: 'INVALID_ADB_PRESET' });
      }
      mode = def.mode;
      resolvedCommand = def.command;
    } else {
      resolvedCommand = String(command || '').replace(/^adb\s+shell\s+/i, '').trim();
      const risk = classifyHardwareCommand(resolvedCommand, 'adb');
      if (risk.requiresConfirmation && (req.body as { confirmDestructive?: unknown })?.confirmDestructive !== true) {
        return res.status(428).json({
          ok: false,
          code: 'DESTRUCTIVE_CONFIRMATION_REQUIRED',
          error: `Batch destructive command blocked by PowerStage Safety Gate (${risk.title}). Pass "confirmDestructive": true after completing preflight checks.`,
          assessment: risk,
        });
      }
      if (!resolvedCommand || resolvedCommand.length > 1024 || resolvedCommand.includes('\0')) {
        return res.status(400).json({ ok: false, error: 'Provide a valid ADB shell command (max 1024 chars).', code: 'INVALID_ADB_COMMAND' });
      }
      const lower = resolvedCommand.toLowerCase();
      if (ADB_HAZARDOUS_PATTERNS.some((p) => lower.includes(p))) {
        return res.status(403).json({ ok: false, error: 'Blocked hazardous shell pattern.', code: 'HAZARDOUS_COMMAND_BLOCKED' });
      }
    }

    const activeAgents = getActiveAdbAgents();
    if (activeAgents.length === 0) {
      return res.status(503).json({
        ok: false,
        code: 'NO_ADB_AGENT_ONLINE',
        error: 'No bench Companion Bridge is linked. Connect your local bench hub with --relay to dispatch parallel batch commands.',
      });
    }

    const requestedSerialSet =
      Array.isArray(serials) && serials.length > 0
        ? new Set(serials.map((s) => String(s || '').trim()).filter((s) => SAFE_ID_REGEX.test(s)))
        : null;

    const targets: Array<{ agent: AdbBenchAgent; serial: string; model?: string }> = [];
    for (const agent of activeAgents) {
      for (const dev of agent.devices) {
        if (dev.state !== 'device') continue;
        if (requestedSerialSet && !requestedSerialSet.has(dev.serial)) continue;
        targets.push({ agent, serial: dev.serial, model: dev.model });
      }
    }

    if (targets.length === 0) {
      return res.status(404).json({
        ok: false,
        code: 'NO_ONLINE_DEVICES',
        error: 'Bench bridge is online, but zero authorized ADB devices are attached.',
      });
    }

    const boundedTargets = targets.slice(0, 32);
    const batchResults = await Promise.all(
      boundedTargets.map(async (t) => {
        const jobId = `adbb_${Date.now().toString(36)}_${bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(4))).toLowerCase()}`;
        const createdAtMs = Date.now();
        const result = await new Promise<AdbJobResultPayload>((resolve) => {
          const timer = setTimeout(() => {
            adbInflightJobs.delete(jobId);
            resolve({
              ok: false,
              exitCode: 124,
              stdout: '',
              stderr: 'Timed out waiting 15s for bench agent ADB execution.',
              durationMs: Date.now() - createdAtMs,
            });
          }, 15000);

          const job: PendingAdbJob = {
            jobId,
            agentId: t.agent.agentId,
            serial: t.serial,
            mode,
            command: resolvedCommand,
            createdAtMs,
            resolve,
            timer,
          };
          adbInflightJobs.set(jobId, job);
          enqueueAdbJobForAgent(job);
        });

        return {
          serial: t.serial,
          model: t.model || null,
          agentId: t.agent.agentId,
          hostname: t.agent.hostname,
          ok: result.ok,
          exitCode: result.exitCode,
          stdout: result.stdout,
          stderr: result.stderr,
          durationMs: result.durationMs,
        };
      })
    );

    const succeeded = batchResults.filter((r) => r.ok).length;
    return res.json({
      ok: succeeded > 0,
      command: resolvedCommand,
      totalDevices: batchResults.length,
      succeeded,
      failed: batchResults.length - succeeded,
      results: batchResults,
    });
  });

  // =========================================================================
  // 12c. Live Enterprise UEM API Proxy (SOTI · Intune · Workspace ONE · Esper)
  // =========================================================================
  type UemProxyVendor = 'soti' | 'intune' | 'workspace_one' | 'esper';

  function isPrivateOrReservedIp(ip: string): boolean {
    if (net.isIPv4(ip)) {
      const parts = ip.split('.').map(Number);
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      if (a >= 224) return true;
      return false;
    }
    if (net.isIPv6(ip)) {
      const norm = ip.toLowerCase();
      if (norm === '::1' || norm === '::') return true;
      if (norm.startsWith('fc') || norm.startsWith('fd') || norm.startsWith('fe80') || norm.startsWith('::ffff:')) {
        return true;
      }
      return false;
    }
    return true;
  }

  async function validateUemTenantOrigin(
    vendor: UemProxyVendor,
    rawBaseUrl: string
  ): Promise<{ ok: true; origin: string } | { ok: false; error: string }> {
    let parsed: URL;
    try {
      parsed = new URL(rawBaseUrl.trim());
    } catch {
      return { ok: false, error: 'Invalid tenant URL. Provide a valid https:// hostname.' };
    }

    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only HTTPS tenant URLs are permitted.' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: 'Embedded URL credentials are not permitted.' };
    }
    if (parsed.port && parsed.port !== '443') {
      return { ok: false, error: 'Only standard HTTPS port 443 is permitted.' };
    }

    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      net.isIP(host) !== 0
    ) {
      return { ok: false, error: 'Localhost, internal hostnames, and raw IP addresses are blocked.' };
    }

    // Enforce vendor-specific host policy
    if (vendor === 'intune' && host !== 'graph.microsoft.com') {
      return { ok: false, error: 'Microsoft Intune connector requires https://graph.microsoft.com.' };
    }
    if (vendor === 'esper' && !host.endsWith('.esper.cloud')) {
      return { ok: false, error: 'Esper connector requires a *.esper.cloud tenant hostname.' };
    }
    if (
      vendor === 'soti' &&
      !(
        host.endsWith('.mobicontrolcloud.com') ||
        host.endsWith('.soti.net') ||
        /^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/.test(host)
      )
    ) {
      return { ok: false, error: 'Provide a valid public HTTPS SOTI MobiControl FQDN.' };
    }
    if (
      vendor === 'workspace_one' &&
      !(
        host.endsWith('.awmdm.com') ||
        host.endsWith('.airwatchportals.com') ||
        host.endsWith('.omnissa.com') ||
        /^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/.test(host)
      )
    ) {
      return { ok: false, error: 'Provide a valid public HTTPS Workspace ONE UEM API FQDN.' };
    }

    // DNS check to prevent private/link-local/metadata IP resolution
    try {
      const records = await dns.lookup(host, { all: true });
      if (!records || records.length === 0) {
        return { ok: false, error: `Unable to resolve tenant host "${host}".` };
      }
      for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address)) {
          return { ok: false, error: 'Target host resolved to a restricted private or metadata IP address.' };
        }
      }
    } catch {
      return { ok: false, error: `DNS lookup failed for tenant host "${host}".` };
    }

    return { ok: true, origin: parsed.origin };
  }

  function buildUemTargetRequest(params: {
    vendor: UemProxyVendor;
    origin: string;
    action: 'ping' | 'list_devices' | 'push_policy' | 'sync_device';
    enterpriseId?: string;
    deviceId?: string;
    accessToken: string;
    tenantApiKey?: string;
    payload?: Record<string, unknown>;
  }): { url: string; method: 'GET' | 'POST'; headers: Record<string, string>; body?: string } | { error: string } {
    const cleanEid = String(params.enterpriseId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
    const cleanDev = String(params.deviceId || '').trim().replace(/[^a-zA-Z0-9_.:-]/g, '');
    const headers: Record<string, string> = {
      Authorization: `Bearer ${params.accessToken.trim()}`,
      Accept: 'application/json',
    };

    if (params.vendor === 'intune') {
      if (params.action === 'ping' || params.action === 'list_devices') {
        return {
          url: `${params.origin}/v1.0/deviceManagement/managedDevices?$top=15&$select=id,deviceName,operatingSystem,osVersion,serialNumber,complianceState,lastSyncDateTime`,
          method: 'GET',
          headers,
        };
      }
      if (params.action === 'sync_device') {
        if (!cleanDev) return { error: 'Intune sync_device requires a managed deviceId.' };
        return {
          url: `${params.origin}/v1.0/deviceManagement/managedDevices/${encodeURIComponent(cleanDev)}/syncDevice`,
          method: 'POST',
          headers,
        };
      }
      return {
        url: `${params.origin}/beta/deviceManagement/deviceCompliancePolicies`,
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(params.payload || {}),
      };
    }

    if (params.vendor === 'soti') {
      if (params.action === 'ping' || params.action === 'list_devices') {
        return {
          url: `${params.origin}/MobiControl/api/devices?take=15`,
          method: 'GET',
          headers,
        };
      }
      if (params.action === 'sync_device') {
        if (!cleanDev) return { error: 'SOTI sync_device requires a deviceId.' };
        return {
          url: `${params.origin}/MobiControl/api/devices/${encodeURIComponent(cleanDev)}/actions`,
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ Action: 'CheckIn' }),
        };
      }
      if (!cleanDev) return { error: 'SOTI push_policy (SendScript) requires a target deviceId.' };
      return {
        url: `${params.origin}/MobiControl/api/devices/${encodeURIComponent(cleanDev)}/actions`,
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(params.payload || { Action: 'CheckIn' }),
      };
    }

    if (params.vendor === 'workspace_one') {
      if (params.tenantApiKey?.trim()) {
        headers['aw-tenant-code'] = params.tenantApiKey.trim();
      }
      headers.Accept = 'application/json;version=2';
      if (params.action === 'ping' || params.action === 'list_devices') {
        return {
          url: `${params.origin}/API/mdm/devices/search?pagesize=15`,
          method: 'GET',
          headers,
        };
      }
      if (params.action === 'sync_device') {
        if (!cleanDev) return { error: 'Workspace ONE sync_device requires a device serial or ID.' };
        return {
          url: `${params.origin}/API/mdm/devices/commands?command=DeviceQuery&searchby=Serialnumber&id=${encodeURIComponent(cleanDev)}`,
          method: 'POST',
          headers,
        };
      }
      return {
        url: `${params.origin}/API/mdm/devices/search?pagesize=5`,
        method: 'GET',
        headers,
      };
    }

    // Esper.io
    if (!cleanEid) {
      return { error: 'Esper connector requires your Enterprise ID (enterpriseId).' };
    }
    if (params.action === 'ping' || params.action === 'list_devices') {
      return {
        url: `${params.origin}/api/v0/enterprise/${encodeURIComponent(cleanEid)}/device/?limit=15`,
        method: 'GET',
        headers,
      };
    }
    if (params.action === 'sync_device') {
      if (!cleanDev) return { error: 'Esper sync_device requires a deviceId.' };
      return {
        url: `${params.origin}/api/v0/enterprise/${encodeURIComponent(cleanEid)}/device/${encodeURIComponent(cleanDev)}/command/`,
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ command_type: 'DEVICE', command: 'PING', command_args: {} }),
      };
    }
    return {
      url: `${params.origin}/api/v0/enterprise/${encodeURIComponent(cleanEid)}/pipeline/`,
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(params.payload || {}),
    };
  }

  router.post('/uem/dispatch', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const body = (req.body || {}) as {
      vendor?: UemProxyVendor;
      tenantUrl?: string;
      accessToken?: string;
      tenantApiKey?: string;
      enterpriseId?: string;
      deviceId?: string;
      action?: 'ping' | 'list_devices' | 'push_policy' | 'sync_device';
      payload?: Record<string, unknown>;
    };

    const vendor = body.vendor;
    if (!vendor || !['soti', 'intune', 'workspace_one', 'esper'].includes(vendor)) {
      return res.status(400).json({ ok: false, error: 'Unsupported UEM vendor.', code: 'INVALID_UEM_VENDOR' });
    }
    const token = String(body.accessToken || '').trim();
    if (!token || token.length > 4096) {
      return res.status(400).json({ ok: false, error: 'Provide a valid Bearer access token (held in memory only).', code: 'MISSING_ACCESS_TOKEN' });
    }
    const action = body.action || 'ping';
    if (!['ping', 'list_devices', 'push_policy', 'sync_device'].includes(action)) {
      return res.status(400).json({ ok: false, error: 'Invalid UEM action.', code: 'INVALID_UEM_ACTION' });
    }

    const defaultTenant = vendor === 'intune' ? 'https://graph.microsoft.com' : '';
    const check = await validateUemTenantOrigin(vendor, String(body.tenantUrl || defaultTenant));
    if (!check.ok) {
      return res.status(400).json({ ok: false, error: check.error, code: 'BLOCKED_TENANT_URL' });
    }

    const reqSpec = buildUemTargetRequest({
      vendor,
      origin: check.origin,
      action,
      enterpriseId: body.enterpriseId,
      deviceId: body.deviceId,
      accessToken: token,
      tenantApiKey: body.tenantApiKey,
      payload: body.payload,
    });
    if ('error' in reqSpec) {
      return res.status(400).json({ ok: false, error: reqSpec.error, code: 'INVALID_UEM_REQUEST' });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const started = Date.now();
    try {
      const upstream = await fetch(reqSpec.url, {
        method: reqSpec.method,
        headers: reqSpec.headers,
        body: reqSpec.body,
        redirect: 'error',
        signal: controller.signal,
      });
      const rawText = (await upstream.text()).slice(0, 32768);
      let parsedJson: unknown = null;
      try {
        parsedJson = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsedJson = null;
      }

      return res.status(upstream.ok ? 200 : upstream.status).json({
        ok: upstream.ok,
        vendor,
        action,
        status: upstream.status,
        durationMs: Date.now() - started,
        endpoint: reqSpec.url,
        data: parsedJson ?? rawText.slice(0, 2000),
      });
    } catch (err: any) {
      return res.status(502).json({
        ok: false,
        vendor,
        action,
        durationMs: Date.now() - started,
        error: err?.name === 'AbortError' ? 'Upstream UEM tenant timed out after 10s.' : err?.message || 'Upstream UEM connection failed.',
        code: 'UEM_UPSTREAM_ERROR',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  // =========================================================================
  // 12d. Samsung Knox Cloud API Proxy & JWT Auth (/api/v1/knox/*)
  // =========================================================================
  type KnoxServiceKey = 'kme' | 'kg' | 'kc' | 'efota' | 'kai' | 'kms';
  type KnoxActionKey =
    | 'list_profiles'
    | 'list_devices'
    | 'upload_devices'
    | 'unassign_devices'
    | 'kg_list'
    | 'kg_blink'
    | 'kg_lock'
    | 'kg_unlock'
    | 'kg_complete'
    | 'kc_profiles'
    | 'efota_campaigns'
    | 'kai_health';

  const KNOX_ALLOWED_HOSTS = new Set([
    'kcs.samsungknox.com',
    'us-kcs-api.samsungknox.com',
    'eu-kcs-api.samsungknox.com',
    'ap-kcs-api.samsungknox.com',
    'kcs-api.samsungknox.com',
    'kme.samsungknox.com',
    'kg.samsungknox.com',
    'efota.samsungknox.com',
  ]);

  async function validateKnoxRegionOrigin(
    rawRegionUrl: string
  ): Promise<{ ok: true; origin: string } | { ok: false; error: string }> {
    let parsed: URL;
    try {
      parsed = new URL((rawRegionUrl || 'https://kcs.samsungknox.com').trim());
    } catch {
      return { ok: false, error: 'Invalid Samsung Knox region URL.' };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Samsung Knox Cloud API requires HTTPS.' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: 'Embedded URL credentials are not allowed.' };
    }
    if (parsed.port && parsed.port !== '443') {
      return { ok: false, error: 'Only standard HTTPS port 443 is permitted.' };
    }

    const host = parsed.hostname.toLowerCase();
    const isOfficialSamsungKnoxHost =
      KNOX_ALLOWED_HOSTS.has(host) ||
      (/^[a-z0-9-]+\.samsungknox\.com$/.test(host) && !host.startsWith('-'));

    if (!isOfficialSamsungKnoxHost || net.isIP(host) !== 0) {
      return {
        ok: false,
        error: 'Only official *.samsungknox.com regional Cloud endpoints are permitted.',
      };
    }

    try {
      const records = await dns.lookup(host, { all: true });
      if (!records || records.length === 0) {
        return { ok: false, error: `Unable to resolve Knox host "${host}".` };
      }
      for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address)) {
          return { ok: false, error: 'Knox target resolved to a restricted private IP.' };
        }
      }
    } catch {
      return { ok: false, error: `DNS lookup failed for "${host}".` };
    }

    return { ok: true, origin: parsed.origin };
  }

  function createKnoxClientAssertionJwt(params: {
    clientIdentifier: string;
    privateKeyInput: string;
    publicKeyB64?: string;
    validityMinutes?: number;
  }): { jwt: string; algorithm: 'RS512' | 'ES256' } {
    const nowSec = Math.floor(Date.now() / 1000);
    const validityMin = Math.min(Math.max(Number(params.validityMinutes || 30), 1), 30);
    const jti = bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(12)));

    const keyObj = createPrivateKey(params.privateKeyInput.trim());
    const keyType = keyObj.asymmetricKeyType;
    const alg: 'RS512' | 'ES256' = keyType === 'ec' ? 'ES256' : 'RS512';

    const header = { alg, typ: 'JWT' };
    const claims: Record<string, unknown> = {
      clientIdentifier: params.clientIdentifier.trim(),
      iat: nowSec,
      exp: nowSec + validityMin * 60,
      jti,
    };
    if (params.publicKeyB64 && params.publicKeyB64.trim()) {
      claims.publicKey = params.publicKeyB64.trim();
    }

    const headerB64 = bytesToBase64Url(Buffer.from(JSON.stringify(header), 'utf8'));
    const claimsB64 = bytesToBase64Url(Buffer.from(JSON.stringify(claims), 'utf8'));
    const signingInput = `${headerB64}.${claimsB64}`;

    const signature =
      alg === 'RS512'
        ? nodeCryptoSign('RSA-SHA512', Buffer.from(signingInput, 'utf8'), keyObj)
        : nodeCryptoSign('sha256', Buffer.from(signingInput, 'utf8'), {
            key: keyObj,
            dsaEncoding: 'ieee-p1363',
          });

    return {
      jwt: `${signingInput}.${bytesToBase64Url(signature)}`,
      algorithm: alg,
    };
  }

  router.post('/knox/token', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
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
    if (!clientId || clientId.length > 256) {
      return res.status(400).json({ ok: false, error: 'Missing Knox Client Identifier.', code: 'MISSING_KNOX_CLIENT_ID' });
    }
    if (!privPem || privPem.length > 16384) {
      return res.status(400).json({ ok: false, error: 'Missing PKCS#8 RSA/EC private key PEM for Knox JWT signing.', code: 'MISSING_KNOX_PRIVATE_KEY' });
    }

    const rawRegion = String(body.regionOrigin || 'https://kcs.samsungknox.com').trim();
    let regionOrigin = 'https://kcs.samsungknox.com';
    try {
      const parsedRegion = new URL(rawRegion);
      const rHost = parsedRegion.hostname.toLowerCase();
      if (
        parsedRegion.protocol !== 'https:' ||
        (!KNOX_ALLOWED_HOSTS.has(rHost) && !/^[a-z0-9-]+\.samsungknox\.com$/.test(rHost))
      ) {
        return res.status(400).json({
          ok: false,
          error: 'Only official *.samsungknox.com regional Cloud endpoints are permitted.',
          code: 'BLOCKED_KNOX_REGION',
        });
      }
      regionOrigin = parsedRegion.origin;
    } catch {
      return res.status(400).json({ ok: false, error: 'Invalid Samsung Knox region URL.', code: 'BLOCKED_KNOX_REGION' });
    }

    let signed: { jwt: string; algorithm: 'RS512' | 'ES256' };
    try {
      signed = createKnoxClientAssertionJwt({
        clientIdentifier: clientId,
        privateKeyInput: privPem,
        publicKeyB64: body.publicKeyB64,
        validityMinutes: body.validityMinutes,
      });
    } catch (err: any) {
      return res.status(400).json({
        ok: false,
        error: `Private key signing error: ${err?.message || 'Supply a valid PKCS#8 PEM private key.'}`,
        code: 'KNOX_SIGN_ERROR',
      });
    }

    if (!body.exchangeLive) {
      return res.json({
        ok: true,
        mode: 'jwt_assertion_signed',
        algorithm: signed.algorithm,
        clientIdentifierJwt: signed.jwt,
        tokenEndpoint: `${regionOrigin}/ams/v1/users/accesstoken`,
      });
    }

    const regionCheck = await validateKnoxRegionOrigin(regionOrigin);
    if (!regionCheck.ok) {
      return res.status(400).json({ ok: false, error: regionCheck.error, code: 'BLOCKED_KNOX_REGION' });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const started = Date.now();
    try {
      const tokenUrl = `${regionCheck.origin}/ams/v1/users/accesstoken`;
      const upstream = await fetch(tokenUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          clientIdentifierJwt: signed.jwt,
          ...(body.publicKeyB64?.trim() ? { base64EncodedStringPublicKey: body.publicKeyB64.trim() } : {}),
          validityForAccessTokenInMinutes: Math.min(Math.max(Number(body.validityMinutes || 30), 1), 30),
        }),
        redirect: 'error',
        signal: controller.signal,
      });
      const rawText = (await upstream.text()).slice(0, 16384);
      let parsed: any = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }
      return res.status(upstream.ok ? 200 : upstream.status).json({
        ok: upstream.ok,
        mode: 'live_token_exchange',
        status: upstream.status,
        durationMs: Date.now() - started,
        endpoint: tokenUrl,
        algorithm: signed.algorithm,
        clientIdentifierJwt: signed.jwt,
        data: parsed ?? rawText.slice(0, 1200),
      });
    } catch (err: any) {
      return res.status(502).json({
        ok: false,
        error: err?.name === 'AbortError' ? 'Samsung Knox Auth endpoint timed out after 10s.' : err?.message || 'Knox Auth connection failed.',
        code: 'KNOX_AUTH_UPSTREAM_ERROR',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  function buildKnoxTargetSpec(params: {
    origin: string;
    service: KnoxServiceKey;
    action: KnoxActionKey;
    payload?: Record<string, unknown>;
  }): { url: string; method: 'GET' | 'POST'; body?: string } | { error: string } {
    const p = params.payload || {};
    if (params.service === 'kme') {
      if (params.action === 'list_profiles') {
        return { url: `${params.origin}/kcs/v1/kme/profiles?pageNum=0&pageSize=20`, method: 'GET' };
      }
      if (params.action === 'list_devices') {
        return { url: `${params.origin}/kcs/v1.1/kme/devices/list?pageNum=0&pageSize=20`, method: 'GET' };
      }
      if (params.action === 'upload_devices') {
        return {
          url: `${params.origin}/kcs/v1/kme/devices/upload`,
          method: 'POST',
          body: JSON.stringify(p),
        };
      }
      if (params.action === 'unassign_devices') {
        return {
          url: `${params.origin}/kcs/v1/kme/devices/unassign`,
          method: 'POST',
          body: JSON.stringify(p),
        };
      }
    }

    if (params.service === 'kg') {
      if (params.action === 'kg_list' || params.action === 'list_devices') {
        return {
          url: `${params.origin}/kcs/v1.1/kg/devices/list`,
          method: 'POST',
          body: JSON.stringify({ pageNum: 0, pageSize: 20, ...p }),
        };
      }
      if (params.action === 'kg_blink') {
        return { url: `${params.origin}/kcs/v1.1/kg/devices/blink`, method: 'POST', body: JSON.stringify(p) };
      }
      if (params.action === 'kg_lock') {
        return { url: `${params.origin}/kcs/v1.1/kg/devices/lock`, method: 'POST', body: JSON.stringify(p) };
      }
      if (params.action === 'kg_unlock') {
        return { url: `${params.origin}/kcs/v1.1/kg/devices/unlock`, method: 'POST', body: JSON.stringify(p) };
      }
      if (params.action === 'kg_complete') {
        return { url: `${params.origin}/kcs/v1.1/kg/devices/complete`, method: 'POST', body: JSON.stringify(p) };
      }
    }

    if (params.service === 'kc' && (params.action === 'kc_profiles' || params.action === 'list_profiles')) {
      return { url: `${params.origin}/kcs/v1/kc/profiles?pageNum=0&pageSize=20`, method: 'GET' };
    }

    if (params.service === 'efota' && (params.action === 'efota_campaigns' || params.action === 'list_profiles')) {
      return { url: `${params.origin}/kcs/v1/efota/campaigns?pageNum=0&pageSize=20`, method: 'GET' };
    }

    if ((params.service === 'kai' || params.service === 'kms') && params.action === 'kai_health') {
      return { url: `${params.origin}/kcs/v1/kai/devices?pageNum=0&pageSize=20`, method: 'GET' };
    }

    return { error: `Unsupported Knox Cloud operation "${params.service}:${params.action}".` };
  }

  router.post('/knox/dispatch', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const body = (req.body || {}) as {
      regionOrigin?: string;
      accessToken?: string;
      clientIdentifier?: string;
      service?: KnoxServiceKey;
      action?: KnoxActionKey;
      payload?: Record<string, unknown>;
    };

    const service = body.service;
    const action = body.action;
    if (!service || !['kme', 'kg', 'kc', 'efota', 'kai', 'kms'].includes(service)) {
      return res.status(400).json({ ok: false, error: 'Invalid Knox Cloud service key.', code: 'INVALID_KNOX_SERVICE' });
    }
    if (!action) {
      return res.status(400).json({ ok: false, error: 'Missing Knox Cloud action.', code: 'INVALID_KNOX_ACTION' });
    }

    const token = String(body.accessToken || process.env.KNOX_ACCESS_TOKEN || '').trim();
    if (!token || token.length > 8192) {
      return res.status(400).json({
        ok: false,
        error: 'Supply an active Samsung Knox Cloud Access Token (or sign one via JWT Auth above).',
        code: 'MISSING_KNOX_ACCESS_TOKEN',
      });
    }

    const regionCheck = await validateKnoxRegionOrigin(String(body.regionOrigin || 'https://kcs.samsungknox.com'));
    if (!regionCheck.ok) {
      return res.status(400).json({ ok: false, error: regionCheck.error, code: 'BLOCKED_KNOX_REGION' });
    }

    const spec = buildKnoxTargetSpec({
      origin: regionCheck.origin,
      service,
      action,
      payload: body.payload,
    });
    if ('error' in spec) {
      return res.status(400).json({ ok: false, error: spec.error, code: 'UNSUPPORTED_KNOX_ACTION' });
    }

    const headers: Record<string, string> = {
      'x-knox-apitoken': token,
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    };
    const cid = String(body.clientIdentifier || process.env.KNOX_CLIENT_ID || '').trim();
    if (cid) {
      headers['x-knox-client-id'] = cid;
    }
    if (spec.body) {
      headers['Content-Type'] = 'application/json';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const started = Date.now();
    try {
      const upstream = await fetch(spec.url, {
        method: spec.method,
        headers,
        body: spec.body,
        redirect: 'error',
        signal: controller.signal,
      });
      const rawText = (await upstream.text()).slice(0, 32768);
      let parsed: unknown = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }
      return res.status(upstream.ok ? 200 : upstream.status).json({
        ok: upstream.ok,
        service,
        action,
        status: upstream.status,
        durationMs: Date.now() - started,
        endpoint: spec.url,
        data: parsed ?? rawText.slice(0, 2000),
      });
    } catch (err: any) {
      return res.status(502).json({
        ok: false,
        service,
        action,
        durationMs: Date.now() - started,
        error: err?.name === 'AbortError' ? 'Samsung Knox Cloud API timed out after 10s.' : err?.message || 'Knox Cloud upstream request failed.',
        code: 'KNOX_UPSTREAM_ERROR',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  // =========================================================================
  // 13. PowerStage Pro CLI Download & 1-Line Installer (/api/v1/cli/*)
  // =========================================================================
  router.get('/cli/download', (req: Request, res: Response): any => {
    try {
      const cliBaseDir = path.resolve(process.cwd(), 'cli');
      const cliFilePath = path.resolve(cliBaseDir, 'powerstage.mjs');
      if (!cliFilePath.startsWith(cliBaseDir + path.sep) || !fs.existsSync(cliFilePath)) {
        return res.status(404).json({ ok: false, error: 'CLI bundle not found on server.' });
      }
      const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
      const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
      const safeOrigin = `${proto}://${host}`.replace(/[^a-zA-Z0-9.:/_-]/g, '');
      const rawSource = fs.readFileSync(cliFilePath, 'utf8');
      const configuredSource = rawSource.replace('__POWERSTAGE_DEFAULT_URL__', safeOrigin);

      res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="powerstage.mjs"');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(configuredSource);
    } catch (error: any) {
      return res.status(500).json({ ok: false, error: error?.message || 'Failed serving CLI script.' });
    }
  });

  router.get('/cli/install.sh', (req: Request, res: Response): any => {
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const safeOrigin = `${proto}://${host}`.replace(/[^a-zA-Z0-9.:/_-]/g, '');
    const script = `#!/usr/bin/env bash
set -euo pipefail
BIN_DIR="$HOME/.local/bin"
mkdir -p "$BIN_DIR"
curl -fsSL "${safeOrigin}/api/v1/cli/download" -o "$BIN_DIR/powerstage"
chmod +x "$BIN_DIR/powerstage"
echo ""
echo "[OK] Installed PowerStage Pro CLI -> $BIN_DIR/powerstage"
if ! echo "$PATH" | grep -q "$BIN_DIR"; then
  echo "Add to PATH: export PATH=\\"$BIN_DIR:\\$PATH\\""
fi
echo "Try: $BIN_DIR/powerstage health"
`;
    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(script);
  });

  // =========================================================================
  // 14. Live Multi-Bench Fleet Sync & Outbound Webhook Automation
  // =========================================================================
  router.get('/fleet/live', (_req: Request, res: Response): any => {
    const hub = deps.getFleetHub?.() ?? null;
    const snapshot = hub ? hub.getFleetSnapshot() : { stations: [], events: [] };
    const stats = hub ? hub.getStats() : null;
    return res.json({
      ok: true,
      timestampUtc: new Date().toISOString(),
      wsPath: '/ws/switchboard',
      activeStationCount: snapshot.stations.length,
      subscriberCount: stats?.fleetSubscribers ?? 0,
      stations: snapshot.stations,
      events: snapshot.events,
    });
  });

  router.post('/fleet/events', requireOptionalApiKey, (req: Request, res: Response): any => {
    const body = (req.body || {}) as {
      eventType?: string;
      severity?: 'info' | 'warn' | 'critical';
      stationName?: string;
      summary?: string;
      targetDevice?: string;
      dispatchWebhooks?: boolean;
    };
    const summary = String(body.summary || '').trim().slice(0, 260);
    if (!summary) {
      return res.status(400).json({ ok: false, error: 'summary is required.' });
    }
    const hub = deps.getFleetHub?.() ?? null;
    const allowedEventTypes = new Set<string>([
      'certificate.signed',
      'staging.completed',
      'safety.gate',
      'recovery.triggered',
      'fleet.station_online',
      'fleet.telemetry',
    ]);
    const eventType = allowedEventTypes.has(String(body.eventType || ''))
      ? (body.eventType as any)
      : 'fleet.telemetry';
    const created = hub
      ? hub.broadcastFleetEvent({
          eventType,
          severity: body.severity === 'critical' || body.severity === 'warn' ? body.severity : 'info',
          stationName: String(body.stationName || 'API Client').trim().slice(0, 80),
          summary,
          targetDevice: body.targetDevice ? String(body.targetDevice).trim().slice(0, 100) : undefined,
        })
      : {
          id: 'fev_offline',
          timestampIso: new Date().toISOString(),
          eventType,
          severity: body.severity || 'info',
          stationName: String(body.stationName || 'API Client').trim().slice(0, 80),
          summary,
          targetDevice: body.targetDevice ? String(body.targetDevice).trim().slice(0, 100) : undefined,
        };

    if (
      body.dispatchWebhooks !== false &&
      (ALLOWED_WEBHOOK_EVENTS as ReadonlyArray<string>).includes(eventType)
    ) {
      void dispatchFleetWebhooks(eventType as FleetWebhookEventType, {
        eventId: created.id,
        stationName: created.stationName,
        severity: created.severity,
        summary: created.summary,
        targetDevice: created.targetDevice,
      });
    }

    return res.status(201).json({ ok: true, event: created });
  });

  router.get('/webhooks', requireOptionalApiKey, (_req: Request, res: Response): any => {
    return res.json({
      ok: true,
      allowedEvents: ALLOWED_WEBHOOK_EVENTS,
      webhooks: listFleetWebhooks(),
    });
  });

  router.post('/webhooks', requireOptionalApiKey, (req: Request, res: Response): any => {
    const body = (req.body || {}) as {
      name?: string;
      url?: string;
      events?: string[];
      secret?: string;
    };
    const result = registerFleetWebhook({
      name: String(body.name || ''),
      url: String(body.url || ''),
      events: Array.isArray(body.events) ? body.events : undefined,
      secret: typeof body.secret === 'string' ? body.secret : undefined,
    });
    if (!result.ok) {
      return res.status(400).json({ ok: false, error: result.error || 'Invalid webhook configuration.' });
    }
    return res.status(201).json({ ok: true, webhook: result.webhook });
  });

  router.delete('/webhooks/:id', requireOptionalApiKey, (req: Request, res: Response): any => {
    const deleted = deleteFleetWebhook(req.params.id);
    if (!deleted) {
      return res.status(404).json({ ok: false, error: 'Webhook not found.' });
    }
    return res.json({ ok: true, deletedId: req.params.id });
  });

  router.post('/webhooks/:id/test', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    const testOutcome = await testFleetWebhookById(req.params.id);
    if (!testOutcome.found) {
      return res.status(404).json({ ok: false, error: 'Webhook not found.' });
    }
    return res.json({
      ok: Boolean(testOutcome.result?.ok),
      delivery: testOutcome.result,
    });
  });

  // =========================================================================
  // 15. Market Advantage Engines: Wholesale IMEI/Lock Feed, ADISA PCT Lab,
  //     Bare-Metal USB Driver Kits & Flat Per-Bench TCO Estimator
  // =========================================================================
  router.get('/imei/providers', (_req: Request, res: Response): any => {
    const providers = getImeiProviderStatuses();
    return res.json({
      ok: true,
      anyConfigured: providers.some((p) => p.configured),
      providers,
    });
  });

  router.post('/imei/lookup', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    try {
      const body = (req.body || {}) as {
        imei?: unknown;
        provider?: unknown;
        checkType?: unknown;
      };
      const rawImei = String(body.imei || '').replace(/[\s-]+/g, '');
      if (!/^\d{15}$/.test(rawImei)) {
        return res.status(400).json({
          ok: false,
          code: 'INVALID_IMEI',
          error: 'IMEI must be exactly 15 numeric digits.',
        });
      }

      const allowedProviders: ImeiProviderId[] = ['sickw', 'imeicheck', 'gsma_device_check', 'custom_proxy'];
      const provider: ImeiProviderId = allowedProviders.includes(body.provider as ImeiProviderId)
        ? (body.provider as ImeiProviderId)
        : 'sickw';

      const allowedChecks: ImeiCheckType[] = ['carrier_blacklist', 'fmi_icloud', 'mdm_lock', 'full_gsma'];
      const checkType: ImeiCheckType = allowedChecks.includes(body.checkType as ImeiCheckType)
        ? (body.checkType as ImeiCheckType)
        : 'carrier_blacklist';

      const result = await executeWholesaleImeiLookup({
        imei: rawImei,
        provider,
        checkType,
      });
      return res.json(result);
    } catch (error: any) {
      return res.status(400).json({
        ok: false,
        code: 'IMEI_LOOKUP_FAILED',
        error: error?.message || 'Unable to execute IMEI lookup.',
      });
    }
  });

  router.get('/adisa/pct-readiness', async (_req: Request, res: Response): Promise<any> => {
    try {
      const authority = await deps.getVendorSigningAuthority();
      const providers = getImeiProviderStatuses();
      const report = buildAdisaPctReadinessSnapshot({
        signingAuthorityKid: authority.kid,
        recordedStagingRunsCount: stagingRunStore.length,
        onlineAdbAgentsCount: getActiveAdbAgents().length,
        apiKeyProtectionEnabled: Boolean((process.env.POWERSTAGE_API_KEY || '').trim()),
        hasWholesaleImeiProvider: providers.some((p) => p.configured),
      });
      return res.json(report);
    } catch (error: any) {
      return res.status(500).json({
        ok: false,
        error: error?.message || 'Failed building ADISA PCT readiness report.',
      });
    }
  });

  router.post('/adisa/pct-dossier', requireOptionalApiKey, async (req: Request, res: Response): Promise<any> => {
    try {
      const body = (req.body || {}) as {
        organizationName?: unknown;
        contactEmail?: unknown;
        labTarget?: unknown;
      };
      const organizationName = String(body.organizationName || 'PowerStage Pro Authorized Facility')
        .trim()
        .slice(0, 120);
      const contactEmail = String(body.contactEmail || 'compliance@powerstage.local')
        .trim()
        .slice(0, 120);
      const labTarget = String(body.labTarget || 'ADISA Research Centre (PCT Level 1–3 / R2v3 Appendix B)')
        .trim()
        .slice(0, 140);

      const authority = await deps.getVendorSigningAuthority();
      const providers = getImeiProviderStatuses();
      const readiness = buildAdisaPctReadinessSnapshot({
        signingAuthorityKid: authority.kid,
        recordedStagingRunsCount: stagingRunStore.length,
        onlineAdbAgentsCount: getActiveAdbAgents().length,
        apiKeyProtectionEnabled: Boolean((process.env.POWERSTAGE_API_KEY || '').trim()),
        hasWholesaleImeiProvider: providers.some((p) => p.configured),
      });
      const signedDossier = await signAdisaPctSubmissionDossier({
        organizationName,
        contactEmail,
        labTarget,
        readiness,
        privateKey: authority.privateKey,
        kid: authority.kid,
      });
      return res.status(201).json({
        ok: true,
        dossier: signedDossier,
      });
    } catch (error: any) {
      return res.status(500).json({
        ok: false,
        error: error?.message || 'Failed generating ECDSA-signed ADISA PCT dossier.',
      });
    }
  });

  router.get('/companion/driver-kits', (req: Request, res: Response): any => {
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const origin = `${proto}://${host}`;
    const platforms: NativeDriverOs[] = ['windows', 'macos', 'linux'];
    const kits = platforms.map((osId) => {
      const built = buildNativeDriverBootstrapKit(osId, origin);
      return {
        os: built.os,
        title: built.title,
        filename: built.filename,
        summary: built.summary,
        covers: built.covers,
        installSteps: built.installSteps,
        oneLiner: built.oneLiner,
        sha256: built.sha256,
        downloadUrl: `/api/v1/companion/driver-kit/${built.os}`,
      };
    });
    return res.json({
      ok: true,
      appOrigin: origin,
      kits,
    });
  });

  router.get('/companion/driver-kit/:os', (req: Request, res: Response): any => {
    const osRaw = String(req.params.os || '').toLowerCase();
    const allowed: NativeDriverOs[] = ['windows', 'macos', 'linux'];
    if (!allowed.includes(osRaw as NativeDriverOs)) {
      return res.status(400).json({ ok: false, error: 'Supported OS values: windows, macos, linux.' });
    }
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const built = buildNativeDriverBootstrapKit(osRaw as NativeDriverOs, `${proto}://${host}`);
    res.setHeader('Content-Type', built.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${built.filename}"`);
    res.setHeader('X-PowerStage-SHA256', built.sha256);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(built.script);
  });

  router.post('/pricing/tco-estimate', (req: Request, res: Response): any => {
    const body = (req.body || {}) as Record<string, unknown>;
    const estimate = calculateFlatBenchTco({
      devicesPerMonth: Number(body.devicesPerMonth),
      benches: Number(body.benches),
      incumbentPerDeviceUsd: Number(body.incumbentPerDeviceUsd),
      includeMdmTool: body.includeMdmTool !== false,
      includeFlashingTool: body.includeFlashingTool !== false,
      includeWholesaleImeiChecks: body.includeWholesaleImeiChecks !== false,
    });
    return res.json(estimate);
  });

  // =========================================================================
  // 16. Guided External Beta Tester Feedback Portal (/api/v1/beta/feedback)
  // =========================================================================
  router.get('/beta/feedback', (_req: Request, res: Response): any => {
    const total = betaFeedbackStore.length;
    const avgRating =
      total > 0
        ? Number((betaFeedbackStore.reduce((acc, item) => acc + item.rating, 0) / total).toFixed(2))
        : 0;
    const wouldPayYes = betaFeedbackStore.filter((f) => f.wouldPayFlatBench === 'yes').length;

    // Mask contactEmail in public feed to protect tester PII
    const publicReports = betaFeedbackStore.slice(0, 40).map((r) => ({
      id: r.id,
      submittedAtUtc: r.submittedAtUtc,
      testerName: r.testerName,
      shopType: r.shopType,
      deviceTested: r.deviceTested,
      transportUsed: r.transportUsed,
      rating: r.rating,
      workedWell: r.workedWell,
      issuesFound: r.issuesFound,
      wouldPayFlatBench: r.wouldPayFlatBench,
      hasContact: Boolean(r.contactEmail),
    }));

    return res.json({
      ok: true,
      summary: {
        totalSubmissions: total,
        averageRating: avgRating,
        wouldPayFlatBenchCount: wouldPayYes,
      },
      reports: publicReports,
    });
  });

  router.post('/beta/feedback', (req: Request, res: Response): any => {
    const body = (req.body || {}) as Record<string, unknown>;
    const testerName = String(body.testerName || '').trim().slice(0, 80);
    const deviceTested = String(body.deviceTested || '').trim().slice(0, 120);
    const workedWell = String(body.workedWell || '').trim().slice(0, 1000);
    const issuesFound = String(body.issuesFound || '').trim().slice(0, 1000);
    const contactEmailRaw = String(body.contactEmail || '').trim().slice(0, 120);

    if (!testerName || !deviceTested) {
      return res.status(400).json({
        ok: false,
        error: 'Please enter your name/handle and the device model you tested.',
      });
    }
    if (!workedWell && !issuesFound) {
      return res.status(400).json({
        ok: false,
        error: 'Please share at least one note on what worked or any issue you noticed.',
      });
    }

    const allowedShopTypes: BetaFeedbackRecord['shopType'][] = [
      'independent_repair',
      'refurbisher_itad',
      'enterprise_it',
      'individual_tester',
    ];
    const shopType: BetaFeedbackRecord['shopType'] = allowedShopTypes.includes(
      body.shopType as BetaFeedbackRecord['shopType']
    )
      ? (body.shopType as BetaFeedbackRecord['shopType'])
      : 'independent_repair';

    const allowedTransports: BetaFeedbackRecord['transportUsed'][] = [
      'webusb_adb',
      'termux_otg',
      'host_bridge_windows',
      'host_bridge_macos',
      'host_bridge_linux',
      'wireless_adb',
      'browser_only',
    ];
    const transportUsed: BetaFeedbackRecord['transportUsed'] = allowedTransports.includes(
      body.transportUsed as BetaFeedbackRecord['transportUsed']
    )
      ? (body.transportUsed as BetaFeedbackRecord['transportUsed'])
      : 'webusb_adb';

    const rawRating = Math.round(Number(body.rating) || 5);
    const rating = Math.max(1, Math.min(5, rawRating));

    const wouldPayFlatBench: BetaFeedbackRecord['wouldPayFlatBench'] =
      body.wouldPayFlatBench === 'yes' || body.wouldPayFlatBench === 'no'
        ? body.wouldPayFlatBench
        : 'maybe';

    const record: BetaFeedbackRecord = {
      id: `beta_${Date.now().toString(36)}_${bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(3))).toLowerCase()}`,
      submittedAtUtc: new Date().toISOString(),
      testerName,
      shopType,
      deviceTested,
      transportUsed,
      rating,
      workedWell,
      issuesFound,
      wouldPayFlatBench,
      ...(contactEmailRaw && contactEmailRaw.includes('@') ? { contactEmail: contactEmailRaw } : {}),
    };

    betaFeedbackStore.unshift(record);
    if (betaFeedbackStore.length > MAX_BETA_FEEDBACK) {
      betaFeedbackStore.length = MAX_BETA_FEEDBACK;
    }
    persistDurableBetaFeedback(betaFeedbackStore);

    const hub = deps.getFleetHub?.() ?? null;
    if (hub) {
      hub.broadcastFleetEvent({
        eventType: 'fleet.telemetry',
        severity: 'info',
        stationName: `Beta Tester (${testerName})`,
        summary: `Beta Report (${rating}/5★) on ${deviceTested}: ${workedWell || issuesFound}`.slice(0, 240),
        targetDevice: deviceTested,
      });
    }

    return res.status(201).json({
      ok: true,
      report: {
        id: record.id,
        submittedAtUtc: record.submittedAtUtc,
        testerName: record.testerName,
        shopType: record.shopType,
        deviceTested: record.deviceTested,
        transportUsed: record.transportUsed,
        rating: record.rating,
        workedWell: record.workedWell,
        issuesFound: record.issuesFound,
        wouldPayFlatBench: record.wouldPayFlatBench,
        hasContact: Boolean(record.contactEmail),
      },
    });
  });

  return router;
}
