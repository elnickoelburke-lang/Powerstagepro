package com.powerstage.pro.nativehost

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.StatFs
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.abs

/**
 * Native Android deep hardware telemetry, QC diagnostics, battery/USB-PD metering,
 * full hardware sensor inventory + live sampling, camera torch control, and haptic QC pulse.
 */
class DeviceTelemetryAndSensorsManager(context: Context) {
    private val appContext = context.applicationContext
    private val batteryManager =
        appContext.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
    private val sensorManager =
        appContext.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
    private val powerManager =
        appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
    private val cameraManager =
        appContext.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
    private val audioManager =
        appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    private val activityManager =
        appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager

    fun getBatteryTelemetryJson(): JSONObject {
        val intent = appContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100)?.coerceAtLeast(1) ?: 100
        val percent = if (level >= 0) (level * 100) / scale else -1
        val voltageMv = intent?.getIntExtra(BatteryManager.EXTRA_VOLTAGE, -1) ?: -1
        val tempTenthsC = intent?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE) ?: Int.MIN_VALUE
        val tempC = if (tempTenthsC != Int.MIN_VALUE) tempTenthsC / 10.0 else null
        val plugged = intent?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
        val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, BatteryManager.BATTERY_STATUS_UNKNOWN)
            ?: BatteryManager.BATTERY_STATUS_UNKNOWN
        val health = intent?.getIntExtra(BatteryManager.EXTRA_HEALTH, BatteryManager.BATTERY_HEALTH_UNKNOWN)
            ?: BatteryManager.BATTERY_HEALTH_UNKNOWN

        val currentNowUa = batteryManager?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_NOW) ?: Int.MIN_VALUE
        val currentAvgUa = batteryManager?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_AVERAGE) ?: Int.MIN_VALUE
        val chargeCounterUah = batteryManager?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER) ?: Int.MIN_VALUE

        val currentMa = if (currentNowUa != Int.MIN_VALUE) currentNowUa / 1000.0 else null
        val estimatedWatts = if (voltageMv > 0 && currentMa != null) {
            ((voltageMv / 1000.0) * (abs(currentMa) / 1000.0))
        } else {
            null
        }

        val chargeSource = when {
            (plugged and BatteryManager.BATTERY_PLUGGED_AC) != 0 -> "ac_usb_pd"
            (plugged and BatteryManager.BATTERY_PLUGGED_USB) != 0 -> "usb_data_port"
            (plugged and BatteryManager.BATTERY_PLUGGED_WIRELESS) != 0 -> "wireless_qi"
            else -> "battery"
        }

        return JSONObject()
            .put("levelPercent", percent)
            .put("voltageMv", voltageMv)
            .put("temperatureC", tempC ?: JSONObject.NULL)
            .put("currentNowMa", currentMa ?: JSONObject.NULL)
            .put("currentAvgMa", if (currentAvgUa != Int.MIN_VALUE) currentAvgUa / 1000.0 else JSONObject.NULL)
            .put("chargeCounterMah", if (chargeCounterUah != Int.MIN_VALUE) chargeCounterUah / 1000.0 else JSONObject.NULL)
            .put("estimatedWatts", estimatedWatts?.let { Math.round(it * 100.0) / 100.0 } ?: JSONObject.NULL)
            .put("chargeSource", chargeSource)
            .put("charging", status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL)
            .put("health", decodeBatteryHealth(health))
    }

    fun getHardwareInventoryJson(): JSONObject {
        val pm = appContext.packageManager
        val memInfo = ActivityManager.MemoryInfo()
        activityManager?.getMemoryInfo(memInfo)

        val statFs = StatFs(Environment.getDataDirectory().path)
        val totalStorageBytes = statFs.totalBytes
        val availStorageBytes = statFs.availableBytes

        val cameras = JSONArray()
        try {
            cameraManager?.cameraIdList?.forEach { camId ->
                val chars = cameraManager.getCameraCharacteristics(camId)
                val facing = when (chars.get(CameraCharacteristics.LENS_FACING)) {
                    CameraCharacteristics.LENS_FACING_BACK -> "back"
                    CameraCharacteristics.LENS_FACING_FRONT -> "front"
                    CameraCharacteristics.LENS_FACING_EXTERNAL -> "external"
                    else -> "unknown"
                }
                val hasFlash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
                cameras.put(
                    JSONObject()
                        .put("id", camId)
                        .put("facing", facing)
                        .put("hasFlash", hasFlash)
                )
            }
        } catch (_: Throwable) {
            // Camera service restricted
        }

        val sensors = JSONArray()
        sensorManager?.getSensorList(Sensor.TYPE_ALL)?.forEach { s ->
            sensors.put(
                JSONObject()
                    .put("name", s.name)
                    .put("vendor", s.vendor)
                    .put("type", s.type)
                    .put("powerMa", s.power.toDouble())
            )
        }

        val thermalStatus = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            decodeThermalStatus(powerManager?.currentThermalStatus ?: PowerManager.THERMAL_STATUS_NONE)
        } else {
            "unsupported_pre_q"
        }

        val socModel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Build.SOC_MODEL
        } else {
            Build.HARDWARE
        }

        val strongBoxSupported = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pm.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)
        } else {
            false
        }

        val abis = JSONArray()
        Build.SUPPORTED_ABIS.forEach { abis.put(it) }

        return JSONObject()
            .put("manufacturer", Build.MANUFACTURER)
            .put("brand", Build.BRAND)
            .put("model", Build.MODEL)
            .put("device", Build.DEVICE)
            .put("hardware", Build.HARDWARE)
            .put("socModel", socModel)
            .put("sdk", Build.VERSION.SDK_INT)
            .put("androidRelease", Build.VERSION.RELEASE)
            .put("securityPatch", Build.VERSION.SECURITY_PATCH)
            .put("supportedAbis", abis)
            .put("totalRamMb", memInfo.totalMem / (1024L * 1024L))
            .put("availableRamMb", memInfo.availMem / (1024L * 1024L))
            .put("totalStorageGb", Math.round((totalStorageBytes / 1_000_000_000.0) * 10.0) / 10.0)
            .put("availableStorageGb", Math.round((availStorageBytes / 1_000_000_000.0) * 10.0) / 10.0)
            .put("thermalStatus", thermalStatus)
            .put("audioSpeakerphoneOn", audioManager?.isSpeakerphoneOn == true)
            .put("audioMusicActive", audioManager?.isMusicActive == true)
            .put("cameras", cameras)
            .put("sensorCount", sensors.length())
            .put("sensors", sensors)
            .put(
                "hardwareFeatures",
                JSONObject()
                    .put("usbHost", pm.hasSystemFeature(PackageManager.FEATURE_USB_HOST))
                    .put("usbAccessory", pm.hasSystemFeature(PackageManager.FEATURE_USB_ACCESSORY))
                    .put("bluetoothLe", pm.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE))
                    .put("nfc", pm.hasSystemFeature(PackageManager.FEATURE_NFC))
                    .put("wifiDirect", pm.hasSystemFeature(PackageManager.FEATURE_WIFI_DIRECT))
                    .put("strongBoxKeystore", strongBoxSupported)
                    .put("fingerprint", pm.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT))
                    .put(
                        "faceBiometric",
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            pm.hasSystemFeature(PackageManager.FEATURE_FACE)
                        } else {
                            false
                        }
                    )
            )
    }

    /**
     * Captures a quick bounded live reading from key hardware sensors for QC verification.
     */
    fun getSensorSnapshotJson(): JSONObject {
        val sm = sensorManager ?: return JSONObject().put("ok", false).put("error", "SensorManager unavailable")
        val targetTypes = listOf(
            Sensor.TYPE_ACCELEROMETER to "accelerometer",
            Sensor.TYPE_GYROSCOPE to "gyroscope",
            Sensor.TYPE_MAGNETIC_FIELD to "magnetometer",
            Sensor.TYPE_LIGHT to "ambientLightLux",
            Sensor.TYPE_PROXIMITY to "proximityCm",
            Sensor.TYPE_PRESSURE to "barometerHpa"
        )

        val readings = ConcurrentHashMap<String, JSONArray>()
        val registered = mutableListOf<Sensor>()
        val latch = CountDownLatch(1)

        val listener = object : SensorEventListener {
            override fun onSensorChanged(event: SensorEvent) {
                val label = targetTypes.firstOrNull { it.first == event.sensor.type }?.second ?: return
                if (!readings.containsKey(label)) {
                    val vals = JSONArray()
                    event.values.forEach { v ->
                        vals.put(Math.round(v * 1000.0) / 1000.0)
                    }
                    readings[label] = vals
                    if (readings.size >= registered.size) {
                        latch.countDown()
                    }
                }
            }

            override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
        }

        try {
            for ((type, _) in targetTypes) {
                val sensor = sm.getDefaultSensor(type) ?: continue
                if (sm.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_FASTEST)) {
                    registered.add(sensor)
                }
            }
            if (registered.isNotEmpty()) {
                latch.await(600, TimeUnit.MILLISECONDS)
            }
        } finally {
            sm.unregisterListener(listener)
        }

        val readingsObj = JSONObject()
        readings.forEach { (k, v) -> readingsObj.put(k, v) }

        return JSONObject()
            .put("ok", true)
            .put("sampledCount", readings.size)
            .put("readings", readingsObj)
            .put("capturedAtMs", System.currentTimeMillis())
    }

    fun setTorchEnabled(enabled: Boolean): JSONObject {
        val cm = cameraManager ?: return JSONObject().put("ok", false).put("error", "CameraManager unavailable")
        return try {
            val flashCameraId = cm.cameraIdList.firstOrNull { id ->
                val chars = cm.getCameraCharacteristics(id)
                chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true &&
                    chars.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
            } ?: cm.cameraIdList.firstOrNull { id ->
                cm.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
            }

            if (flashCameraId == null) {
                return JSONObject().put("ok", false).put("error", "No hardware camera flash unit found.")
            }
            cm.setTorchMode(flashCameraId, enabled)
            JSONObject()
                .put("ok", true)
                .put("cameraId", flashCameraId)
                .put("torchEnabled", enabled)
        } catch (err: Throwable) {
            JSONObject().put("ok", false).put("error", err.message ?: "Unable to toggle camera torch.")
        }
    }

    fun triggerHapticPulse(durationMs: Long = 120L): JSONObject {
        val safeDuration = durationMs.coerceIn(25L, 1000L)
        val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vm = appContext.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
            vm?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            appContext.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }

        if (vibrator == null || !vibrator.hasVibrator()) {
            return JSONObject().put("ok", false).put("error", "No hardware vibrator motor detected.")
        }

        return try {
            vibrator.vibrate(VibrationEffect.createOneShot(safeDuration, VibrationEffect.DEFAULT_AMPLITUDE))
            JSONObject().put("ok", true).put("durationMs", safeDuration)
        } catch (err: Throwable) {
            JSONObject().put("ok", false).put("error", err.message ?: "Haptic vibration failed.")
        }
    }

    private fun decodeBatteryHealth(health: Int): String {
        return when (health) {
            BatteryManager.BATTERY_HEALTH_GOOD -> "good"
            BatteryManager.BATTERY_HEALTH_OVERHEAT -> "overheat"
            BatteryManager.BATTERY_HEALTH_DEAD -> "dead"
            BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE -> "over_voltage"
            BatteryManager.BATTERY_HEALTH_COLD -> "cold"
            else -> "unknown"
        }
    }

    private fun decodeThermalStatus(status: Int): String {
        return when (status) {
            PowerManager.THERMAL_STATUS_NONE -> "nominal"
            PowerManager.THERMAL_STATUS_LIGHT -> "light"
            PowerManager.THERMAL_STATUS_MODERATE -> "moderate"
            PowerManager.THERMAL_STATUS_SEVERE -> "severe"
            PowerManager.THERMAL_STATUS_CRITICAL -> "critical"
            PowerManager.THERMAL_STATUS_EMERGENCY -> "emergency"
            PowerManager.THERMAL_STATUS_SHUTDOWN -> "shutdown"
            else -> "unknown"
        }
    }
}
