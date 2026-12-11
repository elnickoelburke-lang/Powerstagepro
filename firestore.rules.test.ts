/**
 * Payload-First Security Rules & Dirty Dozen Boundary Verification Runner
 * Validates firestore.rules coverage and payload/rule invariants against all 12 adversarial cases.
 */

import fs from 'node:fs';
import assert from 'node:assert';
import {
  sanitizeMasterLedgerPayload,
  sanitizeLmsProgressPayload,
  sanitizePostureAuditPayload,
  sanitizeSavedSqlQueryPayload,
  sanitizeArchiveManifestPayload,
  sanitizeWorkspaceRecordPayload,
  sanitizeFleetBatchPayload,
  sanitizeFleetDevicePayload,
  sanitizeUemBlueprintPayload,
  sanitizeTeamMemberPayload,
  sanitizeOrgGovernancePayload,
  sanitizeEmailList,
  sanitizeDomainList,
  sanitizeAmapiEnterprisePayload,
  sanitizeMdmActivationCodePayload,
  sanitizeStagingPlaybookPayload,
  buildFleetInventoryCsv,
} from './src/services/firestoreSyncService';

const rulesSource = fs.readFileSync('./firestore.rules', 'utf8');
const blueprint = JSON.parse(fs.readFileSync('./firebase-blueprint.json', 'utf8'));

// 1. Structural Rule Integrity & Eight-Pillar Assertions
assert(rulesSource.includes("rules_version = '2';"), 'Must declare rules_version = 2');
assert(
  rulesSource.includes('match /{document=**} {\n      allow read, write: if false;\n    }'),
  'Must open with default-deny catch-all'
);
assert(
  rulesSource.includes('request.auth.token.email_verified == true'),
  'Must enforce verified email tokens'
);

for (const colPath of Object.keys(blueprint.firestore)) {
  const colName = colPath.split('/')[1];
  assert(
    rulesSource.includes(`match /${colName}/{`),
    `Missing match block in firestore.rules for blueprint collection: ${colName}`
  );
}

// Ensure allow list never delegates without resource.data owner check
assert(
  rulesSource.includes('allow list: if isSignedIn() && resource.data.ownerUid == request.auth.uid;'),
  'Owner-scoped collections must enforce ownerUid on allow list'
);
assert(rulesSource.includes('allow list: if false;') && rulesSource.includes('match /users/{userId}'), 'Users PII collection must disallow list scraping');

// 2. Dirty Dozen Boundary & Sanitization Verification
// Dirty Dozen #6: Poisoned ID normalization
const ledgerPoisonedId = sanitizeMasterLedgerPayload('uid_1', {
  id: '../evil/../../../admin',
  caseNumber: 'CASE-1',
  imei: '123456789012345',
  deviceModel: 'Pixel 9',
  extractionFile: 'ev.bin',
  extractionType: 'Logical',
  expectedSha256: 'a'.repeat(64),
  expectedMd5: 'b'.repeat(32),
  expectedBytes: 1024,
  recordedAtIso: '2026-11-15T00:00:00Z',
  source: 'examiner_enrolled',
  operator: 'Examiner',
});
assert(ledgerPoisonedId && /^[a-zA-Z0-9_\-]+$/.test(ledgerPoisonedId.id), 'Must neutralize path-traversal doc ID');

// Dirty Dozen #9: Invalid SHA-256 rejection
const ledgerBadSha = sanitizeMasterLedgerPayload('uid_1', {
  id: 'rec_bad',
  caseNumber: 'CASE-1',
  imei: '',
  deviceModel: 'Pixel 9',
  extractionFile: 'ev.bin',
  extractionType: 'Logical',
  expectedSha256: 'not-a-valid-sha256',
  expectedMd5: '',
  expectedBytes: 100,
  recordedAtIso: '2026-11-15T00:00:00Z',
  source: 'examiner_enrolled',
  operator: 'Examiner',
});
assert(ledgerBadSha === null, 'Must reject malformed SHA-256 before writing to Firestore');

