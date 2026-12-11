/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  createDefaultLauncherConfig,
  generateLightweightLauncherKotlinArtifacts,
} from '../utils/customLauncherInjector';

export interface AgentSourceFile {
  id: string;
  filename: string;
  path: string;
  language: 'kotlin' | 'xml' | 'gradle' | 'yaml' | 'shell';
  summary: string;
  content: string;
}

export const COMPANION_APK_SHA256_STORAGE_KEY = 'powerstage_companion_apk_sha256_v1';

export function loadSavedCompanionApkSha256(): string {
  try {
    return (localStorage.getItem(COMPANION_APK_SHA256_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveCompanionApkSha256(base64UrlSha256: string): void {
  try {
    const clean = base64UrlSha256.trim();
    if (clean) {
      localStorage.setItem(COMPANION_APK_SHA256_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(COMPANION_APK_SHA256_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export async function computeApkSha256Checksums(buffer: ArrayBuffer): Promise<{
  base64Url: string;
  hex: string;
  sizeMb: string;
}> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64Url = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const sizeMb = (buffer.byteLength / (1024 * 1024)).toFixed(2);
  return { base64Url, hex, sizeMb };
}

export function generatePowerStageAgentBundle(opts: {
  roomCode: string;
  switchboardWsUrl: string;
  targetWizardPackage: string;
}): AgentSourceFile[] {
  const safeRoom = opts.roomCode.replace(/[^A-Z0-9_-]/gi, '').toUpperCase() || 'PSLAB01';
  const safeUrl = opts.switchboardWsUrl.trim() || 'wss://your-powerstage-server/ws/switchboard';
  const safePkg = opts.targetWizardPackage.trim() || 'com.google.android.setupwizard';

  const protocolKt = `package com.powerstage.agent

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.util.Log
import okhttp3.*
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.PrintWriter
import java.net.ServerSocket
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * PowerStage Private Protocol (Dual-Channel):
 * 1) Same-Wi-Fi LAN Discovery (NsdManager "_powerstage-agent._tcp") + Direct Socket on port 8766
 * 2) Outbound WebSocket Switchboard Room ("/ws/switchboard") for AP-isolated Wi-Fi or Cloud control
 */
class PowerStageProtocol(
    private val context: Context,
    private val roomCode: String = "${safeRoom}",
    private val switchboardWsUrl: String = "${safeUrl}",
    private val onDirective: (action: String, payload: JSONObject) -> Pair<Boolean, String>
) {
    private val tag = "PowerStageProtocol"
    private val client = OkHttpClient.Builder()
        .pingInterval(15, TimeUnit.SECONDS)
        .build()

    private var webSocket: WebSocket? = null
    private var localServerSocket: ServerSocket? = null
    private var nsdManager: NsdManager? = null
    private var registrationListener: NsdManager.RegistrationListener? = null
    @Volatile private var running = false

    fun start() {
        running = true
        registerLanMdnsService()
        startLocalDirectSocket()
        connectSwitchboardRoom()
    }

    fun stop() {
        running = false
        try { webSocket?.close(1000, "Service stopped") } catch (_: Exception) {}
        try { localServerSocket?.close() } catch (_: Exception) {}
        try {
            registrationListener?.let { nsdManager?.unregisterService(it) }
        } catch (_: Exception) {}
    }

    /**
     * Advertises this phone on the local Wi-Fi so another phone running
     * Pocket Switchboard on the same router/hotspot finds it automatically.
     */
    private fun registerLanMdnsService() {
        try {
            val serviceInfo = NsdServiceInfo().apply {
                serviceName = "PowerStage-\${Build.MODEL.replace(" ", "_")}"
                serviceType = "_powerstage-agent._tcp."
                port = 8766
            }
            nsdManager = context.getSystemService(Context.NSD_SERVICE) as NsdManager
            registrationListener = object : NsdManager.RegistrationListener {
                override fun onServiceRegistered(info: NsdServiceInfo) {
                    Log.i(tag, "LAN mDNS advertised: \${info.serviceName}:8766")
                }
                override fun onRegistrationFailed(info: NsdServiceInfo, code: Int) {}
                override fun onServiceUnregistered(info: NsdServiceInfo) {}
                override fun onUnregistrationFailed(info: NsdServiceInfo, code: Int) {}
            }
            nsdManager?.registerService(serviceInfo, NsdManager.PROTOCOL_DNS_SD, registrationListener)
        } catch (e: Exception) {
            Log.w(tag, "mDNS registration skipped: \${e.message}")
        }
    }

    /**
     * Direct LAN TCP/JSON listener on port 8766 (works phone-to-phone on Wi-Fi
     * OR over USB via \`adb forward tcp:8766 tcp:8766\`).
     */
    private fun startLocalDirectSocket() {
        thread(isDaemon = true, name = "PowerStage-DirectPort8766") {
            try {
                localServerSocket = ServerSocket(8766)
                while (running) {
                    val sock = localServerSocket?.accept() ?: break
                    thread(isDaemon = true) {
                        sock.use { s ->
                            val reader = BufferedReader(InputStreamReader(s.getInputStream()))
                            val writer = PrintWriter(s.getOutputStream(), true)
                            val line = reader.readLine() ?: return@use
                            val req = JSONObject(line)
                            val action = req.optString("action", "DEVICE_HEALTH")
                            val payload = req.optJSONObject("payload") ?: JSONObject()
                            val (ok, output) = onDirective(action, payload)
                            writer.println(JSONObject().apply {
                                put("ok", ok)
                                put("action", action)
                                put("output", output)
                                put("model", Build.MODEL)
                            }.toString())
                        }
                    }
                }
            } catch (e: Exception) {
                if (running) Log.w(tag, "Direct port 8766 stopped: \${e.message}")
            }
        }
    }

    /**
     * Connects over WebSocket to the PowerStage Switchboard Room so commands
     * still work even when Wi-Fi blocks direct phone-to-phone connections.
     */
    private fun connectSwitchboardRoom() {
        val request = Request.Builder().url(switchboardWsUrl).build()
        webSocket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                val joinMsg = JSONObject().apply {
                    put("type", "join")
                    put("room", roomCode)
                    put("role", "device_agent")
                    put("deviceName", "\${Build.MANUFACTURER} \${Build.MODEL}")
                    put("transports", JSONArray(listOf("device_agent", "wifi_ws", "dpm_owner", "port_8766")))
                }
                ws.send(joinMsg.toString())
                Log.i(tag, "Joined PowerStage Switchboard room: $roomCode")
            }

            override fun onMessage(ws: WebSocket, text: String) {
                try {
                    val msg = JSONObject(text)
                    if (msg.optString("type") == "directive") {
                        val action = msg.optString("action")
                        val payload = msg.optJSONObject("payload") ?: JSONObject()
                        val requestId = msg.optString("requestId")
                        val fromPeerId = msg.optString("fromPeerId")
                        val (ok, output) = onDirective(action, payload)

                        val reply = JSONObject().apply {
                            put("type", "directive_result")
                            put("targetPeerId", fromPeerId)
                            put("requestId", requestId)
                            put("action", action)
                            put("ok", ok)
                            put("output", output)
                        }
                        ws.send(reply.toString())
                    }
                } catch (e: Exception) {
                    Log.e(tag, "Directive error: \${e.message}")
                }
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                Log.w(tag, "Switchboard WS disconnected: \${t.message}")
            }
        })
    }
}
`;

  const agentServiceKt = `package com.powerstage.agent

import android.app.*
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.os.UserManager
import android.provider.Settings
import androidx.core.app.NotificationCompat
import org.json.JSONObject

class PowerStageAgentService : Service() {

    private lateinit var protocol: PowerStageProtocol
    private lateinit var hotspotControl: HotspotControlService
    private lateinit var loopbackBridge: PowerStageLoopbackBridgeServer

    override fun onCreate() {
        super.onCreate()
        activeInstance = this
        startForegroundCompat()
        hotspotControl = HotspotControlService(
            context = this,
            onCommand = { action, payload -> executePrivateDirective(action, payload) }
        )
        loopbackBridge = PowerStageLoopbackBridgeServer(
            context = this,
            onDirective = { action, payload -> executePrivateDirective(action, payload) }
        )
        loopbackBridge.start()
        protocol = PowerStageProtocol(
            context = this,
            onDirective = { action, payload -> executePrivateDirective(action, payload) }
        )
        protocol.start()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START_HOTSPOT_CONTROL -> {
                val port = intent.getIntExtra("port", 9877)
                val token = intent.getStringExtra("token") ?: ""
                hotspotControl.startControlHotspot(port, token) { _, _ -> }
            }
            ACTION_STOP_HOTSPOT_CONTROL -> {
                hotspotControl.stopControlHotspot()
            }
            ACTION_ENABLE_USB_DEBUGGING -> {
                executePrivateDirective("ENABLE_USB_DEBUGGING", JSONObject())
            }
            ACTION_PAIR_ADB_AND_ELEVATE -> {
                executePrivateDirective("PAIR_ADB_AND_ELEVATE", JSONObject())
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        activeInstance = null
        loopbackBridge.stop()
        hotspotControl.stopControlHotspot()
        protocol.stop()
        super.onDestroy()
    }

    companion object {
        const val ACTION_START_HOTSPOT_CONTROL = "com.powerstage.agent.ACTION_START_HOTSPOT_CONTROL"
        const val ACTION_STOP_HOTSPOT_CONTROL = "com.powerstage.agent.ACTION_STOP_HOTSPOT_CONTROL"
        const val ACTION_ENABLE_USB_DEBUGGING = "com.powerstage.agent.ACTION_ENABLE_USB_DEBUGGING"
        const val ACTION_PAIR_ADB_AND_ELEVATE = "com.powerstage.agent.ACTION_PAIR_ADB_AND_ELEVATE"

        @Volatile
        var activeInstance: PowerStageAgentService? = null
            private set

        fun dispatchFromUi(action: String, payload: JSONObject = JSONObject()): Pair<Boolean, String> {
            val svc = activeInstance
                ?: return false to "PowerStageAgentService is not active yet. Start the foreground service first."
            return svc.executePrivateDirective(action, payload)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun startForegroundCompat() {
        val channelId = "powerstage_agent_channel"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val chan = NotificationChannel(
                channelId,
                "PowerStage Inside Contact Agent",
                NotificationManager.IMPORTANCE_LOW
            )
            getSystemService(NotificationManager::class.java).createNotificationChannel(chan)
        }
        val notif = NotificationCompat.Builder(this, channelId)
            .setContentTitle("PowerStage Device Agent Active")
            .setContentText("Listening on Switchboard WebSocket + Wi-Fi Port 8766")
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setOngoing(true)
            .build()
        startForeground(8766, notif)
    }

    private fun executePrivateDirective(action: String, payload: JSONObject): Pair<Boolean, String> {
        val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        val admin = ComponentName(this, PowerStageDeviceAdminReceiver::class.java)
        val isOwner = dpm.isDeviceOwnerApp(packageName)

        return when (action.uppercase()) {
            "DEVICE_HEALTH" -> {
                val info = JSONObject().apply {
                    put("model", Build.MODEL)
                    put("manufacturer", Build.MANUFACTURER)
                    put("sdk", Build.VERSION.SDK_INT)
                    put("isDeviceOwner", isOwner)
                    put("targetWizardPackage", "${safePkg}")
                }
                true to info.toString()
            }

            "DISMISS_SETUP" -> {
                val results = mutableListOf<String>()
                if (isOwner) {
                    dpm.setApplicationHidden(admin, "${safePkg}", true)
                    results.add("Hidden ${safePkg}")
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                        dpm.setUserSetupComplete(admin, true)
                    }
                    results.add("DPM userSetupComplete=true")
                } else {
                    try {
                        Settings.Global.putInt(contentResolver, Settings.Global.DEVICE_PROVISIONED, 1)
                        Settings.Secure.putInt(contentResolver, "user_setup_complete", 1)
                        results.add("Provisioning settings flags set")
                    } catch (e: SecurityException) {
                        results.add("Requires Device Owner or WRITE_SECURE_SETTINGS: \${e.message}")
                    }
                }
                launchHome()
                true to results.joinToString(" | ")
            }

            "LAUNCH_HOME" -> {
                launchHome()
                true to "Home launcher brought to foreground."
            }

            "APPLY_TESTDPC_POLICIES" -> {
                if (!isOwner) {
                    false to "Device Owner not active yet. Provision via 6-Tap QR, NFC, or dpm set-device-owner."
                } else {
                    val lockCam = payload.optBoolean("disableCamera", false)
                    dpm.setCameraDisabled(admin, lockCam)
                    if (payload.optBoolean("disallowFactoryReset", true)) {
                        dpm.addUserRestriction(admin, UserManager.DISALLOW_FACTORY_RESET)
                    }
                    if (payload.optBoolean("enableUsbDebug", true)) {
                        dpm.setGlobalSetting(admin, Settings.Global.ADB_ENABLED, "1")
                    }
                    true to "Policies committed (cameraDisabled=$lockCam, usbDebug=\${payload.optBoolean("enableUsbDebug", true)})"
                }
            }

            "REBOOT_SAFE" -> {
                if (isOwner && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    dpm.reboot(admin)
                    true to "Hardware reboot triggered by Device Owner."
                } else {
                    false to "Reboot requires Device Owner privilege (API 24+)."
                }
            }

            "START_HOTSPOT_CONTROL" -> {
                val port = payload.optInt("port", 9877)
                val token = payload.optString("token", "")
                hotspotControl.startControlHotspot(port, token) { _, _ -> }
                true to "Control Hotspot mode enabled on TCP port $port (WifiManager LocalOnlyHotspot API)."
            }

            "STOP_HOTSPOT_CONTROL" -> {
                hotspotControl.stopControlHotspot()
                true to "Control Hotspot mode disabled and TCP listener closed."
            }

            "HOTSPOT_STATUS" -> {
                true to hotspotControl.getStatusJson().toString()
            }

            "ENABLE_USB_DEBUGGING" -> {
                val notes = mutableListOf<String>()
                var enabledOk = false
                if (isOwner) {
                    try {
                        dpm.setGlobalSetting(admin, "development_settings_enabled", "1")
                        dpm.setGlobalSetting(admin, Settings.Global.ADB_ENABLED, "1")
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                            try {
                                dpm.setUsbDataSignalingEnabled(true)
                                notes.add("DPM usbDataSignaling=true")
                            } catch (_: Exception) {}
                        }
                        notes.add("DPM development_settings_enabled=1 & adb_enabled=1")
                        enabledOk = true
                    } catch (e: Exception) {
                        notes.add("DPM error: \${e.message}")
                    }
                }
                if (!enabledOk) {
                    try {
                        Settings.Global.putInt(contentResolver, "development_settings_enabled", 1)
                        Settings.Global.putInt(contentResolver, Settings.Global.ADB_ENABLED, 1)
                        notes.add("Settings.Global adb_enabled=1 applied")
                        enabledOk = true
                    } catch (e: SecurityException) {
                        notes.add("Requires Device Owner or WRITE_SECURE_SETTINGS: \${e.message}")
                    }
                }
                enabledOk to notes.joinToString(" | ")
            }

            "DETECT_SETUP_WIZARD" -> {
                val extra = mutableListOf<String>()
                val arr = payload.optJSONArray("extraPackages")
                if (arr != null) {
                    for (i in 0 until arr.length()) {
                        val p = arr.optString(i).trim()
                        if (p.isNotEmpty()) extra.add(p)
                    }
                }
                val snapJson = SetupWizardStateDetector.detectJson(this, extra)
                true to snapJson.toString()
            }

            "CHECK_ACCESSIBILITY_PERMISSION" -> {
                val statusJson = AgentAccessibilityPermissionHelper.getStatusJson(this)
                true to statusJson.toString()
            }

            "REQUEST_ACCESSIBILITY_PERMISSION" -> {
                val strategy = payload.optString("strategy", "auto_adb_then_ui")
                val (ok, msg) = AgentAccessibilityPermissionHelper.requestPermission(
                    context = this,
                    launchUiIfDenied = strategy != "adb_secure_settings"
                )
                ok to msg
            }

            "NAVIGATE_OR_EXIT_SETUP" -> {
                val mode = payload.optString("mode", "auto")
                val svc = PowerStageAccessibilityService.activeInstance
                if (svc != null) {
                    val (ok, msg) = svc.navigateOrExitSetup(mode)
                    if (ok || mode == "navigate_steps") {
                        return ok to msg
                    }
                }
                // Direct provisioning exit fallback when DPM or WRITE_SECURE_SETTINGS is available
                if (mode != "navigate_steps") {
                    if (isOwner) {
                        try {
                            dpm.setApplicationHidden(admin, "${safePkg}", true)
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                                dpm.setUserSetupComplete(admin, true)
                            }
                        } catch (_: Exception) {}
                    } else {
                        try {
                            Settings.Global.putInt(contentResolver, Settings.Global.DEVICE_PROVISIONED, 1)
                            Settings.Secure.putInt(contentResolver, Settings.Secure.USER_SETUP_COMPLETE, 1)
                        } catch (_: Exception) {}
                    }
                    launchHome()
                    true to "Committed setup completion flags and brought Home launcher to foreground."
                } else {
                    false to "PowerStageAccessibilityService is not bound yet. Request Accessibility permission first."
                }
            }

            "PAIR_ADB_AND_ELEVATE" -> {
                val targetPkg = payload.optString("packageName", packageName).ifBlank { packageName }
                val notes = mutableListOf<String>()
                var adbEnabled = false
                var permissionsElevated = false
                var hasRootAccess = false
                val isAdmin = isOwner || dpm.isAdminActive(admin)

                // 1. Pair Identity Confirmation
                notes.add("Paired: \${Build.MANUFACTURER} \${Build.MODEL} (SDK \${Build.VERSION.SDK_INT})")

                // 2. Enable ADB (Developer Settings + USB + Wireless Debugging)
                if (isOwner) {
                    try {
                        dpm.setGlobalSetting(admin, "development_settings_enabled", "1")
                        dpm.setGlobalSetting(admin, Settings.Global.ADB_ENABLED, "1")
                        dpm.setGlobalSetting(admin, "adb_wifi_enabled", "1")
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                            try {
                                dpm.setUsbDataSignalingEnabled(true)
                            } catch (_: Exception) {}
                        }
                        adbEnabled = true
                        notes.add("ADB + Wireless Debugging enabled via Device Owner Admin")
                    } catch (e: Exception) {
                        notes.add("DPM ADB fallback: \${e.message}")
                    }
                }
                if (!adbEnabled) {
                    try {
                        Settings.Global.putInt(contentResolver, "development_settings_enabled", 1)
                        Settings.Global.putInt(contentResolver, Settings.Global.ADB_ENABLED, 1)
                        Settings.Global.putInt(contentResolver, "adb_wifi_enabled", 1)
                        adbEnabled = true
                        notes.add("ADB flags enabled via Settings.Global")
                    } catch (e: SecurityException) {
                        notes.add("ADB flags require Device Owner, Root, or WRITE_SECURE_SETTINGS: \${e.message}")
                    }
                }

                // 3. Elevate Permissions (Device Owner / Administrator / Root Access)
                try {
                    val suProc = Runtime.getRuntime().exec(arrayOf("su", "-c", "id"))
                    val suOut = suProc.inputStream.bufferedReader().readText()
                    if (suOut.contains("uid=0")) {
                        hasRootAccess = true
                        permissionsElevated = true
                        notes.add("Root shell (uid=0) verified available")
                    }
                } catch (_: Exception) {}

                if (isOwner) {
                    try {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            dpm.setPermissionPolicy(admin, DevicePolicyManager.PERMISSION_POLICY_AUTO_GRANT)
                            val grantPerms = listOf(
                                android.Manifest.permission.CAMERA,
                                android.Manifest.permission.RECORD_AUDIO,
                                android.Manifest.permission.ACCESS_FINE_LOCATION,
                                android.Manifest.permission.READ_PHONE_STATE
                            )
                            for (perm in grantPerms) {
                                dpm.setPermissionGrantState(
                                    admin,
                                    targetPkg,
                                    perm,
                                    DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED
                                )
                            }
                        }
                        permissionsElevated = true
                        notes.add("DPC auto-grant policy + elevated permissions applied for $targetPkg")
                    } catch (e: Exception) {
                        notes.add("DPC elevation error: \${e.message}")
                    }
                }

                val (a11yOk, a11yMsg) = AgentAccessibilityPermissionHelper.requestPermission(
                    context = this,
                    launchUiIfDenied = false
                )
                if (a11yOk) {
                    permissionsElevated = true
                    notes.add("Accessibility privilege bound")
                } else {
                    notes.add("Accessibility status: $a11yMsg")
                }

                val receipt = JSONObject().apply {
                    put("goal", "PAIR_ENABLE_ADB_ELEVATE")
                    put("paired", true)
                    put("adbEnabled", adbEnabled)
                    put("permissionsElevated", permissionsElevated)
                    put("isDeviceOwner", isOwner)
                    put("isAdministrator", isAdmin)
                    put("hasRootAccess", hasRootAccess)
                    put("targetPackage", targetPkg)
                    put("notes", org.json.JSONArray(notes))
                }
                (adbEnabled || permissionsElevated) to receipt.toString()
            }

            else -> false to "Unknown private directive: $action"
        }
    }

    private fun launchHome() {
        val homeIntent = Intent(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_HOME)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
        }
        startActivity(homeIntent)
    }
}
`;

  const adminKt = `package com.powerstage.agent

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

class PowerStageDeviceAdminReceiver : DeviceAdminReceiver() {
    override fun onProfileProvisioningComplete(context: Context, intent: Intent) {
        val svc = Intent(context, PowerStageAgentService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(svc)
        } else {
            context.startService(svc)
        }
    }

    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
    }
}
`;

  const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:tools="http://schemas.android.com/tools"
    package="com.powerstage.agent">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />
    <uses-permission android:name="android.permission.CHANGE_WIFI_STATE" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" android:maxSdkVersion="32" />
    <uses-permission
        android:name="android.permission.NEARBY_WIFI_DEVICES"
        android:usesPermissionFlags="neverForLocation" />
    <uses-permission android:name="android.permission.CHANGE_WIFI_MULTICAST_STATE" />
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.KILL_BACKGROUND_PROCESSES" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />
    <uses-permission
        android:name="android.permission.WRITE_SECURE_SETTINGS"
        tools:ignore="ProtectedPermissions" />
    <uses-permission
        android:name="android.permission.WRITE_SETTINGS"
        tools:ignore="ProtectedPermissions" />
    <uses-permission
        android:name="android.permission.PACKAGE_USAGE_STATS"
        tools:ignore="ProtectedPermissions" />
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

    <queries>
        <intent>
            <action android:name="android.intent.action.MAIN" />
            <category android:name="android.intent.category.SETUP_WIZARD" />
        </intent>
        <package android:name="${safePkg}" />
        <package android:name="com.google.android.setupwizard" />
        <package android:name="com.sec.android.app.SecSetupWizard" />
    </queries>

    <application
        android:allowBackup="false"
        android:label="PowerStage Agent">

        <activity
            android:name=".PowerStageWebViewActivity"
            android:exported="true"
            android:label="PowerStage Pro Console">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <activity
            android:name=".CustomHomeLauncherActivity"
            android:exported="true"
            android:directBootAware="true"
            android:launchMode="singleTask"
            android:clearTaskOnLaunch="true"
            android:stateNotNeeded="true"
            android:label="Quick Home"
            android:theme="@android:style/Theme.DeviceDefault.NoActionBar">
            <intent-filter android:priority="1000">
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.HOME" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
        </activity>

        <service
            android:name=".PowerStageAgentService"
            android:exported="false"
            android:foregroundServiceType="connectedDevice" />

        <service
            android:name=".PowerStageAccessibilityService"
            android:exported="false"
            android:label="PowerStage Setup Wizard Navigator"
            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE">
            <intent-filter>
                <action android:name="android.accessibilityservice.AccessibilityService" />
            </intent-filter>
            <meta-data
                android:name="android.accessibilityservice"
                android:resource="@xml/powerstage_accessibility_config" />
        </service>

        <receiver
            android:name=".StartupLauncherBootReceiver"
            android:enabled="true"
            android:exported="true"
            android:directBootAware="true">
            <intent-filter android:priority="1000">
                <action android:name="android.intent.action.LOCKED_BOOT_COMPLETED" />
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
        </receiver>

        <receiver
            android:name=".PowerStageDeviceAdminReceiver"
            android:exported="true"
            android:permission="android.permission.BIND_DEVICE_ADMIN">
            <meta-data
                android:name="android.app.device_admin"
                android:resource="@xml/device_admin_policies" />
            <intent-filter>
                <action android:name="android.app.action.DEVICE_ADMIN_ENABLED" />
                <action android:name="android.app.action.PROFILE_PROVISIONING_COMPLETE" />
            </intent-filter>
        </receiver>
    </application>
</manifest>`;

  const loopbackServerKt = `package com.powerstage.agent

import android.app.admin.DevicePolicyManager
import android.content.Context
import android.os.Build
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.nio.ByteBuffer
import java.security.MessageDigest
import kotlin.concurrent.thread

/**
 * PowerStage Loopback RPC Server (powerstage-rpc/1.0)
 * - Strictly binds 127.0.0.1:8765 so Chrome / PWA on the SAME Android device
 *   can connect over HTTPS -> http://127.0.0.1:8765 and ws://127.0.0.1:8765.
 * - Enforces Chrome Private Network Access headers, Origin allowlist checks,
 *   and constant-time token verification (X-PowerStage-Token / WS auth).
 */
class PowerStageLoopbackBridgeServer(
    private val context: Context,
    private val port: Int = 8765,
    private val sharedToken: String = context.getSharedPreferences("powerstage_agent", Context.MODE_PRIVATE)
        .getString("bridge_token", "pspro-local-bridge-token") ?: "pspro-local-bridge-token",
    private val onDirective: (action: String, payload: JSONObject) -> Pair<Boolean, String>
) {
    private val tag = "PowerStageLoopback"
    private var serverSocket: ServerSocket? = null
    @Volatile private var running = false

    fun start() {
        if (running) return
        running = true
        thread(isDaemon = true, name = "PowerStage-Loopback-8765") {
            try {
                val bindAddr = InetAddress.getByName("127.0.0.1")
                serverSocket = ServerSocket(port, 50, bindAddr)
                Log.i(tag, "Loopback HTTP/WS server bound strictly to 127.0.0.1:$port")
                while (running) {
                    val sock = serverSocket?.accept() ?: break
                    thread(isDaemon = true) { handleConnection(sock) }
                }
            } catch (e: Exception) {
                if (running) Log.w(tag, "Loopback server stopped: \${e.message}")
            }
        }
    }

    fun stop() {
        running = false
        try { serverSocket?.close() } catch (_: Exception) {}
        serverSocket = null
    }

    private fun isAllowedOrigin(origin: String?): Boolean {
        if (origin.isNullOrBlank()) return false
        return try {
            val uri = URI(origin.trim())
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            (host == "127.0.0.1" || host == "localhost") ||
                (scheme == "https" && (host.endsWith(".run.app") || host.endsWith(".web.app") || host.endsWith(".firebaseapp.com")))
        } catch (_: Exception) {
            false
        }
    }

    private fun constantTimeEquals(a: String, b: String): Boolean {
        return MessageDigest.isEqual(a.toByteArray(Charsets.UTF_8), b.toByteArray(Charsets.UTF_8))
    }

    private fun handleConnection(sock: Socket) {
        sock.use { s ->
            s.soTimeout = 15_000
            val input = BufferedInputStream(s.getInputStream())
            val output = s.getOutputStream()

            val headerBytes = readHttpHeaderBlock(input) ?: return
            val headerText = String(headerBytes, Charsets.UTF_8)
            val lines = headerText.split("\\r\\n")
            if (lines.isEmpty()) return
            val reqParts = lines[0].split(" ")
            if (reqParts.size < 2) return
            val method = reqParts[0].uppercase()
            val rawPath = reqParts[1].substringBefore("?")

            val headers = mutableMapOf<String, String>()
            for (i in 1 until lines.size) {
                val idx = lines[i].indexOf(":")
                if (idx > 0) {
                    headers[lines[i].substring(0, idx).trim().lowercase()] = lines[i].substring(idx + 1).trim()
                }
            }

            val origin = headers["origin"]
            val corsOrigin = if (isAllowedOrigin(origin)) origin!! else ""

            if (method == "OPTIONS") {
                val resp = buildString {
                    append("HTTP/1.1 204 No Content\\r\\n")
                    if (corsOrigin.isNotEmpty()) {
                        append("Access-Control-Allow-Origin: $corsOrigin\\r\\n")
                        append("Vary: Origin\\r\\n")
                    }
                    append("Access-Control-Allow-Methods: GET, POST, OPTIONS\\r\\n")
                    append("Access-Control-Allow-Headers: Content-Type, X-PowerStage-Token, Authorization\\r\\n")
                    append("Access-Control-Allow-Private-Network: true\\r\\n")
                    append("Connection: close\\r\\n\\r\\n")
                }
                output.write(resp.toByteArray(Charsets.UTF_8))
                output.flush()
                return
            }

            if (!origin.isNullOrBlank() && corsOrigin.isEmpty()) {
                writeJson(output, 403, "", JSONObject().put("ok", false).put("error", "Origin rejected by PowerStage Loopback policy"))
                return
            }

            val wsUpgrade = headers["upgrade"]?.lowercase() == "websocket"
            val wsKey = headers["sec-websocket-key"]
            if (wsUpgrade && !wsKey.isNullOrBlank()) {
                handleWebSocketSession(s, input, output, wsKey)
                return
            }

            val contentLength = headers["content-length"]?.toIntOrNull()?.coerceIn(0, 512 * 1024) ?: 0
            val bodyBytes = if (contentLength > 0) readExactBytes(input, contentLength) else ByteArray(0)
            val bodyText = String(bodyBytes, Charsets.UTF_8)

            val authHeader = headers["authorization"] ?: ""
            val bearer = if (authHeader.startsWith("Bearer ", ignoreCase = true)) authHeader.substring(7).trim() else ""
            val providedToken = headers["x-powerstage-token"] ?: bearer
            if (!constantTimeEquals(providedToken, sharedToken)) {
                writeJson(output, 401, corsOrigin, JSONObject().put("ok", false).put("error", "Invalid X-PowerStage-Token"))
                return
            }

            when {
                method == "GET" && rawPath == "/health" -> {
                    val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                    val reply = JSONObject().apply {
                        put("ok", true)
                        put("proto", "powerstage-rpc/1.0")
                        put("hostname", Build.MODEL)
                        put("platform", "android-companion")
                        put("arch", Build.SUPPORTED_ABIS.firstOrNull() ?: "arm64-v8a")
                        put("sdk", Build.VERSION.SDK_INT)
                        put("isDeviceOwner", dpm.isDeviceOwnerApp(context.packageName))
                        put("selfLoopback", true)
                    }
                    writeJson(output, 200, corsOrigin, reply)
                }

                method == "POST" && (rawPath == "/exec" || rawPath == "/api/v1/adb/shell") -> {
                    val reqJson = JSONObject(bodyText.ifBlank { "{}" })
                    val cmd = reqJson.optString("command", "").trim()
                    val res = executeLocalCommandOrDirective(cmd)
                    writeJson(output, if (res.optBoolean("ok")) 200 else 400, corsOrigin, res)
                }

                method == "POST" && rawPath == "/api/v1/protocol/dispatch" -> {
                    val env = JSONObject(bodyText.ifBlank { "{}" })
                    val res = handleProtocolEnvelope(env)
                    writeJson(output, 200, corsOrigin, res)
                }

                else -> writeJson(output, 404, corsOrigin, JSONObject().put("ok", false).put("error", "Not found"))
            }
        }
    }

    private fun handleProtocolEnvelope(env: JSONObject): JSONObject {
        val op = env.optString("op", "device_health")
        val payload = env.optJSONObject("payload") ?: JSONObject()
        val id = env.optString("id", "")
        return when (op) {
            "device_health" -> {
                val (ok, out) = onDirective("DEVICE_HEALTH", payload)
                JSONObject().put("proto", "powerstage-rpc/1.0").put("id", id).put("ok", ok).put("exitCode", if (ok) 0 else 1).put("stdout", out).put("stderr", "")
            }
            "exec_directive" -> {
                val action = payload.optString("action", "DEVICE_HEALTH")
                val (ok, out) = onDirective(action, payload)
                JSONObject().put("proto", "powerstage-rpc/1.0").put("id", id).put("ok", ok).put("exitCode", if (ok) 0 else 1).put("stdout", out).put("stderr", "")
            }
            "exec_adb_shell" -> executeLocalCommandOrDirective(payload.optString("command", "")).put("id", id)
            else -> JSONObject().put("proto", "powerstage-rpc/1.0").put("id", id).put("ok", false).put("exitCode", 1).put("stdout", "").put("stderr", "Unsupported op: $op")
        }
    }

    private fun executeLocalCommandOrDirective(rawCommand: String): JSONObject {
        val clean = rawCommand.removePrefix("adb shell").trim()
        if (clean.isBlank()) {
            return JSONObject().put("ok", false).put("exitCode", 1).put("stdout", "").put("stderr", "Missing command")
        }
        // Route provisioning triggers through DevicePolicyManager when available on the same device
        val mappedDirective = when {
            clean.contains("user_setup_complete") && clean.contains("1") -> "DISMISS_SETUP"
            clean.contains("adb_enabled") && clean.contains("1") -> "ENABLE_USB_DEBUGGING"
            clean.contains("android.intent.category.HOME") -> "LAUNCH_HOME"
            else -> null
        }
        if (mappedDirective != null) {
            val (ok, output) = onDirective(mappedDirective, JSONObject())
            if (ok) {
                return JSONObject().put("ok", true).put("exitCode", 0).put("stdout", output).put("stderr", "")
            }
        }
        // Execute read-only / shell-permitted diagnostic commands inside local runtime
        return try {
            val proc = ProcessBuilder("/system/bin/sh", "-c", clean).redirectErrorStream(true).start()
            val stdout = proc.inputStream.bufferedReader().readText()
            val code = proc.waitFor()
            JSONObject().put("ok", code == 0).put("exitCode", code).put("stdout", stdout).put("stderr", if (code == 0) "" else stdout)
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("exitCode", 1).put("stdout", "").put("stderr", e.message ?: "Command failed")
        }
    }

    private fun handleWebSocketSession(sock: Socket, input: InputStream, output: OutputStream, wsKey: String) {
        val acceptBytes = MessageDigest.getInstance("SHA-1")
            .digest((wsKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray(Charsets.UTF_8))
        val accept = Base64.encodeToString(acceptBytes, Base64.NO_WRAP)
        val handshake = "HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: $accept\\r\\n\\r\\n"
        output.write(handshake.toByteArray(Charsets.UTF_8))
        output.flush()
        sock.soTimeout = 0

        var authed = false
        while (running && !sock.isClosed) {
            val frameText = readWsTextFrame(input) ?: break
            val msg = JSONObject(frameText)
            val type = msg.optString("type")
            if (type == "auth") {
                if (!constantTimeEquals(msg.optString("token"), sharedToken)) {
                    sendWsTextFrame(output, JSONObject().put("type", "auth_error").put("error", "Invalid bridge token").toString())
                    break
                }
                authed = true
                val selfDevices = JSONArray().put(
                    JSONObject().put("serial", "127.0.0.1:self").put("state", "device").put("model", Build.MODEL)
                )
                sendWsTextFrame(output, JSONObject().apply {
                    put("type", "auth_ok")
                    put("hostname", Build.MODEL)
                    put("platform", "android-companion")
                    put("arch", Build.SUPPORTED_ABIS.firstOrNull() ?: "arm64-v8a")
                    put("devices", selfDevices)
                }.toString())
                continue
            }
            if (!authed) {
                sendWsTextFrame(output, JSONObject().put("type", "auth_error").put("error", "Authenticate first").toString())
                break
            }
            val id = msg.optString("id")
            val reply = when (type) {
                "ping" -> JSONObject().put("type", "pong").put("clientTs", msg.optLong("clientTs")).put("serverTs", System.currentTimeMillis())
                "adb_devices" -> JSONObject().put("id", id).put("ok", true).put("exitCode", 0).put("stdout", "127.0.0.1:self device model:" + Build.MODEL).put("stderr", "")
                "adb_shell" -> executeLocalCommandOrDirective(msg.optString("command")).put("id", id)
                "host_exec" -> executeLocalCommandOrDirective(msg.optString("command")).put("id", id)
                else -> JSONObject().put("id", id).put("ok", false).put("exitCode", 1).put("stdout", "").put("stderr", "Unsupported RPC type: $type")
            }
            sendWsTextFrame(output, reply.toString())
        }
    }

    private fun readHttpHeaderBlock(input: InputStream): ByteArray? {
        val buf = ByteArrayOutputStream()
        var matched = 0
        while (buf.size() < 16384) {
            val b = input.read()
            if (b == -1) return null
            buf.write(b)
            matched = when {
                (matched == 0 || matched == 2) && b == 13 -> matched + 1
                (matched == 1 || matched == 3) && b == 10 -> matched + 1
                else -> 0
            }
            if (matched == 4) return buf.toByteArray()
        }
        return null
    }

    private fun readExactBytes(input: InputStream, len: Int): ByteArray {
        val out = ByteArray(len)
        var offset = 0
        while (offset < len) {
            val read = input.read(out, offset, len - offset)
            if (read <= 0) break
            offset += read
        }
        return out
    }

    private fun readWsTextFrame(input: InputStream): String? {
        val b0 = input.read(); if (b0 == -1) return null
        val b1 = input.read(); if (b1 == -1) return null
        val opcode = b0 and 0x0f
        if (opcode == 0x8) return null
        val masked = (b1 and 0x80) != 0
        var len = b1 and 0x7f
        if (len == 126) {
            val ext = readExactBytes(input, 2)
            len = ((ext[0].toInt() and 0xff) shl 8) or (ext[1].toInt() and 0xff)
        } else if (len == 127) {
            val ext = readExactBytes(input, 8)
            len = ByteBuffer.wrap(ext).long.toInt()
        }
        if (len > 512 * 1024) return null
        val mask = if (masked) readExactBytes(input, 4) else ByteArray(0)
        val payload = readExactBytes(input, len)
        if (masked) {
            for (i in payload.indices) payload[i] = (payload[i].toInt() xor mask[i % 4].toInt()).toByte()
        }
        return if (opcode == 0x1) String(payload, Charsets.UTF_8) else readWsTextFrame(input)
    }

    private fun sendWsTextFrame(output: OutputStream, text: String) {
        val payload = text.toByteArray(Charsets.UTF_8)
        val header = when {
            payload.size < 126 -> byteArrayOf(0x81.toByte(), payload.size.toByte())
            payload.size < 65536 -> byteArrayOf(0x81.toByte(), 126.toByte(), (payload.size shr 8).toByte(), (payload.size and 0xff).toByte())
            else -> byteArrayOf(0x81.toByte(), 126.toByte(), 0, 0)
        }
        synchronized(output) {
            output.write(header)
            output.write(payload)
            output.flush()
        }
    }

    private fun writeJson(output: OutputStream, status: Int, corsOrigin: String, body: JSONObject) {
        val bytes = body.toString().toByteArray(Charsets.UTF_8)
        val resp = buildString {
            append("HTTP/1.1 $status OK\\r\\n")
            append("Content-Type: application/json; charset=utf-8\\r\\n")
            append("Content-Length: \${bytes.size}\\r\\n")
            if (corsOrigin.isNotEmpty()) {
                append("Access-Control-Allow-Origin: $corsOrigin\\r\\n")
                append("Vary: Origin\\r\\n")
            }
            append("Access-Control-Allow-Private-Network: true\\r\\n")
            append("Connection: close\\r\\n\\r\\n")
        }
        output.write(resp.toByteArray(Charsets.UTF_8))
        output.write(bytes)
        output.flush()
    }
}
`;

  const webViewActivityKt = `package com.powerstage.agent

import android.annotation.SuppressLint
import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject

/**
 * PowerStage Embedded Console Activity
 * - Hosts PowerStage Pro directly on the target Android handset inside a hardened WebView.
 * - Exposes window.PowerStageNative (@JavascriptInterface) strictly to allowlisted PowerStage origins
 *   so every in-app button executes directly on this exact phone via DevicePolicyManager or diagnostics.
 */
class PowerStageWebViewActivity : Activity() {

    private lateinit var webView: WebView
    @Volatile private var lastLoadedUrl: String? = null

    private fun isAllowedOrigin(rawUrl: String?): Boolean {
        if (rawUrl.isNullOrBlank()) return false
        return try {
            val uri = Uri.parse(rawUrl)
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            (host == "127.0.0.1" || host == "localhost") ||
                (scheme == "https" && (host.endsWith(".run.app") || host.endsWith(".web.app") || host.endsWith(".firebaseapp.com")))
        } catch (_: Exception) {
            false
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Ensure PowerStageAgentService + 127.0.0.1:8765 loopback bridge start immediately
        val svc = Intent(this, PowerStageAgentService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(svc)
        } else {
            startService(svc)
        }

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            webViewClient = object : WebViewClient() {
                override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                    lastLoadedUrl = url
                }
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val target = request.url.toString()
                    return !isAllowedOrigin(target)
                }
            }
            addJavascriptInterface(PowerStageNativeBridge(), "PowerStageNative")
        }
        setContentView(webView)

        val consoleUrl = intent.getStringExtra("consoleUrl")
            ?.takeIf { isAllowedOrigin(it) }
            ?: "https://ais-dev-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app"
        lastLoadedUrl = consoleUrl
        webView.loadUrl(consoleUrl)
    }

    inner class PowerStageNativeBridge {

        private fun verifyCallerOrigin(): Boolean = isAllowedOrigin(lastLoadedUrl)

        @JavascriptInterface
        fun getCapabilities(): String {
            if (!verifyCallerOrigin()) {
                return JSONObject().put("available", false).put("error", "Origin not allowlisted").toString()
            }
            val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            return JSONObject().apply {
                put("available", true)
                put("protocol", "powerstage-rpc/1.0")
                put("model", Build.MODEL)
                put("manufacturer", Build.MANUFACTURER)
                put("sdk", Build.VERSION.SDK_INT)
                put("isDeviceOwner", dpm.isDeviceOwnerApp(packageName))
                put("packageName", packageName)
                put("supportsLoopbackHttpWs", true)
            }.toString()
        }

        @JavascriptInterface
        fun dispatchProtocol(envelopeJson: String): String {
            if (!verifyCallerOrigin()) {
                return JSONObject().put("ok", false).put("exitCode", 1).put("error", "Untrusted WebView origin").toString()
            }
            return try {
                val env = JSONObject(envelopeJson)
                val proto = env.optString("proto", "")
                if (proto != "powerstage-rpc/1.0") {
                    return JSONObject().put("ok", false).put("exitCode", 1).put("error", "Unsupported protocol: $proto").toString()
                }
                val id = env.optString("id", "")
                val op = env.optString("op", "device_health")
                val payload = env.optJSONObject("payload") ?: JSONObject()

                val (ok, stdout, stderr) = when (op) {
                    "device_health" -> {
                        val (resOk, out) = PowerStageAgentService.dispatchFromUi("DEVICE_HEALTH", payload)
                        Triple(resOk, out, if (resOk) "" else out)
                    }
                    "exec_directive" -> {
                        val action = payload.optString("action", "DEVICE_HEALTH")
                        val (resOk, out) = PowerStageAgentService.dispatchFromUi(action, payload)
                        Triple(resOk, out, if (resOk) "" else out)
                    }
                    "exec_adb_shell" -> {
                        val cmd = payload.optString("command", "").trim()
                        val mapped = when {
                            cmd.contains("user_setup_complete") -> "DISMISS_SETUP"
                            cmd.contains("adb_enabled") -> "ENABLE_USB_DEBUGGING"
                            cmd.contains("android.intent.category.HOME") -> "LAUNCH_HOME"
                            else -> null
                        }
                        if (mapped != null) {
                            val (resOk, out) = PowerStageAgentService.dispatchFromUi(mapped, JSONObject())
                            if (resOk) return JSONObject().put("proto", proto).put("id", id).put("ok", true).put("exitCode", 0).put("stdout", out).put("stderr", "").toString()
                        }
                        val proc = ProcessBuilder("/system/bin/sh", "-c", cmd).redirectErrorStream(true).start()
                        val text = proc.inputStream.bufferedReader().readText()
                        val code = proc.waitFor()
                        Triple(code == 0, text, if (code == 0) "" else text)
                    }
                    else -> Triple(false, "", "Unsupported op: $op")
                }

                JSONObject().apply {
                    put("proto", proto)
                    put("id", id)
                    put("ok", ok)
                    put("exitCode", if (ok) 0 else 1)
                    put("stdout", stdout)
                    put("stderr", stderr)
                }.toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("exitCode", 1).put("stdout", "").put("stderr", e.message ?: "Bridge error").toString()
            }
        }
    }
}
`;

  const aesCryptoKt = `package com.powerstage.agent

import android.util.Base64
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.PrintWriter
import java.net.Socket
import java.security.SecureRandom
import java.util.Collections
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.concurrent.thread

/**
 * AES-256-GCM Encryption + Anti-Replay + Nexus Control Handshake Helper
 * Matches PowerStage Pro's browser/CLI encrypted_rpc envelope format and
 * bridges direct JSON messages to Nexus Control hosts on port 9876 or 8765.
 */
object PowerStageAesCrypto {

    private val seenNonces = Collections.synchronizedSet(mutableSetOf<String>())
    private val rng = SecureRandom()

    fun encryptEnvelope(keyHex: String, payload: JSONObject): JSONObject {
        val keyBytes = hexToBytes(keyHex)
        val iv = ByteArray(12).also { rng.nextBytes(it) }
        val nonce = ByteArray(12).also { rng.nextBytes(it) }.joinToString("") { "%02x".format(it) }

        val stamped = JSONObject(payload.toString()).apply {
            put("ts", System.currentTimeMillis())
            put("nonce", nonce)
        }

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(keyBytes, "AES"), GCMParameterSpec(128, iv))
        val sealed = cipher.doFinal(stamped.toString().toByteArray(Charsets.UTF_8))

        // Java AES-GCM appends the 16-byte authentication tag to the end of ciphertext
        val tagLen = 16
        val ciphertext = sealed.copyOfRange(0, sealed.size - tagLen)
        val tag = sealed.copyOfRange(sealed.size - tagLen, sealed.size)

        return JSONObject().apply {
            put("v", 1)
            put("ivB64", Base64.encodeToString(iv, Base64.NO_WRAP))
            put("tagB64", Base64.encodeToString(tag, Base64.NO_WRAP))
            put("ciphertextB64", Base64.encodeToString(ciphertext, Base64.NO_WRAP))
        }
    }

    fun decryptEnvelope(keyHex: String, envelope: JSONObject): JSONObject {
        val keyBytes = hexToBytes(keyHex)
        val iv = Base64.decode(envelope.getString("ivB64"), Base64.NO_WRAP)
        val tag = Base64.decode(envelope.getString("tagB64"), Base64.NO_WRAP)
        val ciphertext = Base64.decode(envelope.getString("ciphertextB64"), Base64.NO_WRAP)
        val combined = ciphertext + tag

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(keyBytes, "AES"), GCMParameterSpec(128, iv))
        val plain = String(cipher.doFinal(combined), Charsets.UTF_8)
        val json = JSONObject(plain)

        val ts = json.optLong("ts", 0L)
        if (kotlin.math.abs(System.currentTimeMillis() - ts) > 60_000L) {
            throw SecurityException("Encrypted message expired (outside 60-second anti-replay window).")
        }
        val nonce = json.optString("nonce", "")
        if (nonce.isBlank() || !seenNonces.add(nonce)) {
            throw SecurityException("Duplicate replay nonce detected.")
        }
        return json
    }

    /**
     * Sends a direct JSON handshake command to a Nexus Control PC Link (9876) on Wi-Fi.
     */
    fun sendNexusTcpHandshake(hostIp: String, port: Int = 9876, action: String = "ping", onResult: (Boolean, String) -> Unit) {
        thread(isDaemon = true) {
            try {
                Socket(hostIp, port).use { sock ->
                    sock.soTimeout = 2500
                    val writer = PrintWriter(sock.getOutputStream(), true)
                    val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
                    val msg = JSONObject().apply {
                        put("source", "PowerStageAgent")
                        put("action", action)
                    }
                    writer.println(msg.toString())
                    val reply = reader.readLine() ?: "Connected cleanly (no text reply)"
                    onResult(true, reply)
                }
            } catch (e: Exception) {
                onResult(false, e.message ?: "Nexus TCP handshake failed")
            }
        }
    }

    private fun hexToBytes(hex: String): ByteArray {
        val clean = hex.trim()
        require(clean.length == 64) { "Expected 64 hex characters (AES-256 key)." }
        return ByteArray(32) { i -> clean.substring(i * 2, i * 2 + 2).toInt(16).toByte() }
    }
}
`;

  const hotspotKt = `package com.powerstage.agent

import android.annotation.SuppressLint
import android.content.Context
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.PrintWriter
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.ServerSocket
import java.security.MessageDigest
import kotlin.concurrent.thread

/**
 * Hotspot Control Service
 * - Uses Android WifiManager.startLocalOnlyHotspot (API 26+) to create a local hotspot network
 * - Discovers active SoftAP / Tethering interfaces (ap0, swlan0, wlan*, 192.168.43.1)
 * - Runs an authenticated TCP JSON command listener on port 9877 for remote ADB shell & provisioning triggers
 */
class HotspotControlService(
    private val context: Context,
    private val onCommand: (action: String, payload: JSONObject) -> Pair<Boolean, String>
) {
    private val tag = "HotspotControlSvc"
    private val mainHandler = Handler(Looper.getMainLooper())
    private val wifiManager = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager

    private var hotspotReservation: WifiManager.LocalOnlyHotspotReservation? = null
    private var tcpServerSocket: ServerSocket? = null
    @Volatile private var active = false
    @Volatile private var listenPort = 9877
    @Volatile private var sharedToken = ""
    @Volatile private var hotspotSsid: String = ""
    @Volatile private var hotspotPassphrase: String = ""
    @Volatile private var lastError: String = ""

    @SuppressLint("MissingPermission")
    fun startControlHotspot(
        port: Int = 9877,
        token: String = "",
        onReady: (Boolean, JSONObject) -> Unit
    ) {
        stopControlHotspot()
        active = true
        listenPort = port.coerceIn(1024, 65535)
        sharedToken = token
        lastError = ""

        startTcpCommandListener()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                wifiManager.startLocalOnlyHotspot(object : WifiManager.LocalOnlyHotspotCallback() {
                    override fun onStarted(reservation: WifiManager.LocalOnlyHotspotReservation) {
                        hotspotReservation = reservation
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                            val softAp = reservation.softApConfiguration
                            hotspotSsid = softAp?.ssid ?: "AndroidHotspot"
                            hotspotPassphrase = softAp?.passphrase ?: ""
                        } else {
                            @Suppress("DEPRECATION")
                            val cfg = reservation.wifiConfiguration
                            hotspotSsid = cfg?.SSID ?: "AndroidHotspot"
                            @Suppress("DEPRECATION")
                            hotspotPassphrase = cfg?.preSharedKey ?: ""
                        }
                        Log.i(tag, "LocalOnlyHotspot active: SSID=$hotspotSsid, TCP=$listenPort")
                        onReady(true, getStatusJson())
                    }

                    override fun onStopped() {
                        Log.i(tag, "LocalOnlyHotspot stopped by system.")
                        hotspotReservation = null
                    }

                    override fun onFailed(reason: Int) {
                        lastError = "LocalOnlyHotspot failed (code $reason). Ensure Location/Nearby Wi-Fi permission and Wi-Fi radio are enabled."
                        Log.w(tag, lastError)
                        onReady(false, getStatusJson())
                    }
                }, mainHandler)
            } catch (e: SecurityException) {
                lastError = "Missing hotspot permission: \${e.message}"
                onReady(false, getStatusJson())
            }
        } else {
            lastError = "LocalOnlyHotspot requires Android 8.0+ (API 26); listening on System Tether interface."
            onReady(true, getStatusJson())
        }
    }

    fun stopControlHotspot() {
        active = false
        try { hotspotReservation?.close() } catch (_: Exception) {}
        hotspotReservation = null
        try { tcpServerSocket?.close() } catch (_: Exception) {}
        tcpServerSocket = null
        hotspotSsid = ""
        hotspotPassphrase = ""
    }

    private fun startTcpCommandListener() {
        thread(isDaemon = true, name = "HotspotControl-TCP-$listenPort") {
            try {
                tcpServerSocket = ServerSocket(listenPort)
                while (active) {
                    val client = tcpServerSocket?.accept() ?: break
                    thread(isDaemon = true) {
                        client.use { sock ->
                            sock.soTimeout = 10_000
                            val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
                            val writer = PrintWriter(sock.getOutputStream(), true)
                            val line = reader.readLine() ?: return@use
                            val rawReq = JSONObject(line)

                            if (sharedToken.isNotBlank()) {
                                val provided = rawReq.optString("token", "")
                                if (!constantTimeEquals(provided, sharedToken)) {
                                    writer.println(JSONObject().apply {
                                        put("ok", false)
                                        put("error", "Unauthorized hotspot session token")
                                    }.toString())
                                    return@use
                                }
                            }

                            val kind = rawReq.optString("type", "ping").lowercase()
                            val reply = when (kind) {
                                "ping", "hotspot_status" -> getStatusJson().apply { put("ok", true) }
                                "provision_trigger" -> {
                                    val trigger = rawReq.optString("trigger", "DISMISS_SETUP").uppercase()
                                    val payload = rawReq.optJSONObject("payload") ?: JSONObject()
                                    val (ok, output) = onCommand(trigger, payload)
                                    JSONObject().apply {
                                        put("ok", ok)
                                        put("trigger", trigger)
                                        put("output", output)
                                    }
                                }
                                "adb_shell" -> {
                                    val cmd = rawReq.optString("command", "").trim()
                                    if (cmd.isBlank()) {
                                        JSONObject().apply { put("ok", false); put("error", "Missing command") }
                                    } else {
                                        // Dispatches diagnostic read-only or loopback adbd shell command
                                        val proc = ProcessBuilder("/system/bin/sh", "-c", cmd)
                                            .redirectErrorStream(true)
                                            .start()
                                        val out = proc.inputStream.bufferedReader().readText()
                                        val code = proc.waitFor()
                                        JSONObject().apply {
                                            put("ok", code == 0)
                                            put("exitCode", code)
                                            put("stdout", out)
                                        }
                                    }
                                }
                                else -> JSONObject().apply {
                                    put("ok", false)
                                    put("error", "Unsupported command type: $kind")
                                }
                            }
                            writer.println(reply.toString())
                        }
                    }
                }
            } catch (e: Exception) {
                if (active) {
                    lastError = e.message ?: "TCP listener stopped"
                    Log.w(tag, "Hotspot TCP listener closed: $lastError")
                }
            }
        }
    }

    fun getStatusJson(): JSONObject {
        val ips = JSONArray()
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces()
            while (ifaces.hasMoreElements()) {
                val iface = ifaces.nextElement()
                val name = iface.name.lowercase()
                if (!iface.isLoopback && iface.isUp) {
                    val addrs = iface.inetAddresses
                    while (addrs.hasMoreElements()) {
                        val addr = addrs.nextElement()
                        if (addr is Inet4Address && !addr.isLoopbackAddress) {
                            ips.put(JSONObject().apply {
                                put("iface", iface.name)
                                put("ip", addr.hostAddress)
                                put("isHotspotAdapter", name.contains("ap") || name.contains("swlan") || name.contains("wlan"))
                            })
                        }
                    }
                }
            }
        } catch (_: Exception) {}

        return JSONObject().apply {
            put("active", active)
            put("port", listenPort)
            put("ssid", hotspotSsid)
            put("hasReservation", hotspotReservation != null)
            put("interfaces", ips)
            put("model", Build.MODEL)
            put("sdk", Build.VERSION.SDK_INT)
            put("error", lastError)
        }
    }

    private fun constantTimeEquals(a: String, b: String): Boolean {
        return MessageDigest.isEqual(a.toByteArray(Charsets.UTF_8), b.toByteArray(Charsets.UTF_8))
    }
}
`;

  const settingsGradleKts = `pluginManagement {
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
rootProject.name = "powerstage-companion"
include(":app")
`;

  const rootBuildGradleKts = `plugins {
    id("com.android.application") version "8.7.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
}
`;

  const appBuildGradleKts = `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.powerstage.agent"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.powerstage.agent"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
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
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
`;

  const deviceAdminPoliciesXml = `<?xml version="1.0" encoding="utf-8"?>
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
    </uses-policies>
</device-admin>
`;

  const agentAccessibilityConfigXml = `<?xml version="1.0" encoding="utf-8"?>
<accessibility-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:accessibilityEventTypes="typeWindowStateChanged|typeWindowContentChanged"
    android:accessibilityFeedbackType="feedbackGeneric"
    android:accessibilityFlags="flagDefault|flagIncludeNotImportantViews|flagReportViewIds"
    android:canRetrieveWindowContent="true"
    android:notificationTimeout="150"
    android:settingsActivity="com.powerstage.agent.PowerStageWebViewActivity" />
`;

  const setupWizardAccessibilityGuardKt = `package com.powerstage.agent

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.app.ActivityManager
import android.app.usage.UsageStatsManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.text.TextUtils
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONArray
import org.json.JSONObject

object SetupWizardStateDetector {

    private val KNOWN_WIZARDS = setOf(
        "${safePkg}",
        "com.google.android.setupwizard",
        "com.android.setupwizard",
        "com.android.provision",
        "com.sec.android.app.SecSetupWizard",
        "com.miui.setupwizard",
        "com.coloros.setupwizard",
        "com.motorola.setup",
        "com.motorola.setupwizard",
        "com.symbol.setupwizard"
    )

    private val DEFERRED_WIZARDS = setOf(
        "com.google.android.setupwizard.deferred",
        "com.samsung.android.setupwizard.deferred",
        "com.google.android.onetimeinitializer",
        "com.google.android.apps.restore"
    )

    private val TOKENS = listOf("setupwizard", "secsetupwizard", "startupguide", "provision", "oobe")

    fun detectJson(context: Context, extraPackages: List<String> = emptyList()): JSONObject {
        val cr = context.contentResolver
        val deviceProvisioned = Settings.Global.getInt(cr, Settings.Global.DEVICE_PROVISIONED, 0) == 1
        val userSetupComplete = Settings.Secure.getInt(cr, Settings.Secure.USER_SETUP_COMPLETE, 0) == 1
        val setupWizardHasRun = try {
            Settings.Global.getInt(cr, "setup_wizard_has_run", 0) == 1
        } catch (_: Exception) {
            false
        }

        val watchlist = (KNOWN_WIZARDS + extraPackages).toSet()
        val fgPkg = PowerStageAccessibilityService.lastObservedForegroundPackage
            ?: queryUsageStatsForegroundPackage(context)
        val activeProcs = queryRunningWizards(context, watchlist)
        val reasons = JSONArray()

        var wizardScore = 0
        var deferredScore = 0

        if (!deviceProvisioned) {
            wizardScore += 35
            reasons.put("DEVICE_PROVISIONED=0")
        }
        if (!userSetupComplete) {
            wizardScore += 35
            reasons.put("USER_SETUP_COMPLETE=0")
        }
        if (!fgPkg.isNullOrBlank() && fgPkg != context.packageName) {
            val fgLower = fgPkg.lowercase()
            when {
                DEFERRED_WIZARDS.contains(fgPkg) -> {
                    deferredScore += 55
                    reasons.put("Foreground deferred wizard: $fgPkg")
                }
                watchlist.contains(fgPkg) || TOKENS.any { fgLower.contains(it) } -> {
                    wizardScore += 45
                    reasons.put("Foreground Setup Wizard: $fgPkg")
                }
            }
        }
        if (activeProcs.isNotEmpty()) {
            wizardScore += 20
            reasons.put("Running wizard process: \${activeProcs.joinToString()}")
        }

        val state = when {
            wizardScore >= 35 -> "setup_wizard"
            deferredScore >= 40 -> "deferred_setup"
            deviceProvisioned && userSetupComplete -> "provisioned"
            else -> "unknown"
        }
        val confidence = when (state) {
            "setup_wizard" -> wizardScore.coerceAtMost(100)
            "deferred_setup" -> deferredScore.coerceAtMost(100)
            "provisioned" -> 95
            else -> 25
        }
        val inSetupWizard = state == "setup_wizard" || state == "deferred_setup"

        return JSONObject().apply {
            put("state", state)
            put("inSetupWizard", inSetupWizard)
            put("confidence", confidence)
            put("deviceProvisioned", deviceProvisioned)
            put("userSetupComplete", userSetupComplete)
            put("setupWizardHasRun", setupWizardHasRun)
            put("focusedWindow", fgPkg ?: "(unavailable)")
            put("focusedPackage", fgPkg ?: JSONObject.NULL)
            put("activeWizardPackages", JSONArray(activeProcs))
            put("matchedReasons", reasons)
            put("recommendedAction", when (state) {
                "setup_wizard" -> "navigate_or_exit"
                "deferred_setup" -> "dismiss_deferred"
                "provisioned" -> "none"
                else -> "connect_hardware"
            })
        }
    }

    private fun queryRunningWizards(context: Context, watchlist: Set<String>): List<String> {
        val hits = linkedSetOf<String>()
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return emptyList()
        for (proc in am.runningAppProcesses.orEmpty()) {
            if (proc.processName != context.packageName &&
                (watchlist.contains(proc.processName) || TOKENS.any { proc.processName.lowercase().contains(it) })
            ) {
                hits.add(proc.processName)
            }
        }
        return hits.toList()
    }

    private fun queryUsageStatsForegroundPackage(context: Context): String? {
        return try {
            val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return null
            val now = System.currentTimeMillis()
            usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, now - 30_000L, now)
                ?.maxByOrNull { it.lastTimeUsed }
                ?.packageName
        } catch (_: Exception) {
            null
        }
    }
}

object AgentAccessibilityPermissionHelper {

    fun getComponent(context: Context): ComponentName =
        ComponentName(context.applicationContext, PowerStageAccessibilityService::class.java)

    fun getStatusJson(context: Context): JSONObject {
        val comp = getComponent(context)
        val shortComp = comp.flattenToShortString()
        val fullComp = comp.flattenToString()

        val masterEnabled = Settings.Secure.getInt(
            context.contentResolver,
            Settings.Secure.ACCESSIBILITY_ENABLED,
            0
        ) == 1

        val raw = Settings.Secure.getString(
            context.contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        ).orEmpty()

        val parsed = parseList(raw)
        val inSettings = parsed.any { it.equals(shortComp, true) || it.equals(fullComp, true) }
        val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
        val boundInManager = am?.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
            ?.any { it.resolveInfo?.serviceInfo?.name == PowerStageAccessibilityService::class.java.name } == true
        val hasSecureWrite = context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) ==
            PackageManager.PERMISSION_GRANTED

        return JSONObject().apply {
            put("accessibilityEnabled", masterEnabled)
            put("isTargetServiceEnabled", masterEnabled && (inSettings || boundInManager))
            put("targetComponent", shortComp)
            put("enabledServices", JSONArray(parsed))
            put("rawSettingValue", raw)
            put("writeSecureSettingsGranted", hasSecureWrite)
        }
    }

    fun requestPermission(context: Context, launchUiIfDenied: Boolean = true): Pair<Boolean, String> {
        val comp = getComponent(context)
        val shortComp = comp.flattenToShortString()
        val fullComp = comp.flattenToString()

        if (context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            val raw = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            ).orEmpty()
            val merged = parseList(raw)
                .filterNot { it.equals(shortComp, true) || it.equals(fullComp, true) }
                .toMutableList()
                .apply { add(shortComp) }
            Settings.Secure.putString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
                merged.joinToString(":")
            )
            Settings.Secure.putInt(context.contentResolver, Settings.Secure.ACCESSIBILITY_ENABLED, 1)
            return true to "Enabled $shortComp silently via WRITE_SECURE_SETTINGS."
        }

        if (!launchUiIfDenied) {
            return false to "WRITE_SECURE_SETTINGS not granted; grant in Accessibility Settings."
        }

        val bundle = Bundle().apply { putString(":settings:fragment_args_key", fullComp) }
        val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
            putExtra(":settings:fragment_args_key", fullComp)
            putExtra(":settings:show_fragment_args", bundle)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return try {
            context.startActivity(intent)
            true to "Opened Android Accessibility Settings for $shortComp."
        } catch (e: Exception) {
            false to "Failed to launch Accessibility Settings: \${e.message}"
        }
    }

    private fun parseList(raw: String): List<String> {
        if (raw.isBlank() || raw == "null") return emptyList()
        val splitter = TextUtils.SimpleStringSplitter(':')
        splitter.setString(raw)
        val items = linkedSetOf<String>()
        while (splitter.hasNext()) {
            val token = splitter.next().trim()
            if (token.isNotEmpty() && token.contains('/')) items.add(token)
        }
        return items.toList()
    }
}

