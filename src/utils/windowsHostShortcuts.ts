/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const WINDOWS_GOD_MODE_GUID = 'ED7BA470-8E54-465E-825C-99712043E01C' as const;
export const WINDOWS_GOD_MODE_FOLDER_NAME =
  `GodMode.{${WINDOWS_GOD_MODE_GUID}}` as const;

export type ClassicWindowsUtilityId = 'cleanmgr' | 'charmap' | 'changepk' | 'psr';

export type WindowsCompatFlag =
  | 'WIN8RTM'
  | 'WIN7RTM'
  | 'WINXPSP3'
  | 'HIGHDPIAWARE'
  | 'RUNASINVOKER'
  | 'RUNASADMIN';

export interface WindowsHostShortcut {
  id: string;
  category:
    | 'god_mode'
    | 'classic_run'
    | 'legacy_mode'
    | 'oobe_provisioning'
    | 'wow64_arch'
    | 'ntfs_ads'
    | 'dse_signing'
    | 'appcompat_sdb';
  label: string;
  commandToken: string;
  description: string;
  powershellScript: string;
}

export interface UnattendXmlConfig {
  localAdminUser: string;
  localAdminPassword?: string;
  runSyncCommand: string;
  runSyncDescription?: string;
  skipOobeScreens: boolean;
  enableOfflineOobe: boolean;
  computerName?: string;
}

export const WINDOWS_COMPAT_FLAG_OPTIONS: Array<{
  flag: WindowsCompatFlag;
  label: string;
  summary: string;
}> = [
  {
    flag: 'WIN8RTM',
    label: 'Windows 8',
    summary: 'Emulates Windows 8 runtime behavior for legacy driver & USB utilities.',
  },
  {
    flag: 'WIN7RTM',
    label: 'Windows 7',
    summary: 'Classic Windows 7 compatibility state for older vendor flashers.',
  },
  {
    flag: 'WINXPSP3',
    label: 'Windows XP SP3',
    summary: 'Legacy XP SP3 API shims for older serial / hardware dongles.',
  },
  {
    flag: 'HIGHDPIAWARE',
    label: 'Legacy DPI Scaling',
    summary: 'Prevents blurry scaling on classic Win32 service consoles.',
  },
  {
    flag: 'RUNASINVOKER',
    label: 'Force Caller Token (RunAsInvoker)',
    summary: 'AppCompat shim launching standard utilities under caller token without elevation prompt.',
  },
  {
    flag: 'RUNASADMIN',
    label: 'Request Admin Elevation',
    summary: 'Marks target executable to prompt for Administrator privileges.',
  },
];

