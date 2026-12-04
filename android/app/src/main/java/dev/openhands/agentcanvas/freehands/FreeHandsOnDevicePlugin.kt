package dev.openhands.agentcanvas.freehands

import android.content.Intent
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Bridge from the web onboarding to the native on-device agent.
 *
 * The on-device host is the Android agent stack itself: the local LiteRT
 * model, the accessibility dispatcher and the live feed. It does not need an
 * agent server or a cloud account, so the web layer only has to launch the
 * native screen and report the RAM budget the stack will honour.
 */
@CapacitorPlugin(name = "FreeHandsOnDevice")
class FreeHandsOnDevicePlugin : Plugin() {

    @PluginMethod
    fun start(call: PluginCall) {
        try {
            val intent = Intent(context, LiveFeedActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            call.resolve()
        } catch (error: Throwable) {
            call.reject("Could not open the on-device agent: ${error.message}")
        }
    }

    @PluginMethod
    fun getMemoryBudgetMb(call: PluginCall) {
        val budget = OnDeviceMemoryBudgetPolicy.forProfile(DeviceProfileDetector.detect())
        val result = JSObject()
        result.put("budgetMb", budget)
        call.resolve(result)
    }
}
