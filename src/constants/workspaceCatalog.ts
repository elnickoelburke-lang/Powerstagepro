/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Canonical 5-Category & Sub-Category Navigation Catalog for PowerStage Pro.
 * Organizes every screen into clean Top-Level Tabs -> Sub-Category Groups -> Sub-Tabs:
 *   01. Connections & Scanning
 *   02. Staging, Admin & Permissions
 *   03. Flashing & Sanitization
 *   04. Fleet & Field Labs
 *   05. Forensics & Compliance
 */

import type { TabKey } from '../components/TopNav';

export type WorkspaceGroupId = 'connect' | 'stage' | 'hardware' | 'fleet' | 'compliance';

export interface WorkspaceToolItem {
  id: TabKey;
  label: string;
  shortTag: string;
  description: string;
  plainSummary: string;
  howToUse: string;
  subGroupTitle: string;
  groupId: WorkspaceGroupId;
  keywords: string[];
}

export interface WorkspaceSubGroup {
  id: string;
  title: string;
  description: string;
  tools: WorkspaceToolItem[];
}

export interface WorkspaceGroupDefinition {
  id: WorkspaceGroupId;
  indexLabel: string;
  title: string;
  shortTitle: string;
  summary: string;
  defaultTab: TabKey;
  subGroups: WorkspaceSubGroup[];
}