// Dirty Dozen #10: Array & string exhaustion clamping on LMS
const lmsExhaust = sanitizeLmsProgressPayload('uid_1', {
  learnerName: 'X'.repeat(300),
  learnerRole: 'Engineer',
  badgeId: 'BADGE-1',
  completedLessons: Array.from({ length: 150 }, (_, i) => `lesson_${i}`),
  quizScores: {},
  notesByLesson: {},
});
assert(lmsExhaust.completedLessons.length === 100, 'Must cap completedLessons array at 100 entries');
assert(lmsExhaust.learnerName.length <= 80, 'Must clamp learnerName length to <= 80');

// Dirty Dozen #12: Out-of-range overallScore clamping & SHA-256 rejection on Posture Audit
const auditClamped = sanitizePostureAuditPayload('uid_1', 'audit_1', {
  auditedAtIso: '2026-11-15T00:00:00Z',
  deviceModel: 'Galaxy S24',
  executionMode: 'LIVE_USB_SILICON',
  overallScore: 9999,
  categoryStatus: { overlay: 'PASS', usb_physical: 'PASS', zero_click: 'PASS' },
  findings: [],
  remediationScript: '',
  reportSha256: 'c'.repeat(64),
});
assert(auditClamped && auditClamped.overallScore === 100, 'Must clamp overallScore to [0, 100]');

// Saved SQL Queries & Archive Manifests & Workspace Compliance Records guards
const badSql = sanitizeSavedSqlQueryPayload('uid_1', {
  id: 'q1',
  name: 'Empty Query',
  sql: '   ',
  databaseFile: 'mmssms.db',
  createdAtIso: '2026-11-15T00:00:00Z',
});
assert(badSql === null, 'Must reject empty SQL queries');

const validSql = sanitizeSavedSqlQueryPayload('uid_1', {
  id: '../../dirty_sql',
  name: 'SMS Dump',
  sql: 'SELECT * FROM sms LIMIT 50;',
  databaseFile: 'mmssms.db',
  createdAtIso: '2026-11-15T00:00:00Z',
});
assert(validSql && /^[a-zA-Z0-9_\-]+$/.test(validSql.id), 'Must sanitize saved SQL doc ID');

const badManifestSha = sanitizeArchiveManifestPayload('uid_1', {
  id: 'm1',
  caseNumber: 'CASE-9',
  fileName: 'rule702.pdf',
  mimeType: 'application/pdf',
  plaintextSha256: 'short-sha',
  plaintextBytes: 1200,
  ciphertextBytes: 1400,
  kdf: 'PBKDF2-SHA256+HKDF-SHA256',
  aad: 'CASE-9',
  createdAtUtc: '2026-11-15T00:00:00Z',
});
assert(badManifestSha === null, 'Must reject malformed SHA-256 on archive manifests');

const badWorkspaceSha = sanitizeWorkspaceRecordPayload('uid_1', {
  id: 'w1',
  recordType: 'outreach_receipt',
  title: 'Outreach Test',
  referenceId: 'MSG-1',
  digestSha256: 'invalid',
  summary: 'Summary',
  recordedAtIso: '2026-11-15T00:00:00Z',
});
assert(badWorkspaceSha === null, 'Must reject malformed digestSha256 on workspace compliance records');

// Dirty Dozen #3, #4, #7, #8 rule invariants
assert(rulesSource.includes('incoming().uid == existing().uid'), 'Users UID must be immutable');
assert(rulesSource.includes('incoming().expectedSha256 == existing().expectedSha256'), 'Ledger SHA-256 must be immutable');
assert(rulesSource.includes('incoming().createdAt == request.time'), 'Create timestamp must match request.time');
assert(rulesSource.includes('incoming().updatedAt == request.time'), 'Update timestamp must match request.time');
assert(rulesSource.includes('isValidSavedSqlQuery(incoming())'), 'Rules must validate saved_sql_queries');
assert(rulesSource.includes('isValidEncryptedArchiveManifest(incoming())'), 'Rules must validate encrypted_archive_manifests');
assert(rulesSource.includes('isValidWorkspaceComplianceRecord(incoming())'), 'Rules must validate workspace_records');
assert(rulesSource.includes('isValidFleetBatch(incoming())'), 'Rules must validate fleet_batches');
assert(rulesSource.includes('isValidFleetDeviceRecord(incoming())'), 'Rules must validate fleet_devices');
assert(rulesSource.includes("existing().status != 'archived'"), 'Archived batches must enforce terminal state lock');
assert(rulesSource.includes("existing().status != 'verified'"), 'Verified devices must enforce terminal state lock');
assert(
  rulesSource.includes('exists(/databases/$(database)/documents/fleet_batches/$(incoming().batchId))'),
  'Fleet device creation must verify parent batch existence when batchId is provided'
);

