package ru.kazantsevdv.fridgechef.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

object FcColors {
    val Cream = Color(0xFFF6F1E7)
    val CreamDeep = Color(0xFFF2EBDD)
    val Card = Color(0xFFFFFDF8)
    val CardSoft = Color(0xFFFBF7EF)
    val Ink = Color(0xFF26211B)
    val InkSoft = Color(0xFF51483D)
    val Muted = Color(0xFF82776A)
    val Line = Color(0xFFE7DDCC)
    val LineStrong = Color(0xFFD6C7B0)
    val Accent = Color(0xFFC4592D)
    val AccentDeep = Color(0xFF9F431F)
    val AccentSoft = Color(0xFFF8E6DA)
    val ChipText = Color(0xFF6C2F15)
    val ChipBorder = Color(0xFFE9CDB9)
    val Green = Color(0xFF2F5D46)
    val GreenSoft = Color(0xFFE3EFE6)
    val Violet = Color(0xFF6544A4)
    val VioletSoft = Color(0xFFECE5F8)
    val Amber = Color(0xFF9C6210)
    val AmberSoft = Color(0xFFFBF0DA)
    val AmberInk = Color(0xFF5A3D0E)
    val Danger = Color(0xFFA43A2B)
    val DangerSoft = Color(0xFFFBE8E4)
    val DangerBorder = Color(0xFFF0C9C2)
    val DangerInk = Color(0xFF7F2C20)
    val Placeholder = Color(0xFFA79C8E)
}

private val FcColorScheme = lightColorScheme(
    primary = FcColors.Accent,
    onPrimary = Color.White,
    primaryContainer = FcColors.AccentSoft,
    onPrimaryContainer = FcColors.AccentDeep,
    secondary = FcColors.Green,
    onSecondary = Color.White,
    secondaryContainer = FcColors.GreenSoft,
    onSecondaryContainer = FcColors.Green,
    tertiary = FcColors.Violet,
    onTertiary = Color.White,
    tertiaryContainer = FcColors.VioletSoft,
    onTertiaryContainer = FcColors.Violet,
    background = FcColors.Cream,
    onBackground = FcColors.Ink,
    surface = FcColors.Card,
    onSurface = FcColors.Ink,
    surfaceVariant = FcColors.CreamDeep,
    onSurfaceVariant = FcColors.InkSoft,
    outline = FcColors.LineStrong,
    outlineVariant = FcColors.Line,
    error = FcColors.Danger,
    onError = Color.White,
    errorContainer = FcColors.DangerSoft,
    onErrorContainer = FcColors.DangerInk,
)

private val FcTypography = Typography(
    displaySmall = TextStyle(
        fontFamily = FontFamily.Serif,
        fontWeight = FontWeight.Bold,
        fontSize = 33.sp,
        lineHeight = 37.sp,
        letterSpacing = (-0.5).sp,
        color = FcColors.Ink,
    ),
    headlineMedium = TextStyle(
        fontFamily = FontFamily.Serif,
        fontWeight = FontWeight.Bold,
        fontSize = 28.sp,
        lineHeight = 32.sp,
        letterSpacing = (-0.4).sp,
    ),
    headlineSmall = TextStyle(
        fontFamily = FontFamily.Serif,
        fontWeight = FontWeight.Bold,
        fontSize = 23.sp,
        lineHeight = 28.sp,
    ),
    titleLarge = TextStyle(
        fontFamily = FontFamily.Serif,
        fontWeight = FontWeight.Bold,
        fontSize = 21.sp,
        lineHeight = 26.sp,
    ),
    titleMedium = TextStyle(
        fontFamily = FontFamily.Serif,
        fontWeight = FontWeight.Bold,
        fontSize = 18.sp,
        lineHeight = 23.sp,
    ),
    titleSmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 14.5.sp,
        lineHeight = 20.sp,
    ),
    bodyLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 16.sp,
        lineHeight = 24.sp,
    ),
    bodyMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 14.5.sp,
        lineHeight = 21.sp,
    ),
    bodySmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 12.5.sp,
        lineHeight = 17.sp,
    ),
    labelLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.5.sp,
        lineHeight = 19.sp,
    ),
    labelMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 12.5.sp,
        lineHeight = 17.sp,
    ),
    labelSmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 11.sp,
        lineHeight = 15.sp,
    ),
)

private val FcShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(22.dp),
    extraLarge = RoundedCornerShape(28.dp),
)

val EyebrowStyle = TextStyle(
    fontFamily = FontFamily.SansSerif,
    fontWeight = FontWeight.Bold,
    fontSize = 11.5.sp,
    lineHeight = 15.sp,
    letterSpacing = 1.3.sp,
    color = FcColors.AccentDeep,
)

val ItalicAccentSpan = SpanStyle(
    color = FcColors.Accent,
    fontStyle = FontStyle.Italic,
)

@Composable
fun FridgeChefTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = FcColorScheme,
        typography = FcTypography,
        shapes = FcShapes,
        content = content,
    )
}
