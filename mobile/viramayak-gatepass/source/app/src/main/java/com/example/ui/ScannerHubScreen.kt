// SPDX-License-Identifier: MPL-2.0
package com.example.ui

import android.app.Activity
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.R
import com.example.presentation.GateViewModel
import com.example.ui.theme.*
import kotlinx.coroutines.delay
import java.text.DateFormat
import java.util.Date

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ScannerHubScreen(viewModel: GateViewModel, activity: Activity, onChangeStationPin: () -> Unit, modifier: Modifier = Modifier) {
    val gate by viewModel.currentGate.collectAsStateWithLifecycle()
    val admitted by viewModel.totalAdmittedCount.collectAsStateWithLifecycle()
    val pending by viewModel.pendingSyncCount.collectAsStateWithLifecycle()
    val conflicts by viewModel.syncConflicts.collectAsStateWithLifecycle()
    val downloading by viewModel.isDownloading.collectAsStateWithLifecycle()
    val syncing by viewModel.isSyncingOffline.collectAsStateWithLifecycle()
    val verifying by viewModel.verifying.collectAsStateWithLifecycle()
    val progress by viewModel.downloadProgress.collectAsStateWithLifecycle()
    val updatedAt by viewModel.registryUpdatedAt.collectAsStateWithLifecycle()
    val status by viewModel.statusMessage.collectAsStateWithLifecycle()
    var toolsOpen by remember { mutableStateOf(false) }
    var manualOpen by remember { mutableStateOf(false) }
    var manualInput by remember { mutableStateOf("") }
    var reviewId by remember { mutableStateOf<String?>(null) }
    var online by remember { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    val busy = downloading || syncing || verifying
    LaunchedEffect(activity) {
        val manager = activity.getSystemService(ConnectivityManager::class.java)
        while (true) {
            online = manager.getNetworkCapabilities(manager.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
            delay(5000)
        }
    }
    LaunchedEffect(status) { status?.let { snackbar.showSnackbar(it); viewModel.clearStatusMessage() } }
    Box(modifier.fillMaxSize()) {
        GateHomeContent(admitted, pending, online, busy, gate = gateDisplayName(gate),
            onScan = { viewModel.startScan(activity) }, onManual = { manualOpen = true },
            onTools = { toolsOpen = true }, onLock = onChangeStationPin)
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).navigationBarsPadding())
    }
    if (toolsOpen) ModalBottomSheet(onDismissRequest = { toolsOpen = false }, containerColor = Color.White) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text("Station tools", fontWeight = FontWeight.Bold, fontSize = 24.sp)
            Text(gateDisplayName(gate), color = TextMuted, fontSize = 12.sp)
            Text(if (updatedAt > 0) "Ticket list updated " + DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(updatedAt)) else "Download the ticket list before scanning without a connection.", color = TextSecondary)
            OutlinedButton(onClick = viewModel::downloadDatabase, enabled = online && !busy, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Outlined.Refresh, null); Spacer(Modifier.width(10.dp)); Text("Refresh ticket list")
            }
            if (downloading) { LinearProgressIndicator(Modifier.fillMaxWidth()); Text(progress, color = TextSecondary) }
            OutlinedButton(onClick = viewModel::syncOfflineAdmissions, enabled = online && !busy && pending > 0, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Outlined.CloudUpload, null); Spacer(Modifier.width(10.dp)); Text("Upload admissions ($pending)")
            }
            if (syncing) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (conflicts.isNotEmpty()) {
                HorizontalDivider()
                Text("Admissions to review", fontWeight = FontWeight.Bold, color = StatusDuplicateRed)
                Text("Resolve these with the help desk before marking them reviewed.", color = TextSecondary)
                conflicts.forEach { pass ->
                    Text("${pass.referenceCode} · ${pass.ticketId}", fontWeight = FontWeight.SemiBold)
                    Text(pass.syncConflict.orEmpty(), fontSize = 13.sp, color = TextSecondary)
                    TextButton(onClick = { reviewId = pass.ticketId }) { Text("Mark reviewed") }
                }
            }
            Spacer(Modifier.height(20.dp))
        }
    }
    if (manualOpen) AlertDialog(onDismissRequest = { manualOpen = false }, title = { Text("Enter a ticket") },
        text = { OutlinedTextField(value = manualInput, onValueChange = { manualInput = it.take(4096) }, label = { Text("Ticket ID or QR code text") }, modifier = Modifier.fillMaxWidth()) },
        confirmButton = { TextButton(onClick = { viewModel.processBarcode(manualInput.trim(), activity); manualOpen = false; manualInput = "" }, enabled = manualInput.isNotBlank() && !busy) { Text("Verify and admit") } },
        dismissButton = { TextButton(onClick = { manualOpen = false; manualInput = "" }) { Text("Cancel") } })
    reviewId?.let { id -> AlertDialog(onDismissRequest = { reviewId = null }, title = { Text("Confirm review") },
        text = { Text("Has the help desk resolved this admission? Its record will be retained.") },
        confirmButton = { TextButton(onClick = { viewModel.acknowledgeConflict(id); reviewId = null }) { Text("Mark reviewed") } },
        dismissButton = { TextButton(onClick = { reviewId = null }) { Text("Cancel") } }) }
}

