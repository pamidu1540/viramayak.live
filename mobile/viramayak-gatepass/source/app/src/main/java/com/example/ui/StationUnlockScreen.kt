// SPDX-License-Identifier: MPL-2.0
package com.example.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.BuildConfig
import com.example.R
import com.example.ui.theme.*

@Composable
fun StationUnlockScreen(unlocking: Boolean, error: String?, onUnlock: (String) -> Unit) {
    // PINs deliberately do not use rememberSaveable or persistent storage.
    var pin by remember { mutableStateOf("") }
    fun submit() { if (!unlocking && pin.length in 4..16) { val value = pin; pin = ""; onUnlock(value) } }
    Column(
        Modifier.fillMaxSize().background(Color.White).safeDrawingPadding().imePadding()
            .verticalScroll(rememberScrollState()).padding(horizontal = 28.dp, vertical = 28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Image(painterResource(R.drawable.viramayak_logo), "Viramayak", Modifier.size(112.dp).clip(CircleShape).background(TextPrimary))
        Spacer(Modifier.height(26.dp))
        Text("VIRAMAYAK", fontFamily = BrandHeading, fontSize = 22.sp, color = TextPrimary, fontWeight = FontWeight.Bold)
        Text("GATE ACCESS", fontSize = 11.sp, letterSpacing = 2.sp, color = GoldPrimary, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(40.dp))
        Text("Unlock your station", fontSize = 25.sp, fontWeight = FontWeight.SemiBold, color = TextPrimary)
        Text("Enter your station PIN to continue.", Modifier.padding(top = 10.dp, bottom = 28.dp), color = TextSecondary, textAlign = TextAlign.Center)
        OutlinedTextField(
            value = pin, onValueChange = { pin = it.filter(Char::isDigit).take(16) },
            label = { Text("Station PIN") }, leadingIcon = { Icon(Icons.Outlined.Lock, null) },
            modifier = Modifier.fillMaxWidth(), singleLine = true, enabled = !unlocking,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { submit() }), shape = RoundedCornerShape(16.dp),
            isError = error != null, supportingText = { if (error != null) Text(error) }
        )
        Button(
            onClick = { submit() }, enabled = !unlocking && pin.length in 4..16,
            modifier = Modifier.fillMaxWidth().padding(top = 12.dp).heightIn(min = 56.dp),
            shape = RoundedCornerShape(16.dp), colors = ButtonDefaults.buttonColors(containerColor = TextPrimary)
        ) {
            if (unlocking) { CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = Color.White); Spacer(Modifier.width(10.dp)) }
            Text(if (unlocking) "Checking PIN…" else "Unlock station", fontWeight = FontWeight.SemiBold)
        }
        Text("Version ${BuildConfig.VERSION_NAME}", Modifier.padding(top = 32.dp), color = TextMuted, fontSize = 12.sp)
    }
}
