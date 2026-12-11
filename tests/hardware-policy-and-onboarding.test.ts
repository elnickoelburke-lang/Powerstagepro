/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Hardware Policy Guard & First-Run Onboarding Test Suite
 */

import assert from 'node:assert/strict';
import {
  detectPermissionsPolicySupport,
  formatHardwarePolicyError,
  isEmbeddedIframeContext,
  isPermissionsPolicyError,
  requestBluetoothDeviceSafe,
  requestHidDevicesSafe,
  requestSerialPortSafe,
  requestUsbDeviceSafe,
} from '../src/utils/hardwarePolicyGuard';
import {
  generateHostBridgeNodeScript,
  generateTermuxFindAndRunOneLiner,
} from '../src/utils/dualPlaneCommandBus';
import { parseGoogleCloudApiError } from '../src/utils/googleZeroTouchApi';
import {
  formatMtpClaimBlockedMessage,
  isUsbInterfaceClaimBlockedError,
} from '../src/utils/universalUsbConnector';
import {
  formatSerialOpenError,
  openSerialPortWithFallback,
} from '../src/utils/webSerialManager';

function makeDomException(name: string, message: string): Error {
  const err = new Error(message);
  err.name = name;
  return err;
}

async function runSuite() {
  // 1. Permissions-Policy error classification
  assert.equal(
    isPermissionsPolicyError(
      makeDomException(
        'SecurityError',
        'Failed to execute \'requestDevice\' on \'USB\': Access to the feature "usb" is disallowed by permissions policy.'
      )
    ),
    true
  );
  assert.equal(
    isPermissionsPolicyError(
      new Error('Disallowed by permissions policy for feature serial.')
    ),
    true
  );
  assert.equal(
    isPermissionsPolicyError(makeDomException('NotAllowedError', 'Permission denied')),
    false
  );
  assert.equal(
    isPermissionsPolicyError(makeDomException('NotFoundError', 'No device selected.')),
    false
  );

  // 2. Normalized multi-API error formatting
  const usbPolicyMsg = formatHardwarePolicyError(
    makeDomException('SecurityError', 'Access to the feature "usb" is disallowed by permissions policy.'),
    'WebUSB'
  );
  assert.ok(usbPolicyMsg.includes('Permissions-Policy'), 'WebUSB SecurityError must explain Permissions-Policy');
  assert.ok(usbPolicyMsg.includes('standalone Chrome/Edge tab'), 'WebUSB SecurityError must mention standalone tab');

  const micPolicyMsg = formatHardwarePolicyError(
    makeDomException('SecurityError', 'Disallowed by permissions policy'),
    'Microphone'
  );
  assert.ok(micPolicyMsg.includes('Microphone access is blocked'), 'Microphone SecurityError must tailor message');

  const micDeniedMsg = formatHardwarePolicyError(
    makeDomException('NotAllowedError', 'Permission denied'),
    'Microphone'
  );
  assert.ok(micDeniedMsg.includes('Decode .WAV'), 'Microphone denial must point user to Decode .WAV fallback');

  const camDeniedMsg = formatHardwarePolicyError(
    makeDomException('NotAllowedError', 'Permission denied'),
    'Camera'
  );
  assert.ok(camDeniedMsg.includes('Camera permission was denied'), 'Camera denial must be explicit');

  const serialNotFoundMsg = formatHardwarePolicyError(
    makeDomException('NotFoundError', 'No port selected by the user.'),
    'WebSerial'
  );
  assert.equal(serialNotFoundMsg, 'No WebSerial device was selected in the browser picker.');

  // 3. Safe WebUSB / WebSerial / WebHID / WebBluetooth request wrappers
  await assert.rejects(
    () => requestUsbDeviceSafe(undefined, { filters: [] }),
    /WebUSB is unavailable/
  );
  await assert.rejects(
    () =>
      requestUsbDeviceSafe(
        {
          requestDevice: async () => {
            throw makeDomException(
              'SecurityError',
              'Failed to execute \'requestDevice\' on \'USB\': Access to the feature "usb" is disallowed by permissions policy.'
            );
          },
        },
        { filters: [] }
      ),
    /Permissions-Policy/
  );
  const mockUsbDev = { vendorId: 0x18d1, productId: 0x4ee7 };
  assert.equal(
    await requestUsbDeviceSafe(
      { requestDevice: async () => mockUsbDev },
      { filters: [] }
    ),
    mockUsbDev
  );

  await assert.rejects(
    () =>
      requestSerialPortSafe({
        requestPort: async () => {
          throw makeDomException('SecurityError', 'Access to feature serial disallowed by permissions policy');
        },
      }),
    /Permissions-Policy/
  );
  const mockSerialPort = { readable: true };
  assert.equal(
    await requestSerialPortSafe({ requestPort: async () => mockSerialPort }),
    mockSerialPort
  );

  await assert.rejects(
    () =>
      requestHidDevicesSafe({
        requestDevice: async () => {
          throw makeDomException('NotAllowedError', 'Permission denied');
        },
      }),
    /WebHID permission was denied/
  );
  const mockHidList = [{ vendorId: 0x05ac, productId: 0x12a8 }];
  assert.deepEqual(
    await requestHidDevicesSafe({ requestDevice: async () => mockHidList }),
    mockHidList
  );

  await assert.rejects(
    () =>
      requestBluetoothDeviceSafe(
        {
          requestDevice: async () => {
            throw makeDomException('NotFoundError', 'User cancelled the requestDevice() chooser.');
          },
        },
        { acceptAllDevices: true }
      ),
    /No WebBluetooth device was selected/
  );
  const mockBtDev = { id: 'ble-1', name: 'PowerStage Sensor' };
  assert.equal(
    await requestBluetoothDeviceSafe(
      { requestDevice: async () => mockBtDev },
      { acceptAllDevices: true }
    ),
    mockBtDev
  );

  // 4. Node fallback & simulated iframe permissions-policy detection
  assert.equal(isEmbeddedIframeContext(), false);
  const nodeSnapshot = detectPermissionsPolicySupport();
  assert.equal(nodeSnapshot.isEmbedded, false);
  assert.equal(nodeSnapshot.standaloneUrl, '');

  const prevWindow = (globalThis as any).window;
  const prevDocument = (globalThis as any).document;
  const prevNavigator = (globalThis as any).navigator;
  try {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        self: { id: 'iframe' },
        top: { id: 'host' },
        location: { href: 'https://powerstage.example.com/console' },
      },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: {
        permissionsPolicy: {
          allowsFeature: (feature: string) => feature === 'microphone',
        },
      },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        usb: {},
        serial: {},
        hid: {},
        bluetooth: {},
        mediaDevices: { getUserMedia: async () => ({}) },
      },
    });

    const iframeSnap = detectPermissionsPolicySupport();
    assert.equal(iframeSnap.isEmbedded, true);
    assert.equal(iframeSnap.standaloneUrl, 'https://powerstage.example.com/console');
    assert.equal(iframeSnap.usbAllowed, false);
    assert.equal(iframeSnap.serialAllowed, false);
    assert.equal(iframeSnap.hidAllowed, false);
    assert.equal(iframeSnap.cameraAllowed, false);
    assert.equal(iframeSnap.microphoneAllowed, true);
    assert.deepEqual(iframeSnap.restrictedApis, ['WebUSB', 'WebSerial', 'WebHID', 'Camera']);
  } finally {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: prevWindow,
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: prevDocument,
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: prevNavigator,
    });
  }

  // 5. Onboarding bridge script & Termux 1-liner invariants
  const token = 'ps-test-token-1234';
  const termuxCmd = generateTermuxFindAndRunOneLiner(token);
  assert.ok(termuxCmd.includes(token), 'Termux 1-liner must embed host bridge token');
  assert.ok(termuxCmd.includes('--self-adb'), 'Termux 1-liner must enable --self-adb');
  assert.ok(termuxCmd.includes('powerstage-host-bridge'), 'Termux 1-liner must locate powerstage-host-bridge');

  const hostScript = generateHostBridgeNodeScript(token, 8765);
  assert.ok(hostScript.includes(token), 'Generated Host Bridge script must include bearer token');
  assert.ok(hostScript.includes('8765'), 'Generated Host Bridge script must include port 8765');

  // 6. Zero-Touch 403 Cloud Console URL parser + MTP claim lock + WebSerial fallback open
  const rawZte403 =
    'Android Device Provisioning Partner API has not been used in project 790843639188 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/androiddeviceprovisioning.googleapis.com/overview?project=790843639188 then retry.';
  const parsedZte = parseGoogleCloudApiError(rawZte403, 403, 'operator@example.com');
  assert.equal(parsedZte.isApiDisabled, true);
  assert.equal(parsedZte.projectId, '790843639188');
  assert.equal(
    parsedZte.activationUrl,
    'https://console.developers.google.com/apis/api/androiddeviceprovisioning.googleapis.com/overview?project=790843639188'
  );
  assert.ok(parsedZte.summary.includes('790843639188'));
  assert.ok(!parsedZte.summary.includes('gen-lang-client-0998131988'));

  assert.equal(
    isUsbInterfaceClaimBlockedError(
      makeDomException('SecurityError', "Failed to execute 'claimInterface' on 'USBDevice': Unable to claim interface.")
    ),
    true
  );
  const mtpBlockedMsg = formatMtpClaimBlockedMessage(0, 'Galaxy S25');
  assert.ok(mtpBlockedMsg.includes('AOA Accessory Mode'));
  assert.ok(mtpBlockedMsg.includes(':8765'));

  let openCalls = 0;
  const fallbackPort = {
    readable: null,
    writable: null,
    open: async (opts: Record<string, unknown>) => {
      openCalls += 1;
      if (opts.bufferSize) {
        throw makeDomException('NetworkError', "Failed to execute 'open' on 'SerialPort': Failed to open serial port.");
      }
    },
    close: async () => {},
  };
  const usedBaud = await openSerialPortWithFallback(fallbackPort, 115200);
  assert.equal(usedBaud, 115200);
  assert.equal(openCalls, 2);

  const serialErrMsg = formatSerialOpenError(
    makeDomException('NetworkError', "Failed to execute 'open' on 'SerialPort': Failed to open serial port."),
    { usbVendorId: 0x04e8, usbProductId: 0x6860 }
  );
  assert.ok(serialErrMsg.includes('0x04E8:0x6860'));
  assert.ok(serialErrMsg.includes(':8765'));

  console.log('PASS: All Hardware Policy Guard, Multi-API Picker Fallback, Permissions-Policy Detection, and Onboarding Helper tests passed.');
}

runSuite().catch((err) => {
  console.error('FAIL: Hardware policy & onboarding test suite failed:', err);
  process.exit(1);
});
