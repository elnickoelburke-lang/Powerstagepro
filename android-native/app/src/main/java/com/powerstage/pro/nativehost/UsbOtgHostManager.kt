package com.powerstage.pro.nativehost

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets

data class UsbOtgTargetInfo(
    val deviceName: String,
    val vendorId: Int,
    val productId: Int,
    val manufacturerName: String?,
    val productName: String?,
    val serialNumber: String?,
    val hasPermission: Boolean,
    val supportsAdb: Boolean,
    val supportsFastboot: Boolean,
    val protocols: List<String>,
    val interfaceCount: Int
)

/**
 * Extended Native Android USB-OTG Host Mode manager.
 * Classifies and exposes:
 *   - Android ADB (0xFF/0x42/0x01) and Fastboot (0xFF/0x42/0x03)
 *   - Qualcomm EDL 9008 (0x05C6:0x9008), MediaTek BROM (0x0E8D), Samsung Odin/Download (0x04E8)
 *   - Apple usbmuxd (0x05AC), USB-Serial / CDC-ACM / UART (FTDI, CP210x, CH340, PL2303)
 *   - MTP/PTP Imaging (0x06) and HID Peripherals (0x03)
 * Also executes allowlisted Fastboot wire commands directly over USB-OTG Bulk IN/OUT endpoints.
 */
class UsbOtgHostManager(context: Context) {
    companion object {
        const val ACTION_USB_PERMISSION = "com.powerstage.pro.nativehost.USB_PERMISSION"
        private const val USB_CLASS_CDC_DATA = 10
        private const val USB_CLASS_COMM = 2
        private const val USB_CLASS_HID = 3
        private const val USB_CLASS_STILL_IMAGE = 6
        private const val USB_CLASS_VENDOR_SPEC = 255
        private const val USB_SUBCLASS_ADB = 66
        private const val USB_PROTOCOL_ADB = 1
        private const val USB_PROTOCOL_FASTBOOT = 3

        private val SERIAL_VENDOR_IDS = setOf(
            0x0403, // FTDI
            0x10C4, // Silicon Labs CP210x
            0x1A86, // WCH CH340/CH341
            0x067B  // Prolific PL2303
        )

        private val SAFE_FASTBOOT_REGEX = Regex(
            "^(getvar:[a-zA-Z0-9._-]{1,48}|oem device-info|reboot|reboot-bootloader|reboot-fastboot|reboot-recovery)$"
        )
    }

    private val appContext = context.applicationContext
    private val usbManager = appContext.getSystemService(Context.USB_SERVICE) as UsbManager

    fun listAttachedTargets(): List<UsbOtgTargetInfo> {
        val list = mutableListOf<UsbOtgTargetInfo>()
        for (device in usbManager.deviceList.values) {
            var adb = false
            var fastboot = false
            val protocols = linkedSetOf<String>()

            for (i in 0 until device.interfaceCount) {
                val iface: UsbInterface = device.getInterface(i)
                when {
                    iface.interfaceClass == USB_CLASS_VENDOR_SPEC &&
                        iface.interfaceSubclass == USB_SUBCLASS_ADB &&
                        iface.interfaceProtocol == USB_PROTOCOL_ADB -> {
                        adb = true
                        protocols.add("adb")
                    }
                    iface.interfaceClass == USB_CLASS_VENDOR_SPEC &&
                        iface.interfaceSubclass == USB_SUBCLASS_ADB &&
                        iface.interfaceProtocol == USB_PROTOCOL_FASTBOOT -> {
                        fastboot = true
                        protocols.add("fastboot")
                    }
                    iface.interfaceClass == USB_CLASS_COMM || iface.interfaceClass == USB_CLASS_CDC_DATA -> {
                        protocols.add("usb_serial_cdc")
                    }
                    iface.interfaceClass == USB_CLASS_STILL_IMAGE -> {
                        protocols.add("mtp_ptp")
                    }
                    iface.interfaceClass == USB_CLASS_HID -> {
                        protocols.add("hid")
                    }
                }
            }

            if (device.vendorId == 0x05C6 && device.productId == 0x9008) {
                protocols.add("qualcomm_edl_9008")
            }
            if (device.vendorId == 0x0E8D) {
                protocols.add("mediatek_brom")
            }
            if (device.vendorId == 0x04E8 && (device.productId == 0x685D || device.productId == 0x685E)) {
                protocols.add("samsung_odin")
            }
            if (device.vendorId == 0x05AC) {
                protocols.add("apple_usbmuxd")
            }
            if (device.vendorId in SERIAL_VENDOR_IDS) {
                protocols.add("usb_serial_uart")
            }
            if (protocols.isEmpty()) {
                protocols.add("usb_generic")
            }

            val granted = usbManager.hasPermission(device)
            val serial = if (granted) {
                try {
                    device.serialNumber
                } catch (_: SecurityException) {
                    null
                }
            } else {
                null
            }

            list.add(
                UsbOtgTargetInfo(
                    deviceName = device.deviceName,
                    vendorId = device.vendorId,
                    productId = device.productId,
                    manufacturerName = device.manufacturerName,
                    productName = device.productName,
                    serialNumber = serial,
                    hasPermission = granted,
                    supportsAdb = adb,
                    supportsFastboot = fastboot,
                    protocols = protocols.toList(),
                    interfaceCount = device.interfaceCount
                )
            )
        }
        return list
    }

