# SPDX-License-Identifier: MPL-2.0
<#
.SYNOPSIS
    Production Database Reset Tool for VIRAMAYAK 2026 local D1 database.
.DESCRIPTION
    Purges all test orders, issued passes, audit logs, and DR logs.
    Restores ticket categories to their pristine launch capacity.
    Usage: pwsh -File ./scripts/clean_local_d1.ps1
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
$SqlFile = Join-Path $ScriptDir "clean_production_db.sql"

Write-Host "================================================================" -ForegroundColor Cyan
Write-Host "  🧹 VIRAMAYAK 2026: Local D1 Database Sanitizer" -ForegroundColor Cyan
Write-Host "================================================================" -ForegroundColor Cyan
Write-Host "Target SQL script: $SqlFile" -ForegroundColor Gray
Write-Host "Project directory: $ProjectRoot" -ForegroundColor Gray

Push-Location $ProjectRoot
try {
    Write-Host "`nExecuting database sanitization..." -ForegroundColor Yellow
    npx wrangler d1 execute viramayak-db --local --file=$SqlFile
    Write-Host "`n✅ Local D1 database successfully sanitized for production!" -ForegroundColor Green
}
finally {
    Pop-Location
}
