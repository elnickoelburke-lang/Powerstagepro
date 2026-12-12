/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Stage 2, 3 & 6 Automated Verification Suite:
 * - Hardware safety command classification (safe / elevated / destructive)
 * - Real-device failure recovery playbook matching
 * - Durable operational audit schema & confinement checks
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyHardwareCommand,
  diagnoseHardwareFailure,
} from '../src/utils/hardwareSafetyGuard';
import {
  registerDestructiveGateHandler,
  registerSafetyAuditRecorder,
  reportHardwareFailure,
  requestHardwareSafetyApproval,
  subscribeHardwareFailure,
} from '../src/utils/globalHardwareSafetyBus';

test('Hardware Safety Guard classifies destructive firmware/erase/wipe commands for mandatory confirmation', () => {
  const destructiveSamples = [
    'fastboot flash boot boot.img',
    'fastboot erase userdata',
    'fastboot -w',
    'fastboot flashing unlock',
    'fastboot oem lock',
    'adb reboot edl',
    'dd if=/tmp/image.bin of=/dev/block/by-name/boot',
    'mkfs.ext4 /dev/block/sda1',
    'rm -rf /data/local/tmp',
    'pm uninstall com.example.app',
    'recovery --wipe_data',
  ];

  for (const cmd of destructiveSamples) {
    const res = classifyHardwareCommand(cmd, 'adb');
    assert.equal(res.riskLevel, 'destructive', `Expected destructive for "${cmd}"`);
    assert.equal(res.requiresConfirmation, true, `Expected confirmation required for "${cmd}"`);
    assert.ok(res.preflightChecks.length > 0, `Expected preflight checks for "${cmd}"`);
  }
});

test('Hardware Safety Guard classifies elevated staging vs safe read-only commands accurately', () => {
  const elevated = classifyHardwareCommand('pm install -r app.apk', 'adb');
  assert.equal(elevated.riskLevel, 'elevated');
  assert.equal(elevated.requiresConfirmation, false);

  const safe1 = classifyHardwareCommand('adb devices -l', 'host');
  assert.equal(safe1.riskLevel, 'safe');
  assert.equal(safe1.requiresConfirmation, false);

  const safe2 = classifyHardwareCommand('getprop ro.product.model', 'adb');
  assert.equal(safe2.riskLevel, 'safe');
  assert.equal(safe2.requiresConfirmation, false);
});

test('Device Failure Recovery Playbooks match every critical workshop failure signature', () => {
  const cases: Array<[string, string]> = [
    ['error: device unauthorized', 'ADB_UNAUTHORIZED'],
    ['error: device offline', 'ADB_OFFLINE_OR_TRANSPORT_DROP'],
    ['error: no devices/emulators found', 'NO_DEVICE_DETECTED'],
    ["FAILED (remote: 'Flashing is not allowed in Lock State')", 'BOOTLOADER_LOCKED'],
    ['FAILED: slot unbootable / bootloop', 'SLOT_UNBOOTABLE'],
    ['SecurityError: Access denied / unable to claim interface', 'USB_INTERFACE_BUSY'],
    ['Failed to fetch http://127.0.0.1:8765 (ECONNREFUSED)', 'HOST_BRIDGE_OFFLINE'],
    ['usbmuxd Lockdown PasswordProtected', 'APPLE_LOCKDOWN_TRUST'],
    ['Device stuck in Qualcomm QDLoader 9008', 'LOW_LEVEL_DOWNLOAD_MODE'],
  ];

  for (const [errText, expectedClass] of cases) {
    const playbook = diagnoseHardwareFailure(errText);
    assert.equal(playbook.matched, true, `Expected match for "${errText}"`);
    assert.equal(playbook.errorClass, expectedClass);
    assert.ok(playbook.recoverySteps.length >= 2, `Expected recovery steps for ${expectedClass}`);
    assert.ok(playbook.safeRecoveryCommands.length >= 1, `Expected safe recovery commands for ${expectedClass}`);
  }

  const fallback = diagnoseHardwareFailure('mystery xyz error');
  assert.equal(fallback.matched, false);
  assert.equal(fallback.errorClass, 'GENERAL_HARDWARE_RECOVERY');
  assert.ok(fallback.recoverySteps.length >= 3);
});

test('Global Hardware Safety Bus fails closed without confirmation handler and audits confirm/abort decisions', async () => {
  // Read-only command passes immediately with no gate handler
  const safeRes = await requestHardwareSafetyApproval('adb devices -l', 'adb', 'UnitTest');
  assert.equal(safeRes.approved, true);

  // Destructive command MUST fail closed when no UI confirmation handler is mounted
  const blockedNoHandler = await requestHardwareSafetyApproval('fastboot flash boot boot.img', 'fastboot', 'UnitTest');
  assert.equal(blockedNoHandler.approved, false);

  const audited: Array<{ action: string; outcome: string }> = [];
  const unsubAudit = registerSafetyAuditRecorder((entry) => {
    audited.push({ action: entry.action, outcome: entry.outcome });
  });
  const unsubGateDeny = registerDestructiveGateHandler(async () => false);
  try {
    const denied = await requestHardwareSafetyApproval('fastboot erase userdata', 'fastboot', 'UnitTest');
    assert.equal(denied.approved, false);
    assert.equal(audited.length, 1);
    assert.equal(audited[0].outcome, 'blocked');
  } finally {
    unsubGateDeny();
  }

  const unsubGateAllow = registerDestructiveGateHandler(async () => true);
  try {
    const allowed = await requestHardwareSafetyApproval('fastboot erase userdata', 'fastboot', 'UnitTest');
    assert.equal(allowed.approved, true);
    assert.equal(audited.length, 2);
    assert.equal(audited[1].outcome, 'success');
  } finally {
    unsubGateAllow();
    unsubAudit();
  }

  // Failure recovery broadcast delivers structured playbook to subscribers
  let receivedClass = '';
  const unsubFail = subscribeHardwareFailure((ev) => {
    receivedClass = ev.playbook.errorClass;
  });
  try {
    reportHardwareFailure("FAILED (remote: 'Flashing is not allowed in Lock State')", 'fastboot flash boot boot.img', 'UnitTest');
    assert.equal(receivedClass, 'BOOTLOADER_LOCKED');
  } finally {
    unsubFail();
  }
});
