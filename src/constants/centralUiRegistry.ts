/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Canonical Central UI Registry linking every specialized modal, utility,
 * hardware flasher, diagnostic overlay, and governance workflow in PowerStage Pro
 * into the single Central Command UI ('master-menu').
 */

export type CentralModalActionId =
  // Delivery, Bridges & Drivers
  | 'command_bus'
  | 'serial_bridge'
  | 'wireless_mdns'
  | 'driver_installer'
  | 'windows_driver_fix'
  | 'adb_conflict'
  | 'connection_history'
  | 'warehouse_policy'
  // Target Device, Silicon & Flashing
  | 'bootrom_lab'
  | 'samsung_odin'
  | 'mtk_brom'
  | 'recovery_triage'
  | 'factory_reset'
  | 'apple_ios'
  | 'itunes_unpair'
  | 'oem_expansion'
  | 'barcode_scanner'
  // Provisioning, ADB & Elevated Privileges
  | 'elevated_permissions'
  | 'security'
  | 'trigger_settings'
  | 'custom_wizards'
  | 'mdm_provisioner'
  | 'kiosk_builder'
  | 'bulk_apk'
  | 'webapk_link'
  | 'esim_manager'
  | 'fleet_settings'
  | 'apn_provisioner'
  // Hardware QC, Telemetry & Live Control
  | 'diagnostics'
  | 'qc_suite'
  | 'parts_serials'
  | 'charging_pd'
  | 'crash_blackbox'
  | 'crash_triage'
  | 'screen_mirror'
  | 'android_sysinternals'
  | 'velocity_lab'
  // Forensics, Wipe & Compliance
  | 'nist_wipe'
  | 'blacklist_imei'
  | 'resale_certs'
  | 'asset_labels'
  | 'dfir_forensics'
  | 'adisa_dossier'
  | 'acquisition_dossier'
  // AI, API, Licensing & Docs
  | 'ai_copilot'
  | 'api_studio'
  | 'vip_trial'
  | 'iap_licensing'
  | 'industry_matrix'
  | 'testing_guide'
  | 'tutorial'
  | 'play_store_guide'
  | 'legal_disclaimer';

export type CentralModalDomainId =
  | 'delivery'
  | 'hardware_flash'
  | 'provisioning'
  | 'telemetry_qc'
  | 'forensics_wipe'
  | 'ai_platform';

export interface CentralModalDomainMeta {
  id: CentralModalDomainId;
  label: string;
}

export interface CentralModalLauncherItem {
  id: CentralModalActionId;
  domain: CentralModalDomainId;
  label: string;
  shortTag: string;
  description: string;
  plainSummary: string;
  howToUse: string;
  keywords: string[];
}

export const CENTRAL_MODAL_DOMAINS: CentralModalDomainMeta[] = [
  { id: 'delivery', label: 'Connections & Drivers' },
  { id: 'hardware_flash', label: 'Chips, iPhone & Flashing' },
  { id: 'provisioning', label: 'ADB, MDM & Admin Rights' },
  { id: 'telemetry_qc', label: 'QC Tests, Mirror & Logs' },
  { id: 'forensics_wipe', label: 'Wipe, Forensics & Certs' },
  { id: 'ai_platform', label: 'AI, API & Guides' },
];

