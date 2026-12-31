package dev.openhands.agentcanvas.freehands

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.openhands.agentcanvas.R

/**
 * Live view of the device screen plus the agent status and controls.
 *
 * The decoded stream renders through a [SurfaceView] so frames go straight from
 * the codec to the display without a copy through the Compose render tree,
 * which is what keeps the feed inside its latency budget.
 *
 * The screen is shown alongside the numbers that matter for tuning: the
 * per-stage latency against the budget, the active quality tier, and whether
 * each prerequisite (native bridge, accessibility, notification permission) is
 * in place. Failures are shown inline with a fix action rather than as a crash.
 */
class LiveFeedActivity : ComponentActivity() {

    private var decoder: VideoDecoder? = null

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            AgentRuntime.update { it.copy(lastError = if (granted) "" else getString(R.string.freehands_error_notifications_denied)) }
        }

    /**
     * Asks the user to allow screen capture, then starts the service. Capture is
     * the only way the feed gets pixels, so the request happens before the
     * service starts rather than the service failing later with no explanation.
     */
    private val captureConsentLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val data = result.data
            if (result.resultCode == RESULT_OK && data != null) {
                CaptureConsent.grant(result.resultCode, data)
                AgentExecutionService.start(this)
            } else {
                AgentRuntime.update { it.copy(lastError = getString(R.string.freehands_error_capture_denied)) }
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        setContent {
            // The product is dark-only; a light Material theme here flashed
            // white behind the preview on devices following system light mode.
            MaterialTheme(colorScheme = darkColorScheme()) {
                Surface(modifier = Modifier.fillMaxSize()) {
                    LiveFeedScreen(
                        onStart = { requestCaptureThenStart() },
                        onStop = { AgentExecutionService.stop(this) },
                        onPermissionTierChange = { tier ->
                            AgentRuntime.update { it.copy(permissionTier = tier) }
                        },
                        onOpenAccessibilitySettings = { openAccessibilitySettings() },
                        onSurfaceReady = { surface -> attachDecoder(surface) },
                        onSurfaceDestroyed = { detachDecoder() },
                    )
                }
            }
        }

        // Asked after the first frame so a permission dialog can never race the
        // composition and leave an empty window behind it.
        window.decorView.post { requestNotificationPermissionIfNeeded() }
    }

    override fun onDestroy() {
        detachDecoder()
        super.onDestroy()
    }

    /** Requests capture consent, falling back to a direct start if unavailable. */
    private fun requestCaptureThenStart() {
        val manager = getSystemService(MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
        if (manager == null) {
            // Without a projection service there is nothing to consent to; start
            // anyway so the UI can report the missing capture component.
            AgentExecutionService.start(this)
            return
        }
        captureConsentLauncher.launch(manager.createScreenCaptureIntent())
    }

    private fun attachDecoder(surface: android.view.Surface) {
        detachDecoder()
        decoder = VideoDecoder(surface) { message ->
            AgentRuntime.update { it.copy(lastError = message) }
        }
        AgentExecutionService.attachPreview(decoder)
    }

    private fun detachDecoder() {
        AgentExecutionService.attachPreview(null)
        decoder?.release()
        decoder = null
    }

    private fun openAccessibilitySettings() {
        startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val granted = ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        if (!granted) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
}

@Composable
private fun LiveFeedScreen(
    onStart: () -> Unit,
    onStop: () -> Unit,
    onPermissionTierChange: (PermissionTier) -> Unit,
    onOpenAccessibilitySettings: () -> Unit,
    onSurfaceReady: (android.view.Surface) -> Unit,
    onSurfaceDestroyed: () -> Unit,
) {
    val state by AgentRuntime.state.collectAsStateWithLifecycle()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .systemBarsPadding()
            .background(Color(0xFF0B0E14)),
    ) {
        // The preview takes the space the controls leave, never the whole
        // screen: an unbounded SurfaceView measures to the full available
        // height, which pushed every control off-screen and left nothing but a
        // black rectangle on a fresh start.
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
                .padding(start = 12.dp, end = 12.dp, top = 12.dp)
                .background(Color.Black, RoundedCornerShape(16.dp)),
            contentAlignment = Alignment.Center,
        ) {
            FeedSurface(
                modifier = Modifier.fillMaxSize(),
                onSurfaceReady = onSurfaceReady,
                onSurfaceDestroyed = onSurfaceDestroyed,
            )
            if (!state.captureRunning) {
                Text(
                    text = stringResource(R.string.freehands_preview_idle),
                    color = Color(0xFF8A8F98),
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(24.dp),
                )
            }
        }

        // Capped and scrolled: a scrollable column measured without a height
        // bound claims the whole screen, which starves the weighted preview box
        // above it and leaves a black rectangle.
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 320.dp)
                .verticalScroll(rememberScrollState())
                .padding(12.dp),
        ) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text(text = stringResource(R.string.freehands_title), style = MaterialTheme.typography.titleMedium)
                    StatusRow(stringResource(R.string.freehands_status_service), state.serviceRunning)
                    StatusRow(stringResource(R.string.freehands_status_feed), state.feedRunning)
                    StatusRow(stringResource(R.string.freehands_status_native_bridge), state.nativeBridgeAvailable)
                    StatusRow(stringResource(R.string.freehands_status_capture), state.captureRunning)
                    StatusRow(stringResource(R.string.freehands_status_accessibility), state.accessibilityConnected)
                    StatusRow(stringResource(R.string.freehands_status_agent), state.agentRunning)
                    val viewers = pluralStringResource(
                        R.plurals.freehands_viewer_count,
                        state.connectedViewers,
                        state.connectedViewers,
                    )
                    Text(
                        text = stringResource(
                            R.string.freehands_latency_summary,
                            state.latency.totalMs,
                            state.latency.budgetMs,
                            state.tier.name.lowercase(),
                            viewers,
                        ),
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    Text(
                        text = stringResource(R.string.freehands_frames_summary, state.framesBroadcast, state.framesDropped),
                    )
                    if (state.lastError.isNotBlank()) {
                        Text(
                            text = state.lastError,
                            color = MaterialTheme.colorScheme.error,
                            modifier = Modifier.padding(top = 8.dp),
                        )
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Button(onClick = onStart, enabled = !state.serviceRunning) {
                    Text(stringResource(R.string.freehands_action_start))
                }
                Button(onClick = onStop, enabled = state.serviceRunning) {
                    Text(stringResource(R.string.freehands_action_stop))
                }
                if (!state.accessibilityConnected) {
                    Button(onClick = onOpenAccessibilitySettings) {
                        Text(stringResource(R.string.freehands_action_enable_accessibility))
                    }
                }
            }

            PermissionTierSelector(current = state.permissionTier, onChange = onPermissionTierChange)

            CloudCredentialCard()

            if (state.feedToken.isNotBlank() && state.feedPort > 0) {
                SelectionContainer(modifier = Modifier.padding(top = 12.dp)) {
                    Text(
                        text = stringResource(
                            R.string.freehands_feed_endpoint,
                            state.feedPort,
                            state.feedToken,
                        ),
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        }
    }
}

@Composable
private fun CloudCredentialCard() {
    val context = LocalContext.current
    var apiKey by remember { mutableStateOf(CloudInferenceSettings.apiKey(context)) }
    var saved by remember { mutableStateOf(false) }
    Card(modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) {
        Column(modifier = Modifier.padding(12.dp)) {
            Text(
                text = stringResource(R.string.freehands_cloud_key_title),
                style = MaterialTheme.typography.titleSmall,
            )
            OutlinedTextField(
                value = apiKey,
                onValueChange = {
                    apiKey = it
                    saved = false
                },
                label = { Text(stringResource(R.string.freehands_cloud_key_label)) },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
            )
            Button(
                onClick = {
                    CloudInferenceSettings.setApiKey(context, apiKey)
                    saved = true
                },
                modifier = Modifier.padding(top = 8.dp),
            ) {
                Text(stringResource(R.string.freehands_cloud_key_save))
            }
            if (saved) {
                Text(
                    text = stringResource(R.string.freehands_cloud_key_saved),
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.padding(top = 4.dp),
                )
            }
        }
    }
}

@Composable
private fun FeedSurface(
    modifier: Modifier = Modifier,
    onSurfaceReady: (android.view.Surface) -> Unit,
    onSurfaceDestroyed: () -> Unit,
) {
    AndroidView(
        modifier = modifier,
        factory = { context ->
            SurfaceView(context).apply {
                holder.addCallback(object : SurfaceHolder.Callback {
                    override fun surfaceCreated(holder: SurfaceHolder) = onSurfaceReady(holder.surface)

                    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) = Unit

                    override fun surfaceDestroyed(holder: SurfaceHolder) = onSurfaceDestroyed()
                })
            }
        },
    )
}

@Composable
private fun StatusRow(label: String, ok: Boolean) {
    Row(modifier = Modifier.fillMaxWidth()) {
        Text(text = label, modifier = Modifier.padding(end = 8.dp))
        Text(text = if (ok) stringResource(R.string.freehands_status_ok) else stringResource(R.string.freehands_status_missing))
    }
}

@Composable
private fun PermissionTierSelector(current: PermissionTier, onChange: (PermissionTier) -> Unit) {
    var selected by remember(current) { mutableStateOf(current) }
    Column(modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) {
        Text(text = stringResource(R.string.freehands_permission_title), style = MaterialTheme.typography.titleSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 4.dp)) {
            PermissionTier.entries.forEach { tier ->
                Button(onClick = {
                    selected = tier
                    onChange(tier)
                }) {
                    Text(
                        text = if (tier == selected) {
                            stringResource(R.string.freehands_permission_selected, tier.name.lowercase())
                        } else {
                            tier.name.lowercase()
                        },
                    )
                }
            }
        }
    }
}
