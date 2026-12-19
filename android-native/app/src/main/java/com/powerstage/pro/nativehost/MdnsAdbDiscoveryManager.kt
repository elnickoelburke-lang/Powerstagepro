package com.powerstage.pro.nativehost

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import java.util.concurrent.ConcurrentHashMap

data class DiscoveredAdbService(
    val instanceName: String,
    val serviceType: String,
    val hostAddress: String,
    val port: Int,
    val discoveredAtMs: Long = System.currentTimeMillis()
)

/**
 * Native Android mDNS discovery for Android 11+ Wireless Debugging
 * (_adb-tls-connect._tcp. and _adb-tls-pairing._tcp.) using Android NsdManager.
 * Bypasses browser network/mDNS sandbox limitations directly on the Android device.
 */
class MdnsAdbDiscoveryManager(context: Context) {
    private val appContext = context.applicationContext
    private val nsdManager = appContext.getSystemService(Context.NSD_SERVICE) as NsdManager
    private val wifiManager = appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
    private var multicastLock: WifiManager.MulticastLock? = null

    private val discovered = ConcurrentHashMap<String, DiscoveredAdbService>()
    private val activeListeners = mutableListOf<NsdManager.DiscoveryListener>()
    @Volatile
    private var running = false

    fun start() {
        if (running) return
        running = true
        try {
            multicastLock = wifiManager?.createMulticastLock("PowerStageMdnsLock")?.apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (_: Throwable) {
            // Continue even if multicast lock is unavailable on emulator
        }

        startServiceDiscovery("_adb-tls-connect._tcp.")
        startServiceDiscovery("_adb-tls-pairing._tcp.")
    }

    fun stop() {
        if (!running) return
        running = false
        for (listener in activeListeners) {
            try {
                nsdManager.stopServiceDiscovery(listener)
            } catch (_: Throwable) {
                // Ignore if already stopped
            }
        }
        activeListeners.clear()
        try {
            multicastLock?.takeIf { it.isHeld }?.release()
        } catch (_: Throwable) {
            // Ignore
        }
        multicastLock = null
    }

    fun getDiscoveredServices(): List<DiscoveredAdbService> {
        return discovered.values.sortedByDescending { it.discoveredAtMs }
    }

    /**
     * Formats discovered services in standard `adb mdns services` tabular output so
     * existing web parsers consume native Android discovery transparently.
     */
    fun formatAsAdbMdnsOutput(): String {
        val items = getDiscoveredServices()
        if (items.isEmpty()) return "List of discovered mdns services\n"
        val sb = StringBuilder("List of discovered mdns services\n")
        for (svc in items) {
            sb.append(svc.instanceName)
                .append('\t')
                .append(svc.serviceType)
                .append('\t')
                .append(svc.hostAddress)
                .append(':')
                .append(svc.port)
                .append('\n')
        }
        return sb.toString()
    }

    private fun startServiceDiscovery(serviceType: String) {
        val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(regType: String) = Unit

            override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                @Suppress("DEPRECATION")
                nsdManager.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                    override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) = Unit

                    override fun onServiceResolved(resolved: NsdServiceInfo) {
                        @Suppress("DEPRECATION")
                        val host = resolved.host?.hostAddress ?: return
                        val port = resolved.port
                        if (port !in 1..65535) return
                        val key = "${resolved.serviceName}|$serviceType"
                        discovered[key] = DiscoveredAdbService(
                            instanceName = resolved.serviceName,
                            serviceType = serviceType,
                            hostAddress = host,
                            port = port
                        )
                    }
                })
            }

            override fun onServiceLost(serviceInfo: NsdServiceInfo) {
                val key = "${serviceInfo.serviceName}|$serviceType"
                discovered.remove(key)
            }

            override fun onDiscoveryStopped(serviceType: String) = Unit
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
        }

        try {
            nsdManager.discoverServices(serviceType, NsdManager.PROTOCOL_DNS_SD, listener)
            activeListeners.add(listener)
        } catch (_: Throwable) {
            // Keep app resilient if NSD is temporarily unavailable
        }
    }
}