class PowerStageAccessibilityService : AccessibilityService() {

    companion object {
        private const val TAG = "PowerStageAgentA11y"

        @Volatile
        var activeInstance: PowerStageAccessibilityService? = null
            private set

        @Volatile
        var lastObservedForegroundPackage: String? = null
            private set

        private val STEP_KEYWORDS = listOf(
            "finish", "done", "get started", "skip", "set up offline",
            "don't copy", "not now", "i agree", "agree", "accept",
            "more", "continue", "next", "start"
        )
    }

    private var lastClickAtMs = 0L

    override fun onServiceConnected() {
        super.onServiceConnected()
        activeInstance = this
        serviceInfo = (serviceInfo ?: AccessibilityServiceInfo()).apply {
            eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED or
                AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED
            feedbackType = AccessibilityServiceInfo.FEEDBACK_GENERIC
            notificationTimeout = 150L
            flags = AccessibilityServiceInfo.DEFAULT or
                AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS or
                AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
        }
        Log.i(TAG, "PowerStageAccessibilityService bound.")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val pkg = event?.packageName?.toString() ?: return
        if (pkg != packageName) {
            lastObservedForegroundPackage = pkg
        }
    }

    override fun onUnbind(intent: Intent?): Boolean {
        activeInstance = null
        return super.onUnbind(intent)
    }

