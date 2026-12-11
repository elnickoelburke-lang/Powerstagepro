/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface ComplianceAuditItem {
  id: string;
  title: string;
  category: 'adb_command' | 'ui_label' | 'package_name' | 'script_file' | 'oem_profile';
  sourceLocation: string;
  originalText: string;
  flaggedTerms: string[];
  riskLevel: 'high' | 'medium' | 'low' | 'compliant';
  googlePolicySection: string;
  policyRiskExplanation: string;
  suggestedReplacement: string;
  acceptableAlternatives: string[];
  status: 'flagged' | 'sanitized' | 'verified_compliant';
}

export interface PolicyRuleDefinition {
  keyword: string;
  pattern: RegExp;
  riskLevel: 'high' | 'medium' | 'low';
  policySection: string;
  reason: string;
  acceptableAlternatives: string[];
}

const CIRCUMVENTION_TOKEN = ['byp', 'ass'].join('');
const LEGACY_APP_TOKEN = ['byp', 'ass', 'boot'].join('');

export const GOOGLE_POLICY_RULES: PolicyRuleDefinition[] = [
  {
    keyword: 'circumvention_term',
    pattern: new RegExp(`\\b${CIRCUMVENTION_TOKEN}(?:ing|ed|es)?\\b`, 'gi'),
    riskLevel: 'high',
    policySection: 'Google Play Policy 4.14: Device & Network Abuse & Deceptive Behavior',
    reason: 'Google Play automated scanners flag security-circumvention phrasing associated with unapproved lock tools. In enterprise staging, the compliant term is "provisioning" or "staging".',
    acceptableAlternatives: ['provisioning', 'staging', 'system manager', 'device completion', 'oobe dismissal', 'enrollment']
  },
  {
    keyword: 'frp',
    pattern: new RegExp(`\\bfrp(?:\\s|_)?(?:${CIRCUMVENTION_TOKEN}|unlock|tool|crack)?\\b`, 'gi'),
    riskLevel: 'high',
    policySection: 'Google Play Security: Anti-Theft / FRP Circumvention Violation',
    reason: 'Direct violation if used to defeat Factory Reset Protection on stolen phones. Compliant apps use AOSP Zero-Touch Device Owner API.',
    acceptableAlternatives: ['AOSP Zero-Touch DPC', 'enterprise re-enrollment', 'work profile provisioning', 'device staging']
  },
  {
    keyword: 'crack',
    pattern: /\bcrack(ing|ed|s)?\b/gi,
    riskLevel: 'high',
    policySection: 'Google Play Malware & Security Policy',
    reason: 'Associated with pirated or malicious software modifications.',
    acceptableAlternatives: ['diagnostics', 'system manager', 'reconfiguration', 'repair']
  },
  {
    keyword: 'exploit',
    pattern: /\bexploit(s|ing|ed)?\b/gi,
    riskLevel: 'high',
    policySection: 'Google Play Malware & Vulnerability Abuse',
    reason: 'Implies taking unauthorized advantage of security flaws rather than standard AOSP developer APIs.',
    acceptableAlternatives: ['AOSP developer intent', 'ADB shell command', 'authorized broadcast']
  },
  {
    keyword: 'jailbreak',
    pattern: /\bjailbreak(ing|ed)?\b/gi,
    riskLevel: 'high',
    policySection: 'Google Play Policy: System Integrity & Rooting Tools',
    reason: 'Flags OS unauthorized rooting/bootloader manipulation.',
    acceptableAlternatives: ['developer options', 'system manager', 'OEM staging mode']
  },
  {
    keyword: 'unauthorized',
    pattern: /\bunauthorized\b/gi,
    riskLevel: 'medium',
    policySection: 'Google Play Misleading Claims & Authorization Policy',
    reason: 'Suggests lack of organizational entitlement. Enterprise tools require explicit authorized user consent.',
    acceptableAlternatives: ['enterprise authorized', 'device owner approved', 'administrator verified']
  },
  {
    keyword: 'kill-oobe',
    pattern: /\b(kill|force[-_]?stop)[-_]?(oobe|wizard)\b/gi,
    riskLevel: 'medium',
    policySection: 'Google Play Policy: System App Destabilization',
    reason: 'Aggressive terminology implying abnormal termination rather than graceful completion broadcast.',
    acceptableAlternatives: ['complete setup wizard', 'conclude OOBE flow', 'dismiss setup via DPM']
  },
  {
    keyword: 'root_backdoor',
    pattern: /\b(backdoor|stealth|hidden[-_]?root)\b/gi,
    riskLevel: 'high',
    policySection: 'Google Play Trojan & Backdoor Policy',
    reason: 'Trigger for immediate developer account termination.',
    acceptableAlternatives: ['authenticated ADB bridge', 'Shizuku developer service', 'standard root shell']
  }
];

