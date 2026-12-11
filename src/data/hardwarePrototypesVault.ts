/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface SavedHardwarePrototype {
  id: string;
  prototypeNumber: string;
  title: string;
  estimatedCost: string;
  targetHardware: string;
  plainSummary: string;
  capabilities: string[];
  bomParts: { part: string; qty: string; notes: string }[];
  firmwareFilename: string;
  firmwareLanguage: string;
  firmwareCode: string;
}

export const SAVED_HARDWARE_PROTOTYPES: SavedHardwarePrototype[] = [
  {
    id: 'proto_1_smart_usb_cable',
    prototypeNumber: 'Prototype #1',
    title: 'Smart Composite USB Cable Adapter (ESP32-S3 / Raspberry Pi Pico)',
    estimatedCost: '$6 – $10 USD',
    targetHardware: 'ESP32-S3-USB-OTG or Raspberry Pi Pico W (RP2040) + TinyUSB',
    plainSummary:
      'A tiny thumb-sized USB-C adapter that plugs into any factory-reset phone and pretends to be a USB Keyboard + USB Flash Drive + Serial Port + Wi-Fi Bridge all at the exact same time—allowing zero-ADB keystroke staging while wirelessly reporting back to PowerStage.',
    capabilities: [
      'Acts as a trusted USB HID Keyboard on locked Welcome screens (runs 6-Tap / afw#testdpc / Wi-Fi entry automatically)',
      'Simultaneously exposes a tiny read-only Mass Storage / MTP drive holding TestDPC or PowerStage Agent APK offline',
      'Connects to your bench Wi-Fi and opens a WebSocket connection back to the PowerStage Switchboard',
      'Switches cleanly out of the way or passes serial telemetry once Android USB Debugging comes online',
    ],
    bomParts: [
      { part: 'ESP32-S3-DevKitC-1 or Seeed XIAO ESP32S3', qty: '1', notes: 'Built-in native USB-OTG + 2.4 GHz Wi-Fi' },
      { part: 'USB-C Male-to-Male OTG Adapter / Short Cable', qty: '1', notes: 'Connects ESP32-S3 USB port directly to target phone' },
      { part: '3D-Printed Bench Dongle Shell + Tactile Trigger Button', qty: '1', notes: 'Optional physical "Stage Now" button' },
    ],
    firmwareFilename: 'powerstage_smart_cable_esp32s3.ino',
    firmwareLanguage: 'cpp',
    firmwareCode: `/**
 * PowerStage Pro — Saved Hardware Prototype #1 (For Future Production)
 * Target: ESP32-S3 (Arduino-ESP32 + TinyUSB + WebSocketsClient)
 * Composite USB: HID Keyboard + MSC Offline APK Drive + CDC Serial + Wi-Fi WebSocket Bridge
 */
#include <WiFi.h>
#include "USB.h"
#include "USBHIDKeyboard.h"
#include "USBMSC.h"

USBHIDKeyboard Keyboard;
USBMSC MSC;

const char* WIFI_SSID = "POWERSTAGE_BENCH";
const char* WIFI_PASS = "staging-pass";
const int TRIGGER_PIN = 0; // Boot / Stage button

// Minimal 512-byte FAT sector stub placeholder for offline APK payload partition
static const uint32_t DISK_SECTOR_COUNT = 2048; // ~1 MB virtual drive
static const uint16_t DISK_SECTOR_SIZE = 512;

static int32_t onMscRead(uint32_t lba, uint32_t offset, void* buffer, uint32_t bufsize) {
  memset(buffer, 0, bufsize);
  // Production build reads pre-flashed LittleFS/SPIFFS staging APK image sectors here
  return bufsize;
}

void runZeroAdbKeyboardMacro() {
  // Navigate Welcome screen with keyboard shortcuts + launch afw#testdpc or TalkBack setup
  Keyboard.press(KEY_LEFT_GUI);
  Keyboard.press('n'); // Notification shade / quick settings trigger
  delay(80);
  Keyboard.releaseAll();
  delay(400);

  // Example: send Tab + Enter navigation sequence
  for (int i = 0; i < 3; i++) {
    Keyboard.write(KEY_TAB);
    delay(150);
  }
  Keyboard.write(KEY_RETURN);
}

void setup() {
  pinMode(TRIGGER_PIN, INPUT_PULLUP);
  Serial.begin(115200);

  // 1) Start Composite USB Keyboard + Virtual Drive
  MSC.vendorID("PWRS");
  MSC.productID("STAGE-DRV");
  MSC.productRevision("1.0");
  MSC.onRead(onMscRead);
  MSC.mediaPresent(true);
  MSC.begin(DISK_SECTOR_COUNT, DISK_SECTOR_SIZE);

  Keyboard.begin();
  USB.begin();

  // 2) Join Bench Wi-Fi for remote PowerStage WebSocket control
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.println("[PowerStage Smart Cable] Composite USB + Wi-Fi ready.");
}

void loop() {
  if (digitalRead(TRIGGER_PIN) == LOW) {
    delay(250);
    runZeroAdbKeyboardMacro();
  }
  delay(20);
}
`,
  },
  {
    id: 'proto_4_smart_bench_hub',
    prototypeNumber: 'Prototype #4',
    title: 'Smart Programmable Multi-Phone USB Bench Hub (uhubctl)',
    estimatedCost: '$45 – $95 USD',
    targetHardware: '7-Port or 10-Port Per-Port Power-Switching USB 3.0 Hub + Host Node Switchboard',
    plainSummary:
      'A multi-phone USB charging/data hub where PowerStage can flip power and data ON or OFF on each individual USB port in software—automatically recovering frozen phones during reboots without anyone unplugging cables.',
    capabilities: [
      'Power-cycles a single frozen port (e.g., Port #4) in software without interrupting the other 6 phones',
      'Cycles a phone cleanly between charging-only, Fastboot recovery, and ADB data mode',
      'Links directly to the PowerStage Node.js WebSocket Switchboard so Batch Staging Grid can auto-recover stalled slots',
    ],
    bomParts: [
      { part: 'Programmable PPPS USB Hub (e.g., Yepkit YKUSH, Acroname, or StarTech ST7300U3M)', qty: '1', notes: 'Must support USB Per-Port Power Switching (uhubctl compatible)' },
      { part: 'High-Wattage 5V/12V Bench Power Supply', qty: '1', notes: 'Ensures stable voltage across all active ports simultaneously' },
      { part: 'Host Workstation running `uhubctl` + PowerStage Switchboard', qty: '1', notes: 'Linux (`apt install uhubctl`) or Raspberry Pi' },
    ],
    firmwareFilename: 'powerstage_hub_port_controller.mjs',
    firmwareLanguage: 'javascript',
    firmwareCode: `#!/usr/bin/env node
/**
 * PowerStage Pro — Saved Hardware Prototype #4 (For Future Production)
 * Smart Programmable USB Hub Port Controller (uhubctl + Host Switchboard Helper)
 *
 * Requires: uhubctl installed on Linux host (sudo apt install uhubctl)
 * Usage:
 *   node powerstage_hub_port_controller.mjs --list
 *   node powerstage_hub_port_controller.mjs --cycle --hub 1-1 --port 4
 */
import { execFile } from 'node:child_process';

function runUhubctl(args) {
  return new Promise((resolve) => {
    execFile('uhubctl', args, { timeout: 8000 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout || ''),
        stderr: String(stderr || (err ? err.message : '')),
      });
    });
  });
}

export async function powerCycleHubPort(hubLocation, portNumber, offDelayMs = 1500) {
  console.log(\`[BenchHub] Turning OFF Hub \${hubLocation} Port \${portNumber}...\`);
  const offRes = await runUhubctl(['-l', String(hubLocation), '-p', String(portNumber), '-a', 'off']);
  if (!offRes.ok) return offRes;

  await new Promise((r) => setTimeout(r, offDelayMs));

  console.log(\`[BenchHub] Turning ON Hub \${hubLocation} Port \${portNumber}...\`);
  return runUhubctl(['-l', String(hubLocation), '-p', String(portNumber), '-a', 'on']);
}

// CLI execution
const args = process.argv.slice(2);
if (args.includes('--list')) {
  runUhubctl([]).then((r) => console.log(r.ok ? r.stdout : r.stderr));
} else if (args.includes('--cycle')) {
  const hubIdx = args.indexOf('--hub');
  const portIdx = args.indexOf('--port');
  const hub = hubIdx !== -1 ? args[hubIdx + 1] : '1-1';
  const port = portIdx !== -1 ? args[portIdx + 1] : '1';
  powerCycleHubPort(hub, port).then((r) => console.log(r.ok ? 'Port cycled OK' : r.stderr));
}
`,
  },
];
