# PowerStage Pro — Optional Native Android APK Add-On (v2.0 Extended Hardware Suite)

This optional native Android wrapper lets technicians run PowerStage Pro as a standalone Android `.apk` with maximum authorized native hardware capabilities beyond browser sandbox limits:

- **Native Wi-Fi mDNS (`NsdManager`)**: Discovers `_adb-tls-connect._tcp.` and `_adb-tls-pairing._tcp.` endpoints directly on local Wi-Fi without needing a PC Host Companion Bridge.
- **Extended Native USB-OTG Host (`UsbManager`)**: Classifies and interacts with Android ADB (`0xFF/0x42/0x01`), Fastboot (`0xFF/0x42/0x03`, including direct bulk-transfer `getvar:*` & `reboot*` execution), Qualcomm EDL 9008 (`0x05C6:0x9008`), MediaTek BROM (`0x0E8D`), Samsung Download/Odin (`0x04E8`), Apple usbmuxd (`0x05AC`), USB-Serial/CDC-ACM/UART adapters (FTDI, CP210x, CH340, PL2303), MTP/PTP, and HID peripherals.
- **Native Bluetooth Classic & BLE (`BluetoothLeScanner`)**: Direct BLE advertisement discovery, RSSI, service UUID inspection, bonded Classic/LE device inventory, and Bluetooth 5.x PHY checks.
- **Native NFC Foreground Reader Mode (`NfcAdapter`)**: Reads ISO-DEP / NFC-A/B/F/V asset tag UIDs and NDEF provisioning payloads with real-time push events into the web app.
- **Native LAN, Wi-Fi Radio & Wake-on-LAN (`ConnectivityManager` / `WifiManager` / `DatagramSocket`)**: Live Wi-Fi band (2.4/5/6GHz), link speed, RSSI, interface IPv4 diagnostics, UDP Magic Packet Wake-on-LAN, and RFC1918-restricted local LAN TCP reachability probes.
- **Deep Hardware QC & Telemetry (`BatteryManager` / `SensorManager` / `CameraManager` / `VibratorManager`)**: Live battery current (mA), voltage (mV), estimated USB-PD wattage, thermal status, RAM/storage inventory, StrongBox/biometric flags, live hardware sensor snapshots, rear flash torch control, and haptic QC pulse.
- **Enterprise Device Admin & Bench Keep-Alive (`DeviceAdminReceiver` / `connectedDevice` Foreground Service)**: Standards-compliant Enterprise Device Owner / Profile Owner posture inspection (`dpm set-device-owner`) and optional WakeLock + Low-Latency WifiLock session continuity.
- **Native RPC Bridge (`window.PowerStageNative`)**: Automatically detected by `src/utils/nativeWebViewBridge.ts` on trusted origins only, with strict operation allowlists and RFC1918 LAN guards.

## How to Build the `.apk`

### Option A — Automatic Cloud Build (GitHub Actions)
1. Push this repository to GitHub.
2. Open the **Actions** tab and run **Build Optional Native Android APK**.
3. Download the compiled `powerstage-pro-native-debug.apk` from the workflow artifacts.

### Option B — Local Build (Android Studio)
1. Open the `android-native/` folder in Android Studio (JDK 17 + Android SDK 35).
2. Optional: point to your own deployment URL by passing `-PPOWERSTAGE_APP_URL=https://your-url`.
3. Click **Build -> Build Bundle(s) / APK(s) -> Build APK(s)** (or run `./gradlew assembleDebug`).
