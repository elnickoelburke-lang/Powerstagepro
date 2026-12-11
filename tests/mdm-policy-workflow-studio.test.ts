/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unit tests for Authorized Enterprise MDM Policy & Enrollment Workflow Engine.
 */

import assert from 'node:assert/strict';
import {
  MDM_PRESET_SUMMARIES,
  buildAndroidManagementPolicyJson,
  buildAndroidProvisioningQrPayload,
  buildAppleMobileConfigXml,
  buildWorkflowRunbookMarkdown,
  createDefaultConfigFromPreset,
  validateMdmPolicyWorkflow,
} from '../src/utils/mdmPolicyWorkflowEngine';
import { ALL_WORKSPACE_TOOLS, findToolEntry } from '../src/constants/workspaceCatalog';

// 1. All 4 presets instantiate cleanly and pass baseline validation without blocking errors
for (const preset of MDM_PRESET_SUMMARIES) {
  const cfg = createDefaultConfigFromPreset(preset.id);
  const findings = validateMdmPolicyWorkflow(cfg);
  const errors = findings.filter((f) => f.severity === 'error');
  assert.equal(
    errors.length,
    0,
    `Preset ${preset.id} should have zero blocking validation errors, found: ${errors.map((e) => e.title).join('; ')}`
  );
  assert.ok(cfg.workflowSteps.length >= 5, `Preset ${preset.id} should define ordered workflow steps`);
}

// 2. Android Management API JSON policy structure
{
  const corp = createDefaultConfigFromPreset('corp_fully_managed');
  const amapi = buildAndroidManagementPolicyJson(corp) as Record<string, any>;
  assert.ok(amapi.name.includes('policies/corp_fully_managed_v1'));
  assert.equal(amapi.passwordRequirements.passwordMinimumLength, 8);
  assert.equal(amapi.usbFileTransferDisabled, true);
  assert.deepEqual(amapi.frpAdminIds, ['mdm-admins@acme.example']);
  assert.ok(Array.isArray(amapi.applications) && amapi.applications.length === 2);
  assert.ok(amapi.openNetworkConfiguration?.NetworkConfigurations?.length === 1);
}

// 3. Android COPE mode emits scoped passwordPolicies instead of device-wide passwordRequirements
{
  const cope = createDefaultConfigFromPreset('field_cope');
  const amapi = buildAndroidManagementPolicyJson(cope) as Record<string, any>;
  assert.ok(Array.isArray(amapi.passwordPolicies));
  assert.equal(amapi.passwordPolicies[0].passwordScope, 'SCOPE_PROFILE');
  assert.equal(amapi.passwordRequirements, undefined);
}

// 4. Android 6-Tap QR payload validity
{
  const kiosk = createDefaultConfigFromPreset('warehouse_kiosk');
  const qr = buildAndroidProvisioningQrPayload(kiosk) as Record<string, any>;
  assert.equal(
    qr['android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME'],
    'com.google.android.apps.work.clouddpc/.receivers.CloudDeviceAdminReceiver'
  );
  assert.equal(qr['android.app.extra.PROVISIONING_WIFI_SSID'], 'Depot-Scanners-5G');
  assert.equal(qr['android.app.extra.PROVISIONING_WIFI_HIDDEN'], true);
  assert.equal(
    qr['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'].policy_id,
    'warehouse_kiosk_v1'
  );
}

// 5. Apple Supervised .mobileconfig XML generation and XML special-char escaping
{
  const apple = createDefaultConfigFromPreset('apple_supervised_fleet');
  apple.organizationName = 'Acme & Co <IT>';
  const xml = buildAppleMobileConfigXml(apple);
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('<string>Acme &amp; Co &lt;IT&gt;</string>'));
  assert.ok(xml.includes('<string>com.apple.wifi.managed</string>'));
  assert.ok(xml.includes('<string>com.apple.mobiledevice.passwordpolicy</string>'));
  assert.ok(xml.includes('<string>com.apple.applicationaccess</string>'));
  assert.ok(xml.includes('<key>PayloadRemovalDisallowed</key>'));
}

// 6. Readiness validator catches broken configurations deterministically
{
  const broken = createDefaultConfigFromPreset('warehouse_kiosk');
  broken.organizationName = '';
  broken.wifiPassword = '123'; // too short for WPA-PSK
  broken.managedApps = []; // missing KIOSK app
  broken.workflowSteps = broken.workflowSteps.map((s) => ({ ...s, enabled: false }));
  const findings = validateMdmPolicyWorkflow(broken);
  const errorIds = new Set(findings.filter((f) => f.severity === 'error').map((f) => f.id));
  assert.ok(errorIds.has('id_org_missing'));
  assert.ok(errorIds.has('net_pass_short'));
  assert.ok(errorIds.has('app_kiosk_missing'));
  assert.ok(errorIds.has('wf_empty'));
}

// 7. Markdown Runbook export & catalog registration
{
  const corp = createDefaultConfigFromPreset('corp_fully_managed');
  const md = buildWorkflowRunbookMarkdown(corp);
  assert.ok(md.includes('READY FOR DEPLOYMENT'));
  assert.ok(md.includes('1. Verify Device Ownership'));
  const entry = findToolEntry('mdm-studio');
  assert.ok(entry && entry.groupId === 'fleet');
  assert.ok(ALL_WORKSPACE_TOOLS.some((t) => t.id === 'mdm-studio'));
}

console.log('PASS: All Authorized MDM Policy & Enrollment Workflow Studio tests passed.');
