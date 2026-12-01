# Add project specific ProGuard / R8 rules here.
# Preserve source file & line numbers for crash deobfuscation via mapping.txt
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,Exceptions

# ---------------------------------------------------------------------------
# 1. WebView @JavascriptInterface (MainActivity$NativeStreamBridge & Capacitor)
# ---------------------------------------------------------------------------
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep public class com.yesolve.nvidiapatch.mobile.MainActivity$NativeStreamBridge {
    public *;
}

# ---------------------------------------------------------------------------
# 2. Custom App Entry Points, Plugins, Services, Receivers & Widgets
# ---------------------------------------------------------------------------
-keep public class com.yesolve.nvidiapatch.mobile.MainActivity { *; }
-keep public class com.yesolve.nvidiapatch.mobile.StartupAdPlugin { *; }
-keep public class com.yesolve.nvidiapatch.mobile.StreamForegroundService { *; }
-keep public class com.yesolve.nvidiapatch.mobile.ScheduleAlarmReceiver { *; }
-keep public class com.yesolve.nvidiapatch.mobile.TaskWidgetProvider { *; }

# ---------------------------------------------------------------------------
# 3. Capacitor Core, Official Plugins & Cordova Bridge
# ---------------------------------------------------------------------------
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * {
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.Permission <methods>;
    @com.getcapacitor.PluginMethod <methods>;
}
-keep public class * extends com.getcapacitor.Plugin { *; }
-keep @com.getcapacitor.NativePlugin public class * {
    @com.getcapacitor.PluginMethod <methods>;
}
-keep class com.getcapacitor.** { *; }
-keep class com.capacitorjs.plugins.** { *; }
-keep class org.apache.cordova.** { *; }
-keep public class * extends org.apache.cordova.CordovaPlugin { *; }

# ---------------------------------------------------------------------------
# 4. Google Mobile Ads (AdMob) & Play Services
# ---------------------------------------------------------------------------
-keep public class com.google.android.gms.ads.** {
    public *;
}
-keep public class com.google.ads.** {
    public *;
}
-keep class com.google.android.gms.ads.MobileAdsInitProvider { *; }
-dontwarn com.google.android.gms.**

# ---------------------------------------------------------------------------
# 5. JSON / Gson / Org.JSON Serialization Safety
# ---------------------------------------------------------------------------
-keep class org.json.** { *; }
-keep class com.google.gson.** { *; }
-keepclassmembers,allowobfuscation class * {
    @com.google.gson.annotations.SerializedName <fields>;
}

# ---------------------------------------------------------------------------
# 6. Android Framework Components & Reflection Safety
# ---------------------------------------------------------------------------
-keep public class * extends android.app.Activity { <init>(); }
-keep public class * extends android.app.Service { <init>(); }
-keep public class * extends android.content.BroadcastReceiver { <init>(); }
-keep public class * extends android.appwidget.AppWidgetProvider { <init>(); }
-keep public class * extends android.content.ContentProvider { <init>(); }

# ---------------------------------------------------------------------------
# 7. AndroidX Room / WorkManager / Startup (R8 fullMode reflection keep rules for AdMob & WorkManager)
# ---------------------------------------------------------------------------
-keep class * extends androidx.room.RoomDatabase { <init>(); *; }
-keep class androidx.room.** { *; }
-keep class androidx.work.** { *; }
-keep class * implements androidx.startup.Initializer { <init>(); *; }
-keep @androidx.annotation.Keep class * { *; }