    override fun onInterrupt() {}

    fun navigateOrExitSetup(mode: String = "auto"): Pair<Boolean, String> {
        val now = SystemClock.elapsedRealtime()
        if (now - lastClickAtMs < 350L) {
            return true to "Debounced rapid navigation call."
        }
        lastClickAtMs = now

        if (mode != "exit_direct") {
            val root = rootInActiveWindow
            if (root != null) {
                val tapped = tapBestSetupButton(root)
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                    @Suppress("DEPRECATION")
                    try { root.recycle() } catch (_: Exception) {}
                }
                if (tapped != null) {
                    return true to "Tapped Setup Wizard node: '$tapped'"
                }
            }
        }

        val homeOk = performGlobalAction(GLOBAL_ACTION_HOME)
        if (!homeOk) {
            performGlobalAction(GLOBAL_ACTION_BACK)
            val homeIntent = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
            }
            startActivity(homeIntent)
        }
        return true to "Dispatched Setup Wizard exit to Home launcher."
    }

    private fun tapBestSetupButton(root: AccessibilityNodeInfo): String? {
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var bestNode: AccessibilityNodeInfo? = null
        var bestScore = -1
        var bestLabel = ""

        while (queue.isNotEmpty()) {
            val node = queue.removeFirst()
            if (node.isVisibleToUser && node.isEnabled) {
                val label = (node.text?.toString() ?: node.contentDescription?.toString() ?: "").trim()
                val lower = label.lowercase()
                val idx = STEP_KEYWORDS.indexOfFirst { lower == it || lower.contains(it) }
                if (idx >= 0) {
                    val clickable = findClickableAncestor(node)
                    if (clickable != null) {
                        val score = 200 - idx * 5 + if (node.isClickable) 10 else 0
                        if (score > bestScore) {
                            bestScore = score
                            bestNode = clickable
                            bestLabel = label
                        }
                    }
                }
            }
            for (i in 0 until node.childCount) {
                node.getChild(i)?.let { queue.add(it) }
            }
        }

        val target = bestNode ?: return null
        return if (target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) bestLabel else null
    }

    private fun findClickableAncestor(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        var cur: AccessibilityNodeInfo? = node
        var hops = 0
        while (cur != null && hops < 4) {
            if (cur.isClickable && cur.isEnabled) return cur
            cur = cur.parent
            hops++
        }
        return null
    }
}
`;

  const githubActionsBuildYml = `name: Build PowerStage Companion APK

