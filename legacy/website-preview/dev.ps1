# SPDX-License-Identifier: MPL-2.0
<#
.SYNOPSIS
    Automated Local Development Script for VIRAMAYAK Standalone Website
.DESCRIPTION
    1. Validates Node.js runtime.
    2. Releases port 8080 if occupied.
    3. Spins up the local preview server with video streaming support.
    4. Opens http://localhost:8080 in the default browser.
#>

param(
    [int]$Port = 8080,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition

Write-Host "================================================================" -ForegroundColor Cyan
Write-Host "  🚀 VIRAMAYAK Standalone Website - Local Preview" -ForegroundColor Cyan
Write-Host "================================================================" -ForegroundColor Cyan
Write-Host "Directory: $ScriptDir" -ForegroundColor Gray

# 1. Check Node.js
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "❌ Error: Node.js is not installed or not in PATH." -ForegroundColor Red
    exit 1
}

# 2. Release port if occupied
$conn = Get-NetTCPConnection -LocalPort $Port -ErrorAction SilentlyContinue
if ($conn) {
    Write-Host "⚠️ Port $Port in use by PID $($conn.OwningProcess). Releasing..." -ForegroundColor Yellow
    Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Milliseconds 500
}

# 3. Spin up and open browser
$url = "http://localhost:$Port/"
Write-Host "================================================================" -ForegroundColor Green
Write-Host "  🎉 Server running at: $url" -ForegroundColor Green
Write-Host "  Press Ctrl+C in this window to stop the server." -ForegroundColor Gray
Write-Host "================================================================" -ForegroundColor Green

if (-not $NoBrowser) {
    Start-Sleep -Milliseconds 600
    Start-Process $url
}

Push-Location $ScriptDir
try {
    $env:PORT = $Port
    node serve.cjs
} finally {
    Pop-Location
}
