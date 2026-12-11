/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { jsPDF } from 'jspdf';
import {
  BookOpen,
  GraduationCap,
  CheckCircle2,
  PlayCircle,
  Award,
  Download,
  ExternalLink,
  Search,
  ChevronRight,
  RotateCcw,
  Users,
  ClipboardCheck,
  Terminal,
  FileText,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import { subscribeLmsProgress, saveLmsProgress } from '../services/firestoreSyncService';

interface LearningManagementHubProps {
  selectedProfile: OEMProfile;
  onNavigateTab: (tab: any) => void;
  onOpenForensicSuite?: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface LmsLesson {
  id: string;
  title: string;
  durationMin: number;
  summary: string;
  keyTakeaways: string[];
  practiceCommand?: string;
  labTab?: { label: string; tab: string; isForensicSuite?: boolean };
}

interface LmsQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

interface LmsCourse {
  id: string;
  code: string;
  title: string;
  track: 'Staging & ADB' | 'ITAD & NIST 800-88' | 'DFIR & SQLite Forensics' | 'Bare-Metal Recovery' | 'Mobile Threat Defense';
  level: 'Foundation' | 'Specialist' | 'Lead Examiner';
  estimatedMinutes: number;
  description: string;
  lessons: LmsLesson[];
  quiz: LmsQuestion[];
}

interface LearnerProgressState {
  learnerName: string;
  learnerRole: string;
  badgeId: string;
  completedLessons: string[];
  quizScores: Record<string, { scorePct: number; passed: boolean; completedAt: string }>;
  notesByLesson: Record<string, string>;
}

const LMS_STORAGE_KEY = 'powerstage_lms_progress_v1';

const LMS_COURSES: LmsCourse[] = [
  {
    id: 'course-adb-unified',
    code: 'STG-101',
    title: 'Unanimous ADB, Live Pair & Shell Automation',
    track: 'Staging & ADB',
    level: 'Foundation',
    estimatedMinutes: 35,
    description:
      'Master WebUSB ADB transport claiming, Android 11+ mDNS wireless pairing, direct Web Shell probes, ShellADB batch pipelines, and gsocket E2EE remote bench relays.',
    lessons: [
      {
        id: 'stg-101-l1',
        title: '1. WebUSB Endpoint Claiming vs Host ADB Daemon Conflicts',
        durationMin: 8,
        summary:
          'Browsers cannot claim USB Interface 0xFF/0x42/0x01 while a local host adb server holds an active kernel handle. Use adb kill-server cleanly before pairing directly in Chrome/Edge.',
        keyTakeaways: [
          'Android ADB USB class signature is Class 0xFF, Subclass 0x42, Protocol 0x01.',
          'Always disconnect host adb or switch Windows drivers cleanly with WinUSB WCID before browser WebUSB pairing.',
          'Confirm RSA key authorization dialog on the target Android screen during first WebUSB handshake.',
        ],
        practiceCommand: 'adb kill-server && getprop ro.serialno',
        labTab: { label: 'Open ADB & Shell Hub', tab: 'unified-adb' },
      },
      {
        id: 'stg-101-l2',
        title: '2. Android 11+ Live Pair & USB-to-TCP/IP Bridge',
        durationMin: 12,
        summary:
          'Pair wirelessly over ephemeral TLS ports with 6-digit pairing codes or arm TCP/IP port 5555 directly over an active USB ADB session after reading wlan0 IP.',
        keyTakeaways: [
          'Wireless Debugging pairing uses a temporary TLS pairing port before connecting on the active daemon port.',
          'USB-to-Wi-Fi bridging reads ip -f inet addr show wlan0 and sets service.adb.tcp.port 5555.',
          'Use mDNS discovery (_adb-tls-connect._tcp) for zero-cable bench discovery.',
        ],
        practiceCommand: 'ip -f inet addr show wlan0 && setprop service.adb.tcp.port 5555',
        labTab: { label: 'Launch Live Pair Mode', tab: 'unified-adb' },
      },
      {
        id: 'stg-101-l3',
        title: '3. ShellADB Pipelines & gsocket E2EE Remote Staging',
        durationMin: 15,
        summary:
          'Author multi-line deterministic ShellADB recipes sealed with SHA-256 transcripts, or relay localhost:5037 securely across warehouse NATs using SRP-authenticated gsocket tunnels.',
        keyTakeaways: [
          'ShellADB batches execute sequentially against connected hardware with SHA-256 transcripts.',
          'Never expose raw port 5037 or 5555 to public WAN interfaces; encapsulate inside SRP-6 AES-256 gsocket streams.',
          'Export .sh playbooks for repeatable multi-workstation warehouse automation.',
        ],
        practiceCommand: 'gs-netcat -s "<SRP_SECRET>" -l -d 127.0.0.1 -p 5037',
        labTab: { label: 'Open THC / gsocket Lab', tab: 'hackerschoice' },
      },
    ],
    quiz: [
      {
        id: 'q-stg-1',
        prompt: 'Why does WebUSB fail with "Unable to claim interface" even when an Android phone is plugged in?',
        options: [
          'The USB cable only supports USB 3.2 SuperSpeed',
          'The local host adb daemon already claimed the ADB USB interface',
          'Android disables ADB whenever Wi-Fi is turned off',
          'The browser requires an external Java applet',
        ],
        correctIndex: 1,
        explanation: 'Only one USB driver/process can claim the ADB interface at a time; running `adb kill-server` frees it for WebUSB.',
      },
      {
        id: 'q-stg-2',
        prompt: 'Which USB class/subclass/protocol triple identifies an Android ADB interface?',
        options: ['0x08 / 0x06 / 0x50', '0xFF / 0x42 / 0x01', '0x02 / 0x02 / 0x01', '0xFF / 0x00 / 0x00'],
        correctIndex: 1,
        explanation: 'ADB exposes vendor-specific class 0xFF, subclass 0x42, protocol 0x01; Fastboot uses 0xFF / 0x42 / 0x03.',
      },
      {
        id: 'q-stg-3',
        prompt: 'What is the safest way to grant a remote engineer temporary ADB access across a warehouse NAT?',
        options: [
          'Port-forward TCP 5037 directly on the public router',
          'Disable Android USB authorization prompts permanently',
          'Bind ADB to 127.0.0.1 and tunnel via an SRP-authenticated E2EE relay such as gsocket',
          'Email the device /data/misc/adb/adb_keys file',
        ],
        correctIndex: 2,
        explanation: 'Binding to 127.0.0.1 and tunneling over an E2EE SRP relay prevents unauthenticated WAN exposure.',
      },
    ],
  },
  {
    id: 'course-nist-frp',
    code: 'ITAD-204',
    title: 'NIST SP 800-88 Sanitization, Zero-Touch Unclaim & FRP Control',
    track: 'ITAD & NIST 800-88',
    level: 'Specialist',
    estimatedMinutes: 40,
    description:
      'Execute defensible KeyMint cryptographic erasure, verify PersistentDataBlock FRP state, unclaim Google Zero-Touch / Knox devices prior to resale, and issue tamper-evident receipts.',
    lessons: [
      {
        id: 'itad-204-l1',
        title: '1. Google Zero-Touch (ZTE) & Knox Enterprise Unclaim Pre-Flight',
        durationMin: 12,
        summary:
          'Wiping userdata locally without unclaiming IMEI/serial records from Google Zero-Touch or Samsung KME causes devices to re-enroll upon first Wi-Fi setup. Always check dpm list-owners and release cloud enrollment before erasure.',
        keyTakeaways: [
          'Check active Device Owner/Profile Owner via `dpm list-owners` and `dumpsys device_policy`.',
          'Clear AMAPI `factoryResetProtectionAdminIds` or invoke ZTE `customers.devices.unclaim` before factory reset.',
          'Wait for cloud confirmation before printing ITAD Grade-A resale certificates.',
        ],
        practiceCommand: 'dumpsys device_policy | grep -iE "Device Owner|Profile Owner|frp"',
        labTab: { label: 'Open MDM / Unclaim Hub', tab: 'mdm' },
      },
      {
        id: 'itad-204-l2',
        title: '2. NIST 800-88 Purge vs Clear & PersistentDataBlock FRP Audit',
        durationMin: 15,
        summary:
          'Inspect hardware-backed FRP partition flags (`ro.frp.pst`, `dumpsys persistent_data_block`), execute cryptographic KeyMint Purge / Fastboot userdata+metadata+frp sanitization, and verify residual entropy.',
        keyTakeaways: [
          'NIST 800-88 Purge on modern Android flash relies on KeyMint / TEE key destruction plus metadata wipe rather than legacy multi-pass overwrites.',
          'An uncleared `persistent_data_block` triggers Google Account Lock after factory reset.',
          'Generate SHA-256 sanitization receipts tying serial number, operator, and timestamp.',
        ],
        practiceCommand: 'getprop ro.frp.pst && dumpsys persistent_data_block',
        labTab: { label: 'Launch NIST 800-88 Wipe', tab: 'nist' },
      },
      {
        id: 'itad-204-l3',
        title: '3. OEM Factory Reset APIs & TestHarness Provisioning Reset',
        durationMin: 13,
        summary:
          'Compare MDM cloud wipe commands (Samsung Knox Wipe, Google AMAPI IssueCommand RESET_PASSWORD/WIPE, Zebra MX PowerMgr) with physical ADB TestHarness and Fastboot `-w` flows.',
        keyTakeaways: [
          'AMAPI `WIPE_DATA_FLAG_WIPE_EXTERNAL_STORAGE` ensures SD/shared media clearance.',
          'Fastboot `erase:userdata` + `erase:metadata` must be paired with `bootloader` unlock state verification.',
        ],
        labTab: { label: 'Open Compliance & Audit Hub', tab: 'compliance' },
      },
    ],
    quiz: [
      {
        id: 'q-itad-1',
        prompt: 'Why does a factory-reset enterprise Android phone still display a corporate enrollment lock screen on setup?',
        options: [
          'The battery is below 50%',
          'Its hardware IMEI/serial remains claimed in Google Zero-Touch, Samsung KME, or MDM portal',
          'The USB-C cable was unplugged too early',
          'Developer Options were enabled prior to reset',
        ],
        correctIndex: 1,
        explanation: 'Cloud enrollment registries re-apply enterprise provisioning during Setup Wizard unless the device is unclaimed via the vendor API.',
      },
      {
        id: 'q-itad-2',
        prompt: 'Which ADB property and system service verify Factory Reset Protection partition state on Android?',
        options: [
          'ro.hardware.nfc & dumpsys battery',
          'ro.frp.pst & dumpsys persistent_data_block',
          'ro.boot.serialno & dumpsys audio',
          'persist.sys.timezone & dumpsys wifi',
        ],
        correctIndex: 1,
        explanation: '`ro.frp.pst` points to the persistent data block partition and `dumpsys persistent_data_block` reports active FRP lock & OEM unlock flags.',
      },
      {
        id: 'q-itad-3',
        prompt: 'Under NIST SP 800-88 Rev. 1, why is cryptographic erasure preferred over 7-pass pattern overwrites on mobile UFS flash?',
        options: [
          'Overwrites skip wear-leveling blocks and degrade NAND; destroying KeyMint/FBE keys renders all blocks unrecoverable',
          'USB 2.0 does not allow writing zeros',
          'Android disables dd on all devices',
          'Multi-pass overwrites are only for iOS',
        ],
        correctIndex: 0,
        explanation: 'Flash wear-leveling remaps logical sectors; destroying the File-Based Encryption / KeyMint master keys cryptographically purges all physical pages.',
      },
    ],
  },
  {
    id: 'course-dfir-sqlite',
    code: 'DFIR-302',
    title: 'ForensicStage DFIR, Read-Only SQL Explorer & FRE 902(14)',
    track: 'DFIR & SQLite Forensics',
    level: 'Lead Examiner',
    estimatedMinutes: 45,
    description:
      'Acquire RF-isolated streams, unpack Android .ab backups in RAM, inspect SQLite schemas and uncommitted -wal journals, run custom read-only SELECT queries, and seal Rule 702 audit reports.',
    lessons: [
      {
        id: 'dfir-302-l1',
        title: '1. RF Radio Isolation, Dual SHA-256/MD5 & .UFD Manifest Parity',
        durationMin: 12,
        summary:
          'Prevent remote wipe commands during seizure with 1ms WebUSB RF isolation, compute in-flight WebCrypto SHA-256 digests without touching USB flash drives, and verify 0-bit Hamming delta against .ufd manifests.',
        keyTakeaways: [
          'FRE 902(14) self-authentication requires reproducible cryptographic hash parity from acquisition through analysis.',
          'Any single bit flip produces ~128 flipped avalanche bits in SHA-256 and invalidates custody.',
        ],
        labTab: { label: 'Open ForensicStage DFIR Suite', tab: 'forensics', isForensicSuite: true },
      },
      {
        id: 'dfir-302-l2',
        title: '2. Running Custom Read-Only SELECT Queries in SQL Explorer',
        durationMin: 18,
        summary:
          'Navigate table columns via PRAGMA table_info, compose filtered WHERE/ORDER BY SELECT queries using the SQL Editor or Visual SELECT Builder, decode Android/iOS/WebKit timestamps, and export CSV/Rule 702 ledgers.',
        keyTakeaways: [
          'All queries run inside WebAssembly RAM behind a strict read-only SELECT guard blocking INSERT/UPDATE/DELETE/DROP.',
          'Every executed custom SELECT query is logged verbatim with database SHA-256 and row counts for Rule 702 reproducibility.',
          'Mobile epochs vary by OS: Android uses Unix ms, iOS uses Cocoa seconds since 2001, and Chromium uses WebKit µs since 1601.',
        ],
        practiceCommand: 'SELECT _id, address, datetime(date/1000, "unixepoch") AS utc_time, body FROM sms ORDER BY date DESC LIMIT 100;',
        labTab: { label: 'Launch ForensicStage SQL Explorer', tab: 'forensics', isForensicSuite: true },
      },
      {
        id: 'dfir-302-l3',
        title: '3. -wal Journal Dissection & Unallocated B-Tree Freelist Carving',
        durationMin: 15,
        summary:
          'Deleted records and uncheckpointed transactions often survive inside -wal frames or unallocated SQLite B-Tree slack pages. Dissect WAL headers (0x377f0682) and seal carved artifacts to a Merkle root.',
        keyTakeaways: [
          'Check companion `-wal` files alongside primary `.db` artifacts before running SQLite checkpointing.',
          'Merkle roots bind each carved page offset and Shannon entropy score tamper-evidently.',
        ],
      },
    ],
    quiz: [
      {
        id: 'q-dfir-1',
        prompt: 'Why does ForensicStage SQL Explorer enforce a strict Read-Only SELECT guard on mounted SQLite files?',
        options: [
          'WebAssembly cannot write numbers',
          'To uphold FRE 902(14) / Rule 702 evidence immutability and prevent accidental mutation of mounted artifacts',
          'SQLite does not support DELETE statements',
          'To compress the database automatically',
        ],
        correctIndex: 1,
        explanation: 'Forensic analysis must never alter source evidence state; blocking write/DDL statements protects chain-of-custody integrity.',
      },
      {
        id: 'q-dfir-2',
        prompt: 'Which epoch offset does Apple iOS CoreData / Manifest SQLite databases commonly use?',
        options: [
          'Seconds since 1970-01-01',
          'Milliseconds since 1980-01-01',
          'Seconds since 2001-01-01T00:00:00Z (Cocoa Epoch, +978307200s)',
          'Microseconds since 1601-01-01',
        ],
        correctIndex: 2,
        explanation: 'Apple Cocoa/CoreData timestamps measure seconds (or nanoseconds) elapsed since 2001-01-01 UTC.',
      },
      {
        id: 'q-dfir-3',
        prompt: 'Where do recent deleted or uncommitted SQLite writes frequently persist prior to checkpointing?',
        options: [
          'Inside /system/build.prop',
          'Inside the companion -wal write-ahead log and unallocated B-Tree freelist pages',
          'Inside the USB-C Power Delivery controller',
          'Inside /vendor/etc/fstab',
        ],
        correctIndex: 1,
        explanation: 'Write-Ahead Logs (-wal) hold uncheckpointed frames, and SQLite freelist/slack pages retain unoverwritten B-Tree payloads.',
      },
    ],
  },
  {
    id: 'course-baremetal-recovery',
    code: 'REC-210',
    title: 'Bare-Metal Flashing: Fastboot A/B, Samsung Odin & EDL / BROM',
    track: 'Bare-Metal Recovery',
    level: 'Specialist',
    estimatedMinutes: 30,
    description:
      'Recover soft-bricked fleets directly in the browser using WebUSB Fastboot A/B slot flashing, Samsung Odin LOKE tarballs, Qualcomm EDL 9008 programmers, and MediaTek BROM clients.',
    lessons: [
      {
        id: 'rec-210-l1',
        title: '1. Fastboot A/B Seamless Slots & Partition Flashing',
        durationMin: 10,
        summary:
          'Verify active slot (`current-slot`), unlock state, and flash verified `boot`, `init_boot`, or `recovery` images cleanly over WebUSB Fastboot without platform-tools installed.',
        keyTakeaways: [
          'Confirm `getvar current-slot` before flashing boot/vbmeta partitions on A/B devices.',
          'Mismatched vbmeta verification flags trigger dm-verity bootloops.',
        ],
        practiceCommand: 'fastboot getvar all',
        labTab: { label: 'Open Fastboot Flasher', tab: 'fastboot' },
      },
      {
        id: 'rec-210-l2',
        title: '2. Samsung Odin LOKE, PIT Tables & Carrier CSC Switching',
        durationMin: 10,
        summary:
          'Parse Samsung PIT partition layouts over WebUSB Download Mode and align BL/AP/CP/CSC tarballs cleanly.',
        keyTakeaways: [
          'Using HOME_CSC preserves userdata while CSC wipes cleanly for refurbishing.',
          'Always verify binary bit/bootloader revision (SW REV) before flashing.',
        ],
        labTab: { label: 'Launch Odin LOKE Flasher', tab: 'odin' },
      },
      {
        id: 'rec-210-l3',
        title: '3. Emergency Download (EDL 9008) & MediaTek BROM Pre-Boot Recovery',
        durationMin: 10,
        summary:
          'When Fastboot and Recovery are unreachable, enter Qualcomm Sahara/Firehose 9008 or MediaTek BROM mode using WinUSB WCID driver auto-claim.',
        keyTakeaways: [
          'Use signed OEM Firehose MBN/ELF programmers matching the SoC HWID/PK_HASH.',
        ],
        labTab: { label: 'Open Driver Auto-Installer', tab: 'drivers' },
      },
    ],
    quiz: [
      {
        id: 'q-rec-1',
        prompt: 'What happens if you flash a modified boot image on an AVB 2.0 device without matching vbmeta handling?',
        options: [
          'The battery fast-charges at 65W',
          'dm-verity / Android Verified Boot halts boot with a corruption/red-state warning',
          'Bluetooth pairing resets',
          'SIM slot 2 activates automatically',
        ],
        correctIndex: 1,
        explanation: 'AVB 2.0 validates partition hashes chained from `vbmeta`; mismatched digests cause boot verification failure.',
      },
      {
        id: 'q-rec-2',
        prompt: 'Which USB VID/PID or protocol stage handles Qualcomm hard-brick recovery before Fastboot loads?',
        options: [
          'MTP Media Mode',
          'Qualcomm HS-USB QDLoader 9008 (EDL Sahara/Firehose)',
          'ADB Sideload',
          'RNDIS USB Tethering',
        ],
        correctIndex: 1,
        explanation: 'Qualcomm MaskROM enters EDL mode (VID 0x05C6 / PID 0x9008) using the Sahara and Firehose XML protocols.',
      },
    ],
  },
  {
    id: 'course-mobile-threat-defense',
    code: 'SEC-301',
    title: 'Mobile Threat Defense: Overlay, USB & Zero-Click Hardening',
    track: 'Mobile Threat Defense',
    level: 'Specialist',
    estimatedMinutes: 45,
    description:
      'Audit and defend mobile fleets against UI overlay/tapjacking (SYSTEM_ALERT_WINDOW & Accessibility abuse), physical/USB AOAP & cable attacks, and remote zero-click parser compromises.',
    lessons: [
      {
        id: 'sec-301-l1',
        title: '1. Overlay Attacks: SYSTEM_ALERT_WINDOW, Accessibility & Tapjacking Defense',
        durationMin: 15,
        summary:
          'Overlay malware draws transparent or pixel-identical layers above sensitive banking, OTP, or permission prompts via SYSTEM_ALERT_WINDOW or Accessibility Services. Audit third-party appops grants and enforce non-obscured touch filtering (setHideOverlayWindows(true)).',
        keyTakeaways: [
          'Audit third-party overlay permissions with `cmd appops query-op --op SYSTEM_ALERT_WINDOW allow`.',
          'Restrict Accessibility Services (`enabled_accessibility_services`) and disable unknown-source sideloading in DPC/Kiosk recipes.',
          'Sensitive enterprise apps should enforce `setHideOverlayWindows(true)` and `filterTouchesWhenObscured` to block tapjacking.',
        ],
        practiceCommand: 'cmd appops query-op --op SYSTEM_ALERT_WINDOW allow && settings get secure enabled_accessibility_services',
        labTab: { label: 'Open Threat Posture Auditor', tab: 'unified-adb' },
      },
      {
        id: 'sec-301-l2',
        title: '2. USB & Physical Access Security: Juice Jacking, AOAP & ADB Key Hygiene',
        durationMin: 15,
        summary:
          'Modified charging cables or untrusted kiosks abuse Android Open Accessory Protocol (AOAP) or left-enabled ADB interfaces to extract data silently. Always lock down `adb_enabled=0` and reset `persist.sys.usb.config` before shipping staged phones.',
        keyTakeaways: [
          'Require charge-only data blockers or trusted personal chargers outside the bench.',
          'Disable `settings put global adb_enabled 0` and revoke staging workstation RSA `adb_keys` on device handover.',
          'Verify OS USB restriction modes block unauthenticated data connections while the screen is locked.',
        ],
        practiceCommand: 'settings get global adb_enabled && getprop persist.sys.usb.config',
        labTab: { label: 'Launch USB Hygiene Probe', tab: 'unified-adb' },
      },
      {
        id: 'sec-301-l3',
        title: '3. Remote Zero-Click Exploits: Security Patches, Lockdown Modes & Crash Triage',
        durationMin: 15,
        summary:
          'Zero-click exploits deliver malformed SMS/MMS or messaging payloads that compromise background parsers without user interaction. Enforce prompt OS security patch currency, hardened OS modes (Apple Lockdown Mode / Android Advanced Protection), periodic reboots, and DFIR tombstone/SQLite inspection.',
        keyTakeaways: [
          'Verify `ro.build.version.security_patch` currency and `ro.boot.verifiedbootstate=green` before enterprise deployment.',
          'Repeated native parser crashes or unexplained reboot loops require tombstone capture and forensic triage.',
          'Regular device restarts help evict non-persistent in-memory implants.',
        ],
        practiceCommand: 'getprop ro.build.version.security_patch && getprop ro.boot.verifiedbootstate',
        labTab: { label: 'Launch ForensicStage DFIR', tab: 'forensics', isForensicSuite: true },
      },
    ],
    quiz: [
      {
        id: 'q-sec-1',
        prompt: 'Which Android permission and service pair are most commonly abused in Overlay & Cloak-and-Dagger tapjacking attacks?',
        options: [
          'BLUETOOTH_SCAN and NFC',
          'SYSTEM_ALERT_WINDOW and Android Accessibility Services',
          'CAMERA and ACCESS_COARSE_LOCATION',
          'WAKE_LOCK and VIBRATE',
        ],
        correctIndex: 1,
        explanation: 'Malware abuses SYSTEM_ALERT_WINDOW or Accessibility Services to draw deceptive fake UI layers or silently click hidden permission prompts.',
      },
      {
        id: 'q-sec-2',
        prompt: 'How should Android app developers harden sensitive login or confirmation screens against invisible overlays?',
        options: [
          'Set screen brightness to maximum',
          'Use setHideOverlayWindows(true) and touch-filtering (filterTouchesWhenObscured) APIs',
          'Store credentials in plaintext inside SharedPreferences',
          'Disable HTTPS certificate pinning',
        ],
        correctIndex: 1,
        explanation: '`setHideOverlayWindows(true)` and obscured-touch filtering prevent non-system overlay windows from masking or intercepting taps.',
      },
      {
        id: 'q-sec-3',
        prompt: 'What defensive measure best stops rogue-cable / AOAP / unauthenticated ADB extraction on a staged fleet device?',
        options: [
          'Leaving adb_enabled=1 permanently open for convenience',
          'Disabling adb_enabled=0 before handover, enforcing USB lock modes, and using charge-only cables/data blockers',
          'Installing third-party APK cleaners from unknown websites',
          'Switching the display timeout to 30 minutes',
        ],
        correctIndex: 1,
        explanation: 'Closing ADB after staging, enabling OS USB lock modes, and blocking USB data pins eliminate unauthorized cable/AOAP data paths.',
      },
      {
        id: 'q-sec-4',
        prompt: 'Because zero-click exploits require zero user taps, which defense combination reduces risk most effectively?',
        options: [
          'Turning off spellcheck',
          'Applying OS security patches promptly, enabling Lockdown/Advanced Protection modes, and rebooting regularly',
          'Disabling display animations',
          'Switching wallpaper weekly',
        ],
        correctIndex: 1,
        explanation: 'Prompt OS patching closes parser flaws, Lockdown/Advanced Protection narrows exposed attack surfaces, and regular reboots clear non-persistent memory implants.',
      },
    ],
  },
];

const DEFAULT_PROGRESS: LearnerProgressState = {
  learnerName: 'Lead Technician',
  learnerRole: 'Lead Staging & DFIR Engineer',
  badgeId: 'PS-ENG-001',
  completedLessons: [],
  quizScores: {},
  notesByLesson: {},
};

export const LearningManagementHub: React.FC<LearningManagementHubProps> = ({
  selectedProfile,
  onNavigateTab,
  onOpenForensicSuite,
  onLogTelemetry,
}) => {
  const [progress, setProgress] = useState<LearnerProgressState>(() => {
    try {
      const raw = localStorage.getItem(LMS_STORAGE_KEY);
      if (raw) {
        return { ...DEFAULT_PROGRESS, ...JSON.parse(raw) };
      }
    } catch {
      // ignore parse issues
    }
    return DEFAULT_PROGRESS;
  });

  const { user, isAuthReady } = useFirebaseAuth();
  const isHydratingCloudRef = useRef<boolean>(false);
  const hasLoadedCloudRef = useRef<boolean>(false);
  const [viewMode, setViewMode] = useState<'courses' | 'roster' | 'certificates'>('courses');
  const [trackFilter, setTrackFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCourseId, setSelectedCourseId] = useState<string>(LMS_COURSES[0].id);
  const [selectedLessonId, setSelectedLessonId] = useState<string>(LMS_COURSES[0].lessons[0].id);
  const [showQuiz, setShowQuiz] = useState<boolean>(false);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState<boolean>(false);

  useEffect(() => {
    try {
      localStorage.setItem(LMS_STORAGE_KEY, JSON.stringify(progress));
    } catch {
      // ignore storage quota
    }
  }, [progress]);

  useEffect(() => {
    if (!isAuthReady || !user || !user.emailVerified) {
      hasLoadedCloudRef.current = false;
      return;
    }
    const unsub = subscribeLmsProgress(user.uid, (cloudProgress) => {
      hasLoadedCloudRef.current = true;
      if (cloudProgress) {
        isHydratingCloudRef.current = true;
        setProgress((prev) => ({
          ...prev,
          ...cloudProgress,
          completedLessons: Array.from(
            new Set([...cloudProgress.completedLessons, ...prev.completedLessons])
          ),
          quizScores: { ...prev.quizScores, ...cloudProgress.quizScores },
          notesByLesson: { ...prev.notesByLesson, ...cloudProgress.notesByLesson },
        }));
        setTimeout(() => {
          isHydratingCloudRef.current = false;
        }, 50);
      } else {
        void saveLmsProgress(user.uid, progress);
      }
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthReady, user]);

  useEffect(() => {
    if (
      !isAuthReady ||
      !user ||
      !user.emailVerified ||
      !hasLoadedCloudRef.current ||
      isHydratingCloudRef.current
    ) {
      return;
    }
    const timer = setTimeout(() => {
      void saveLmsProgress(user.uid, progress);
    }, 450);
    return () => clearTimeout(timer);
  }, [progress, isAuthReady, user]);

  const filteredCourses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return LMS_COURSES.filter((c) => {
      const trackMatch = trackFilter === 'All' || c.track === trackFilter;
      const textMatch =
        !q ||
        c.title.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q);
      return trackMatch && textMatch;
    });
  }, [trackFilter, searchQuery]);

  const activeCourse = useMemo(
    () => LMS_COURSES.find((c) => c.id === selectedCourseId) || LMS_COURSES[0],
    [selectedCourseId]
  );

  const activeLesson = useMemo(
    () => activeCourse.lessons.find((l) => l.id === selectedLessonId) || activeCourse.lessons[0],
    [activeCourse, selectedLessonId]
  );

  const totalLessonsCount = useMemo(
    () => LMS_COURSES.reduce((acc, c) => acc + c.lessons.length, 0),
    []
  );

  const passedCertsCount = Object.values(progress.quizScores).filter((q) => q.passed).length;
  const overallCompletionPct = Math.round(
    (progress.completedLessons.length / Math.max(1, totalLessonsCount)) * 100
  );

  const handleToggleLessonComplete = (lessonId: string) => {
    setProgress((prev) => {
      const exists = prev.completedLessons.includes(lessonId);
      const nextCompleted = exists
        ? prev.completedLessons.filter((id) => id !== lessonId)
        : [...prev.completedLessons, lessonId];
      return { ...prev, completedLessons: nextCompleted };
    });
    onLogTelemetry?.('info', `Updated LMS module completion state (${lessonId})`);
  };

  const handleSubmitQuiz = () => {
    const questions = activeCourse.quiz;
    let correct = 0;
    for (const q of questions) {
      if (quizAnswers[q.id] === q.correctIndex) correct++;
    }
    const scorePct = Math.round((correct / Math.max(1, questions.length)) * 100);
    const passed = scorePct >= 75;

    setQuizSubmitted(true);
    setProgress((prev) => {
      const autoLessons = passed
        ? Array.from(new Set([...prev.completedLessons, ...activeCourse.lessons.map((l) => l.id)]))
        : prev.completedLessons;
      return {
        ...prev,
        completedLessons: autoLessons,
        quizScores: {
          ...prev.quizScores,
          [activeCourse.id]: {
            scorePct,
            passed,
            completedAt: new Date().toISOString(),
          },
        },
      };
    });
    onLogTelemetry?.(
      passed ? 'success' : 'warn',
      `LMS Assessment ${activeCourse.code} submitted by ${progress.learnerName}: ${scorePct}% (${passed ? 'PASSED' : 'RETAKE REQUIRED'})`
    );
  };

  const handleDownloadCertificatePdf = (course: LmsCourse) => {
    const scoreRecord = progress.quizScores[course.id];
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter' });

    doc.setFillColor(248, 250, 252);
    doc.rect(0, 0, 792, 612, 'F');
    doc.setDrawColor(37, 99, 235);
    doc.setLineWidth(3);
    doc.rect(28, 28, 736, 556);

    doc.setTextColor(37, 99, 235);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('POWERSTAGE PRO // FORENSICSTAGE TECHNICAL ACADEMY', 396, 95, { align: 'center' });

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(30);
    doc.text('CERTIFICATE OF TECHNICAL COMPETENCY', 396, 155, { align: 'center' });

    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(13);
    doc.text('This certifies that', 396, 210, { align: 'center' });

    doc.setTextColor(5, 150, 105);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(26);
    doc.text(`${progress.learnerName} (${progress.badgeId})`, 396, 252, { align: 'center' });

    doc.setTextColor(51, 65, 85);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(13);
    doc.text(`${progress.learnerRole} — Active Profile: ${selectedProfile.name}`, 396, 285, { align: 'center' });

    doc.setFontSize(14);
    doc.text('has successfully completed the curriculum and verified assessment for:', 396, 330, { align: 'center' });

    doc.setTextColor(30, 64, 175);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    doc.text(`[${course.code}] ${course.title}`, 396, 370, { align: 'center' });

    doc.setTextColor(100, 116, 139);
    doc.setFont('courier', 'normal');
    doc.setFontSize(11);
    doc.text(
      `Track: ${course.track}  |  Score: ${scoreRecord?.scorePct ?? 100}%  |  Issued UTC: ${(scoreRecord?.completedAt || new Date().toISOString()).slice(0, 10)}`,
      396,
      430,
      { align: 'center' }
    );

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(1);
    doc.line(180, 505, 612, 505);
    doc.setFontSize(10);
    doc.text('Verified Operational Readiness Credential · PowerStage Pro LMS', 396, 525, { align: 'center' });

    doc.save(`${course.code}_${progress.badgeId}_Certificate.pdf`);
    onLogTelemetry?.('success', `Generated LMS Competency Certificate PDF for ${course.code}`);
  };

  const handleExportLmsTranscriptJson = () => {
    const payload = {
      schema: 'PowerStage-LMS-xAPI-Transcript-v1',
      exportedAtUtc: new Date().toISOString(),
      learner: {
        name: progress.learnerName,
        role: progress.learnerRole,
        badgeId: progress.badgeId,
      },
      summary: {
        completedLessons: progress.completedLessons.length,
        totalLessons: totalLessonsCount,
        overallCompletionPct,
        certificationsEarned: passedCertsCount,
      },
      courseAssessments: progress.quizScores,
      completedLessonIds: progress.completedLessons,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${progress.badgeId}_LMS_Transcript.json`;
    a.click();
    URL.revokeObjectURL(url);
    onLogTelemetry?.('success', `Exported LMS training transcript JSON for ${progress.learnerName}`);
  };

  const courseLessonsDone = activeCourse.lessons.filter((l) =>
    progress.completedLessons.includes(l.id)
  ).length;
  const activeQuizRecord = progress.quizScores[activeCourse.id];

  return (
    <div className="space-y-5">
      {/* Top LMS Command Header */}
      <div className="p-5 rounded-2xl border bg-white border-slate-200 text-slate-900 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500">
            <GraduationCap className="w-4 h-4 text-blue-600" />
            <span className="text-blue-600 font-semibold">Technician Training &amp; Certification Academy</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{overallCompletionPct}% Curriculum Complete</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums text-emerald-700 font-semibold">{passedCertsCount} / {LMS_COURSES.length} Certs Passed</span>
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Learning Management System (LMS) &amp; Hands-On Lab Curriculum
          </h1>
          <p className="text-xs max-w-3xl text-slate-600">
            Role-based certification tracks for Staging Engineers, ITAD NIST 800-88 Operators, and DFIR Examiners with live tool launchpads, graded assessments, and PDF credentials.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportLmsTranscriptJson}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-emerald-600" />
            <span>Export xAPI Transcript</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setProgress((prev) => ({
                ...prev,
                completedLessons: [],
                quizScores: {},
              }));
              setQuizAnswers({});
              setQuizSubmitted(false);
              onLogTelemetry?.('info', 'Reset LMS lesson & assessment progress');
            }}
            className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 hover:text-slate-900 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Progress</span>
          </button>
        </div>
      </div>

      {/* Mode Tabs & Compact KPI Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200 w-fit">
          {[
            { id: 'courses', label: 'Curriculum & Interactive Labs', icon: BookOpen },
            { id: 'roster', label: 'Learner Profile & Credentials', icon: Users },
            { id: 'certificates', label: `Earned Certificates (${passedCertsCount})`, icon: Award },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = viewMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewMode(tab.id as any)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 text-xs font-mono text-slate-500 tabular-nums">
          <span>Active Learner: <strong className="text-slate-900">{progress.learnerName}</strong></span>
          <span aria-hidden="true">·</span>
          <span>Badge: <strong className="text-blue-600">{progress.badgeId}</strong></span>
        </div>
      </div>

      {/* VIEW 1: COURSES + TWO-ZONE WORKSPACE */}
      {viewMode === 'courses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Course & Syllabus Sidebar (~33%) */}
          <div className="lg:col-span-4 space-y-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search courses or codes (STG, ITAD, DFIR)..."
                  className="w-full pl-8 pr-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {['All', 'Staging & ADB', 'ITAD & NIST 800-88', 'DFIR & SQLite Forensics', 'Bare-Metal Recovery', 'Mobile Threat Defense'].map((tr) => (
                  <button
                    key={tr}
                    type="button"
                    onClick={() => setTrackFilter(tr)}
                    className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition ${
                      trackFilter === tr
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:text-slate-900 border border-slate-200'
                    }`}
                  >
                    {tr}
                  </button>
                ))}
              </div>

              <div className="space-y-2 pt-1">
                {filteredCourses.map((course) => {
                  const isSelected = course.id === activeCourse.id;
                  const doneCount = course.lessons.filter((l) =>
                    progress.completedLessons.includes(l.id)
                  ).length;
                  const quizInfo = progress.quizScores[course.id];

                  return (
                    <button
                      key={course.id}
                      type="button"
                      onClick={() => {
                        setSelectedCourseId(course.id);
                        setSelectedLessonId(course.lessons[0].id);
                        setShowQuiz(false);
                        setQuizAnswers({});
                        setQuizSubmitted(false);
                      }}
                      className={`w-full text-left p-3.5 rounded-xl border transition cursor-pointer space-y-1.5 ${
                        isSelected
                          ? 'bg-blue-50 border-blue-400'
                          : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                        <span className="text-blue-600 font-bold">{course.code} · {course.level}</span>
                        <span className={quizInfo?.passed ? 'text-emerald-700 font-bold' : 'text-slate-500'}>
                          {quizInfo?.passed ? `Certified (${quizInfo.scorePct}%)` : `${doneCount}/${course.lessons.length} modules`}
                        </span>
                      </div>
                      <div className="text-xs font-bold text-slate-900 leading-snug">{course.title}</div>
                      <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full transition-all ${quizInfo?.passed ? 'bg-emerald-500' : 'bg-blue-600'}`}
                          style={{
                            width: `${Math.round((doneCount / Math.max(1, course.lessons.length)) * 100)}%`,
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Active Course Module Outline */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 shadow-xs">
              <div className="text-xs font-mono font-bold text-slate-800 border-b border-slate-200 pb-2">
                {activeCourse.code} Syllabus ({courseLessonsDone}/{activeCourse.lessons.length})
              </div>
              <div className="space-y-1.5">
                {activeCourse.lessons.map((lesson) => {
                  const isCurrent = !showQuiz && activeLesson.id === lesson.id;
                  const isDone = progress.completedLessons.includes(lesson.id);
                  return (
                    <button
                      key={lesson.id}
                      type="button"
                      onClick={() => {
                        setShowQuiz(false);
                        setSelectedLessonId(lesson.id);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2 cursor-pointer transition ${
                        isCurrent
                          ? 'bg-blue-50 border border-blue-200 text-blue-800 font-semibold'
                          : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <span className="truncate flex items-center gap-2">
                        {isDone ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <PlayCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        <span className="truncate">{lesson.title}</span>
                      </span>
                      <span className="text-[10px] font-mono text-slate-500 tabular-nums shrink-0">
                        {lesson.durationMin}m
                      </span>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => setShowQuiz(true)}
                  className={`w-full text-left px-3 py-2.5 rounded-lg text-xs flex items-center justify-between gap-2 cursor-pointer transition border ${
                    showQuiz
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <ClipboardCheck className="w-3.5 h-3.5 text-amber-600" />
                    <span>Certification Exam ({activeCourse.quiz.length} Questions)</span>
                  </span>
                  <span className="text-[10px] font-mono tabular-nums">
                    {activeQuizRecord ? `${activeQuizRecord.scorePct}%` : '75% Pass'}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Main Learning & Assessment Stage (~67%) */}
          <div className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5 shadow-xs">
            {!showQuiz ? (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
                  <div className="space-y-1">
                    <div className="text-xs font-mono text-slate-500">
                      <span className="text-blue-600 font-semibold">{activeCourse.code}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{activeCourse.track}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="tabular-nums">{activeLesson.durationMin} min module</span>
                    </div>
                    <h2 className="text-lg font-bold text-slate-900">{activeLesson.title}</h2>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleToggleLessonComplete(activeLesson.id)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap ${
                      progress.completedLessons.includes(activeLesson.id)
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {progress.completedLessons.includes(activeLesson.id)
                        ? 'Module Completed'
                        : 'Mark Module Complete'}
                    </span>
                  </button>
                </div>

                <p className="text-sm text-slate-700 leading-relaxed">{activeLesson.summary}</p>

                <div className="space-y-2">
                  <h3 className="text-xs font-mono uppercase text-slate-500 font-bold">
                    Key Operational Takeaways
                  </h3>
                  <ul className="space-y-2 text-xs text-slate-800">
                    {activeLesson.keyTakeaways.map((pt, i) => (
                      <li key={i} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-2.5">
                        <span className="font-mono text-blue-600 font-bold tabular-nums">0{i + 1}.</span>
                        <span className="leading-relaxed">{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {activeLesson.practiceCommand && (
                  <div className="space-y-1.5">
                    <span className="text-xs font-mono text-slate-500 block">
                      Recommended Lab Command ({selectedProfile.name})
                    </span>
                    <pre className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs text-slate-900 overflow-x-auto">
                      {activeLesson.practiceCommand}
                    </pre>
                  </div>
                )}

                {/* Learner Study Notes */}
                <div className="space-y-1.5">
                  <label className="text-xs font-mono text-slate-500 block">
                    Personal Bench / Field Study Notes (Auto-Saved)
                  </label>
                  <textarea
                    rows={3}
                    value={progress.notesByLesson[activeLesson.id] || ''}
                    onChange={(e) =>
                      setProgress((prev) => ({
                        ...prev,
                        notesByLesson: { ...prev.notesByLesson, [activeLesson.id]: e.target.value },
                      }))
                    }
                    placeholder="Record device-specific quirks, ADB properties, or SOP notes for this module..."
                    className="w-full p-3 rounded-xl bg-slate-50 border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </div>

                {/* Hands-On Lab & Next Step Footer */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
                  {activeLesson.labTab ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (activeLesson.labTab?.isForensicSuite && onOpenForensicSuite) {
                          onOpenForensicSuite();
                        } else if (activeLesson.labTab) {
                          onNavigateTab(activeLesson.labTab.tab);
                        }
                      }}
                      className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      <span>{activeLesson.labTab.label}</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  ) : (
                    <div />
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const idx = activeCourse.lessons.findIndex((l) => l.id === activeLesson.id);
                        if (idx >= 0 && idx + 1 < activeCourse.lessons.length) {
                          setSelectedLessonId(activeCourse.lessons[idx + 1].id);
                        } else {
                          setShowQuiz(true);
                        }
                      }}
                      className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>
                        {activeCourse.lessons[activeCourse.lessons.length - 1].id === activeLesson.id
                          ? 'Proceed to Certification Exam'
                          : 'Next Module'}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              /* CERTIFICATION EXAM VIEW */
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                  <div>
                    <div className="text-xs font-mono text-amber-700 font-semibold">
                      {activeCourse.code} Competency Assessment · Passing Threshold 75%
                    </div>
                    <h2 className="text-lg font-bold text-slate-900">{activeCourse.title} Exam</h2>
                  </div>
                  {activeQuizRecord?.passed && (
                    <button
                      type="button"
                      onClick={() => handleDownloadCertificatePdf(activeCourse)}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Award className="w-3.5 h-3.5" />
                      <span>Download PDF Certificate</span>
                    </button>
                  )}
                </div>

                <div className="space-y-4">
                  {activeCourse.quiz.map((q, qIdx) => {
                    const chosen = quizAnswers[q.id];
                    return (
                      <div key={q.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                        <div className="text-xs font-bold text-slate-900">
                          Question {qIdx + 1}: {q.prompt}
                        </div>
                        <div className="space-y-1.5">
                          {q.options.map((opt, optIdx) => {
                            const selected = chosen === optIdx;
                            const isCorrect = optIdx === q.correctIndex;
                            let cls = 'bg-white border-slate-200 text-slate-700 hover:border-slate-300';
                            if (quizSubmitted) {
                              if (isCorrect) {
                                cls = 'bg-emerald-50 border-emerald-400 text-emerald-800 font-semibold';
                              } else if (selected && !isCorrect) {
                                cls = 'bg-rose-50 border-rose-400 text-rose-800';
                              }
                            } else if (selected) {
                              cls = 'bg-blue-50 border-blue-500 text-blue-800 font-semibold';
                            }

                            return (
                              <button
                                key={optIdx}
                                type="button"
                                disabled={quizSubmitted}
                                onClick={() =>
                                  setQuizAnswers((prev) => ({ ...prev, [q.id]: optIdx }))
                                }
                                className={`w-full text-left px-3 py-2 rounded-lg border text-xs transition cursor-pointer ${cls}`}
                              >
                                {opt}
                              </button>
                            );
                          })}
                        </div>
                        {quizSubmitted && (
                          <div className="text-[11px] font-mono text-slate-700 pt-1 border-t border-slate-200">
                            Rationale: {q.explanation}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setQuizAnswers({});
                      setQuizSubmitted(false);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Clear Answers
                  </button>
                  <button
                    type="button"
                    onClick={handleSubmitQuiz}
                    className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                  >
                    Grade &amp; Record Score
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: LEARNER PROFILE & TRANSCRIPT MATRIX */}
      {viewMode === 'roster' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 space-y-4 text-xs shadow-xs">
            <h2 className="text-base font-bold text-slate-900">Active Technician Profile</h2>
            <div className="space-y-3">
              <div>
                <label className="text-[11px] font-mono text-slate-600 block mb-1">Full Name (Printed on Certificates)</label>
                <input
                  type="text"
                  value={progress.learnerName}
                  onChange={(e) => setProgress((prev) => ({ ...prev, learnerName: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900"
                />
              </div>
              <div>
                <label className="text-[11px] font-mono text-slate-600 block mb-1">Job Title / Qualification Role</label>
                <input
                  type="text"
                  value={progress.learnerRole}
                  onChange={(e) => setProgress((prev) => ({ ...prev, learnerRole: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900"
                />
              </div>
              <div>
                <label className="text-[11px] font-mono text-slate-600 block mb-1">Employee / Lab Badge ID</label>
                <input
                  type="text"
                  value={progress.badgeId}
                  onChange={(e) => setProgress((prev) => ({ ...prev, badgeId: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-blue-700 font-mono"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 space-y-3 shadow-xs">
            <h2 className="text-base font-bold text-slate-900">Technician Competency Matrix</h2>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs font-mono tabular-nums">
                <thead className="bg-slate-50 text-slate-600 text-[10px] uppercase border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5">Technician</th>
                    <th className="px-3 py-2.5">Badge ID</th>
                    <th className="px-3 py-2.5">Role</th>
                    <th className="px-3 py-2.5 text-right">Tracks Certified</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  <tr className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 text-slate-900 font-semibold">{progress.learnerName}</td>
                    <td className="px-3 py-2.5 text-blue-700">{progress.badgeId}</td>
                    <td className="px-3 py-2.5 text-slate-600">{progress.learnerRole}</td>
                    <td className="px-3 py-2.5 text-right text-emerald-700 font-bold">
                      {passedCertsCount} / {LMS_COURSES.length}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 3: EARNED CERTIFICATES */}
      {viewMode === 'certificates' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {LMS_COURSES.map((course) => {
            const rec = progress.quizScores[course.id];
            const earned = Boolean(rec?.passed);
            return (
              <div
                key={course.id}
                className={`p-5 rounded-2xl border space-y-3 shadow-xs ${
                  earned ? 'bg-emerald-50 border-emerald-300' : 'bg-white border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-blue-600 font-bold">{course.code} · {course.track}</span>
                  <span className={earned ? 'text-emerald-700 font-bold' : 'text-slate-500'}>
                    {earned ? `PASSED (${rec.scorePct}%)` : 'Assessment Pending'}
                  </span>
                </div>
                <h3 className="text-sm font-bold text-slate-900">{course.title}</h3>
                <div className="flex items-center justify-between pt-1">
                  {earned ? (
                    <button
                      type="button"
                      onClick={() => handleDownloadCertificatePdf(course)}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Download PDF Credential</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCourseId(course.id);
                        setShowQuiz(true);
                        setViewMode('courses');
                      }}
                      className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-semibold cursor-pointer"
                    >
                      Take Certification Exam
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
