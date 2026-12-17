/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import {
  LayoutGrid,
  Zap,
  Play,
  Settings,
  Gauge,
  Monitor,
  ShieldCheck,
  BatteryCharging,
  Terminal,
  FileCode,
  Cable,
  Cpu,
  Layers,
  Smartphone,
  Trash2,
  Printer,
  ShieldAlert,
  Search,
  RefreshCw,
  Flame,
  Download,
  Wifi,
  Building2,
  Package,
  QrCode,
  Radio,
  Car,
  Scale,
  BookOpen,
  Trophy,
} from 'lucide-react';
import { PowerStageLogo } from './PowerStageLogo';
import { CompatibilityReport, WizardExitTriggerConfig, DeviceAdminState, DeviceDeveloperState } from '../types';
import {
  WORKSPACE_GROUPS,
  type WorkspaceGroupId,
} from '../constants/workspaceCatalog';
import { ConnectionSelectorPill } from './ConnectionSelectorDrawer';

// Primary Objective Keys
export type ObjectiveKey = 'single' | 'fleet' | 'refurb' | 'flashing' | 'compliance';

// Supported Tab Keys (Full legacy backward compatibility)
export type TabKey = 
  | 'single'
  | 'fleet'
  | 'refurb'
  | 'flashing'
  | 'compliance'
  | 'staging'
  | 'qc'
  | 'parts'
  | 'charging'
  | 'crash'
  | 'appmanager'
  | 'terminal'
  | 'mirror'
  | 'sysinternals'
  | 'bulk'
  | 'mdm'
  | 'apk'
  | 'esim'
  | 'fleet-settings'
  | 'apn'
  | 'zerotouch'
  | 'oem-api'
  | 'warehouse-hud'
  | 'wireless-mdns'
  | 'gsi-deployer'
  | 'nist'
  | 'lock-analyzer'
  | 'blacklist'
  | 'csc'
  | 'debloat'
  | 'certs'
  | 'forensics'
  | 'fastboot'
  | 'edl'
  | 'mtk'
  | 'odin'
  | 'drivers'
  | 'webadb'
  | 'firmware'
  | 'profiles'
  | 'policy'
  | 'legal'
  | 'playstore'
  | 'outreach'
  | 'hardware'
  | 'bootservice'
  | 'admin'
  | 'usb'
  | 'unified-adb'
  | 'hackerschoice'
  | 'sec-defense'
  | 'apple-ios'
  | 'flipper-zero'
  | 'autel-km100x'
  | 'wifi-pineapple'
  | 'nist-warroom'
  | 'lms'
  | 'switchboard'
  | 'scripts'
  | 'depot-ops'
  | 'forensic-ufd'
  | 'knox-suite'
  | 'command-console'
  | 'setup-settings'
  | 'oem-protocols'
  | 'sdk-oem'
  | 'dev'
  | 'playbooks'
  | 'master-menu'
  | 'it-breakthrough'
  | 'file-transfer'
  | 'custom-launcher'
  | 'job-workflows'
  | 'mdm-studio'
  | 'shop-intake'
  | 'resource-arbitration'
  | 'all-features';

export interface SubTabDefinition {
  id: TabKey;
  label: string;
  badge?: string;
  badgeColor?: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
}

export interface ObjectiveDefinition {
  key: ObjectiveKey;
  label: string;
  shortLabel: string;
  tagline: string;
  icon: React.ComponentType<{ className?: string }>;
  accentColor: string;
  defaultTab: TabKey;
  subTabs: SubTabDefinition[];
}