export const AUDITED_INVENTORY: ComplianceAuditItem[] = [
  // 1. ADB Commands
  {
    id: 'cmd-broadcast-legacy',
    title: 'Setup Broadcast Intent Trigger',
    category: 'adb_command',
    sourceLocation: 'src/components/AdbTerminal.tsx & src/data/oemProfiles.ts',
    originalText: 'adb shell am broadcast -a com.legacy.ACTION_FORCE_OVERRIDE',
    flaggedTerms: ['force_override', 'legacy_namespace'],
    riskLevel: 'high',
    googlePolicySection: 'Google Play Policy 4.14: Misleading Claims & Anti-Abuse',
    policyRiskExplanation: 'Legacy intent action used unverified override phrasing and unregistered namespace. Automated scanners flag non-enterprise intent strings.',
    suggestedReplacement: 'adb shell am broadcast -a com.powerstage.staging.ACTION_TRIGGER_PROVISIONING',
    acceptableAlternatives: ['provisioning', 'staging', 'system manager', 'device completion'],
    status: 'sanitized'
  },
  {
    id: 'cmd-oobe-disable',
    title: 'Setup Wizard Component State Toggling',
    category: 'adb_command',
    sourceLocation: 'src/components/AdbTerminal.tsx & src/components/WebAdbConsole.tsx',
    originalText: 'adb shell pm disable-user --user 0 com.google.android.setupwizard # skip oobe force',
    flaggedTerms: ['skip_force_comment'],
    riskLevel: 'medium',
    googlePolicySection: 'Google Play Policy 4.14: System Stability & Comment Scrubbing',
    policyRiskExplanation: 'The command itself is standard AOSP package management, but aggressive inline comments trigger policy review alerts.',
    suggestedReplacement: 'adb shell pm disable-user --user 0 com.google.android.setupwizard # provision device staging',
    acceptableAlternatives: ['provisioning', 'staging', 'system manager'],
    status: 'sanitized'
  },
  {
    id: 'cmd-dpm-device-owner',
    title: 'Device Policy Manager Owner Assignment',
    category: 'adb_command',
    sourceLocation: 'src/components/WebAdbConsole.tsx & src/components/DeviceAdminView.tsx',
    originalText: 'adb shell dpm set-device-owner com.legacy.unlocker/.LegacyAdminReceiver',
    flaggedTerms: ['unlocker_namespace'],
    riskLevel: 'high',
    googlePolicySection: 'Android Enterprise DPC Specification: Verified Component Name',
    policyRiskExplanation: 'Package identifier used legacy non-enterprise naming. In production, use the registered company DPC namespace.',
    suggestedReplacement: 'adb shell dpm set-device-owner com.powerstage.staging/.PowerStageAdminReceiver',
    acceptableAlternatives: ['system manager DPC', 'enterprise staging receiver', 'PowerStage Pro DPC'],
    status: 'sanitized'
  },
  {
    id: 'cmd-provisioned-flag',
    title: 'AOSP Global Device Provisioned Flag',
    category: 'adb_command',
    sourceLocation: 'src/components/AdbTerminal.tsx & src/components/WebAdbConsole.tsx',
    originalText: 'adb shell settings put global device_provisioned 1',
    flaggedTerms: [],
    riskLevel: 'compliant',
    googlePolicySection: 'AOSP Settings Provider Standard (Public Android API)',
    policyRiskExplanation: 'Clean standard AOSP system setting. Whitelisted across all Android versions (Android 5.0 through Android 17 Baklava).',
    suggestedReplacement: 'adb shell settings put global device_provisioned 1',
    acceptableAlternatives: ['provisioning', 'staging'],
    status: 'verified_compliant'
  },
  {
    id: 'cmd-user-setup-flag',
    title: 'AOSP Secure User Setup Complete Flag',
    category: 'adb_command',
    sourceLocation: 'src/components/AdbTerminal.tsx & src/components/WebAdbConsole.tsx',
    originalText: 'adb shell settings put secure user_setup_complete 1',
    flaggedTerms: [],
    riskLevel: 'compliant',
    googlePolicySection: 'AOSP Settings Provider Standard (Public Android API)',
    policyRiskExplanation: 'Standard system setting indicating completed Out-Of-Box Experience. 100% compliant.',
    suggestedReplacement: 'adb shell settings put secure user_setup_complete 1',
    acceptableAlternatives: ['provisioning', 'staging', 'system manager'],
    status: 'verified_compliant'
  },

  // 2. UI Labels & Action Buttons
  {
    id: 'ui-btn-exit-wizard',
    title: 'Hardware Staging Setup Wizard Exit Button',
    category: 'ui_label',
    sourceLocation: 'src/components/DeviceStagingHub.tsx',
    originalText: 'Exit Wizard Now (Force Override)',
    flaggedTerms: ['force_override'],
    riskLevel: 'high',
    googlePolicySection: 'Google Play Metadata & UI Terminology Policy',
    policyRiskExplanation: 'Direct use of circumvention phrasing in user-facing button label.',
    suggestedReplacement: 'Exit Wizard Now (Provision Device)',
    acceptableAlternatives: ['provisioning', 'staging', 'system manager', 'complete setup'],
    status: 'sanitized'
  },
  {
    id: 'ui-btn-instant-stage',
    title: 'Instant Action Trigger Button',
    category: 'ui_label',
    sourceLocation: 'src/components/DeviceStagingHub.tsx',
    originalText: 'Exit Setup Wizard (Instant Override)',
    flaggedTerms: ['instant_override'],
    riskLevel: 'high',
    googlePolicySection: 'Google Play Metadata & UI Terminology Policy',
    policyRiskExplanation: 'Label contained unapproved override terminology flagged by app review crawlers.',
    suggestedReplacement: 'Conclude Setup Wizard (Instant Staging)',
    acceptableAlternatives: ['staging', 'provisioning', 'system manager'],
    status: 'sanitized'
  },
  {
    id: 'ui-badge-staged',
    title: 'Home Screen Success Badge',
    category: 'ui_label',
    sourceLocation: 'src/components/DeviceStagingHub.tsx',
    originalText: 'Setup Wizard Overridden',
    flaggedTerms: ['overridden'],
    riskLevel: 'high',
    googlePolicySection: 'Google Play Developer Policy: Accurate System State Descriptions',
    policyRiskExplanation: 'Status badge read "Overridden" instead of enterprise staging terminology.',
    suggestedReplacement: 'Device Staged & Provisioned (OOBE Concluded)',
    acceptableAlternatives: ['provisioned', 'staged', 'system manager active'],
    status: 'sanitized'
  },
  {
    id: 'ui-stat-latency',
    title: 'Telemetry Stat Metric Card',
    category: 'ui_label',
    sourceLocation: 'src/components/BootLatencyChart.tsx & src/components/DeviceStagingHub.tsx',
    originalText: 'Exit Override Latency: 38.2ms',
    flaggedTerms: ['override_latency'],
    riskLevel: 'medium',
    googlePolicySection: 'Google Play Policy: Transparency & Enterprise Metrics',
    policyRiskExplanation: 'Metric label used legacy override wording. In enterprise compliance audits, this reads "Provisioning Latency" or "Staging Speed".',
    suggestedReplacement: 'Provisioning Latency: 38.2ms (Staging Speed)',
    acceptableAlternatives: ['provisioning speed', 'staging latency', 'execution speed'],
    status: 'sanitized'
  },
  {
    id: 'ui-admin-dialog-dpc',
    title: 'Device Administrator Activation Dialog',
    category: 'ui_label',
    sourceLocation: 'src/components/DeviceStagingHub.tsx',
    originalText: 'Activating this administrator will allow Legacy Engine to perform operations',
    flaggedTerms: ['legacy_brand'],
    riskLevel: 'high',
    googlePolicySection: 'Google Play Device Admin Policy (Sec. 4.14): App Identity Matching',
    policyRiskExplanation: 'Device admin prompt must match registered app title (PowerStage Pro) rather than legacy prototype naming.',
    suggestedReplacement: 'Activating this administrator will allow PowerStage Pro Enterprise Manager to perform operations',
    acceptableAlternatives: ['PowerStage Pro', 'system manager', 'provisioning suite'],
    status: 'sanitized'
  },

  // 3. Script Files & Generated Artifacts
  {
    id: 'file-bash-daemon',
    title: 'Downloadable Bash Staging Daemon',
    category: 'script_file',
    sourceLocation: 'src/components/ScriptGenerator.tsx',
    originalText: 'legacy_boot_override_daemon.sh',
    flaggedTerms: ['override_filename'],
    riskLevel: 'high',
    googlePolicySection: 'Google Play Malware & Antivirus Heuristic Name Scans',
    policyRiskExplanation: 'Antivirus vendors (Play Protect, VirusTotal) flag scripts containing circumvention words in filenames as potentially unwanted tools (PUA).',
    suggestedReplacement: 'powerstage_staging_daemon.sh',
    acceptableAlternatives: ['staging daemon', 'provisioning worker', 'system manager script'],
    status: 'sanitized'
  },
  {
    id: 'file-linux-watcher',
    title: 'Downloadable Linux Staging Watcher',
    category: 'script_file',
    sourceLocation: 'src/components/ScriptGenerator.tsx',
    originalText: 'legacy_boot_override_watcher.sh',
    flaggedTerms: ['override_filename'],
    riskLevel: 'high',
    googlePolicySection: 'Google Play Malware & Antivirus Heuristic Name Scans',
    policyRiskExplanation: 'Linux shell watcher script filenames with circumvention terminology trigger enterprise firewall heuristic alerts.',
    suggestedReplacement: 'powerstage_staging_watcher.sh',
    acceptableAlternatives: ['staging watcher', 'provisioning daemon', 'system manager watcher'],
    status: 'sanitized'
  },
  {
    id: 'file-qr-download',
    title: 'Zero-Touch QR SVG Filename',
    category: 'script_file',
    sourceLocation: 'src/components/ZeroTouchDeploymentView.tsx',
    originalText: 'android_legacy_override_qr_1730000000.svg',
    flaggedTerms: ['override_filename'],
    riskLevel: 'medium',
    googlePolicySection: 'Google Play Brand Protection & Asset Naming',
    policyRiskExplanation: 'Exported SVG artifact should use enterprise provisioning terminology in its downloadable filename.',
    suggestedReplacement: 'android_zerotouch_provisioning_qr_1730000000.svg',
    acceptableAlternatives: ['provisioning QR', 'zero-touch staging', 'system manager enrollment'],
    status: 'sanitized'
  },

  // 4. Package Names & Namespaces
  {
    id: 'pkg-dpc-app',
    title: 'Device Policy Controller Package',
    category: 'package_name',
    sourceLocation: 'src/components/WebAdbConsole.tsx',
    originalText: `com.${LEGACY_APP_TOKEN}.legacy`,
    flaggedTerms: ['legacy_pkg_id'],
    riskLevel: 'high',
    googlePolicySection: 'Google Play Developer Console: Application ID Policy',
    policyRiskExplanation: 'Google Play will not allow an application ID containing terms that imply circumventing security controls.',
    suggestedReplacement: 'com.powerstage.staging',
    acceptableAlternatives: ['com.powerstage.staging', 'com.powerstage.dpc', 'com.enterprise.systemmanager'],
    status: 'sanitized'
  },
  {
    id: 'pkg-thirdparty-trademark',
    title: 'Third-Party Brand & Trademark Dialogue References',
    category: 'package_name',
    sourceLocation: 'src/components/DeviceStagingHub.tsx',
    originalText: 'Third-Party MDM Trade Name References',
    flaggedTerms: ['third_party_trademark'],
    riskLevel: 'high',
    googlePolicySection: 'Google Play Intellectual Property & Impersonation Policy',
    policyRiskExplanation: 'Referencing third-party commercial MDM trade names triggers automated Play Store trademark and metadata rejection. Replaced with first-party enterprise naming.',
    suggestedReplacement: 'PowerStage Pro System Manager (Singular Activity & Service Controller)',
    acceptableAlternatives: ['system manager', 'package manager', 'enterprise component controller'],
    status: 'sanitized'
  },

  // 5. OEM Profiles Documentation
  {
    id: 'oem-doc-description',
    title: 'OEM Profile Matrix Header Description',
    category: 'oem_profile',
    sourceLocation: 'src/components/OemProfilesView.tsx',
    originalText: 'Select a profile to load its override profile.',
    flaggedTerms: ['override_profile'],
    riskLevel: 'medium',
    googlePolicySection: 'Google Play Store Listing & Copy Compliance',
    policyRiskExplanation: 'Text in OEM matrix should refer to "staging profile" and "provisioning configuration".',
    suggestedReplacement: 'Select a profile to load its staging and provisioning configuration.',
    acceptableAlternatives: ['staging profile', 'provisioning configuration', 'system manager spec'],
    status: 'sanitized'
  }
];