// Dirty Dozen #13-#16: Fleet Batch, Fleet Device & CSV Formula Injection guards
const badFleetBatch = sanitizeFleetBatchPayload('uid_1', {
  id: 'b1',
  batchCode: '   ',
  siteName: 'Bench A',
  oemProfileId: 'zebra-tc56',
  oemProfileName: 'Zebra TC56',
  targetCount: 50,
  stagingMethod: 'six_tap_qr',
  status: 'active',
  notes: '',
});
assert(badFleetBatch === null, 'Must reject empty batchCode');

const clampedBatch = sanitizeFleetBatchPayload('uid_1', {
  id: '../evil_batch',
  batchCode: 'LOT-2026-A1',
  siteName: 'Bench A',
  oemProfileId: 'zebra-tc56',
  oemProfileName: 'Zebra TC56',
  targetCount: 999999999,
  stagingMethod: 'six_tap_qr',
  status: 'active',
  notes: 'N'.repeat(600),
});
assert(clampedBatch && /^[a-zA-Z0-9_\-]+$/.test(clampedBatch.id), 'Must sanitize poisoned fleet batch ID');
assert(clampedBatch && clampedBatch.targetCount === 100000, 'Must cap targetCount at 100000');
assert(clampedBatch && clampedBatch.notes.length === 400, 'Must clamp batch notes to 400 chars');

const sanitizedDevice = sanitizeFleetDevicePayload('uid_1', {
  id: '../bad_dev',
  batchId: 'batch_01',
  batchCode: 'LOT-2026-A1',
  serialNumber: 'ZBR-TC56-0091',
  imei: '352910001234567',
  deviceModel: 'Zebra TC56',
  manufacturer: 'Zebra',
  oemProfileId: 'zebra-tc56',
  androidVersion: '13',
  stagingMethod: 'six_tap_qr',
  status: 'staged',
  technician: 'Bench Tech',
  receiptId: 'run_123',
  receiptSha256: 'not-a-sha256',
  notes: '=cmd|"/C calc"!A0',
  stagedAtIso: '2026-11-22T00:00:00Z',
});
assert(sanitizedDevice && /^[a-zA-Z0-9_\-]+$/.test(sanitizedDevice.id), 'Must sanitize fleet device ID');
assert(sanitizedDevice && sanitizedDevice.receiptSha256 === '', 'Must strip malformed optional receiptSha256');

const csvOutput = buildFleetInventoryCsv([sanitizedDevice!]);
assert(csvOutput.includes(`"'=cmd|""/C calc""!A0"`), 'CSV export must neutralize formula injection');

// Dirty Dozen #17-#20: UEM Blueprints rules, array bounds & version monotonicity
assert(rulesSource.includes('isValidUemBlueprintRecord(incoming())'), 'Rules must validate uem_blueprints');
assert(rulesSource.includes('incoming().version == existing().version + 1'), 'UEM blueprint updates must enforce version increment');
assert(rulesSource.includes('data.freestyleSteps.size() <= 30'), 'UEM blueprint must cap freestyleSteps at 30');
assert(rulesSource.includes('data.canaryStages.size() <= 10'), 'UEM blueprint must cap canaryStages at 10');

const badBp = sanitizeUemBlueprintPayload('uid_1', {
  id: 'bp_1',
  name: '   ',
  fleetGroup: 'Warehouse',
  oemConfigVendor: 'zebra',
  status: 'draft',
  version: 1,
  blueprint: {},
  freestyleSteps: [],
  canaryStages: [],
  updatedBy: 'Tech',
});
assert(badBp === null, 'Must reject empty UEM blueprint name');