export const OBJECTIVES: ObjectiveDefinition[] = [
  {
    key: 'single',
    label: 'Staging & QC',
    shortLabel: 'Staging',
    tagline: '38ms OOBE Setup Dismissal, 30-Point QC & 60 FPS Mirror',
    icon: Zap,
    accentColor: 'blue',
    defaultTab: 'staging',
    subTabs: [
      {
        id: 'staging',
        label: 'Staging Hub',
        badge: '38ms OOBE',
        badgeColor: 'blue',
        icon: Zap,
        description: 'Dismiss setup wizard, auto-complete OOBE, and rapid device setup'
      },
      {
        id: 'custom-launcher',
        label: 'Custom Startup Launcher',
        badge: 'Boot-to-Home',
        badgeColor: 'blue',
        icon: Zap,
        description: 'Inject lightweight custom launcher at startup, terminate Setup Wizards, and open home immediately'
      },
      {
        id: 'it-breakthrough',
        label: 'IT Breakthrough Core',
        badge: 'HAL · Drift · ECDSA',
        badgeColor: 'blue',
        icon: Cpu,
        description: 'Zero-install silicon HAL, reboot liaison watchdog, UMCF drift guard, ECDSA attestation & closed-loop triage'
      },
      {
        id: 'job-workflows',
        label: '1-Click Job Workflows',
        badge: 'Multi-Step Jobs',
        badgeColor: 'blue',
        icon: Play,
        description: 'Run and customize 1-click sequential device setup, trade-in intake, backup, and cleanup workflows'
      },
      {
        id: 'playbooks',
        label: 'Stage Playbooks',
        badge: 'Multi-Step',
        badgeColor: 'blue',
        icon: Play,
        description: 'Multi-step sequential device & host playbooks persisted to Firestore'
      },
      {
        id: 'setup-settings',
        label: 'Setup Exit Settings',
        badge: 'Auto & Packages',
        badgeColor: 'blue',
        icon: Settings,
        description: 'Toggle automatic setup exit and manage monitored setup wizard packages'
      },
      {
        id: 'qc',
        label: '30-Point QC Suite',
        badge: 'Touch & Sensors',
        badgeColor: 'emerald',
        icon: Gauge,
        description: 'Touchscreen grid, OLED dead pixel sweep, stereo audio & sensors'
      },
      {
        id: 'parts',
        label: 'OEM Parts & Serials',
        badge: 'NVRAM',
        badgeColor: 'cyan',
        icon: ShieldCheck,
        description: 'Verify display panel, touch IC, BMS fuel gauge & camera serials'
      },
      {
        id: 'charging',
        label: 'Battery & USB-PD',
        badge: '45W PPS',
        badgeColor: 'amber',
        icon: BatteryCharging,
        description: 'Real-time VBUS wattage curve, PPS Super Fast Charging & CC pin triage'
      },
      {
        id: 'mirror',
        label: 'Screen Mirror',
        badge: '60 FPS Scrcpy',
        badgeColor: 'purple',
        icon: Monitor,
        description: 'Zero-latency Scrcpy screen mirror, digitizer touch override, and screenshot/video recorder'
      },
      {
        id: 'unified-adb',
        label: 'ADB & Shell Hub',
        badge: '7-in-1 Unified',
        badgeColor: 'emerald',
        icon: Terminal,
        description: 'Unanimous Web ADB, Local ADB, USB ADB, Live Pair, Local Shell, Web Shell & ShellADB'
      },
      {
        id: 'command-console',
        label: 'Unified Console Bridge',
        badge: '10-in-1 Gate',
        badgeColor: 'blue',
        icon: Terminal,
        description: 'Unified startup console bridge across WebUSB ADB, Host Bridge, Hotspot TCP (9877), Switchboard Room, Fastboot, iOS, Serial COM, Universal USB & WebHID'
      },
      {
        id: 'sdk-oem',
        label: 'sdk.oem · Dev & API',
        badge: 'GCP · Knox · Apple',
        badgeColor: 'blue',
        icon: FileCode,
        description: 'Unified Google Cloud, Android Management/ZTE, Samsung Knox/AssetLink, Apple ABM/ASM/APNs/DDM SDKs, Hotspot TCP 9877 & REST API'
      },
      {
        id: 'switchboard',
        label: 'Switchboard & Field Lab',
        badge: 'WS · Agent · Optical',
        badgeColor: 'blue',
        icon: Cable,
        description: 'Host WebSocket USB Bridge, Inside Device Agent (#2), Pocket OTG Switchboard (#3), Optical QR (#5) & Saved Hardware'
      },
      {
        id: 'sysinternals',
        label: 'Sysinternals',
        badge: 'ProcExp & TCP',
        badgeColor: 'blue',
        icon: Cpu,
        description: 'Process Explorer (ProcExp), TCPView socket monitor, file locks (lsof) & Autoruns'
      },
      {
        id: 'appmanager',
        label: 'Package Manager',
        badge: 'DPC Enabler',
        badgeColor: 'zinc',
        icon: Layers,
        description: 'Package enabler, component activator, and background services'
      },
      {
        id: 'apple-ios',
        label: 'Apple iOS Staging',
        badge: 'usbmuxd & .mobileconfig',
        badgeColor: 'blue',
        icon: Smartphone,
        description: 'Apple iOS/iPadOS WebUSB & libimobiledevice pairing, MDM supervision, and .mobileconfig profiles'
      }
    ]
  },
  {
    key: 'refurb',
    label: 'NIST Sanitization',
    shortLabel: 'Sanitization',
    tagline: 'NIST 800-88 Cryptographic Shredding, Resale Certs & GSMA Blacklist',
    icon: Trash2,
    accentColor: 'emerald',
    defaultTab: 'nist',
    subTabs: [
      {
        id: 'nist',
        label: 'NIST 800-88 Wipe',
        badge: 'KeyMint Purge',
        badgeColor: 'rose',
        icon: Trash2,
        description: 'Cryptographic data erasure and KeyMint HAL zeroing for enterprise resale'
      },
      {
        id: 'nist-warroom',
        label: 'NIST Warroom',
        badge: 'Vault & CFTT',
        badgeColor: 'rose',
        icon: ShieldCheck,
        description: 'Unified NIST SP 800-88 wipe certificate vault, ADISA 8.0 JSON proof export, USB readiness & CFTT assertions'
      },
      {
        id: 'certs',
        label: 'Resale Certs & Labels',
        badge: 'PDF & 2" Thermal',
        badgeColor: 'emerald',
        icon: Printer,
        description: 'Printable grading certificate and 2" thermal barcode asset stickers'
      },
      {
        id: 'lock-analyzer',
        label: 'Lock & State Analyzer',
        badge: 'FRP & Knox 0x0',
        badgeColor: 'amber',
        icon: ShieldAlert,
        description: 'Real-time audit of Google FRP, Samsung KG/Account, Carrier SIM lock, and MDM'
      },
      {
        id: 'blacklist',
        label: 'GSMA Blacklist',
        badge: 'IMEI & Debt',
        badgeColor: 'amber',
        icon: Search,
        description: 'Global GSMA stolen registry, carrier financing debt, and FRP check'
      },
      {
        id: 'csc',
        label: 'Samsung CSC Switcher',
        badge: 'AU Presets',
        badgeColor: 'blue',
        icon: RefreshCw,
        description: 'Instant carrier CSC switch (XSA, TEL, OPS, VAU) without Odin reflash'
      },
      {
        id: 'debloat',
        label: 'Carrier Debloater',
        badge: '1-Click Clean',
        badgeColor: 'orange',
        icon: Flame,
        description: 'Safe uninstaller for carrier preloads and background bloatware'
      },
      {
        id: 'forensics',
        label: 'DFIR Forensics',
        badge: 'NIST SP 800-101',
        badgeColor: 'purple',
        icon: ShieldCheck,
        description: 'Court-admissible logical extraction of SMS, calls, Wi-Fi PSKs, and SHA-256 seal'
      },
      {
        id: 'forensic-ufd',
        label: 'ForensicStage .UFD',
        badge: 'DFIR Analyst Suite',
        badgeColor: 'amber',
        icon: ShieldAlert,
        description: 'Analyst-grade UFD stream verifier, SQLite WASM Explorer, silicon pulse & custody certs'
      }
    ]
  },
  {
    key: 'flashing',
    label: 'Flashing & Recovery',
    shortLabel: 'Flashing',
    tagline: 'Samsung Odin LOKE, Fastboot, Emergency Recovery & Driver Setup',
    icon: Cpu,
    accentColor: 'amber',
    defaultTab: 'fastboot',
    subTabs: [
      {
        id: 'oem-protocols',
        label: 'Google & Samsung Protocols',
        badge: '0x18D1 · 0x04E8',
        badgeColor: 'blue',
        icon: Cpu,
        description: 'All Google Pixel/AOSP and Samsung Galaxy wire protocols: Fastboot/fastbootd, AOA v1/v2, Odin/LOKE, Exynos EUB, AT Modem, *#0808#, and Fast Pair BLE'
      },
      {
        id: 'odin',
        label: 'Samsung Odin / LOKE',
        badge: 'Download Mode',
        badgeColor: 'blue',
        icon: Zap,
        description: 'Direct WebUSB Odin LOKE protocol flasher for BL, AP, CP, CSC tarballs and PIT parser'
      },
      {
        id: 'fastboot',
        label: 'Fastboot Flasher',
        badge: 'Partition A/B',
        badgeColor: 'amber',
        icon: Zap,
        description: 'Browser WebUSB fastboot flashing for boot, recovery, init_boot, and super'
      },
      {
        id: 'edl',
        label: 'Qualcomm EDL 9008',
        badge: 'Firehose MBN',
        badgeColor: 'rose',
        icon: Cpu,
        description: 'Emergency Download programmer to unbrick hard-bricked Qualcomm SoCs'
      },
      {
        id: 'mtk',
        label: 'MTK & UniSoC BROM',
        badge: 'SLA/DAA Auth',
        badgeColor: 'purple',
        icon: Cpu,
        description: 'MediaTek Dimensity/Helio and UniSoC BootROM client with Kamakiri auth'
      },
      {
        id: 'drivers',
        label: 'Linux USB Setup',
        badge: 'Linux udev',
        badgeColor: 'cyan',
        icon: Download,
        description: '1-click Linux Bash udev rules and serial USB permission setup'
      },
      {
        id: 'firmware',
        label: 'Stock Firmware Hub',
        badge: 'Official ROMs',
        badgeColor: 'indigo',
        icon: FileCode,
        description: 'OEM stock ROM catalog, SHA-256 verifier, and enterprise webhook API'
      },
      {
        id: 'gsi-deployer',
        label: 'Treble GSI Flasher',
        badge: 'AOSP 16 / Lineage',
        badgeColor: 'purple',
        icon: Cpu,
        description: 'Direct bare-metal WebUSB flasher for AOSP, LineageOS & GrapheneOS'
      }
    ]
  },
  {
    key: 'fleet',
    label: 'Fleet & OEM APIs',
    shortLabel: 'Fleet',
    tagline: '16-Port Batch Hub, Samsung Knox, Google Zero-Touch & Australian 5G APNs',
    icon: Layers,
    accentColor: 'indigo',
    defaultTab: 'bulk',
    subTabs: [
      {
        id: 'bulk',
        label: '16-Port Batch Hub',
        badge: 'Parallel USB',
        badgeColor: 'cyan',
        icon: Layers,
        description: 'Mass 16-port USB hub live monitor and parallel staging'
      },
      {
        id: 'knox-suite',
        label: 'Samsung Knox Suite',
        badge: 'KME · KG · Matrix',
        badgeColor: 'blue',
        icon: ShieldCheck,
        description: 'Samsung Knox Vault, Knox Guard (KG), Knox Matrix Trust Chain, KME, E-FOTA & Knox Configure'
      },
      {
        id: 'apn',
        label: 'Australian & Global 5G APN',
        badge: 'Telstra / Optus',
        badgeColor: 'emerald',
        icon: Wifi,
        description: 'Direct injection of APNs for Telstra, Optus, Vodafone AU and 120+ MVNOs'
      },
      {
        id: 'mdm',
        label: 'Enterprise MDM & DPC',
        badge: 'Intune & 6-Tap QR',
        badgeColor: 'blue',
        icon: Building2,
        description: 'Pre-configure Knox, Intune, Workspace ONE & 6-tap Welcome QR code'
      },
      {
        id: 'mdm-studio',
        label: 'MDM Policy & Workflow Studio',
        badge: 'AMAPI & .mobileconfig',
        badgeColor: 'indigo',
        icon: ShieldCheck,
        description: 'Author authorized Android Management API policies, Apple .mobileconfig profiles, and step-by-step enrollment workflows'
      },
      {
        id: 'apk',
        label: 'Bulk Split-APK',
        badge: 'Streaming Sideload',
        badgeColor: 'indigo',
        icon: Package,
        description: 'Stream multi-split APK bundles with automatic runtime permissions'
      },
      {
        id: 'zerotouch',
        label: 'Zero-Touch & WebAPK QR',
        badge: 'APK Link & 6-Tap',
        badgeColor: 'blue',
        icon: QrCode,
        description: 'Dynamic WebAPK link builder, Chrome Intent URIs, and 6-tap OOBE provisioning QR codes'
      },
      {
        id: 'esim',
        label: 'Fleet eSIM Manager',
        badge: 'GSMA SGP.22',
        badgeColor: 'amber',
        icon: Radio,
        description: 'Push eSIM carrier profiles (LPA) into embedded eUICC chips'
      },
      {
        id: 'warehouse-hud',
        label: 'Warehouse Multi-Bench',
        badge: '6 Workstations',
        badgeColor: 'blue',
        icon: Building2,
        description: 'Real-time multi-workstation telemetry for warehouse operations managers'
      },
      {
        id: 'hackerschoice',
        label: 'THC / gsocket Lab',
        badge: 'GitHub OSS',
        badgeColor: 'emerald',
        icon: Terminal,
        description: 'github.com/hackerschoice repository explorer, gsocket E2EE remote ADB tunnel & socket audit'
      },
      {
        id: 'sec-defense',
        label: 'Ethical SecOps & Defense',
        badge: 'Blue-Team Lab',
        badgeColor: 'cyan',
        icon: ShieldCheck,
        description: 'Kali/Parrot reference, ethical defense countermeasures, read-only MTP diagnostics, Nmap XML triage & HTB/TryHackMe sandboxes'
      },
      {
        id: 'flipper-zero',
        label: 'Flipper Zero Lab',
        badge: 'WebSerial CLI',
        badgeColor: 'amber',
        icon: Radio,
        description: 'Read-only Flipper Zero WebSerial CLI, .sub ISM frequency inspector, .ir/.nfc builders & DuckyScript QA guard'
      },
      {
        id: 'autel-km100x',
        label: 'Autel KM100X OBD-II',
        badge: 'NASTF VSP',
        badgeColor: 'indigo',
        icon: Car,
        description: 'Authorized NASTF VSP automotive work-order gate, ISO 3779 VIN decoder, ELM327 OBD-II & transponder catalog'
      },
      {
        id: 'wifi-pineapple',
        label: 'WiFi Pineapple Defense',
        badge: 'WLAN Audit',
        badgeColor: 'cyan',
        icon: Wifi,
        description: 'Authorized WLAN survey Evil-Twin triage, 802.11w PMF auditing & read-only handset Wi-Fi posture checks'
      },
      {
        id: 'depot-ops',
        label: 'Enterprise Depot Ops',
        badge: 'Fleet Suite',
        badgeColor: 'blue',
        icon: Building2,
        description: 'Dedicated high-volume IT depot staging, SLA velocity, eSIM & thermal batch label ops'
      }
    ]
  },
  {
    key: 'compliance',
    label: 'Compliance & Legal',
    shortLabel: 'Legal',
    tagline: 'ADISA 8.0 Conformance, Google Play Safety & Legal Non-Liability',
    icon: Scale,
    accentColor: 'purple',
    defaultTab: 'compliance',
    subTabs: [
      {
        id: 'compliance',
        label: 'Policy 4.14 Audit',
        badge: 'Google Play 100%',
        badgeColor: 'emerald',
        icon: Scale,
        description: 'Automated terminology scanner and Play Store safety policy validator'
      },
      {
        id: 'lms',
        label: 'Training & LMS',
        badge: 'Certs & Labs',
        badgeColor: 'blue',
        icon: BookOpen,
        description: 'Technical curriculum, hands-on staging & DFIR labs, assessments & PDF certificates'
      },
      {
        id: 'legal',
        label: 'Legal & Non-Liability',
        badge: 'AOSP Terms',
        badgeColor: 'amber',
        icon: ShieldCheck,
        description: 'Device owner authorization, non-liability terms, and safe staging policy'
      },
      {
        id: 'playstore',
        label: 'Play Store Packaging',
        badge: 'AAB / APK',
        badgeColor: 'blue',
        icon: Package,
        description: 'Pre-flight checklist and Android App Bundle (.aab) packaging instructions'
      },
      {
        id: 'outreach',
        label: 'Enterprise Outreach',
        badge: 'VIP & Deals',
        badgeColor: 'purple',
        icon: Trophy,
        description: 'Enterprise VIP license issuance, telco pilot proposals, and outreach dispatch receipts'
      }
    ]
  }
];

