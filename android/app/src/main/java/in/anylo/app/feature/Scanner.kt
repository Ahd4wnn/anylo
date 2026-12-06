package `in`.anylo.app.feature

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.FlashlightOff
import androidx.compose.material.icons.filled.FlashlightOn
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.common.InputImage
import `in`.anylo.app.ui.PrimaryButton
import java.util.concurrent.Executors

/**
 * Our own camera scanner (CameraX + ML Kit's bundled model): works without Google Play services.
 * [continuous] keeps the camera open; after each code it waits [SCAN_GAP_MS] before reading the next one,
 * so one packet held in view isn't added twice. [status] is shown under the view, e.g. "Added Rice".
 */
@Composable
fun BarcodeScanner(continuous: Boolean, onCode: (String) -> Unit, onClose: () -> Unit, status: String? = null) {
    val ctx = LocalContext.current
    var allowed by remember { mutableStateOf(hasCamera(ctx)) }
    var denied by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> allowed = ok; denied = !ok }
    LaunchedEffect(Unit) { if (!allowed) ask.launch(Manifest.permission.CAMERA) }
    val report by rememberUpdatedState(onCode)
    var torch by remember { mutableStateOf(false) }
    var waiting by remember { mutableStateOf(false) }
    LaunchedEffect(waiting) { if (waiting) { kotlinx.coroutines.delay(SCAN_GAP_MS); waiting = false } }
    var control by remember { mutableStateOf<androidx.camera.core.CameraControl?>(null) }

    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            if (allowed) CameraPreview(onCode = { code -> scanFeedback(ctx); waiting = true; report(code); if (!continuous) onClose() }, onReady = { control = it }, continuous = continuous)
            else Text(if (denied) "Allow the camera in Settings to scan barcodes." else "Asking for the camera…",
                Modifier.align(Alignment.Center).padding(24.dp), color = Color.White)
            // Aim box
            Box(Modifier.align(Alignment.Center).size(260.dp, 160.dp).border(2.dp, Color.White.copy(alpha = .8f), RoundedCornerShape(16.dp)))
            Row(Modifier.fillMaxWidth().statusBarsPadding().padding(8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                IconButton(onClick = onClose) { Icon(Icons.Filled.Close, "Close scanner", tint = Color.White) }
                IconButton(onClick = { torch = !torch; control?.enableTorch(torch) }) {
                    Icon(if (torch) Icons.Filled.FlashlightOn else Icons.Filled.FlashlightOff, if (torch) "Torch off" else "Torch on", tint = Color.White)
                }
            }
            Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color.Black.copy(alpha = .6f)).navigationBarsPadding().padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(status ?: if (continuous) "Point at each barcode. Keep going, then tap Done." else "Point at a barcode.",
                    color = Color.White, fontWeight = FontWeight.SemiBold, style = androidx.compose.material3.MaterialTheme.typography.titleMedium)
                if (continuous) Text(if (waiting) "Wait… next item in 2 seconds" else "Ready for the next item",
                    color = if (waiting) Color(0xFFFFD27A) else Color(0xFF8BE3A4), fontWeight = FontWeight.Medium)
                if (continuous) PrimaryButton("Done", onClose, Modifier.fillMaxWidth())
            }
        }
    }
}

@Composable
private fun CameraPreview(onCode: (String) -> Unit, onReady: (androidx.camera.core.CameraControl) -> Unit, continuous: Boolean) {
    val ctx = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val emit by rememberUpdatedState(onCode)
    val executor = remember { Executors.newSingleThreadExecutor() }
    val scanner = remember { BarcodeScanning.getClient() }
    var last by remember { mutableStateOf("" to 0L) }
    var done by remember { mutableStateOf(false) }
    DisposableEffect(Unit) { onDispose { executor.shutdown(); scanner.close() } }
    AndroidView(modifier = Modifier.fillMaxSize(), factory = { c ->
        val view = PreviewView(c)
        val future = ProcessCameraProvider.getInstance(c)
        future.addListener({
            val provider = future.get()
            val preview = Preview.Builder().build().also { it.surfaceProvider = view.surfaceProvider }
            val analysis = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
            analysis.setAnalyzer(executor) { proxy ->
                val media = proxy.image
                if (media == null || done) { proxy.close(); return@setAnalyzer }
                scanner.process(InputImage.fromMediaImage(media, proxy.imageInfo.rotationDegrees))
                    .addOnSuccessListener { codes ->
                        val code = codes.firstNotNullOfOrNull { it.rawValue?.trim()?.takeIf(String::isNotEmpty) } ?: return@addOnSuccessListener
                        val now = System.currentTimeMillis()
                        // A packet stays in view for a while: after any code, pause so it isn't counted twice.
                        if (now - last.second < SCAN_GAP_MS) return@addOnSuccessListener
                        last = code to now
                        if (!continuous) done = true
                        ContextCompat.getMainExecutor(c).execute { emit(code) }
                    }
                    .addOnCompleteListener { proxy.close() }
            }
            runCatching {
                provider.unbindAll()
                val camera = provider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
                onReady(camera.cameraControl)
            }
        }, ContextCompat.getMainExecutor(c))
        view
    })
}

const val SCAN_GAP_MS = 2000L

/** Sell: stop after one scan and show the bill (default), or keep scanning item after item. */
fun continuousScan(ctx: Context) = ctx.getSharedPreferences("anylo_prefs", Context.MODE_PRIVATE).getBoolean("scan_continuous", false)
fun setContinuousScan(ctx: Context, on: Boolean) = ctx.getSharedPreferences("anylo_prefs", Context.MODE_PRIVATE).edit().putBoolean("scan_continuous", on).apply()

fun hasCamera(ctx: Context) = ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

private val beep by lazy { runCatching { ToneGenerator(AudioManager.STREAM_NOTIFICATION, 80) }.getOrNull() }

fun scanFeedback(ctx: Context) {
    beep?.startTone(ToneGenerator.TONE_PROP_BEEP, 120)
    val vib = if (Build.VERSION.SDK_INT >= 31) (ctx.getSystemService(VibratorManager::class.java))?.defaultVibrator
    else @Suppress("DEPRECATION") ctx.getSystemService(Vibrator::class.java)
    if (Build.VERSION.SDK_INT >= 26) vib?.vibrate(VibrationEffect.createOneShot(40, VibrationEffect.DEFAULT_AMPLITUDE))
}

/**
 * USB / Bluetooth barcode guns type the code and press Enter. Put this on a search box and the code is
 * handed to [onCode] instead of searching.
 */
fun Modifier.onScanEnter(value: () -> String, onCode: (String) -> Unit): Modifier = onPreviewKeyEvent {
    val v = value().trim()
    if (it.key == Key.Enter && it.type == KeyEventType.KeyUp && v.isNotEmpty()) { onCode(v); true }
    else it.key == Key.Enter && it.type == KeyEventType.KeyDown && v.isNotEmpty() // swallow the down event too
}
