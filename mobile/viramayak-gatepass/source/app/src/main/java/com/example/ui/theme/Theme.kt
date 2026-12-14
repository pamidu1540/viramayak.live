// SPDX-License-Identifier: MPL-2.0
package com.example.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val ViramayakCreamyColorScheme = lightColorScheme(
    primary = GoldPrimary,
    onPrimary = Color.White,
    primaryContainer = GoldContainer,
    onPrimaryContainer = GoldSecondary,
    secondary = GoldSecondary,
    onSecondary = Color.White,
    secondaryContainer = CreamSurfaceVariant,
    onSecondaryContainer = TextPrimary,
    tertiary = GoldLight,
    background = CreamBackground,
    onBackground = TextPrimary,
    surface = CreamSurface,
    onSurface = TextPrimary,
    surfaceVariant = CreamSurfaceVariant,
    onSurfaceVariant = TextSecondary,
    error = StatusDuplicateRed,
    onError = Color.White,
    outline = CreamBorder,
    outlineVariant = CreamBorderSubtle
)

@Composable
fun ViramayakTheme(
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = ViramayakCreamyColorScheme,
        typography = Typography,
        content = content
    )
}

@Composable
fun MyApplicationTheme(
    content: @Composable () -> Unit
) {
    ViramayakTheme(content = content)
}