const RAW_GROUPS: WorkspaceGroupDefinition[] = [
  {
    id: 'connect',
    indexLabel: '01',
    title: 'Connections & Scanning',
    shortTitle: 'Connections',
    summary: 'Every device connection, scanning, and pairing method in one place — USB, Wireless mDNS, LAN Radar, BLE/HID, Optical QR, Console Bridge, and File Transfer.',
    defaultTab: 'scanner-pairing',
    subGroups: [
      {
        id: 'bridges_consoles',
        title: 'Scan, Pair & Bridges',
        description: 'Discover, pair, and connect phones over USB, Wireless ADB mDNS, LAN Radar, BLE/HID, Optical QR, or Host Bridge.',
        tools: [
          {
            id: 'scanner-pairing',
            label: 'Scanner & Pairing Hub',
            shortTag: 'All-in-1 Scan & Pair · USB · mDNS · BLE · QR · IMEI',
            description: 'Unified device scanner & pairing screen merging L1–L7 OSI hardware scan, Wireless ADB mDNS + 6-digit TLS pairing, LAN Radar/WoL, BLE/HID, Optical/6-Tap QR, and Camera Barcode/IMEI.',
            plainSummary: 'All device scanning and pairing methods merged into one screen: USB, Wi-Fi mDNS, LAN Radar, Bluetooth/HID, QR pairing, and live IMEI barcode camera.',
            howToUse: 'Pick any scan or pairing track at the top -> Click Scan or Pair -> Lock onto your target device.',
            subGroupTitle: 'Scan, Pair & Bridges',
            groupId: 'connect',
            keywords: ['scan', 'scanner', 'pair', 'pairing', 'usb', 'mdns', 'wireless adb', 'radar', 'wol', 'ble', 'bluetooth', 'hid', 'qr', 'optical', 'barcode', 'imei', 'switchboard', '6-tap', 'osi'],
          },
          {
            id: 'command-console',
            label: 'Unified Console Bridge',
            shortTag: '10 Connection Pipes · Custom Scripts',
            description: 'Main console bridge, Custom Script Studio, Tap-to-Record, Acoustic + Camera Pairing, and Phoenix Swarm.',
            plainSummary: 'Main command center for USB/Wi-Fi bridges plus Tap-to-Record reusable scripts.',
            howToUse: 'Pick your connection pipe -> Run ADB/Host commands or record screen taps into scripts.',
            subGroupTitle: 'Scan, Pair & Bridges',
            groupId: 'connect',
            keywords: ['bridge', 'console', 'termux', 'acoustic', 'swarm', 'script', 'record', 'pairing'],
          },
          {
            id: 'unified-adb',
            label: 'ADB & Shell Hub',
            shortTag: 'Browser USB Terminal + File Explorer',
            description: 'Unified browser WebUSB ADB, local loopback ADB shell, wireless pairing, and file browser.',
            plainSummary: 'Direct ADB terminal and phone file explorer right inside the browser.',
            howToUse: 'Plug in phone with USB Debugging -> Connect -> Run shell commands or browse files.',
            subGroupTitle: 'Scan, Pair & Bridges',
            groupId: 'connect',
            keywords: ['adb', 'shell', 'webusb', 'terminal', 'usb'],
          },
          {
            id: 'switchboard',
            label: 'Switchboard & Field Lab',
            shortTag: 'Remote Room · QR Stream · Non-ADB Debug',
            description: 'Live Room WebSocket relay, Optical animated QR stream, BLE/HID, LAN Wake-on-LAN radar, and non-ADB USB debug helpers.',
            plainSummary: 'No-cable field toolkit: pilot phones remotely via a Room Code, blink QR data streams, or wake LAN PCs.',
            howToUse: 'Enter a shared Room Code to link remote devices or open the Optical QR / Non-ADB debug panels.',
            subGroupTitle: 'Scan, Pair & Bridges',
            groupId: 'connect',
            keywords: ['switchboard', 'room', 'websocket', 'qr', 'optical', 'wol', 'ble'],
          },
          {
            id: 'wireless-mdns',
            label: 'Wireless mDNS Staging',
            shortTag: 'Stage Over Wi-Fi (No Cable)',
            description: 'Pair and stage cable-free over local Wi-Fi using Android 11+ Wireless Debugging mDNS port & 6-digit PIN.',
            plainSummary: 'Pair Android 11+ phones over Wi-Fi with their 6-digit pairing code for cable-free ADB.',
            howToUse: 'Open Wireless Debugging on phone -> Pair with code -> Enter IP, Port, and 6-digit code.',
            subGroupTitle: 'Scan, Pair & Bridges',
            groupId: 'connect',
            keywords: ['wireless', 'mdns', 'wifi', 'pair', 'tls'],
          },
          {
            id: 'file-transfer',
            label: 'File Transfer & Storage',
            shortTag: 'Push / Pull · WebUSB + Host Bridge',
            description: 'Drag-and-drop multi-file transfer, direct WebUSB ADB binary SYNC push/pull, Host Bridge two-way mover, and Wi-Fi share links.',
            plainSummary: 'Move APKs, zips, backups, and media between browser/PC and Android with drag-and-drop.',
            howToUse: 'Drop files to push straight to /sdcard/Download, or browse phone folders to pull files.',
            subGroupTitle: 'Scan, Pair & Bridges',
            groupId: 'connect',
            keywords: ['file', 'transfer', 'push', 'pull', 'adb sync', 'upload', 'download', 'sdcard', 'storage'],
          },
        ],
      },
      {
        id: 'dev_protocols',
        title: 'Protocols, APIs & Companion',
        description: 'Direct Google/Samsung wire protocols, OEM Cloud SDKs, device profiles, and on-device helper agent.',
        tools: [
          {
            id: 'oem-protocols',
            label: 'Google & Samsung Protocols',
            shortTag: 'Pixel Fastboot · Samsung *#0808# & AT',
            description: 'Pixel Fastboot/AOA v2 and Samsung Odin, Exynos EUB, AT Modem, and *#0808# diagnostics.',
            plainSummary: 'Low-level protocol controls for Pixel Fastboot/AOA and Samsung *#0808# USB & AT modem modes.',
            howToUse: 'Connect Samsung or Pixel -> Select matching protocol card -> Dispatch mode or probe command.',
            subGroupTitle: 'Protocols, APIs & Companion',
            groupId: 'connect',
            keywords: ['protocol', 'samsung', 'pixel', 'modem', 'at'],
          },
          {
            id: 'sdk-oem',
            label: 'OEM SDKs & Dev APIs',
            shortTag: 'Google · Knox · Apple · Hotspot 9877',
            description: 'Unified Cloud MDM SDK console, Hotspot 9877 API controls, and local webhook inspector.',
            plainSummary: 'Developer console for Google Zero-Touch, Samsung Knox, Apple ABM, and Hotspot port 9877.',
            howToUse: 'Select vendor SDK or Hotspot panel -> Run requests and inspect structured responses.',
            subGroupTitle: 'Protocols, APIs & Companion',
            groupId: 'connect',
            keywords: ['sdk', 'api', 'dev', 'rest', 'webhook', 'cloud'],
          },
          {
            id: 'profiles',
            label: 'OEM Profiles Matrix',
            shortTag: 'Brand Templates & Setup IDs',
            description: 'Switch or expand manufacturer staging profiles, setup packages, and USB IDs.',
            plainSummary: 'Master brand directory listing Setup Wizard packages and USB IDs per manufacturer.',
            howToUse: 'Select any brand card to activate it, or add a custom manufacturer profile.',
            subGroupTitle: 'Protocols, APIs & Companion',
            groupId: 'connect',
            keywords: ['oem', 'profile', 'manufacturer', 'setup package', 'samsung', 'pixel', 'motorola', 'xiaomi'],
          },
          {
            id: 'bootservice',
            label: 'On-Device Companion Agent',
            shortTag: 'BOOT_COMPLETED Helper Service',
            description: 'Generate and install the on-device PowerStage Android background staging helper.',
            plainSummary: 'Builds the helper service that lives on the phone and runs automatically on boot.',
            howToUse: 'Export the Android receiver/service configuration -> Push onto your staging phone via ADB.',
            subGroupTitle: 'Protocols, APIs & Companion',
            groupId: 'connect',
            keywords: ['agent', 'background', 'service', 'companion', 'apk', 'boot_completed'],
          },
        ],
      },
    ],
  },
  {
    id: 'stage',
    indexLabel: '02',
    title: 'Staging, Admin & Permissions',
    shortTitle: 'Staging & Admin',
    summary: 'Assign Device Owner & admin roles, configure permissions and MDM policies, skip Day-0 setup screens, run workflows, and verify hardware QC.',
    defaultTab: 'staging',
    subGroups: [
      {
        id: 'permissions_admin',
        title: 'Permissions, Device Owner & Admin',
        description: 'Decide who the Device Owner / admin is, grant or revoke app permissions, and author MDM & Zero-Touch policies.',
        tools: [
          {
            id: 'admin',
            label: 'Device Owner & Admin Control',
            shortTag: 'Device Owner · DPC · Kiosk Authority',
            description: 'Configure Device Owner policies, assign admin/DPC privileges, and manage lock-task kiosk enforcement.',
            plainSummary: 'Decide who is Device Owner / admin on the handset — unlock kiosk lock and silent installs.',
            howToUse: 'Ensure no user accounts are signed in -> Arm Device Owner -> Confirm active admin component.',
            subGroupTitle: 'Permissions, Device Owner & Admin',
            groupId: 'stage',
            keywords: ['admin', 'dpc', 'device owner', 'kiosk', 'permissions', 'authority', 'owner'],
          },
          {
            id: 'appmanager',
            label: 'Package & Permission Manager',
            shortTag: 'Grant Permissions · Freeze & Enable Apps',
            description: 'Inspect, enable, freeze, or grant/revoke runtime permissions for installed Android packages and DPC apps.',
            plainSummary: 'Control installed APKs: search any app to grant/revoke permissions, freeze bloat, or re-enable.',
            howToUse: 'Connect via ADB -> Load package list -> Grant permissions or toggle package state.',
            subGroupTitle: 'Permissions, Device Owner & Admin',
            groupId: 'stage',
            keywords: ['package', 'apk', 'app', 'dpc', 'permissions', 'grant', 'revoke'],
          },
          {
            id: 'mdm-studio',
            label: 'MDM Policy & Workflow Studio',
            shortTag: 'AMAPI JSON · .mobileconfig · Policies',
            description: 'Author standards-compliant Android Management API policies, Apple .mobileconfig profiles, and ordered enrollment workflows.',
            plainSummary: 'Build company device policies, permission profiles, and enrollment workflows for Android & Apple.',
            howToUse: 'Pick a starter policy -> Customize permissions, Wi-Fi, and apps -> Export JSON, .mobileconfig, or QR.',
            subGroupTitle: 'Permissions, Device Owner & Admin',
            groupId: 'stage',
            keywords: ['mdm', 'policy', 'workflow', 'amapi', 'mobileconfig', 'apple', 'android', 'enrollment', 'kiosk', 'cope'],
          },
          {
            id: 'mdm',
            label: 'Enterprise MDM & DPC',
            shortTag: 'Intune · SOTI · Workspace ONE',
            description: 'Build enrollment JSON, kiosk bundles, and DPC extras for major enterprise UEM platforms.',
            plainSummary: 'Prepares plug-and-play enrollment bundles for Intune, SOTI, and Workspace ONE.',
            howToUse: 'Pick your MDM platform -> Fill Wi-Fi & server extras -> Generate QR code or push via ADB.',
            subGroupTitle: 'Permissions, Device Owner & Admin',
            groupId: 'stage',
            keywords: ['mdm', 'uem', 'intune', 'workspace', 'soti'],
          },
          {
            id: 'zerotouch',
            label: 'Zero-Touch & 6-Tap QR',
            shortTag: 'Welcome-Screen QR & WebAPK Enrollment',
            description: 'Generate scannable Welcome-screen 6-tap QR provisioning codes and instant APK links.',
            plainSummary: 'Tap the Welcome screen 6 times and scan this QR code to auto-connect Wi-Fi & assign admin.',
            howToUse: 'Enter Wi-Fi & DPC extras -> Tap blank Welcome screen 6x on phone -> Scan QR.',
            subGroupTitle: 'Permissions, Device Owner & Admin',
            groupId: 'stage',
            keywords: ['zerotouch', 'qr', '6-tap', 'webapk', 'provision'],
          },
          {
            id: 'knox-suite',
            label: 'Samsung Knox Suite',
            shortTag: 'KME · Knox Guard · Vault · E-FOTA',
            description: 'Samsung Knox Mobile Enrollment, Knox Guard posture, E-FOTA firmware control, and Knox Vault.',
            plainSummary: 'Samsung enterprise controls: inspect Knox Guard locks, prep KME, and manage OS update policies.',
            howToUse: 'Connect Samsung phone -> Pick Knox panel -> Inspect state or generate Knox profile JSON.',
            subGroupTitle: 'Permissions, Device Owner & Admin',
            groupId: 'stage',
            keywords: ['knox', 'samsung', 'kme', 'kg', 'efota'],
          },
        ],
      },
      {
        id: 'oobe_playbooks',
        title: 'Day-0 Staging & Workflows',
        description: 'Dismiss OOBE setup wizards rapidly, inject startup launchers, and run multi-step onboarding recipes.',
        tools: [
          {
            id: 'staging',
            label: 'Staging Hub (OOBE)',
            shortTag: '38ms Setup Wizard Exit Bench',
            description: 'Single-device staging pipeline, Setup Wizard watcher, admin delegation, and instant home-screen launch.',
            plainSummary: 'Main single-device workbench: skip Welcome/OOBE screens, verify admin state, and land on home.',
            howToUse: 'Connect phone -> Pick brand -> Click Stage Device to complete OOBE immediately.',
            subGroupTitle: 'Day-0 Staging & Workflows',
            groupId: 'stage',
            keywords: ['oobe', 'setup', 'wizard', 'exit', 'staging', 'single'],
          },
          {
            id: 'shop-intake',
            label: 'Shop Intake Wizard',
            shortTag: 'Ticket · IMEI · QC · PDF Cert',
            description: 'Linear daily bench flow: ticket intake, IMEI & lock check, live USB hardware QC, NIST wipe sign-off, and customer receipt.',
            plainSummary: 'One linear bench screen to check in a phone, verify IMEI/QC, and print a signed PDF certificate.',
            howToUse: 'Enter ticket & IMEI -> Run live QC -> Confirm owner consent -> Issue signed PDF certificate.',
            subGroupTitle: 'Day-0 Staging & Workflows',
            groupId: 'stage',
            keywords: ['shop', 'intake', 'wizard', 'ticket', 'receipt', 'imei', 'qc', 'certificate', 'pdf', 'trade-in'],
          },
          {
            id: 'custom-launcher',
            label: 'Custom Startup Launcher',
            shortTag: 'Boot-to-Home Injector',
            description: 'Injects a lightweight custom HOME launcher on startup, terminates Setup Wizards, and opens home immediately.',
            plainSummary: 'Injects a clean minimal home launcher right on boot and halts Setup Wizard loops.',
            howToUse: 'Pick a launcher preset or APK -> Click Inject Launcher & Launch Home.',
            subGroupTitle: 'Day-0 Staging & Workflows',
            groupId: 'stage',
            keywords: ['launcher', 'startup', 'boot', 'home screen', 'inject', 'setup wizard', 'kiosk'],
          },
          {
            id: 'job-workflows',
            label: '1-Click Job Workflows',
            shortTag: 'Multi-Step Shop Routines',
            description: 'Build, pin, and launch 1-click multi-step workflows for customer setup, trade-in intake, repair backup, and cleanup.',
            plainSummary: 'Run everyday multi-step technician jobs in one click or customize repeatable routines.',
            howToUse: 'Pick a workflow -> Click Run, or customize steps and save locally.',
            subGroupTitle: 'Day-0 Staging & Workflows',
            groupId: 'stage',
            keywords: ['workflow', 'job', '1-click', 'automation', 'intake', 'routine', 'backup'],
          },
          {
            id: 'playbooks',
            label: 'Stage Playbooks',
            shortTag: 'Sequential Device Recipes',
            description: 'Multi-step sequential Android + Host playbooks saved and synced across sessions.',
            plainSummary: 'Chain setup steps (Skip Setup -> Install APK -> Set DPI) and replay across devices.',
            howToUse: 'Pick a playbook or compose steps -> Click Run Playbook.',
            subGroupTitle: 'Day-0 Staging & Workflows',
            groupId: 'stage',
            keywords: ['playbook', 'steps', 'automation', 'sequence'],
          },
          {
            id: 'setup-settings',
            label: 'Setup Exit Settings',
            shortTag: 'Timing & Target Packages',
            description: 'Configure monitored Setup Wizard packages, exit triggers, and automatic OOBE guards.',
            plainSummary: 'Choose when Setup Exit fires and which Setup Wizard packages it monitors.',
            howToUse: 'Toggle monitored packages -> Choose trigger timing -> Save.',
            subGroupTitle: 'Day-0 Staging & Workflows',
            groupId: 'stage',
            keywords: ['settings', 'packages', 'triggers', 'oobe'],
          },
          {
            id: 'apple-ios',
            label: 'Apple iOS Staging',
            shortTag: 'iPhone & iPad USB Hub',
            description: 'Pair iPhones and iPads via WebUSB usbmuxd, push .mobileconfig profiles, and manage trust records.',
            plainSummary: 'Dedicated workspace for iPhones & iPads: read device info over USB and push .mobileconfig profiles.',
            howToUse: 'Plug in iPhone -> Tap Trust on screen -> Pair Apple Device -> Pick action.',
            subGroupTitle: 'Day-0 Staging & Workflows',
            groupId: 'stage',
            keywords: ['apple', 'ios', 'iphone', 'ipad', 'usbmuxd', 'mobileconfig'],
          },
        ],
      },
      {
        id: 'qc_parts_power',
        title: 'QC, Parts, Mirror & Diagnostics',
        description: 'Verify genuine hardware parts, touchscreen health, battery USB-PD charging, remote mirror, and live processes.',
        tools: [
          {
            id: 'qc',
            label: '30-Point QC Suite',
            shortTag: 'Full Phone Health Checkup',
            description: 'Cosmetic grading, display touch grid, speakers, microphones, and sensor checks.',
            plainSummary: 'Interactive phone checkup: touch grid, OLED pixels, audio, cameras, and buttons.',
            howToUse: 'Connect phone -> Run each hardware check card -> Save overall grade.',
            subGroupTitle: 'QC, Parts, Mirror & Diagnostics',
            groupId: 'stage',
            keywords: ['qc', 'test', 'touch', 'screen', 'grade', 'sensors'],
          },
          {
            id: 'parts',
            label: 'OEM Parts & Serials',
            shortTag: 'Display · BMS · Camera NVRAM',
            description: 'Verify display panel, touch controller, battery BMS, and camera module serials.',
            plainSummary: 'Reads hardware serials so you spot swapped or aftermarket displays, batteries, and cameras.',
            howToUse: 'Connect via ADB -> Click Scan Hardware Serials -> Review mismatch flags.',
            subGroupTitle: 'QC, Parts, Mirror & Diagnostics',
            groupId: 'stage',
            keywords: ['parts', 'serial', 'nvram', 'display', 'battery'],
          },
          {
            id: 'charging',
            label: 'Battery & USB-PD',
            shortTag: 'Live Watts, Volts & Battery Health',
            description: 'Live voltage/current curve, Samsung 45W PPS profiling, and USB-C CC pin diagnostics.',
            plainSummary: 'Live power meter showing charging watts, voltage, temperature, and battery wear.',
            howToUse: 'Plug phone in -> Start Live Monitor -> Inspect wattage curve and port health.',
            subGroupTitle: 'QC, Parts, Mirror & Diagnostics',
            groupId: 'stage',
            keywords: ['battery', 'charging', 'watt', 'pd', 'pps', 'usb-c'],
          },
          {
            id: 'mirror',
            label: 'Screen Mirror & Touch',
            shortTag: '60 FPS Browser Control',
            description: 'Mirror connected Android display in browser with touch clicks, screenshots, and recording.',
            plainSummary: 'Streams the phone screen live so you can click, swipe, and operate damaged displays.',
            howToUse: 'Connect via ADB -> Click Start Mirror -> Interact directly on the mirrored canvas.',
            subGroupTitle: 'QC, Parts, Mirror & Diagnostics',
            groupId: 'stage',
            keywords: ['mirror', 'scrcpy', 'screen', 'remote', 'touch'],
          },
          {
            id: 'sysinternals',
            label: 'Android Sysinternals',
            shortTag: 'Live Processes & TCP Sockets',
            description: 'Live process tree, open TCP connections, open file handles, and boot receivers.',
            plainSummary: 'Task Manager for Android showing running processes, open sockets, and auto-start hooks.',
            howToUse: 'Connect via ADB -> Click Refresh to inspect live processes and network connections.',
            subGroupTitle: 'QC, Parts, Mirror & Diagnostics',
            groupId: 'stage',
            keywords: ['sysinternals', 'process', 'tcp', 'sockets', 'lsof'],
          },
          {
            id: 'it-breakthrough',
            label: 'IT Breakthrough Core',
            shortTag: 'HAL · Watchdog · Drift · ECDSA',
            description: 'Zero-install browser-to-silicon HAL, reboot watchdog, UMCF state drift guard, ECDSA attestation, and closed-loop triage.',
            plainSummary: 'Deep engineering bench for USB silicon HAL, reboot handoffs, drift checks, and signed proofs.',
            howToUse: 'Pick panel 01–05 -> Inspect live HAL state, drift status, or ECDSA attestation.',
            subGroupTitle: 'QC, Parts, Mirror & Diagnostics',
            groupId: 'stage',
            keywords: ['hal', 'silicon', 'watchdog', 'reboot', 'convergence', 'drift', 'ecdsa', 'attestation'],
          },
        ],
      },
    ],
  },
  {
    id: 'hardware',
    indexLabel: '03',
    title: 'Flashing & Sanitization',
    shortTitle: 'Flash & Wipe',
    summary: 'NIST 800-88 cryptographic wiping, lock & blacklist checks, Fastboot / Samsung Odin / GSI flashing, EDL & BROM unbrick, and USB driver fixes.',
    defaultTab: 'nist',
    subGroups: [
      {
        id: 'sanitization_resale',
        title: 'Sanitization, Wiping & Cleanup',
        description: 'Cryptographically wipe handsets for resale, audit FRP/Knox/SIM locks, remove carrier bloat, and print certificates.',
        tools: [
          {
            id: 'nist',
            label: 'NIST 800-88 Wipe',
            shortTag: 'Cryptographic Erase + Signed Proof',
            description: 'Standards-aligned cryptographic sanitization and KeyMint HAL zeroing with signed wipe certificate.',
            plainSummary: 'Wipes devices clean to NIST SP 800-88 resale rules with verifiable proof.',
            howToUse: 'Connect phone -> Verify model/IMEI -> Run Cryptographic Sanitize -> Download Wipe Proof.',
            subGroupTitle: 'Sanitization, Wiping & Cleanup',
            groupId: 'hardware',
            keywords: ['nist', 'wipe', 'erase', 'sanitize', 'keymint', 'refurb', 'shred'],
          },
          {
            id: 'nist-warroom',
            label: 'NIST Warroom & Vault',
            shortTag: 'Wipe Cert Archive & ADISA Export',
            description: 'Sanitization certificate vault, ADISA 8.0 JSON proof export, and CFTT verification controls.',
            plainSummary: 'Saved archive of every phone wipe certificate with instant ADISA/NIST audit export.',
            howToUse: 'Search wiped serials/IMEIs -> Export ADISA/NIST audit bundle.',
            subGroupTitle: 'Sanitization, Wiping & Cleanup',
            groupId: 'hardware',
            keywords: ['warroom', 'adisa', 'cftt', 'vault', 'certificate', 'wipe'],
          },
          {
            id: 'lock-analyzer',
            label: 'Lock & State Analyzer',
            shortTag: 'FRP · Knox Guard · SIM · Bootloader',
            description: 'Audit Google FRP, Samsung KG/Account, carrier SIM locks, MDM, and bootloader state.',
            plainSummary: 'Checks FRP, Knox Guard, carrier SIM, and bootloader locks in one scan before wiping or resale.',
            howToUse: 'Connect phone -> Run Lock Scan -> Review clean vs locked warnings.',
            subGroupTitle: 'Sanitization, Wiping & Cleanup',
            groupId: 'hardware',
            keywords: ['lock', 'frp', 'kg', 'knox', 'sim', 'mdm'],
          },
          {
            id: 'blacklist',
            label: 'GSMA Blacklist & IMEI',
            shortTag: 'Lost / Stolen / Financed Check',
            description: 'Validate 15-digit IMEI Luhn checksum, GSMA lost/stolen registries, and carrier financing posture.',
            plainSummary: 'Validates any 15-digit IMEI and checks for lost/stolen or unpaid financing flags.',
            howToUse: 'Enter or scan the 15-digit IMEI -> Click Run Check -> Verify clean status.',
            subGroupTitle: 'Sanitization, Wiping & Cleanup',
            groupId: 'hardware',
            keywords: ['imei', 'gsma', 'blacklist', 'stolen'],
          },
          {
            id: 'debloat',
            label: 'Carrier Debloater',
            shortTag: '1-Click Preload Cleanup',
            description: 'Safely disable non-essential carrier bloatware before handing off staged or refurbished devices.',
            plainSummary: 'Removes carrier pre-installed bloatware cleanly in one click without hurting system stability.',
            howToUse: 'Connect via ADB -> Pick bloatware preset or apps -> Click Clean / Disable.',
            subGroupTitle: 'Sanitization, Wiping & Cleanup',
            groupId: 'hardware',
            keywords: ['debloat', 'uninstall', 'carrier', 'clean', 'wipe'],
          },
          {
            id: 'csc',
            label: 'Samsung CSC Switcher',
            shortTag: 'Region & Carrier Code Switch',
            description: 'Inspect or switch Samsung carrier CSC region codes (XSA, TEL, OPS, VAU) safely.',
            plainSummary: 'Switches Samsung regional carrier codes for clean updates and VoLTE without full reflash.',
            howToUse: 'Connect Samsung phone -> Check current CSC -> Pick target region -> Apply.',
            subGroupTitle: 'Sanitization, Wiping & Cleanup',
            groupId: 'hardware',
            keywords: ['csc', 'samsung', 'carrier', 'region'],
          },
          {
            id: 'certs',
            label: 'Resale Certs & Thermal Labels',
            shortTag: 'Buyer PDF + 2" Barcode Stickers',
            description: 'Generate customer-ready grading certificates and 2-inch thermal asset barcode stickers.',
            plainSummary: 'Prints buyer trust certificates and 2-inch thermal barcode stickers for boxes and inventory.',
            howToUse: 'Pick Cert or Label -> Confirm IMEI & grade -> Print PDF or send to thermal printer.',
            subGroupTitle: 'Sanitization, Wiping & Cleanup',
            groupId: 'hardware',
            keywords: ['label', 'barcode', 'printer', 'thermal', 'certificate'],
          },
        ],
      },
      {
        id: 'chipset_flashers',
        title: 'Bootloader & Firmware Flashing',
        description: 'Flash partitions directly from the browser across Fastboot, Samsung Odin, Treble GSI, Qualcomm EDL, and MediaTek BROM.',
        tools: [
          {
            id: 'fastboot',
            label: 'Fastboot Flasher',
            shortTag: 'Flash Boot / Recovery / Slot A-B',
            description: 'Browser WebUSB fastboot flashing for boot, init_boot, recovery, and super partitions.',
            plainSummary: 'Flashes Android .img partitions straight from Chrome when the phone is in Fastboot mode.',
            howToUse: 'Boot phone to Fastboot -> Connect -> Pick .img file and target partition -> Flash.',
            subGroupTitle: 'Bootloader & Firmware Flashing',
            groupId: 'hardware',
            keywords: ['fastboot', 'flash', 'bootloader', 'pixel', 'partition'],
          },
          {
            id: 'odin',
            label: 'Samsung Odin / LOKE',
            shortTag: 'Download Mode Tarball Flasher',
            description: 'Direct WebUSB Odin flasher for BL, AP, CP, CSC tarballs and PIT partition inspection.',
            plainSummary: 'Flash stock Samsung Galaxy firmware tarballs right in the browser over WebUSB.',
            howToUse: 'Boot Samsung to Download Mode -> Connect WebUSB -> Load BL/AP/CP/CSC -> Start Flash.',
            subGroupTitle: 'Bootloader & Firmware Flashing',
            groupId: 'hardware',
            keywords: ['odin', 'samsung', 'loke', 'download mode', 'pit', 'flash'],
          },
          {
            id: 'gsi-deployer',
            label: 'Treble GSI Flasher',
            shortTag: 'AOSP · LineageOS · GrapheneOS',
            description: 'Deploy clean Project Treble Generic System Images over WebUSB Fastbootd.',
            plainSummary: 'Flashes clean Generic System Images (AOSP, LineageOS, GrapheneOS) over Fastbootd.',
            howToUse: 'Reboot to Fastbootd -> Connect -> Pick GSI system.img -> Flash.',
            subGroupTitle: 'Bootloader & Firmware Flashing',
            groupId: 'hardware',
            keywords: ['gsi', 'rom', 'lineage', 'graphene', 'aosp', 'flash'],
          },
          {
            id: 'edl',
            label: 'Qualcomm EDL 9008',
            shortTag: 'Snapdragon Firehose Unbrick',
            description: 'Emergency Download mode recovery client for Qualcomm Snapdragon handsets.',
            plainSummary: 'Emergency rescue for bricked Snapdragon phones enumerated in Qualcomm 9008 mode.',
            howToUse: 'Enter EDL 9008 -> Connect -> Load Firehose programmer (.mbn/.elf) -> Probe or restore.',
            subGroupTitle: 'Bootloader & Firmware Flashing',
            groupId: 'hardware',
            keywords: ['edl', '9008', 'qualcomm', 'firehose', 'unbrick', 'flash'],
          },
          {
            id: 'mtk',
            label: 'MTK & UniSoC BROM',
            shortTag: 'MediaTek & UniSoC Unbrick',
            description: 'MediaTek & UniSoC BootROM handshake and partition emergency recovery lab.',
            plainSummary: 'Low-level BootROM recovery bench for bricked MediaTek & UniSoC chipsets.',
            howToUse: 'Power phone off -> Hold Vol key while plugging USB -> Handshake BootROM -> Recover.',
            subGroupTitle: 'Bootloader & Firmware Flashing',
            groupId: 'hardware',
            keywords: ['mtk', 'mediatek', 'brom', 'unisoc', 'flash'],
          },
        ],
      },
      {
        id: 'firmware_scripts_triage',
        title: 'Firmware, Drivers & Crash Rescue',
        description: 'Verify stock ROMs, fix OS USB permissions, diagnose modem/baseband issues, and inspect boot-loop crash logs.',
        tools: [
          {
            id: 'firmware',
            label: 'Stock Firmware Hub',
            shortTag: 'Official ROMs & SHA-256 Check',
            description: 'Manufacturer firmware catalog, SHA-256 package verifier, and firmware API hub.',
            plainSummary: 'Find official stock firmware sources and verify ZIP/TAR SHA-256 checksums before flashing.',
            howToUse: 'Pick brand/model -> Check official download source or drop a file to verify SHA-256.',
            subGroupTitle: 'Firmware, Drivers & Crash Rescue',
            groupId: 'hardware',
            keywords: ['firmware', 'rom', 'stock', 'sha256'],
          },
          {
            id: 'drivers',
            label: 'USB Driver & udev Setup',
            shortTag: 'Fix Windows WinUSB & Linux udev',
            description: 'One-click Linux udev permission rules and Windows WinUSB driver setup guides.',
            plainSummary: 'Resolves USB permission and driver-claim errors on Windows and Linux.',
            howToUse: 'Pick your OS -> Download or copy the setup script -> Run as Admin -> Replug device.',
            subGroupTitle: 'Firmware, Drivers & Crash Rescue',
            groupId: 'hardware',
            keywords: ['driver', 'udev', 'winusb', 'usb'],
          },
          {
            id: 'hardware',
            label: 'Hardware Triage Toolkit',
            shortTag: 'Modem Check & Recovery Jumps',
            description: 'Low-level device triage, modem diagnostics, and quick recovery shortcuts.',
            plainSummary: 'Diagnose baseband/signal issues, sensor faults, and jump directly to recovery modes.',
            howToUse: 'Connect phone -> Pick problem area -> Run targeted triage check.',
            subGroupTitle: 'Firmware, Drivers & Crash Rescue',
            groupId: 'hardware',
            keywords: ['hardware', 'triage', 'modem'],
          },
          {
            id: 'crash',
            label: 'Crash Forensic Blackbox',
            shortTag: 'Boot-Loop & Kernel Panic Triage',
            description: 'Capture kernel panics, ramoops, and native tombstones to diagnose boot loops.',
            plainSummary: 'Extracts Android crash memory (ramoops/pstore) to isolate software vs hardware boot-loops.',
            howToUse: 'Connect via ADB -> Click Extract Blackbox -> Inspect panic and thermal warnings.',
            subGroupTitle: 'Firmware, Drivers & Crash Rescue',
            groupId: 'hardware',
            keywords: ['crash', 'panic', 'bootloop', 'tombstone', 'ramoops'],
          },
          {
            id: 'scripts',
            label: 'Standalone Daemons & Scripts',
            shortTag: 'Export Bash / Python / Boot Scripts',
            description: 'Generate ready-to-run shell/ADB automation scripts tuned to the active device profile.',
            plainSummary: 'Exports Bash, Python, and Android BootReceiver scripts for offline automation.',
            howToUse: 'Pick script format -> Copy or download generated script.',
            subGroupTitle: 'Firmware, Drivers & Crash Rescue',
            groupId: 'hardware',
            keywords: ['script', 'bash', 'daemon', 'generator'],
          },
        ],
      },
    ],
  },
  {
    id: 'fleet',
    indexLabel: '04',
    title: 'Fleet & Field Labs',
    shortTitle: 'Fleet & Labs',
    summary: 'Stage racks of up to 16 phones in parallel, push carrier APNs, eSIMs & split-APKs, and access specialized RF, automotive, and WLAN labs.',
    defaultTab: 'bulk',
    subGroups: [
      {
        id: 'depot_batch',
        title: 'Multi-Device & Depot Operations',
        description: 'Parallel 16-port USB hub staging, warehouse throughput, bulk APK sideloading, and carrier provisioning.',
        tools: [
          {
            id: 'bulk',
            label: '16-Port Batch Hub',
            shortTag: 'Parallel Multi-Device USB Hub',
            description: 'Monitor up to 16 phones simultaneously over USB/ADB with parallel batch actions.',
            plainSummary: 'Stage, install, or wipe up to 16 connected phones at once on a powered USB hub.',
            howToUse: 'Plug phones into USB hub -> Scan Hub -> Run Batch Execute across all active ports.',
            subGroupTitle: 'Multi-Device & Depot Operations',
            groupId: 'fleet',
            keywords: ['batch', 'bulk', '16-port', 'hub', 'parallel', 'fleet'],
          },
          {
            id: 'depot-ops',
            label: 'Enterprise Depot Ops',
            shortTag: 'Warehouse Kitting & SLA Bench',
            description: 'High-volume warehouse staging workbench with batch labeling and SLA tracking.',
            plainSummary: 'Shop-floor depot view combining batch staging, barcode stickers, and SLA tracking.',
            howToUse: 'Select active batch job -> Step through intake, stage, and sticker printing.',
            subGroupTitle: 'Multi-Device & Depot Operations',
            groupId: 'fleet',
            keywords: ['depot', 'enterprise', 'warehouse', 'kitting'],
          },
          {
            id: 'warehouse-hud',
            label: 'Warehouse Multi-Bench',
            shortTag: 'Shift Throughput & Packing CSV',
            description: 'Live shift throughput, CSV pallet manifests, and multi-bench floor metrics.',
            plainSummary: 'Tracks completed devices per shift and exports clean CSV packing manifests.',
            howToUse: 'Monitor live throughput -> Click Export Manifest CSV at shift end.',
            subGroupTitle: 'Multi-Device & Depot Operations',
            groupId: 'fleet',
            keywords: ['warehouse', 'hud', 'manifest', 'bench', 'kpi'],
          },
          {
            id: 'apk',
            label: 'Bulk Split-APK Sideload',
            shortTag: 'Install .APK / .APKS + Auto-Grant',
            description: 'Stream multi-split APK bundles with automatic runtime permission grants.',
            plainSummary: 'Sideloads regular APKs or split bundles over USB and auto-grants runtime permissions.',
            howToUse: 'Connect via ADB -> Select .apk/.apks files -> Click Sideload Bundle.',
            subGroupTitle: 'Multi-Device & Depot Operations',
            groupId: 'fleet',
            keywords: ['apk', 'sideload', 'split', 'install'],
          },
          {
            id: 'fleet-settings',
            label: 'Fleet Settings Standardizer',
            shortTag: 'Animations · Stay Awake · Locale',
            description: 'Enforce standardized display, timezone, keyboard, and network defaults across racks.',
            plainSummary: 'Applies shop defaults in one click: fast animations, stay awake on USB, and timezone.',
            howToUse: 'Select desired settings -> Click Apply Standards.',
            subGroupTitle: 'Multi-Device & Depot Operations',
            groupId: 'fleet',
            keywords: ['settings', 'standardize', 'locale', 'timezone'],
          },
          {
            id: 'apn',
            label: '5G Carrier APN Profiles',
            shortTag: 'Telstra · Optus · Vodafone · Global',
            description: 'One-click carrier APN profiles for Australian and international 5G networks.',
            plainSummary: 'Injects verified 4G/5G APN settings to restore mobile data instantly.',
            howToUse: 'Connect phone -> Pick carrier -> Push APN.',
            subGroupTitle: 'Multi-Device & Depot Operations',
            groupId: 'fleet',
            keywords: ['apn', '5g', 'telstra', 'optus', 'vodafone', 'carrier'],
          },
          {
            id: 'esim',
            label: 'Fleet eSIM Manager',
            shortTag: 'GSMA SGP.22 eUICC Profiles',
            description: 'Inspect eUICC EID numbers and prepare batch eSIM activation codes.',
            plainSummary: 'Checks eSIM capability, reads EID, and queues carrier SM-DP+ activations.',
            howToUse: 'Connect phone -> Read EID -> Paste carrier activation code.',
            subGroupTitle: 'Multi-Device & Depot Operations',
            groupId: 'fleet',
            keywords: ['esim', 'sim', 'lpa', 'euicc'],
          },
        ],
      },
      {
        id: 'field_security_labs',
        title: 'Authorized Hardware & Field Labs',
        description: 'Specialized bench integrations for RF, automotive OBD-II, WLAN audits, and encrypted relay tunnels.',
        tools: [
          {
            id: 'flipper-zero',
            label: 'Flipper Zero Lab',
            shortTag: 'WebSerial CLI & RF Inspector',
            description: 'Browser WebSerial CLI for Flipper Zero plus Sub-GHz/IR/NFC file inspection.',
            plainSummary: 'Connect a Flipper Zero over USB in Chrome to run CLI commands or inspect .sub/.nfc/.ir captures.',
            howToUse: 'Plug Flipper Zero in via USB-C -> Connect WebSerial -> Run commands or drop files.',
            subGroupTitle: 'Authorized Hardware & Field Labs',
            groupId: 'fleet',
            keywords: ['flipper', 'rf', 'nfc', 'ir', 'serial'],
          },
          {
            id: 'wifi-pineapple',
            label: 'WiFi Pineapple Defense',
            shortTag: 'WLAN Evil-Twin & PMF Audit',
            description: 'Authorized wireless security audit, Evil-Twin detection, and handset Wi-Fi posture checks.',
            plainSummary: 'Blue-team Wi-Fi audit to flag rogue hotspots and check handset 802.11w PMF security.',
            howToUse: 'Paste or scan Wi-Fi BSSID data -> Review security posture flags.',
            subGroupTitle: 'Authorized Hardware & Field Labs',
            groupId: 'fleet',
            keywords: ['wifi', 'pineapple', 'wlan', 'audit'],
          },
          {
            id: 'autel-km100x',
            label: 'Autel KM100X OBD-II',
            shortTag: 'NASTF VSP VIN & OBD-II Bench',
            description: 'Authorized automotive locksmith work-order gate, ISO 3779 VIN lookup, and OBD-II telemetry.',
            plainSummary: 'Decodes 17-digit VINs, logs NASTF work orders, and reads ELM327/Autel OBD-II state.',
            howToUse: 'Enter 17-character VIN & work-order consent -> Decode vehicle specs.',
            subGroupTitle: 'Authorized Hardware & Field Labs',
            groupId: 'fleet',
            keywords: ['autel', 'obd', 'vin', 'car', 'automotive'],
          },
          {
            id: 'hackerschoice',
            label: 'THC / gsocket Lab',
            shortTag: 'Encrypted Remote Relay Tunnel',
            description: 'Encrypted gsocket peer relay guide and remote ADB tunnel toolkit.',
            plainSummary: 'Sets up an encrypted peer-to-peer relay tunnel across NAT/firewalls for remote ADB.',
            howToUse: 'Generate shared secret -> Run gsocket relay on both ends -> Forward ADB port.',
            subGroupTitle: 'Authorized Hardware & Field Labs',
            groupId: 'fleet',
            keywords: ['gsocket', 'thc', 'tunnel', 'remote'],
          },
          {
            id: 'sec-defense',
            label: 'Ethical SecOps & Defense',
            shortTag: 'Defensive Phone & Network Check',
            description: 'Defensive posture scanner, read-only Nmap triage, and sandbox countermeasures.',
            plainSummary: 'Defensive security audit checking test phones and bench networks for exposed ports.',
            howToUse: 'Pick a defensive audit preset -> Review open ports and security checks.',
            subGroupTitle: 'Authorized Hardware & Field Labs',
            groupId: 'fleet',
            keywords: ['security', 'defense', 'blue-team', 'nmap'],
          },
        ],
      },
    ],
  },
  {
    id: 'compliance',
    indexLabel: '05',
    title: 'Forensics & Compliance',
    shortTitle: 'Compliance',
    summary: 'Read-only DFIR forensic extraction, .UFD SQLite inspection, Google Play policy audits, technician training, and legal governance.',
    defaultTab: 'forensics',
    subGroups: [
      {
        id: 'dfir_forensics',
        title: 'DFIR Forensics & Custody',
        description: 'Read-only logical extraction, SQLite WASM parsing, and tamper-evident SHA-256 custody chains.',
        tools: [
          {
            id: 'forensics',
            label: 'DFIR Logical Extractor',
            shortTag: 'Read-Only Call / SMS / Evidence Pull',
            description: 'Authorized read-only logical capture of call logs, SMS, Wi-Fi config, and SHA-256 seals.',
            plainSummary: 'Pulls call logs, texts, and Wi-Fi info in strict read-only mode with SHA-256 custody seals.',
            howToUse: 'Connect authorized phone -> Select data items -> Export hashed report.',
            subGroupTitle: 'DFIR Forensics & Custody',
            groupId: 'compliance',
            keywords: ['forensics', 'dfir', 'extract', '800-101'],
          },
          {
            id: 'forensic-ufd',
            label: 'ForensicStage .UFD Suite',
            shortTag: 'Inspect .UFD Images & SQLite DBs',
            description: 'Full examiner workspace for .UFD image hashing, SQLite exploration, and custody PDFs.',
            plainSummary: 'Open .UFD evidence packages, query SQLite databases in-browser, and sign custody PDFs.',
            howToUse: 'Drop a .UFD folder/image -> Browse SQLite tables or verify SHA-256 hashes.',
            subGroupTitle: 'DFIR Forensics & Custody',
            groupId: 'compliance',
            keywords: ['ufd', 'sqlite', 'custody', 'forensicstage'],
          },
        ],
      },
      {
        id: 'governance_legal',
        title: 'Compliance, Training & Release',
        description: 'Google Play policy scanner, LMS certification training, non-liability terms, and enterprise licensing.',
        tools: [
          {
            id: 'compliance',
            label: 'Policy 4.14 Audit',
            shortTag: 'Safe Wording & Store Compliance',
            description: 'Automated terminology linter ensuring Google Play and enterprise safety compliance.',
            plainSummary: 'Audits wording and checklists for Google Play and enterprise policy compliance.',
            howToUse: 'Click Run Policy Check -> Verify all checks pass.',
            subGroupTitle: 'Compliance, Training & Release',
            groupId: 'compliance',
            keywords: ['compliance', 'policy', 'audit', 'play'],
          },
          {
            id: 'lms',
            label: 'Training & LMS',
            shortTag: 'Lessons, Quizzes & Tech Certs',
            description: 'Operator training modules, interactive labs, assessments, and completion certificates.',
            plainSummary: 'Technician training lessons, short quizzes, and printable completion certificates.',
            howToUse: 'Select a lesson -> Complete quiz to issue a certificate.',
            subGroupTitle: 'Compliance, Training & Release',
            groupId: 'compliance',
            keywords: ['lms', 'training', 'learn', 'quiz', 'course'],
          },
          {
            id: 'legal',
            label: 'Legal & Non-Liability',
            shortTag: 'Owner Permission & Safe-Use Rules',
            description: 'Review device ownership authorization requirements, AOSP license disclosures, and safe-use terms.',
            plainSummary: 'Ownership authorization rules and safe-use terms for servicing authorized devices.',
            howToUse: 'Review terms -> Confirm authorized ownership.',
            subGroupTitle: 'Compliance, Training & Release',
            groupId: 'compliance',
            keywords: ['legal', 'terms', 'disclaimer', 'authorization'],
          },
          {
            id: 'playstore',
            label: 'Play Store Packaging',
            shortTag: 'Release .AAB Build Checklist',
            description: 'Pre-flight checklist and Android App Bundle (.aab) build packaging guide.',
            plainSummary: 'Pre-flight release checklist for packaging the companion Android app (.aab).',
            howToUse: 'Follow the signing and permission checklist before publishing.',
            subGroupTitle: 'Compliance, Training & Release',
            groupId: 'compliance',
            keywords: ['playstore', 'aab', 'apk', 'publish', 'release'],
          },
          {
            id: 'outreach',
            label: 'Enterprise Outreach',
            shortTag: 'VIP Passes & Team Pilots',
            description: 'Manage enterprise VIP licensing, pilot proposals, and outreach dispatch receipts.',
            plainSummary: 'Manage team VIP keys, pilot shop rollouts, and enterprise licensing setups.',
            howToUse: 'Generate or enter a VIP pilot pass and track rollout receipts.',
            subGroupTitle: 'Compliance, Training & Release',
            groupId: 'compliance',
            keywords: ['outreach', 'vip', 'enterprise', 'license'],
          },
        ],
      },
    ],
  },
];

