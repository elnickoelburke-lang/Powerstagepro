/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Plain-English & Modern Tech Slang Guides for PowerStage Pro.
 * Explains what each delivery bridge, milestone, and top-level workflow actually
 * does and exact click-by-click steps on how to use it without drowning in jargon.
 */

import type { UnifiedBridgeChannelId } from '../utils/unifiedConsoleBridge';
import type { FrontierMilestoneId } from '../utils/frontierMilestoneEngine';

export interface PlainChannelGuide {
  whenToPick: string;
  plainSummary: string;
  howToUse: string;
}

export const PLAIN_CHANNEL_GUIDES: Record<UnifiedBridgeChannelId, PlainChannelGuide> = {
  webusb_adb: {
    whenToPick: 'Best pick if you have a USB cable + Chrome/Edge and ADB is already on.',
    plainSummary:
      'Talks straight from your browser to the phone over USB cable — no desktop installs needed.',
    howToUse:
      'Plug phone in via USB-C -> Click Connect -> Tap "Allow USB Debugging" on the phone screen.',
  },
  host_bridge: {
    whenToPick: 'Pick this if Chrome/Windows blocks direct USB or you are inside a preview iframe.',
    plainSummary:
      'Uses a tiny helper script on your PC/Mac (port 8765) to pass commands when the browser says no.',
    howToUse:
      'Start the Host Bridge script on your laptop -> Click Connect -> Runs local PC + USB ADB commands seamlessly.',
  },
  native_webview: {
    whenToPick: 'Pick this only if you opened this dashboard inside the PowerStage Android app.',
    plainSummary:
      'Lets the PowerStage app talk directly to the Android phone it is running on — zero cables.',
    howToUse:
      'Open this UI inside the companion Android APK -> Click Connect -> It auto-links to local ADB.',
  },
  switchboard_wss: {
    whenToPick: 'Pick this for remote control over the internet/Wi-Fi room code.',
    plainSummary:
      'A live walkie-talkie relay room so your laptop can pilot a phone sitting somewhere else.',
    howToUse:
      'Join the same Room Code on the phone/OTG rig and here -> Click Connect -> Send commands remotely.',
  },
  hotspot_tcp: {
    whenToPick: 'Pick this when the phone is on your Wi-Fi hotspot with zero USB cables.',
    plainSummary:
      'Sends quick commands over your phone hotspot (port 9877) once the helper app is listening.',
    howToUse:
      'Turn on mobile hotspot + companion listener on phone -> Enter gateway IP -> Click Connect.',
  },
  udp_datagram: {
    whenToPick: 'Best pick for zero-overhead instant LAN/Hotspot commands on Android Termux or PC.',
    plainSummary:
      'Fires fast connectionless UDP packets (port 9880) with instant reply — no TCP handshake delay.',
    howToUse:
      'Tap Connect -> Set target phone IP (e.g. 192.168.43.1) -> Send commands using `udp: getprop ro.product.model`.',
  },
  quic_stream: {
    whenToPick: 'Pick this for multiplexed wireless streams that survive Wi-Fi IP roaming.',
    plainSummary:
      'Runs RFC 9000 QUIC (v1 & v2) stream packets over UDP 9881 without head-of-line stalling.',
    howToUse:
      'Tap Connect to verify the QUIC handshake -> Prefix commands with `quic:` or run HTTP/3 probe checks.',
  },
  sctp_multistream: {
    whenToPick: 'Pick this when sending parallel ADB shell + file/provisioning jobs at the same time.',
    plainSummary:
      'Uses RFC 4960/6951 multi-stream channels (Stream 0 Control, Stream 1 ADB, Stream 2 Provisioning) plus CRC-32c integrity.',
    howToUse:
      'Tap Connect to finish the 4-step SCTP INIT/COOKIE setup -> Pick Stream 0/1/2 or run the WebRTC DataChannel test.',
  },
  dccp_datagram: {
    whenToPick: 'Pick this for live telemetry bursts & keyevents that want congestion control without lag.',
    plainSummary:
      'Uses RFC 4340/6773 datagrams with CCID-2 or CCID-3 pacing so input/telemetry streams never back up.',
    howToUse:
      'Tap Connect -> Choose CCID-2 (fast burst) or CCID-3 (smooth stream) -> Send `dccp: input keyevent 3`.',
  },
  webusb_fastboot: {
    whenToPick: 'Pick this when the phone is stuck on the Bootloader / Fastboot screen.',
    plainSummary:
      'Direct bootloader line for unlocking, rebooting, or flashing system partitions over USB.',
    howToUse:
      'Boot phone into Fastboot (Power + Vol Down) -> Plug in USB -> Click Connect -> Pick phone in popup.',
  },
  webserial_at: {
    whenToPick: 'Pick this when USB Debugging is OFF and you want to wake it via modem/COM port.',
    plainSummary:
      'Old-school serial / AT modem wire — clutch for Samsung modem dial codes or hardware UART chips.',
    howToUse:
      'Plug in phone -> Click Connect -> Pick the USB Modem / COM port -> Fire AT commands.',
  },
  apple_usbmuxd: {
    whenToPick: 'Pick this whenever you plug in an iPhone or iPad.',
    plainSummary:
      'Direct USB Apple handshake — lets you read iPhone info, push MDM profiles, or clear iTunes locks.',
    howToUse:
      'Plug iPhone in -> Tap "Trust This Computer" on iPhone -> Click Connect -> Pick Apple device.',
  },
  webusb_universal: {
    whenToPick: 'Pick this when a phone shows up in MTP/file mode, EDL 9008, or completely bricked.',
    plainSummary:
      'Catch-all USB scanner that spots phones even before ADB turns on (MTP, Odin, Qualcomm EDL, MTK).',
    howToUse:
      'Plug phone in any USB state -> Click Connect -> Pick it in the popup to ID its hidden USB mode.',
  },
  webhid: {
    whenToPick: 'Pick this for hardware dongles, keypads, or testing Android keyboard/HID injection.',
    plainSummary:
      'Reads USB keyboards, dongles, or gadget triggers plugged into your computer.',
    howToUse:
      'Plug in the HID gadget/dongle -> Click Connect -> Select the HID device to verify packets.',
  },
};