export function getObjectiveForTab(tab: TabKey): ObjectiveKey {
  switch (tab) {
    case 'single':
    case 'staging':
    case 'qc':
    case 'parts':
    case 'charging':
    case 'crash':
    case 'appmanager':
    case 'terminal':
    case 'unified-adb':
    case 'webadb':
    case 'usb':
    case 'mirror':
    case 'sysinternals':
    case 'bootservice':
    case 'hardware':
    case 'apple-ios':
    case 'switchboard':
    case 'command-console':
    case 'setup-settings':
    case 'sdk-oem':
    case 'dev':
    case 'playbooks':
    case 'custom-launcher':
    case 'job-workflows':
    case 'it-breakthrough':
      return 'single';

    case 'refurb':
    case 'nist':
    case 'nist-warroom':
    case 'lock-analyzer':
    case 'blacklist':
    case 'csc':
    case 'debloat':
    case 'certs':
    case 'forensics':
    case 'forensic-ufd':
      return 'refurb';

    case 'flashing':
    case 'oem-protocols':
    case 'fastboot':
    case 'edl':
    case 'mtk':
    case 'odin':
    case 'drivers':
    case 'firmware':
    case 'profiles':
    case 'gsi-deployer':
    case 'scripts':
      return 'flashing';

    case 'fleet':
    case 'bulk':
    case 'mdm':
    case 'mdm-studio':
    case 'apk':
    case 'esim':
    case 'fleet-settings':
    case 'apn':
    case 'zerotouch':
    case 'warehouse-hud':
    case 'wireless-mdns':
    case 'oem-api':
    case 'hackerschoice':
    case 'sec-defense':
    case 'flipper-zero':
    case 'autel-km100x':
    case 'wifi-pineapple':
    case 'depot-ops':
    case 'knox-suite':
    case 'admin':
      return 'fleet';

    case 'compliance':
    case 'lms':
    case 'policy':
    case 'legal':
    case 'playstore':
    case 'outreach':
      return 'compliance';

    default:
      return 'single';
  }
}