const clampedBp = sanitizeUemBlueprintPayload('uid_1', {
  id: '../evil_bp',
  name: 'Prod Blueprint',
  fleetGroup: 'Warehouse-West',
  oemConfigVendor: 'zebra',
  status: 'published',
  version: 99999,
  blueprint: { kioskMode: 'single_app' },
  freestyleSteps: Array.from({ length: 45 }, (_, i) => ({ id: `s_${i}` })),
  canaryStages: Array.from({ length: 20 }, (_, i) => ({ id: `c_${i}` })),
  updatedBy: 'Lead Engineer',
});
assert(clampedBp && /^[a-zA-Z0-9_\-]+$/.test(clampedBp.id), 'Must sanitize poisoned UEM blueprint ID');
assert(clampedBp && clampedBp.version === 1000, 'Must cap blueprint version at 1000');
assert(clampedBp && clampedBp.freestyleSteps.length === 30, 'Must bound freestyleSteps to 30 items');
assert(clampedBp && clampedBp.canaryStages.length === 10, 'Must bound canaryStages to 10 items');

// Dirty Dozen #21-#28: Enterprise Team RBAC, Org Governance, Shared Workspace & Immutable Retention
assert(rulesSource.includes('match /team_members/{memberEmail}'), 'Rules must protect team_members collection');
assert(rulesSource.includes('match /org_settings/{settingId}'), 'Rules must protect org_settings collection');
assert(rulesSource.includes('isValidTeamMemberRecord(incoming())'), 'Rules must validate team_members payloads');
assert(rulesSource.includes('isValidOrgGovernanceConfig(incoming())'), 'Rules must validate org_settings payloads');
assert(rulesSource.includes('isImmutableRetentionActive()'), 'Rules must enforce immutable compliance retention toggle');
assert(rulesSource.includes('canAuthorBlueprints()'), 'Rules must gate UEM blueprint authoring by role');
assert(rulesSource.includes('isAllowedByOrgPolicy()'), 'Rules must enforce organization email domain allowlist');
assert(rulesSource.includes('isSharedReader('), 'Rules must support bounded sharedWithEmails collaboration');
assert(rulesSource.includes('authEmail() in resource.data.adminReaders'), 'Delegated admins must list team_members via adminReaders without get() in list');

const badMember = sanitizeTeamMemberPayload({
  email: 'not-an-email',
  displayName: 'Invalid',
  role: 'admin',
  status: 'active',
  workspaceId: 'ws_1',
  addedBy: 'elnickoelburke@gmail.com',
  adminReaders: [],
});
assert(badMember === null, 'Must reject malformed email keys in team_members');

const validMember = sanitizeTeamMemberPayload({
  email: '  Tech.Lead@Enterprise.COM ',
  displayName: 'A'.repeat(200),
  role: 'fleet_engineer',
  status: 'active',
  workspaceId: '../bad/ws',
  addedBy: 'elnickoelburke@gmail.com',
  adminReaders: Array.from({ length: 30 }, (_, i) => `admin${i}@enterprise.com`),
});
assert(validMember && validMember.email === 'tech.lead@enterprise.com', 'Must normalize team member email to lowercase');
assert(validMember && validMember.displayName.length === 100, 'Must clamp team member displayName to 100 chars');
assert(validMember && validMember.adminReaders.length === 15, 'Must cap adminReaders array at 15 emails');
assert(validMember && /^[a-zA-Z0-9_\-]+$/.test(validMember.workspaceId), 'Must sanitize workspaceId');

