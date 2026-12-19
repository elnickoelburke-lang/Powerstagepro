package com.powerstage.pro.nativehost

import android.app.admin.DevicePolicyManager
import android.content.Context
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

/**
 * Authorized Enterprise DevicePolicyManager inspection and staging posture manager.
 * Reports Device Owner, Profile Owner, active Device Admin, storage encryption,
 * and lock-task posture strictly through public Android Enterprise APIs.
 */
class DeviceAdminAndProvisioningManager(context: Context) {
    private val appContext = context.applicationContext
    private val dpm =
        appContext.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
    private val adminComponent = PowerStageDeviceAdminReceiver.getComponentName(appContext)

    fun isDeviceOwner(): Boolean {
        return try {
            dpm?.isDeviceOwnerApp(appContext.packageName) == true
        } catch (_: Throwable) {
            false
        }
    }

    fun isProfileOwner(): Boolean {
        return try {
            dpm?.isProfileOwnerApp(appContext.packageName) == true
        } catch (_: Throwable) {
            false
        }
    }

    fun isAdminActive(): Boolean {
        return try {
            dpm?.isAdminActive(adminComponent) == true
        } catch (_: Throwable) {
            false
        }
    }

    fun getProvisioningStatusJson(): JSONObject {
        val deviceOwner = isDeviceOwner()
        val profileOwner = isProfileOwner()
        val adminActive = isAdminActive()

        val lockTaskPackages = JSONArray()
        if (deviceOwner) {
            try {
                dpm?.getLockTaskPackages(adminComponent)?.forEach { pkg ->
                    lockTaskPackages.put(pkg)
                }
            } catch (_: Throwable) {
                // Ignore if unavailable
            }
        }

        val encryptionStatus = try {
            when (dpm?.storageEncryptionStatus) {
                DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE -> "active"
                DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE_DEFAULT_KEY -> "active_default_key"
                DevicePolicyManager.ENCRYPTION_STATUS_ACTIVE_PER_USER -> "active_per_user"
                DevicePolicyManager.ENCRYPTION_STATUS_INACTIVE -> "inactive"
                DevicePolicyManager.ENCRYPTION_STATUS_UNSUPPORTED -> "unsupported"
                else -> "unknown"
            }
        } catch (_: Throwable) {
            "unknown"
        }

        val dpmProvisionCommand =
            "adb shell dpm set-device-owner ${appContext.packageName}/${PowerStageDeviceAdminReceiver::class.java.name}"

        return JSONObject()
            .put("packageName", appContext.packageName)
            .put("adminReceiver", adminComponent.flattenToShortString())
            .put("isDeviceOwner", deviceOwner)
            .put("isProfileOwner", profileOwner)
            .put("isAdminActive", adminActive)
            .put("storageEncryptionStatus", encryptionStatus)
            .put("lockTaskPackages", lockTaskPackages)
            .put("sdk", Build.VERSION.SDK_INT)
            .put("dpmProvisionCommand", dpmProvisionCommand)
    }
}
