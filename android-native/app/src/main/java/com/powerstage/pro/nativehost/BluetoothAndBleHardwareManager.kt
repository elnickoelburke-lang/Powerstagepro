package com.powerstage.pro.nativehost

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Native Android Bluetooth Classic & BLE hardware manager.
 * Provides real BLE advertisement discovery, RSSI, service UUID inspection,
 * bonded Classic/Dual/LE device listing, and Bluetooth 5.x PHY capability probing.
 */
class BluetoothAndBleHardwareManager(context: Context) {
    private val appContext = context.applicationContext
    private val bluetoothManager =
        appContext.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    private val adapter: BluetoothAdapter?
        get() = bluetoothManager?.adapter

    fun hasScanPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.BLUETOOTH_SCAN
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.BLUETOOTH
            ) == PackageManager.PERMISSION_GRANTED
        }
    }

    fun hasConnectPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.BLUETOOTH_CONNECT
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.BLUETOOTH
            ) == PackageManager.PERMISSION_GRANTED
        }
    }

    fun getCapabilitiesJson(): JSONObject {
        val bt = adapter
        val pm = appContext.packageManager
        return JSONObject()
            .put("supported", bt != null)
            .put("bleSupported", pm.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE))
            .put("enabled", bt?.isEnabled == true)
            .put("hasScanPermission", hasScanPermission())
            .put("hasConnectPermission", hasConnectPermission())
            .put("le2MPhySupported", bt?.isLe2MPhySupported == true)
            .put("leCodedPhySupported", bt?.isLeCodedPhySupported == true)
            .put("leExtendedAdvertisingSupported", bt?.isLeExtendedAdvertisingSupported == true)
            .put("multipleAdvertisementSupported", bt?.isMultipleAdvertisementSupported == true)
    }

    @SuppressLint("MissingPermission")
    fun getBondedDevicesJson(): JSONArray {
        val out = JSONArray()
        val bt = adapter ?: return out
        if (!bt.isEnabled || !hasConnectPermission()) return out

        val bonded = try {
            bt.bondedDevices ?: emptySet()
        } catch (_: SecurityException) {
            emptySet()
        }

        for (device in bonded) {
            out.put(
                JSONObject()
                    .put("name", device.name ?: "Unnamed Bluetooth Device")
                    .put("address", device.address ?: "")
                    .put("type", decodeDeviceType(device.type))
                    .put("bonded", true)
            )
        }
        return out
    }

    /**
     * Runs a bounded BLE scan on a background thread and returns discovered BLE advertisements
     * plus currently bonded Classic/LE devices.
     */
    @SuppressLint("MissingPermission")
    fun scanBleJson(requestedDurationMs: Long = 3000L): JSONObject {
        val durationMs = requestedDurationMs.coerceIn(1000L, 8000L)
        val bt = adapter
        if (bt == null) {
            return JSONObject()
                .put("ok", false)
                .put("error", "Bluetooth hardware adapter not present on this device.")
                .put("capabilities", getCapabilitiesJson())
        }
        if (!bt.isEnabled) {
            return JSONObject()
                .put("ok", false)
                .put("error", "Bluetooth radio is turned off. Enable Bluetooth in Android Settings.")
                .put("capabilities", getCapabilitiesJson())
        }
        if (!hasScanPermission()) {
            return JSONObject()
                .put("ok", false)
                .put("error", "BLUETOOTH_SCAN permission not granted yet. Request permissions first.")
                .put("capabilities", getCapabilitiesJson())
        }

        val scanner = bt.bluetoothLeScanner
        if (scanner == null) {
            return JSONObject()
                .put("ok", false)
                .put("error", "BluetoothLeScanner unavailable on this Android build.")
                .put("bondedDevices", getBondedDevicesJson())
        }

        val discovered = ConcurrentHashMap<String, JSONObject>()
        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                recordResult(result)
            }

            override fun onBatchScanResults(results: MutableList<ScanResult>) {
                results.forEach { recordResult(it) }
            }

            private fun recordResult(result: ScanResult) {
                val dev = result.device ?: return
                val addr = dev.address ?: return
                val record = result.scanRecord
                val safeName = record?.deviceName
                    ?: if (hasConnectPermission()) {
                        try {
                            dev.name
                        } catch (_: SecurityException) {
                            null
                        }
                    } else {
                        null
                    }
                    ?: "BLE Peripheral"

                val uuids = JSONArray()
                record?.serviceUuids?.forEach { parcelUuid ->
                    uuids.put(parcelUuid.uuid.toString())
                }

                val manufacturerIds = JSONArray()
                record?.manufacturerSpecificData?.let { sparse ->
                    for (i in 0 until sparse.size()) {
                        manufacturerIds.put("0x%04x".format(sparse.keyAt(i)))
                    }
                }

                val entry = JSONObject()
                    .put("address", addr)
                    .put("name", safeName)
                    .put("rssi", result.rssi)
                    .put("txPower", result.txPower)
                    .put("connectable", result.isConnectable)
                    .put("serviceUuids", uuids)
                    .put("manufacturerIds", manufacturerIds)
                    .put("seenAtMs", System.currentTimeMillis())

                discovered[addr] = entry
            }
        }

        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()

        val waitLatch = CountDownLatch(1)
        try {
            scanner.startScan(null, settings, callback)
            waitLatch.await(durationMs, TimeUnit.MILLISECONDS)
        } catch (err: Throwable) {
            return JSONObject()
                .put("ok", false)
                .put("error", err.message ?: "BLE scan failed")
                .put("capabilities", getCapabilitiesJson())
        } finally {
            try {
                scanner.stopScan(callback)
            } catch (_: Throwable) {
                // Ignore if adapter toggled mid-scan
            }
        }

        val bleArray = JSONArray()
        discovered.values
            .sortedByDescending { it.optInt("rssi", -127) }
            .forEach { bleArray.put(it) }

        return JSONObject()
            .put("ok", true)
            .put("durationMs", durationMs)
            .put("discoveredCount", bleArray.length())
            .put("bleDevices", bleArray)
            .put("bondedDevices", getBondedDevicesJson())
            .put("capabilities", getCapabilitiesJson())
    }

    private fun decodeDeviceType(type: Int): String {
        return when (type) {
            BluetoothDevice.DEVICE_TYPE_CLASSIC -> "classic"
            BluetoothDevice.DEVICE_TYPE_LE -> "ble"
            BluetoothDevice.DEVICE_TYPE_DUAL -> "dual"
            else -> "unknown"
        }
    }
}