interface TopNavProps {
  activeTab: TabKey;
  onTabChange: (tab: TabKey) => void;
  onTriggerTestBoot?: () => void;
  onOpenTestingGuide?: () => void;
  onOpenTutorial?: () => void;
  compatibilityReport?: CompatibilityReport;
  onOpenDiagnostics?: () => void;
  triggerConfig?: WizardExitTriggerConfig;
  onOpenTriggerSettings?: () => void;
  customWizardsCount?: number;
  onOpenCustomWizards?: () => void;
  onOpenPlayStoreGuide?: () => void;
  onOpenLegalDisclaimer?: () => void;
  onOpenIap?: () => void;
  availablePhoneCredits?: number;
  isUnlimitedCredits?: boolean;
  adminState?: DeviceAdminState;
  developerState?: DeviceDeveloperState;
  onToggleAdbDebugging?: () => void;
  onToggleOemUnlock?: () => void;
  onOpenCopilot?: () => void;
  onOpenAdbConflict?: () => void;
  workspacePersona?: 'all' | 'staging' | 'firmware' | 'mdm' | 'purge_edition' | 'forensic_edition';
  onPersonaChange?: (persona: 'all' | 'staging' | 'firmware' | 'mdm' | 'purge_edition' | 'forensic_edition') => void;
  onOpenScanner?: () => void;
  onOpenCrashTriage?: () => void;
  onOpenSerialBridge?: () => void;
  onOpenCommandBus?: () => void;
  onOpenAppleIos?: () => void;
  onOpenItunesUnpair?: () => void;
  onOpenVipTrial?: () => void;
  onOpenIndustryMatrix?: () => void;
  onOpenAdisaDossier?: () => void;
  onOpenAcquisitionDossier?: () => void;
  onOpenRecoveryTriage?: () => void;
  onOpenWebApk?: () => void;
  onOpenConnectionHistory?: () => void;
  uiMode?: 'operator' | 'engineering';
  onToggleUiMode?: (mode: 'operator' | 'engineering') => void;
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  sidebarCollapsed?: boolean;
  onToggleSidebarCollapse?: () => void;
  isBridgeLocked?: boolean;
  onSkipOffline?: () => void;
  activeViewMode?: 'home' | 'group_hub' | 'tool';
  activeGroupId?: WorkspaceGroupId;
  onOpenHome?: () => void;
  onOpenGroupHub?: (groupId: WorkspaceGroupId) => void;
  onOpenMasterMenu?: () => void;
  isOnMasterMenu?: boolean;
  onOpenToolDrawer?: () => void;
  zoomPercent?: number;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onResetZoom?: () => void;
  hasActiveOverlay?: boolean;
  onCloseOverlay?: () => void;
  onOpenConsoleBridge?: () => void;
  onJumpCategory?: (category: 'quick_actions' | 'stage' | 'compliance') => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

export const TopNav: React.FC<TopNavProps> = ({
  activeTab,
  onTabChange,
  onOpenCommandBus,
  isBridgeLocked = false,
  onSkipOffline,
  onOpenHome,
  onOpenMasterMenu,
  onOpenToolDrawer,
  hasActiveOverlay = false,
  onCloseOverlay,
  onOpenConsoleBridge,
  onJumpCategory,
  onLogTelemetry,
}) => {
  const currentOverlayLabel = hasActiveOverlay
    ? activeTab === 'all-features'
      ? 'All Tools'
      : WORKSPACE_GROUPS.flatMap((g) => g.subGroups.flatMap((sg) => sg.tools)).find(
          (t) => t.id === activeTab
        )?.label || 'Feature Window'
    : null;

  const handleJump = (category: 'quick_actions' | 'stage' | 'compliance') => {
    if (onCloseOverlay && hasActiveOverlay) {
      onCloseOverlay();
    }
    if (onJumpCategory) {
      onJumpCategory(category);
      return;
    }
    if (onOpenMasterMenu) {
      onOpenMasterMenu();
    }
  };

  return (
    <header className="sticky top-0 z-40 w-full max-w-full transition-colors duration-150 select-none border-b border-slate-200/90 dark:border-slate-800/90 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md text-slate-900 dark:text-slate-100">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-4 sm:gap-8 min-w-0">
        {/* Zone 1: Single-Line Wordmark (+ Optional Active Window Breadcrumb) */}
        <div className="flex items-center gap-2.5 min-w-0 shrink">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              if (onCloseOverlay && hasActiveOverlay) {
                onCloseOverlay();
              } else if (isBridgeLocked) {
                onTabChange('command-console');
              } else if (onOpenMasterMenu) {
                onOpenMasterMenu();
              } else if (onOpenHome) {
                onOpenHome();
              } else {
                onTabChange('master-menu');
              }
            }}
            className="flex items-center gap-2.5 min-w-0 shrink cursor-pointer whitespace-nowrap group"
          >
            <span className="w-7 h-7 rounded-lg bg-blue-600 group-hover:bg-blue-700 text-white flex items-center justify-center shrink-0 transition-colors">
              <PowerStageLogo className="w-4 h-4" />
            </span>
            <span className="font-[family-name:var(--font-display)] text-[15px] font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
              PowerStage Pro
            </span>
          </a>
          {!isBridgeLocked && currentOverlayLabel && onCloseOverlay && (
            <span className="hidden lg:inline-flex items-center gap-2 text-xs text-slate-400 dark:text-slate-600 whitespace-nowrap min-w-0">
              <span aria-hidden="true">/</span>
              <button
                type="button"
                onClick={onCloseOverlay}
                className="font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer truncate max-w-[180px]"
              >
                {currentOverlayLabel}
              </button>
            </span>
          )}
        </div>

