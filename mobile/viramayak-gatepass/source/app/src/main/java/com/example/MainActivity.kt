// SPDX-License-Identifier: MPL-2.0
package com.example

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.data.AppDatabase
import com.example.domain.GateRepository
import com.example.presentation.GateViewModel
import com.example.ui.ResultOverlay
import com.example.ui.ScannerHubScreen
import com.example.ui.StationUnlockScreen
import com.example.ui.theme.ViramayakTheme

class MainActivity : ComponentActivity() {
    private var stationViewModel: GateViewModel? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(android.graphics.Color.WHITE, android.graphics.Color.WHITE),
            navigationBarStyle = SystemBarStyle.light(android.graphics.Color.WHITE, android.graphics.Color.WHITE)
        )
        val repository = GateRepository(AppDatabase.getDatabase(applicationContext).ticketDao(), context = applicationContext)
        setContent {
            val model: GateViewModel = viewModel { GateViewModel(repository) }
            stationViewModel = model
            val unlocked by model.stationUnlocked.collectAsStateWithLifecycle()
            val unlocking by model.unlocking.collectAsStateWithLifecycle()
            val error by model.unlockError.collectAsStateWithLifecycle()
            val result by model.activeResult.collectAsStateWithLifecycle()
            ViramayakTheme {
                Box(Modifier.fillMaxSize().background(Color.White)) {
                    if (unlocked) {
                        ScannerHubScreen(model, this@MainActivity, model::lockStation)
                        ResultOverlay(result, model, this@MainActivity, Modifier.fillMaxSize())
                    } else StationUnlockScreen(unlocking, error, model::unlockStation)
                }
            }
        }
    }

    override fun onStop() {
        // Google's separate scanner Activity must finish its current scan.
        // Ordinary backgrounding hides station data and requires the PIN again.
        if (!isChangingConfigurations && stationViewModel?.externalScannerActive != true) stationViewModel?.lockStation()
        super.onStop()
    }
}
