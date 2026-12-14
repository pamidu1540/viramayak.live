# SPDX-License-Identifier: MPL-2.0
<#
.SYNOPSIS
    Offline seed tool for VIRAMAYAK 2026 local D1 database.
.DESCRIPTION
    Populates categories, synthetic pending orders, and approved passes in local D1.
    Usage: pwsh -File ./scripts/seed_local_d1.ps1
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
$BackendRoot = Resolve-Path (Join-Path $ProjectRoot "backend/viramayak-backbone")
$SqlFile = Join-Path $ScriptDir "seed_data.sql"

Write-Host "Seeding VIRAMAYAK 2026 local D1 database..." -ForegroundColor Cyan

# Execute against the backend configuration and its local D1 state.
Push-Location $BackendRoot
try {
    # Use the configured binding and pinned CLI; never target a remote database.
    $Wrangler = Join-Path $ProjectRoot "node_modules/wrangler/bin/wrangler.js"
    & node $Wrangler d1 execute DB --local --file=$SqlFile
    if ($LASTEXITCODE -ne 0) { throw "Local D1 operation failed (exit $LASTEXITCODE)." }
    Write-Host "Database successfully seeded with 9 test orders and issued passes." -ForegroundColor Green
}
finally {
    Pop-Location
}