export const ALL_CENTRAL_MODAL_LAUNCHERS: CentralModalLauncherItem[] = [
  // 1. Delivery & Drivers
  {
    id: 'command_bus',
    domain: 'delivery',
    label: 'Dual-Plane Command Bus',
    shortTag: 'Ctrl+K · PC + Phone Terminal',
    description: 'Dispatch simultaneous Host PC OS and connected handset commands from anywhere.',
    plainSummary: 'Quick-fire universal terminal (Ctrl+K) that talks to both your computer AND the phone at the same time.',
    howToUse: 'Open it (or press Ctrl+K) -> Prefix with "host:" for your PC or type ADB commands straight for the phone -> Hit Enter.',
    keywords: ['command bus', 'ctrl+k', 'dual plane', 'shell', 'host', 'adb'],
  },
  {
    id: 'serial_bridge',
    domain: 'delivery',
    label: 'WebSerial UART / COM Bridge',
    shortTag: 'COM Port · Modem AT Wire',
    description: 'Connect over WebSerial COM ports for Samsung AT modem and bootloader UART consoles.',
    plainSummary: 'Lets Chrome talk over old-school COM/Serial ports — clutch for sending AT modem codes to wake up locked phones.',
    howToUse: 'Plug phone in -> Open this tool -> Pick your baud rate -> Click Connect and choose the USB Modem/COM port.',
    keywords: ['serial', 'uart', 'com', 'at', 'modem', 'baud'],
  },
  {
    id: 'wireless_mdns',
    domain: 'delivery',
    label: 'Wireless mDNS ADB Pairing',
    shortTag: 'Wi-Fi · 6-Digit Pair PIN',
    description: 'Pair Android 11+ wireless debugging ports over local Wi-Fi without cables.',
    plainSummary: 'Go completely cable-free! Links your computer to Android 11+ phones over the same Wi-Fi using the 6-digit code.',
    howToUse: 'On phone: Settings -> Developer Options -> Wireless Debugging -> Tap "Pair with pairing code" -> Type IP, Port & PIN here.',
    keywords: ['wireless', 'mdns', 'wifi', 'adb pair', 'tls'],
  },
  {
    id: 'driver_installer',
    domain: 'delivery',
    label: 'Linux udev & Virtual COM Setup',
    shortTag: 'Linux USB Rules · No Root Nag',
    description: 'Generate 51-powerstage.rules and bind Qualcomm 9008, Odin, and ADB USB descriptors.',
    plainSummary: 'Stops Linux from saying "Permission Denied" every time you plug in a phone or Qualcomm/Odin device.',
    howToUse: 'Open this -> Copy the one-liner command -> Paste it into your Linux terminal once -> Unplug and replug the phone.',
    keywords: ['driver', 'linux', 'udev', 'com', 'usb', 'modemmanager'],
  },
  {
    id: 'windows_driver_fix',
    domain: 'delivery',
    label: 'Windows WinUSB Auto-Claim Fix',
    shortTag: 'Fix Windows USB "Access Denied"',
    description: 'Resolve Windows kernel driver claims blocking Chrome WebUSB ADB, Odin, and Fastboot.',
    plainSummary: 'Fixes the #1 Windows headache where Windows hogs the USB cable and blocks Chrome from seeing your phone.',
    howToUse: 'Open -> Download/copy the WinUSB fix script (or follow the 3-click Zadig guide) -> Run once -> Reconnect WebUSB.',
    keywords: ['windows', 'winusb', 'driver', 'claim', 'adb', 'fastboot'],
  },
  {
    id: 'adb_conflict',
    domain: 'delivery',
    label: 'ADB & WebUSB Conflict Resolver',
    shortTag: 'Kick Out Hogging Apps',
    description: 'Detect and clear competing desktop adb.exe or OEM suite locks holding USB interfaces.',
    plainSummary: 'If Smart Switch, Odin, or background adb.exe is hogging your phone cable, this shows you how to kick it off.',
    howToUse: 'Open when WebUSB fails to claim your phone -> Run the cleanup command shown ("adb kill-server") -> Try connecting again.',
    keywords: ['conflict', 'adb', 'kill-server', 'webusb', 'busy'],
  },
  {
    id: 'connection_history',
    domain: 'delivery',
    label: 'Connection History & USB Logs',
    shortTag: 'Receipt Log · What Failed & Why',
    description: 'Inspect past USB attach/pair events, handshake failures, and transport latencies.',
    plainSummary: 'Your USB black-box receipt log — shows every plug-in, drop, and handshake error in plain sight.',
    howToUse: 'Open whenever a phone keeps dropping -> Read the top red/amber entry to see which step timed out.',
    keywords: ['connection', 'history', 'logs', 'errors', 'usb'],
  },
  {
    id: 'warehouse_policy',
    domain: 'delivery',
    label: '16-Port Warehouse Auto-Policy',
    shortTag: 'Skip Chrome USB Popups Forever',
    description: 'Generate Chrome/Edge Enterprise USB auto-permission policies for multi-port depots.',
    plainSummary: 'For busy desks with lots of phones: stops Chrome from popping the "Select a USB device" box every single time.',
    howToUse: 'Open -> Grab the Windows Registry / macOS plist file -> Apply as admin -> Restart Chrome for zero-click USB.',
    keywords: ['warehouse', '16-port', 'policy', 'chrome', 'auto-permission'],
  },

  // 2. Silicon, iOS & Flash
  {
    id: 'bootrom_lab',
    domain: 'hardware_flash',
    label: 'Silicon BootROM & Glitch Lab',
    shortTag: 'Deep Chip Recovery (EDL/BROM)',
    description: 'Low-level SoC BootROM fault inspection, handshake diagnostics, and emergency loaders.',
    plainSummary: 'Deep-level chip rescue bench for dead/bricked phones stuck before Android even starts booting.',
    howToUse: 'Put the dead phone in EDL/BROM/DFU button combo -> Plug in USB -> Pick chip family -> Run handshake check.',
    keywords: ['bootrom', 'brom', 'edl', 'dfu', 'glitch', 'soc'],
  },
  {
    id: 'samsung_odin',
    domain: 'hardware_flash',
    label: 'Samsung Odin & LOKE Flasher',
    shortTag: 'Flash Samsung Firmware in Browser',
    description: 'Stream 4-file Samsung tarballs and PIT partition geometry directly over WebUSB.',
    plainSummary: 'Flash official Samsung Galaxy firmware (BL/AP/CP/CSC) straight from Chrome — no legacy Windows Odin app needed.',
    howToUse: 'Boot Samsung into teal Download Mode -> Plug USB -> Connect -> Load your .tar.md5 files -> Hit Flash.',
    keywords: ['odin', 'samsung', 'loke', 'download mode', 'pit', 'tar'],
  },
  {
    id: 'mtk_brom',
    domain: 'hardware_flash',
    label: 'MediaTek & UniSoC BROM Utility',
    shortTag: 'MediaTek Chip Unbrick & Backup',
    description: 'Handshake MediaTek Dimensity/Helio and UniSoC BootROM targets and dump NVRAM.',
    plainSummary: 'Talks straight to MediaTek & UniSoC chips at boot to unbrick devices or back up critical IMEI/NVRAM data.',
    howToUse: 'Power phone completely OFF -> Hold Vol Up+Down while plugging USB -> Click Connect -> Back up or flash.',
    keywords: ['mtk', 'mediatek', 'unisoc', 'brom', 'nvram', 'seccfg'],
  },
  {
    id: 'recovery_triage',
    domain: 'hardware_flash',
    label: 'FRP, Knox & Recovery Triage',
    shortTag: 'Check Locks & Pick Repair Route',
    description: 'Multi-mode triage routing across Odin, Fastboot, OEM APIs, and ADB recovery.',
    plainSummary: 'Quickly checks what lock or soft-brick state a phone is stuck in and sends you to the exact right fix screen.',
    howToUse: 'Pick the symptoms the phone is showing -> Follow the recommended USB mode & button combo.',
    keywords: ['recovery', 'frp', 'knox', 'kg', 'triage'],
  },
  {
    id: 'factory_reset',
    domain: 'hardware_flash',
    label: 'PowerCore Factory Reset Engine',
    shortTag: 'Clean Wipe (Keep or Clear eSIM)',
    description: 'Execute controlled master reset with eSIM preservation options and custody seal.',
    plainSummary: 'Wipes a phone clean back to Day-1 factory state with options to keep the eSIM active so you do not lose data plans.',
    howToUse: 'Connect via ADB -> Pick whether to keep eSIM -> Confirm ownership -> Run wipe.',
    keywords: ['factory reset', 'master clear', 'wipe', 'esim', 'oobe'],
  },
  {
    id: 'apple_ios',
    domain: 'hardware_flash',
    label: 'Apple iOS usbmuxd & Lockdown',
    shortTag: 'iPhone / iPad USB Tool',
    description: 'Inspect Apple iOS/iPadOS lockdown state, pairing records, and supervised MDM options.',
    plainSummary: 'Plug-and-check dashboard for iPhones and iPads — sees battery/lock state and pushes Apple MDM profiles.',
    howToUse: 'Plug iPhone via Lightning/USB-C -> Tap "Trust" on iPhone -> Click Connect -> View info or push .mobileconfig.',
    keywords: ['apple', 'ios', 'iphone', 'ipad', 'usbmuxd', 'lockdown'],
  },
  {
    id: 'itunes_unpair',
    domain: 'hardware_flash',
    label: 'Apple iTunes Host Unpair Tool',
    shortTag: 'Reset "Trust This Computer"',
    description: 'Purge host trust/pairing certificates from attached iOS devices safely.',
    plainSummary: 'Wipes old "Trust This Computer" pairing records off an iPhone before handoff or resale.',
    howToUse: 'Plug in paired iPhone -> Open this tool -> Click Unpair to clear stored computer trust tokens cleanly.',
    keywords: ['itunes', 'unpair', 'apple', 'ios', 'trust', 'pairing'],
  },
  {
    id: 'oem_expansion',
    domain: 'hardware_flash',
    label: 'OEM Profile Expansion Studio',
    shortTag: 'Add New Phone Brands',
    description: 'Add and persist additional manufacturer setup packages, USB VID/PIDs, and launchers.',
    plainSummary: 'Got an obscure phone brand not listed in Step 2? Add its custom setup package here so PowerStage handles it.',
    howToUse: 'Open -> Enter Brand Name + its Setup Wizard package ID -> Save -> It immediately appears in Step 2.',
    keywords: ['oem', 'profile', 'manufacturer', 'setup package', 'expand'],
  },
  {
    id: 'barcode_scanner',
    domain: 'hardware_flash',
    label: 'Camera IMEI & Barcode Scanner',
    shortTag: 'Scan Box Sticker with Webcam',
    description: 'Scan device IMEI/serial barcodes via webcam to feed Blacklist or NIST wipe queues.',
    plainSummary: 'Use your laptop webcam to zap IMEI barcodes off phone boxes instead of typing 15 digits by hand.',
    howToUse: 'Open -> Allow webcam -> Hold phone box or *#06# barcode up -> Copies IMEI straight into Audit/Wipe tools.',
    keywords: ['barcode', 'scanner', 'imei', 'qr', 'camera'],
  },

  // 3. Provisioning, ADB & Privileges
  {
    id: 'elevated_permissions',
    domain: 'provisioning',
    label: 'Elevated Permissions & Windows UAC Center',
    shortTag: 'Full Admin · 17 Grants · UAC',
    description: 'Windows UAC audit & -Verb RunAs elevation, Device Owner dpm, 17 Android pm/appops grants, browser wake lock, and OS admin scripts.',
    plainSummary: 'God-mode permission hub! Elevates your Windows PC (UAC Admin), keeps browser awake, and gives PowerStage all 17 Android admin powers.',
    howToUse: 'Use the top tabs: Check Windows UAC -> Run "Grant All 17 Android Permissions" -> Download OS scripts if Chrome blocks USB.',
    keywords: ['elevated', 'permissions', 'uac', 'user account control', 'runas', 'integrity', 'admin', 'root', 'dpm', 'appops', 'pm grant'],
  },
  {
    id: 'security',
    domain: 'provisioning',
    label: 'Device Security & Lockscreens',
    shortTag: 'PIN · Lock · Security Flags',
    description: 'Configure lockscreen posture, passcodes, keystore flags, and instant lock triggers.',
    plainSummary: 'Quick controls to check PIN/biometric status, lock a staged phone immediately, or verify encryption.',
    howToUse: 'Connect phone via ADB -> Open -> Inspect lock status or trigger instant lock / policy checks.',
    keywords: ['security', 'lockscreen', 'pin', 'biometric', 'keyguard'],
  },
  {
    id: 'trigger_settings',
    domain: 'provisioning',
    label: 'Setup Exit Trigger Config',
    shortTag: 'When to Auto-Skip Setup',
    description: 'Configure auto-exit behavior, confirmation rules, and boot watcher reaction timing.',
    plainSummary: 'Pick the exact moment PowerStage skips the Welcome setup screen (instantly on boot, after X seconds, or on app launch).',
    howToUse: 'Open -> Pick Immediate, Timer Delay, or App Trigger -> Save -> Future scripts and Stage clicks obey this timing.',
    keywords: ['trigger', 'oobe', 'exit', 'auto-dismiss', 'boot watcher'],
  },
  {
    id: 'custom_wizards',
    domain: 'provisioning',
    label: 'Custom Setup Wizard Targets',
    shortTag: 'Target Specific Setup APKs',
    description: 'Add, enable, or disable custom OEM Setup Wizard APK package targets.',
    plainSummary: 'Lets you tweak the exact list of setup wizard apps PowerStage shuts down when exiting Day-0 setup.',
    howToUse: 'Open -> Check/uncheck packages or add a new package ID -> Close and run Setup Exit.',
    keywords: ['custom', 'wizard', 'packages', 'oobe', 'arm'],
  },
  {
    id: 'mdm_provisioner',
    domain: 'provisioning',
    label: 'Enterprise MDM & 6-Tap QR Hub',
    shortTag: '6-Tap Welcome QR Generator',
    description: 'Build Android Enterprise 6-Tap enrollment QR payloads and DPC provisioning extras.',
    plainSummary: 'Turns any phone straight out of the box into a company-managed device just by tapping the Welcome screen 6 times.',
    howToUse: 'Pick your MDM (Intune, SOTI, etc.) & Wi-Fi -> Tap blank Welcome screen 6x on phone -> Scan the QR code shown here.',
    keywords: ['mdm', 'uem', '6-tap', 'qr', 'intune', 'soti', 'knox'],
  },
  {
    id: 'kiosk_builder',
    domain: 'provisioning',
    label: 'DPC Single-App Kiosk Builder',
    shortTag: 'Lock Phone to 1 App',
    description: 'Package lock-task kiosk policies and generate provisioning QR bundles.',
    plainSummary: 'Locks a tablet or phone onto a single app (like a store display or POS scanner) so users cannot exit to settings.',
    howToUse: 'Enter the one app package name you want locked -> Generate the QR / policy -> Scan on reset phone.',
    keywords: ['kiosk', 'dpc', 'locktask', 'admin', 'qr'],
  },
  {
    id: 'bulk_apk',
    domain: 'provisioning',
    label: 'Bulk Multi-Split APK Sideload',
    shortTag: 'Install APKs + Auto Permissions',
    description: 'Stream split APKs over ADB with automatic runtime permission pre-grants.',
    plainSummary: 'Drag and drop regular or split (.apks/.apk) apps straight onto the phone over USB with permissions pre-approved.',
    howToUse: 'Connect via ADB -> Open -> Pick your .apk file(s) -> Click Install -> App appears on phone ready to open.',
    keywords: ['apk', 'sideload', 'split', 'install', 'bundle'],
  },
  {
    id: 'webapk_link',
    domain: 'provisioning',
    label: 'WebAPK Link & Instant QR Push',
    shortTag: 'Scan QR to Download APK',
    description: 'Generate instant APK install URLs, QR handoffs, and Chrome intent links.',
    plainSummary: 'Makes a quick QR code or Chrome link so any phone camera can scan it and download your staging app.',
    howToUse: 'Paste your APK download URL -> Show the QR code -> Point phone camera at it to install without a PC.',
    keywords: ['webapk', 'qr', 'link', 'intent', 'install'],
  },
  {
    id: 'esim_manager',
    domain: 'provisioning',
    label: 'Fleet eSIM (eUICC) LPA Manager',
    shortTag: 'Check & Load Carrier eSIMs',
    description: 'Query EID slots and push carrier eSIM activation codes to managed fleets.',
    plainSummary: 'Reads the phone eSIM chip ID (EID) and helps prep or push digital SIM activation codes — no tiny plastic SIM tray.',
    howToUse: 'Connect phone -> Read EID -> Paste carrier SM-DP+ activation code -> Push eSIM config.',
    keywords: ['esim', 'euicc', 'lpa', 'sm-dp+', 'carrier'],
  },
  {
    id: 'fleet_settings',
    domain: 'provisioning',
    label: 'Fleet UX & Density Standardizer',
    shortTag: 'Speed Up UI · Stay Awake · DPI',
    description: 'Standardize animation scales, screen density DPI, USB stay-awake, and NTP clock.',
    plainSummary: 'Makes phones feel snappy and consistent in 1 click (0.5x fast animations, screen stays awake on USB, accurate clock).',
    howToUse: 'Connect phone -> Pick your preset speed/DPI/timeout -> Hit Apply -> Settings update live immediately.',
    keywords: ['fleet', 'settings', 'density', 'dpi', 'animation', 'stay awake'],
  },
  {
    id: 'apn_provisioner',
    domain: 'provisioning',
    label: 'Carrier 5G & CBRS APN Injector',
    shortTag: 'Fix Mobile Data / 5G Settings',
    description: 'Inject verified 5G MVNO and private CBRS Band 48 APN records into telephony DB.',
    plainSummary: 'Fixes "No Mobile Data" issues by pushing the exact Telstra, Optus, Vodafone, or private 5G APN settings.',
    howToUse: 'Pick your carrier from the list -> Click Apply -> Phone gets working cellular data settings.',
    keywords: ['apn', '5g', 'cbrs', 'telstra', 'optus', 'carrier'],
  },

  // 4. QC, Mirror & Telemetry
  {
    id: 'diagnostics',
    domain: 'telemetry_qc',
    label: 'Pre-Flight Hardware Diagnostics',
    shortTag: 'Quick Specs & Health Check',
    description: 'Audit device SDK level, RAM, free storage, and pre-staging compatibility thresholds.',
    plainSummary: 'Quick 5-second vitals check: tells you Android version, RAM, free storage, and if the phone is ready for staging.',
    howToUse: 'Connect phone -> Open -> Review green/amber pass checks before starting bulk installs.',
    keywords: ['diagnostics', 'compatibility', 'pre-flight', 'specs', 'ram'],
  },
  {
    id: 'qc_suite',
    domain: 'telemetry_qc',
    label: '30-Point Hardware QC Suite',
    shortTag: 'Test Screen, Touch, Mic & Camera',
    description: 'Interactive 30-point inspection bench covering touch digitizer, mics, cameras, and IMU.',
    plainSummary: 'Full check-up bench for buying, selling, or refurbishing phones — tests dead touch spots, speakers, mics, and cameras.',
    howToUse: 'Connect phone -> Step through each card (Swipe grid, Mic test, Camera test) -> Generates Pass/Fail grade.',
    keywords: ['qc', 'quality', 'test', 'touch', 'audio', 'sensors'],
  },
  {
    id: 'parts_serials',
    domain: 'telemetry_qc',
    label: 'OEM Parts & NVRAM Auditor',
    shortTag: 'Spot Fake / Swapped Parts',
    description: 'Verify genuine OEM component serialization against tampering or aftermarket swaps.',
    plainSummary: 'Checks serial numbers on the screen, battery, and cameras to spot non-genuine aftermarket swaps.',
    howToUse: 'Connect phone -> Run Audit -> Compare reported OEM part IDs against factory serial flags.',
    keywords: ['parts', 'serial', 'nvram', 'oem', 'bms', 'camera'],
  },
  {
    id: 'charging_pd',
    domain: 'telemetry_qc',
    label: 'Battery & USB-PD PPS Analyzer',
    shortTag: 'Live Watts, Volts & Fast Charge',
    description: 'Inspect real-time charging voltage, wattage curves, and USB-C CC pin resistance.',
    plainSummary: 'Shows exact real-time watts, volts, temperature, and whether USB-C fast charging (45W PPS) is actually working.',
    howToUse: 'Plug phone into USB-C charger/PC -> Open -> Watch live current/wattage numbers to spot bad ports or tired batteries.',
    keywords: ['battery', 'charging', 'usb-pd', 'pps', 'vbus', 'watt'],
  },
  {
    id: 'crash_blackbox',
    domain: 'telemetry_qc',
    label: 'Kernel Ramoops Crash Blackbox',
    shortTag: 'Why Did This Phone Boot-Loop?',
    description: 'Extract kernel panic logs, thermal trips, and native crash tombstones over ADB.',
    plainSummary: 'Reads the phone hidden crash blackbox so you can see WHY it keeps randomly rebooting or overheating.',
    howToUse: 'Connect shaky phone via ADB -> Open -> Click Pull Crash Logs -> Read plain root cause.',
    keywords: ['crash', 'blackbox', 'ramoops', 'pstore', 'tombstone', 'panic'],
  },
  {
    id: 'crash_triage',
    domain: 'telemetry_qc',
    label: 'AI Kernel Crash Diagnostician',
    shortTag: 'AI Explains Crash Logs + Fix',
    description: 'Analyze crash stack traces and dispatch targeted ADB remediation commands.',
    plainSummary: 'Paste ugly crash/logcat text here and let AI translate it into plain English plus give you the fix command.',
    howToUse: 'Open -> Click "Pull Live Logcat" or paste error text -> Click Analyze -> Run the suggested fix.',
    keywords: ['crash', 'ai', 'diagnostician', 'logcat', 'triage'],
  },
  {
    id: 'screen_mirror',
    domain: 'telemetry_qc',
    label: '60 FPS WebUSB Screen Mirror',
    shortTag: 'Control Broken-Screen Phone',
    description: 'Zero-latency browser screen mirror with touch injection for broken glass recovery.',
    plainSummary: 'Shows the phone screen right inside your browser AND lets you click/swipe with your mouse (clutch for cracked screens!).',
    howToUse: 'Connect via ADB -> Open -> Click Start Mirror -> Click anywhere on the phone image to tap on the real phone.',
    keywords: ['mirror', 'scrcpy', 'screen', 'touch', 'video', 'screenshot'],
  },
  {
    id: 'android_sysinternals',
    domain: 'telemetry_qc',
    label: 'Android Sysinternals Inspector',
    shortTag: 'Task Manager + Network Monitor',
    description: 'Inspect running processes, active sockets, open file descriptors, and boot receivers.',
    plainSummary: 'Like Windows Task Manager + Resource Monitor on steroids for Android — see every app running and talking online.',
    howToUse: 'Connect via ADB -> Open -> Switch tabs (Processes / Network / Boot Apps) to spot background bloat.',
    keywords: ['sysinternals', 'procexp', 'tcpview', 'lsof', 'autoruns', 'process'],
  },
  {
    id: 'velocity_lab',
    domain: 'telemetry_qc',
    label: 'Production Velocity & Takt Lab',
    shortTag: 'Shop Speed & Shift Planner',
    description: 'Model workstation takt-time, shift backlog clearance, and staging bottleneck metrics.',
    plainSummary: 'Simple calculator for repair shops/warehouses to see how many phones per hour your desk can finish.',
    howToUse: 'Adjust number of USB ports and minutes per phone -> See daily phone capacity instantly.',
    keywords: ['velocity', 'takt', 'throughput', 'warehouse', 'depot'],
  },

  // 5. Wipe, Forensics & Certs
  {
    id: 'nist_wipe',
    domain: 'forensics_wipe',
    label: 'NIST 800-88 Cryptographic Wipe',
    shortTag: 'Certified Erase + Wipe Proof',
    description: 'Execute cryptographic erasure and issue signed tamper-evident sanitization proof.',
    plainSummary: 'Permanently shreds user data to government/resale standards and gives you a signed proof receipt.',
    howToUse: 'Connect phone -> Verify serial/IMEI -> Click Execute Wipe -> Save the signed sanitization proof.',
    keywords: ['nist', 'wipe', 'erase', 'sanitize', 'keymint', 'dod'],
  },
  {
    id: 'blacklist_imei',
    domain: 'forensics_wipe',
    label: 'GSMA Blacklist & IMEI Auditor',
    shortTag: 'Check Lost / Stolen / Financed',
    description: 'Verify Luhn check digits, carrier finance blocks, and GSMA blacklist posture.',
    plainSummary: 'Checks an IMEI before you buy or resell a phone to catch typos, lost/stolen flags, or unpaid carrier locks.',
    howToUse: 'Type or scan the 15-digit IMEI -> Click Check -> Look for Clean vs Blacklisted/Financed status.',
    keywords: ['imei', 'gsma', 'blacklist', 'stolen', 'finance'],
  },
  {
    id: 'resale_certs',
    domain: 'forensics_wipe',
    label: 'Refurbisher Resale Certificate',
    shortTag: 'Printable Buyer Proof PDF',
    description: 'Generate customer-ready device grading & QC verification PDF certificates.',
    plainSummary: 'Creates a crisp, trustworthy PDF report card you can hand a buyer proving the phone passed QC and wipe checks.',
    howToUse: 'Fill in device model/IMEI & grade -> Click Export/Print PDF -> Hand it over or attach to your listing.',
    keywords: ['certificate', 'resale', 'grade', 'pdf', 'refurb'],
  },
  {
    id: 'asset_labels',
    domain: 'forensics_wipe',
    label: 'Thermal Asset Label Printer',
    shortTag: 'Print 2" Inventory Stickers',
    description: 'Render 2-inch Zebra ZPL & ESC/POS barcode asset tags for staged inventory.',
    plainSummary: 'Prints clean 2-inch barcode stickers (Zebra ZPL / thermal printers) to slap on staged phones or boxes.',
    howToUse: 'Enter asset tag/IMEI -> Preview sticker -> Send directly to your thermal printer or download ZPL.',
    keywords: ['label', 'thermal', 'zpl', 'barcode', 'printer', 'sticker'],
  },
  {
    id: 'dfir_forensics',
    domain: 'forensics_wipe',
    label: 'DFIR Mobile Logical Extractor',
    shortTag: 'Read-Only Evidence Capture',
    description: 'Read-only acquisition of messaging DBs, call logs, Wi-Fi PSKs, and custody hashes.',
    plainSummary: 'Safely pulls call logs, texts, and Wi-Fi info in read-only mode with SHA-256 tamper-proof hashes.',
    howToUse: 'Connect authorized phone -> Open -> Select evidence categories -> Export hashed bundle.',
    keywords: ['dfir', 'forensics', 'extract', 'sms', 'calls', 'custody'],
  },
  {
    id: 'adisa_dossier',
    domain: 'forensics_wipe',
    label: 'ADISA 8.0 & NIST Dossier',
    shortTag: 'Compliance Audit Bundle',
    description: 'Prepare ADISA Product Assurance & NIST SP 800-88 compliance evidence packages.',
    plainSummary: 'Packages up your wipe logs and security checklists into one clean folder for compliance auditors.',
    howToUse: 'Open -> Review compliance checklist -> Export JSON/PDF audit bundle.',
    keywords: ['adisa', 'dossier', 'audit', 'nist', 'compliance'],
  },
  {
    id: 'acquisition_dossier',
    domain: 'forensics_wipe',
    label: 'Enterprise Data Room Dossier',
    shortTag: 'Platform Specs & Architecture',
    description: 'Inspect corporate technical architecture, unit economics, and platform documentation.',
    plainSummary: 'Shows the full technical blueprint, numbers, and security specs behind PowerStage for partners or buyers.',
    howToUse: 'Open -> Browse tabs for Architecture, Specs, and Security -> Export summary if needed.',
    keywords: ['acquisition', 'dossier', 'architecture', 'data room'],
  },

  // 6. AI, API & Platform
  {
    id: 'ai_copilot',
    domain: 'ai_platform',
    label: 'AI Engineer Copilot Chat',
    shortTag: 'Ask AI + Click-to-Run Fixes',
    description: 'Interactive engineering copilot with live command injection and OEM guidance.',
    plainSummary: 'Your built-in tech buddy: ask why a phone is acting weird in plain English and click its suggested ADB commands.',
    howToUse: 'Open -> Type what is happening with your phone -> Click Run on any command it suggests.',
    keywords: ['copilot', 'ai', 'gemini', 'chat', 'troubleshoot'],
  },
  {
    id: 'api_studio',
    domain: 'ai_platform',
    label: 'PowerStage REST API & SDK Studio',
    shortTag: 'Connect Your Own App / Webhooks',
    description: 'Inspect REST API schemas, webhook payloads, and SDK integration snippets.',
    plainSummary: 'For developers: copy-paste API snippets and webhook formats to trigger PowerStage from your own software.',
    howToUse: 'Open -> Pick an endpoint -> Copy curl/TypeScript snippet into your backend.',
    keywords: ['api', 'sdk', 'rest', 'webhook', 'studio'],
  },
  {
    id: 'vip_trial',
    domain: 'ai_platform',
    label: 'VIP Enterprise Evaluation Key',
    shortTag: 'Enter VIP / Team Pass Code',
    description: 'Activate VIP evaluation passes and inspect enterprise seat entitlements.',
    plainSummary: 'Got an evaluation or VIP key? Paste it here to unlock full team/depot seat features.',
    howToUse: 'Open -> Enter your VIP key -> Click Activate.',
    keywords: ['vip', 'trial', 'enterprise', 'pass', 'key'],
  },
  {
    id: 'iap_licensing',
    domain: 'ai_platform',
    label: 'Console Credits & Licensing',
    shortTag: 'Check Passes & Plan Status',
    description: 'View phone pass credit balance, unlimited depot tiers, and licensing status.',
    plainSummary: 'Shows how many device passes or unlimited plan features are active on your account.',
    howToUse: 'Open anytime to check credit balance or upgrade plan tier.',
    keywords: ['credits', 'iap', 'license', 'billing', 'pass'],
  },
  {
    id: 'industry_matrix',
    domain: 'ai_platform',
    label: 'Industry Benchmark Matrix',
    shortTag: 'Compare vs Odin / 3uTools / MDM',
    description: 'Compare PowerStage Pro capabilities against legacy desktop flashing and UEM tools.',
    plainSummary: 'Side-by-side cheat sheet comparing PowerStage against old desktop tools like Odin, 3uTools, and Intune.',
    howToUse: 'Open -> Scan rows to see which legacy tools this replaces in your browser.',
    keywords: ['benchmark', 'industry', 'matrix', 'comparison'],
  },
  {
    id: 'testing_guide',
    domain: 'ai_platform',
    label: 'Testing & Staging Guide',
    shortTag: 'Step-by-Step Field Checklist',
    description: 'Guided walkthrough for testing OOBE dismissal via USB, QR, and shell scripts.',
    plainSummary: 'Easy field manual covering how to test USB setup exit, QR provisioning, and scripts without breaking anything.',
    howToUse: 'Open -> Pick your method (USB, QR, or Script) -> Follow checklist top-to-bottom.',
    keywords: ['testing', 'guide', 'walkthrough', 'oobe'],
  },
  {
    id: 'tutorial',
    domain: 'ai_platform',
    label: 'Interactive Operator Tutorial',
    shortTag: '5-Step Beginner Tour',
    description: 'Walk through primary staging, diagnostics, and console navigation workflows.',
    plainSummary: 'The 60-second beginner tour! Walks you through plugging in, picking a phone, and running your first job.',
    howToUse: 'Open -> Click Next Step through the 5 slides -> Jump straight to the live screen.',
    keywords: ['tutorial', 'onboarding', 'help', 'tour'],
  },
  {
    id: 'play_store_guide',
    domain: 'ai_platform',
    label: 'Google Play .AAB Packaging',
    shortTag: 'Ship Android App to Play Store',
    description: 'Pre-flight release signing checklist for Android companion App Bundle delivery.',
    plainSummary: 'Step-by-step checklist before uploading the companion Android app (.aab) to Google Play.',
    howToUse: 'Open -> Check off signing key and policy items before building your release.',
    keywords: ['play store', 'aab', 'apk', 'publish', 'google play'],
  },
  {
    id: 'legal_disclaimer',
    domain: 'ai_platform',
    label: 'Legal & Authorization Terms',
    shortTag: 'Owner Consent & Rules',
    description: 'Review authorized ownership terms, AOSP disclosures, and compliance safeguards.',
    plainSummary: 'The ground rules: confirms you only use these tools on devices you own or have written permission to service.',
    howToUse: 'Open -> Read ownership terms -> Acknowledge to keep audit logs compliant.',
    keywords: ['legal', 'disclaimer', 'authorization', 'consent', 'terms'],
  },
];

export function findCentralModalLauncher(
  id: CentralModalActionId
): CentralModalLauncherItem | undefined {
  return ALL_CENTRAL_MODAL_LAUNCHERS.find((item) => item.id === id);
}

function normalizeSearchText(text: string): string {
  return text.toLowerCase().replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function searchCentralModalLaunchers(
  query: string,
  domain: 'all' | CentralModalDomainId = 'all'
): CentralModalLauncherItem[] {
  const q = normalizeSearchText(query);
  return ALL_CENTRAL_MODAL_LAUNCHERS.filter((item) => {
    if (domain !== 'all' && item.domain !== domain) return false;
    if (!q) return true;
    const haystack = normalizeSearchText(
      [
        item.label,
        item.shortTag,
        item.description,
        item.plainSummary,
        item.howToUse,
        item.id,
        ...item.keywords,
      ].join(' ')
    );
    return haystack.includes(q);
  });
}