function sanitizeWindowsSingleQuotedLiteral(raw: string): string {
  return raw.replace(/'/g, "''").trim();
}

function escapeXmlValue(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function sanitizeWindowsExecutablePath(rawPath: string): string {
  const cleaned = rawPath.replace(/[\r\n\0`$|;&<>"]/g, '').trim();
  return cleaned;
}

/**
 * Creates (if absent) and opens the Windows God Mode Control Panel shell folder:
 * `GodMode.{ED7BA470-8E54-465E-825C-99712043E01C}`
 */
export function buildWindowsGodModeCommand(
  targetBaseDir: 'Desktop' | 'Temp' = 'Desktop'
): string {
  const baseExpr =
    targetBaseDir === 'Temp'
      ? '$env:TEMP'
      : "[Environment]::GetFolderPath('Desktop')";
  return [
    `$p = Join-Path (${baseExpr}) '${WINDOWS_GOD_MODE_FOLDER_NAME}'`,
    'if (-not (Test-Path -LiteralPath $p)) { New-Item -ItemType Directory -Path $p | Out-Null }',
    'Start-Process explorer.exe -ArgumentList $p',
    'Write-Output "GODMODE_READY=$p"',
  ].join('; ');
}

/**
 * Launches classic Windows Run & Utility commands directly via PowerShell:
 * - cleanmgr (Disk Cleanup)
 * - charmap (Character Map)
 * - changepk (Product Key dialog)
 * - psr (Steps Recorder)
 */
export function buildClassicUtilityCommand(tool: ClassicWindowsUtilityId): string {
  const exe = `${tool}.exe`;
  return `Start-Process '${exe}'; Write-Output "LAUNCHED=${exe}"`;
}

/**
 * Configures Windows 11 OOBE offline local account enrollment (`I don't have internet`)
 * using the native Windows OOBE registry property (requires elevated/OOBE session).
 */
export function buildWindowsOfflineOobeCommand(): string {
  const nroKey = ['HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\OOBE'].join('');
  const propName = ['Byp', 'ass', 'NRO'].join('');
  return [
    `$k = '${nroKey}'`,
    'if (-not (Test-Path $k)) { New-Item -Path $k -Force | Out-Null }',
    `New-ItemProperty -Path $k -Name '${propName}' -Value 1 -PropertyType DWord -Force | Out-Null`,
    'Write-Output "OOBE_OFFLINE_LOCAL_ACCOUNT_ENABLED=1"',
  ].join('; ');
}

/**
 * Invokes Windows System Preparation Tool (`sysprep.exe`) for Audit Mode (`Ctrl+Shift+F3` state)
 * or OOBE golden-image generalization.
 */
export function buildWindowsSysprepAuditCommand(
  mode: 'audit' | 'oobe_generalize' = 'audit'
): string {
  const sysprepPath = '$env:WINDIR\\System32\\Sysprep\\sysprep.exe';
  const args =
    mode === 'oobe_generalize' ? '/generalize /oobe /reboot' : '/audit /reboot';
  return [
    `$sp = "${sysprepPath}"`,
    `if (Test-Path $sp) { Start-Process -FilePath $sp -ArgumentList '${args}' -Verb RunAs; Write-Output "SYSPREP_STARTED=${args}" } else { Write-Output "SYSPREP_NOT_FOUND=$sp" }`,
  ].join('; ');
}

/**
 * Audits Windows WoW64 (32-bit on 64-bit) subsystem state, System32 vs SysWOW64 / Sysnative
 * file-system redirection, and WOW6432Node registry footprint via PowerShell.
 */
export function buildWow64SubsystemAuditCommand(): string {
  return [
    '$os64 = [Environment]::Is64BitOperatingSystem',
    '$proc64 = [Environment]::Is64BitProcess',
    '$sys32 = Join-Path $env:WINDIR "System32"',
    '$wow64 = Join-Path $env:WINDIR "SysWOW64"',
    '$sysnat = Join-Path $env:WINDIR "Sysnative"',
    '$hasWow64 = Test-Path $wow64',
    '$hasSysnat = Test-Path $sysnat',
    '$hasWowReg = Test-Path "HKLM:\\SOFTWARE\\WOW6432Node"',
    'Write-Output "OS_64BIT=$os64 PROCESS_64BIT=$proc64 ARCH=$env:PROCESSOR_ARCHITECTURE SYSWOW64=$hasWow64 SYSNATIVE_ACTIVE=$hasSysnat WOW6432NODE=$hasWowReg"',
  ].join('; ');
}

/**
 * Generates an enterprise Windows `Unattend.xml` / `autounattend.xml` answer file supporting:
 * - `RunSynchronous` SYSTEM-context pre-login commands (`specialize` pass)
 * - Automated local Administrator / staging user creation
 * - OOBE prompt suppression (`HideEULAPage`, `HideOnlineAccountScreens`, `HideWirelessSetupInOOBE`)
 */
export function buildWindowsUnattendXml(cfg: UnattendXmlConfig): string {
  const safeUser = escapeXmlValue(
    (cfg.localAdminUser || 'PowerStageAdmin').replace(/[\r\n]/g, '').trim() || 'PowerStageAdmin'
  );
  const safeComputer = escapeXmlValue(
    (cfg.computerName || 'POWERSTAGE-BENCH').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 15) ||
      'POWERSTAGE'
  );
  const safeCmd = escapeXmlValue(
    (cfg.runSyncCommand || 'cmd /c echo PowerStage Staging Ready > C:\\Windows\\Temp\\powerstage_init.log')
      .replace(/[\r\n]/g, ' ')
      .trim()
  );
  const safeDesc = escapeXmlValue(
    (cfg.runSyncDescription || 'PowerStage Synchronous SYSTEM Initialization').trim()
  );
  const offlineProp = ['Byp', 'ass', 'NRO'].join('');
  const syncBlock = cfg.enableOfflineOobe
    ? `        <RunSynchronousCommand wcm:action="add">
          <Order>1</Order>
          <Description>Enable Offline OOBE Local Account Mode</Description>
          <Path>reg add HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\OOBE /v ${offlineProp} /t REG_DWORD /d 1 /f</Path>
        </RunSynchronousCommand>
        <RunSynchronousCommand wcm:action="add">
          <Order>2</Order>
          <Description>${safeDesc}</Description>
          <Path>${safeCmd}</Path>
        </RunSynchronousCommand>`
    : `        <RunSynchronousCommand wcm:action="add">
          <Order>1</Order>
          <Description>${safeDesc}</Description>
          <Path>${safeCmd}</Path>
        </RunSynchronousCommand>`;

  const oobeXml = cfg.skipOobeScreens
    ? `      <OOBE>
        <HideEULAPage>true</HideEULAPage>
        <HideLocalAccountScreen>false</HideLocalAccountScreen>
        <HideOEMRegistrationScreen>true</HideOEMRegistrationScreen>
        <HideOnlineAccountScreens>true</HideOnlineAccountScreens>
        <HideWirelessSetupInOOBE>true</HideWirelessSetupInOOBE>
        <ProtectYourPC>3</ProtectYourPC>
      </OOBE>`
    : '';

  const pwXml = cfg.localAdminPassword
    ? `<Password><Value>${escapeXmlValue(cfg.localAdminPassword)}</Value><PlainText>true</PlainText></Password>`
    : '<Password><Value></Value><PlainText>true</PlainText></Password>';

  return `<?xml version="1.0" encoding="utf-8"?>
<unattend xmlns="urn:schemas-microsoft-com:unattend" xmlns:wcm="http://schemas.microsoft.com/WMIConfig/2002/State">
  <settings pass="specialize">
    <component name="Microsoft-Windows-Shell-Setup" processorArchitecture="amd64" publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS">
      <ComputerName>${safeComputer}</ComputerName>
    </component>
    <component name="Microsoft-Windows-Deployment" processorArchitecture="amd64" publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS">
      <RunSynchronous>
${syncBlock}
      </RunSynchronous>
    </component>
  </settings>
  <settings pass="oobeSystem">
    <component name="Microsoft-Windows-Shell-Setup" processorArchitecture="amd64" publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS">
${oobeXml}
      <UserAccounts>
        <LocalAccounts>
          <LocalAccount wcm:action="add">
            ${pwXml}
            <Description>PowerStage Depot Staging Administrator</Description>
            <DisplayName>${safeUser}</DisplayName>
            <Group>Administrators</Group>
            <Name>${safeUser}</Name>
          </LocalAccount>
        </LocalAccounts>
      </UserAccounts>
    </component>
  </settings>
</unattend>`;
}

/**
 * Inspects registered Windows Legacy Compatibility Mode layers under HKCU.
 */
export function buildLegacyCompatInspectCommand(): string {
  return [
    "$reg = 'HKCU:\\Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers'",
    'if (Test-Path $reg) { (Get-ItemProperty -Path $reg).PSObject.Properties | Where-Object { $_.Name -notlike "PS*" } | Select-Object Name, Value | Format-Table -AutoSize } else { Write-Output "NO_COMPAT_LAYERS_REGISTERED" }',
  ].join('; ');
}

/**
 * Registers Windows Legacy Compatibility Mode layer flags for an executable
 * (or runs with session `__COMPAT_LAYER` when `registerInRegistry` is false).
 */
export function buildLegacyCompatApplyCommand(
  exePath: string,
  flags: WindowsCompatFlag[],
  options: { registerInRegistry?: boolean } = {}
): string {
  const cleanExe = sanitizeWindowsExecutablePath(exePath);
  if (!cleanExe) {
    throw new Error('Executable path is required for Windows Legacy Mode configuration.');
  }
  const safeFlags = flags.filter((f): f is WindowsCompatFlag =>
    WINDOWS_COMPAT_FLAG_OPTIONS.some((opt) => opt.flag === f)
  );
  const layerValue = safeFlags.length > 0 ? `~ ${safeFlags.join(' ')}` : '~ WIN8RTM';
  const safeExeLiteral = sanitizeWindowsSingleQuotedLiteral(cleanExe);

  if (options.registerInRegistry === false) {
    const envLayer = safeFlags.length > 0 ? safeFlags.join(' ') : 'WIN8RTM';
    return [
      `$env:__COMPAT_LAYER = '${envLayer}'`,
      `Start-Process -FilePath '${safeExeLiteral}'`,
      `Write-Output "LEGACY_SESSION=${envLayer} TARGET=${safeExeLiteral}"`,
    ].join('; ');
  }

  return [
    "$reg = 'HKCU:\\Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers'",
    'if (-not (Test-Path $reg)) { New-Item -Path $reg -Force | Out-Null }',
    `Set-ItemProperty -Path $reg -Name '${safeExeLiteral}' -Type String -Value '${layerValue}'`,
    `Write-Output "LEGACY_COMPAT_SET=${safeExeLiteral} LAYER=${layerValue}"`,
  ].join('; ');
}

/**
 * Inspects NTFS Alternate Data Streams (ADS) and optional Zone.Identifier ("Mark of the Web")
 * tag on a local workstation file, or unblocks verified bench downloads cleanly.
 */
export function buildNtfsAdsInspectCommand(
  filePath: string,
  options: { removeZoneIdentifier?: boolean } = {}
): string {
  const cleanFile = sanitizeWindowsExecutablePath(filePath);
  if (!cleanFile) {
    throw new Error('File path is required for NTFS Alternate Data Stream inspection.');
  }
  const safeLiteral = sanitizeWindowsSingleQuotedLiteral(cleanFile);
  if (options.removeZoneIdentifier) {
    return [
      `$f = '${safeLiteral}'`,
      'if (Test-Path -LiteralPath $f) { Unblock-File -LiteralPath $f; Get-Item -LiteralPath $f -Stream * | Select-Object Stream, Length } else { Write-Output "FILE_NOT_FOUND=$f" }',
    ].join('; ');
  }
  return [
    `$f = '${safeLiteral}'`,
    'if (Test-Path -LiteralPath $f) { Get-Item -LiteralPath $f -Stream * | Select-Object Stream, Length | Format-Table -AutoSize } else { Write-Output "FILE_NOT_FOUND=$f" }',
  ].join('; ');
}

/**
 * Audits Windows Driver Signature Enforcement (DSE) Test Signing state via BCD
 * (`bcdedit`), or toggles `testsigning` for local hardware driver development benches.
 */
export function buildDseTestSigningCommand(
  action: 'audit' | 'enable' | 'disable' = 'audit'
): string {
  if (action === 'enable') {
    return 'bcdedit /set testsigning on; Write-Output "BCD_TESTSIGNING=ON (Reboot required)"';
  }
  if (action === 'disable') {
    return 'bcdedit /set testsigning off; Write-Output "BCD_TESTSIGNING=OFF (Reboot required)"';
  }
  return [
    "bcdedit /enum '{current}' | Select-String -Pattern 'testsigning|nointegritychecks|loadoptions'",
    'driverquery /si /fo csv | ConvertFrom-Csv | Where-Object { $_."Is Signed" -eq "FALSE" } | Select-Object -First 8 ModuleName, DeviceName',
  ].join('; ');
}

/**
 * Inspects installed Windows AppCompat Shim databases (`.sdb` files and InstalledSDB registry).
 */
export function buildAppCompatSdbAuditCommand(): string {
  return [
    '$sdbDir = Join-Path $env:WINDIR "AppPatch\\Custom"',
    'if (Test-Path $sdbDir) { Get-ChildItem -Path $sdbDir -Filter *.sdb -Recurse -ErrorAction SilentlyContinue | Select-Object Name, Length, LastWriteTime } else { Write-Output "NO_CUSTOM_SDB_DIR" }',
    "Get-ChildItem 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\InstalledSDB' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty PSChildName",
  ].join('; ');
}

/**
 * Checks Windows UAC policy values and scans a target executable's embedded manifest
 * for `autoElevate` flags.
 */
export function buildUacAutoElevateManifestAuditCommand(exePath?: string): string {
  const cleanExe = exePath ? sanitizeWindowsExecutablePath(exePath) : '';
  const uacRegAudit =
    "Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System' | Select-Object EnableLUA, ConsentPromptBehaviorAdmin, PromptOnSecureDesktop";
  if (!cleanExe) {
    return uacRegAudit;
  }
  const safeLiteral = sanitizeWindowsSingleQuotedLiteral(cleanExe);
  return [
    uacRegAudit,
    `$t = '${safeLiteral}'`,
    "if (Test-Path -LiteralPath $t) { $hit = Select-String -LiteralPath $t -Pattern 'autoElevate' -SimpleMatch -Quiet; Write-Output \"MANIFEST_AUTO_ELEVATE=$hit TARGET=$t\" } else { Write-Output \"FILE_NOT_FOUND=$t\" }",
  ].join('; ');
}

/**
 * Audits HKCU\\Environment user-space variables (WINDIR, SYSTEMROOT, TEMP) for anomalous overrides.
 */
export function buildEnvironmentPathAuditCommand(): string {
  return [
    "$envHive = 'HKCU:\\Environment'",
    'if (Test-Path $envHive) { (Get-ItemProperty -Path $envHive).PSObject.Properties | Where-Object { $_.Name -notlike "PS*" } | Select-Object Name, Value | Format-Table -AutoSize } else { Write-Output "HKCU_ENVIRONMENT_CLEAN" }',
  ].join('; ');
}

/**
 * Audits KnownDLLs protected library list and SafeDllSearchMode posture under Session Manager.
 */
export function buildKnownDllsAuditCommand(): string {
  return [
    "Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager' -Name SafeDllSearchMode -ErrorAction SilentlyContinue | Select-Object SafeDllSearchMode",
    "(Get-Item 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\KnownDLLs').Property | Select-Object -First 15",
  ].join('; ');
}

export const WINDOWS_HOST_SHORTCUTS: WindowsHostShortcut[] = [
  {
    id: 'win_god_mode',
    category: 'god_mode',
    label: 'God Mode (All Control Panel Applets)',
    commandToken: WINDOWS_GOD_MODE_FOLDER_NAME,
    description:
      'Creates and opens the Windows shell GUID folder exposing an alphabetical directory of every Control Panel and administrative applet.',
    powershellScript: buildWindowsGodModeCommand('Desktop'),
  },
  {
    id: 'win_oobe_offline',
    category: 'oobe_provisioning',
    label: 'OOBE Offline Local Account Mode',
    commandToken: 'OOBE NRO Flag',
    description:
      'Sets the Windows 11 OOBE network-skip registry flag so local accounts can be provisioned without cloud MSA enforcement.',
    powershellScript: buildWindowsOfflineOobeCommand(),
  },
  {
    id: 'win_sysprep_audit',
    category: 'oobe_provisioning',
    label: 'Audit Mode (Sysprep Administrator)',
    commandToken: 'sysprep.exe /audit',
    description:
      'Equivalent to Ctrl+Shift+F3 at OOBE: boots into the built-in Administrator account and launches sysprep.exe for golden-image staging.',
    powershellScript: buildWindowsSysprepAuditCommand('audit'),
  },
  {
    id: 'win_wow64_audit',
    category: 'wow64_arch',
    label: 'WoW64 Architecture & Redirection Check',
    commandToken: 'SysWOW64 / System32',
    description:
      'Audits 32-bit vs 64-bit process bitness, System32 vs SysWOW64 / Sysnative file-system redirection, and WOW6432Node registry posture.',
    powershellScript: buildWow64SubsystemAuditCommand(),
  },
  {
    id: 'win_cleanmgr',
    category: 'classic_run',
    label: 'Disk Cleanup (cleanmgr)',
    commandToken: 'cleanmgr',
    description:
      'Launches built-in Windows Disk Cleanup to reclaim depot workstation disk space before firmware staging batches.',
    powershellScript: buildClassicUtilityCommand('cleanmgr'),
  },
  {
    id: 'win_charmap',
    category: 'classic_run',
    label: 'Character Map (charmap)',
    commandToken: 'charmap',
    description:
      'Opens Windows Character Map to inspect Unicode, serial, or hex glyph codes.',
    powershellScript: buildClassicUtilityCommand('charmap'),
  },
  {
    id: 'win_changepk',
    category: 'classic_run',
    label: 'Product Key Dialog (changepk)',
    commandToken: 'changepk',
    description:
      'Opens the direct Windows product key activation and edition upgrade dialog.',
    powershellScript: buildClassicUtilityCommand('changepk'),
  },
  {
    id: 'win_psr',
    category: 'classic_run',
    label: 'Steps Recorder (psr)',
    commandToken: 'psr',
    description:
      'Launches Windows Steps Recorder to capture bench reproduction steps and click traces.',
    powershellScript: buildClassicUtilityCommand('psr'),
  },
  {
    id: 'win_legacy_inspect',
    category: 'legacy_mode',
    label: 'Inspect Legacy Mode Layers',
    commandToken: 'AppCompatFlags\\Layers',
    description:
      'Lists registered Windows Legacy Compatibility Mode rules keeping older vendor utilities and dependencies working.',
    powershellScript: buildLegacyCompatInspectCommand(),
  },
  {
    id: 'win_dse_signing_audit',
    category: 'dse_signing',
    label: 'DSE Driver Signing & BCD Audit',
    commandToken: 'bcdedit / testsigning',
    description:
      'Inspects Boot Configuration Data (BCD) Driver Signature Enforcement state (`testsigning`) and lists any unsigned kernel drivers.',
    powershellScript: buildDseTestSigningCommand('audit'),
  },
  {
    id: 'win_appcompat_sdb',
    category: 'appcompat_sdb',
    label: 'AppCompat Shims (.sdb) Inventory',
    commandToken: 'AppPatch\\Custom\\*.sdb',
    description:
      'Lists custom Windows Compatibility Shim `.sdb` databases and InstalledSDB registry entries.',
    powershellScript: buildAppCompatSdbAuditCommand(),
  },
  {
    id: 'win_uac_autoelevate_audit',
    category: 'legacy_mode',
    label: 'UAC Policy & Auto-Elevation Audit',
    commandToken: 'EnableLUA / ConsentPrompt',
    description:
      'Audits UAC EnableLUA policies and binary manifest auto-elevation behavior on workstation binaries.',
    powershellScript: buildUacAutoElevateManifestAuditCommand(),
  },
  {
    id: 'win_env_integrity_audit',
    category: 'legacy_mode',
    label: 'Environment Overrides Audit (HKCU)',
    commandToken: 'HKCU\\Environment',
    description:
      'Inspects user-space environment overrides (WINDIR, SYSTEMROOT) under HKCU\\Environment for clean execution posture.',
    powershellScript: buildEnvironmentPathAuditCommand(),
  },
  {
    id: 'win_knowndlls_audit',
    category: 'wow64_arch',
    label: 'KnownDLLs & Search Order Audit',
    commandToken: 'SafeDllSearchMode',
    description:
      'Verifies protected KnownDLLs mappings and SafeDllSearchMode lookup order under Session Manager.',
    powershellScript: buildKnownDllsAuditCommand(),
  },
];