    fun listAttachedTargetsJson(): JSONObject {
        val arr = JSONArray()
        for (t in listAttachedTargets()) {
            val protoArr = JSONArray()
            t.protocols.forEach { protoArr.put(it) }
            arr.put(
                JSONObject()
                    .put("deviceName", t.deviceName)
                    .put("vendorId", "0x%04x".format(t.vendorId))
                    .put("productId", "0x%04x".format(t.productId))
                    .put("manufacturerName", t.manufacturerName ?: JSONObject.NULL)
                    .put("productName", t.productName ?: JSONObject.NULL)
                    .put("serialNumber", t.serialNumber ?: JSONObject.NULL)
                    .put("hasPermission", t.hasPermission)
                    .put("supportsAdb", t.supportsAdb)
                    .put("supportsFastboot", t.supportsFastboot)
                    .put("protocols", protoArr)
                    .put("interfaceCount", t.interfaceCount)
            )
        }
        return JSONObject()
            .put("count", arr.length())
            .put("devices", arr)
    }

    fun requestPermissionForFirstPendingDevice(): Boolean {
        val target = usbManager.deviceList.values.firstOrNull { !usbManager.hasPermission(it) }
            ?: return false
        requestPermission(target)
        return true
    }

    fun requestPermission(device: UsbDevice) {
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val intent = Intent(ACTION_USB_PERMISSION).setPackage(appContext.packageName)
        val pendingIntent = PendingIntent.getBroadcast(appContext, 0, intent, flags)
        usbManager.requestPermission(device, pendingIntent)
    }

    /**
     * Executes an allowlisted Fastboot wire command (e.g. `getvar:product`, `getvar:all`, `reboot-bootloader`)
     * directly over a claimed Android USB-OTG Bulk IN/OUT interface.
     */
    fun sendFastbootCommand(rawCommand: String): JSONObject {
        val cmd = rawCommand.trim()
        if (!SAFE_FASTBOOT_REGEX.matches(cmd)) {
            return JSONObject()
                .put("ok", false)
                .put(
                    "error",
                    "Fastboot command \"$cmd\" is not in the native OTG allowlist (getvar:*, oem device-info, reboot*)."
                )
        }

        var matchedDevice: UsbDevice? = null
        var matchedInterface: UsbInterface? = null
        for (device in usbManager.deviceList.values) {
            for (i in 0 until device.interfaceCount) {
                val iface = device.getInterface(i)
                if (iface.interfaceClass == USB_CLASS_VENDOR_SPEC &&
                    iface.interfaceSubclass == USB_SUBCLASS_ADB &&
                    iface.interfaceProtocol == USB_PROTOCOL_FASTBOOT
                ) {
                    matchedDevice = device
                    matchedInterface = iface
                    break
                }
            }
            if (matchedDevice != null) break
        }

        val device = matchedDevice
            ?: return JSONObject().put("ok", false).put("error", "No USB-OTG Fastboot device is attached.")
        val iface = matchedInterface
            ?: return JSONObject().put("ok", false).put("error", "Fastboot USB interface unavailable.")

        if (!usbManager.hasPermission(device)) {
            requestPermission(device)
            return JSONObject()
                .put("ok", false)
                .put("error", "USB-OTG permission requested for Fastboot device; grant permission and retry.")
        }

        var epOut: UsbEndpoint? = null
        var epIn: UsbEndpoint? = null
        for (i in 0 until iface.endpointCount) {
            val ep = iface.getEndpoint(i)
            if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                if (ep.direction == UsbConstants.USB_DIR_OUT) epOut = ep
                if (ep.direction == UsbConstants.USB_DIR_IN) epIn = ep
            }
        }
        if (epOut == null || epIn == null) {
            return JSONObject().put("ok", false).put("error", "Fastboot Bulk IN/OUT endpoints missing.")
        }

