/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared catalog of all 26 direct quick actions used by both the
 * Collapsible Tool Drawer (⌘K) and the Clean-Room Command Lab.
 */

export type DirectActionKind =
  | 'single_prompt_bootstrap'
  | 'unify_everything'
  | 'pair_adb_elevate'
  | 'lifecycle_reset_provision'
  | 'oobe_exit'
  | 'shell'
  | 'elevated_stack'
  | 'audit_elevated'
  | 'audit_windows_uac'
  | 'trigger_windows_uac'
  | 'toggle_device_owner'
  | 'toggle_adb_debug'
  | 'toggle_oem_unlock'
  | 'non_adb_debug_enabler'
  | 'hotspot_on'
  | 'hotspot_off'
  | 'reboot_system'
  | 'reboot_bootloader'
  | 'reboot_recovery'
  | 'verification_suite'
  | 'foreman_diagnose'
  | 'modal'
  | 'console_bridge'
  | 'protocol_settings'
  | 'it_breakthrough'
  | 'file_transfer'
  | 'custom_launcher'
  | 'inject_custom_launcher'
  | 'job_workflows'
  | 'run_job_workflow';

export interface DirectCommandActionMeta {
  id: string;
  category: string;
  title: string;
  plainDetail: string;
  technicalDetail: string;
  howToUse: string;
  kind: DirectActionKind;
  shellCommand?: string;
  modalId?: string;
  workflowId?: string;
}

