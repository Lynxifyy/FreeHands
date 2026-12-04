package dev.openhands.agentcanvas.freehands

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import dev.openhands.agentcanvas.BuildConfig
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * In-app updater for the Android shell.
 *
 * The web layer decides *whether* and *what* to install (it reads the FreeHands
 * release and picks the APK); this plugin downloads the APK and hands it to
 * Android's package installer. The user still confirms the install — that is an
 * OS requirement and cannot be skipped.
 *
 * Exposed to JavaScript as `Capacitor.Plugins.FreeHandsUpdater`, and adapted
 * into `window.freehandsUpdater` by `installAppUpdaterBridge()`.
 */
@CapacitorPlugin(name = "FreeHandsUpdater")
class FreeHandsUpdaterPlugin : Plugin() {

    private val executor = Executors.newSingleThreadExecutor()
    private val downloading = AtomicBoolean(false)

    private companion object {
        /** Release hosts the updater is willing to download from. */
        val ALLOWED_HOSTS = setOf(
            "github.com",
            "objects.githubusercontent.com",
            "release-assets.githubusercontent.com",
            "github-releases.githubusercontent.com",
        )
        const val MAX_REDIRECTS = 5
        const val MAX_APK_BYTES = 100L * 1024 * 1024
    }

    @PluginMethod
    fun getInstalledVersion(call: PluginCall) {
        val result = JSObject()
        result.put("version", BuildConfig.VERSION_NAME)
        call.resolve(result)
    }

    @PluginMethod
    fun downloadAndInstall(call: PluginCall) {
        val url = call.getString("url")
        if (url.isNullOrBlank()) {
            call.reject("A download URL is required.")
            return
        }

        if (!downloading.compareAndSet(false, true)) {
            call.reject("A download is already in progress.")
            return
        }

        executor.execute {
            try {
                val apk = download(url)
                verifyApkSignature(apk)
                verifyNewerVersion(apk)
                launchInstaller(apk)
                call.resolve()
            } catch (error: Throwable) {
                File(context.cacheDir, AppUpdater.APK_FILE_NAME).delete()
                call.reject("Download failed: ${error.message}")
            } finally {
                downloading.set(false)
            }
        }
    }

    /** Reject anything that is not an HTTPS GitHub release asset URL. */
    private fun validateReleaseUrl(raw: String): URL {
        val url = URL(raw)
        if (url.protocol != "https") {
            throw IllegalArgumentException("Only https:// download URLs are allowed")
        }
        val host = url.host.lowercase()
        if (host !in ALLOWED_HOSTS && !host.endsWith(".githubusercontent.com")) {
            throw IllegalArgumentException("Downloads are only allowed from GitHub releases")
        }
        return url
    }

    /**
     * The downloaded APK must be signed by the same certificate as the
     * installed app, otherwise an attacker-controlled URL could replace the
     * package with their own build (Android's installer only checks that the
     * update is signed, not that it matches this app).
     */
    private fun verifyApkSignature(apk: File) {
        val flags = packageFlags()
        val manager = context.packageManager
        val archive = manager.getPackageArchiveInfo(apk.absolutePath, flags)
            ?: throw IllegalStateException("Downloaded file is not an APK")
        if (archive.packageName != context.packageName) {
            throw IllegalStateException("Downloaded APK is for a different package")
        }
        val installed = manager.getPackageInfo(context.packageName, flags)
        val expected = signatureBytes(installed)
        val actual = signatureBytes(archive)
        val matches = expected.any { expectedSig ->
            actual.any { actualSig -> expectedSig.contentEquals(actualSig) }
        }
        if (expected.isEmpty() || actual.isEmpty() || !matches) {
            throw IllegalStateException("Downloaded APK signature does not match this app")
        }
    }

