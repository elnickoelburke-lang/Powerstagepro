package com.powerstage.pro.nativehost

import android.content.Context
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket

/**
 * Native Android LAN, Wi-Fi radio diagnostics, Wake-on-LAN (UDP Magic Packet),
 * and RFC1918-restricted local TCP port probe manager.
 *
 * Security:
 *   - All raw TCP probes and UDP Wake-on-LAN targets are strictly limited to
 *     private RFC1918 / link-local / loopback / broadcast IPv4 ranges to prevent SSRF.
 */
class NetworkAndLanHardwareManager(context: Context) {
    private val appContext = context.applicationContext
    private val connectivityManager =
        appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    private val wifiManager =
        appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager

    fun getNetworkDiagnosticsJson(): JSONObject {
        val activeNetwork = connectivityManager?.activeNetwork
        val caps = activeNetwork?.let { connectivityManager?.getNetworkCapabilities(it) }
        val transports = JSONArray()
        if (caps != null) {
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) transports.put("wifi")
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) transports.put("ethernet")
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) transports.put("cellular")
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) transports.put("vpn")
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_BLUETOOTH)) transports.put("bluetooth")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                caps.hasTransport(NetworkCapabilities.TRANSPORT_USB)
            ) {
                transports.put("usb_tethering")
            }
        }

        val interfaces = JSONArray()
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces()
            while (ifaces != null && ifaces.hasMoreElements()) {
                val nif = ifaces.nextElement()
                if (!nif.isUp || nif.isLoopback) continue
                val addrs = JSONArray()
                val inetAddrs = nif.inetAddresses
                while (inetAddrs.hasMoreElements()) {
                    val addr = inetAddrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        addrs.put(addr.hostAddress ?: "")
                    }
                }
                if (addrs.length() > 0) {
                    interfaces.put(
                        JSONObject()
                            .put("name", nif.name)
                            .put("ipv4", addrs)
                    )
                }
            }
        } catch (_: Throwable) {
            // Keep resilient if interface enumeration is restricted
        }

        @Suppress("DEPRECATION")
        val wifiInfo = try {
            wifiManager?.connectionInfo
        } catch (_: Throwable) {
            null
        }

        val freqMhz = wifiInfo?.frequency ?: -1
        val band = when {
            freqMhz in 2400..2500 -> "2.4GHz"
            freqMhz in 4900..5900 -> "5GHz"
            freqMhz in 5925..7125 -> "6GHz"
            else -> "unknown"
        }

        val pm = appContext.packageManager
        val wifiObj = JSONObject()
            .put("wifiEnabled", wifiManager?.isWifiEnabled == true)
            .put("linkSpeedMbps", wifiInfo?.linkSpeed ?: -1)
            .put("frequencyMhz", freqMhz)
            .put("band", band)
            .put("rssiDbm", wifiInfo?.rssi ?: -127)
            .put("supports5Ghz", wifiManager?.is5GHzBandSupported == true)
            .put(
                "supports6Ghz",
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    wifiManager?.is6GHzBandSupported == true
                } else {
                    false
                }
            )
            .put("supportsWifiDirect", pm.hasSystemFeature(PackageManager.FEATURE_WIFI_DIRECT))

        return JSONObject()
            .put("transports", transports)
            .put("downstreamKbps", caps?.linkDownstreamBandwidthKbps ?: -1)
            .put("upstreamKbps", caps?.linkUpstreamBandwidthKbps ?: -1)
            .put("wifi", wifiObj)
            .put("interfaces", interfaces)
    }

    /**
     * Validates that an IPv4 literal belongs strictly to local LAN / loopback / link-local
     * (or limited broadcast when allowed) to eliminate SSRF against external public hosts.
     */
    fun isAllowedLocalIpv4(host: String, allowBroadcast: Boolean = false): Boolean {
        val parts = host.trim().split(".")
        if (parts.size != 4) return false
        val octets = parts.map { it.toIntOrNull() ?: return false }
        if (octets.any { it !in 0..255 }) return false

        val a = octets[0]
        val b = octets[1]
        if (allowBroadcast && a == 255 && b == 255 && octets[2] == 255 && octets[3] == 255) {
            return true
        }
        return when {
            a == 10 -> true // RFC1918 10.0.0.0/8
            a == 172 && b in 16..31 -> true // RFC1918 172.16.0.0/12
            a == 192 && b == 168 -> true // RFC1918 192.168.0.0/16
            a == 127 -> true // Loopback 127.0.0.0/8
            a == 169 && b == 254 -> true // Link-local 169.254.0.0/16
            else -> false
        }
    }

    /**
     * Sends a standard 102-byte Wake-on-LAN UDP Magic Packet on the local LAN.
     */
    fun sendWakeOnLan(
        macAddress: String,
        broadcastIp: String = "255.255.255.255",
        port: Int = 9
    ): JSONObject {
        val targetIp = broadcastIp.trim().ifEmpty { "255.255.255.255" }
        if (!isAllowedLocalIpv4(targetIp, allowBroadcast = true)) {
            return JSONObject()
                .put("ok", false)
                .put("error", "Broadcast IP must be a private LAN IPv4 or 255.255.255.255.")
        }
        if (port !in 1..65535) {
            return JSONObject().put("ok", false).put("error", "Invalid UDP port.")
        }

        val cleanedMac = macAddress.trim().replace(":", "").replace("-", "")
        if (!cleanedMac.matches(Regex("^[0-9A-Fa-f]{12}$"))) {
            return JSONObject()
                .put("ok", false)
                .put("error", "Invalid MAC address format. Expected AA:BB:CC:DD:EE:FF.")
        }

        val macBytes = ByteArray(6) { idx ->
            cleanedMac.substring(idx * 2, idx * 2 + 2).toInt(16).toByte()
        }

        val packetBytes = ByteArray(6 + 16 * 6)
        for (i in 0 until 6) packetBytes[i] = 0xFF.toByte()
        for (i in 0 until 16) {
            System.arraycopy(macBytes, 0, packetBytes, 6 + i * 6, 6)
        }

        return try {
            val address = InetAddress.getByName(targetIp)
            DatagramSocket().use { socket ->
                socket.broadcast = true
                val packet = DatagramPacket(packetBytes, packetBytes.size, address, port)
                socket.send(packet)
            }
            JSONObject()
                .put("ok", true)
                .put("macAddress", macAddress.uppercase())
                .put("broadcastIp", targetIp)
                .put("port", port)
                .put("bytesSent", packetBytes.size)
        } catch (err: Throwable) {
            JSONObject()
                .put("ok", false)
                .put("error", err.message ?: "Failed to transmit Wake-on-LAN magic packet.")
        }
    }

    /**
     * Probes an authorized local LAN IPv4:port TCP endpoint (e.g. Wireless ADB / SSH / bench host).
     */
    fun probeLocalTcp(host: String, port: Int, timeoutMs: Int = 1800): JSONObject {
        val cleanHost = host.trim()
        if (!isAllowedLocalIpv4(cleanHost, allowBroadcast = false)) {
            return JSONObject()
                .put("ok", false)
                .put("reachable", false)
                .put("error", "TCP probe restricted strictly to private RFC1918 / link-local / loopback IPv4 addresses.")
        }
        if (port !in 1..65535) {
            return JSONObject().put("ok", false).put("reachable", false).put("error", "Invalid TCP port.")
        }

        val safeTimeout = timeoutMs.coerceIn(250, 5000)
        val startedAt = System.currentTimeMillis()
        return try {
            Socket().use { socket ->
                socket.connect(InetSocketAddress(cleanHost, port), safeTimeout)
            }
            val latencyMs = (System.currentTimeMillis() - startedAt).coerceAtLeast(1)
            JSONObject()
                .put("ok", true)
                .put("reachable", true)
                .put("host", cleanHost)
                .put("port", port)
                .put("latencyMs", latencyMs)
        } catch (err: Throwable) {
            JSONObject()
                .put("ok", false)
                .put("reachable", false)
                .put("host", cleanHost)
                .put("port", port)
                .put("error", err.message ?: "Unreachable")
        }
    }
}
