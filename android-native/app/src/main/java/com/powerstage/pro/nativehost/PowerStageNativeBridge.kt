package com.powerstage.pro.nativehost

import android.content.Context
import android.net.Uri
import android.os.Build
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONArray
import org.json.JSONObject

/**
 * Exposes `window.PowerStageNative` inside the trusted WebView origin, matching
 * `src/utils/nativeWebViewBridge.ts` (protocol `powerstage-rpc/1.0`, v2.0 Extended Hardware Suite).
 *
 * Security:
 *   - Verifies that the active WebView URL matches the configured trusted host before
 *     serving ANY native RPC call or emitting ANY native hardware event.
 *   - Enforces strict operation allowlists (no arbitrary shell execution).
 *   - Enforces RFC1918/link-local/loopback IPv4 restrictions on LAN TCP probes & WoL.
 */
class PowerStageNativeBridge(
    private val context: Context,
    private val webView: WebView,
    private val allowedHost: String,
    private val mdnsManager: MdnsAdbDiscoveryManager,
    private val usbOtgManager: UsbOtgHostManager,
    private val bleManager: BluetoothAndBleHardwareManager,
    private val nfcManager: NfcHardwareManager,
    private val networkManager: NetworkAndLanHardwareManager,
    private val telemetryManager: DeviceTelemetryAndSensorsManager,
    private val deviceAdminManager: DeviceAdminAndProvisioningManager,
    private val requestRuntimePermissionsCallback: () -> Boolean
) {
    private val protocolVersion = "powerstage-rpc/1.0"

    private fun isTrustedOrigin(): Boolean {
        var currentUrl: String? = null
        val latch = java.util.concurrent.CountDownLatch(1)
        webView.post {
            currentUrl = webView.url
            latch.countDown()
        }
        latch.await(500, java.util.concurrent.TimeUnit.MILLISECONDS)
        val host = currentUrl?.let { Uri.parse(it).host?.lowercase() } ?: return false
        return host == allowedHost.lowercase() || host == "localhost" || host == "127.0.0.1"
    }

    /**
     * Pushes real-time hardware events (USB-OTG attach/detach, NFC tag scans, runtime permission grants)
     * into the trusted web origin via `window.dispatchEvent(new CustomEvent('powerstage:native-hardware-event', ...))`.
     */
    fun emitHardwareEvent(eventType: String, detail: JSONObject) {
        webView.post {
            val host = webView.url?.let { Uri.parse(it).host?.lowercase() } ?: return@post
            val trusted = host == allowedHost.lowercase() || host == "localhost" || host == "127.0.0.1"
            if (!trusted) return@post

            val envelope = JSONObject()
                .put("type", eventType)
                .put("ts", System.currentTimeMillis())
                .put("detail", detail)
            val safeJsonLiteral = JSONObject.quote(envelope.toString())
            val js = "window.dispatchEvent(new CustomEvent('powerstage:native-hardware-event',{detail:JSON.parse($safeJsonLiteral)}));"
            webView.evaluateJavascript(js, null)
        }
    }

    @JavascriptInterface
    fun getCapabilities(): String {
        if (!isTrustedOrigin()) {
            return JSONObject().put("available", false).put("error", "UNTRUSTED_ORIGIN").toString()
        }
        val bleCaps = bleManager.getCapabilitiesJson()
        val isDo = deviceAdminManager.isDeviceOwner()
        return JSONObject()
            .put("available", true)
            .put("protocol", protocolVersion)
            .put("nativeHostVersion", BuildConfig.VERSION_NAME)
            .put("model", Build.MODEL)
            .put("manufacturer", Build.MANUFACTURER)
            .put("sdk", Build.VERSION.SDK_INT)
            .put("isDeviceOwner", isDo)
            .put("isProfileOwner", deviceAdminManager.isProfileOwner())
            .put("packageName", context.packageName)
            .put("supportsLoopbackHttpWs", true)
            .put("nativeMdns", true)
            .put("nativeUsbOtg", true)
            .put("nativeFastbootUsb", true)
            .put("nativeUsbSerial", true)
            .put("nativeBle", bleCaps.optBoolean("bleSupported", false))
            .put("nativeNfc", nfcManager.isSupported())
            .put("nativeLanWol", true)
            .put("nativeHardwareSensors", true)
            .put("nativeBatteryPd", true)
            .put("nativeCameraTorch", true)
            .put("nativeHapticQc", true)
            .put("nativeDeviceAdmin", true)
            .put("nativeKeepAliveService", true)
            .put("keepAliveActive", HardwareKeepAliveService.isRunning)
            .toString()
    }

    @JavascriptInterface
    fun dispatchProtocol(envelopeJson: String): String {
        if (!isTrustedOrigin()) {
            return buildErrorResponse("unknown", "Native bridge rejected untrusted WebView origin.")
        }

        return try {
            val req = JSONObject(envelopeJson)
            val id = req.optString("id", "ps_native")
            val op = req.optString("op", "")
            val payload = req.optJSONObject("payload") ?: JSONObject()

            when (op) {
                "device_health" -> handleDeviceHealth(id)
                "exec_raw_adb" -> handleRawAdb(id, payload.optString("args", ""))
                "exec_raw_fastboot" -> handleRawFastboot(id, payload.optString("args", ""))
                "exec_directive" -> handleDirective(id, payload.optString("directive", ""), payload)
                "hardware_inventory" -> buildOkResponse(id, telemetryManager.getHardwareInventoryJson().toString())
                "usb_otg_list" -> buildOkResponse(id, usbOtgManager.listAttachedTargetsJson().toString())
                "ble_scan" -> handleBleScan(id, payload.optLong("durationMs", 3000L))
                "nfc_status" -> buildOkResponse(id, nfcManager.getStatusJson().toString())
                "lan_diagnostics" -> buildOkResponse(id, networkManager.getNetworkDiagnosticsJson().toString())
                "lan_wol" -> handleWakeOnLan(id, payload)
                "lan_probe" -> handleLanProbe(id, payload)
                "battery_telemetry" -> buildOkResponse(id, telemetryManager.getBatteryTelemetryJson().toString())
                "sensor_snapshot" -> buildOkResponse(id, telemetryManager.getSensorSnapshotJson().toString())
                "device_admin_status" -> buildOkResponse(id, deviceAdminManager.getProvisioningStatusJson().toString())
                else -> buildErrorResponse(
                    id,
                    "Unsupported native RPC operation \"$op\"."
                )
            }
        } catch (err: Throwable) {
            buildErrorResponse("parse_error", err.message ?: "Invalid RPC envelope")
        }
    }

    private fun handleDeviceHealth(id: String): String {
        val mdnsList = mdnsManager.getDiscoveredServices()
        val usbList = usbOtgManager.listAttachedTargets()
        val isDo = deviceAdminManager.isDeviceOwner()
        val summary = JSONObject()
            .put("model", Build.MODEL)
            .put("manufacturer", Build.MANUFACTURER)
            .put("sdk", Build.VERSION.SDK_INT)
            .put("nativeHostVersion", BuildConfig.VERSION_NAME)
            .put("isDeviceOwner", isDo)
            .put("isProfileOwner", deviceAdminManager.isProfileOwner())
            .put("keepAliveActive", HardwareKeepAliveService.isRunning)
            .put("mdnsServicesDiscovered", mdnsList.size)
            .put("usbOtgDevicesAttached", usbList.size)
            .put("ble", bleManager.getCapabilitiesJson())
            .put("nfc", nfcManager.getStatusJson())
            .put("battery", telemetryManager.getBatteryTelemetryJson())
            .put("network", networkManager.getNetworkDiagnosticsJson())
            .put("mdnsEndpoints", JSONArray().apply {
                mdnsList.forEach { svc ->
                    put(
                        JSONObject()
                            .put("instanceName", svc.instanceName)
                            .put("serviceType", svc.serviceType)
                            .put("endpoint", "${svc.hostAddress}:${svc.port}")
                    )
                }
            })

        return buildOkResponse(id, summary.toString())
    }

    private fun handleRawAdb(id: String, rawArgs: String): String {
        val normalized = rawArgs.trim()
        return when {
            normalized.equals("mdns services", ignoreCase = true) -> {
                buildOkResponse(id, mdnsManager.formatAsAdbMdnsOutput())
            }
            normalized.equals("devices", ignoreCase = true) ||
                normalized.equals("devices -l", ignoreCase = true) -> {
                buildOkResponse(id, usbOtgManager.formatAsAdbDevicesOutput())
            }
            normalized.startsWith("connect ", ignoreCase = true) -> {
                val target = normalized.removePrefix("connect ").trim()
                val parts = target.split(":")
                if (parts.size != 2) {
                    buildErrorResponse(id, "Expected private IPv4 ip:port endpoint.")
                } else {
                    val host = parts[0].trim()
                    val port = parts[1].trim().toIntOrNull() ?: -1
                    val probe = networkManager.probeLocalTcp(host, port, 2500)
                    if (probe.optBoolean("reachable", false)) {
                        buildOkResponse(
                            id,
                            "reachable TCP/TLS endpoint $host:$port (${probe.optLong("latencyMs", 0)}ms; authorized pairing required for ADB TLS session)"
                        )
                    } else {
                        buildErrorResponse(id, probe.optString("error", "Endpoint $host:$port unreachable"))
                    }
                }
            }
            else -> buildErrorResponse(
                id,
                "Native bridge handles authorized mDNS discovery, USB-OTG enumeration, and local LAN TCP reachability checks."
            )
        }
    }

    private fun handleRawFastboot(id: String, rawArgs: String): String {
        val res = usbOtgManager.sendFastbootCommand(rawArgs)
        return if (res.optBoolean("ok", false)) {
            buildOkResponse(id, res.optString("stdout", "OKAY"))
        } else {
            buildErrorResponse(id, res.optString("error", "Native USB-OTG Fastboot command failed."))
        }
    }

    private fun handleBleScan(id: String, durationMs: Long): String {
        val res = bleManager.scanBleJson(durationMs)
        return if (res.optBoolean("ok", false)) {
            buildOkResponse(id, res.toString())
        } else {
            buildErrorResponse(id, res.optString("error", "BLE scan failed."))
        }
    }

    private fun handleWakeOnLan(id: String, payload: JSONObject): String {
        val mac = payload.optString("macAddress", "")
        val broadcastIp = payload.optString("broadcastIp", "255.255.255.255")
        val port = payload.optInt("port", 9)
        val res = networkManager.sendWakeOnLan(mac, broadcastIp, port)
        return if (res.optBoolean("ok", false)) {
            buildOkResponse(id, res.toString())
        } else {
            buildErrorResponse(id, res.optString("error", "Wake-on-LAN dispatch failed."))
        }
    }

    private fun handleLanProbe(id: String, payload: JSONObject): String {
        val host = payload.optString("host", "")
        val port = payload.optInt("port", 5555)
        val timeoutMs = payload.optInt("timeoutMs", 1800)
        val res = networkManager.probeLocalTcp(host, port, timeoutMs)
        return if (res.optBoolean("ok", false)) {
            buildOkResponse(id, res.toString())
        } else {
            buildErrorResponse(id, res.optString("error", "Local LAN TCP probe failed."))
        }
    }

    private fun handleDirective(id: String, directive: String, payload: JSONObject): String {
        return when (directive.trim().lowercase()) {
            "request_usb_permission" -> {
                val prompted = usbOtgManager.requestPermissionForFirstPendingDevice()
                buildOkResponse(
                    id,
                    if (prompted) "Requested Android USB-OTG permission." else "No pending USB-OTG devices require permission."
                )
            }
            "request_runtime_permissions" -> {
                val launched = requestRuntimePermissionsCallback()
                buildOkResponse(
                    id,
                    if (launched) "Requested Android runtime hardware permissions (BLE, Camera, Notifications)." else "All optional runtime hardware permissions are already granted."
                )
            }
            "refresh_mdns" -> {
                mdnsManager.stop()
                mdnsManager.start()
                buildOkResponse(id, mdnsManager.formatAsAdbMdnsOutput())
            }
            "torch_on" -> {
                val res = telemetryManager.setTorchEnabled(true)
                if (res.optBoolean("ok", false)) buildOkResponse(id, res.toString())
                else buildErrorResponse(id, res.optString("error", "Torch enable failed"))
            }
            "torch_off" -> {
                val res = telemetryManager.setTorchEnabled(false)
                if (res.optBoolean("ok", false)) buildOkResponse(id, res.toString())
                else buildErrorResponse(id, res.optString("error", "Torch disable failed"))
            }
            "haptic_pulse" -> {
                val duration = payload.optLong("durationMs", 120L)
                val res = telemetryManager.triggerHapticPulse(duration)
                if (res.optBoolean("ok", false)) buildOkResponse(id, res.toString())
                else buildErrorResponse(id, res.optString("error", "Haptic pulse failed"))
            }
            "start_keep_alive" -> {
                val ok = HardwareKeepAliveService.start(context)
                if (ok) buildOkResponse(id, JSONObject().put("keepAliveActive", true).toString())
                else buildErrorResponse(id, "Unable to start HardwareKeepAliveService.")
            }
            "stop_keep_alive" -> {
                HardwareKeepAliveService.stop(context)
                buildOkResponse(id, JSONObject().put("keepAliveActive", false).toString())
            }
            else -> buildErrorResponse(id, "Unknown native directive \"$directive\".")
        }
    }

    private fun buildOkResponse(id: String, stdout: String): String {
        return JSONObject()
            .put("proto", protocolVersion)
            .put("id", id)
            .put("ok", true)
            .put("exitCode", 0)
            .put("stdout", stdout)
            .put("stderr", "")
            .put("channel", "native_webview")
            .put("isDeviceOwner", deviceAdminManager.isDeviceOwner())
            .put("model", Build.MODEL)
            .put("sdk", Build.VERSION.SDK_INT)
            .toString()
    }

    private fun buildErrorResponse(id: String, message: String): String {
        return JSONObject()
            .put("proto", protocolVersion)
            .put("id", id)
            .put("ok", false)
            .put("exitCode", 1)
            .put("stdout", "")
            .put("stderr", message)
            .put("error", message)
            .put("channel", "native_webview")
            .toString()
    }
}
