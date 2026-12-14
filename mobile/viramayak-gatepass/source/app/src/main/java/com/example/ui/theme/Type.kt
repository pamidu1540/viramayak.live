// SPDX-License-Identifier: MPL-2.0
package com.example.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import com.example.R

val BrandHeading = FontFamily(Font(R.font.cinzel))
val BrandBody = FontFamily(Font(R.font.inter))
private val defaults = Typography()
val Typography = defaults.copy(
    displayLarge = defaults.displayLarge.copy(fontFamily = BrandHeading),
    displayMedium = defaults.displayMedium.copy(fontFamily = BrandHeading),
    displaySmall = defaults.displaySmall.copy(fontFamily = BrandHeading),
    headlineLarge = defaults.headlineLarge.copy(fontFamily = BrandHeading),
    headlineMedium = defaults.headlineMedium.copy(fontFamily = BrandHeading),
    headlineSmall = defaults.headlineSmall.copy(fontFamily = BrandHeading),
    titleLarge = defaults.titleLarge.copy(fontFamily = BrandHeading),
    titleMedium = defaults.titleMedium.copy(fontFamily = BrandBody),
    titleSmall = defaults.titleSmall.copy(fontFamily = BrandBody),
    bodyLarge = defaults.bodyLarge.copy(fontFamily = BrandBody),
    bodyMedium = defaults.bodyMedium.copy(fontFamily = BrandBody),
    bodySmall = defaults.bodySmall.copy(fontFamily = BrandBody),
    labelLarge = defaults.labelLarge.copy(fontFamily = BrandBody),
    labelMedium = defaults.labelMedium.copy(fontFamily = BrandBody),
    labelSmall = defaults.labelSmall.copy(fontFamily = BrandBody)
)
