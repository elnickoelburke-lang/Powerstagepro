package com.powerstage.pro.nativehost

import android.app.admin.DeviceAdminReceiver
import android.content.ComponentName
import android.content.Context

/**
 * Standards-compliant Android Enterprise DeviceAdminReceiver.
 * Enables authorized Enterprise Device Owner / Profile Owner staging APIs ONLY when
 * explicitly provisioned by an IT administrator via `dpm set-device-owner` or 6-tap QR.
 */
class PowerStageDeviceAdminReceiver : DeviceAdminReceiver() {
    companion object {
        fun getComponentName(context: Context): ComponentName {
            return ComponentName(context.applicationContext, PowerStageDeviceAdminReceiver::class.java)
        }
    }
}