export const DIRECT_COMMAND_ACTIONS: DirectCommandActionMeta[] = [
  {
    id: 'unify_everything',
    category: 'Autopilot & Handshake',
    title: 'Connect & Elevate (6-Phase Autopilot)',
    plainDetail:
      'Races all transports, checks Windows Admin rights, pairs the phone, enables ADB, elevates to Admin/Root, exits setup, and verifies health.',
    technicalDetail:
      'Execute unified 6-phase convergence across parallel mesh, UAC audit, PS_CONVERGE_V1, OOBE exit, Frontier 7-milestones, and Foreman.',
    howToUse: 'Click Connect & Elevate on the Command Lab or launch here to start with a single prompt.',
    kind: 'single_prompt_bootstrap',
  },
  {
    id: 'pair_adb_elevate',
    category: 'Autopilot & Handshake',
    title: 'Pair -> Enable ADB -> Elevate (Admin / Root)',
    plainDetail:
      'Runs the 3-step handshake: locks onto the phone, flips USB Debugging ON, and elevates PowerStage to Admin or Root.',
    technicalDetail:
      'Converge active bridge: pair device, commit adb_enabled=1, and elevate Device Owner / Root.',
    howToUse: 'Connect a device or Host Bridge -> Run -> Watch all 3 handshake steps complete.',
    kind: 'pair_adb_elevate',
  },
  {
    id: 'lifecycle_reset_provision',
    category: 'Autopilot & Handshake',
    title: '1-Click Connect -> Pair -> Elevate -> Reset -> Provision',
    plainDetail:
      'Runs the complete 5-stage pipeline from any transport (auto-recruiting helper lanes when needed), confirms reset once, stages offline 6-Tap QR + APK handoff, and completes post-boot provisioning.',
    technicalDetail:
      'Cross-transport liaison 5-stage lifecycle: Connect/Recruit -> Pair/Enable ADB -> Host UAC + Device Owner/17 VIP -> Pre-wipe 6-Tap QR + Factory Reset -> Boot Resume & Provision.',
    howToUse: 'Click Run or Reset & Provision on any transport card to preview the liaison plan and confirm wipe.',
    kind: 'lifecycle_reset_provision',
  },
  {
    id: 'oobe_exit',
    category: 'Setup & Staging',
    title: 'Instant OOBE Setup Exit',
    plainDetail:
      'Punches straight past the Welcome / Wi-Fi / Sign-in setup screens right to the Android Home Screen.',
    technicalDetail:
      'Commit device_provisioned=1, user_setup_complete=1 and force-stop active OEM Setup Wizard.',
    howToUse: 'Connect phone over USB/ADB -> Click Run -> Watch the home screen appear.',
    kind: 'oobe_exit',
  },
  {
    id: 'probe_identity',
    category: 'Diagnostics & Info',
    title: 'Probe Live Device Identity',
    plainDetail:
      'Reads the exact phone brand, model, Android version, and serial number over the active failover mesh.',
    technicalDetail:
      'Query ro.product.manufacturer, model, release, SDK level, and serial via primary/failover lane.',
    howToUse: 'Click Run with any bridge connected -> View the output in the Command Lab feed.',
    kind: 'shell',
    shellCommand:
      'echo "$(getprop ro.product.manufacturer) $(getprop ro.product.model) | Android $(getprop ro.build.version.release) (SDK $(getprop ro.build.version.sdk)) | Serial $(getprop ro.serialno)"',
  },
  {
    id: 'elevated_stack',
    category: 'Admin & Permissions',
    title: 'Grant Full Elevated Permission Stack',
    plainDetail:
      'Enrolls Device Owner and grants all 17 VIP Android permissions (no popups, battery exempt, full staging control).',
    technicalDetail:
      'Execute dpm set-device-owner + 17 pm grant / appops set directives + Doze exemption.',
    howToUse: 'Ensure no Google account is signed in + ADB connected -> Click Run.',
    kind: 'elevated_stack',
  },
  {
    id: 'audit_elevated',
    category: 'Admin & Permissions',
    title: 'Audit Live Device Privileges',
    plainDetail:
      'Checks which VIP permissions, Accessibility hooks, and Device Owner rights are active vs missing on the phone.',
    technicalDetail:
      'Verify Device Owner, WRITE_SECURE_SETTINGS, DUMP, READ_LOGS, and AppOps status live.',
    howToUse: 'Connect via ADB -> Click Run -> Inspect exact score (e.g. 17/17 active).',
    kind: 'audit_elevated',
  },
  {
    id: 'audit_windows_uac',
    category: 'Workstation UAC',
    title: 'Audit Windows UAC & Token Integrity',
    plainDetail:
      'Checks if your Windows PC bridge is running as a regular user (Medium) or full Administrator (High).',
    technicalDetail:
      'Inspect EnableLUA, ConsentPromptBehaviorAdmin, and process Integrity SID via Host Bridge.',
    howToUse: 'Start Host Bridge 8765 on Windows -> Click Run -> Review integrity level.',
    kind: 'audit_windows_uac',
  },
  {
    id: 'trigger_windows_uac',
    category: 'Workstation UAC',
    title: 'Request Windows UAC Elevation (-Verb RunAs)',
    plainDetail:
      'Triggers the official Windows Admin consent dialog so Chrome gets zero-click WebUSB hardware policies.',
    technicalDetail:
      'Dispatch authorized Start-Process -Verb RunAs HKLM Chrome WebUSB AllowDevices policy.',
    howToUse: 'With Host Bridge running on Windows -> Click Run -> Click Yes in Windows prompt.',
    kind: 'trigger_windows_uac',
  },
  {
    id: 'toggle_device_owner',
    category: 'Admin & Permissions',
    title: 'Toggle Device Owner & Boot Watcher',
    plainDetail:
      'Arms or disarms PowerStage as the Device Owner boss app with automatic boot-completed setup exit.',
    technicalDetail:
      'Bind or revoke PowerStageAdminReceiver & BOOT_COMPLETED setup watcher.',
    howToUse: 'Click Run to toggle Device Owner state on the active profile.',
    kind: 'toggle_device_owner',
  },
  {
    id: 'toggle_adb_debug',
    category: 'Debug & Bootloader',
    title: 'Toggle USB Debugging Flag (adb_enabled=1)',
    plainDetail:
      'Flips Android USB Debugging ON or OFF so the workstation can issue commands or lock the phone back down.',
    technicalDetail: 'Switch global adb_enabled and development_settings_enabled state.',
    howToUse: 'Click Run to toggle USB Debugging flag.',
    kind: 'toggle_adb_debug',
  },
  {
    id: 'toggle_oem_unlock',
    category: 'Debug & Bootloader',
    title: 'Toggle OEM Unlock / Fastboot Flag',
    plainDetail:
      'Flips the Developer Options OEM Unlocking switch needed before unlocking a bootloader or flashing custom ROMs.',
    technicalDetail: 'Toggle oem_unlock_allowed bootloader posture flag.',
    howToUse: 'Flip ON only prior to authorized bootloader unlock or Fastboot imaging.',
    kind: 'toggle_oem_unlock',
  },
  {
    id: 'non_adb_debug_enabler',
    category: 'Sneak-In & Wireless',
    title: 'Non-ADB USB Debugging Enabler',
    plainDetail:
      'Helps turn on USB Debugging when locked out — using AT modem tricks, Samsung *#0808#, AOA HID, or Wi-Fi pairing.',
    technicalDetail: 'Launch multi-vector Non-ADB debugging recovery (AT, AOA HID, QR, *#0808#).',
    howToUse: 'Plug locked phone in -> Launch -> Follow the steps for your phone brand.',
    kind: 'non_adb_debug_enabler',
  },
  {
    id: 'hotspot_on',
    category: 'Sneak-In & Wireless',
    title: 'Enable Control Hotspot (:9877)',
    plainDetail:
      'Turns ON the reverse Wi-Fi command listener (port 9877) so you can manage phones over hotspot with zero cables.',
    technicalDetail: 'Activate reverse Wi-Fi Hotspot TCP control listener on 192.168.43.1:9877.',
    howToUse: 'Join phone hotspot -> Click Run -> Commands route wirelessly.',
    kind: 'hotspot_on',
  },
  {
    id: 'hotspot_off',
    category: 'Sneak-In & Wireless',
    title: 'Disable Control Hotspot (:9877)',
    plainDetail: 'Cleanly closes the reverse Wi-Fi Hotspot listener when finished.',
    technicalDetail: 'Shut down reverse Wi-Fi Hotspot TCP listener cleanly.',
    howToUse: 'Click Run after finishing wireless hotspot operations.',
    kind: 'hotspot_off',
  },
  {
    id: 'battery_thermal',
    category: 'Diagnostics & Info',
    title: 'Inspect Battery & Charging Health',
    plainDetail:
      'Reads live battery percentage, voltage, temperature, and whether USB/AC fast charging is active.',
    technicalDetail: 'Execute dumpsys battery | head -n 14 across active failover channel.',
    howToUse: 'Connect phone via ADB -> Click Run -> View thermal and voltage output.',
    kind: 'shell',
    shellCommand: 'dumpsys battery | head -n 14',
  },
  {
    id: 'list_packages',
    category: 'Diagnostics & Info',
    title: 'List Installed User Packages',
    plainDetail:
      'Lists third-party apps installed on the device so you can confirm staged APKs or spot carrier bloat.',
    technicalDetail: 'Execute pm list packages -3 | head -n 25 over active transport.',
    howToUse: 'Connect via ADB -> Click Run -> Check package list in Command Lab output.',
    kind: 'shell',
    shellCommand: 'pm list packages -3 | head -n 25',
  },
  {
    id: 'reboot_system',
    category: 'Reboot & Boot Modes',
    title: 'Reboot Device (Normal OS)',
    plainDetail: 'Cleanly restarts the phone into normal Android after staging or wipes.',
    technicalDetail: 'Execute graceful ADB system reboot.',
    howToUse: 'Click Run -> Wait ~30 seconds for normal boot.',
    kind: 'reboot_system',
  },
  {
    id: 'reboot_bootloader',
    category: 'Reboot & Boot Modes',
    title: 'Reboot to Bootloader / Fastboot',
    plainDetail:
      'Sends the phone straight to Fastboot mode without pressing tricky physical hardware button combos.',
    technicalDetail: 'Execute adb reboot bootloader over active mesh lane.',
    howToUse: 'Click Run -> Wait for Bootloader screen -> Fastboot lane auto-detects.',
    kind: 'reboot_bootloader',
  },
  {
    id: 'reboot_recovery',
    category: 'Reboot & Boot Modes',
    title: 'Reboot to Recovery Mode',
    plainDetail: 'Reboots directly into Android Recovery menu without holding Volume + Power.',
    technicalDetail: 'Execute adb reboot recovery for sideload or factory wipe.',
    howToUse: 'Click Run -> Use volume keys on device Recovery menu.',
    kind: 'reboot_recovery',
  },
  {
    id: 'verification_suite',
    category: 'Self-Test & AI Doctor',
    title: 'Run Live & Protocol Verification Suite',
    plainDetail:
      'Verifies real binary codecs, UMCF state bus integrity, and live API/WSS hardware connectivity.',
    technicalDetail: 'Execute Codec + Protocol + Live Hardware/API verification checks.',
    howToUse: 'Click Run anytime to confirm app & bridge health.',
    kind: 'verification_suite',
  },
  {
    id: 'foreman_diagnose',
    category: 'Self-Test & AI Doctor',
    title: 'Ask Gemini Foreman to Diagnose',
    plainDetail:
      'Analyzes recent errors and connection posture in plain English and suggests safe auto-heal actions.',
    technicalDetail: 'Dispatch open runtime issues and telemetry to Gemini Foreman / local fallback.',
    howToUse: 'Click Run whenever a cable, driver, or command behaves unexpectedly.',
    kind: 'foreman_diagnose',
  },
  {
    id: 'open_elevated_modal',
    category: 'Admin & Permissions',
    title: 'Elevated Permissions Center',
    plainDetail:
      'Opens the all-in-one Host UAC script, browser Wake Lock, and 17-grant Android permissions popup.',
    technicalDetail: 'Open ElevatedPermissionsModal for host & target privilege controls.',
    howToUse: 'Click Launch -> Pick Windows UAC, Browser, or Android stack.',
    kind: 'modal',
    modalId: 'elevated_permissions',
  },
  {
    id: 'open_console_bridge',
    category: 'Connections & Helpers',
    title: 'Open Unified Console Bridge View',
    plainDetail:
      'Opens the full connection console for Host Bridge setup, custom scripts, and switchboard rooms.',
    technicalDetail: 'Navigate to command-console view.',
    howToUse: 'Click Launch to configure Host Bridge tokens or Switchboard room codes.',
    kind: 'console_bridge',
  },
  {
    id: 'open_hardware_picker',
    category: 'Connections & Helpers',
    title: 'Dual-Plane Command Bus',
    plainDetail:
      'Opens a side-by-side shell bus for running chained commands across Host PC and attached phones.',
    technicalDetail: 'Launch DualPlaneCommandBarModal.',
    howToUse: 'Click Launch -> Choose Auto, ADB, Host, or Serial plane.',
    kind: 'modal',
    modalId: 'command_bus',
  },
  {
    id: 'open_copilot',
    category: 'Self-Test & AI Doctor',
    title: 'Open AI Engineer Copilot',
    plainDetail:
      'Chat assistant that troubleshoots stubborn devices and lets you inject suggested ADB fixes in 1 click.',
    technicalDetail: 'Launch GeminiCopilotChatModal.',
    howToUse: 'Click Launch -> Describe the device symptom -> Apply suggested command.',
    kind: 'modal',
    modalId: 'ai_copilot',
  },
  {
    id: 'open_protocol_settings',
    category: 'Connections & Helpers',
    title: 'Host Bridge & SDK Endpoints',
    plainDetail:
      'Configure localhost bridge URL, auth tokens, OEM SDK endpoints, and REST/GraphQL hooks.',
    technicalDetail: 'Navigate to sdk-oem developer & bridge configuration hub.',
    howToUse: 'Click Launch to edit Host Bridge URL or inspect API endpoints.',
    kind: 'protocol_settings',
  },
  {
    id: 'open_it_breakthrough',
    category: 'Autopilot & Handshake',
    title: 'Open IT Breakthrough Core (HAL · Drift · ECDSA · Triage)',
    plainDetail:
      'Opens the unified workbench for Zero-Install Silicon HAL, Reboot Liaison Watchdog, Idempotent State Convergence, ECDSA P-256 Attestation, and Closed-Loop Triage.',
    technicalDetail:
      'Navigate to it-breakthrough workbench.',
    howToUse: 'Click Launch to inspect connected silicon, verify state drift, or sign compliance dossiers.',
    kind: 'it_breakthrough',
  },
  {
    id: 'open_file_transfer',
    category: 'Connections & Helpers',
    title: 'File Transfer & Storage Commander',
    plainDetail:
      'Drag-and-drop push/pull between browser, computer bench, and Android storage over direct WebUSB ADB SYNC or Host Bridge.',
    technicalDetail:
      'Open FileTransferWorkbench across WebUSB ADB binary sync:, Host Bridge RPC, and Switchboard relay.',
    howToUse: 'Click Launch -> Drop files to push to phone or browse /sdcard and click Download.',
    kind: 'file_transfer',
  },
  {
    id: 'inject_custom_launcher',
    category: 'Setup & Staging',
    title: 'Inject Startup Custom Launcher (Skip Wizards)',
    plainDetail:
      'Immediately terminates active Setup Wizard processes, binds a lightweight custom HOME launcher, and opens the home screen.',
    technicalDetail:
      'Commit device_provisioned/user_setup_complete, force-stop/disable OOBE wizards, bind RoleManager HOME + BOOT_COMPLETED receiver, and start CATEGORY_HOME.',
    howToUse: 'Connect USB/Host ADB -> Click Run -> Watch custom home screen launch immediately.',
    kind: 'inject_custom_launcher',
  },
  {
    id: 'open_custom_launcher',
    category: 'Setup & Staging',
    title: 'Custom Startup Launcher Injector Workbench',
    plainDetail:
      'Configure home screen tiles, drop a lightweight .APK launcher, export Kotlin BootReceiver source, or run startup wizard termination.',
    technicalDetail:
      'Navigate to CustomLauncherInjectorWorkbench with preset picker, live home tile grid, APK staging, and boot watcher script generator.',
    howToUse: 'Click Launch -> Pick launcher profile & home tiles -> Inject directly or export boot-watcher daemon.',
    kind: 'custom_launcher',
  },
  {
    id: 'run_ready_to_use_workflow',
    category: '1-Click Job Workflows',
    title: 'Run Ready-to-Use Customer Setup Workflow',
    plainDetail:
      'Runs the 3-step customer handoff job in one click: probes device identity, injects the startup custom home launcher, and applies 0.5x shop defaults.',
    technicalDetail:
      'Execute wf_ready_to_use sequential job pipeline via jobWorkflowEngine across the active transport mesh.',
    howToUse: 'Connect phone via USB/Bridge -> Click Run -> All 3 staging steps execute sequentially.',
    kind: 'run_job_workflow',
    workflowId: 'wf_ready_to_use',
  },
  {
    id: 'open_job_workflows',
    category: '1-Click Job Workflows',
    title: '1-Click Job Workflows Builder',
    plainDetail:
      'Build, reorder, pin, and run custom multi-step technician job workflows with local history and zero sign-in.',
    technicalDetail:
      'Navigate to JobWorkflowsWorkbench to edit ordered job steps, pin workflows to home, and inspect local run logs.',
    howToUse: 'Click Open -> Pick a job or click New Job Workflow -> Customize steps and pin to menu.',
    kind: 'job_workflows',
  },
];

export function searchDirectCommandActions(query: string): DirectCommandActionMeta[] {
  const q = query.trim().toLowerCase().replace(/[-_/]+/g, ' ');
  if (!q) return DIRECT_COMMAND_ACTIONS;
  return DIRECT_COMMAND_ACTIONS.filter((a) =>
    `${a.title} ${a.category} ${a.plainDetail} ${a.technicalDetail} ${a.howToUse} ${a.id}`
      .toLowerCase()
      .replace(/[-_/]+/g, ' ')
      .includes(q)
  );
}