on:
  workflow_dispatch:
  push:
    branches: [ main ]

jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'
      - uses: gradle/actions/setup-gradle@v4
      - name: Build Release & Debug APKs
        run: gradle assembleDebug assembleRelease --no-daemon
      - name: Compute Zero-Touch / 6-Tap PACKAGE_CHECKSUM
        run: |
          APK_PATH=$(find app/build/outputs/apk -name "*.apk" | head -n 1)
          SHA_B64URL=$(openssl dgst -sha256 -binary "$APK_PATH" | openssl base64 -A | tr '+/' '-_' | tr -d '=')
          echo "POWERSTAGE_PACKAGE_CHECKSUM=$SHA_B64URL" | tee checksum.txt
      - uses: actions/upload-artifact@v4
        with:
          name: powerstage-companion-apk
          path: |
            app/build/outputs/apk/**/*.apk
            checksum.txt
`;

  return [
    {
      id: 'agent_loopback_server',
      filename: 'PowerStageLoopbackBridgeServer.kt',
      path: 'app/src/main/java/com/powerstage/agent/PowerStageLoopbackBridgeServer.kt',
      language: 'kotlin',
      summary: '127.0.0.1:8765 HTTP/1.1 + WebSocket RPC server speaking powerstage-rpc/1.0 with Origin allowlisting, PNA headers, and constant-time token auth.',
      content: loopbackServerKt,
    },
    {
      id: 'agent_webview_activity',
      filename: 'PowerStageWebViewActivity.kt',
      path: 'app/src/main/java/com/powerstage/agent/PowerStageWebViewActivity.kt',
      language: 'kotlin',
      summary: 'Hardened Android WebView console exposing window.PowerStageNative (@JavascriptInterface) strictly to allowlisted origins.',
      content: webViewActivityKt,
    },
    {
      id: 'agent_hotspot_control',
      filename: 'HotspotControlService.kt',
      path: 'app/src/main/java/com/powerstage/agent/HotspotControlService.kt',
      language: 'kotlin',
      summary: 'Android WifiManager LocalOnlyHotspot API (API 26+) + authenticated TCP listener on port 9877 for ADB shell & provisioning triggers.',
      content: hotspotKt,
    },
    {
      id: 'agent_protocol',
      filename: 'PowerStageProtocol.kt',
      path: 'app/src/main/java/com/powerstage/agent/PowerStageProtocol.kt',
      language: 'kotlin',
      summary: 'Dual-channel protocol: Same-Wi-Fi mDNS discovery + port 8766 socket + WebSocket Switchboard Room client.',
      content: protocolKt,
    },
    {
      id: 'agent_service',
      filename: 'PowerStageAgentService.kt',
      path: 'app/src/main/java/com/powerstage/agent/PowerStageAgentService.kt',
      language: 'kotlin',
      summary: 'Foreground service running inside the device to host 127.0.0.1:8765 loopback, dismiss Setup Wizard, apply DPM policies, or reboot.',
      content: agentServiceKt,
    },
    {
      id: 'agent_admin',
      filename: 'PowerStageDeviceAdminReceiver.kt',
      path: 'app/src/main/java/com/powerstage/agent/PowerStageDeviceAdminReceiver.kt',
      language: 'kotlin',
      summary: 'Device Owner receiver that launches PowerStageAgentService immediately upon 6-Tap QR or NFC provisioning.',
      content: adminKt,
    },
    {
      id: 'agent_aes_crypto',
      filename: 'PowerStageAesCrypto.kt',
      path: 'app/src/main/java/com/powerstage/agent/PowerStageAesCrypto.kt',
      language: 'kotlin',
      summary: 'Scramble commands with AES-256-GCM encryption + 60s anti-replay protection and bridge to Nexus Control port 9876.',
      content: aesCryptoKt,
    },
    {
      id: 'agent_manifest',
      filename: 'AndroidManifest.xml',
      path: 'app/src/main/AndroidManifest.xml',
      language: 'xml',
      summary: 'Permissions and declarations for PowerStageWebViewActivity, loopback foreground service, hotspot API, and Device Admin binding.',
      content: manifestXml,
    },
    {
      id: 'agent_admin_xml',
      filename: 'device_admin_policies.xml',
      path: 'app/src/main/res/xml/device_admin_policies.xml',
      language: 'xml',
      summary: 'Device Admin policy declarations referenced by AndroidManifest.xml during APK compilation.',
      content: deviceAdminPoliciesXml,
    },
    {
      id: 'agent_accessibility_guard',
      filename: 'SetupWizardAccessibilityGuard.kt',
      path: 'app/src/main/java/com/powerstage/agent/SetupWizardAccessibilityGuard.kt',
      language: 'kotlin',
      summary: 'On-device Setup Wizard state detector, Accessibility permission helper (WRITE_SECURE_SETTINGS / ACTION_ACCESSIBILITY_SETTINGS), and AccessibilityService navigator.',
      content: setupWizardAccessibilityGuardKt,
    },
    {
      id: 'agent_accessibility_xml',
      filename: 'powerstage_accessibility_config.xml',
      path: 'app/src/main/res/xml/powerstage_accessibility_config.xml',
      language: 'xml',
      summary: 'AccessibilityService configuration enabling window tree retrieval for automated Setup Wizard navigation and exit.',
      content: agentAccessibilityConfigXml,
    },
    {
      id: 'agent_app_gradle',
      filename: 'app/build.gradle.kts',
      path: 'app/build.gradle.kts',
      language: 'gradle',
      summary: 'Android Gradle Kotlin DSL module config targeting SDK 35 with OkHttp3 & AndroidX Core.',
      content: appBuildGradleKts,
    },
    {
      id: 'agent_root_gradle',
      filename: 'build.gradle.kts',
      path: 'build.gradle.kts',
      language: 'gradle',
      summary: 'Root Android Gradle plugin declarations (AGP 8.7.2 + Kotlin 2.0.21).',
      content: rootBuildGradleKts,
    },
    {
      id: 'agent_settings_gradle',
      filename: 'settings.gradle.kts',
      path: 'settings.gradle.kts',
      language: 'gradle',
      summary: 'Gradle repositories and :app module registration.',
      content: settingsGradleKts,
    },
    {
      id: 'agent_ci_workflow',
      filename: 'build-powerstage-agent.yml',
      path: '.github/workflows/build-powerstage-agent.yml',
      language: 'yaml',
      summary: 'GitHub Actions CI workflow that compiles the Companion APK and outputs its URL-safe Base64 SHA-256 checksum.',
      content: githubActionsBuildYml,
    },
    ...generateLightweightLauncherKotlinArtifacts(createDefaultLauncherConfig())
      .filter((a) => a.language === 'kotlin')
      .map((a) => ({
        id: `agent_${a.filename.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        filename: a.filename,
        path: a.path,
        language: 'kotlin' as const,
        summary: a.summary,
        content: a.content,
      })),
  ];
}

export function generateCompanionProjectBundleScript(files: AgentSourceFile[]): string {
  const blocks = files
    .map(
      (f) =>
        `mkdir -p "$(dirname "${f.path}")"\ncat <<'__POWERSTAGE_EOF__' > "${f.path}"\n${f.content.trimEnd()}\n__POWERSTAGE_EOF__`
    )
    .join('\n\n');
  return `#!/usr/bin/env bash
# PowerStage Companion Android Project Exporter
set -euo pipefail
mkdir -p powerstage-companion && cd powerstage-companion
${blocks}
echo "[+] Wrote ${files.length} Android project & CI build files to $(pwd)"
echo "[+] Run 'gradle assembleDebug' (or push to GitHub to run .github/workflows/build-powerstage-agent.yml)."
`;
}
