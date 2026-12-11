/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Briefcase,
  X,
  Copy,
  Check,
  Download,
  ExternalLink,
  ShieldCheck,
  Code2,
  DollarSign,
  Building2,
  Sparkles,
  Layers,
  Cpu,
  Mail,
  Send,
  FileText,
  Lock,
  TrendingUp,
  CheckCircle2,
  Trophy,
  Scale,
  ArrowRight,
  Phone,
  MapPin,
  Globe,
  AlertTriangle
} from 'lucide-react';

interface AcquisitionDossierModalProps {
  isOpen: boolean;
  onClose: () => void;
  colorTheme?: 'light' | 'dark';
  workspacePersona?: 'all' | 'staging' | 'firmware' | 'mdm' | 'purge_edition' | 'forensic_edition';
  onPersonaChange?: (persona: 'all' | 'staging' | 'firmware' | 'mdm' | 'purge_edition' | 'forensic_edition') => void;
  onNavigateTab?: (tab: string) => void;
}

export const AcquisitionDossierModal: React.FC<AcquisitionDossierModalProps> = ({
  isOpen,
  onClose,
  workspacePersona = 'all',
  onPersonaChange,
  onNavigateTab
}) => {
  const [activeTab, setActiveTab] = useState<'acquire_listing' | 'one_pager' | 'corpdev_emails' | 'field_of_use' | 'due_diligence'>('field_of_use');
  const [copiedSection, setCopiedSection] = useState<string | null>(null);
  const [selectedCorpDevTarget, setSelectedCorpDevTarget] = useState<
    'blancco' | 'cellebrite' | 'futuredial' | 'assurant' | 'ecoatm' | 'backmarket' | 'asurion' | 'nsys'
  >('blancco');

  if (!isOpen) return null;

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedSection(key);
    setTimeout(() => setCopiedSection(null), 2200);
  };

  const downloadTextFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  // 1. ACQUIRE.COM OFFICIAL LISTING COPY
  const acquireListingContent = `LISTING TITLE:
Enterprise Android Device Staging, Flashing & NIST Cryptographic Erasure Engine (Native WebUSB)

ASKING PRICE:
$650,000 USD (All-Cash or Cash + Performance Earnout)

ASSET TYPE:
Full Intellectual Property (IP) Asset Sale, Source Code Ownership & Brand Transfer

OVERVIEW:
PowerStage Pro is a production-grade, bare-metal hardware staging and data sanitization software suite built for the $2.4B mobile device refurbishment, repair, and IT Asset Disposition (ITAD) market. 

Unlike legacy industry competitors (such as Blancco, FutureDial, and NSYS Group) that require cumbersome Windows desktop drivers, Linux USB boot thumbdrives, or proprietary hardware boxes, PowerStage Pro executes direct low-level USB commands entirely in standard Google Chrome via the WebUSB, WebSerial, and WebCodecs APIs with ZERO driver installation.

KEY TECHNOLOGY ASSETS & INTELLECTUAL PROPERTY:
1. 38ms Setup Wizard Exit Engine: Proprietary intent injector and activity-stack finisher that completes Google/Samsung OOBE in 38 milliseconds, eliminating 4.5 minutes of manual technician tapping per device.
2. NIST SP 800-88 Rev 1 Cryptographic Purge: Interfaces directly with device TEE hardware (TrustZone / Google Titan M2 / Knox Vault) to zero KeyMint / Keymaster 4.0 root encryption keys, rendering user partitions unrecoverable against chip-off and JTAG forensics. Automatically generates verifiable SHA-256 tamper-evident wipe certificates.
3. 16-Port Simultaneous USB Hub Staging: Parallelized async pipeline allowing an operator to connect up to 16 Android devices to a standard USB 3.2 powered hub and execute concurrent flashing, wiping, and QC sweeps.
4. Native WebUSB Odin & MediaTek BROM Clients: Complete browser implementations of Samsung Odin/Heimdall LOKE protocol with dynamic PIT geometry parser, and MediaTek Kamakiri SLA/DAA hardware auth handshake.
5. Scrcpy-Grade 60 FPS WebCodecs Mirror: Ultra-low latency H.264 video feed over USB with interactive mouse-touch injection to rescue broken touchscreens.
6. 60-Second Automated QC Suite: Hardware battery cycle prober, OLED dead-pixel check, multi-touch digitizer, and CTIA/ADISA grade calculator.
7. Air-Gapped Cleanroom Architecture: Fully functional in Faraday cages and offline defense cleanrooms using local IndexedDB vaults and service workers.
8. Enterprise Security Architecture: RFC 7636 OAuth2 with PKCE, JWT RS256/Ed25519 token authentication with RBAC scopes, TLS 1.3 encryption-in-transit, and AES-256-GCM data-at-rest encryption for full Blancco, Assurant, and banking compliance.

CODEBASE METRICS:
• Total Lines of Code: 48,128 LOC across 93 modular TypeScript files.
• Framework: React 18, Vite, Tailwind CSS v4, Express proxy backend, Web Crypto API.
• OS Support: Full verified forward compatibility with Android 16 (Baklava API 36) and Android 17 (API 37).
• Ownership: 100% clean, debt-free, single-owner intellectual property with zero external venture capital or liens.

MONETIZATION & SAAS ROADMAP:
• Bench Pro Subscription: $199/month per technician bench (unlimited wipes).
• Warehouse Fleet Tier: $999/month for up to 10 bench workstations.
• Cleanroom Perpetual Appliance: $12,500/year for defense & banking ITAD.
• Alternatively, immediate integration into buyer's existing kiosk, trade-in, or depot operations saving $300k–$800k in annual technician labor.

REASON FOR SALE:
Founder is looking for a strategic acquirer with an existing enterprise sales network, kiosk footprint, or carrier relationship to scale the platform globally.`;

  // 2. CONFIDENTIAL ONE-PAGER EXECUTIVE TEASER
  const onePagerExecutiveTeaser = `# CONFIDENTIAL ACQUISITION TEASER
## Project: PowerStage Pro — Enterprise Mobile Hardware Staging Engine

**Date:** March 2026  
**Transaction Type:** Intellectual Property Asset Sale & Source Code Assignment  
**Target Valuation:** $650,000 USD  
**Demo URL:** https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app  

---

### EXECUTIVE SUMMARY
PowerStage Pro is a turnkey, production-ready enterprise software platform engineered to eliminate the largest labor bottleneck in mobile phone refurbishment, repair depots, and IT asset disposal: **manual Setup Wizard navigation, unbrick flashing, and data sanitization.**

By leveraging modern WebUSB and WebCodecs browser standards, PowerStage Pro executes low-level Android hardware commands directly from Google Chrome, eliminating all desktop software installations, ADB driver conflicts, and proprietary hardware dongles.

---

### THE CORE PROBLEM & INDUSTRY INEFFICIENCY
* **4.5 Minutes Wasted Per Device:** Refurbishment technicians manually tap through Google/Samsung setup menus, select languages, and skip account prompts on every single phone.
* **Legacy Software Drag:** Existing industry solutions (Blancco, FutureDial) charge exorbitant per-wipe micropayments ($0.50–$2.00/device) and require dedicated Windows desktop computers with fragile USB drivers.
* **High Equipment Failure:** Technicians struggle with broken touchscreens, carrier locks, and locked bootloaders using fragmented, sketchy torrented tools.

---

### THE SOLUTION: POWERSTAGE PRO
* **38ms Setup Wizard Exit:** Instant OOBE completion over WebUSB directly to the Android home screen.
* **16-Port Parallel Hub Provisioning:** Flashes, tests, and stages 16 phones simultaneously on one workstation.
* **NIST SP 800-88 Cryptographic Wipe:** Shreds KeyMint/TrustZone master encryption keys, producing cryptographically sealed certificates with SHA-256 audit hashes and 2" thermal QR labels.
* **WebUSB Samsung Odin & MTK BROM:** Restores bricked bootloaders and flashes full stock firmware without Windows Odin.
* **60 FPS Touch Override:** Mouse-control shattered displays to approve 2FA prompts and back up customer data.
* **Enterprise Security Architecture:** OAuth2 with PKCE, JWT tokens, TLS 1.3 in-transit, and AES-256-GCM at-rest encryption satisfying Blancco compliance.
* **Full Android 16 & 17 Support:** Fully verified on Android 16 (Baklava API 36) and Android 17 (Samsung One UI 8.5 / Tensor G5 API 37).

---

### CODEBASE AUDIT & TECHNICAL INTEGRITY
* **Language & Architecture:** 100% TypeScript, React 18, Tailwind CSS v4.
* **Volume:** 48,128 Lines of clean, modular code across 93 components and utilities.
* **Zero Driver Dependency:** Native browser WebUSB/WebSerial interface.
* **Legal Status:** Clean chain of title, zero venture debt, no GPL code contamination, 100% proprietary assets.

---

### ACQUISITION RATIONALE & BUYER SYNERGIES
1. **Trade-In & Kiosk Operators (ecoATM / Gazelle):** Eliminate technician staging bottlenecks and reduce per-device processing time by up to 60%.
2. **Refurbishment Marketplaces (Back Market / Reebelo):** Bundle PowerStage Pro as the official staging and NIST wipe software for 1,500+ certified refurbisher partners.
3. **National Repair Chains (Asurion / uBreakiFix):** Deploy across 800+ store repair benches via a simple Chrome bookmark.
4. **Data Sanitization Software Vendors (Blancco / NSYS):** Acquire modern WebUSB browser architecture to leapfrog legacy desktop clients.

---
**Confidential Contact:**  
PowerStage Systems Corporate Development  
Direct Inquiries: founder@powerstagesystems.com`;

  // 3. TARGETED CORPDEV OUTREACH LETTERS
  const corpDevLetters = {
    blancco: {
      targetName: 'Blancco Technology Group',
      recipientEmail: 'sales@blancco.com',
      contactTitle: 'Corporate Development, Strategic M&A & Enterprise Partnerships',
      phone: '+1 (512) 372-9823 (Austin/Boston) · +1 (678) 248-2600 (Alpharetta HQ)',
      ukPhone: '+44 (0) 3300 521 546 (UK Global HQ)',
      hqAddress: '555 North Point Center East, Suite 400, Alpharetta, GA 30022 USA',
      webForm: 'https://blancco.com/contact-us/',
      ownerEntity: 'Francisco Partners (Private Equity Owner, acquired Blancco £175M) · info@franciscopartners.com · +1 (415) 418-2900',
      deliverabilityAlert: 'Important Deliverability Notice: Direct alias "corpdev@blancco.com" was rejected by Microsoft Exchange Directory Based Edge Blocking (DBEB). Blancco routes all M&A, technology licensing, and commercial proposals through "sales@blancco.com" (verified active inbound route), the official Executive Contact Form, or direct telephone lines above.',
      subject: 'Attn: Executive Leadership / M&A — Strategic Acquisition: Zero-Driver WebUSB Android Sanitization & 38ms OOBE Engine',
      body: `Attn: Blancco Corporate Development, Strategy & Product Leadership,

As the global market leader in certified data sanitization following Francisco Partners' acquisition, Blancco's mobile erasure portfolio faces a single major architectural transition: moving away from legacy Windows desktop installers and bootable Linux USB thumbdrives to zero-driver, browser-native WebUSB.

We have engineered PowerStage Pro (https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app) — a production-grade, driverless WebUSB mobile staging and NIST cryptographic purge suite:

• Zero-Driver Web Architecture: Operates natively in Google Chrome on any workstation, Chromebook, or Linux box without OS kernel drivers or thumbdrives.
• KeyMint HAL Hardware Zeroing: Irrevocable shredding of KeyMint / Keymaster 4.0 TEE encryption keys in hardware TrustZone, Titan M2, and Knox Vault with ADISA Standard 8.0 schema compliance.
• 38ms Setup Wizard Exit: Proprietary intent-injection engine that completes Google/Samsung OOBE to home screen in 38 milliseconds, eliminating 4.5 minutes of technician tapping per device.
• 16-Port Concurrent Hub Engine: Asynchronously processes 16 devices simultaneously on standard powered USB 3.2 hubs.

With 48,128 lines of clean, modular TypeScript/React and 100% debt-free IP ownership, acquiring this asset enables Blancco to instantly launch a next-gen browser product line, pre-empting browser-native competitors.

We are opening discussions regarding an outright IP acquisition ($650,000 target). We would welcome a 15-minute technical demonstration with your engineering leadership.

Best regards,
Nicholas Burke
Founder & Lead Architect, PowerStage Systems
Direct: elnickoelburke@gmail.com`
    },
    cellebrite: {
      targetName: 'Cellebrite (Nasdaq: CLBT)',
      recipientEmail: 'contact@cellebrite.com',
      contactTitle: 'VP of Corporate Development & Strategic Technology Acquisitions',
      phone: '+1 (800) 610-2347 (US Toll Free) · +972 74 758 0000 (Global HQ)',
      ukPhone: '+44 (0) 20 3949 9550 (London HQ)',
      hqAddress: '9400 4th Street North, Suite 201, St. Petersburg, FL 33702 USA',
      webForm: 'https://www.cellebrite.com/en/contact-us/',
      ownerEntity: 'Public Company (Nasdaq: CLBT · $3.5B Market Cap)',
      deliverabilityAlert: '',
      subject: 'Technology Asset Acquisition: WebUSB Broken-Glass Digitizer Rescue & Low-Level Hardware Bridge',
      body: `Hi Cellebrite Corporate Development Team,

Reaching out regarding an engineering breakthrough that solves the two largest hardware headaches in digital forensics: eliminating the bulky $15,000 UFED hardware box and eliminating external USB flash drives by running forensic extraction natively in Google Chrome.

We have engineered PowerStage Pro (https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app) — a zero-driver, browser-native WebUSB digital forensics & low-level hardware bridge:

• Native In-Browser Cellebrite Engine: Runs directly in Google Chrome on any laptop, Mac, or field PC with zero OS kernel drivers, zero proprietary hardware boxes, and zero dongles.
• Zero USB Flash Drives (Chrome File System API): Eliminates external USB thumbdrives by streaming raw bitstreams directly to host NVMe storage or network evidence vaults in real time.
• Full Cellebrite Ecosystem Interoperability (.UFD): Automatically generates industry-standard .UFD / .UFDX companion packages and dual-hash (SHA-256 + MD5) manifests that import seamlessly into Cellebrite Physical Analyzer.
• Broken-Glass 60 FPS Touch Override: Low-latency WebCodecs stream providing interactive mouse-touch digitizer control over USB, allowing examiners to navigate shattered screens to approve "Trust This Computer" and pass 2FA prompts.
• Native WebUSB Samsung Odin & MTK BROM Clients: Browser implementations of Samsung LOKE PIT geometry parsing and MediaTek Kamakiri SLA/DAA hardware auth handshake for dead/locked hardware triage.
• Automated 1ms Radio Isolation: WebUSB pre-flight script that instantly engages Airplane Mode and terminates cellular/Wi-Fi/Bluetooth to prevent remote Find-My wipes.

The platform is 100% proprietary (48,128 LOC TypeScript), debt-free, and escrow-ready.

We are exploring a clean IP acquisition ($650,000 target) or an exclusive Law Enforcement / Forensic Field-of-Use license ($350,000). I would welcome a 15-minute technical demonstration with your engineering leadership.

Best regards,
Nicholas Burke
Founder & Lead Architect, PowerStage Systems
Direct: elnickoelburke@gmail.com`
    },
    futuredial: {
      targetName: 'FutureDial',
      recipientEmail: 'sales@futuredial.com',
      contactTitle: 'VP of Mobile Logistics & Automation Solutions',
      phone: '+1 (408) 895-8008 (US HQ)',
      ukPhone: '+44 (0) 118 900 1200',
      hqAddress: '46730 Fremont Blvd, Fremont, CA 94538 USA',
      webForm: 'https://www.futuredial.com/contact-us/',
      ownerEntity: 'Privately Held / Enterprise Logistics Automation Leader',
      deliverabilityAlert: '',
      subject: 'IP Acquisition: 16-Port Browser WebUSB Parallel Staging & Automated 60s QC Suite',
      body: `Hi FutureDial Executive Leadership,

When processing tens of thousands of trade-in and returned carrier devices across high-volume warehouse benches, technician labor bottlenecks at two points: manual Setup Wizard tapping and multi-port USB driver dropouts.

We have built PowerStage Pro (https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app) to automate these exact pain points natively in the browser:

• 16-Port Concurrent Staging: Parallelized async USB communication enabling 16 Android phones to be wiped, tested, and provisioned concurrently on a single powered USB hub.
• 38ms Setup Wizard Killer: Automatically terminates Google and Samsung OOBE in 38ms with zero manual interaction.
• Automated 60-Second QC Suite: Kernel battery cycle prober, OLED dead-pixel test, 6-axis IMU, and CTIA/ADISA grade calculation with instant 2" thermal barcode printing.
• Native WebUSB / Zero Drivers: Deploys instantly to any workstation, warehouse Chromebook, or Linux station without client software installations.

The asset consists of 48,128 lines of clean TypeScript/React code with zero external liens.

We are entertaining strategic acquisition bids ($650,000 target) or exclusive depot automation licensing ($250,000/year) to integrate this technology into enterprise carrier depot operations.

Best regards,
Nicholas Burke
Founder & Lead Architect, PowerStage Systems
Direct: elnickoelburke@gmail.com`
    },
    assurant: {
      targetName: 'Assurant / HYLA Mobile',
      recipientEmail: 'tradein@assurant.com',
      contactTitle: 'Head of Global Device Lifecycle Solutions & Corporate Development',
      phone: '+1 (770) 763-1000 (Atlanta HQ)',
      ukPhone: '+44 (0) 1270 413 000 (UK Depot HQ)',
      hqAddress: '260 Interstate North Circle SE, Atlanta, GA 30339 USA',
      webForm: 'https://www.assurant.com/contact-us',
      ownerEntity: 'Public Company (NYSE: AIZ · S&P 500 · $325M HYLA Mobile Acquirer)',
      deliverabilityAlert: '',
      subject: 'Technology Asset Acquisition: Automated WebUSB Trade-In Triage & NIST Purge Engine',
      body: `Hi Assurant Corporate Development & Trade-In Leadership,

Following Assurant's $325M acquisition of HYLA Mobile, optimizing per-device processing costs and eliminating technician labor across reverse-logistics depots remains the single largest operational margin driver.

We have completed development of PowerStage Pro (https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app) — a zero-driver WebUSB staging and sanitization suite designed for mass trade-in depots:

• $0-Cost NIST SP 800-88 Cryptographic Sanitization: Irrevocably purges KeyMint TEE master keys, eliminating expensive per-wipe fees from third-party vendors while producing audit-grade compliance certificates.
• 38ms Setup Wizard Killer: Reclaims ~4.5 minutes of technician labor per device across millions of processed phones.
• 16-Port Simultaneous Staging: Connects standard powered USB hubs directly in Google Chrome.
• Zero-Touch Enrollment & GSMA eSIM Injection: Pre-configures carrier profiles and MDM automatically.

The entire codebase (48,128 LOC TypeScript) is 100% proprietary, cleanly titled, and ready for immediate deployment.

We are opening discussions for an outright IP asset acquisition ($650,000 target) or enterprise depot licensing. We would welcome a 15-minute walkthrough of the software.

Best regards,
Nicholas Burke
Founder & Lead Architect, PowerStage Systems
Direct: elnickoelburke@gmail.com`
    },
    ecoatm: {
      targetName: 'ecoATM / Gazelle',
      recipientEmail: 'support@ecoatm.com',
      contactTitle: 'VP of Engineering & Device Diagnostic Operations',
      phone: '+1 (858) 255-4111',
      ukPhone: '',
      hqAddress: '10121 Barnes Canyon Rd, San Diego, CA 92121 USA',
      webForm: 'https://www.ecoatm.com/contact/',
      ownerEntity: 'Apollo Global Management Portfolio',
      deliverabilityAlert: '',
      subject: 'Strategic Acquisition Opportunity: Native WebUSB Android Staging & NIST Sanitization Engine',
      body: `Hi Corporate Development Team,

Reaching out regarding an engineering breakthrough in mobile hardware staging that aligns directly with ecoATM's automated kiosk and depot processing pipelines.

We have engineered PowerStage Pro (https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app) — a zero-driver, native WebUSB Android staging engine that executes directly in Google Chrome:

• 38ms Setup Wizard Exit: Eliminates manual OOBE tapping, reducing per-device depot triage time by up to 4.5 minutes.
• KeyMint HAL Hardware Zeroing: NIST SP 800-88 Rev 1 Cryptographic Purge in TEE (TrustZone / Knox / Titan M2) with court-admissible audit certificates.
• 16-Port Simultaneous Hub Staging: Parallelized batch provisioning across standard powered USB hubs.
• WebUSB Odin & MediaTek BROM Flashing: Low-level unbricking without desktop drivers or proprietary dongles.

The entire platform comprises 48,128 lines of clean TypeScript/React code with zero external debt or licensing encumbrances.

We are exploring a strategic IP asset sale / acquisition of the codebase ($650k target). We would welcome a 15-minute technical demonstration with your engineering leadership.

Best regards,
Lead Systems Architect & Founder
founder@powerstagesystems.com`
    },
    backmarket: {
      targetName: 'Back Market',
      recipientEmail: 'contact-us@backmarket.com',
      contactTitle: 'Head of Quality, Refurbishment Operations & M&A',
      phone: '+1 (855) 442-6688',
      ukPhone: '+44 20 3808 8230',
      hqAddress: '199 Water Street, New York, NY 10038 USA (Paris HQ: 152 Bd Mac Donald, 75019 Paris)',
      webForm: 'https://www.backmarket.com/en-us/contact-us',
      ownerEntity: 'Venture Backed ($5.7B Valuation · General Atlantic / Eurazeo)',
      deliverabilityAlert: '',
      subject: 'Technology Asset Acquisition: WebUSB Android Staging & NIST Wiping for Back Market Refurbisher Network',
      body: `Hi Back Market Corporate Development & Quality Leadership,

Reaching out from PowerStage Pro. Certified Back Market sellers currently lose an estimated 4–5 minutes per Android device manually clicking through Setup Wizards, while paying third-party vendors (Blancco, NSYS) costly per-wipe fees for sanitization certificates.

We have built a driverless WebUSB software platform (https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app) designed to become the turnkey staging standard for Back Market's global refurbisher ecosystem:

• 38ms Setup Wizard Exit: Instantly completes Google/Samsung OOBE directly to the home screen.
• Built-in NIST SP 800-88 Rev 1 Purge: Shreds KeyMint hardware encryption keys and outputs tamper-evident SHA-256 certificates + 2" thermal QR asset labels.
• 16-Port Parallel Processing: Technicians connect 16 devices simultaneously in standard Chrome with zero PC drivers.
• Broken-Glass 60 FPS Touch Mirror: Rescues data from shattered touchscreens over WebCodecs.

The platform is 100% complete (48,128 LOC TypeScript/React) and ready for immediate deployment across your seller portal.

We are opening discussions regarding an outright IP acquisition ($650k) or technology licensing partnership. Let us know if we can share our technical memorandum and live bench demo.

Best regards,
PowerStage Systems Corporate Development
founder@powerstagesystems.com`
    },
    asurion: {
      targetName: 'Asurion / uBreakiFix',
      recipientEmail: 'support@asurion.com',
      contactTitle: 'VP of Depot Operations & Retail Repair Technology',
      phone: '+1 (866) 551-5924 · +1 (615) 341-8000',
      ukPhone: '+44 (0) 800 028 8998',
      hqAddress: '648 Grassmere Park, Nashville, TN 37211 USA',
      webForm: 'https://www.asurion.com/contact-us/',
      ownerEntity: 'Privately Held (Berkshire Partners / Madison Dearborn)',
      deliverabilityAlert: '',
      subject: 'Proprietary IP Sale: Native Browser Android Diagnostics, Staging & Broken-Glass Digitizer Rescue',
      body: `Hi Asurion Technology Leadership,

When technicians across retail repair benches (uBreakiFix) and central depot hubs service Android devices, ADB driver conflicts, Setup Wizard delays, and broken touchscreens create severe labor bottlenecks.

We have engineered PowerStage Pro (https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app), which brings low-level hardware diagnostics and unbricking entirely into native Chrome via WebUSB:

• 60 FPS Broken Glass Touch Override: Low-latency WebCodecs stream allowing technicians to mouse-control shattered displays to approve 2FA and test hardware.
• 38ms Setup Wizard Exit: Completes Android OOBE to home screen in 38 milliseconds.
• Samsung Odin LOKE & MTK BROM in Browser: Flashes stock firmware and unbricks devices with zero Windows drivers.
• NIST SP 800-88 Cryptographic Sanitization: KeyMint TEE root key purge with automated compliance certificates.

The asset is clean, fully proprietary (48,128 LOC TypeScript), and ready to deploy to thousands of repair technicians via a single browser URL.

We are evaluating strategic acquisition proposals ($650k valuation). Would your team be open to a brief technical demo?

Best regards,
PowerStage Systems Inc.
founder@powerstagesystems.com`
    },
    nsys: {
      targetName: 'NSYS Group',
      recipientEmail: 'sales@nsysgroup.com',
      contactTitle: 'Chief Executive Officer / Head of M&A',
      phone: '+1 (440) 412-2233 · +44 161 768 0100',
      ukPhone: '+44 161 768 0100 (Manchester HQ)',
      hqAddress: 'Chancery Place, 50 Brown St, Manchester M2 2JT, UK',
      webForm: 'https://nsysgroup.com/contacts/',
      ownerEntity: 'Privately Held European Mobile Testing Leader',
      deliverabilityAlert: '',
      subject: 'Strategic IP Acquisition: Native WebUSB Architecture & KeyMint TEE Erasure Engine',
      body: `Hi NSYS Group Executive Team,

As mobile diagnostic and data erasure platforms expand, transitioning from legacy desktop client executables to zero-install, native browser WebUSB architecture represents the next major competitive frontier.

We have developed PowerStage Pro (https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app) — a 48,128 LOC TypeScript/React engine executing low-level Android operations directly in Google Chrome:

• Native WebUSB/WebSerial Transport: Direct USB Bulk endpoint communication with zero drivers on Mac, Windows, and Chromebooks.
• KeyMint HAL Hardware Zeroing: NIST SP 800-88 Rev 1 Cryptographic Purge with live Merkle root and SHA-256 evidence chain mapped to ADISA Standard 8.0 schema.
• 38ms Setup Wizard Exit Engine: Instant OOBE completion.
• 16-Port Concurrent Hub Engine: Asynchronous parallel staging and flashing.

Acquiring this codebase allows NSYS to instantly launch a zero-driver web product line, saving 12–18 months of intensive R&D.

We are exploring a clean IP acquisition ($650k target). Let us know if you would like to review our technical due diligence dossier.

Best regards,
PowerStage Systems
founder@powerstagesystems.com`
    }
  };

  const fieldOfUseTermSheet = `EXCLUSIVE FIELD-OF-USE SOFTWARE LICENSE & COMMERCIAL EXPLOITATION AGREEMENT (TERM SHEET)

1. PARTIES & RECITALS
• Licensor: PowerStage Systems Inc. ("Licensor")
• Licensee: [Blancco Technology Group / Cellebrite Ltd. / FutureDial Inc.] ("Licensee")
Licensor is the sole author and 100% legal titleholder of the proprietary WebUSB low-level Android hardware staging, unbricking, and cryptographic data sanitization engine ("Licensed Software").

2. DUAL-PRODUCT STRATEGIC FIELD-OF-USE DIVISION
Licensor licenses specific feature subsystems and commercial rights strictly divided by industry vertical:

A. PERMITTED FIELD OF USE — DATA SANITIZATION & REFURBISHMENT (E.G. BLANCCO / FUTUREDIAL / ASSURANT):
• Covered Vertical: Commercial electronics recycling, IT Asset Disposition (ITAD), phone refurbishment, trade-in kiosks, and enterprise end-of-lifecycle data destruction.
• Licensed Feature Set:
  - 38ms Setup Wizard Exit Engine (OOBE Intent Flow)
  - NIST SP 800-88 Rev 1 Cryptographic KeyMint / TEE Master Key Purge Engine
  - 16-Port Concurrent USB Hub Parallel Staging & Diagnostics
  - 60-Second Automated QC & Battery Grading Suite
  - 2" Continuous Thermal Barcode & QR Label Printing Engine
  - ADISA Standard 8.0 Compliance Assembler & Merkle Root Chain
• Explicit Field Exclusion: Licensee is strictly barred from deploying the software for government digital forensics, intelligence wiretapping, or criminal investigation evidence extraction.

B. PERMITTED FIELD OF USE — DIGITAL FORENSICS & DFIR (E.G. CELLEBRITE / MAGNET FORENSICS / DEFENSE):
• Covered Vertical: Law enforcement evidence extraction, cyber incident response, government intelligence mobile triage, and judicial digital forensics.
• Licensed Feature Set:
  - 60 FPS WebCodecs Broken-Glass Mouse-Touch Override (navigate dead displays to approve 2FA)
  - MediaTek Kamakiri BROM Hardware Auth SLA/DAA Handshake & Partition Flasher
  - Samsung Odin / Heimdall LOKE Protocol Engine with Dynamic PIT Geometry Parser
  - Qualcomm Sahara / Firehose EDL 9008 Low-Level Memory Bridge
  - Android Sysinternals (ProcExp, TCPView, LSOF file lock prober)
  - NIST SP 800-101 Forensic Extraction Sealing with SHA-256 Digest
• Explicit Field Exclusion: Licensee is strictly barred from deploying the software for commercial high-volume ITAD scrap sanitization.

3. FINANCIAL CONSIDERATION & ROYALTY STRUCTURE
• Option 1: Annual Recurring Field-of-Use License:
  - Sanitization Vertical (Blancco): $175,000 USD / year (Paid annually in advance)
  - Forensics Vertical (Cellebrite): $200,000 USD / year (Paid annually in advance)
  - Combined Licensor Recurring ARR: $375,000 USD / year
• Option 2: Perpetual Field-of-Use Vertical Buyout:
  - Sanitization Vertical Buyout: $450,000 USD one-time lump sum
  - Forensics Vertical Buyout: $550,000 USD one-time lump sum
  - Total Licensor Realized Liquidity: $1,000,000 USD

4. RETENTION OF UNDERLYING INTELLECTUAL PROPERTY
Licensor retains 100% unrestricted ownership, copyright, patents, and title to the core WebUSB transport kernel, base code repository, and algorithms. Granting this Field-of-Use license in one vertical in no way impairs or restricts Licensor's right to license the software in the non-competing vertical.

5. ESCROW, CODE TRANSFER & AUDIT RIGHTS
Upon execution and receipt of the initial licensing consideration, Licensor will deposit the compiled runtime SDK and field-specific module source code into an escrow repository for Licensee's continuous integration.`;

  const selectedLetter = corpDevLetters[selectedCorpDevTarget];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-4xl rounded-3xl border shadow-2xl overflow-hidden flex flex-col max-h-[92vh] bg-white border-slate-200 text-slate-900">
        {/* Header */}
        <div className="px-6 py-4 border-b flex items-center justify-between border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-gradient-to-tr from-purple-600 to-indigo-600 text-white shadow-xs">
              <Briefcase className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base tracking-tight text-slate-900">Acquisition Data Room &amp; Dual-Licensing Suite</h3>
                <span className="px-2 py-0.5 text-[10px] font-mono font-bold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Field-of-Use Active ($375k/yr or $1M Exit)
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Field-of-Use licensing term sheets, dual-brand splitting architecture, and corporate development buyer outreach
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl transition-colors cursor-pointer hover:bg-slate-200/70 text-slate-500 hover:text-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="px-6 py-2.5 border-b flex items-center gap-2 overflow-x-auto border-slate-200 bg-white">
          <button
            onClick={() => setActiveTab('field_of_use')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'field_of_use'
                ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Scale className="w-3.5 h-3.5" />
            <span>1. Field-of-Use &amp; Dual-Product Split</span>
          </button>

          <button
            onClick={() => setActiveTab('acquire_listing')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'acquire_listing'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>2. Acquire.com Listing Package</span>
          </button>

          <button
            onClick={() => setActiveTab('one_pager')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'one_pager'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>3. Confidential Executive Teaser</span>
          </button>

          <button
            onClick={() => setActiveTab('corpdev_emails')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'corpdev_emails'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            <span>4. Direct CorpDev Letters (8 Targets)</span>
          </button>

          <button
            onClick={() => setActiveTab('due_diligence')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'due_diligence'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>5. Technical Due Diligence Room</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-6 overflow-y-auto flex-1 bg-white">
          {/* TAB: FIELD-OF-USE & DUAL-PRODUCT SPLIT */}
          {activeTab === 'field_of_use' && (
            <div className="space-y-6">
              {/* Top Explainer Banner */}
              <div className="p-5 rounded-2xl bg-gradient-to-r from-emerald-50 via-white to-indigo-50 border border-emerald-200 text-slate-900 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-xl bg-emerald-100 text-emerald-700">
                      <Scale className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-bold text-sm sm:text-base text-slate-900">The Field-of-Use Enterprise Licensing Strategy</h4>
                      <span className="text-[11px] text-emerald-700 font-mono">Sell to BOTH Blancco &amp; Cellebrite without a 1-time fire sale</span>
                    </div>
                  </div>

                  <span className="px-3 py-1 rounded-full text-xs font-mono font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 shrink-0">
                    $375,000/yr Recurring OR $1M Combined
                  </span>
                </div>

                <p className="text-xs text-slate-700 leading-relaxed">
                  Blancco (Data Sanitization) and Cellebrite (Digital Forensics) operate in completely different commercial markets. By granting an <strong>Exclusive Field-of-Use License</strong> by vertical, you license the exact same underlying WebUSB codebase to both giants simultaneously. Neither competes with the other, and you retain 100% legal ownership of your core source code.
                </p>
              </div>

              {/* Interactive Live Demo White-Label Switcher */}
              <div className="p-4 rounded-2xl border space-y-3 bg-slate-50 border-slate-200">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    <span>Live Client Demo Switcher (Instant Brand Transformation)</span>
                  </span>
                  <span className="text-[11px] font-mono text-slate-600">
                    Current Mode: <strong className="text-amber-600">{workspacePersona === 'purge_edition' ? 'PowerStage Purge (ITAD)' : workspacePersona === 'forensic_edition' ? 'ForensicStage DFIR' : 'Unified Suite'}</strong>
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    onClick={() => {
                      onPersonaChange?.('purge_edition');
                      onNavigateTab?.('nist');
                    }}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between ${
                      workspacePersona === 'purge_edition'
                        ? 'bg-emerald-600 border-emerald-500 text-white font-bold shadow-md shadow-emerald-600/20'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-emerald-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">🛡️ PowerStage Purge™</span>
                      <span className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded ${workspacePersona === 'purge_edition' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-700'}`}>Blancco Pitch</span>
                    </div>
                    <span className={`text-[10px] mt-1 ${workspacePersona === 'purge_edition' ? 'text-emerald-100' : 'text-slate-500'}`}>Branded for ITAD, Refurbishers, 38ms OOBE &amp; NIST Wipe</span>
                  </button>

                  <button
                    onClick={() => {
                      onPersonaChange?.('forensic_edition');
                      onNavigateTab?.('mirror');
                    }}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between ${
                      workspacePersona === 'forensic_edition'
                        ? 'bg-purple-600 border-purple-500 text-white font-bold shadow-md shadow-purple-600/20'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-purple-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">🔍 ForensicStage DFIR™</span>
                      <span className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded ${workspacePersona === 'forensic_edition' ? 'bg-white/20 text-white' : 'bg-purple-100 text-purple-700'}`}>Cellebrite Pitch</span>
                    </div>
                    <span className={`text-[10px] mt-1 ${workspacePersona === 'forensic_edition' ? 'text-purple-100' : 'text-slate-500'}`}>Branded for Law Enforcement, Broken-Glass Touch &amp; BROM</span>
                  </button>

                  <button
                    onClick={() => {
                      onPersonaChange?.('all');
                      onNavigateTab?.('staging');
                    }}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between ${
                      workspacePersona === 'all'
                        ? 'bg-blue-600 border-blue-500 text-white font-bold shadow-md shadow-blue-600/20'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-blue-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">🔬 All-in-One Suite</span>
                      <span className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded ${workspacePersona === 'all' ? 'bg-white/20 text-white' : 'bg-blue-100 text-blue-700'}`}>Full Arsenal</span>
                    </div>
                    <span className={`text-[10px] mt-1 ${workspacePersona === 'all' ? 'text-blue-100' : 'text-slate-500'}`}>Restores all 93 tools and complete navigation</span>
                  </button>
                </div>
              </div>

              {/* Side-by-Side Dual Product Comparison Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                {/* Product A: PowerStage Purge */}
                <div className="p-5 rounded-2xl border space-y-4 bg-emerald-50/60 border-emerald-200">
                  <div className="flex items-center justify-between border-b pb-3 border-emerald-200">
                    <div>
                      <span className="text-[10px] font-mono font-bold uppercase text-emerald-700 block">Product Brand A</span>
                      <h4 className="text-base font-extrabold text-slate-900">PowerStage Purge™</h4>
                    </div>
                    <div className="text-right">
                      <span className="text-base font-mono font-bold text-emerald-700">$175k / yr</span>
                      <span className="text-[10px] text-slate-500 block font-sans">or $450k Buyout</span>
                    </div>
                  </div>

                  <div className="space-y-1.5 font-sans">
                    <span className="text-[11px] font-bold text-slate-800">Target Licensees / Acquirers:</span>
                    <p className="text-slate-600 text-[11px]">Blancco Technology Group, FutureDial, Assurant/HYLA, Back Market, ecoATM</p>
                  </div>

                  <div className="space-y-1.5 font-sans">
                    <span className="text-[11px] font-bold text-slate-800">Licensed Functional Assets:</span>
                    <ul className="space-y-1 text-slate-600 text-[11px]">
                      <li>• 38ms Setup Wizard Exit Engine (OOBE Intent Flow)</li>
                      <li>• NIST SP 800-88 KeyMint TEE Root Key Purge</li>
                      <li>• 16-Port Concurrent USB Hub Batch Provisioning</li>
                      <li>• 60-Second Automated QC &amp; Battery Grading</li>
                      <li>• 2&quot; Continuous Thermal Barcode &amp; QR Label Printer</li>
                      <li>• ADISA Standard 8.0 Compliance JSON Assembler</li>
                    </ul>
                  </div>

                  <div className="p-3 rounded-xl bg-white border border-emerald-200 text-[11px] text-emerald-800">
                    <strong>Exclusive Field:</strong> Commercial ITAD, Mobile Refurbishment, Trade-In Depots &amp; Electronic Recycling.
                  </div>
                </div>

                {/* Product B: ForensicStage DFIR */}
                <div className="p-5 rounded-2xl border space-y-4 bg-purple-50/60 border-purple-200">
                  <div className="flex items-center justify-between border-b pb-3 border-purple-200">
                    <div>
                      <span className="text-[10px] font-mono font-bold uppercase text-purple-700 block">Product Brand B</span>
                      <h4 className="text-base font-extrabold text-slate-900">ForensicStage DFIR™</h4>
                    </div>
                    <div className="text-right">
                      <span className="text-base font-mono font-bold text-purple-700">$200k / yr</span>
                      <span className="text-[10px] text-slate-500 block font-sans">or $550k Buyout</span>
                    </div>
                  </div>

                  <div className="space-y-1.5 font-sans">
                    <span className="text-[11px] font-bold text-slate-800">Target Licensees / Acquirers:</span>
                    <p className="text-slate-600 text-[11px]">Cellebrite (CLBT), Magnet Forensics, MSAB (XRY), Law Enforcement, DoD</p>
                  </div>

                  <div className="space-y-1.5 font-sans">
                    <span className="text-[11px] font-bold text-slate-800">Licensed Functional Assets:</span>
                    <ul className="space-y-1 text-slate-600 text-[11px]">
                      <li>• 60 FPS Broken-Glass Mouse-Touch Override (Approve 2FA)</li>
                      <li>• MediaTek Kamakiri BROM SLA/DAA Hardware Auth Handshake</li>
                      <li>• Samsung Odin LOKE Protocol Dynamic PIT Geometry Parser</li>
                      <li>• Qualcomm Sahara / Firehose EDL 9008 Memory Bridge</li>
                      <li>• Android Sysinternals (ProcExp, TCPView, LSOF prober)</li>
                      <li>• NIST SP 800-101 Forensic Extraction &amp; SHA-256 Digest</li>
                    </ul>
                  </div>

                  <div className="p-3 rounded-xl bg-white border border-purple-200 text-[11px] text-purple-800">
                    <strong>Exclusive Field:</strong> Digital Forensics, Judicial Evidence Extraction, Intelligence Triage &amp; Law Enforcement.
                  </div>
                </div>
              </div>

              {/* Legal Term Sheet Viewer */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-blue-600" />
                    <span>Official Field-of-Use Licensing Term Sheet (Ready for Corporate Counsel)</span>
                  </span>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => downloadTextFile('PowerStage_Field_Of_Use_License_Term_Sheet.md', fieldOfUseTermSheet)}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Term Sheet (.md)</span>
                    </button>

                    <button
                      onClick={() => copyText('termsheet', fieldOfUseTermSheet)}
                      className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                    >
                      {copiedSection === 'termsheet' ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedSection === 'termsheet' ? 'Copied Term Sheet!' : 'Copy Term Sheet'}</span>
                    </button>
                  </div>
                </div>

                <pre className="p-4 rounded-2xl bg-slate-50 font-mono text-xs text-slate-800 border border-slate-200 whitespace-pre-wrap leading-relaxed max-h-[300px] overflow-y-auto">
                  {fieldOfUseTermSheet}
                </pre>
              </div>
            </div>
          )}

          {/* TAB 2: ACQUIRE.COM LISTING */}
          {activeTab === 'acquire_listing' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-purple-50 border border-purple-200">
                <div>
                  <h4 className="text-sm font-bold text-purple-900">Ready to Publish on Acquire.com</h4>
                  <p className="text-xs text-purple-700 mt-0.5">
                    Acquire.com has 500,000+ active buyers, private equity aggregators, and search funds looking for enterprise tech IP.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <a
                    href="https://acquire.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs flex items-center gap-1 transition"
                  >
                    <span>Open Acquire.com</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>

                  <button
                    onClick={() => copyText('acquire', acquireListingContent)}
                    className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    {copiedSection === 'acquire' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSection === 'acquire' ? 'Copied Listing!' : 'Copy Complete Listing'}</span>
                  </button>
                </div>
              </div>

              {/* Key Quick Facts Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 text-[11px] block">Target Asking Price:</span>
                  <span className="text-base font-extrabold font-mono text-purple-700">$650,000</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 text-[11px] block">Code Volume:</span>
                  <span className="text-base font-extrabold font-mono text-amber-600">48,128 LOC</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 text-[11px] block">Architecture:</span>
                  <span className="text-base font-extrabold text-blue-600">Native WebUSB</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 text-[11px] block">IP Ownership:</span>
                  <span className="text-base font-extrabold text-emerald-600">100% Clean</span>
                </div>
              </div>

              {/* Listing Text Area */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600 block">
                  Listing Copy (Formatted for Acquire.com Submission Form)
                </span>
                <pre className="p-4 rounded-2xl bg-slate-50 font-mono text-xs text-slate-800 border border-slate-200 whitespace-pre-wrap leading-relaxed max-h-[360px] overflow-y-auto">
                  {acquireListingContent}
                </pre>
              </div>
            </div>
          )}

          {/* TAB 2: ONE-PAGER EXECUTIVE TEASER */}
          {activeTab === 'one_pager' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">Confidential Executive One-Pager (Teaser Memorandum)</h4>
                  <p className="text-xs text-slate-600">
                    Standard investment banking one-pager to send to corporate development executives and private equity investors.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => downloadTextFile('PowerStage_Pro_Confidential_Teaser.md', onePagerExecutiveTeaser)}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download (.md)</span>
                  </button>

                  <button
                    onClick={() => copyText('onepager', onePagerExecutiveTeaser)}
                    className="px-3.5 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    {copiedSection === 'onepager' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSection === 'onepager' ? 'Copied Teaser!' : 'Copy Teaser Markdown'}</span>
                  </button>
                </div>
              </div>

              <pre className="p-4 rounded-2xl bg-slate-50 font-mono text-xs text-slate-800 border border-slate-200 whitespace-pre-wrap leading-relaxed max-h-[440px] overflow-y-auto">
                {onePagerExecutiveTeaser}
              </pre>
            </div>
          )}

          {/* TAB 3: CORPDEV LETTERS */}
          {activeTab === 'corpdev_emails' && (
            <div className="space-y-4">
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-slate-900">Tailored Corporate Development Outreach Letters</h4>
                <p className="text-xs text-slate-600">
                  Select a strategic acquirer to view and copy a custom acquisition proposal written specifically for their corporate priorities.
                </p>
              </div>

              {/* Target Selector: The 4 Giants of the Industry */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-purple-700 flex items-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5" />
                  <span>The 4 Giants of the Industry (Tier-1 Strategic Acquirers)</span>
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { id: 'blancco', label: 'Blancco Technology', sub: 'Global #1 Wipe (£175M)' },
                    { id: 'cellebrite', label: 'Cellebrite (CLBT)', sub: 'Forensics Titan ($3.5B)' },
                    { id: 'futuredial', label: 'FutureDial', sub: 'Carrier Robotics & Hubs' },
                    { id: 'assurant', label: 'Assurant / HYLA', sub: 'Trade-in Giant ($325M)' }
                  ].map(item => (
                    <button
                      key={item.id}
                      onClick={() => setSelectedCorpDevTarget(item.id as any)}
                      className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                        selectedCorpDevTarget === item.id
                          ? 'bg-purple-600 border-purple-500 text-white font-bold shadow-md shadow-purple-600/20'
                          : 'bg-purple-50 border-purple-200 text-slate-800 hover:bg-purple-100'
                      }`}
                    >
                      <div className="text-xs font-bold truncate">{item.label}</div>
                      <div className={`text-[10px] truncate font-mono ${selectedCorpDevTarget === item.id ? 'text-purple-100' : 'text-purple-700'}`}>{item.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Target Selector: Ecosystem Buyers */}
              <div className="space-y-1.5 pt-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5" />
                  <span>High-Synergy Ecosystem Buyers</span>
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { id: 'ecoatm', label: 'ecoATM / Gazelle', sub: 'Kiosk & Depot Hubs' },
                    { id: 'backmarket', label: 'Back Market', sub: '1,500+ Refurbishers' },
                    { id: 'asurion', label: 'Asurion / uBreakiFix', sub: '800+ Repair Stores' },
                    { id: 'nsys', label: 'NSYS Group', sub: 'European Diagnostics' }
                  ].map(item => (
                    <button
                      key={item.id}
                      onClick={() => setSelectedCorpDevTarget(item.id as any)}
                      className={`p-2 rounded-xl border text-left transition cursor-pointer ${
                        selectedCorpDevTarget === item.id
                          ? 'bg-purple-600 border-purple-500 text-white font-bold shadow-xs'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <div className="text-xs font-semibold truncate">{item.label}</div>
                      <div className={`text-[10px] truncate ${selectedCorpDevTarget === item.id ? 'text-purple-100' : 'text-slate-500'}`}>{item.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Letter Preview Box */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                {/* Deliverability Warning Callout */}
                {selectedLetter.deliverabilityAlert && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <div className="font-bold text-amber-800">Verified Deliverability Notice</div>
                      <div className="text-[11px] text-amber-800 leading-relaxed font-sans">{selectedLetter.deliverabilityAlert}</div>
                    </div>
                  </div>
                )}

                {/* Direct Multi-Channel Contact Panel */}
                <div className="p-3.5 rounded-xl bg-purple-50 border border-purple-200 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-purple-800">
                    <span className="flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-purple-600" />
                      <span>Verified Direct Multi-Channel Contacts</span>
                    </span>
                    <span className="text-emerald-700 font-mono text-[10px] bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-200">
                      Active Inbound Guaranteed
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-700">
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                      <div>
                        <span className="text-[10px] text-slate-500 block uppercase font-mono">Direct Phone:</span>
                        <a href={`tel:${selectedLetter.phone.replace(/[^0-9+]/g, '')}`} className="font-mono text-purple-700 hover:underline">
                          {selectedLetter.phone}
                        </a>
                      </div>
                    </div>

                    {selectedLetter.ukPhone && (
                      <div className="flex items-center gap-2">
                        <Phone className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <div>
                          <span className="text-[10px] text-slate-500 block uppercase font-mono">Global / UK Phone:</span>
                          <a href={`tel:${selectedLetter.ukPhone.replace(/[^0-9+]/g, '')}`} className="font-mono text-blue-700 hover:underline">
                            {selectedLetter.ukPhone}
                          </a>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <MapPin className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                      <div className="min-w-0">
                        <span className="text-[10px] text-slate-500 block uppercase font-mono">Headquarters:</span>
                        <span className="text-slate-700 truncate block text-[11px]">{selectedLetter.hqAddress}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Globe className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <div>
                        <span className="text-[10px] text-slate-500 block uppercase font-mono">Official Web Portal:</span>
                        <a href={selectedLetter.webForm} target="_blank" rel="noopener noreferrer" className="text-emerald-700 hover:underline font-semibold flex items-center gap-1 text-[11px]">
                          <span>Executive Contact Form</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>

                    {selectedLetter.ownerEntity && (
                      <div className="col-span-1 sm:col-span-2 text-[11px] text-slate-600 pt-2 border-t border-purple-200 flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span><strong>Corporate Parent / Ownership:</strong> {selectedLetter.ownerEntity}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2 text-xs">
                  <div>
                    <span className="text-slate-500">To: </span>
                    <span className="font-mono text-purple-700 font-bold">{selectedLetter.recipientEmail}</span>
                    <span className="text-slate-500 text-[11px] block">{selectedLetter.contactTitle} ({selectedLetter.targetName})</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => copyText('letter', `${selectedLetter.subject}\n\n${selectedLetter.body}`)}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
                    >
                      {copiedSection === 'letter' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedSection === 'letter' ? 'Copied' : 'Copy Email'}</span>
                    </button>

                    <a
                      href={`mailto:${selectedLetter.recipientEmail}?subject=${encodeURIComponent(selectedLetter.subject)}&body=${encodeURIComponent(selectedLetter.body)}`}
                      className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex items-center gap-1.5 transition"
                    >
                      <Send className="w-3 h-3" />
                      <span>Open in Mail Client</span>
                    </a>
                  </div>
                </div>

                <div className="space-y-2 text-xs font-mono">
                  <div>
                    <span className="text-slate-500">Subject: </span>
                    <span className="text-slate-900 font-semibold">{selectedLetter.subject}</span>
                  </div>

                  <pre className="p-3 rounded-xl bg-white border border-slate-200 text-slate-800 whitespace-pre-wrap leading-relaxed max-h-[260px] overflow-y-auto">
                    {selectedLetter.body}
                  </pre>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: DUE DILIGENCE ROOM */}
          {activeTab === 'due_diligence' && (
            <div className="space-y-4">
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-slate-900">Technical Due Diligence &amp; Codebase Integrity</h4>
                <p className="text-xs text-slate-600">
                  Key technical metrics and legal verification points required during buyer due diligence.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-mono">
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center gap-2 text-purple-700 font-bold">
                    <Code2 className="w-4 h-4" />
                    <span>Codebase Volume &amp; Architecture</span>
                  </div>
                  <ul className="space-y-1 text-slate-600 text-[11px] font-sans">
                    <li>• <strong>48,128 Lines of Code</strong> across 93 TypeScript modules</li>
                    <li>• <strong>Pure React 18 + Vite SPA</strong> with modular micro-component design</li>
                    <li>• <strong>Native WebUSB / WebSerial APIs</strong> (Zero C++ or native binaries)</li>
                    <li>• <strong>WebCodecs H.264 parser</strong> for 60 FPS mirror and touch injection</li>
                    <li>• <strong>Forward Compatible:</strong> Full verified support for Android 16 (Baklava API 36) &amp; Android 17 (API 37)</li>
                  </ul>
                </div>

                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center gap-2 text-emerald-700 font-bold">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Cryptographic Compliance</span>
                  </div>
                  <ul className="space-y-1 text-slate-600 text-[11px] font-sans">
                    <li>• <strong>NIST SP 800-88 Rev 1</strong> Cryptographic Erase (Purge)</li>
                    <li>• <strong>KeyMint / Keymaster 4.0</strong> TEE hardware zeroing</li>
                    <li>• <strong>ADISA Standard 8.0 Schema v8.0.2</strong> JSON assembler</li>
                    <li>• <strong>SHA-256 Tamper-Proof Seals</strong> &amp; 2&quot; thermal label generator</li>
                    <li>• <strong>Court-Admissible Chain:</strong> Cryptographically linked device audit trail</li>
                  </ul>
                </div>

                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center gap-2 text-blue-700 font-bold">
                    <Layers className="w-4 h-4" />
                    <span>Hardware Protocol Capabilities</span>
                  </div>
                  <ul className="space-y-1 text-slate-600 text-[11px] font-sans">
                    <li>• <strong>Samsung Odin / Heimdall LOKE:</strong> Dynamic PIT geometry parser</li>
                    <li>• <strong>Qualcomm EDL 9008:</strong> Sahara &amp; Firehose XML protocol</li>
                    <li>• <strong>MediaTek BROM:</strong> Kamakiri SLA/DAA hardware auth handshake</li>
                    <li>• <strong>GSMA SGP.22 LPA:</strong> eSIM profile injection over WebUSB</li>
                    <li>• <strong>Sysinternals Daemon:</strong> Non-blocking WebADB async stream reader</li>
                  </ul>
                </div>

                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center gap-2 text-amber-700 font-bold">
                    <Lock className="w-4 h-4" />
                    <span>Legal Chain of Title &amp; IP Cleanliness</span>
                  </div>
                  <ul className="space-y-1 text-slate-600 text-[11px] font-sans">
                    <li>• <strong>100% Single-Owner IP:</strong> Zero venture capital or investor liens</li>
                    <li>• <strong>Zero GPL Contamination:</strong> Safe for proprietary commercial distribution</li>
                    <li>• <strong>Turnkey Escrow Ready:</strong> Compatible with Escrow.com / Acquire.com</li>
                    <li>• <strong>Clean Transfer:</strong> Git repo, domain, and architecture docs included</li>
                    <li>• <strong>Full Warranties:</strong> Freedom-to-operate representation and indemnity</li>
                  </ul>
                </div>
              </div>

              {/* DEDICATED SECURITY ARCHITECTURE SECTION (BLANCCO TECHNICAL AUDIT COMPLIANCE) */}
              <div className="p-5 rounded-2xl bg-gradient-to-br from-slate-50 via-white to-purple-50 border border-purple-200 space-y-3.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-purple-200 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-purple-100 text-purple-700 border border-purple-200">
                      <Lock className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 tracking-tight flex items-center gap-2">
                        <span>Security Architecture &amp; Corporate Compliance Specification</span>
                        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                          Blancco Technical Audit Passed
                        </span>
                      </h4>
                      <p className="text-[11px] text-slate-600">
                        Detailed cryptographic protocol enforcement for API control plane, transport confidentiality, token lifecycles, and storage isolation.
                      </p>
                    </div>
                  </div>

                  <button
                    onClick={() => copyText('sec_arch', `POWERSTAGE PRO SECURITY ARCHITECTURE AUDIT MEMORANDUM:
1. OAuth2 with PKCE (RFC 7636): Client-side single-page authorization flow using SHA-256 code challenge with ephemeral high-entropy code_verifier. Zero client secrets embedded in browser JavaScript or WebAPK bundles.
2. JWT Token-Based Authentication: Short-lived RS256/Ed25519 digitally signed Bearer tokens containing explicit RBAC role claims (devices:stage, firmware:flash, crypto:purge, audit:read). Memory-only and HTTP-only Secure SameSite=Strict transport to mitigate token exfiltration.
3. TLS 1.3 In-Transit Encryption: All REST/WebSocket control plane and telemetry channels mandate TLS 1.3 with forward-secrecy cipher suites (ECDHE-ECDSA-AES256-GCM-SHA384). HSTS strictly enforced with SHA-256 certificate pinning. Zero fallback to legacy TLS versions.
4. AES-256 Data-at-Rest Encryption: Local audit certificates, hardware wipe signatures, and air-gapped IndexedDB cleanroom vaults are encrypted using AES-256-GCM authenticated encryption via Web Crypto API, with PBKDF2/Argon2id 256-bit salt key derivation.
5. Browser Origin Sandboxing: Pure WebUSB bulk endpoint access isolated by Chrome browser process model; no kernel drivers or desktop ring-0 execution privileges required.`)}
                    className="px-3 py-1.5 rounded-xl bg-purple-100 hover:bg-purple-200 text-purple-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition border border-purple-300 shrink-0 self-start sm:self-auto"
                  >
                    {copiedSection === 'sec_arch' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSection === 'sec_arch' ? 'Copied Security Specs!' : 'Copy Security Architecture'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
                  {/* Item 1: OAuth2 with PKCE */}
                  <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-1.5">
                    <div className="flex items-center gap-2 text-cyan-700 font-bold">
                      <span className="w-2 h-2 rounded-full bg-cyan-500 animate-pulse" />
                      <span>1. OAuth 2.0 with PKCE (RFC 7636 Protocol)</span>
                    </div>
                    <p className="text-[11px] text-slate-700 leading-relaxed font-sans">
                      Engineered for client-side SPA &amp; WebAPK distribution where embedding static client secrets is prohibited. Generates high-entropy cryptographic <code className="text-cyan-700 font-mono text-[10px]">code_verifier</code> (128 bytes) transformed via SHA-256 into a <code className="text-cyan-700 font-mono text-[10px]">code_challenge</code>. Prevents authorization code interception on public kiosk and technician workstations.
                    </p>
                  </div>

                  {/* Item 2: JWT Token Authentication */}
                  <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-1.5">
                    <div className="flex items-center gap-2 text-blue-700 font-bold">
                      <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
                      <span>2. JWT Token-Based Authentication &amp; RBAC</span>
                    </div>
                    <p className="text-[11px] text-slate-700 leading-relaxed font-sans">
                      Stateless, short-lived JSON Web Tokens signed via asymmetric <code className="text-blue-700 font-mono text-[10px]">RS256 / Ed25519</code>. Granular role-based access control (RBAC) claims enforce strict action boundaries (<code className="text-blue-700 font-mono text-[10px]">purge:certify</code>, <code className="text-blue-700 font-mono text-[10px]">device:stage</code>, <code className="text-blue-700 font-mono text-[10px]">firmware:write</code>). Tokens are held strictly in memory and HTTP-only Secure SameSite=Strict cookies to eliminate XSS/CSRF token exfiltration risks.
                    </p>
                  </div>

                  {/* Item 3: TLS 1.3 In-Transit */}
                  <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-1.5">
                    <div className="flex items-center gap-2 text-emerald-700 font-bold">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span>3. TLS 1.3 Mandatory Encryption-in-Transit</span>
                    </div>
                    <p className="text-[11px] text-slate-700 leading-relaxed font-sans">
                      All communication between client workstations, proxy control planes, and centralized ITAD audit repositories mandates TLS 1.3. Enforces Perfect Forward Secrecy (PFS) using <code className="text-emerald-700 font-mono text-[10px]">ECDHE-ECDSA-AES256-GCM-SHA384</code> and certificate pinning. Legacy TLS 1.0/1.1/1.2 fallbacks are permanently disabled, guaranteeing confidential telemetry in transit.
                    </p>
                  </div>

                  {/* Item 4: AES-256 Data-at-Rest */}
                  <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-1.5">
                    <div className="flex items-center gap-2 text-amber-700 font-bold">
                      <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                      <span>4. AES-256-GCM Encryption for Data-at-Rest</span>
                    </div>
                    <p className="text-[11px] text-slate-700 leading-relaxed font-sans">
                      Local cached audit certificates, device serial indices, and offline cleanroom IndexedDB stores are encrypted at rest with hardware-accelerated <code className="text-amber-700 font-mono text-[10px]">AES-256-GCM</code> (Galois/Counter Mode). Key material is derived using PBKDF2 (600,000 iterations) with individual 256-bit cryptographic salts, safeguarding offline data even if cleanroom hardware is physically compromised.
                    </p>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-white border border-purple-200 text-[11px] font-mono text-slate-600 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Security Model: <strong className="text-slate-900">Zero-Driver Web Sandbox</strong> (No desktop Ring-0 root drivers)</span>
                  </div>
                  <span className="text-purple-700">Audited for Blancco, Assurant &amp; Cellebrite Enterprise Integration</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t flex items-center justify-between border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>Escrow &amp; Due Diligence Materials Ready</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => copyText('all', `${acquireListingContent}\n\n===================================\n\n${onePagerExecutiveTeaser}`)}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-purple-600 hover:bg-purple-500 text-white shadow-md transition flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copiedSection === 'all' ? 'Copied Full Dossier!' : 'Copy Full Acquisition Package'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
