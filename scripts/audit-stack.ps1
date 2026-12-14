# SPDX-License-Identifier: MPL-2.0
<#
.SYNOPSIS
    Unified Full-Stack Quality, Security, and Optimization Suite for VIRAMAYAK 2026.
.DESCRIPTION
    Runs vulnerability checks, secret scans, TypeScript typechecks, SQL static checks,
    User-facing terminology linters, PowerShell AST analyzers, and Cloudflare Worker bundle performance audits.

    Usage:
        pwsh -File ./scripts/audit-stack.ps1 -All       # Run all suites
        pwsh -File ./scripts/audit-stack.ps1 -Vuln      # Run vulnerability & secret scans
        pwsh -File ./scripts/audit-stack.ps1 -Static    # Run typecheck & SQL checks
        pwsh -File ./scripts/audit-stack.ps1 -Lint      # Run PowerShell & domain policy linters
        pwsh -File ./scripts/audit-stack.ps1 -Opt       # Run bundle & asset performance audits
#>

[CmdletBinding()]
param (
    [switch]$All,
    [switch]$Vuln,
    [switch]$Static,
    [switch]$Lint,
    [switch]$Opt,
    [switch]$Fix
)

$ScriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$WorkspaceRoot = Split-Path -Parent $ScriptRoot

# Default to -All if no specific switch was provided
if (-not ($Vuln -or $Static -or $Lint -or $Opt -or $Fix)) {
    $All = $true
}
if ($Fix) { $All = $true }

Write-Host @"
===============================================================
   VIRAMAYAK 2026 - FULL-STACK AUDIT, LINT & OPTIMIZATION SUITE
===============================================================
Workspace Root: $WorkspaceRoot
Started At:     $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
"@ -ForegroundColor Cyan

$FailedSuites = @()

# Safe Automated Fixes (-Fix)
if ($Fix) {
    Write-Host "`n>>> Applying compatible dependency lockfile fixes..." -ForegroundColor Yellow
    $nodeExe = (Get-Command node -ErrorAction Stop).Source
    $npmCli = Join-Path (Split-Path -Parent $nodeExe) 'node_modules\npm\bin\npm-cli.js'
    foreach ($projectPath in @('.', 'apps\viramayak-website', 'backend\viramayak-backbone', 'backend\viramayak-ops')) {
        Push-Location (Join-Path $WorkspaceRoot $projectPath)
        try {
            & $nodeExe $npmCli audit fix --package-lock-only --ignore-scripts
            if ($LASTEXITCODE -ne 0) {
                $FailedSuites += "Dependency fix ($projectPath)"
            }
        } finally {
            Pop-Location
        }
    }
}

# Vulnerability & Secret Scanning (-Vuln or -All)
if ($Vuln -or $All) {
    Write-Host "`n>>> [Suite 1/4] Running Security & Vulnerability Audits..." -ForegroundColor Blue
    $vulnScript = Join-Path $ScriptRoot "audit-vuln.cjs"
    node $vulnScript
    if ($LASTEXITCODE -ne 0) {
        $FailedSuites += "Vulnerability & Secret Scanner"
    }
}

# Static Analysis (-Static or -All)
if ($Static -or $All) {
    Write-Host "`n>>> [Suite 2/4] Running Static Analysis & SQL Checks..." -ForegroundColor Blue
    $staticScript = Join-Path $ScriptRoot "audit-static.cjs"
    node $staticScript
    if ($LASTEXITCODE -ne 0) {
        $FailedSuites += "Static Analysis & SQL Checks"
    }
}

# PowerShell & Domain Linting (-Lint or -All)
if ($Lint -or $All) {
    Write-Host "`n>>> [Suite 3/4] Running PowerShell AST Quality Analysis..." -ForegroundColor Blue
    $psLintScript = Join-Path $ScriptRoot "audit-powershell.ps1"
    pwsh -File $psLintScript
    if ($LASTEXITCODE -ne 0) {
        $FailedSuites += "PowerShell AST Linter"
    }
}

# Performance & Optimization (-Opt or -All)
if ($Opt -or $All) {
    Write-Host "`n>>> [Suite 4/4] Running Worker Bundle & Asset Optimization Audit..." -ForegroundColor Blue
    $optScript = Join-Path $ScriptRoot "audit-opt.cjs"
    node $optScript
    if ($LASTEXITCODE -ne 0) {
        $FailedSuites += "Performance & Optimization Analyzer"
    }
}

# ---------------------------------------------------------------------------
# Final Summary
# ---------------------------------------------------------------------------
Write-Host "`n===============================================================" -ForegroundColor Cyan
if ($FailedSuites.Count -eq 0) {
    Write-Host "  SELECTED AUDIT SUITES PASSED  " -ForegroundColor Green
    Write-Host "===============================================================`n" -ForegroundColor Cyan
    exit 0
} else {
    Write-Host "  AUDIT FAILED: The following suite(s) reported issues:         " -ForegroundColor Red
    foreach ($failed in $FailedSuites) {
        Write-Host "    • $failed" -ForegroundColor Red
    }
    Write-Host "===============================================================`n" -ForegroundColor Cyan
    exit 1
}
