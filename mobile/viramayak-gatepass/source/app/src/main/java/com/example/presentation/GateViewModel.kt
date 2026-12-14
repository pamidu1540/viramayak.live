// SPDX-License-Identifier: MPL-2.0
package com.example.presentation

import android.app.Activity
import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import com.example.BuildConfig
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.domain.GateRepository
import com.example.domain.ScanResult
import com.example.remote.ApiClient
import kotlinx.coroutines.CancellationException
import com.google.android.gms.common.moduleinstall.ModuleInstall
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest
import com.google.mlkit.vision.codescanner.GmsBarcodeScanner
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

class GateViewModel(
    private val repository: GateRepository
) : ViewModel() {

    private val _currentGate = MutableStateFlow(repository.stationIdentity)
    val currentGate = _currentGate.asStateFlow()
    val registryUpdatedAt: StateFlow<Long> = repository.registryUpdatedAt
    val downloadProgress = repository.downloadProgress
    val syncConflicts = repository.observeSyncConflicts()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    fun acknowledgeConflict(id: String) {
        viewModelScope.launch { repository.acknowledgeConflict(id) }
    }

    private val _activeResult = MutableStateFlow<ScanResult?>(null)
    val activeResult: StateFlow<ScanResult?> = _activeResult.asStateFlow()

    private val _countdownSeconds = MutableStateFlow(15)
    val countdownSeconds: StateFlow<Int> = _countdownSeconds.asStateFlow()

    private val _isDownloading = MutableStateFlow(false)
    val isDownloading: StateFlow<Boolean> = _isDownloading.asStateFlow()

    private val _isSyncingOffline = MutableStateFlow(false)
    val isSyncingOffline: StateFlow<Boolean> = _isSyncingOffline.asStateFlow()

    private val _statusMessage = MutableStateFlow<String?>(null)
    val statusMessage: StateFlow<String?> = _statusMessage.asStateFlow()

    // Reactive counts from Room database
    val totalAdmittedCount: StateFlow<Int> = repository.observeTotalAdmittedCount()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), 0)

    val totalCachedCount: StateFlow<Int> = repository.observeTotalCount()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), 0)

    val pendingSyncCount: StateFlow<Int> = repository.observePendingSyncCount()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), 0)

    private var countdownJob: Job? = null
    private var verificationJob: Job? = null
    private var unlockJob: Job? = null
    private var downloadJob: Job? = null
    private var syncJob: Job? = null
    private var preparingScanner = false
    private val _stationUnlocked = MutableStateFlow(false)
    val stationUnlocked = _stationUnlocked.asStateFlow()
    private val _unlocking = MutableStateFlow(false)
    val unlocking = _unlocking.asStateFlow()
    private val _unlockError = MutableStateFlow<String?>(null)
    val unlockError = _unlockError.asStateFlow()
    private val _verifying = MutableStateFlow(false)
    val verifying = _verifying.asStateFlow()
    var externalScannerActive = false
        private set

    fun unlockStation(pin: String) {
        if (_unlocking.value || pin.length !in 4..16 || !pin.all(Char::isDigit)) return
        _unlocking.value = true
        _unlockError.value = null
        unlockJob = viewModelScope.launch {
            ApiClient.setStationPin(pin)
            try {
                repository.authenticateStation().fold(
                    onSuccess = { gate ->
                        _currentGate.value = gate
                        ApiClient.stationAuthenticated = true
                        _stationUnlocked.value = true
                    },
                    onFailure = { ApiClient.setStationPin(""); _unlockError.value = it.message }
                )
            } finally { _unlocking.value = false }
        }
    }

    fun lockStation() {
        unlockJob?.cancel()
        verificationJob?.cancel()
        downloadJob?.cancel()
        syncJob?.cancel()
        countdownJob?.cancel()
        preparingScanner = false
        externalScannerActive = false
        ApiClient.setStationPin("")
        _stationUnlocked.value = false
        _unlocking.value = false
        _verifying.value = false
        _isDownloading.value = false
        _isSyncingOffline.value = false
        _activeResult.value = null
        _statusMessage.value = null
    }

    init {
        viewModelScope.launch { repository.restoreRegistryState() }
        if (BuildConfig.DEBUG) {
            viewModelScope.launch {
                repository.seedDemoDataIfEmpty()
            }
        }
    }

    fun downloadDatabase() {
        if (!_stationUnlocked.value || _isDownloading.value || _isSyncingOffline.value) return
        downloadJob = viewModelScope.launch {
            _isDownloading.value = true
            _statusMessage.value = "Downloading ticket registry..."
            val result = repository.downloadDatabase()
            _isDownloading.value = false
            result.onSuccess { count ->
                _statusMessage.value = "Downloaded $count tickets successfully"
            }.onFailure { error ->
                val cached = totalCachedCount.value
                _statusMessage.value = if (cached > 0) {
                    "${error.message} $cached cached passes retained; offline admission still requires a fresh registry."
                } else {
                    error.message ?: "Download failed. Check the station PIN and connection."
                }
            }
        }
    }

    fun syncOfflineAdmissions() {
        if (!_stationUnlocked.value || _isSyncingOffline.value || _isDownloading.value) return
        syncJob = viewModelScope.launch {
            _isSyncingOffline.value = true
            _statusMessage.value = "Syncing offline admissions..."
            val result = repository.syncPendingAdmissions(_currentGate.value)
            _isSyncingOffline.value = false
            result.onSuccess { count ->
                _statusMessage.value = "Synced $count offline admissions"
            }.onFailure { err ->
                _statusMessage.value = "Sync failed: ${err.localizedMessage}"
            }
        }
    }

    fun clearStatusMessage() {
        _statusMessage.value = null
    }

    fun startScan(activity: Activity) {
        if (!_stationUnlocked.value || externalScannerActive || preparingScanner || _verifying.value || activity.isFinishing || activity.isDestroyed) return
        preparingScanner = true
        try {
            val options = GmsBarcodeScannerOptions.Builder()
                .allowManualInput()
                .build()
            val scanner = GmsBarcodeScanning.getClient(activity, options)
            val moduleInstallClient = ModuleInstall.getClient(activity)
            val moduleInstallRequest = ModuleInstallRequest.newBuilder()
                .addApi(scanner)
                .build()

            moduleInstallClient.areModulesAvailable(scanner)
                .addOnSuccessListener { response ->
                    if (response.areModulesAvailable()) {
                        launchScanner(scanner, activity)
                    } else {
                        _statusMessage.value = "Preparing scanner components..."
                        moduleInstallClient.installModules(moduleInstallRequest)
                            .addOnSuccessListener {
                                launchScanner(scanner, activity)
                            }
                            .addOnFailureListener { error ->
                                _statusMessage.value = "Scanner download failed: ${error.localizedMessage}. Retrying direct scan..."
                                launchScanner(scanner, activity)
                            }
                    }
                }
                .addOnFailureListener {
                    // Availability check not supported or failed; fall back to direct launch
                    launchScanner(scanner, activity)
                }
        } catch (t: Throwable) {
            preparingScanner = false
            externalScannerActive = false
            _statusMessage.value = "Scanner error: ${t.localizedMessage ?: t.javaClass.simpleName}. Please enter ticket manually."
        }
    }

    private fun launchScanner(scanner: GmsBarcodeScanner, activity: Activity) {
        preparingScanner = false
        if (!_stationUnlocked.value || activity.isFinishing || activity.isDestroyed) { externalScannerActive = false; return }
        externalScannerActive = true
        try {
            scanner.startScan()
                .addOnSuccessListener { barcode ->
                    externalScannerActive = false
                    val rawValue = barcode.rawValue ?: barcode.displayValue ?: ""
                    if (rawValue.isNotBlank()) {
                        processBarcode(rawValue, activity)
                    } else {
                        _statusMessage.value = "Empty QR code detected"
                    }
                }
                .addOnCanceledListener {
                    externalScannerActive = false
                    // User dismissed Google Code Scanner
                }
                .addOnFailureListener { error ->
                    externalScannerActive = false
                    _statusMessage.value = "Scanner: ${error.localizedMessage ?: "Scan canceled"}"
                }
        } catch (t: Throwable) {
            externalScannerActive = false
            _statusMessage.value = "Scanner launch error: ${t.localizedMessage ?: t.javaClass.simpleName}. Please enter ticket manually."
        }
    }

    fun processBarcode(qrPayload: String, activity: Activity) {
        if (!_stationUnlocked.value || _verifying.value) return
        countdownJob?.cancel()
        _verifying.value = true
        verificationJob = viewModelScope.launch {
          try {
            val result = repository.verify(qrPayload.trim(), _currentGate.value)
            if (!ApiClient.stationAuthenticated) { lockStation(); _unlockError.value = "Station session expired. Enter your PIN."; return@launch }
            _activeResult.value = result
            _countdownSeconds.value = 15

            when (result) {
                is ScanResult.Valid -> triggerHaptic(activity, isSuccess = true)
                is ScanResult.Duplicate -> triggerHaptic(activity, isSuccess = false)
                is ScanResult.Denied -> triggerHaptic(activity, isSuccess = false)
                is ScanResult.Invalid -> triggerHaptic(activity, isSuccess = false)
            }

            // 15-second status display timer with countdown
            countdownJob = launch {
                for (sec in 15 downTo 1) {
                    _countdownSeconds.value = sec
                    delay(1000)
                }
                _countdownSeconds.value = 0
                // Auto-advance after 15s
                dismissResult(relaunchScanner = true, activity = activity)
            }
          } catch (cancelled: CancellationException) { throw cancelled }
          finally { _verifying.value = false }
        }
    }

    fun dismissResult(relaunchScanner: Boolean = false, activity: Activity? = null) {
        countdownJob?.cancel()
        _activeResult.value = null
        _countdownSeconds.value = 15
        if (relaunchScanner && activity != null && !activity.isFinishing && !activity.isDestroyed) {
            startScan(activity)
        }
    }

    fun simulateScan(testPayload: String, activity: Activity) {
        processBarcode(testPayload, activity)
    }

    private fun triggerHaptic(context: Context, isSuccess: Boolean) {
        try {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vibratorManager = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vibratorManager?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }

            if (vibrator != null && vibrator.hasVibrator()) {
                if (isSuccess) {
                    // Crisp admission pulse
                    val effect = VibrationEffect.createOneShot(90, VibrationEffect.DEFAULT_AMPLITUDE)
                    vibrator.vibrate(effect)
                } else {
                    // Sharp attention buzzing for alert
                    val timings = longArrayOf(0, 140, 90, 200)
                    val amplitudes = intArrayOf(0, 255, 0, 255)
                    val effect = VibrationEffect.createWaveform(timings, amplitudes, -1)
                    vibrator.vibrate(effect)
                }
            }
        } catch (_: Exception) { }
    }
}