export interface PlainFrontierMilestoneGuide {
  plainTitle: string;
  plainSetback: string;
  plainFix: string;
  howToUse: string;
}

export const PLAIN_FRONTIER_GUIDES: Record<FrontierMilestoneId, PlainFrontierMilestoneGuide> = {
  browser_policy_gate: {
    plainTitle: '1. Browser USB Permission Check',
    plainSetback:
      'Embedded preview frames often block browsers from touching your USB ports for security.',
    plainFix:
      'Either pop this app open in its own normal Chrome/Edge tab, or run the local Host Bridge helper.',
    howToUse: 'Click the action button on the right to open a standalone tab or the Console Bridge.',
  },
  os_driver_kernel_claim: {
    plainTitle: '2. Windows / Mac / Linux USB Driver Unblock',
    plainSetback:
      'Windows MTP or desktop phone suites hog the USB cable so Chrome gets an "Access Denied" error.',
    plainFix:
      'Swap the USB driver to WinUSB on Windows, add udev rules on Linux, or clear competing adb.exe.',
    howToUse: 'Click "Open WinUSB / Driver Fix" and run the 1-click script for your computer OS.',
  },
  no_adb_initial_entry: {
    plainTitle: '3. Getting In When USB Debugging Is Off',
    plainSetback:
      'Brand-new or factory-reset phones have USB Debugging turned OFF out of the box.',
    plainFix:
      'Sneak in cleanly via AT Modem COM port, Samsung *#0808#, AOA keyboard mode, or Android 11+ Wi-Fi pairing.',
    howToUse: 'Click "Open Wireless mDNS Pair" or use the Non-ADB Enabler button in Step 3.',
  },
  airgap_lockstep_crypto: {
    plainTitle: '4. No-Cable Sound + Camera Pairing Check',
    plainSetback:
      'Locked-down rooms sometimes block USB cables, Wi-Fi, and Bluetooth all at once.',
    plainFix:
      'Pairs the device using short data beeps (sound) + blinking QR frames (camera) to prove they are side-by-side.',
    howToUse: 'Runs automatically as a self-test — click "Open Switchboard Field Lab" to use it live.',
  },
  phoenix_usb_wifi_pivot: {
    plainTitle: '5. Loose-Cable Wi-Fi Backup & Proof Ledger',
    plainSetback:
      'If a shaky USB cable unplugs mid-job, your whole staging run can crash halfway through.',
    plainFix:
      'Pre-arms Wi-Fi ADB failover (port 5555) and hashes every step with SHA-256 so logs stay tamper-proof.',
    howToUse: 'Automatic safety net — open Console Bridge to grab or customize the failover scripts.',
  },
  privilege_elevation_boot: {
    plainTitle: '6. Full Device Control (Pair -> Enable ADB -> Admin/Root)',
    plainSetback:
      'Android 14–16 pops endless "Allow?" popups and puts background workers to sleep.',
    plainFix:
      'Runs the 3-step combo: Pair phone -> Flip ADB on -> Grant Device Owner + all 17 permissions + check Root.',
    howToUse: 'Plug in your phone, then click "Run Pair · ADB · Elevate" on the right.',
  },
  central_foreman_supervision: {
    plainTitle: '7. Smart Watchdog (Gemini Foreman & Self-Test)',
    plainSetback:
      'Silent crashes, dead bridges, or cloud quota limits can stall a batch without warning.',
    plainFix:
      'Background supervisor catches errors, runs live & protocol self-tests, and falls back to offline local diagnostics if cloud AI credits run out.',
    howToUse: 'Click "Run Verification Suite" to test every core engine right now.',
  },
};

export interface QuickPlaybookStep {
  stepNumber: string;
  title: string;
  tldr: string;
  howTo: string;
}

export const QUICK_HOWTO_PLAYBOOK: QuickPlaybookStep[] = [
  {
    stepNumber: '1',
    title: 'Plug In / Connect (Step 1)',
    tldr: 'Pick how your laptop or browser talks to the phone.',
    howTo:
      'Got a USB cable + Chrome? Click "Connect" on WebUSB ADB. Inside an iframe or Windows blocking USB? Use Host Bridge (8765) or Wi-Fi/Hotspot.',
  },
  {
    stepNumber: '2',
    title: 'Pick Your Phone (Step 2)',
    tldr: 'Tell PowerStage if it is a Samsung, Pixel, Xiaomi, Motorola, or iPhone.',
    howTo:
      'Hit "Auto-Detect USB OS" or tap the brand tile so it targets the exact right Setup Wizard & bootloader rules.',
  },
  {
    stepNumber: '3',
    title: 'Smash What You Need (Step 3)',
    tldr: 'Direct = instant button · Overlays = pop-up mini-tool · Workbenches = full workspace.',
    howTo:
      'Want the whole stack handled at once? Just hit the green "Unify & Execute All 6 Layers" button at the top. Or use the search bar to find any single tool.',
  },
  {
    stepNumber: '4',
    title: 'Let Foreman Watch Your Back',
    tldr: 'Gemini Foreman catches errors & keeps local fallback running 24/7.',
    howTo:
      'If a command fails or a USB cable drops, scroll to the bottom or hit "Consult Gemini Foreman" to see the exact fix in plain English.',
  },
];
