package dev.openhands.agentcanvas.freehands

import android.media.MediaCodec
import android.media.MediaFormat
import android.view.Surface
import java.nio.BufferOverflowException
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Decodes the H.264 stream onto a Surface for the live feed.
 *
 * The decoder runs asynchronously: [submit] queues an encoded frame and the
 * codec renders to the Surface on its own thread, so the capture path is never
 * blocked by decoding. Frames are dropped while the codec has no free input
 * buffer, because in a live feed the newest frame is the useful one; queueing
 * would only add latency.
 *
 * A codec that enters an error state is torn down and recreated on the next
 * keyframe: an H.264 decoder cannot recover mid-stream without one.
 */
class VideoDecoder(
    private val surface: Surface,
    private val onError: (String) -> Unit = {},
) : FrameConsumer {

    private val lock = Any()
    private var codec: MediaCodec? = null
    private var configuredWidth = 0
    private var configuredHeight = 0
    private var awaitingKeyframe = true
    private val released = AtomicBoolean(false)

    override fun onFrame(frame: EncodedFrame): Boolean = submit(frame)

    /** Queues [frame] for decoding. Returns false when it was skipped. */
    fun submit(frame: EncodedFrame): Boolean {
        if (released.get()) return false

        val active = synchronized(lock) {
            if (codec == null || frame.width != configuredWidth || frame.height != configuredHeight) {
                if (frame.width > 0 && frame.height > 0) {
                    startCodec(frame.width, frame.height) ?: return false
                } else {
                    return false
                }
            }
            codec
        } ?: return false

        if (awaitingKeyframe && !frame.keyframe) {
            return false
        }

        return try {
            val index = active.dequeueInputBuffer(INPUT_TIMEOUT_US)
            if (index < 0) {
                return false  // no free buffer; drop this frame
            }
            val buffer: ByteBuffer = active.getInputBuffer(index) ?: return false
            buffer.clear()
            if (frame.data.size > buffer.capacity()) {
                onError("encoded frame is larger than the decoder input buffer")
                return false
            }
            buffer.put(frame.data)
            val flags = if (frame.keyframe) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
            active.queueInputBuffer(
                index,
                0,
                frame.data.size,
                frame.captureTimestampUs,
                flags,
            )
            drainOutput(active)
            if (synchronized(lock) { codec } !== active) {
                return false
            }
            if (frame.keyframe) {
                awaitingKeyframe = false
            }
            true
        } catch (error: BufferOverflowException) {
            onError("encoded frame did not fit the decoder input buffer")
            false
        } catch (error: IllegalStateException) {
            onError("decoder rejected a frame: ${error.message.orEmpty()}")
            restart()
            false
        }
    }


    private fun drainOutput(codec: MediaCodec) {
        val info = MediaCodec.BufferInfo()
        while (true) {
            val index = try {
                codec.dequeueOutputBuffer(info, 0)
            } catch (error: IllegalStateException) {
                onError("decoder output failed: ${error.message.orEmpty()}")
                restart()
                return
            }
            if (index == MediaCodec.INFO_TRY_AGAIN_LATER) return
            if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) continue
            if (index < 0) continue
            try {
                codec.releaseOutputBuffer(index, true)
            } catch (error: IllegalStateException) {
                onError("failed to render a decoded frame: ${error.message.orEmpty()}")
            }
        }
    }

    /** Releases the codec. Idempotent. */
    fun release() {
        if (!released.compareAndSet(false, true)) return
        val active = synchronized(lock) {
            val current = codec
            codec = null
            current
        }
        try {
            active?.stop()
        } catch (error: IllegalStateException) {
            // Not started; nothing to stop.
        }
        try {
            active?.release()
        } catch (error: IllegalStateException) {
            // Already released.
        }
    }

    private fun restart() {
        val active = synchronized(lock) {
            val current = codec
            codec = null
            awaitingKeyframe = true
            current
        }
        try {
            active?.release()
        } catch (error: IllegalStateException) {
            // Already released.
        }
    }

    private fun startCodec(width: Int, height: Int): MediaCodec? {
        return try {
            val format = MediaFormat.createVideoFormat(MIME_TYPE, width, height).apply {
                setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, MAX_INPUT_SIZE)
            }
            val created = MediaCodec.createDecoderByType(MIME_TYPE)
            // Synchronous mode: submit() owns both queues. Mixing
            // setCallback() with dequeueInputBuffer() throws every frame.
            created.configure(format, surface, null, 0)
            created.start()
            synchronized(lock) {
                codec = created
                configuredWidth = width
                configuredHeight = height
                awaitingKeyframe = true
            }
            created
        } catch (error: Exception) {
            onError("unable to start the decoder: ${error.message.orEmpty()}")
            null
        }
    }

    companion object {
        const val MIME_TYPE = "video/avc"
        private const val INPUT_TIMEOUT_US = 0L
        private const val MAX_INPUT_SIZE = 1024 * 1024
    }
}
