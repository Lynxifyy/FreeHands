# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# JNI entry points are resolved by exact name from the native library.
-keepclasseswithmembernames,includedescriptorclasses class * {
    native <methods>;
}
-keep class dev.openhands.agentcanvas.freehands.LiteLLMInference { *; }
-keep class dev.openhands.agentcanvas.freehands.ScrcpyBridge { *; }

# The native frame sink calls FrameConsumer.onFrame by name on the object it
# was handed, so the interface and every implementation must keep that name.
-keep interface dev.openhands.agentcanvas.freehands.FrameConsumer { *; }
-keepclassmembers class * implements dev.openhands.agentcanvas.freehands.FrameConsumer {
    *** onFrame(...);
}
-keep class dev.openhands.agentcanvas.freehands.LiveFeedServer { *; }
