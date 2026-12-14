package com.example.ui

internal fun gateDisplayName(gate: String): String =
    if (Regex("gate-[1-4]").matches(gate)) "Gate ${gate.last()}" else gate
