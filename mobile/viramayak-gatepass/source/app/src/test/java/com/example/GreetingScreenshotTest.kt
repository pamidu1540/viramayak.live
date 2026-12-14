// SPDX-License-Identifier: MPL-2.0
package com.example

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import com.example.ui.theme.MyApplicationTheme
import com.example.ui.StationUnlockScreen
import com.example.ui.GateHomeContent
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.assertIsDisplayed
import com.github.takahirom.roborazzi.RobolectricDeviceQualifiers
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = RobolectricDeviceQualifiers.Pixel8, sdk = [35])
class GreetingScreenshotTest {

  @get:Rule val composeTestRule = createComposeRule()

  @Test
  fun locked_station_preview() {
    composeTestRule.setContent { MyApplicationTheme { StationUnlockScreen(false, null, {}) } }
    composeTestRule.onNodeWithText("Unlock your station").assertIsDisplayed()
    composeTestRule.onNodeWithText("Scan QR code").assertDoesNotExist()
    composeTestRule.onRoot().captureRoboImage(filePath = "build/outputs/previews/gate-lock.png")
  }

  @Test
  fun scanner_preview() {
    composeTestRule.setContent { MyApplicationTheme { GateHomeContent(128, 2, true, false, {}, {}, {}, {}) } }
    composeTestRule.onNodeWithText("Scan QR code").assertIsDisplayed()
    composeTestRule.onNodeWithText("Orders").assertDoesNotExist()
    composeTestRule.onNodeWithText("Offline readiness").assertDoesNotExist()
    composeTestRule.onRoot().captureRoboImage(filePath = "build/outputs/previews/gate-scanner.png")
  }
}