    /** Refuse a downgrade even when the APK is signed by this app's key. */
    private fun verifyNewerVersion(apk: File) {
        val archive = context.packageManager.getPackageArchiveInfo(
            apk.absolutePath,
            0,
        ) ?: throw IllegalStateException("Downloaded file is not an APK")
        val installed = context.packageManager.getPackageInfo(context.packageName, 0)
        val archiveCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            archive.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            archive.versionCode.toLong()
        }
        val installedCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            installed.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            installed.versionCode.toLong()
        }
        if (archiveCode <= installedCode) {
            throw IllegalStateException("Downloaded APK is not newer than the installed app")
        }
    }

    @Suppress("DEPRECATION")
    private fun packageFlags(): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            PackageManager.GET_SIGNATURES
        }

    @Suppress("DEPRECATION")
    private fun signatureBytes(info: android.content.pm.PackageInfo): List<ByteArray> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signing = info.signingInfo ?: return emptyList()
            val signers = if (signing.hasMultipleSigners()) {
                signing.apkContentsSigners
            } else {
                signing.signingCertificateHistory
            }
            return signers.map { it.toByteArray() }
        }
        return info.signatures?.map { it.toByteArray() } ?: emptyList()
    }

    /** Download to the cache dir, emitting `downloadProgress` as bytes arrive. */
    private fun download(rawUrl: String): File {
        val target = File(context.cacheDir, AppUpdater.APK_FILE_NAME)
        if (target.exists()) target.delete()

        val connection = openFollowingAllowedRedirects(rawUrl)
        try {
            if (connection.responseCode !in 200..299) {
                throw IllegalStateException("HTTP ${connection.responseCode}")
            }
            val total = connection.contentLengthLong
            if (total > MAX_APK_BYTES) {
                throw IllegalStateException("APK is larger than the allowed limit")
            }
            connection.inputStream.use { input ->
                target.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var received = 0L
                    var lastEmit = 0L
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        output.write(buffer, 0, read)
                        received += read
                        if (received > MAX_APK_BYTES) {
                            throw IllegalStateException("APK is larger than the allowed limit")
                        }
                        // Throttle events so the WebView is not flooded.
                        if (received - lastEmit >= 256 * 1024 || received == total) {
                            lastEmit = received
                            val payload = JSObject()
                            payload.put("received", received)
                            payload.put("total", total)
                            notifyListeners("downloadProgress", payload)
                        }
                    }
                }
            }
        } finally {
            connection.disconnect()
        }
        return target
    }

    /**
     * Follow only redirects whose target still passes [validateReleaseUrl].
     * `HttpURLConnection`'s automatic redirects would silently allow a
     * github.com link to hand the download to any host.
     */
    private fun openFollowingAllowedRedirects(rawUrl: String): HttpURLConnection {
        var current = validateReleaseUrl(rawUrl)
        repeat(MAX_REDIRECTS + 1) { hop ->
            val connection = (current.openConnection() as HttpURLConnection).apply {
                connectTimeout = 15_000
                readTimeout = 30_000
                instanceFollowRedirects = false
            }
            connection.connect()
            val code = connection.responseCode
            if (code !in 300..399) return connection
            val location = connection.getHeaderField("Location")
            connection.disconnect()
            if (hop == MAX_REDIRECTS) {
                throw IllegalStateException("Too many redirects")
            }
            if (location.isNullOrBlank()) {
                throw IllegalStateException("Redirect without a location")
            }
            current = validateReleaseUrl(URL(current, location).toString())
        }
        throw IllegalStateException("Too many redirects")
    }

    /**
     * Open the system package installer for the downloaded APK. On Android 8+
     * this requires the REQUEST_INSTALL_PACKAGES permission; when it is not yet
     * granted the user is sent to the app's "install unknown apps" settings.
     */
    private fun launchInstaller(apk: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !context.packageManager.canRequestPackageInstalls()
        ) {
            val settings = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
                data = Uri.parse("package:${context.packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(settings)
            throw IllegalStateException(
                "Allow installing unknown apps for FreeHands, then tap install again.",
            )
        }

        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            apk,
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }
}
