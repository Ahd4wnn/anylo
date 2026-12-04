package `in`.anylo.app.feature

import android.content.Context
import android.content.Intent
import android.speech.RecognizerIntent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext

/** Languages Google's free speech service understands well for Indian shops. The first is the default. */
val VOICE_LANGUAGES = listOf(
    "en-IN" to "English (India)", "ml-IN" to "Malayalam", "hi-IN" to "Hindi", "ta-IN" to "Tamil", "kn-IN" to "Kannada",
)

private const val PREFS = "anylo_prefs"

fun voiceLanguage(ctx: Context): String =
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("voice_lang", null) ?: VOICE_LANGUAGES.first().first

fun setVoiceLanguage(ctx: Context, code: String) =
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("voice_lang", code).apply()

/**
 * Mic button for any search box. Uses the phone's own Google speech (free, often works offline).
 * [onHeard] gets up to 3 guesses, best first. Phones without Google speech get [onUnavailable]: the mic on
 * the keyboard still works there, since every keyboard has voice typing.
 */
@Composable
fun VoiceSearchButton(onHeard: (List<String>) -> Unit, onUnavailable: (String) -> Unit, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    val heard by rememberUpdatedState(onHeard)
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        res.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.takeIf { it.isNotEmpty() }?.let(heard)
    }
    IconButton(modifier = modifier, onClick = {
        val lang = voiceLanguage(ctx)
        runCatching {
            launcher.launch(
                Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang)
                    .putExtra(RecognizerIntent.EXTRA_PROMPT, "Say the item name")
                    .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3),
            )
        }.onFailure { onUnavailable("Voice search isn't on this phone. Tap the mic on your keyboard and speak instead.") }
    }) { Icon(Icons.Filled.Mic, "Search by voice") }
}