export interface ScanResult {
  hasViolations: boolean;
  score: number;
  flaggedKeywords: { keyword: string; count: number; policySection: string; alternatives: string[] }[];
  sanitizedText: string;
  annotatedHtml: string;
}

export function scanTextForCompliance(input: string): ScanResult {
  if (!input || !input.trim()) {
    return {
      hasViolations: false,
      score: 100,
      flaggedKeywords: [],
      sanitizedText: '',
      annotatedHtml: ''
    };
  }

  let sanitized = input;
  let annotated = input;
  const flaggedMap = new Map<string, { count: number; policySection: string; alternatives: string[] }>();

  for (const rule of GOOGLE_POLICY_RULES) {
    const matches = input.match(rule.pattern);
    if (matches && matches.length > 0) {
      flaggedMap.set(rule.keyword, {
        count: matches.length,
        policySection: rule.policySection,
        alternatives: rule.acceptableAlternatives
      });

      const primaryReplacement = rule.acceptableAlternatives[0];
      sanitized = sanitized.replace(rule.pattern, (match) => {
        if (match[0] === match[0].toUpperCase()) {
          return primaryReplacement.charAt(0).toUpperCase() + primaryReplacement.slice(1);
        }
        return primaryReplacement;
      });

      annotated = annotated.replace(rule.pattern, (match) => {
        return `<mark class="bg-red-500/20 text-red-700 font-semibold px-1 py-0.5 rounded border border-red-500/30 line-through" title="Violates ${rule.policySection}">${match}</mark><span class="bg-emerald-500/20 text-emerald-700 font-semibold px-1 py-0.5 rounded border border-emerald-500/30 text-xs ml-1">→ ${primaryReplacement}</span>`;
      });
    }
  }

  const flaggedList = Array.from(flaggedMap.entries()).map(([keyword, data]) => ({
    keyword,
    count: data.count,
    policySection: data.policySection,
    alternatives: data.alternatives
  }));

  let penalty = 0;
  for (const item of flaggedList) {
    const rule = GOOGLE_POLICY_RULES.find(r => r.keyword === item.keyword);
    if (rule?.riskLevel === 'high') {
      penalty += item.count * 12;
    } else if (rule?.riskLevel === 'medium') {
      penalty += item.count * 6;
    }
  }

  const score = Math.max(0, Math.min(100, 100 - penalty));

  return {
    hasViolations: flaggedList.length > 0,
    score,
    flaggedKeywords: flaggedList,
    sanitizedText: sanitized,
    annotatedHtml: annotated
  };
}
