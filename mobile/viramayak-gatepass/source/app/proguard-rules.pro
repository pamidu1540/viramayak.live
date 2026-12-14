# Add project specific ProGuard rules here.
# Gson DTOs are constructed reflectively, including optional network fields.
-keep class com.example.remote.GateQueryRequest { *; }
-keep class com.example.remote.GateQueryResponse { *; }
-keep class com.example.remote.BatchSyncResponse { *; }
-keep class com.example.remote.AdmissionConflict { *; }
-keep class com.example.remote.RemoteTicket { *; }
-keep class com.example.data.TicketEntity { *; }
# OkHttp probes these optional JVM providers; Android uses its platform TLS provider.
-dontwarn org.bouncycastle.jsse.**
-dontwarn org.conscrypt.**
-dontwarn org.openjsse.**

# Google Code Scanner (play-services-code-scanner) & Google Play Services reflection
-keep class com.google.android.gms.internal.mlkit_code_scanner.** { *; }
-keep interface com.google.android.gms.internal.mlkit_code_scanner.** { *; }
-keep class com.google.android.gms.code.scanner.** { *; }
-keep interface com.google.android.gms.code.scanner.** { *; }
-keep class com.google.mlkit.vision.codescanner.** { *; }
-keep interface com.google.mlkit.vision.codescanner.** { *; }
-keep class com.google.android.gms.common.moduleinstall.** { *; }
-keep interface com.google.android.gms.common.moduleinstall.** { *; }
-keep class com.google.android.gms.common.** { *; }
-keep class com.google.android.gms.tasks.** { *; }
-keep class com.google.android.gms.dynamic.** { *; }
-dontwarn com.google.android.gms.internal.mlkit_code_scanner.**
-dontwarn com.google.mlkit.vision.codescanner.**

# Preserve line numbers for release stack traces
-keepattributes SourceFile,LineNumberTable
