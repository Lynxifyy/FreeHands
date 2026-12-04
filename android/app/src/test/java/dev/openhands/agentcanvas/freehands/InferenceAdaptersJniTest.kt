package dev.openhands.agentcanvas.freehands

import java.lang.reflect.Modifier
import org.junit.Assert.assertTrue
import org.junit.Test

class InferenceAdaptersJniTest {
    @Test
    fun `companion nativeOpen is a static JNI method on LiteLLMInference`() {
        val method = LiteLLMInference::class.java.getDeclaredMethod(
            "nativeOpen",
            String::class.java,
            Long::class.javaPrimitiveType!!,
        )

        assertTrue(
            "nativeOpen must be @JvmStatic so it binds to " +
                "Java_dev_openhands_agentcanvas_freehands_LiteLLMInference_nativeOpen",
            Modifier.isStatic(method.modifiers),
        )
    }
}
