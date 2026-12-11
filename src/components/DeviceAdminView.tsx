import React, { useState } from 'react';
import { OEMProfile, DeviceAdminState } from '../types';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import {
  buildFullElevatedStackPlan,
  executeElevatedPermissionStack,
} from '../utils/osPermissionProvisioner';
import {
  ShieldCheck,
  Copy,
  Check,
  Terminal,
  Code2,
  FileText,
  Play,
  Layers,
  Settings,
  Smartphone,
  Zap,
  Info,
  Lock,
  Unlock,
  AlertTriangle
} from 'lucide-react';

import { TestDpcConsolePanel } from './TestDpcConsolePanel';

interface DeviceAdminViewProps {
  selectedProfile: OEMProfile;
  adminState: DeviceAdminState;
  onRequestAdmin: () => void;
  onGrantAdmin: (isOwner?: boolean) => void;
  onRevokeAdmin: () => void;
  onDismissSetupViaApi: () => void;
  isDeviceBooted: boolean;
  onNavigateToStaging: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

export const DeviceAdminView: React.FC<DeviceAdminViewProps> = ({
  selectedProfile,
  adminState,
  onRequestAdmin,
  onGrantAdmin,
  onRevokeAdmin,
  onDismissSetupViaApi,
  onNavigateToStaging,
  onLogTelemetry,
}) => {
  const [activeCodeTab, setActiveCodeTab] = useState<'kotlin_manager' | 'receiver' | 'manifest' | 'xml' | 'adb'>('kotlin_manager');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [isRunning, setIsRunning] = useState<boolean>(false);

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleExecuteLiveDpm = async (
    shellCmd: string,
    onSuccess: () => void,
    successLabel: string
  ) => {
    setIsRunning(true);
    setLiveStatus(null);
    try {
      const res = await executeLiveAdbShell(shellCmd);
      if (!res.ok) {
        setLiveStatus({
          ok: false,
          message: `HARDWARE REQUIRED: ${res.error || 'Connect an Android handset via WebUSB ADB or Host Bridge.'}`,
        });
        return;
      }
      onSuccess();
      setLiveStatus({
        ok: true,
        message: `[${res.transport}] ${successLabel}: ${res.stdout.trim() || 'OK'}`,
      });
    } finally {
      setIsRunning(false);
    }
  };

  const handleGrantFullElevatedStack = async () => {
    setIsRunning(true);
    setLiveStatus(null);
    try {
      const pkg = adminState.componentName.split('/')[0] || 'com.powerstage.staging';
      const plan = buildFullElevatedStackPlan(pkg, {
        deviceAdminComponent: adminState.componentName,
        enrollDeviceOwner: !adminState.isDeviceOwner,
      });
      const res = await executeElevatedPermissionStack(plan, executeLiveAdbShell);
      if (res.succeeded === 0) {
        setLiveStatus({
          ok: false,
          message: `HARDWARE REQUIRED: ${res.results[0]?.output || 'Connect an Android handset via WebUSB ADB or Host Bridge.'}`,
        });
        return;
      }
      if (!adminState.isDeviceOwner && res.results.some((r) => r.command.startsWith('dpm set-device-owner') && r.ok)) {
        onGrantAdmin(true);
      }
      const summary = `Elevated permission stack applied: ${res.succeeded} granted, ${res.failed} skipped/restricted (${res.results[0]?.transport || 'ADB'}).`;
      setLiveStatus({ ok: res.failed === 0, message: summary });
      onLogTelemetry?.(res.failed === 0 ? 'success' : 'warn', summary);
    } finally {
      setIsRunning(false);
    }
  };

  const kotlinManagerCode = `package com.powerstage.staging

import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.util.Log

class DeviceAdminManager(private val context: Context) {

    private val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    val adminComponent = ComponentName(context, PowerStageAdminReceiver::class.java)

    companion object {
        const val REQUEST_CODE_ENABLE_ADMIN = 1001
        private const val TAG = "PowerStageDPC"
    }

    fun requestAdminPrivileges(activity: Activity) {
        val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
            putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, adminComponent)
            putExtra(
                DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                "PowerStage Pro requires Device Administrator authority to manage setup wizard activities and device provisioning."
            )
        }
        activity.startActivityForResult(intent, REQUEST_CODE_ENABLE_ADMIN)
    }

    fun isAdminActive(): Boolean = dpm.isAdminActive(adminComponent)
    fun isDeviceOwner(): Boolean = dpm.isDeviceOwnerApp(context.packageName)

    fun dismissSetupWizard(setupPackage: String = "${selectedProfile.setupPackage}"): Boolean {
        if (!isAdminActive()) return false
        return try {
            try {
                dpm.setSecureSetting(adminComponent, Settings.Secure.USER_SETUP_COMPLETE, "1")
            } catch (e: SecurityException) {
                Log.w(TAG, "setSecureSetting requires Device Owner: \${e.message}")
            }
            if (isDeviceOwner()) {
                dpm.setApplicationHidden(adminComponent, setupPackage, true)
            }
            val homeIntent = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            context.startActivity(homeIntent)
            true
        } catch (e: Exception) {
            Log.e(TAG, "Error dismissing setup wizard: \${e.message}", e)
            false
        }
    }

    fun removeAdmin() {
        if (isAdminActive()) dpm.removeActiveAdmin(adminComponent)
    }
}`;

  const receiverCode = `package com.powerstage.staging

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

class PowerStageAdminReceiver : DeviceAdminReceiver() {
    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
        Log.i("PowerStageReceiver", "Device Administrator privileges GRANTED.")
    }

    override fun onDisabled(context: Context, intent: Intent) {
        super.onDisabled(context, intent)
        Log.w("PowerStageReceiver", "Device Administrator privileges REVOKED.")
    }

    override fun onProfileProvisioningComplete(context: Context, intent: Intent) {
        super.onProfileProvisioningComplete(context, intent)
        DeviceAdminManager(context).dismissSetupWizard()
    }
}`;

  const manifestCode = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.powerstage.staging">

    <uses-permission android:name="android.permission.MANAGE_DEVICE_ADMINS" />
    <uses-permission android:name="android.permission.WRITE_SECURE_SETTINGS" />
    <uses-permission android:name="android.permission.WRITE_SETTINGS" />
    <uses-permission android:name="android.permission.PACKAGE_USAGE_STATS" />
    <uses-permission android:name="android.permission.DUMP" />
    <uses-permission android:name="android.permission.READ_LOGS" />
    <uses-permission android:name="android.permission.CHANGE_CONFIGURATION" />
    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
    <uses-permission android:name="android.permission.MANAGE_EXTERNAL_STORAGE" />
    <uses-permission android:name="android.permission.QUERY_ALL_PACKAGES" />

    <application
        android:allowBackup="false"
        android:label="PowerStage Pro DPC"
        android:theme="@style/Theme.AppCompat.Light.NoActionBar">

        <receiver
            android:name=".PowerStageAdminReceiver"
            android:description="@string/admin_description"
            android:label="@string/admin_label"
            android:permission="android.permission.BIND_DEVICE_ADMIN"
            android:exported="true">
            <meta-data
                android:name="android.app.device_admin"
                android:resource="@xml/device_admin_policies" />
            <intent-filter>
                <action android:name="android.app.action.DEVICE_ADMIN_ENABLED" />
                <action android:name="android.app.action.DEVICE_ADMIN_DISABLED" />
                <action android:name="android.app.action.PROFILE_PROVISIONING_COMPLETE" />
            </intent-filter>
        </receiver>
    </application>
</manifest>`;

  const xmlPoliciesCode = `<?xml version="1.0" encoding="utf-8"?>
<device-admin xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-policies>
        <limit-password />
        <watch-login />
        <reset-password />
        <force-lock />
        <wipe-data />
        <expire-password />
        <encrypted-storage />
        <disable-camera />
        <disable-keyguard-features />
    </uses-policies>
</device-admin>`;

  const adbCommandsCode = `# 1. Install PowerStage Pro APK to physical handset
adb install -r -t powerstage-dpc.apk

# 2. Grant Device Administrator privileges via ADB Shell
adb shell dpm set-active-admin com.powerstage.staging/.PowerStageAdminReceiver

# 3. Set as Device Owner (device must have zero active accounts):
adb shell dpm set-device-owner com.powerstage.staging/.PowerStageAdminReceiver

# 4. Verify Active Admin and Device Owner status:
adb shell dumpsys device_policy | grep -E "Device Owner|AdminComponent"`;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-[#0071e3] text-xs font-semibold">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Android Enterprise &amp; Device Administration API</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              Device Policy Controller (DPC) &amp; Admin Privileges
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-2xl leading-relaxed">
              Provision standard Android <code className="text-[#0071e3] font-mono">DevicePolicyManager</code> authority on connected hardware and invoke <code className="text-emerald-700 font-mono">setApplicationHidden()</code> without root.
            </p>
          </div>

          <button
            type="button"
            onClick={onNavigateToStaging}
            className="px-4 py-2.5 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold shadow-sm transition-colors flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <Smartphone className="w-4 h-4" />
            <span>Open Staging Hub</span>
          </button>
        </div>
      </div>

      {liveStatus && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-mono flex items-center gap-2 ${
            liveStatus.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {liveStatus.ok ? <ShieldCheck className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{liveStatus.message}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Live Hardware Admin State & Controls */}
        <div className="lg:col-span-5 space-y-4">
          <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Settings className="w-4 h-4 text-[#0071e3]" />
                <span>Device Administration Status</span>
              </h3>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${
                  adminState.isActive
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}
              >
                {adminState.isActive ? (adminState.isDeviceOwner ? 'Device Owner' : 'Active Admin') : 'Not Granted'}
              </span>
            </div>

            <div className="space-y-2 text-xs font-mono">
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                <span className="text-slate-500">Receiver Component:</span>
                <span className="text-[#0071e3] font-semibold truncate max-w-[200px]" title={adminState.componentName}>
                  {adminState.componentName}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                <span className="text-slate-500">Target Setup Package:</span>
                <span className="text-emerald-700 font-semibold">{selectedProfile.setupPackage}</span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                <span className="text-slate-500">Authority Level:</span>
                <span className={adminState.isDeviceOwner ? 'text-purple-700 font-bold' : adminState.isActive ? 'text-blue-700 font-bold' : 'text-slate-500'}>
                  {adminState.isDeviceOwner ? 'Device Owner (Full MDM)' : adminState.isActive ? 'Standard Device Admin' : 'Unprivileged'}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                <span className="text-slate-500">Setup Hidden via API:</span>
                <span className={adminState.hiddenPackages.includes(selectedProfile.setupPackage) ? 'text-emerald-700 font-bold' : 'text-slate-500'}>
                  {adminState.hiddenPackages.includes(selectedProfile.setupPackage) ? 'YES (Dismissed)' : 'NO'}
                </span>
              </div>
            </div>

            <div className="pt-2 space-y-2">
              <label className="text-[11px] font-bold text-slate-600 block uppercase tracking-wider">
                Live ADB Hardware DPM Actions:
              </label>

              {!adminState.isActive ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() =>
                      void handleExecuteLiveDpm(
                        `dpm set-active-admin ${adminState.componentName}`,
                        onRequestAdmin,
                        'Active Admin set'
                      )
                    }
                    className="py-2.5 px-3 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] disabled:opacity-50 text-white font-semibold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>Set Active Admin</span>
                  </button>

                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() =>
                      void handleExecuteLiveDpm(
                        `dpm set-device-owner ${adminState.componentName}`,
                        () => onGrantAdmin(true),
                        'Device Owner bound'
                      )
                    }
                    className="py-2.5 px-3 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-semibold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <Zap className="w-4 h-4" />
                    <span>Set Device Owner</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() =>
                      void handleExecuteLiveDpm(
                        `pm hide ${selectedProfile.setupPackage} && settings put secure user_setup_complete 1 && am start -a android.intent.action.MAIN -c android.intent.category.HOME`,
                        onDismissSetupViaApi,
                        'Setup wizard hidden & home launched'
                      )
                    }
                    className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Dismiss Setup Wizard on Hardware</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    {!adminState.isDeviceOwner ? (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() =>
                          void handleExecuteLiveDpm(
                            `dpm set-device-owner ${adminState.componentName}`,
                            () => onGrantAdmin(true),
                            'Promoted to Device Owner'
                          )
                        }
                        className="py-2 px-3 rounded-xl bg-purple-50 hover:bg-purple-100 border border-purple-200 text-purple-700 font-semibold text-xs transition-colors flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Zap className="w-3.5 h-3.5" />
                        <span>Promote Owner</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() =>
                          void handleExecuteLiveDpm(
                            'dpm list-owners',
                            () => onGrantAdmin(false),
                            'Checked active DPM owners'
                          )
                        }
                        className="py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 font-semibold text-xs transition-colors flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>Query Owners</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() =>
                        void handleExecuteLiveDpm(
                          `dpm remove-active-admin ${adminState.componentName}`,
                          onRevokeAdmin,
                          'Removed active admin'
                        )
                      }
                      className="py-2 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-semibold text-xs transition-colors flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      <span>Remove Admin</span>
                    </button>
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={isRunning}
                onClick={() => void handleGrantFullElevatedStack()}
                className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Grant Full Elevated Stack (DPC + Protected ADB + AppOps + Doze)</span>
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-[11px] text-slate-700 space-y-1.5 leading-relaxed">
              <div className="flex items-center gap-1.5 font-semibold text-[#0071e3]">
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>How DevicePolicyManager dismisses setup:</span>
              </div>
              <p>
                1. <strong>Request Intent:</strong> App launches <code className="text-[#0071e3] font-mono">ACTION_ADD_DEVICE_ADMIN</code> to bind receiver.
              </p>
              <p>
                2. <strong>Device Owner Power:</strong> Via <code className="text-[#0071e3] font-mono">dpm set-device-owner</code> or Zero-Touch QR, the DPC invokes <code className="text-emerald-700 font-mono">dpm.setApplicationHidden(admin, &quot;{selectedProfile.setupPackage}&quot;, true)</code>.
              </p>
              <p>
                3. <strong>Seamless Home Launch:</strong> Android deactivates the OOBE stack and opens Launcher.
              </p>
            </div>
          </div>
        </div>

        {/* Right Column: Kotlin / XML / ADB Reference Code */}
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-slate-200 text-xs font-medium">
            {[
              { id: 'kotlin_manager' as const, label: 'DeviceAdminManager.kt', icon: Code2 },
              { id: 'receiver' as const, label: 'DeviceAdminReceiver.kt', icon: ShieldCheck },
              { id: 'manifest' as const, label: 'AndroidManifest.xml', icon: FileText },
              { id: 'xml' as const, label: 'device_admin_policies.xml', icon: Layers },
              { id: 'adb' as const, label: 'ADB Commands', icon: Terminal },
            ].map(t => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveCodeTab(t.id)}
                  className={`px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5 ${
                    activeCodeTab === t.id
                      ? 'bg-[#0071e3] text-white font-semibold'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          <div className="relative rounded-xl bg-white border border-slate-200 overflow-hidden shadow-sm">
            <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-mono font-semibold text-slate-700">
                {activeCodeTab === 'kotlin_manager' && 'DeviceAdminManager.kt'}
                {activeCodeTab === 'receiver' && 'PowerStageAdminReceiver.kt'}
                {activeCodeTab === 'manifest' && 'AndroidManifest.xml'}
                {activeCodeTab === 'xml' && 'res/xml/device_admin_policies.xml'}
                {activeCodeTab === 'adb' && 'ADB Terminal Provisioning'}
              </span>

              <button
                type="button"
                onClick={() => {
                  const text =
                    activeCodeTab === 'kotlin_manager' ? kotlinManagerCode :
                    activeCodeTab === 'receiver' ? receiverCode :
                    activeCodeTab === 'manifest' ? manifestCode :
                    activeCodeTab === 'xml' ? xmlPoliciesCode :
                    adbCommandsCode;
                  copyToClipboard(text, activeCodeTab);
                }}
                className="px-2.5 py-1 text-xs text-slate-700 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-100 rounded transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                {copiedKey === activeCodeTab ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-700 font-semibold">Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <pre className="p-4 text-xs font-mono bg-slate-50 text-slate-800 overflow-x-auto max-h-[460px] leading-relaxed">
              <code>
                {activeCodeTab === 'kotlin_manager' && kotlinManagerCode}
                {activeCodeTab === 'receiver' && receiverCode}
                {activeCodeTab === 'manifest' && manifestCode}
                {activeCodeTab === 'xml' && xmlPoliciesCode}
                {activeCodeTab === 'adb' && adbCommandsCode}
              </code>
            </pre>
          </div>
        </div>
      </div>

      <TestDpcConsolePanel
        selectedProfile={selectedProfile}
        adminState={adminState}
        onLogTelemetry={onLogTelemetry}
      />
    </div>
  );
};
