package dev.openhands.agentcanvas.freehands

import android.content.Context

/**
 * User-supplied cloud inference credential.
 *
 * The API key must never be compiled into the APK: `BuildConfig` strings are
 * trivially extractable with `jadx`. The key lives in the app's private
 * SharedPreferences instead (backup is disabled in the manifest), and the
 * user enters it on the live-feed screen.
 */
object CloudInferenceSettings {
    private const val PREFERENCES = "freehands_cloud"
    private const val API_KEY = "api_key"

    fun apiKey(context: Context): String =
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            .getString(API_KEY, "")
            .orEmpty()

    fun setApiKey(context: Context, value: String) {
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            .edit()
            .putString(API_KEY, value.trim())
            .apply()
    }
}
