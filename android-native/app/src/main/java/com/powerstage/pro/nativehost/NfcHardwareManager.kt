package com.powerstage.pro.nativehost

import android.app.Activity
import android.content.Context
import android.nfc.NdefMessage
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.tech.Ndef
import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets

/**
 * Native Android NFC foreground reader-mode manager.
 * Reads ISO-DEP / NFC-A/B/F/V asset tags, UID hex identifiers, and NDEF provisioning records
 * directly from Android hardware without browser Web NFC restrictions.
 */
class NfcHardwareManager(context: Context) {
    private val appContext = context.applicationContext
    private val nfcAdapter: NfcAdapter? = NfcAdapter.getDefaultAdapter(appContext)

    @Volatile
    private var readerModeActive: Boolean = false

    @Volatile
    private var lastTagSnapshot: JSONObject? = null

    fun isSupported(): Boolean = nfcAdapter != null

    fun isEnabled(): Boolean = nfcAdapter?.isEnabled == true

    fun enableReaderMode(activity: Activity, onTagDiscovered: (JSONObject) -> Unit) {
        val adapter = nfcAdapter ?: return
        if (!adapter.isEnabled) return
        val flags = NfcAdapter.FLAG_READER_NFC_A or
            NfcAdapter.FLAG_READER_NFC_B or
            NfcAdapter.FLAG_READER_NFC_F or
            NfcAdapter.FLAG_READER_NFC_V
        try {
            adapter.enableReaderMode(
                activity,
                { tag ->
                    val payload = parseTag(tag)
                    lastTagSnapshot = payload
                    onTagDiscovered(payload)
                },
                flags,
                null
            )
            readerModeActive = true
        } catch (_: Throwable) {
            readerModeActive = false
        }
    }

    fun disableReaderMode(activity: Activity) {
        val adapter = nfcAdapter ?: return
        try {
            adapter.disableReaderMode(activity)
        } catch (_: Throwable) {
            // Ignore if activity already detached
        }
        readerModeActive = false
    }

    fun getStatusJson(): JSONObject {
        return JSONObject()
            .put("supported", isSupported())
            .put("enabled", isEnabled())
            .put("readerModeActive", readerModeActive)
            .put("lastTag", lastTagSnapshot ?: JSONObject.NULL)
    }

    private fun parseTag(tag: Tag): JSONObject {
        val uidHex = tag.id?.joinToString(":") { b -> "%02X".format(b) } ?: ""
        val techs = JSONArray()
        tag.techList?.forEach { techs.put(it.substringAfterLast('.')) }

        val ndefRecords = JSONArray()
        try {
            val ndef = Ndef.get(tag)
            val cached: NdefMessage? = ndef?.cachedNdefMessage
            cached?.records?.forEach { rec ->
                val mimeType = rec.toMimeType()
                val uri = rec.toUri()?.toString()
                val textPreview = try {
                    String(rec.payload, StandardCharsets.UTF_8)
                        .replace(Regex("[^\\x20-\\x7E]"), "")
                        .take(512)
                } catch (_: Throwable) {
                    ""
                }
                ndefRecords.put(
                    JSONObject()
                        .put("tnf", rec.tnf.toInt())
                        .put("mimeType", mimeType ?: JSONObject.NULL)
                        .put("uri", uri ?: JSONObject.NULL)
                        .put("payloadPreview", textPreview)
                )
            }
        } catch (_: Throwable) {
            // Non-NDEF tag; UID and techList remain valid
        }

        return JSONObject()
            .put("uidHex", uidHex)
            .put("techList", techs)
            .put("ndefRecords", ndefRecords)
            .put("seenAtMs", System.currentTimeMillis())
    }
}
