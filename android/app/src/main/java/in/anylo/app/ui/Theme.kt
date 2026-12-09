package `in`.anylo.app.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

// "Mist" tokens from design/tokens.json (docs/12-design-system.md §2).
@Immutable
data class AnyloColors(
    val bg: Color, val surface: Color, val surface2: Color, val tint: Color, val border: Color,
    val text: Color, val text2: Color, val text3: Color, val primary: Color, val onPrimary: Color,
    val primarySoft: Color, val onPrimarySoft: Color, val brand: Color, val logo: Color,
    val success: Color, val successSoft: Color, val warning: Color, val warningSoft: Color,
    val danger: Color, val dangerSoft: Color,
)

val LightMist = AnyloColors(
    bg = Color(0xFFF7F8FC), surface = Color(0xFFFFFFFF), surface2 = Color(0xFFF2F4F9), tint = Color(0xFFEEF1FB),
    border = Color(0xFFE4E7F0), text = Color(0xFF1F2433), text2 = Color(0xFF5D6478), text3 = Color(0xFF8A90A3),
    primary = Color(0xFF4A5AE0), onPrimary = Color.White, primarySoft = Color(0xFFEEF0FE), onPrimarySoft = Color(0xFF3D4CCB),
    brand = Color(0xFF5B6CF0), logo = Color(0xFF4F6BFF), success = Color(0xFF2F8466), successSoft = Color(0xFFE6F4EE),
    warning = Color(0xFF9A6B12), warningSoft = Color(0xFFFBF3E2), danger = Color(0xFFC0444A), dangerSoft = Color(0xFFFBECEC),
)

// True black for AMOLED screens: cards sit clearly above the canvas, buttons keep white-on-indigo like light mode.
val DarkMist = AnyloColors(
    bg = Color(0xFF000000), surface = Color(0xFF111114), surface2 = Color(0xFF1B1C21), tint = Color(0xFF14162A),
    border = Color(0xFF2A2B33), text = Color(0xFFF4F5F8), text2 = Color(0xFFB0B5C3), text3 = Color(0xFF8C92A3),
    primary = Color(0xFF6F7CFF), onPrimary = Color.White, primarySoft = Color(0xFF1C1F3D), onPrimarySoft = Color(0xFFC9CEFF),
    brand = Color(0xFF7C88FF), logo = Color(0xFF4F6BFF), success = Color(0xFF4FD1A0), successSoft = Color(0xFF0E2A20),
    warning = Color(0xFFF2C56B), warningSoft = Color(0xFF2E2410), danger = Color(0xFFFF7A82), dangerSoft = Color(0xFF341417),
)

/** Light, dark or follow the phone; chosen in Settings and kept on this phone. */
object ThemeChoice {
    var mode by androidx.compose.runtime.mutableStateOf("system")
        private set

    fun load(ctx: android.content.Context) {
        mode = ctx.getSharedPreferences("anylo_prefs", android.content.Context.MODE_PRIVATE).getString("theme", "system") ?: "system"
    }

    fun set(ctx: android.content.Context, m: String) {
        mode = m
        ctx.getSharedPreferences("anylo_prefs", android.content.Context.MODE_PRIVATE).edit().putString("theme", m).apply()
    }
}

val LocalColors = staticCompositionLocalOf { LightMist }

object Anylo {
    val colors: AnyloColors @Composable get() = LocalColors.current
}

private val type = Typography(
    headlineMedium = TextStyle(fontSize = 28.sp, fontWeight = FontWeight.Bold, lineHeight = 34.sp, letterSpacing = (-0.5).sp),
    titleLarge = TextStyle(fontSize = 20.sp, fontWeight = FontWeight.SemiBold, lineHeight = 28.sp),
    titleMedium = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.SemiBold, lineHeight = 24.sp),
    bodyLarge = TextStyle(fontSize = 16.sp, lineHeight = 24.sp),
    bodyMedium = TextStyle(fontSize = 14.sp, lineHeight = 20.sp),
    labelLarge = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold),
)

@Composable
fun AnyloTheme(content: @Composable () -> Unit) {
    val dark = when (ThemeChoice.mode) { "dark" -> true; "light" -> false; else -> isSystemInDarkTheme() }
    val c = if (dark) DarkMist else LightMist
    // Every Material role comes from our tokens, so dialogs, menus and the nav highlight never fall back to purple.
    val scheme = (if (dark) darkColorScheme() else lightColorScheme()).copy(
        primary = c.primary, onPrimary = c.onPrimary, primaryContainer = c.primarySoft, onPrimaryContainer = c.onPrimarySoft,
        secondary = c.primary, onSecondary = c.onPrimary, secondaryContainer = c.primarySoft, onSecondaryContainer = c.onPrimarySoft,
        tertiary = c.success, onTertiary = c.onPrimary, tertiaryContainer = c.successSoft, onTertiaryContainer = c.success,
        background = c.bg, onBackground = c.text, surface = c.surface, onSurface = c.text,
        surfaceVariant = c.surface2, onSurfaceVariant = c.text2, surfaceTint = Color.Transparent,
        surfaceDim = c.bg, surfaceBright = c.surface2,
        surfaceContainerLowest = c.bg, surfaceContainerLow = c.surface, surfaceContainer = c.surface,
        surfaceContainerHigh = c.surface2, surfaceContainerHighest = c.surface2,
        inverseSurface = c.text, inverseOnSurface = c.bg, inversePrimary = c.onPrimarySoft,
        outline = c.border, outlineVariant = c.border, error = c.danger, onError = Color.White,
        errorContainer = c.dangerSoft, onErrorContainer = c.danger, scrim = Color.Black,
    )
    val view = androidx.compose.ui.platform.LocalView.current
    if (!view.isInEditMode) androidx.compose.runtime.SideEffect {
        // Status and navigation bar icons follow the chosen theme, not just the phone's.
        val window = (view.context as? android.app.Activity)?.window ?: return@SideEffect
        androidx.core.view.WindowCompat.getInsetsController(window, view).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }
    androidx.compose.runtime.CompositionLocalProvider(LocalColors provides c) {
        MaterialTheme(colorScheme = scheme, typography = type, content = content)
    }
}
