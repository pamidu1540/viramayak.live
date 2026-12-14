# SPDX-License-Identifier: MPL-2.0
<#
.SYNOPSIS
    Disposable Local Database Reset Tool for VIRAMAYAK 2026 local D1 database.
.DESCRIPTION
    Purges all test orders, issued passes, audit logs, and DR logs.
    Restores ticket categories to their pristine launch capacity.
    Usage: pwsh -File ./scripts/clean_local_d1.ps1
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
$BackendRoot = Resolve-Path (Join-Path $ProjectRoot "backend/viramayak-backbone")
$SqlFile = Join-Path $ScriptDir "reset_local_database.sql"

Write-Host "  🧹 VIRAMAYAK 2026: Local D1 Database Sanitizer" -ForegroundColor Cyan
Write-Host "Target SQL script: $SqlFile" -ForegroundColor Gray
Write-Host "Backend directory: $BackendRoot" -ForegroundColor Gray

Push-Location $BackendRoot
try {
    Write-Host "`nExecuting database sanitization..." -ForegroundColor Yellow
    # Use the configured binding and pinned CLI; never target a remote database.
    $Wrangler = Join-Path $ProjectRoot "node_modules/wrangler/bin/wrangler.js"
    & node $Wrangler d1 execute DB --local --file=$SqlFile
    if ($LASTEXITCODE -ne 0) { throw "Local D1 operation failed (exit $LASTEXITCODE)." }
    Write-Host "`n✅ Local D1 fixture database reset." -ForegroundColor Green
}
finally {
    Pop-Location
}
