/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface PocketSourceFile {
  id: string;
  filename: string;
  path: string;
  language: 'kotlin' | 'xml';
  summary: string;
  content: string;
}

export function generatePocketSwitchboardBundle(): PocketSourceFile[] {
  const usbHostKt = `package com.powerstage.pocket

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.*
import android.os.Build
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Pocket Switchboard USB-C OTG Host Controller (#3)
 * Runs on a spare Android phone plugged directly into another Android phone
 * via a USB-C to USB-C cable — no laptop or root required.
 */
class UsbHostSwitchboardManager(private val context: Context) {

    private val usbManager = context.getSystemService(Context.USB_SERVICE) as UsbManager
    private val actionUsbPerm = "com.powerstage.pocket.USB_PERMISSION"

    data class AttachedTarget(
        val deviceName: String,
        val vendorId: Int,
        val productId: Int,
        val productName: String,
        val mode: String // "ADB", "FASTBOOT", "MTP", or "SERIAL"
    )

    fun scanAttachedPhones(): List<AttachedTarget> {
        val list = mutableListOf<AttachedTarget>()
        for (dev in usbManager.deviceList.values) {
            val mode = detectProtocolMode(dev)
            list.add(
                AttachedTarget(
                    deviceName = dev.deviceName,
                    vendorId = dev.vendorId,
                    productId = dev.productId,
                    productName = dev.productName ?: "Android USB Target",
                    mode = mode
                )
            )
        }
        return list
    }

    private fun detectProtocolMode(dev: UsbDevice): String {
        for (i in 0 until dev.interfaceCount) {
            val intf = dev.getInterface(i)
            // ADB Interface: Class 255, Subclass 66, Protocol 1
            if (intf.interfaceClass == 255 && intf.interfaceSubclass == 66 && intf.interfaceProtocol == 1) {
                return "ADB"
            }
            // Fastboot Interface: Class 255, Subclass 66, Protocol 3
            if (intf.interfaceClass == 255 && intf.interfaceSubclass == 66 && intf.interfaceProtocol == 3) {
                return "FASTBOOT"
            }
            // MTP Storage Interface: Class 6, Subclass 1, Protocol 1
            if (intf.interfaceClass == 6 && intf.interfaceSubclass == 1) {
                return "MTP"
            }
            // CDC Serial / Modem Interface
            if (intf.interfaceClass == UsbConstants.USB_CLASS_CDC_DATA || intf.interfaceClass == UsbConstants.USB_CLASS_COMM) {
                return "SERIAL"
            }
        }
        return "UNKNOWN_USB"
    }

    fun requestUsbAccess(device: UsbDevice, onReady: (UsbDeviceConnection?) -> Unit) {
        if (usbManager.hasPermission(device)) {
            onReady(usbManager.openDevice(device))
            return
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
        val pi = PendingIntent.getBroadcast(context, 0, Intent(actionUsbPerm), flags)
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context, intent: Intent) {
                context.unregisterReceiver(this)
                val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                onReady(if (granted) usbManager.openDevice(device) else null)
            }
        }
        context.registerReceiver(receiver, IntentFilter(actionUsbPerm))
        usbManager.requestPermission(device, pi)
    }

    /**
     * Builds a raw ADB CNXN handshake packet (24-byte header + system::)
     * ready to send over bulkTransfer() to the attached target phone.
     */
    fun buildAdbCnxnPacket(): ByteArray {
        val banner = "host::powerstage-pocket\\u0000".toByteArray(Charsets.UTF_8)
        val buf = ByteBuffer.allocate(24 + banner.size).order(ByteOrder.LITTLE_ENDIAN)
        buf.putInt(0x4e584e43) // "CNXN"
        buf.putInt(0x01000000) // ADB version 1.0
        buf.putInt(1024 * 1024) // max payload
        buf.putInt(banner.size)
        var crc = 0
        for (b in banner) crc += (b.toInt() and 0xff)
        buf.putInt(crc)
        buf.putInt(0x4e584e43 xor -0x1)
        buf.put(banner)
        return buf.array()
    }
}
`;

  const lanBridgeKt = `package com.powerstage.pocket

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.util.Log
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.PrintWriter
import java.net.Socket
import kotlin.concurrent.thread

/**
 * Same-Wi-Fi Phone-to-Phone Discovery & Direct Relay
 * Discovers "_powerstage-agent._tcp." devices on the same Wi-Fi router or hotspot
 * and dispatches private directives straight over port 8766 (no internet required).
 */
class LanPhoneToPhoneBridge(context: Context) {
    private val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
    private val discoveredHosts = mutableMapOf<String, Pair<String, Int>>()

    fun startDiscovery(onAgentFound: (name: String, ip: String, port: Int) -> Unit) {
        nsd.discoverServices("_powerstage-agent._tcp.", NsdManager.PROTOCOL_DNS_SD,
            object : NsdManager.DiscoveryListener {
                override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                    nsd.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                        override fun onServiceResolved(resolved: NsdServiceInfo) {
                            val ip = resolved.host?.hostAddress ?: return
                            discoveredHosts[resolved.serviceName] = ip to resolved.port
                            onAgentFound(resolved.serviceName, ip, resolved.port)
                        }
                        override fun onResolveFailed(info: NsdServiceInfo, err: Int) {}
                    })
                }
                override fun onDiscoveryStarted(type: String) {}
                override fun onDiscoveryStopped(type: String) {}
                override fun onServiceLost(info: NsdServiceInfo) {
                    discoveredHosts.remove(info.serviceName)
                }
                override fun onStartDiscoveryFailed(type: String, err: Int) {}
                override fun onStopDiscoveryFailed(type: String, err: Int) {}
            }
        )
    }

    fun sendLanDirective(ip: String, port: Int, jsonLine: String, onReply: (String) -> Unit) {
        thread(isDaemon = true) {
            try {
                Socket(ip, port).use { sock ->
                    val out = PrintWriter(sock.getOutputStream(), true)
                    val input = BufferedReader(InputStreamReader(sock.getInputStream()))
                    out.println(jsonLine)
                    onReply(input.readLine() ?: "{}")
                }
            } catch (e: Exception) {
                Log.w("LanBridge", "Direct LAN send failed (AP Isolation?): \${e.message}")
                onReply("""{"ok":false,"error":"Direct LAN blocked — switch to WebSocket Switchboard Room relay."}""")
            }
        }
    }
}
`;

  const nfcBeamKt = `package com.powerstage.pocket

import android.nfc.NdefMessage
import android.nfc.NdefRecord
import android.nfc.Tag
import android.nfc.tech.Ndef
import java.nio.charset.StandardCharsets

/**
 * Tap-to-Provision NFC Provisioning Payload Writer
 * Writes an official Android Enterprise Managed Provisioning NDEF record
 * ("application/com.android.managedprovisioning") onto a blank NTAG215/NTAG216 tag
 * so any factory-reset phone can be staged with a single tap on the Welcome screen.
 */
object NfcProvisioningBeam {
    fun buildProvisioningProperties(
        componentName: String = "com.afwsamples.testdpc/.DeviceAdminReceiver",
        downloadUrl: String = "https://testdpc-hosted-apk.appspot.com",
        wifiSsid: String = "",
        wifiPassword: String = ""
    ): String {
        val sb = StringBuilder()
        sb.append("android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME=").append(componentName).append("\\n")
        sb.append("android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION=").append(downloadUrl).append("\\n")
        sb.append("android.app.extra.PROVISIONING_SKIP_ENCRYPTION=true\\n")
        sb.append("android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED=true\\n")
        if (wifiSsid.isNotBlank()) {
            sb.append("android.app.extra.PROVISIONING_WIFI_SSID=").append(wifiSsid).append("\\n")
            if (wifiPassword.isNotBlank()) {
                sb.append("android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE=WPA\\n")
                sb.append("android.app.extra.PROVISIONING_WIFI_PASSWORD=").append(wifiPassword).append("\\n")
            }
        }
        return sb.toString()
    }

    fun writeToNfcTag(tag: Tag, propertiesText: String): Boolean {
        val mimeBytes = "application/com.android.managedprovisioning".toByteArray(StandardCharsets.US_ASCII)
        val payloadBytes = propertiesText.toByteArray(StandardCharsets.UTF_8)
        val record = NdefRecord(NdefRecord.TNF_MIME_MEDIA, mimeBytes, ByteArray(0), payloadBytes)
        val message = NdefMessage(arrayOf(record))
        val ndef = Ndef.get(tag) ?: return false
        ndef.connect()
        if (!ndef.isWritable || ndef.maxSize < message.toByteArray().size) {
            ndef.close()
            return false
        }
        ndef.writeNdefMessage(message)
        ndef.close()
        return true
    }
}
`;

  const hidControllerKt = `package com.powerstage.pocket

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothHidDevice
import android.bluetooth.BluetoothHidDeviceAppQosSettings
import android.bluetooth.BluetoothHidDeviceAppSdpSettings
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.util.Log
import java.util.concurrent.Executors

/**
 * Classic Bluetooth HID Keyboard & Mouse Mode (#Nexus-Style)
 * Makes your Android phone act as a standard wireless keyboard & mouse
 * so you can unlock locked phones, smart TVs, or computers with zero cables or apps.
 */
@SuppressLint("MissingPermission")
class BluetoothHidController(private val context: Context) {

    private val tag = "PowerStageHid"
    private val btManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
    private val adapter: BluetoothAdapter? = btManager.adapter
    private var hidDevice: BluetoothHidDevice? = null
    private var connectedHost: BluetoothDevice? = null

    // Standard USB HID Combo Report Descriptor: Report ID 1 = Keyboard, Report ID 2 = Mouse
    private val hidDescriptor = byteArrayOf(
        0x05, 0x01, 0x09, 0x06, 0xA1.toByte(), 0x01, 0x85.toByte(), 0x01,
        0x05, 0x07, 0x19, 0xE0.toByte(), 0x29, 0xE7.toByte(), 0x15, 0x00,
        0x25, 0x01, 0x75, 0x01, 0x95.toByte(), 0x08, 0x81.toByte(), 0x02,
        0x95.toByte(), 0x01, 0x75, 0x08, 0x81.toByte(), 0x01,
        0x95.toByte(), 0x06, 0x75, 0x08, 0x15, 0x00, 0x25, 0x65,
        0x05, 0x07, 0x19, 0x00, 0x29, 0x65, 0x81.toByte(), 0x00, 0xC0.toByte(),
        0x05, 0x01, 0x09, 0x02, 0xA1.toByte(), 0x01, 0x85.toByte(), 0x02,
        0x09, 0x01, 0xA1.toByte(), 0x00, 0x05, 0x09, 0x19, 0x01, 0x29, 0x03,
        0x15, 0x00, 0x25, 0x01, 0x95.toByte(), 0x03, 0x75, 0x01, 0x81.toByte(), 0x02,
        0x95.toByte(), 0x01, 0x75, 0x05, 0x81.toByte(), 0x01,
        0x05, 0x01, 0x09, 0x30, 0x09, 0x31, 0x15, 0x81.toByte(), 0x25, 0x7F,
        0x75, 0x08, 0x95.toByte(), 0x02, 0x81.toByte(), 0x06, 0xC0.toByte(), 0xC0.toByte()
    )

    fun registerHidProfile(onReady: (Boolean) -> Unit) {
        val bt = adapter ?: return onReady(false)
        bt.getProfileProxy(context, object : BluetoothProfile.ServiceListener {
            override fun onServiceConnected(profile: Int, proxy: BluetoothProfile) {
                if (profile != BluetoothProfile.HID_DEVICE) return
                hidDevice = proxy as BluetoothHidDevice
                val sdp = BluetoothHidDeviceAppSdpSettings(
                    "PowerStage Wireless Remote",
                    "Keyboard & Trackpad Bridge",
                    "PowerStage",
                    BluetoothHidDevice.SUBCLASS1_COMBO,
                    hidDescriptor
                )
                val qos = BluetoothHidDeviceAppQosSettings(
                    BluetoothHidDeviceAppQosSettings.SERVICE_BEST_EFFORT, 800, 9, 0, 11250, -1
                )
                hidDevice?.registerApp(sdp, null, qos, Executors.newSingleThreadExecutor(),
                    object : BluetoothHidDevice.Callback() {
                        override fun onAppStatusChanged(pluggedDevice: BluetoothDevice?, registered: Boolean) {
                            connectedHost = pluggedDevice
                            onReady(registered)
                        }
                        override fun onConnectionStateChanged(device: BluetoothDevice?, state: Int) {
                            if (state == BluetoothProfile.STATE_CONNECTED) connectedHost = device
                            else if (state == BluetoothProfile.STATE_DISCONNECTED) connectedHost = null
                        }
                    })
            }
            override fun onServiceDisconnected(profile: Int) {
                hidDevice = null
            }
        }, BluetoothProfile.HID_DEVICE)
    }

    fun sendKey(hidUsageCode: Byte, modifierMask: Byte = 0) {
        val dev = connectedHost ?: return
        hidDevice?.sendReport(dev, 1, byteArrayOf(modifierMask, 0, hidUsageCode, 0, 0, 0, 0, 0))
        Thread.sleep(16)
        hidDevice?.sendReport(dev, 1, ByteArray(8))
    }

    fun typeAsciiText(text: String) {
        for (ch in text) {
            val code = charToHidUsage(ch) ?: continue
            val shift: Byte = if (ch.isUpperCase()) 0x02 else 0x00
            sendKey(code, shift)
            Thread.sleep(12)
        }
    }

    fun sendMouseMove(dx: Int, dy: Int, leftClick: Boolean = false) {
        val dev = connectedHost ?: return
        val buttons: Byte = if (leftClick) 0x01 else 0x00
        val clampedX = dx.coerceIn(-127, 127).toByte()
        val clampedY = dy.coerceIn(-127, 127).toByte()
        hidDevice?.sendReport(dev, 2, byteArrayOf(buttons, clampedX, clampedY))
        if (leftClick) {
            Thread.sleep(20)
            hidDevice?.sendReport(dev, 2, byteArrayOf(0x00, 0, 0))
        }
    }

    private fun charToHidUsage(c: Char): Byte? = when (c.lowercaseChar()) {
        in 'a'..'z' -> (0x04 + (c.lowercaseChar() - 'a')).toByte()
        in '1'..'9' -> (0x1E + (c - '1')).toByte()
        '0' -> 0x27.toByte()
        ' ' -> 0x2C.toByte()
        '\\n' -> 0x28.toByte()
        else -> null
    }
}
`;

  return [
    {
      id: 'pocket_usb_host',
      filename: 'UsbHostSwitchboardManager.kt',
      path: 'pocket/src/main/java/com/powerstage/pocket/UsbHostSwitchboardManager.kt',
      language: 'kotlin',
      summary: 'Allows one Android phone to scan and speak ADB, Fastboot, MTP, or Serial over a USB-C OTG cable to a second phone.',
      content: usbHostKt,
    },
    {
      id: 'pocket_lan_bridge',
      filename: 'LanPhoneToPhoneBridge.kt',
      path: 'pocket/src/main/java/com/powerstage/pocket/LanPhoneToPhoneBridge.kt',
      language: 'kotlin',
      summary: 'Finds nearby PowerStage Agent phones on the same Wi-Fi router/hotspot via mDNS and sends private commands over port 8766.',
      content: lanBridgeKt,
    },
    {
      id: 'pocket_nfc_beam',
      filename: 'NfcProvisioningBeam.kt',
      path: 'pocket/src/main/java/com/powerstage/pocket/NfcProvisioningBeam.kt',
      language: 'kotlin',
      summary: 'Writes tap-to-provision Android Enterprise NDEF tags so factory-reset phones auto-enroll with one tap.',
      content: nfcBeamKt,
    },
    {
      id: 'pocket_bt_hid',
      filename: 'BluetoothHidController.kt',
      path: 'pocket/src/main/java/com/powerstage/pocket/BluetoothHidController.kt',
      language: 'kotlin',
      summary: 'Turns an Android phone into a wireless Bluetooth keyboard and mouse (HID) for locked phones, smart TVs, or computers.',
      content: hidControllerKt,
    },
  ];
}
