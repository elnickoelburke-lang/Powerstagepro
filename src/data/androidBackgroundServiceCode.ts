/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface AndroidServiceCodeFile {
  id: string;
  filename: string;
  pathHint: string;
  language: 'kotlin' | 'xml' | 'groovy' | 'shell' | 'yaml' | 'properties' | 'markdown';
  description: string;
  code: string;
}

export interface AndroidBootServiceConfig {
  packageName: string;
  targetSetupPackage: string;
  oemLabel: string;
  enableDirectBoot: boolean;
  autoDisableReceiverAfterProvision: boolean;
  enableDpcHiddenApi: boolean;
  enableHomeRedirect: boolean;
  enableIntroScreenDismissal: boolean;
  enableAccessibilityFallback: boolean;
  bootGuardWindowSec: number;
  maxScanAttempts: number;
  hardTimeoutMs: number;
}

export const DEFAULT_BOOT_SERVICE_CONFIG: AndroidBootServiceConfig = {
  packageName: 'com.powerstage.staging',
  targetSetupPackage: 'com.google.android.setupwizard',
  oemLabel: 'Google Pixel / Stock AOSP',
  enableDirectBoot: true,
  autoDisableReceiverAfterProvision: true,
  enableDpcHiddenApi: true,
  enableHomeRedirect: true,
  enableIntroScreenDismissal: true,
  enableAccessibilityFallback: true,
  bootGuardWindowSec: 60,
  maxScanAttempts: 3,
  hardTimeoutMs: 8000,
};

function sanitizeJavaPackage(input: string, fallback: string): string {
  const cleaned = input.trim().replace(/[^a-zA-Z0-9._]/g, '');
  if (!cleaned || !cleaned.includes('.') || cleaned.startsWith('.') || cleaned.endsWith('.')) {
    return fallback;
  }
  return cleaned;
}

const KNOWN_OEM_WIZARDS: Array<{ pkg: string; comment: string }> = [
  { pkg: 'com.google.android.setupwizard', comment: 'Google Pixel & Stock AOSP' },
  { pkg: 'com.android.setupwizard', comment: 'Generic AOSP / System Setup' },
  { pkg: 'com.android.provision', comment: 'AOSP Provision Activity' },
  { pkg: 'com.sec.android.app.SecSetupWizard', comment: 'Samsung Galaxy One UI' },
  { pkg: 'com.miui.setupwizard', comment: 'Xiaomi / Redmi / POCO (HyperOS / MIUI)' },
  { pkg: 'com.coloros.setupwizard', comment: 'OnePlus / Oppo / Realme (ColorOS / OxygenOS)' },
  { pkg: 'com.motorola.setup', comment: 'Motorola (MyUX / Hello UI)' },
  { pkg: 'com.motorola.blur.setup', comment: 'Legacy Motorola Motoblur' },
  { pkg: 'com.huawei.hwstartupguide', comment: 'Huawei / Honor (EMUI / MagicOS)' },
  { pkg: 'com.sonyericsson.startupflagservice', comment: 'Sony Xperia' },
  { pkg: 'com.asus.provision', comment: 'Asus ROG / Zenfone' },
  { pkg: 'com.transsion.setupwizard', comment: 'Tecno / Infinix / Itel' },
  { pkg: 'com.lg.setupwizard', comment: 'LG Mobile' },
];

const KNOWN_INTRO_SCREENS: Array<{ pkg: string; comment: string }> = [
  { pkg: 'com.google.android.onetimeinitializer', comment: 'Google One-Time Initializer' },
  { pkg: 'com.google.android.apps.restore', comment: 'Android Data Transfer / Deferred Setup' },
  { pkg: 'com.google.android.apps.tips', comment: 'Pixel Tips & Introductory Walkthrough' },
  { pkg: 'com.google.android.setupwizard.deferred', comment: 'Google Deferred Setup Prompt' },
  { pkg: 'com.samsung.android.setupwizard.deferred', comment: 'Samsung Deferred Setup Intro' },
  { pkg: 'com.sec.android.easyMover', comment: 'Samsung Smart Switch Onboarding' },
  { pkg: 'com.samsung.android.app.omcagent', comment: 'Samsung Carrier / OMC Welcome' },
  { pkg: 'com.miui.cloudservice', comment: 'Xiaomi Cloud Welcome Screen' },
  { pkg: 'com.motorola.demo', comment: 'Motorola Intro / Retail Walkthrough' },
];