export const WORKSPACE_GROUPS: WorkspaceGroupDefinition[] = RAW_GROUPS;

export const ALL_WORKSPACE_TOOLS: WorkspaceToolItem[] = RAW_GROUPS.flatMap((g) =>
  g.subGroups.flatMap((sg) => sg.tools)
);

const TAB_ALIAS_MAP: Partial<Record<TabKey, TabKey>> = {
  single: 'staging',
  fleet: 'bulk',
  flashing: 'fastboot',
  refurb: 'nist',
  webadb: 'unified-adb',
  terminal: 'unified-adb',
  usb: 'unified-adb',
  dev: 'sdk-oem',
  'oem-api': 'sdk-oem',
  policy: 'compliance',
};

export function resolveCanonicalTab(tab: TabKey): TabKey {
  return TAB_ALIAS_MAP[tab] ?? tab;
}

export function findToolEntry(tab: TabKey): WorkspaceToolItem | undefined {
  const canonical = resolveCanonicalTab(tab);
  return ALL_WORKSPACE_TOOLS.find((t) => t.id === canonical);
}

export function findGroupForTab(tab: TabKey): WorkspaceGroupDefinition {
  const canonical = resolveCanonicalTab(tab);
  const found = WORKSPACE_GROUPS.find((g) =>
    g.subGroups.some((sg) => sg.tools.some((t) => t.id === canonical))
  );
  return found ?? WORKSPACE_GROUPS[0];
}

export function findSubGroupForTab(tab: TabKey): WorkspaceSubGroup | undefined {
  const canonical = resolveCanonicalTab(tab);
  for (const grp of WORKSPACE_GROUPS) {
    const sg = grp.subGroups.find((sub) => sub.tools.some((t) => t.id === canonical));
    if (sg) return sg;
  }
  return undefined;
}

export function getGroupDefinition(groupId: WorkspaceGroupId): WorkspaceGroupDefinition {
  return WORKSPACE_GROUPS.find((g) => g.id === groupId) ?? WORKSPACE_GROUPS[0];
}

function normalizeWorkspaceSearchText(text: string): string {
  return text.toLowerCase().replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function searchWorkspaceTools(query: string): WorkspaceToolItem[] {
  const q = normalizeWorkspaceSearchText(query);
  if (!q) return ALL_WORKSPACE_TOOLS;
  return ALL_WORKSPACE_TOOLS.filter((tool) => {
    const haystack = normalizeWorkspaceSearchText(
      [
        tool.label,
        tool.description,
        tool.plainSummary,
        tool.howToUse,
        tool.shortTag,
        tool.subGroupTitle,
        tool.id,
        ...tool.keywords,
      ].join(' ')
    );
    return haystack.includes(q);
  });
}