const clampedGov = sanitizeOrgGovernancePayload({
  organizationName: 'O'.repeat(180),
  allowedDomains: [
    '@CompanyA.com',
    'companya.com',
    'bad domain',
    ...Array.from({ length: 15 }, (_, i) => `corp${i}.example.org`),
  ],
  enforceImmutableReceipts: true,
  sharedWorkspaceEnabled: true,
  defaultNewMemberRole: 'auditor',
  updatedBy: 'elnickoelburke@gmail.com',
});
assert(clampedGov.id === 'governance', 'Org governance document id must be locked to governance');
assert(clampedGov.organizationName.length === 100, 'Must clamp organizationName to 100 chars');
assert(clampedGov.allowedDomains.length === 10, 'Must cap allowedDomains at 10 entries');
assert(clampedGov.allowedDomains[0] === 'companya.com', 'Must strip leading @ and deduplicate domains');

const boundedShared = sanitizeEmailList(
  Array.from({ length: 40 }, (_, i) => `user${i}@corp.com`),
  25
);
assert(boundedShared.length === 25, 'Must cap sharedWithEmails at 25 entries');

const cleanedDomains = sanitizeDomainList(['@Acme.io', 'invalid', 'partner.co.uk'], 10);
assert(cleanedDomains.length === 2 && cleanedDomains[0] === 'acme.io', 'Must filter invalid domains');

// Dirty Dozen #29-#32: AMAPI Enterprises & MDM Activation Codes rules & sanitizers
assert(rulesSource.includes('isValidAmapiEnterpriseRecord(incoming())'), 'Rules must validate amapi_enterprises payloads');
assert(rulesSource.includes('isValidMdmActivationCodeDoc(incoming())'), 'Rules must validate mdm_activation_codes payloads');
assert(rulesSource.includes("existing().status != 'revoked'"), 'Revoked MDM activation codes must enforce terminal state lock');

const badEnterprise = sanitizeAmapiEnterprisePayload('uid_1', {
  id: 'ent_bad',
  enterpriseName: 'invalid/enterprise/path',
  displayName: 'Bad Corp',
  projectId: 'proj-1',
  primaryPolicyId: 'default',
  policies: [],
  customDpcTag: '',
  customDpcPackage: '',
});
assert(badEnterprise === null, 'Must reject malformed AMAPI enterprise resource path');

const clampedEnterprise = sanitizeAmapiEnterprisePayload('uid_1', {
  id: '../evil_ent',
  enterpriseName: 'enterprises/LC01234567',
  displayName: 'E'.repeat(160),
  projectId: 'powerstage-emm',
  primaryPolicyId: 'kiosk_strict',
  policies: Array.from({ length: 35 }, (_, i) => ({
    policyId: `pol_${i}`,
    label: `Policy ${i}`,
    mode: 'FULLY_MANAGED',
    policyJson: { kioskCustomLauncherEnabled: true },
    updatedAtIso: '2026-12-02T00:00:00Z',
  })),
  customDpcTag: 'afw#myfleet',
  customDpcPackage: 'com.powerstage.dpc',
});
assert(clampedEnterprise && /^[a-zA-Z0-9_\-]+$/.test(clampedEnterprise.id), 'Must sanitize AMAPI enterprise doc ID');
assert(clampedEnterprise && clampedEnterprise.displayName.length === 120, 'Must clamp AMAPI displayName to 120 chars');
assert(clampedEnterprise && clampedEnterprise.policies.length === 25, 'Must cap AMAPI policies at 25');

const badActivation = sanitizeMdmActivationCodePayload('uid_1', {
  id: 'act_bad',
  activationCode: '   ',
  afwCode: 'afw#setup',
  platform: 'android_amapi',
  label: 'Empty',
  siteOrFleet: 'SYD',
  enterpriseName: 'enterprises/LC01234567',
  policyName: 'default',
  dpcPackage: '',
  dpcComponent: '',
  downloadUrl: '',
  signatureChecksum: '',
  enrollmentServerUrl: '',
  groupId: '',
  wifiSsid: '',
  targetSerialOrImei: '',
  maxUses: 10,
  usedCount: 0,
  status: 'active',
  createdAtIso: '2026-12-02T00:00:00Z',
  expiresAtIso: '2026-12-05T00:00:00Z',
  createdBy: 'Admin',
  signatureHex: '',
  customPresettings: {},
  deployments: [],
});
assert(badActivation === null, 'Must reject blank MDM activationCode');