        {/* Zone 2: Concise Single-Line Core Station Links */}
        {!isBridgeLocked && (
          <nav
            aria-label="Primary stations"
            className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-600 dark:text-slate-400 shrink-0"
          >
            <button
              type="button"
              onClick={() => onTabChange('master-menu')}
              className={`hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'master-menu'
                  ? 'text-blue-600 dark:text-blue-400 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Overview
            </button>
            <button
              type="button"
              onClick={() => onTabChange('all-features')}
              className={`hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'all-features'
                  ? 'text-blue-600 dark:text-blue-400 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              All Tools
            </button>
            <button
              type="button"
              onClick={() => onTabChange('shop-intake')}
              className={`hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'shop-intake'
                  ? 'text-blue-600 dark:text-blue-400 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Shop Intake
            </button>
            <button
              type="button"
              onClick={() => onTabChange('staging')}
              className={`hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'staging'
                  ? 'text-blue-600 dark:text-blue-400 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Staging
            </button>
            <button
              type="button"
              onClick={() => onTabChange('file-transfer')}
              className={`hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'file-transfer'
                  ? 'text-blue-600 dark:text-blue-400 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              File Transfer
            </button>
            <button
              type="button"
              onClick={() => onTabChange('command-console')}
              className={`hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'command-console'
                  ? 'text-blue-600 dark:text-blue-400 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Console
            </button>
            <button
              type="button"
              onClick={() => onTabChange('nist')}
              className={`hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'nist'
                  ? 'text-blue-600 dark:text-blue-400 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Sanitize
            </button>
          </nav>
        )}

        {/* Zone 3: Live Connection Link + Single Primary Search/Menu Action */}
        <div className="flex items-center gap-2.5 shrink-0">
          <ConnectionSelectorPill
            onOpenConsoleBridge={onOpenConsoleBridge || (() => onTabChange('command-console'))}
            onLogTelemetry={onLogTelemetry}
          />

          {isBridgeLocked && onSkipOffline ? (
            <button
              type="button"
              onClick={onSkipOffline}
              className="h-8 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <span>Enter Hub</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (onOpenToolDrawer) {
                  onOpenToolDrawer();
                } else {
                  onTabChange('all-features');
                }
              }}
              aria-label="Open All Tools directory"
              className={`h-8 px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'all-features'
                  ? 'bg-blue-600 hover:bg-blue-700 text-white'
                  : 'bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950'
              }`}
              title="Open All Tools directory — every workbench and utility in one place"
            >
              <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden min-[440px]:inline">All Tools</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};


