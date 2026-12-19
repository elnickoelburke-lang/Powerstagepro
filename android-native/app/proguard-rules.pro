# Preserve JS bridge methods exposed to the trusted WebView
-keepclassmembers class com.powerstage.pro.nativehost.PowerStageNativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}