const clampedActivation = sanitizeMdmActivationCodePayload('uid_1', {
  id: '../../evil_act',
  activationCode: 'PS-AMAPI-9X4Q-8821',
  afwCode: 'afw#setup',
  platform: 'android_amapi',
  label: 'A'.repeat(160),
  siteOrFleet: 'SYD-01',
  enterpriseName: 'enterprises/LC01234567',
  policyName: 'enterprises/LC01234567/policies/kiosk',
  dpcPackage: 'com.google.android.apps.work.clouddpc',
  dpcComponent: 'com.google.android.apps.work.clouddpc/.receivers.CloudDeviceAdminReceiver',
  downloadUrl: 'https://play.google.com/managed/downloadManagingApp?identifier=setup',
  signatureChecksum: 'I5YvS0O5hXY46mb01BlRjq4oJJGs2kuUcHvVkAPEXlg',
  enrollmentServerUrl: 'https://androidmanagement.googleapis.com/v1',
  groupId: 'PROD',
  wifiSsid: 'Depot5G',
  targetSerialOrImei: '',
  maxUses: 50000,
  usedCount: 0,
  status: 'active',
  createdAtIso: '2026-12-02T00:00:00Z',
  expiresAtIso: '2026-12-05T00:00:00Z',
  createdBy: 'Admin',
  signatureHex: 'abc123',
  customPresettings: { skipSetupWizard: true },
  deployments: Array.from({ length: 60 }, (_, i) => ({
    id: `dep_${i}`,
    deployedAtIso: '2026-12-02T00:00:00Z',
    channel: 'qr_nfc_bench',
    target: 'DEPOT',
    ok: true,
    summary: 'Deployed',
  })),
});
assert(clampedActivation && /^[a-zA-Z0-9_\-]+$/.test(clampedActivation.id), 'Must sanitize MDM activation doc ID');
assert(clampedActivation && clampedActivation.maxUses === 10000, 'Must cap maxUses at 10000');
assert(clampedActivation && clampedActivation.deployments.length === 40, 'Must cap deployments history at 40 entries');

// Dirty Dozen #33-#36: Multi-Step Staging Playbooks rules & step array caps
assert(rulesSource.includes('isValidStagingPlaybook(incoming())'), 'Rules must validate staging_playbooks payloads');
assert(rulesSource.includes('data.steps.size() <= 20'), 'Staging playbooks must cap steps array at 20');

const badPlaybook = sanitizeStagingPlaybookPayload('uid_1', {
  id: 'pb_empty',
  name: '   ',
  description: 'Empty name',
  targetPlatform: 'android',
  category: 'warehouse_staging',
  steps: [{ id: 's1', label: 'Ping', plane: 'adb', command: 'echo ok', stopOnError: true }],
  createdBy: 'Tech',
  updatedAtIso: '2026-12-02T00:00:00Z',
});
assert(badPlaybook === null, 'Must reject blank playbook name');

const clampedPlaybook = sanitizeStagingPlaybookPayload('uid_1', {
  id: '../evil_pb',
  name: 'P'.repeat(180),
  description: 'D'.repeat(500),
  targetPlatform: 'android',
  category: 'warehouse_staging',
  steps: Array.from({ length: 32 }, (_, i) => ({
    id: `step_${i}`,
    label: `Step ${i}`,
    plane: 'adb' as const,
    command: `echo step_${i}`,
    stopOnError: true,
  })),
  createdBy: 'Tech',
  updatedAtIso: '2026-12-02T00:00:00Z',
});
assert(clampedPlaybook && /^[a-zA-Z0-9_\-]+$/.test(clampedPlaybook.id), 'Must sanitize poisoned playbook ID');
assert(clampedPlaybook && clampedPlaybook.name.length === 100, 'Must clamp playbook name to 100 chars');
assert(clampedPlaybook && clampedPlaybook.description.length === 300, 'Must clamp playbook description to 300 chars');
assert(clampedPlaybook && clampedPlaybook.steps.length === 20, 'Must cap playbook steps at 20');

console.log('ALL_FIRESTORE_RULES_AND_SANITIZER_TESTS_PASSED');