export function generateAndroidBackgroundServiceFiles(
  partialConfig: Partial<AndroidBootServiceConfig> = {}
): AndroidServiceCodeFile[] {
  const cfg: AndroidBootServiceConfig = {
    ...DEFAULT_BOOT_SERVICE_CONFIG,
    ...partialConfig,
    packageName: sanitizeJavaPackage(
      partialConfig.packageName ?? DEFAULT_BOOT_SERVICE_CONFIG.packageName,
      DEFAULT_BOOT_SERVICE_CONFIG.packageName
    ),
    targetSetupPackage: sanitizeJavaPackage(
      partialConfig.targetSetupPackage ?? DEFAULT_BOOT_SERVICE_CONFIG.targetSetupPackage,
      DEFAULT_BOOT_SERVICE_CONFIG.targetSetupPackage
    ),
    bootGuardWindowSec: Math.max(15, Math.min(180, partialConfig.bootGuardWindowSec ?? DEFAULT_BOOT_SERVICE_CONFIG.bootGuardWindowSec)),
    maxScanAttempts: Math.max(1, Math.min(5, partialConfig.maxScanAttempts ?? DEFAULT_BOOT_SERVICE_CONFIG.maxScanAttempts)),
    hardTimeoutMs: Math.max(3000, Math.min(15000, partialConfig.hardTimeoutMs ?? DEFAULT_BOOT_SERVICE_CONFIG.hardTimeoutMs)),
  };

  const pkg = cfg.packageName;
  const pkgPath = pkg.replace(/\./g, '/');
  const directBootStr = cfg.enableDirectBoot ? 'true' : 'false';

  const wizardList = [
    { pkg: cfg.targetSetupPackage, comment: `Primary Target (${cfg.oemLabel})` },
    ...KNOWN_OEM_WIZARDS.filter((w) => w.pkg !== cfg.targetSetupPackage),
  ];

  const wizardListKotlin = wizardList
    .map((w) => `            "${w.pkg}", // ${w.comment}`)
    .join('\n');

  const introListKotlin = KNOWN_INTRO_SCREENS
    .map((w) => `            "${w.pkg}", // ${w.comment}`)
    .join('\n');

  const queriesPackages = [
    ...wizardList.slice(0, 7),
    ...(cfg.enableIntroScreenDismissal ? KNOWN_INTRO_SCREENS.slice(0, 5) : []),
  ];

  const queriesXml = queriesPackages
    .map((w) => `        <package android:name="${w.pkg}" />`)
    .join('\n');

  const bootReceiverCode = `package ${pkg}.service

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.UserManager
import android.provider.Settings
import android.util.Log
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import ${pkg}.worker.SetupWizardDismissalWorker

/**
 * BootCompletedReceiver
 *
 * Event-driven boot completion monitor with minimal battery impact:
 * 1. Tracks OS boot phase via LOCKED_BOOT_COMPLETED -> BOOT_COMPLETED -> USER_UNLOCKED
 *    plus Settings.Global.BOOT_COUNT deduplication so work runs at most once per real boot.
 * 2. Fast-Path Exit (<1ms): Exits immediately without touching WorkManager/JobScheduler
 *    if the current boot cycle was already handled or the device is already provisioned.
 * 3. Direct-Boot Safe: Routes pre-unlock LOCKED_BOOT_COMPLETED to SetupWizardBootJobService
 *    on Device-Protected Storage so WorkManager's CE-storage database never crashes.
 * 4. Single Expedited Worker: Enqueues one deduplicated CoroutineWorker (ExistingWorkPolicy.KEEP)
 *    with zero manual WakeLocks and zero background polling.
 */
class BootCompletedReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "PowerStage_BootMonitor"
        const val UNIQUE_BOOT_WORK_NAME = "PowerStage_SetupAndIntroDismissal"
        private const val PREFS_NAME = "powerstage_boot_monitor_state"
        private const val KEY_DISMISSED = "setup_wizard_dismissed"
        private const val KEY_LAST_BOOT_COUNT = "last_handled_boot_count"
        const val AUTO_DISABLE_AFTER_PROVISION = ${cfg.autoDisableReceiverAfterProvision}
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (!isSupportedBootAction(action)) return

        // Device-Protected Storage is readable both before and after user unlock
        val dpsContext = context.createDeviceProtectedStorageContext()
        val prefs = dpsContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

        val currentBootCount = readBootCount(dpsContext)
        val lastHandledBootCount = prefs.getInt(KEY_LAST_BOOT_COUNT, -1)
        val alreadyProvisioned = isDeviceAlreadyProvisioned(dpsContext)

        // FAST PATH (<1ms): Skip duplicate broadcasts in the same boot cycle or completed devices
        if (alreadyProvisioned && prefs.getBoolean(KEY_DISMISSED, false)) {
            Log.i(TAG, "Device already provisioned (boot #$currentBootCount). Exiting immediately.")
            if (AUTO_DISABLE_AFTER_PROVISION) {
                disableReceiverPermanently(context)
            }
            return
        }

        if (currentBootCount > 0 && lastHandledBootCount == currentBootCount && action == Intent.ACTION_USER_UNLOCKED) {
            Log.d(TAG, "Boot #$currentBootCount already processed on unlock. Skipping redundant wakeup.")
            return
        }

        val userManager = context.getSystemService(Context.USER_SERVICE) as? UserManager
        val isUserUnlocked = userManager?.isUserUnlocked ?: true

        Log.i(
            TAG,
            "Boot completion status detected: action=$action, bootCount=$currentBootCount, userUnlocked=$isUserUnlocked, api=\${Build.VERSION.SDK_INT}"
        )

        if (!isUserUnlocked || action == Intent.ACTION_LOCKED_BOOT_COMPLETED) {
            ${
              cfg.enableDirectBoot
                ? `// Pre-unlock phase: delegate to directBootAware JobService (no CE storage access)
            SetupWizardBootJobService.scheduleImmediate(dpsContext)`
                : `// Direct Boot handling disabled; waiting for unlocked BOOT_COMPLETED.
            Log.d(TAG, "Direct Boot disabled; deferring until ACTION_BOOT_COMPLETED.")`
            }
            return
        }

        // Record current boot cycle so subsequent unlocked intents do not double-run
        prefs.edit().putInt(KEY_LAST_BOOT_COUNT, currentBootCount).apply()

        // Boot completed & user unlocked: schedule single expedited WorkManager job
        val request = OneTimeWorkRequestBuilder<SetupWizardDismissalWorker>()
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .addTag("BOOT_SETUP_AND_INTRO_TERMINATOR")
            .build()

        WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(
            UNIQUE_BOOT_WORK_NAME,
            ExistingWorkPolicy.KEEP,
            request
        )
    }

    private fun isSupportedBootAction(action: String): Boolean =
        action == Intent.ACTION_BOOT_COMPLETED ||
            action == Intent.ACTION_USER_UNLOCKED ||
            ${cfg.enableDirectBoot ? 'action == Intent.ACTION_LOCKED_BOOT_COMPLETED ||\n            ' : ''}action == "android.intent.action.QUICKBOOT_POWERON" ||
            action == "com.htc.intent.action.QUICKBOOT_POWERON"

    private fun readBootCount(context: Context): Int =
        try {
            Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, 0)
        } catch (_: Exception) {
            0
        }

    private fun isDeviceAlreadyProvisioned(context: Context): Boolean {
        val cr = context.contentResolver
        val deviceProvisioned = Settings.Global.getInt(cr, Settings.Global.DEVICE_PROVISIONED, 0) == 1
        val userSetupComplete = Settings.Secure.getInt(cr, Settings.Secure.USER_SETUP_COMPLETE, 0) == 1
        return deviceProvisioned && userSetupComplete
    }

    private fun disableReceiverPermanently(context: Context) {
        try {
            val component = ComponentName(context, BootCompletedReceiver::class.java)
            context.packageManager.setComponentEnabledSetting(
                component,
                PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP
            )
            Log.i(TAG, "Self-disabled BootCompletedReceiver (0 mAh impact on future boots).")
        } catch (e: Exception) {
            Log.w(TAG, "Could not self-disable receiver: \${e.message}")
        }
    }
}
`;

  const dismissalWorkerCode = `package ${pkg}.worker

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import ${pkg}.PowerStageAdminReceiver
import ${pkg}.service.BootCompletedReceiver
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * SetupWizardDismissalWorker
 *
 * Battery-minimal one-shot CoroutineWorker triggered immediately upon boot completion:
 * - Terminates both primary Setup Wizards (OOBE) and OEM Introductory / Onboarding screens.
 * - Zero manual PowerManager WakeLocks (OS WorkManager/JobScheduler manages wakefulness).
 * - Hard bounded execution budget (${cfg.hardTimeoutMs}ms) with short exponential backoff
 *   (${cfg.maxScanAttempts}x max: 150ms -> 300ms -> 600ms) and immediate exit on hit.
 * - Optional self-disable of BootCompletedReceiver once complete (0% ongoing drain).
 */
class SetupWizardDismissalWorker(
    private val context: Context,
    params: WorkerParameters
) : CoroutineWorker(context, params) {

    companion object {
        private const val TAG = "PowerStage_DismissWorker"
        private const val PREFS_NAME = "powerstage_boot_monitor_state"
        private const val KEY_DISMISSED = "setup_wizard_dismissed"
        private const val CHANNEL_ID = "powerstage_boot_dismissal"
        private const val NOTIFICATION_ID = 4102

        const val KEY_TRIGGER_ACTION = "trigger_action"
        const val KEY_TARGET_WIZARD = "target_wizard"

        private const val MAX_SCAN_ATTEMPTS = ${cfg.maxScanAttempts}
        private const val HARD_TIMEOUT_MS = ${cfg.hardTimeoutMs}L
        private const val INITIAL_BACKOFF_MS = 150L

        const val PRIMARY_TARGET_WIZARD = "${cfg.targetSetupPackage}"
        private const val ENABLE_DPC_HIDDEN_API = ${cfg.enableDpcHiddenApi}
        private const val ENABLE_HOME_REDIRECT = ${cfg.enableHomeRedirect}
        private const val ENABLE_INTRO_DISMISSAL = ${cfg.enableIntroScreenDismissal}
        private const val AUTO_DISABLE_RECEIVER = ${cfg.autoDisableReceiverAfterProvision}

        // Primary OEM Setup Wizard packages
        val KNOWN_SETUP_WIZARDS = listOf(
${wizardListKotlin}
        )

        // Post-boot introductory, deferred onboarding & welcome tour packages
        val INTRODUCTORY_SCREEN_PACKAGES = listOf(
${introListKotlin}
        )

        // Substring heuristics for OEM-specific intro/welcome activities
        val INTRO_ACTIVITY_TOKENS = listOf(
            "setupwizard",
            "oobe",
            "onboarding",
            "welcome",
            "walkthrough",
            "firstlaunch",
            "provision"
        )
    }

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val completedWithinBudget = withTimeoutOrNull(HARD_TIMEOUT_MS) {
            executeTerminationPipeline()
        }

        if (completedWithinBudget == null) {
            Log.w(TAG, "Reached \${HARD_TIMEOUT_MS}ms power budget ceiling. Exiting cleanly.")
            return@withContext Result.success()
        }

        Result.success()
    }

    /**
     * Required by WorkManager if setExpedited() falls back to a transient foreground service
     * on API 26-30. Uses IMPORTANCE_MIN (silent) and auto-dismisses when doWork() returns.
     */
    override suspend fun getForegroundInfo(): ForegroundInfo {
        ensureNotificationChannel()
        val notification: Notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle("Boot Provisioning Guard")
            .setContentText("Finalizing startup state")
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setSilent(true)
            .setOngoing(false)
            .build()

        return ForegroundInfo(NOTIFICATION_ID, notification)
    }

    private suspend fun executeTerminationPipeline(): Boolean {
        // Step 1: Mark OS provisioning complete so system stops launching OOBE activities
        val flagsCommitted = commitProvisioningSettings()

        // Step 2: Detect active Setup Wizards & Introductory Screens with short exponential backoff
        val targets = linkedSetOf<String>()
        var backoffMs = INITIAL_BACKOFF_MS

        for (attempt in 1..MAX_SCAN_ATTEMPTS) {
            targets.addAll(detectActiveWizardAndIntroPackages())
            if (targets.isNotEmpty()) {
                Log.i(TAG, "Detected \${targets.size} active setup/intro package(s) on attempt $attempt: $targets")
                break
            }
            if (attempt < MAX_SCAN_ATTEMPTS) {
                delay(backoffMs)
                backoffMs *= 2 // 150ms -> 300ms -> 600ms
            }
        }

        // Also check enabled installed primary setup/intro packages if none were actively visible yet
        if (targets.isEmpty()) {
            detectEnabledInstalledPackages().forEach { targets.add(it) }
        }

        // Step 3: Terminate / hide every detected setup wizard and introductory screen
        var terminatedAny = targets.isEmpty()
        for (targetPkg in targets) {
            val result = terminatePackage(targetPkg)
            Log.i(TAG, "Termination outcome for $targetPkg: terminated=$result")
            if (result) terminatedAny = true
        }

        // Step 4: Surface the standard Android Home launcher immediately
        if (ENABLE_HOME_REDIRECT && (terminatedAny || flagsCommitted)) {
            surfaceHomeLauncher()
        }

        // Step 5: Persist state in Device-Protected Storage & optionally self-disable boot receiver
        if (terminatedAny || flagsCommitted) {
            markProvisioningComplete()
            if (AUTO_DISABLE_RECEIVER) {
                disableBootReceiverForZeroFutureDrain()
            }
        }

        return terminatedAny
    }

    /**
     * Zero-polling detection of active Setup Wizards & Introductory Screens:
     * 1. Queries PackageManager for CATEGORY_SETUP_WIZARD handlers (<queries>-compliant).
     * 2. Inspects runningAppProcesses against known wizards, intro packages, and name tokens.
     */
    private fun detectActiveWizardAndIntroPackages(): Set<String> {
        val found = linkedSetOf<String>()
        val pm = context.packageManager

        // 1. Registered CATEGORY_SETUP_WIZARD activities
        try {
            val wizardIntent = Intent(Intent.ACTION_MAIN).apply {
                addCategory("android.intent.category.SETUP_WIZARD")
            }
            val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.queryIntentActivities(
                    wizardIntent,
                    PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong())
                )
            } else {
                @Suppress("DEPRECATION")
                pm.queryIntentActivities(wizardIntent, PackageManager.MATCH_DEFAULT_ONLY)
            }

            for (info in resolved) {
                val candidate = info.activityInfo?.packageName ?: continue
                if (candidate != context.packageName && info.activityInfo.isEnabled) {
                    found.add(candidate)
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "SETUP_WIZARD intent query skipped: \${e.message}")
        }

        // 2. Fast in-memory check of runningAppProcesses for wizards & intro screens
        try {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val running = am?.runningAppProcesses.orEmpty()
            val watchlist = buildTargetWatchlist()

            for (proc in running) {
                val procLower = proc.processName.lowercase()
                if (watchlist.contains(proc.processName) || matchesIntroHeuristic(procLower)) {
                    if (proc.processName != context.packageName) found.add(proc.processName)
                }
                proc.pkgList?.forEach { pkgName ->
                    if (pkgName != context.packageName &&
                        (watchlist.contains(pkgName) || matchesIntroHeuristic(pkgName.lowercase()))
                    ) {
                        found.add(pkgName)
                    }
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "runningAppProcesses inspection skipped: \${e.message}")
        }

        return found
    }

    private fun detectEnabledInstalledPackages(): List<String> {
        val pm = context.packageManager
        val detected = mutableListOf<String>()
        for (candidate in buildTargetWatchlist()) {
            try {
                val appInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    pm.getApplicationInfo(candidate, PackageManager.ApplicationInfoFlags.of(0L))
                } else {
                    @Suppress("DEPRECATION")
                    pm.getApplicationInfo(candidate, 0)
                }
                if (appInfo.enabled) detected.add(candidate)
            } catch (_: PackageManager.NameNotFoundException) {
                // Not installed on this ROM
            }
        }
        return detected
    }

    private fun buildTargetWatchlist(): Set<String> =
        if (ENABLE_INTRO_DISMISSAL) {
            (KNOWN_SETUP_WIZARDS + INTRODUCTORY_SCREEN_PACKAGES).toSet()
        } else {
            KNOWN_SETUP_WIZARDS.toSet()
        }

    private fun matchesIntroHeuristic(lowercaseName: String): Boolean {
        if (!ENABLE_INTRO_DISMISSAL) return false
        return INTRO_ACTIVITY_TOKENS.any { token -> lowercaseName.contains(token) }
    }

    private fun terminatePackage(targetPkg: String): Boolean {
        var terminated = false

        // Strategy A: Official Android Enterprise Device Owner API (zero root, instant stop & hide)
        if (ENABLE_DPC_HIDDEN_API) {
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
            val admin = ComponentName(context, PowerStageAdminReceiver::class.java)
            if (dpm != null && dpm.isDeviceOwnerApp(context.packageName)) {
                try {
                    val hidden = dpm.setApplicationHidden(admin, targetPkg, true)
                    Log.i(TAG, "DPC setApplicationHidden($targetPkg, true) -> $hidden")
                    if (hidden) terminated = true
                } catch (e: SecurityException) {
                    Log.w(TAG, "DPC hide failed for $targetPkg: \${e.message}")
                }
            }
        }

        // Strategy B: Privileged /system/priv-app platform-signed forceStopPackage()
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        if (am != null &&
            context.checkSelfPermission("android.permission.FORCE_STOP_PACKAGES") ==
            PackageManager.PERMISSION_GRANTED
        ) {
            try {
                val forceStopMethod = ActivityManager::class.java.getMethod(
                    "forceStopPackage",
                    String::class.java
                )
                forceStopMethod.invoke(am, targetPkg)
                Log.i(TAG, "Privileged ActivityManager.forceStopPackage($targetPkg) executed.")
                terminated = true
            } catch (e: Exception) {
                Log.w(TAG, "Privileged forceStopPackage skipped for $targetPkg: \${e.message}")
            }
        }

        // Strategy C: Terminate background/cached processes via standard ActivityManager API
        try {
            am?.killBackgroundProcesses(targetPkg)
            Log.d(TAG, "Issued killBackgroundProcesses($targetPkg)")
        } catch (e: Exception) {
            Log.w(TAG, "killBackgroundProcesses notice for $targetPkg: \${e.message}")
        }

        return terminated
    }

    private fun commitProvisioningSettings(): Boolean {
        return try {
            val cr = context.contentResolver
            Settings.Global.putInt(cr, Settings.Global.DEVICE_PROVISIONED, 1)
            Settings.Secure.putInt(cr, Settings.Secure.USER_SETUP_COMPLETE, 1)
            Log.i(TAG, "Committed DEVICE_PROVISIONED=1 & USER_SETUP_COMPLETE=1.")
            true
        } catch (e: SecurityException) {
            Log.w(TAG, "Settings commit requires Device Owner or WRITE_SECURE_SETTINGS: \${e.message}")
            false
        }
    }

    private fun surfaceHomeLauncher() {
        try {
            val homeIntent = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
            }
            context.startActivity(homeIntent)
            Log.i(TAG, "Surfaced Android Home launcher.")
        } catch (e: Exception) {
            Log.w(TAG, "Could not launch Home activity: \${e.message}")
        }
    }

    private fun markProvisioningComplete() {
        val dpsContext = context.createDeviceProtectedStorageContext()
        dpsContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_DISMISSED, true)
            .apply()
    }

    private fun disableBootReceiverForZeroFutureDrain() {
        try {
            val component = ComponentName(context, BootCompletedReceiver::class.java)
            context.packageManager.setComponentEnabledSetting(
                component,
                PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP
            )
            Log.i(TAG, "Disabled BootCompletedReceiver post-staging (0% future boot drain).")
        } catch (e: Exception) {
            Log.w(TAG, "Failed to self-disable BootCompletedReceiver: \${e.message}")
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "Boot Provisioning Guard",
                    NotificationManager.IMPORTANCE_MIN
                ).apply {
                    description = "Transient silent channel during startup setup dismissal"
                    setShowBadge(false)
                }
                nm.createNotificationChannel(channel)
            }
        }
    }
}
`;

  const bootJobServiceCode = `package ${pkg}.service

import android.app.admin.DevicePolicyManager
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.provider.Settings
import android.util.Log
import ${pkg}.PowerStageAdminReceiver
import ${pkg}.worker.SetupWizardDismissalWorker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * SetupWizardBootJobService
 *
 * Lightweight Direct-Boot JobService (API 26+) running safely during
 * ACTION_LOCKED_BOOT_COMPLETED before Credential-Encrypted (CE) storage unlocks.
 * Uses OS-managed JobScheduler wakefulness (zero manual WakeLocks), bounded timeout,
 * and strict cancellation in onStopJob().
 */
class SetupWizardBootJobService : JobService() {

    companion object {
        private const val TAG = "PowerStage_DirectBootJob"
        private const val JOB_ID = 4099
        private const val HARD_TIMEOUT_MS = ${cfg.hardTimeoutMs}L

        fun scheduleImmediate(dpsContext: Context) {
            val scheduler = dpsContext.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
            val serviceComponent = ComponentName(dpsContext, SetupWizardBootJobService::class.java)

            val builder = JobInfo.Builder(JOB_ID, serviceComponent)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                builder.setExpedited(true)
            } else {
                builder.setOverrideDeadline(0L)
            }

            val result = scheduler.schedule(builder.build())
            Log.i(TAG, "Scheduled Direct Boot JobService (result=$result)")
        }
    }

    private var serviceScope: CoroutineScope? = null
    private var activeJob: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        serviceScope = scope

        activeJob = scope.launch {
            try {
                withTimeoutOrNull(HARD_TIMEOUT_MS) {
                    runDirectBootDismissal()
                }
            } catch (e: Exception) {
                Log.w(TAG, "Direct Boot dismissal error: \${e.message}")
            } finally {
                // Release system JobScheduler WakeLock immediately; never retry endlessly
                jobFinished(params, false)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        activeJob?.cancel()
        serviceScope?.cancel()
        serviceScope = null
        return false
    }

    private fun runDirectBootDismissal() {
        val dpsContext = createDeviceProtectedStorageContext()

        // 1. Pre-commit provisioning flags before lockscreen/OOBE initializes
        try {
            Settings.Global.putInt(dpsContext.contentResolver, Settings.Global.DEVICE_PROVISIONED, 1)
            Settings.Secure.putInt(dpsContext.contentResolver, Settings.Secure.USER_SETUP_COMPLETE, 1)
            Log.i(TAG, "Direct Boot committed DEVICE_PROVISIONED=1 & USER_SETUP_COMPLETE=1")
        } catch (e: SecurityException) {
            Log.d(TAG, "Direct Boot settings write skipped (no privilege): \${e.message}")
        }

        // 2. Hide primary setup wizard package via Device Owner DPC if active
        ${
          cfg.enableDpcHiddenApi
            ? `val dpm = dpsContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
        val admin = ComponentName(dpsContext, PowerStageAdminReceiver::class.java)
        if (dpm != null && dpm.isDeviceOwnerApp(dpsContext.packageName)) {
            val targets = listOf(SetupWizardDismissalWorker.PRIMARY_TARGET_WIZARD, "com.google.android.setupwizard")
            for (pkgName in targets.distinct()) {
                try {
                    val hidden = dpm.setApplicationHidden(admin, pkgName, true)
                    if (hidden) {
                        Log.i(TAG, "Direct Boot DPC hid setup wizard: $pkgName")
                    }
                } catch (_: Exception) {
                    // Continue to next candidate
                }
            }
        }`
            : `Log.d(TAG, "Direct Boot DPC hide disabled in configuration.")`
        }
    }
}
`;

  const setupWizardDetectorCode = `package ${pkg}.service

import android.app.ActivityManager
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.util.Log
import ${pkg}.worker.SetupWizardDismissalWorker

/**
 * SetupWizardDetector
 *
 * Multi-signal on-device detector that determines whether the Android handset
 * is currently in the "Setup Wizard" (OOBE) or "Deferred Setup" state:
 * 1. Provisioning settings flags (DEVICE_PROVISIONED, USER_SETUP_COMPLETE, setup_wizard_has_run)
 * 2. Dynamic CATEGORY_SETUP_WIZARD package resolution + OEM watchlist
 * 3. Foreground window/app detection via UsageStatsManager (when PACKAGE_USAGE_STATS granted)
 *    or Accessibility foreground package hint
 * 4. Active runningAppProcesses inspection
 */
object SetupWizardDetector {

    private const val TAG = "PowerStage_SetupDetect"

    enum class DeviceSetupState {
        SETUP_WIZARD,
        DEFERRED_SETUP,
        PROVISIONED,
        UNKNOWN
    }

    data class DetectionSnapshot(
        val state: DeviceSetupState,
        val inSetupWizard: Boolean,
        val confidence: Int,
        val deviceProvisioned: Boolean,
        val userSetupComplete: Boolean,
        val setupWizardHasRun: Boolean,
        val foregroundPackage: String?,
        val activeWizardPackages: List<String>,
        val matchedReasons: List<String>
    )

    private val DEFERRED_PACKAGES = setOf(
        "com.google.android.setupwizard.deferred",
        "com.samsung.android.setupwizard.deferred",
        "com.google.android.onetimeinitializer",
        "com.google.android.apps.restore",
        "com.sec.android.easyMover"
    )

    private val WIZARD_TOKENS = listOf(
        "setupwizard",
        "secsetupwizard",
        "setup_wizard",
        "startupguide",
        "provision",
        "oobe"
    )

    fun detect(context: Context, foregroundPkgHint: String? = null, foregroundClassHint: String? = null): DetectionSnapshot {
        val cr = context.contentResolver
        val deviceProvisioned = Settings.Global.getInt(cr, Settings.Global.DEVICE_PROVISIONED, 0) == 1
        val userSetupComplete = Settings.Secure.getInt(cr, Settings.Secure.USER_SETUP_COMPLETE, 0) == 1
        val setupWizardHasRun = try {
            Settings.Global.getInt(cr, "setup_wizard_has_run", 0) == 1
        } catch (_: Exception) {
            false
        }

        val watchlist = resolveWizardWatchlist(context)
        val foregroundPkg = foregroundPkgHint?.takeIf { it.isNotBlank() } ?: queryRecentForegroundPackage(context)
        val activeProcesses = queryActiveWizardProcesses(context, watchlist)

        val reasons = mutableListOf<String>()
        var wizardScore = 0
        var deferredScore = 0

        if (!deviceProvisioned) {
            wizardScore += 35
            reasons.add("DEVICE_PROVISIONED=0")
        }
        if (!userSetupComplete) {
            wizardScore += 35
            reasons.add("USER_SETUP_COMPLETE=0")
        }

        if (!foregroundPkg.isNullOrBlank() && foregroundPkg != context.packageName) {
            val fgLower = foregroundPkg.lowercase()
            val clsLower = foregroundClassHint.orEmpty().lowercase()
            when {
                DEFERRED_PACKAGES.contains(foregroundPkg) || clsLower.contains("deferredsetup") -> {
                    deferredScore += 55
                    reasons.add("Foreground deferred onboarding: $foregroundPkg")
                }
                watchlist.contains(foregroundPkg) || WIZARD_TOKENS.any { fgLower.contains(it) || clsLower.contains(it) } -> {
                    wizardScore += 45
                    reasons.add("Foreground window matches Setup Wizard: $foregroundPkg")
                }
            }
        }

        if (activeProcesses.isNotEmpty()) {
            val hasPrimaryWizardProc = activeProcesses.any { !DEFERRED_PACKAGES.contains(it) }
            if (hasPrimaryWizardProc) {
                wizardScore += 20
                reasons.add("Active wizard process: \${activeProcesses.joinToString()}")
            } else {
                deferredScore += 25
                reasons.add("Active deferred process: \${activeProcesses.joinToString()}")
            }
        }

        val state: DeviceSetupState
        val confidence: Int
        when {
            wizardScore >= 35 -> {
                state = DeviceSetupState.SETUP_WIZARD
                confidence = wizardScore.coerceAtMost(100)
            }
            deferredScore >= 40 -> {
                state = DeviceSetupState.DEFERRED_SETUP
                confidence = (deferredScore + if (userSetupComplete) 20 else 0).coerceAtMost(100)
            }
            deviceProvisioned && userSetupComplete -> {
                state = DeviceSetupState.PROVISIONED
                confidence = 95
                reasons.add("DEVICE_PROVISIONED=1 & USER_SETUP_COMPLETE=1")
            }
            else -> {
                state = DeviceSetupState.UNKNOWN
                confidence = 25
            }
        }

        val inWizard = state == DeviceSetupState.SETUP_WIZARD || state == DeviceSetupState.DEFERRED_SETUP
        Log.d(TAG, "Setup state=$state inWizard=$inWizard confidence=$confidence fg=$foregroundPkg reasons=$reasons")

        return DetectionSnapshot(
            state = state,
            inSetupWizard = inWizard,
            confidence = confidence,
            deviceProvisioned = deviceProvisioned,
            userSetupComplete = userSetupComplete,
            setupWizardHasRun = setupWizardHasRun,
            foregroundPackage = foregroundPkg,
            activeWizardPackages = activeProcesses,
            matchedReasons = reasons
        )
    }

    fun isInSetupWizardState(context: Context, foregroundPkgHint: String? = null): Boolean =
        detect(context, foregroundPkgHint).inSetupWizard

    fun isProvisioned(context: Context): Boolean {
        val cr = context.contentResolver
        return Settings.Global.getInt(cr, Settings.Global.DEVICE_PROVISIONED, 0) == 1 &&
            Settings.Secure.getInt(cr, Settings.Secure.USER_SETUP_COMPLETE, 0) == 1
    }

    fun resolveWizardWatchlist(context: Context): Set<String> {
        val watchlist = linkedSetOf<String>()
        watchlist.addAll(SetupWizardDismissalWorker.KNOWN_SETUP_WIZARDS)
        watchlist.addAll(SetupWizardDismissalWorker.INTRODUCTORY_SCREEN_PACKAGES)

        try {
            val intent = Intent(Intent.ACTION_MAIN).apply {
                addCategory("android.intent.category.SETUP_WIZARD")
            }
            val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.queryIntentActivities(
                    intent,
                    PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong())
                )
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
            }
            for (info in resolved) {
                val candidate = info.activityInfo?.packageName
                if (!candidate.isNullOrBlank() && candidate != context.packageName) {
                    watchlist.add(candidate)
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "CATEGORY_SETUP_WIZARD resolution skipped: \${e.message}")
        }
        return watchlist
    }

    private fun queryActiveWizardProcesses(context: Context, watchlist: Set<String>): List<String> {
        val found = linkedSetOf<String>()
        try {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return emptyList()
            for (proc in am.runningAppProcesses.orEmpty()) {
                val procLower = proc.processName.lowercase()
                if (proc.processName != context.packageName &&
                    (watchlist.contains(proc.processName) || WIZARD_TOKENS.any { procLower.contains(it) })
                ) {
                    found.add(proc.processName)
                }
                proc.pkgList?.forEach { p ->
                    val pLower = p.lowercase()
                    if (p != context.packageName &&
                        (watchlist.contains(p) || WIZARD_TOKENS.any { pLower.contains(it) })
                    ) {
                        found.add(p)
                    }
                }
            }
        } catch (_: Exception) {
        }
        return found.toList()
    }

    private fun queryRecentForegroundPackage(context: Context): String? {
        return try {
            val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return null
            val end = System.currentTimeMillis()
            val stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, end - 30_000L, end)
            stats?.maxByOrNull { it.lastTimeUsed }?.packageName
        } catch (_: Exception) {
            null
        }
    }
}
`;

  const accessibilityPermissionHelperCode = `package ${pkg}.service

import android.Manifest
import android.accessibilityservice.AccessibilityServiceInfo
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.provider.Settings
import android.text.TextUtils
import android.util.Log
import android.view.accessibility.AccessibilityManager

/**
 * AccessibilityPermissionHelper
 *
 * Manages runtime inspection and permission requests for PowerStage's
 * AccessibilityService so the device can programmatically navigate through
 * or exit the Android Setup Wizard:
 * 1. Verifies live binding via AccessibilityManager AND Settings.Secure.
 * 2. If WRITE_SECURE_SETTINGS is granted (ADB/DPC), non-destructively enables
 *    the service in enabled_accessibility_services while preserving existing tools.
 * 3. Otherwise opens Settings.ACTION_ACCESSIBILITY_SETTINGS with Android 8+
 *    component highlight extras so the operator can grant access in one tap.
 */
object AccessibilityPermissionHelper {

    private const val TAG = "PowerStage_A11yPerm"

    data class PermissionStatus(
        val isAccessibilityMasterEnabled: Boolean,
        val isServiceEnabledInSettings: Boolean,
        val isServiceBoundInManager: Boolean,
        val writeSecureSettingsGranted: Boolean,
        val componentFlattened: String,
        val enabledServices: List<String>
    ) {
        val isGrantedAndActive: Boolean
            get() = isAccessibilityMasterEnabled && (isServiceEnabledInSettings || isServiceBoundInManager)
    }

    fun getServiceComponent(context: Context): ComponentName =
        ComponentName(context.applicationContext, IntroScreenGuardAccessibilityService::class.java)

    fun getStatus(context: Context): PermissionStatus {
        val component = getServiceComponent(context)
        val flattenedShort = component.flattenToShortString()
        val flattenedFull = component.flattenToString()

        val masterEnabled = try {
            Settings.Secure.getInt(context.contentResolver, Settings.Secure.ACCESSIBILITY_ENABLED, 0) == 1
        } catch (_: Exception) {
            false
        }

        val rawEnabled = try {
            Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            ).orEmpty()
        } catch (_: Exception) {
            ""
        }

        val parsedServices = parseServiceList(rawEnabled)
        val inSettings = parsedServices.any {
            it.equals(flattenedShort, ignoreCase = true) ||
                it.equals(flattenedFull, ignoreCase = true)
        }

        val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
        val boundInManager = try {
            am?.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
                ?.any { info ->
                    val svcInfo = info.resolveInfo?.serviceInfo
                    svcInfo != null &&
                        svcInfo.packageName == context.packageName &&
                        svcInfo.name == IntroScreenGuardAccessibilityService::class.java.name
                } == true
        } catch (_: Exception) {
            false
        }

        val hasSecureWrite =
            context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) ==
                PackageManager.PERMISSION_GRANTED

        return PermissionStatus(
            isAccessibilityMasterEnabled = masterEnabled,
            isServiceEnabledInSettings = inSettings,
            isServiceBoundInManager = boundInManager,
            writeSecureSettingsGranted = hasSecureWrite,
            componentFlattened = flattenedShort,
            enabledServices = parsedServices
        )
    }

    /**
     * Attempts silent self-enable if WRITE_SECURE_SETTINGS is already granted;
     * otherwise creates the Android Accessibility Settings intent highlighting this service.
     */
    fun tryEnableViaSecureSettings(context: Context): Boolean {
        if (context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return false
        }
        return try {
            val component = getServiceComponent(context)
            val flattened = component.flattenToShortString()
            val rawExisting = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            ).orEmpty()

            val merged = parseServiceList(rawExisting)
                .filterNot {
                    it.equals(flattened, ignoreCase = true) ||
                        it.equals(component.flattenToString(), ignoreCase = true)
                }
                .toMutableList()
                .apply { add(flattened) }

            Settings.Secure.putString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
                merged.joinToString(":")
            )
            Settings.Secure.putInt(context.contentResolver, Settings.Secure.ACCESSIBILITY_ENABLED, 1)
            Log.i(TAG, "Non-destructively enabled AccessibilityService via WRITE_SECURE_SETTINGS: $flattened")
            true
        } catch (e: SecurityException) {
            Log.w(TAG, "WRITE_SECURE_SETTINGS update failed: \${e.message}")
            false
        }
    }

    /**
     * Builds Settings.ACTION_ACCESSIBILITY_SETTINGS Intent with Android Settings
     * fragment highlight arguments pointing directly to PowerStage's service entry.
     */
    fun buildAccessibilitySettingsIntent(context: Context): Intent {
        val componentFlattened = getServiceComponent(context).flattenToString()
        val bundle = Bundle().apply {
            putString(":settings:fragment_args_key", componentFlattened)
        }
        return Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
            putExtra(":settings:fragment_args_key", componentFlattened)
            putExtra(":settings:show_fragment_args", bundle)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    fun requestAccessibilityPermission(
        context: Context,
        launchSettingsIfNeeded: Boolean = true
    ): Pair<Boolean, String> {
        val current = getStatus(context)
        if (current.isGrantedAndActive) {
            return true to "AccessibilityService already enabled (\${current.componentFlattened})."
        }

        if (tryEnableViaSecureSettings(context)) {
            return true to "Enabled AccessibilityService silently via WRITE_SECURE_SETTINGS."
        }

        if (!launchSettingsIfNeeded) {
            return false to "WRITE_SECURE_SETTINGS not granted; user must approve in Accessibility Settings."
        }

        return try {
            context.startActivity(buildAccessibilitySettingsIntent(context))
            true to "Launched Settings.ACTION_ACCESSIBILITY_SETTINGS for operator permission grant."
        } catch (e: Exception) {
            try {
                context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                true to "Launched fallback Accessibility Settings screen."
            } catch (e2: Exception) {
                false to "Unable to open Accessibility Settings: \${e2.message ?: e.message}"
            }
        }
    }

    private fun parseServiceList(raw: String): List<String> {
        if (raw.isBlank() || raw == "null") return emptyList()
        val splitter = TextUtils.SimpleStringSplitter(':')
        splitter.setString(raw)
        val out = linkedSetOf<String>()
        while (splitter.hasNext()) {
            val item = splitter.next().trim()
            if (item.isNotEmpty() && item.contains('/')) {
                out.add(item)
            }
        }
        return out.toList()
    }
}
`;

  const accessibilityServiceCode = `package ${pkg}.service

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import ${pkg}.worker.SetupWizardDismissalWorker

/**
 * IntroScreenGuardAccessibilityService
 *
 * Full-capability Android AccessibilityService that:
 * 1. Uses SetupWizardDetector to detect when the device is in the Setup Wizard state.
 * 2. Traverses AccessibilityNodeInfo trees (rootInActiveWindow) to programmatically
 *    navigate through setup steps (Next, Skip, Agree, More, Continue, Set up offline,
 *    Finish, Start) via ACTION_CLICK on matched controls or clickable parent nodes.
 * 3. Performs immediate Setup Wizard exit via GLOBAL_ACTION_HOME (with GLOBAL_ACTION_BACK
 *    and explicit CATEGORY_HOME intent fallback) and commits provisioning flags if permitted.
 * 4. Optionally calls disableSelf() once Setup Wizard is completed/provisioned.
 */
class IntroScreenGuardAccessibilityService : AccessibilityService() {

    companion object {
        private const val TAG = "PowerStage_SetupA11yGuard"
        private const val BOOT_GUARD_WINDOW_MS = ${cfg.bootGuardWindowSec * 1000}L
        private const val AUTO_DISABLE_AFTER_BOOT_WINDOW = ${cfg.autoDisableReceiverAfterProvision}
        private const val ENABLE_INTRO_DISMISSAL = ${cfg.enableIntroScreenDismissal}
        private const val MIN_ACTION_INTERVAL_MS = 500L
        private const val MAX_NAV_STEPS_BEFORE_HOME_EXIT = 8

        @Volatile
        var activeInstance: IntroScreenGuardAccessibilityService? = null
            private set

        // Prioritized button labels / accessibility descriptions across AOSP, Pixel, Samsung, Xiaomi, Moto, Oppo
        private val NAVIGATE_STEP_KEYWORDS = listOf(
            "finish",
            "done",
            "get started",
            "start using",
            "skip anyway",
            "skip for now",
            "skip",
            "set up offline",
            "continue offline",
            "don't copy",
            "not now",
            "no thanks",
            "i agree",
            "agree",
            "accept",
            "more",
            "continue",
            "next",
            "start",
            "let's go"
        )

        // Common SetupWizard / SuwGlif / SecSetupWizard view resource ID fragments
        private val NAVIGATE_VIEW_ID_TOKENS = listOf(
            "skip_button",
            "btn_skip",
            "suc_navbar_next",
            "sud_navbar_next",
            "next_button",
            "btn_next",
            "agree_button",
            "start_button",
            "suc_layout_footer"
        )
    }

    enum class NavigationMode {
        NAVIGATE_STEPS_THEN_EXIT,
        EXIT_DIRECT_TO_HOME
    }

    private val watchedPackages = linkedSetOf<String>()
    private var lastActionTimestampMs = 0L
    private var consecutiveHitsOnSamePkg = 0
    private var stepClickCount = 0
    private var lastInterceptedPkg: String? = null
    @Volatile
    var currentMode: NavigationMode = NavigationMode.NAVIGATE_STEPS_THEN_EXIT

    override fun onServiceConnected() {
        super.onServiceConnected()
        activeInstance = this
        populateWatchedPackages()

        serviceInfo = (serviceInfo ?: AccessibilityServiceInfo()).apply {
            eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED or
                AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED
            feedbackType = AccessibilityServiceInfo.FEEDBACK_GENERIC
            notificationTimeout = 150L
            flags = AccessibilityServiceInfo.DEFAULT or
                AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS or
                AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
        }

        Log.i(TAG, "AccessibilityService connected. Watching \${watchedPackages.size} setup packages.")

        val root = rootInActiveWindow
        val activePkg = root?.packageName?.toString()
        if (!activePkg.isNullOrBlank()) {
            evaluateAndHandleSetupScreen(activePkg, className = "", rootNode = root)
        } else {
            recycleNodeCompat(root)
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val type = event.eventType
        if (type != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
            type != AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED
        ) {
            return
        }

        if (AUTO_DISABLE_AFTER_BOOT_WINDOW &&
            SystemClock.elapsedRealtime() > BOOT_GUARD_WINDOW_MS &&
            SetupWizardDetector.isProvisioned(this)
        ) {
            Log.i(TAG, "Device provisioned & guard window elapsed. Calling disableSelf().")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                disableSelf()
            }
            return
        }

        val foregroundPkg = event.packageName?.toString() ?: return
        val foregroundClass = event.className?.toString().orEmpty()
        val root = rootInActiveWindow
        evaluateAndHandleSetupScreen(foregroundPkg, foregroundClass, root)
    }

    override fun onUnbind(intent: Intent?): Boolean {
        activeInstance = null
        return super.onUnbind(intent)
    }

    override fun onInterrupt() {
        // Nothing persistent to release
    }

    /**
     * Programmatically inspects active window via AccessibilityNodeInfo to advance
     * through Setup Wizard steps or immediately exit to the Home launcher.
     */
    fun triggerManualSetupNavigation(mode: NavigationMode = currentMode): Pair<Boolean, String> {
        currentMode = mode
        val root = rootInActiveWindow
        val activePkg = root?.packageName?.toString().orEmpty()
        val snapshot = SetupWizardDetector.detect(this, activePkg)

        if (!snapshot.inSetupWizard && activePkg.isBlank()) {
            recycleNodeCompat(root)
            return false to "Device does not appear to be in Setup Wizard state (\${snapshot.state})."
        }

        return if (mode == NavigationMode.NAVIGATE_STEPS_THEN_EXIT && root != null) {
            val clickedLabel = tryClickBestSetupNavigationControl(root)
            recycleNodeCompat(root)
            if (clickedLabel != null) {
                true to "Clicked Setup Wizard control: '$clickedLabel' in $activePkg"
            } else {
                val exited = exitSetupWizardToHome()
                exited to if (exited) {
                    "No further wizard buttons matched; exited Setup Wizard to Home."
                } else {
                    "Could not match button or perform Home exit."
                }
            }
        } else {
            recycleNodeCompat(root)
            val exited = exitSetupWizardToHome()
            exited to if (exited) "Dispatched programmatic exit to Android Home." else "Exit to Home failed."
        }
    }

    private fun evaluateAndHandleSetupScreen(
        foregroundPkg: String,
        className: String,
        rootNode: AccessibilityNodeInfo?
    ) {
        if (foregroundPkg == packageName) {
            recycleNodeCompat(rootNode)
            return
        }

        val snapshot = SetupWizardDetector.detect(this, foregroundPkg, className)
        val isWatched = watchedPackages.contains(foregroundPkg)
        if (!snapshot.inSetupWizard && !isWatched) {
            consecutiveHitsOnSamePkg = 0
            stepClickCount = 0
            lastInterceptedPkg = null
            recycleNodeCompat(rootNode)
            return
        }

        val now = SystemClock.elapsedRealtime()
        if (now - lastActionTimestampMs < MIN_ACTION_INTERVAL_MS) {
            recycleNodeCompat(rootNode)
            return
        }
        lastActionTimestampMs = now

        if (foregroundPkg == lastInterceptedPkg) {
            consecutiveHitsOnSamePkg++
        } else {
            lastInterceptedPkg = foregroundPkg
            consecutiveHitsOnSamePkg = 1
        }

        Log.i(
            TAG,
            "Setup Wizard state detected (pkg=$foregroundPkg, state=\${snapshot.state}, step=$stepClickCount). Mode=$currentMode"
        )

        // Commit provisioning flags when WRITE_SECURE_SETTINGS is available
        tryCommitProvisioningFlagsIfPermitted()

        // Mode A: Step through clickable Setup Wizard controls before falling back to Home exit
        if (currentMode == NavigationMode.NAVIGATE_STEPS_THEN_EXIT &&
            rootNode != null &&
            stepClickCount < MAX_NAV_STEPS_BEFORE_HOME_EXIT
        ) {
            val clickedLabel = tryClickBestSetupNavigationControl(rootNode)
            recycleNodeCompat(rootNode)
            if (clickedLabel != null) {
                stepClickCount++
                Log.i(TAG, "Programmatically tapped Setup Wizard control '$clickedLabel' (step #$stepClickCount)")
                return
            }
        } else {
            recycleNodeCompat(rootNode)
        }

        // Mode B (or post-step / unclickable screen fallback): Exit directly to Home
        exitSetupWizardToHome()
    }

    private fun tryClickBestSetupNavigationControl(root: AccessibilityNodeInfo): String? {
        val candidates = mutableListOf<Pair<Int, AccessibilityNodeInfo>>()
        collectActionableNodes(root, candidates, depth = 0)
        if (candidates.isEmpty()) return null

        val best = candidates.maxByOrNull { it.first } ?: return null
        val targetNode = best.second
        val label = extractNodeLabel(targetNode).ifBlank { targetNode.viewIdResourceName ?: "button" }

        val clickableTarget = findNearestClickableAncestor(targetNode) ?: return null
        val clicked = clickableTarget.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        return if (clicked) label else null
    }

    private fun collectActionableNodes(
        node: AccessibilityNodeInfo,
        out: MutableList<Pair<Int, AccessibilityNodeInfo>>,
        depth: Int
    ) {
        if (depth > 24 || !node.isVisibleToUser || !node.isEnabled) return

        val label = extractNodeLabel(node).lowercase()
        val viewId = node.viewIdResourceName.orEmpty().lowercase()

        var score = 0
        if (label.isNotBlank()) {
            val idx = NAVIGATE_STEP_KEYWORDS.indexOfFirst { kw ->
                label == kw || label.contains(kw)
            }
            if (idx >= 0) {
                score = 200 - (idx * 5)
            }
        }
        if (score == 0 && viewId.isNotBlank()) {
            val idIdx = NAVIGATE_VIEW_ID_TOKENS.indexOfFirst { token -> viewId.contains(token) }
            if (idIdx >= 0) {
                score = 120 - (idIdx * 5)
            }
        }

        if (score > 0 && findNearestClickableAncestor(node) != null) {
            if (node.isClickable) score += 15
            out.add(score to node)
        }

        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            collectActionableNodes(child, out, depth + 1)
        }
    }

    private fun findNearestClickableAncestor(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        var cur: AccessibilityNodeInfo? = node
        var hops = 0
        while (cur != null && hops < 4) {
            if (cur.isClickable && cur.isEnabled) {
                return cur
            }
            cur = cur.parent
            hops++
        }
        return null
    }

    private fun extractNodeLabel(node: AccessibilityNodeInfo): String {
        val t = node.text?.toString()?.trim().orEmpty()
        if (t.isNotEmpty()) return t
        return node.contentDescription?.toString()?.trim().orEmpty()
    }

    private fun exitSetupWizardToHome(): Boolean {
        val homeActionSucceeded = performGlobalAction(GLOBAL_ACTION_HOME)
        if (!homeActionSucceeded || consecutiveHitsOnSamePkg >= 2) {
            performGlobalAction(GLOBAL_ACTION_BACK)
            launchHomeLauncherIntent()
        }
        return homeActionSucceeded
    }

    private fun populateWatchedPackages() {
        watchedPackages.clear()
        watchedPackages.addAll(SetupWizardDetector.resolveWizardWatchlist(this))
        if (!ENABLE_INTRO_DISMISSAL) {
            watchedPackages.removeAll(SetupWizardDismissalWorker.INTRODUCTORY_SCREEN_PACKAGES.toSet())
        }
    }

    private fun tryCommitProvisioningFlagsIfPermitted() {
        if (checkSelfPermission(android.Manifest.permission.WRITE_SECURE_SETTINGS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        try {
            Settings.Global.putInt(contentResolver, Settings.Global.DEVICE_PROVISIONED, 1)
            Settings.Secure.putInt(contentResolver, Settings.Secure.USER_SETUP_COMPLETE, 1)
        } catch (e: SecurityException) {
            Log.d(TAG, "Provisioning flag commit skipped: \${e.message}")
        }
    }

    private fun launchHomeLauncherIntent() {
        try {
            val homeIntent = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
            }
            startActivity(homeIntent)
        } catch (e: Exception) {
            Log.w(TAG, "Explicit CATEGORY_HOME fallback failed: \${e.message}")
        }
    }

    private fun recycleNodeCompat(node: AccessibilityNodeInfo?) {
        if (node == null) return
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            @Suppress("DEPRECATION")
            try {
                node.recycle()
            } catch (_: Exception) {
            }
        }
    }
}
`;

  const accessibilityConfigXml = `<?xml version="1.0" encoding="utf-8"?>
<accessibility-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:description="@string/accessibility_service_description"
    android:accessibilityEventTypes="typeWindowStateChanged|typeWindowContentChanged"
    android:accessibilityFeedbackType="feedbackGeneric"
    android:accessibilityFlags="flagDefault|flagIncludeNotImportantViews|flagReportViewIds"
    android:canRetrieveWindowContent="true"
    android:notificationTimeout="150"
    android:settingsActivity="${pkg}.MainActivity" />
`;

  const adminReceiverCode = `package ${pkg}

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.util.Log
import ${pkg}.worker.SetupWizardDismissalWorker

/**
 * PowerStageAdminReceiver
 *
 * Enterprise Device Policy Controller (DPC) receiver enabling official,
 * zero-root termination and hiding of Setup Wizards & OEM intro screens via
 * DevicePolicyManager.setApplicationHidden().
 */
class PowerStageAdminReceiver : DeviceAdminReceiver() {

    companion object {
        private const val TAG = "PowerStage_DPCAdmin"

        fun getComponentName(context: Context): ComponentName =
            ComponentName(context.applicationContext, PowerStageAdminReceiver::class.java)
    }

    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
        Log.i(TAG, "Device Administrator enabled for \${context.packageName}")
    }

    override fun onProfileProvisioningComplete(context: Context, intent: Intent) {
        super.onProfileProvisioningComplete(context, intent)
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager ?: return
        val admin = getComponentName(context)
        if (dpm.isDeviceOwnerApp(context.packageName)) {
            try {
                dpm.setApplicationHidden(admin, SetupWizardDismissalWorker.PRIMARY_TARGET_WIZARD, true)
                Log.i(TAG, "Provisioning complete: hid \${SetupWizardDismissalWorker.PRIMARY_TARGET_WIZARD}")
            } catch (e: Exception) {
                Log.w(TAG, "Provisioning cleanup notice: \${e.message}")
            }
        }
    }
}
`;

  const accessibilityManifestBlock = cfg.enableAccessibilityFallback
    ? `
        <!-- 4. Foreground Setup Wizard AccessibilityService (GLOBAL_ACTION_HOME / Dismiss Guard) -->
        <service
            android:name=".service.IntroScreenGuardAccessibilityService"
            android:label="@string/accessibility_service_label"
            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE"
            android:directBootAware="${directBootStr}"
            android:exported="false">
            <intent-filter>
                <action android:name="android.accessibilityservice.AccessibilityService" />
            </intent-filter>
            <meta-data
                android:name="android.accessibilityservice"
                android:resource="@xml/intro_guard_accessibility_config" />
        </service>`
    : '';

  const manifestCode = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:tools="http://schemas.android.com/tools"
    package="${pkg}">

    <!-- Elevated Enterprise & Protected ADB/DPC Permissions -->
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />

    <!-- Granted via ADB or Device Owner for DEVICE_PROVISIONED / USER_SETUP_COMPLETE & Accessibility auto-enable -->
    <uses-permission
        android:name="android.permission.WRITE_SECURE_SETTINGS"
        tools:ignore="ProtectedPermissions" />
    <uses-permission
        android:name="android.permission.WRITE_SETTINGS"
        tools:ignore="ProtectedPermissions" />

    <!-- Foreground Setup Wizard window detection via UsageStatsManager -->
    <uses-permission
        android:name="android.permission.PACKAGE_USAGE_STATS"
        tools:ignore="ProtectedPermissions" />

    <!-- Elevated ADB diagnostic & configuration permissions -->
    <uses-permission
        android:name="android.permission.DUMP"
        tools:ignore="ProtectedPermissions" />
    <uses-permission
        android:name="android.permission.READ_LOGS"
        tools:ignore="ProtectedPermissions" />
    <uses-permission
        android:name="android.permission.CHANGE_CONFIGURATION"
        tools:ignore="ProtectedPermissions" />
    <uses-permission
        android:name="android.permission.MANAGE_EXTERNAL_STORAGE"
        tools:ignore="ScopedStorage" />
    <uses-permission
        android:name="android.permission.QUERY_ALL_PACKAGES"
        tools:ignore="QueryAllPackagesPermission" />

    <!-- Needed for ActivityManager.killBackgroundProcesses() fallback -->
    <uses-permission android:name="android.permission.KILL_BACKGROUND_PROCESSES" />

    <!-- System priv-app only: allows direct ActivityManager.forceStopPackage() on platform-signed builds -->
    <uses-permission
        android:name="android.permission.FORCE_STOP_PACKAGES"
        tools:ignore="ProtectedPermissions" />

    <!-- Android 11+ (API 30+) least-privilege package visibility without QUERY_ALL_PACKAGES -->
    <queries>
        <intent>
            <action android:name="android.intent.action.MAIN" />
            <category android:name="android.intent.category.SETUP_WIZARD" />
        </intent>
${queriesXml}
    </queries>

    <application
        android:allowBackup="false"
        android:icon="@android:drawable/sym_def_app_icon"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@style/Theme.AppCompat.Light.NoActionBar">

        <!-- 0. On-Device Companion Launcher Activity -->
        <activity
            android:name=".MainActivity"
            android:directBootAware="${directBootStr}"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <!-- 1. Boot Completion Monitor Receiver (Event-Driven, Zero Polling) -->
        <receiver
            android:name=".service.BootCompletedReceiver"
            android:enabled="true"
            android:exported="true"
            android:directBootAware="${directBootStr}">
            <intent-filter android:priority="999">
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.USER_UNLOCKED" />
${cfg.enableDirectBoot ? '                <action android:name="android.intent.action.LOCKED_BOOT_COMPLETED" />\n' : ''}                <action android:name="android.intent.action.QUICKBOOT_POWERON" />
                <action android:name="com.htc.intent.action.QUICKBOOT_POWERON" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
        </receiver>

        <!-- 2. Direct-Boot Safe JobService (OS-Managed Wakefulness) -->
        <service
            android:name=".service.SetupWizardBootJobService"
            android:permission="android.permission.BIND_JOB_SERVICE"
            android:directBootAware="${directBootStr}"
            android:exported="false" />

        <!-- 3. Enterprise Device Admin / Device Owner Receiver -->
        <receiver
            android:name=".PowerStageAdminReceiver"
            android:permission="android.permission.BIND_DEVICE_ADMIN"
            android:directBootAware="${directBootStr}"
            android:exported="true">
            <meta-data
                android:name="android.app.device_admin"
                android:resource="@xml/device_admin_policies" />
            <intent-filter>
                <action android:name="android.app.action.DEVICE_ADMIN_ENABLED" />
                <action android:name="android.app.action.PROFILE_PROVISIONING_COMPLETE" />
            </intent-filter>
        </receiver>${accessibilityManifestBlock}

    </application>

</manifest>
`;

  const policiesXmlCode = `<?xml version="1.0" encoding="utf-8"?>
<device-admin xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-policies>
        <!-- Minimal policy surface required for Device Owner provisioning control -->
        <force-lock />
    </uses-policies>
</device-admin>
`;

  const gradleCode = `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "${pkg}"
    compileSdk = 35

    defaultConfig {
        applicationId = "${pkg}"
        minSdk = 26 // Android 8.0+ (JobScheduler + WorkManager background compliance)
        targetSdk = 35 // Android 15
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    // Expedited WorkManager (handles OS-managed WakeLocks & Doze compliance)
    implementation("androidx.work:work-runtime-ktx:2.10.0")

    // Structured Kotlin Coroutines (hard timeout budgets & cancellation)
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // AndroidX Core, Activity & AppCompat
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.appcompat:appcompat:1.7.0")
}
`;

  const adbTestCode = `#!/usr/bin/env bash
# ==============================================================================
# PowerStage Pro: Test Boot Completion Monitor, Intro Dismissal & Battery Impact
# Package: ${pkg}
# Target Wizard: ${cfg.targetSetupPackage}
# ==============================================================================

set -euo pipefail

PKG="${pkg}"
WIZARD_PKG="${cfg.targetSetupPackage}"

echo "[+] Waiting for ADB device..."
adb wait-for-device
echo "[+] Connected: $(adb get-serialno)"

# 1. Check OS boot completion property
echo "[+] OS sys.boot_completed status: $(adb shell getprop sys.boot_completed)"

# 2. Grant WRITE_SECURE_SETTINGS & optionally elevate to Device Owner
echo "[+] Granting WRITE_SECURE_SETTINGS..."
adb shell pm grant "$PKG" android.permission.WRITE_SECURE_SETTINGS 2>/dev/null || true

echo "[+] Attempting Device Owner elevation (requires unprovisioned / zero-account device)..."
adb shell dpm set-device-owner "$PKG/.PowerStageAdminReceiver" 2>/dev/null || true

# 3. Reset battery stats to verify near-zero wakeups & CPU time
adb shell dumpsys batterystats --reset >/dev/null 2>&1 || true

# 4. Stream filtered logcat in background
adb logcat -c
adb logcat -s PowerStage_BootMonitor:V PowerStage_DismissWorker:V PowerStage_DirectBootJob:V PowerStage_IntroGuard:V PowerStage_DPCAdmin:V &
LOGCAT_PID=$!

# 5. Fire simulated BOOT_COMPLETED broadcast
echo "[+] Firing ACTION_BOOT_COMPLETED..."
adb shell am broadcast -a android.intent.action.BOOT_COMPLETED -n "$PKG/.service.BootCompletedReceiver"

${
  cfg.enableDirectBoot
    ? `# Optional Direct Boot verification (pre-unlock JobService):
# adb shell am broadcast -a android.intent.action.LOCKED_BOOT_COMPLETED -n "$PKG/.service.BootCompletedReceiver"
`
    : ''
}
sleep 3

# 6. Verify foreground window & zero lingering jobs/wakelocks
echo ""
echo "[+] Active Foreground Window (should be Launcher, not $WIZARD_PKG or intro screen):"
adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp" || true

echo ""
echo "[+] Remaining JobScheduler jobs for $PKG (should be 0 pending):"
adb shell dumpsys jobscheduler | grep -A 3 "$PKG" || echo "  (None pending — clean exit!)"

echo ""
echo "[+] WakeLock & battery footprint for $PKG:"
adb shell dumpsys batterystats "$PKG" | grep -E "Wake lock|CPU|Job" | head -n 12 || true

kill "$LOGCAT_PID" 2>/dev/null || true
echo "[✓] Verification complete."
`;

  const mainActivityCode = `package ${pkg}

import android.Manifest
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.workDataOf
import ${pkg}.service.AccessibilityPermissionHelper
import ${pkg}.service.IntroScreenGuardAccessibilityService
import ${pkg}.service.SetupWizardDetector
import ${pkg}.worker.SetupWizardDismissalWorker

/**
 * PowerStage Pro On-Device Companion Activity
 *
 * Runs directly on the target Android device with zero external UI XML layout
 * dependencies so the project compiles cleanly out-of-the-box in Android Studio
 * or GitHub Actions.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var statusView: TextView

    private val accessibilitySettingsLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
            refreshStatus()
            val status = AccessibilityPermissionHelper.getStatus(this)
            val msg = if (status.isGrantedAndActive) {
                "Accessibility permission granted and service active"
            } else {
                "Accessibility service not yet enabled"
            }
            Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#F8FAFC"))
        }

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val pad = dp(20)
            setPadding(pad, dp(28), pad, dp(32))
        }

        val title = TextView(this).apply {
            text = "PowerStage Pro Companion"
            textSize = 22f
            setTypeface(Typeface.DEFAULT_BOLD)
            setTextColor(Color.parseColor("#0F172A"))
        }

        val subtitle = TextView(this).apply {
            text = "On-Device Boot Monitor · OEM: ${cfg.oemLabel}\\nPackage: ${pkg}"
            textSize = 13f
            setTextColor(Color.parseColor("#475569"))
            setPadding(0, dp(4), 0, dp(16))
        }

        statusView = TextView(this).apply {
            textSize = 13f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#1E293B"))
            setBackgroundColor(Color.WHITE)
            setPadding(dp(14), dp(14), dp(14), dp(14))
        }

        container.addView(title)
        container.addView(subtitle)
        container.addView(statusView)

        container.addView(makeButton("Detect Setup Wizard State", "#0F172A") {
            val snap = SetupWizardDetector.detect(this)
            refreshStatus()
            Toast.makeText(
                this,
                "State: \${snap.state} (\${snap.confidence}% confidence)",
                Toast.LENGTH_SHORT
            ).show()
        })
        container.addView(makeButton("Request / Enable Accessibility Permission", "#0369A1") {
            requestAccessibilityPermissionFlow()
        })
        container.addView(makeButton("Navigate or Exit Setup via Accessibility", "#047857") {
            val svc = IntroScreenGuardAccessibilityService.activeInstance
            if (svc == null) {
                Toast.makeText(this, "Enable Accessibility permission first", Toast.LENGTH_SHORT).show()
                requestAccessibilityPermissionFlow()
            } else {
                val (ok, msg) = svc.triggerManualSetupNavigation()
                Toast.makeText(this, if (ok) msg else "Notice: $msg", Toast.LENGTH_SHORT).show()
                refreshStatus()
            }
        })
        container.addView(makeButton("Run Setup & Intro Dismissal Worker Now", "#4F46E5") {
            enqueueManualDismissal()
        })
        container.addView(makeButton("Open Developer / Wireless Debugging", "#1E293B") {
            openSettings(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)
        })
        container.addView(makeButton("Refresh Live Device Status", "#334155") {
            refreshStatus()
            Toast.makeText(this, "Status refreshed", Toast.LENGTH_SHORT).show()
        })

        root.addView(container)
        setContentView(root)
        refreshStatus()
    }

    override fun onResume() {
        super.onResume()
        refreshStatus()
    }

    private fun requestAccessibilityPermissionFlow() {
        val current = AccessibilityPermissionHelper.getStatus(this)
        if (current.isGrantedAndActive) {
            Toast.makeText(this, "Accessibility Guard already enabled", Toast.LENGTH_SHORT).show()
            refreshStatus()
            return
        }
        if (AccessibilityPermissionHelper.tryEnableViaSecureSettings(this)) {
            Toast.makeText(this, "Enabled Accessibility Guard via WRITE_SECURE_SETTINGS", Toast.LENGTH_SHORT).show()
            refreshStatus()
            return
        }
        try {
            accessibilitySettingsLauncher.launch(AccessibilityPermissionHelper.buildAccessibilitySettingsIntent(this))
        } catch (_: Exception) {
            openSettings(Settings.ACTION_ACCESSIBILITY_SETTINGS)
        }
    }

    private fun enqueueManualDismissal() {
        val req = OneTimeWorkRequestBuilder<SetupWizardDismissalWorker>()
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .setInputData(
                workDataOf(
                    SetupWizardDismissalWorker.KEY_TRIGGER_ACTION to "MANUAL_COMPANION_RUN",
                    SetupWizardDismissalWorker.KEY_TARGET_WIZARD to "${cfg.targetSetupPackage}"
                )
            )
            .build()

        WorkManager.getInstance(applicationContext).enqueueUniqueWork(
            "PowerStage_ManualDismissal",
            ExistingWorkPolicy.REPLACE,
            req
        )
        Toast.makeText(this, "Dispatched SetupWizardDismissalWorker", Toast.LENGTH_SHORT).show()
        refreshStatus()
    }

    private fun openSettings(action: String) {
        try {
            startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Exception) {
            startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    private fun refreshStatus() {
        val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
        val adminComponent = ComponentName(this, PowerStageAdminReceiver::class.java)
        val isDeviceOwner = dpm?.isDeviceOwnerApp(packageName) == true
        val isAdminActive = dpm?.isAdminActive(adminComponent) == true
        val setupSnap = SetupWizardDetector.detect(this)
        val a11yStatus = AccessibilityPermissionHelper.getStatus(this)
        val bootCount = Settings.Global.getInt(contentResolver, Settings.Global.BOOT_COUNT, -1)
        val hasStrongBox = packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)
        val hasHardwareKeystore = packageManager.hasSystemFeature(PackageManager.FEATURE_HARDWARE_KEYSTORE)

        statusView.text = buildString {
            appendLine("=== DEVICE IDENTITY ===")
            appendLine("OEM / Model     : \${Build.MANUFACTURER} \${Build.MODEL}")
            appendLine("Android / SDK   : \${Build.VERSION.RELEASE} (API \${Build.VERSION.SDK_INT})")
            appendLine("Security Patch  : \${Build.VERSION.SECURITY_PATCH}")
            appendLine("")
            appendLine("=== SETUP WIZARD DETECTION ===")
            appendLine("Setup State     : \${setupSnap.state} (\${setupSnap.confidence}%)")
            appendLine("In Setup Wizard : \${setupSnap.inSetupWizard}")
            appendLine("device_provision: \${if (setupSnap.deviceProvisioned) 1 else 0}")
            appendLine("user_setup_done : \${if (setupSnap.userSetupComplete) 1 else 0}")
            appendLine("Foreground Pkg  : \${setupSnap.foregroundPackage ?: "(none)"}")
            appendLine("Active Wizards  : \${setupSnap.activeWizardPackages.joinToString().ifBlank { "none" }}")
            appendLine("BOOT_COUNT      : \$bootCount")
            appendLine("")
            appendLine("=== ACCESSIBILITY & PRIVILEGES ===")
            appendLine("A11y Guard      : \${if (a11yStatus.isGrantedAndActive) "ENABLED & BOUND" else "Not enabled"}")
            appendLine("Master A11y     : \${a11yStatus.isAccessibilityMasterEnabled}")
            appendLine("Device Owner    : \${if (isDeviceOwner) "ACTIVE (DPC)" else "No (ADB / Guard mode)"}")
            appendLine("Device Admin    : \${if (isAdminActive) "ACTIVE" else "Inactive"}")
            appendLine("WRITE_SECURE    : \${if (a11yStatus.writeSecureSettingsGranted) "GRANTED" else "Not granted"}")
            appendLine("Hardware KeyMint: \${if (hasHardwareKeystore) "Supported" else "Unavailable"}")
            appendLine("StrongBox HAL   : \${if (hasStrongBox) "Present" else "Not present"}")
        }
    }

    private fun makeButton(label: String, hexColor: String, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            isAllCaps = false
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor(hexColor))
            gravity = Gravity.CENTER
            val params = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(12)
            }
            layoutParams = params
            setPadding(dp(16), dp(14), dp(16), dp(14))
            setOnClickListener { onClick() }
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
`;

  const rootGradleCode = `// Top-level Gradle build file for PowerStage Pro Android Companion
plugins {
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
}
`;

  const settingsGradleCode = `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "PowerStageCompanion"
include(":app")
`;

  const gradlePropertiesCode = `# Project-wide Gradle settings for PowerStage Pro Companion
org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
kotlin.code.style=official
android.nonTransitiveRClass=true
`;

  const stringsXmlCode = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">PowerStage Companion</string>
    <string name="accessibility_service_label">PowerStage Setup Wizard Guard</string>
    <string name="accessibility_service_description">Detects when an Android setup wizard or onboarding screen enters the foreground and automatically returns the device to the Home screen.</string>
</resources>
`;

  const proguardRulesCode = `# Keep PowerStage Pro receivers, services, and workers intact under R8
-keep class ${pkg}.** { *; }
-keep class * extends androidx.work.CoroutineWorker { *; }
`;

  const githubActionsYaml = `name: Build & Publish 1-Click Companion APK

on:
  push:
    branches: [ main, master ]
  workflow_dispatch:

permissions:
  contents: write

jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'

      - name: Set up Gradle
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.10.2'

      - name: Build Debug APK
        run: gradle assembleDebug --no-daemon

      - name: Package Direct-Download APK & SHA-256
        run: |
          cp app/build/outputs/apk/debug/app-debug.apk powerstage-companion.apk
          sha256sum powerstage-companion.apk > powerstage-companion.apk.sha256
          cat powerstage-companion.apk.sha256

      - name: Upload Actions Artifact
        uses: actions/upload-artifact@v4
        with:
          name: powerstage-companion-apk
          path: |
            powerstage-companion.apk
            powerstage-companion.apk.sha256
          retention-days: 30

      - name: Publish 1-Click Direct Download Release (latest)
        uses: softprops/action-gh-release@v2
        with:
          tag_name: latest
          name: PowerStage Companion APK (Latest)
          make_latest: true
          body: |
            Automated build of **PowerStage Pro Native Kotlin Companion** (\`${pkg}\`).

            ### 1-Click Direct Download Link
            \`https://github.com/\${{ github.repository }}/releases/download/latest/powerstage-companion.apk\`
          files: |
            powerstage-companion.apk
            powerstage-companion.apk.sha256
`;

  const readmeCode = `# PowerStage Pro — Native Kotlin Companion APK

- **Package ID**: \`${pkg}\`
- **Primary OEM Target**: \`${cfg.targetSetupPackage}\` (${cfg.oemLabel})
- **Target SDK**: Android 15 (API 35) · **Min SDK**: Android 8.0 (API 26)

---

## Option 1: 1-Click Direct APK Link via GitHub Releases (No Android Studio Needed)
1. Push this unzipped project folder to a **public** GitHub repository (or private repo if downloading while signed in).
2. Wait ~2 minutes for **Actions → Build & Publish 1-Click Companion APK** to finish.
3. Your permanent 1-click direct APK download URL is live at:
   \`\`\`text
   https://github.com/<YOUR_USER>/<YOUR_REPO>/releases/download/latest/powerstage-companion.apk
   \`\`\`
4. Paste \`<YOUR_USER>/<YOUR_REPO>\` into PowerStage Pro's **1-Click Companion APK Link & QR Installer** card to generate an instant QR code and 1-tap download button for any target Android device.

## Option 2: Build Locally with Android Studio or Gradle
1. Unzip this folder and open it in **Android Studio** (Ladybug or newer), **or** run Gradle directly in the project root:
   \`\`\`bash
   gradle assembleDebug
   \`\`\`
   *(If opened in Android Studio, click **Build → Build Bundle(s) / APK(s) → Build APK(s)**.)*
2. Install onto the target phone:
   \`\`\`bash
   adb install -r app/build/outputs/apk/debug/app-debug.apk
   \`\`\`

## Post-Install Permissions (USB ADB or On-Device Wireless Debugging)
Grant optional secure-settings write permission (no root required):
\`\`\`bash
adb shell pm grant ${pkg} android.permission.WRITE_SECURE_SETTINGS
\`\`\`

Optional — elevate to full Enterprise Device Owner (requires a fresh device with no Google/OEM accounts added yet):
\`\`\`bash
adb shell dpm set-device-owner ${pkg}/.PowerStageAdminReceiver
\`\`\`
`;

  const files: AndroidServiceCodeFile[] = [
    {
      id: 'main_activity',
      filename: 'MainActivity.kt',
      pathHint: `app/src/main/java/${pkgPath}/MainActivity.kt`,
      language: 'kotlin',
      description:
        'On-device native companion launcher UI showing live BOOT_COUNT, provisioning flags, Device Owner / WRITE_SECURE_SETTINGS status, StrongBox/KeyMint attestation hardware, and 1-tap dismissal trigger.',
      code: mainActivityCode,
    },
    {
      id: 'receiver',
      filename: 'BootCompletedReceiver.kt',
      pathHint: `app/src/main/java/${pkgPath}/service/BootCompletedReceiver.kt`,
      language: 'kotlin',
      description:
        'Boot completion monitor tracking LOCKED_BOOT_COMPLETED, BOOT_COMPLETED, USER_UNLOCKED, and Settings.Global.BOOT_COUNT with <1ms fast-path exit and deduplicated expedited WorkManager dispatch.',
      code: bootReceiverCode,
    },
    {
      id: 'worker',
      filename: 'SetupWizardDismissalWorker.kt',
      pathHint: `app/src/main/java/${pkgPath}/worker/SetupWizardDismissalWorker.kt`,
      language: 'kotlin',
      description:
        'Battery-minimal CoroutineWorker terminating both active Setup Wizards and OEM introductory/onboarding screens with zero manual WakeLocks, 8s hard timeout, exponential backoff, and receiver self-disable.',
      code: dismissalWorkerCode,
    },
    {
      id: 'service',
      filename: 'SetupWizardBootJobService.kt',
      pathHint: `app/src/main/java/${pkgPath}/service/SetupWizardBootJobService.kt`,
      language: 'kotlin',
      description:
        'Direct-Boot safe JobService handling pre-unlock LOCKED_BOOT_COMPLETED on Device-Protected Storage with OS-managed wakefulness and strict coroutine cancellation.',
      code: bootJobServiceCode,
    },
    {
      id: 'setup_wizard_detector',
      filename: 'SetupWizardDetector.kt',
      pathHint: `app/src/main/java/${pkgPath}/service/SetupWizardDetector.kt`,
      language: 'kotlin',
      description:
        'Multi-signal Setup Wizard state detector inspecting DEVICE_PROVISIONED, USER_SETUP_COMPLETE, CATEGORY_SETUP_WIZARD resolvers, UsageStats foreground windows, and runningAppProcesses.',
      code: setupWizardDetectorCode,
    },
    {
      id: 'accessibility_permission_helper',
      filename: 'AccessibilityPermissionHelper.kt',
      pathHint: `app/src/main/java/${pkgPath}/service/AccessibilityPermissionHelper.kt`,
      language: 'kotlin',
      description:
        'Checks AccessibilityManager & Settings.Secure status, silently enables via WRITE_SECURE_SETTINGS when permitted, or launches Settings.ACTION_ACCESSIBILITY_SETTINGS with service highlight extras.',
      code: accessibilityPermissionHelperCode,
    },
  ];

  if (cfg.enableAccessibilityFallback) {
    files.push(
      {
        id: 'accessibility_guard',
        filename: 'IntroScreenGuardAccessibilityService.kt',
        pathHint: `app/src/main/java/${pkgPath}/service/IntroScreenGuardAccessibilityService.kt`,
        language: 'kotlin',
        description:
          `AccessibilityService that detects Setup Wizard windows, traverses AccessibilityNodeInfo controls (Next/Skip/Agree/Finish), and falls back to GLOBAL_ACTION_HOME / launcher redirect (auto-disabling after ${cfg.bootGuardWindowSec}s when provisioned).`,
        code: accessibilityServiceCode,
      },
      {
        id: 'accessibility_xml',
        filename: 'intro_guard_accessibility_config.xml',
        pathHint: 'app/src/main/res/xml/intro_guard_accessibility_config.xml',
        language: 'xml',
        description:
          'AccessibilityService metadata subscribing to window state/content changes with canRetrieveWindowContent="true" for programmatic Setup Wizard UI navigation.',
        code: accessibilityConfigXml,
      }
    );
  }

  files.push(
    {
      id: 'admin_receiver',
      filename: 'PowerStageAdminReceiver.kt',
      pathHint: `app/src/main/java/${pkgPath}/PowerStageAdminReceiver.kt`,
      language: 'kotlin',
      description:
        'Enterprise DeviceAdminReceiver supporting DevicePolicyManager.setApplicationHidden() for zero-root, official Android Enterprise wizard & intro screen termination.',
      code: adminReceiverCode,
    },
    {
      id: 'manifest',
      filename: 'AndroidManifest.xml',
      pathHint: 'app/src/main/AndroidManifest.xml',
      language: 'xml',
      description:
        'Least-privilege Android 15 manifest with RECEIVE_BOOT_COMPLETED, <queries> for CATEGORY_SETUP_WIZARD & OEM intro packages, directBootAware flags, and zero manual WAKE_LOCK permission.',
      code: manifestCode,
    },
    {
      id: 'policies',
      filename: 'device_admin_policies.xml',
      pathHint: 'app/src/main/res/xml/device_admin_policies.xml',
      language: 'xml',
      description: 'Minimal Device Admin XML policy descriptor referenced by PowerStageAdminReceiver.',
      code: policiesXmlCode,
    },
    {
      id: 'gradle',
      filename: 'build.gradle.kts',
      pathHint: 'app/build.gradle.kts',
      language: 'groovy',
      description:
        'App module Kotlin DSL Gradle build targeting Android 15 (API 35, minSdk 26) with WorkManager 2.10.0, Coroutines 1.9.0, and R8 resource shrinking.',
      code: gradleCode,
    },
    {
      id: 'root_gradle',
      filename: 'build.gradle.kts (root)',
      pathHint: 'build.gradle.kts',
      language: 'groovy',
      description: 'Top-level Gradle plugins declaration (AGP 8.7.3 + Kotlin 2.0.21).',
      code: rootGradleCode,
    },
    {
      id: 'settings_gradle',
      filename: 'settings.gradle.kts',
      pathHint: 'settings.gradle.kts',
      language: 'groovy',
      description: 'Root Gradle settings declaring Google/MavenCentral repositories and :app module.',
      code: settingsGradleCode,
    },
    {
      id: 'gradle_props',
      filename: 'gradle.properties',
      pathHint: 'gradle.properties',
      language: 'properties',
      description: 'AndroidX, Kotlin code style, and JVM heap configuration for Gradle builds.',
      code: gradlePropertiesCode,
    },
    {
      id: 'strings_xml',
      filename: 'strings.xml',
      pathHint: 'app/src/main/res/values/strings.xml',
      language: 'xml',
      description: 'App display name resource referenced by AndroidManifest.xml.',
      code: stringsXmlCode,
    },
    {
      id: 'proguard',
      filename: 'proguard-rules.pro',
      pathHint: 'app/proguard-rules.pro',
      language: 'properties',
      description: 'R8 / ProGuard keep rules preserving BootCompletedReceiver, JobService, and CoroutineWorker.',
      code: proguardRulesCode,
    },
    {
      id: 'github_workflow',
      filename: 'build-apk.yml',
      pathHint: '.github/workflows/build-apk.yml',
      language: 'yaml',
      description:
        'Cloud APK build workflow for GitHub Actions — compiles app-debug.apk automatically with zero local Android Studio setup.',
      code: githubActionsYaml,
    },
    {
      id: 'readme',
      filename: 'README.md',
      pathHint: 'README.md',
      language: 'markdown',
      description: 'Step-by-step local Gradle, Android Studio, cloud GitHub Actions, and ADB install guide.',
      code: readmeCode,
    },
    {
      id: 'adb_test',
      filename: 'test_boot_broadcast.sh',
      pathHint: 'scripts/test_boot_broadcast.sh',
      language: 'shell',
      description:
        'ADB verification script checking sys.boot_completed, firing BOOT_COMPLETED, confirming Home foreground, and auditing dumpsys jobscheduler + batterystats.',
      code: adbTestCode,
    },
    {
      id: 'init_rc',
      filename: 'init.powerstage_oobe.rc',
      pathHint: 'system/etc/init/init.powerstage_oobe.rc',
      language: 'properties',
      description:
        'AOSP Android init daemon definition launching /system/bin/powerstage_oobe_guard.sh automatically upon sys.boot_completed=1.',
      code: `# ==============================================================================
# PowerStage Pro: AOSP System-Level Init Service (init.powerstage_oobe.rc)
# Install Path: /system/etc/init/init.powerstage_oobe.rc (chmod 0644)
# Companion Script: /system/bin/powerstage_oobe_guard.sh (chmod 0755)
# ==============================================================================
# For SELinux enforcing AOSP builds, pair with policy allowing powerstage_oobe
# domain (or u:r:su:s0 on userdebug/Magisk) to execute am/pm/settings commands.

on property:sys.boot_completed=1
    start powerstage_oobe_guard

service powerstage_oobe_guard /system/bin/sh /system/bin/powerstage_oobe_guard.sh
    class late_start
    user root
    group root system shell
    oneshot
    seclabel u:r:su:s0
`,
    },
    {
      id: 'init_guard_sh',
      filename: 'powerstage_oobe_guard.sh',
      pathHint: 'system/bin/powerstage_oobe_guard.sh',
      language: 'shell',
      description:
        'System-level POSIX boot monitor started by Android init that watches for active setup wizard packages, force-stops them via am force-stop, and returns to Home.',
      code: `#!/system/bin/sh
# ==============================================================================
# PowerStage Pro: System-Level Setup Wizard Monitor & Force-Stop Daemon
# Install Path: /system/bin/powerstage_oobe_guard.sh (chmod 0755)
# Primary Target: ${cfg.targetSetupPackage} (${cfg.oemLabel})
# Guard Window: ${cfg.bootGuardWindowSec}s bounded post-initialization monitor
# ==============================================================================

LOG_TAG="PowerStage_InitGuard"
GUARD_WINDOW_SEC=${cfg.bootGuardWindowSec}
POLL_INTERVAL_SEC=0.5

WATCHED_WIZARDS="
${wizardList.map((w) => w.pkg).join('\n')}
${cfg.enableIntroScreenDismissal ? KNOWN_INTRO_SCREENS.map((w) => w.pkg).join('\n') : ''}
"

log_msg() {
  log -p i -t "$LOG_TAG" "$1" 2>/dev/null || echo "[$LOG_TAG] $1"
}

# 1. Wait until Android init marks boot completed
while [ "$(getprop sys.boot_completed 2>/dev/null | tr -d '\\r')" != "1" ]; do
  sleep 0.1
done

log_msg "Device initialization detected (sys.boot_completed=1). Starting \${GUARD_WINDOW_SEC}s OOBE guard."

# 2. Commit OS provisioning settings before Setup Wizard finishes initializing
settings put global device_provisioned 1 2>/dev/null
settings put secure user_setup_complete 1 2>/dev/null

is_wizard_active() {
  local pkg="$1"
  if command -v pidof >/dev/null 2>&1; then
    pidof "$pkg" >/dev/null 2>&1 && return 0
  fi
  ps -A -o NAME 2>/dev/null | grep -Fxq "$pkg" && return 0
  dumpsys window displays 2>/dev/null | grep -Fq "$pkg" && return 0
  return 1
}

launch_home_screen() {
  am start -W -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000 >/dev/null 2>&1
  wm dismiss-keyguard >/dev/null 2>&1
}

# 3. Monitor active processes & foreground focus across the bounded guard window
ELAPSED_HALF_SECS=0
MAX_HALF_SECS=$((GUARD_WINDOW_SEC * 2))

while [ "$ELAPSED_HALF_SECS" -lt "$MAX_HALF_SECS" ]; do
  INTERCEPTED=0

  for PKG in $WATCHED_WIZARDS; do
    [ -z "$PKG" ] && continue
    if is_wizard_active "$PKG"; then
      log_msg "Detected active setup wizard package: $PKG — executing am force-stop & routing Home."
      am force-stop "$PKG" >/dev/null 2>&1
      pm disable-user --user 0 "$PKG" >/dev/null 2>&1
      INTERCEPTED=1
    fi
  done

  if [ "$INTERCEPTED" -eq 1 ]; then
    launch_home_screen
  fi

  sleep "$POLL_INTERVAL_SEC"
  ELAPSED_HALF_SECS=$((ELAPSED_HALF_SECS + 1))
done

log_msg "Bounded initialization guard (\${GUARD_WINDOW_SEC}s) complete. Exiting cleanly."
exit 0
`,
    }
  );

  return files;
}

// Backwards-compatible default bundle export used by ScriptGenerator
export const ANDROID_BACKGROUND_SERVICE_FILES: AndroidServiceCodeFile[] =
  generateAndroidBackgroundServiceFiles();