@Composable
fun GateHomeContent(admitted: Int, pending: Int, online: Boolean, busy: Boolean,
    onScan: () -> Unit, onManual: () -> Unit, onTools: () -> Unit, onLock: () -> Unit,
    gate: String = "Gate 1") {
    Column(Modifier.fillMaxSize().background(CreamBackground).safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(22.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Image(painterResource(R.drawable.viramayak_logo), "Viramayak", Modifier.size(48.dp).clip(CircleShape).background(TextPrimary))
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Text("VIRAMAYAK", fontFamily = BrandHeading, fontWeight = FontWeight.Bold, fontSize = 18.sp, color = TextPrimary)
                Text("GATE PASS", fontSize = 10.sp, letterSpacing = 2.sp, color = GoldPrimary, fontWeight = FontWeight.Bold)
            }
            IconButton(onClick = onLock) { Icon(Icons.Outlined.Lock, "Lock station", tint = TextPrimary) }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Text(gate, color = TextSecondary, fontWeight = FontWeight.Medium)
            Surface(color = if (online) StatusValidGreenLight else StatusDeniedAmberLight, shape = RoundedCornerShape(20.dp)) {
                Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(if (online) Icons.Outlined.Wifi else Icons.Outlined.WifiOff, null, Modifier.size(16.dp), tint = if (online) StatusValidGreen else StatusDeniedAmber)
                    Spacer(Modifier.width(6.dp)); Text(if (online) "Connected" else "No connection", fontSize = 12.sp, color = TextPrimary)
                }
            }
        }
        Column {
            Text("Ready at the gate", fontWeight = FontWeight.Bold, fontSize = 29.sp, color = TextPrimary)
            Text("Check one admission pass at a time.", Modifier.padding(top = 8.dp), color = TextSecondary, fontSize = 15.sp)
        }
        FilledTonalButton(onClick = onScan, enabled = !busy, modifier = Modifier.fillMaxWidth().heightIn(min = 196.dp).testTag("scan_qr_button"),
            shape = RoundedCornerShape(28.dp), colors = ButtonDefaults.filledTonalButtonColors(containerColor = TextPrimary, contentColor = Color.White)) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                if (busy) CircularProgressIndicator(Modifier.size(46.dp), color = GoldLight)
                else Icon(Icons.Outlined.QrCodeScanner, null, Modifier.size(54.dp), tint = GoldLight)
                Text(if (busy) "Please wait…" else "Scan QR code", fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
            }
        }
        OutlinedButton(onClick = onManual, enabled = !busy, modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp), shape = RoundedCornerShape(16.dp)) {
            Icon(Icons.Outlined.Keyboard, null); Spacer(Modifier.width(10.dp)); Text("Enter ticket manually")
        }
        Card(colors = CardDefaults.cardColors(containerColor = Color.White), shape = RoundedCornerShape(20.dp), modifier = Modifier.fillMaxWidth()) {
            Row(Modifier.padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.HowToReg, null, Modifier.size(28.dp), tint = StatusValidGreen)
                Column(Modifier.weight(1f).padding(start = 12.dp)) { Text("Admissions recorded", color = TextSecondary, fontSize = 13.sp); Text(admitted.toString(), color = TextPrimary, fontSize = 28.sp, fontWeight = FontWeight.Bold) }
                if (pending > 0) Column(horizontalAlignment = Alignment.End) { Text(pending.toString(), fontSize = 22.sp, fontWeight = FontWeight.Bold, color = StatusDeniedAmber); Text("Awaiting upload", color = TextSecondary, fontSize = 11.sp) }
            }
        }
        OutlinedButton(onClick = onTools, modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp), shape = RoundedCornerShape(16.dp)) {
            Icon(Icons.Outlined.Tune, null); Spacer(Modifier.width(10.dp)); Text("Station tools")
        }
    }
}