        val connection = usbManager.openDevice(device)
            ?: return JSONObject().put("ok", false).put("error", "Failed to open USB-OTG device connection.")

        return try {
            if (!connection.claimInterface(iface, true)) {
                return JSONObject().put("ok", false).put("error", "Unable to claim Fastboot USB interface.")
            }
            val payload = cmd.toByteArray(StandardCharsets.UTF_8)
            val sent = connection.bulkTransfer(epOut, payload, payload.size, 3000)
            if (sent < 0) {
                return JSONObject().put("ok", false).put("error", "USB-OTG bulk write failed ($sent).")
            }

            val infoLines = mutableListOf<String>()
            val buffer = ByteArray(256)
            var finalStatus = "TIMEOUT"
            var finalMessage = ""

            for (attempt in 0 until 128) {
                val read = connection.bulkTransfer(epIn, buffer, buffer.size, 2500)
                if (read < 4) break
                val text = String(buffer, 0, read, StandardCharsets.UTF_8)
                val prefix = text.substring(0, 4)
                val body = text.substring(4)
                when (prefix) {
                    "INFO" -> infoLines.add(body)
                    "OKAY" -> {
                        finalStatus = "OKAY"
                        finalMessage = body
                        break
                    }
                    "FAIL" -> {
                        finalStatus = "FAIL"
                        finalMessage = body
                        break
                    }
                    else -> {
                        infoLines.add(text)
                        break
                    }
                }
            }

            val stdout = buildString {
                infoLines.forEach { append("(bootloader) ").append(it).append('\n') }
                if (finalMessage.isNotEmpty()) append(finalMessage).append('\n')
                append("Finished. Status: ").append(finalStatus)
            }

            JSONObject()
                .put("ok", finalStatus == "OKAY")
                .put("status", finalStatus)
                .put("stdout", stdout)
                .put("error", if (finalStatus == "OKAY") JSONObject.NULL else finalMessage.ifEmpty { finalStatus })
        } catch (err: Throwable) {
            JSONObject().put("ok", false).put("error", err.message ?: "USB-OTG Fastboot transfer failed.")
        } finally {
            try {
                connection.releaseInterface(iface)
            } catch (_: Throwable) {
                // Ignore
            }
            connection.close()
        }
    }

    fun formatAsAdbDevicesOutput(): String {
        val targets = listAttachedTargets().filter { it.supportsAdb || it.supportsFastboot }
        val sb = StringBuilder("List of devices attached\n")
        for (t in targets) {
            val serial = t.serialNumber ?: String.format("usb-%04x-%04x", t.vendorId, t.productId)
            val state = when {
                !t.hasPermission -> "unauthorized"
                t.supportsFastboot && !t.supportsAdb -> "fastboot"
                else -> "device"
            }
            val model = (t.productName ?: "Android").replace("\\s+".toRegex(), "_")
            sb.append(serial)
                .append('\t')
                .append(state)
                .append(" model:")
                .append(model)
                .append(" transport:usb_otg\n")
        }
        return sb.toString()
    }
}
