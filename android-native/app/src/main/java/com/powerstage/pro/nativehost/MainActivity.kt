package com.powerstage.pro.nativehost

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import org.json.JSONObject

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var mdnsManager: MdnsAdbDiscoveryManager
    private lateinit var usbOtgManager: UsbOtgHostManager
    private lateinit var bleManager: BluetoothAndBleHardwareManager
    private lateinit var nfcManager: NfcHardwareManager
    private lateinit var networkManager: NetworkAndLanHardwareManager
    private lateinit var telemetryManager: DeviceTelemetryAndSensorsManager
    private lateinit var deviceAdminManager: DeviceAdminAndProvisioningManager
    private lateinit var nativeBridge: PowerStageNativeBridge

    private val appUrl: String by lazy { BuildConfig.POWERSTAGE_APP_URL }
    private val trustedHost: String by lazy { Uri.parse(appUrl).host ?: "" }

    private val runtimePermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            if (::nativeBridge.isInitialized) {
                val summary = JSONObject()
                results.forEach { (perm, granted) -> summary.put(perm, granted) }
                nativeBridge.emitHardwareEvent("runtime_permissions_updated", summary)
            }
        }

    private val usbEventReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            val device: UsbDevice? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
            }

            when (action) {
                UsbManager.ACTION_USB_DEVICE_ATTACHED -> {
                    if (device != null) {
                        usbOtgManager.requestPermission(device)
                    }
                    emitUsbSnapshot("usb_attached", device)
                }
                UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                    emitUsbSnapshot("usb_detached", device)
                }
                UsbOtgHostManager.ACTION_USB_PERMISSION -> {
                    val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                    val detail = JSONObject()
                        .put("granted", granted)
                        .put("deviceName", device?.deviceName ?: JSONObject.NULL)
                        .put("targets", usbOtgManager.listAttachedTargetsJson())
                    if (::nativeBridge.isInitialized) {
                        nativeBridge.emitHardwareEvent("usb_permission_result", detail)
                    }
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        mdnsManager = MdnsAdbDiscoveryManager(this)
        usbOtgManager = UsbOtgHostManager(this)
        bleManager = BluetoothAndBleHardwareManager(this)
        nfcManager = NfcHardwareManager(this)
        networkManager = NetworkAndLanHardwareManager(this)
        telemetryManager = DeviceTelemetryAndSensorsManager(this)
        deviceAdminManager = DeviceAdminAndProvisioningManager(this)

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val host = request?.url?.host ?: return false
                    if (isTrustedHost(host)) {
                        return false
                    }
                    startActivity(Intent(Intent.ACTION_VIEW, request.url))
                    return true
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest?) {
                    if (request == null) return
                    val originHost = request.origin?.host ?: ""
                    if (!isTrustedHost(originHost)) {
                        request.deny()
                        return
                    }
                    val allowedResources = request.resources.filter { res ->
                        res == PermissionRequest.RESOURCE_VIDEO_CAPTURE ||
                            res == PermissionRequest.RESOURCE_AUDIO_CAPTURE
                    }.toTypedArray()
                    if (allowedResources.isNotEmpty()) {
                        request.grant(allowedResources)
                    } else {
                        request.deny()
                    }
                }
            }
        }

        nativeBridge = PowerStageNativeBridge(
            context = this,
            webView = webView,
            allowedHost = trustedHost,
            mdnsManager = mdnsManager,
            usbOtgManager = usbOtgManager,
            bleManager = bleManager,
            nfcManager = nfcManager,
            networkManager = networkManager,
            telemetryManager = telemetryManager,
            deviceAdminManager = deviceAdminManager,
            requestRuntimePermissionsCallback = { requestMissingHardwarePermissions() }
        )
        webView.addJavascriptInterface(nativeBridge, "PowerStageNative")

        val usbFilter = IntentFilter().apply {
            addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
            addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
            addAction(UsbOtgHostManager.ACTION_USB_PERMISSION)
        }
        ContextCompat.registerReceiver(
            this,
            usbEventReceiver,
            usbFilter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        setContentView(webView)
        webView.loadUrl(appUrl)
        handleUsbIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        mdnsManager.start()
    }

    override fun onResume() {
        super.onResume()
        nfcManager.enableReaderMode(this) { tagPayload ->
            if (::nativeBridge.isInitialized) {
                nativeBridge.emitHardwareEvent("nfc_tag_discovered", tagPayload)
            }
        }
    }

    override fun onPause() {
        nfcManager.disableReaderMode(this)
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        mdnsManager.stop()
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(usbEventReceiver)
        } catch (_: Throwable) {
            // Already unregistered
        }
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleUsbIntent(intent)
    }

    private fun isTrustedHost(host: String): Boolean {
        return host.equals(trustedHost, ignoreCase = true) ||
            host == "localhost" ||
            host == "127.0.0.1"
    }

    private fun requestMissingHardwarePermissions(): Boolean {
        val needed = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            needed.add(Manifest.permission.BLUETOOTH_SCAN)
            needed.add(Manifest.permission.BLUETOOTH_CONNECT)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            needed.add(Manifest.permission.NEARBY_WIFI_DEVICES)
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        needed.add(Manifest.permission.CAMERA)

        val missing = needed.filter { perm ->
            ContextCompat.checkSelfPermission(this, perm) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isEmpty()) return false

        runOnUiThread {
            runtimePermissionLauncher.launch(missing.toTypedArray())
        }
        return true
    }

    private fun emitUsbSnapshot(eventType: String, device: UsbDevice?) {
        if (!::nativeBridge.isInitialized) return
        val detail = JSONObject()
            .put("deviceName", device?.deviceName ?: JSONObject.NULL)
            .put("vendorId", device?.let { "0x%04x".format(it.vendorId) } ?: JSONObject.NULL)
            .put("productId", device?.let { "0x%04x".format(it.productId) } ?: JSONObject.NULL)
            .put("targets", usbOtgManager.listAttachedTargetsJson())
        nativeBridge.emitHardwareEvent(eventType, detail)
    }

    private fun handleUsbIntent(intent: Intent?) {
        if (intent?.action != UsbManager.ACTION_USB_DEVICE_ATTACHED) return
        val device: UsbDevice? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
        }
        if (device != null) {
            usbOtgManager.requestPermission(device)
        }
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }
}
