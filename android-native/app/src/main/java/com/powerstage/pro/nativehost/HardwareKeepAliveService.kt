package com.powerstage.pro.nativehost

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat

/**
 * Optional Foreground Service (`connectedDevice` type for Android 14/15 SDK 34/35) that holds
 * a Partial WakeLock and High-Performance / Low-Latency WifiLock during long staging,
 * USB-OTG, or Wireless mDNS bench sessions so Android does not throttle active hardware I/O.
 */
class HardwareKeepAliveService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }

        ensureNotificationChannel()
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        acquireLocks()
        isRunning = true
        return START_STICKY
    }

    override fun onDestroy() {
        isRunning = false
        releaseLocks()
        super.onDestroy()
    }

    private fun acquireLocks() {
        try {
            if (wakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
                wakeLock = pm?.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "PowerStagePro::BenchHardwareWakeLock"
                )?.apply {
                    setReferenceCounted(false)
                    // Bounded 2-hour max safety lease
                    acquire(2L * 60L * 60L * 1000L)
                }
            }
        } catch (_: Throwable) {
            // Keep resilient if wake lock is restricted
        }

        try {
            if (wifiLock == null) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                val lockMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    @Suppress("DEPRECATION")
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm?.createWifiLock(lockMode, "PowerStagePro::BenchWifiLock")?.apply {
                    setReferenceCounted(false)
                    acquire()
                }
            }
        } catch (_: Throwable) {
            // Keep resilient
        }
    }

    private fun releaseLocks() {
        try {
            wakeLock?.takeIf { it.isHeld }?.release()
        } catch (_: Throwable) {
            // Ignore
        }
        wakeLock = null

        try {
            wifiLock?.takeIf { it.isHeld }?.release()
        } catch (_: Throwable) {
            // Ignore
        }
        wifiLock = null
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "PowerStage Pro Hardware Bench Session",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps USB-OTG, mDNS, and BLE hardware sessions uninterrupted."
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            101,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(this, HardwareKeepAliveService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            102,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("PowerStage Pro Hardware Session Active")
            .setContentText("USB-OTG, Wireless mDNS & Wi-Fi Low-Latency Keep-Alive active")
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setOngoing(true)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopPending)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "powerstage_hardware_keepalive"
        private const val NOTIFICATION_ID = 4401
        const val ACTION_START = "com.powerstage.pro.nativehost.ACTION_START_KEEPALIVE"
        const val ACTION_STOP = "com.powerstage.pro.nativehost.ACTION_STOP_KEEPALIVE"

        @Volatile
        var isRunning: Boolean = false
            private set

        fun start(context: Context): Boolean {
            return try {
                val intent = Intent(context.applicationContext, HardwareKeepAliveService::class.java).apply {
                    action = ACTION_START
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.applicationContext.startForegroundService(intent)
                } else {
                    context.applicationContext.startService(intent)
                }
                true
            } catch (_: Throwable) {
                false
            }
        }

        fun stop(context: Context): Boolean {
            return try {
                context.applicationContext.stopService(
                    Intent(context.applicationContext, HardwareKeepAliveService::class.java)
                )
                isRunning = false
                true
            } catch (_: Throwable) {
                false
            }
        }
    }
}
