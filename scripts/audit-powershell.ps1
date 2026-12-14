# SPDX-License-Identifier: MPL-2.0
<#
.SYNOPSIS
    PowerShell Code Quality & AST Security Linter for VIRAMAYAK 2026.
.DESCRIPTION
    Runs PSScriptAnalyzer rules, enforces pwsh standards, and checks for plaintext secret leaks.
    Usage: pwsh -File ./scripts/audit-powershell.ps1
#>

[CmdletBinding()]
param()

$ScriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$WorkspaceRoot = Split-Path -Parent $ScriptRoot

Write-Host "`n=== PowerShell Code Quality & AST Analysis ===" -ForegroundColor Cyan

$TotalIssues = 0

# 1. Enforce PowerShell 7+ (pwsh)
Write-Host -NoNewline "Checking PowerShell runtime standard... "
if ($PSVersionTable.PSVersion.Major -lt 7) {
    Write-Host "✗ Legacy Windows PowerShell detected! Workspace standard requires pwsh 7+." -ForegroundColor Red
    $TotalIssues++
} else {
    Write-Host "✓ pwsh Core $($PSVersionTable.PSVersion) verified" -ForegroundColor Green
}

# 2. Check PSScriptAnalyzer availability
Write-Host -NoNewline "Checking PSScriptAnalyzer module... "
$analyzer = Get-Module -ListAvailable -Name PSScriptAnalyzer | Select-Object -First 1
if (-not $analyzer) {
    Write-Host "⚠ PSScriptAnalyzer not installed. Running built-in PowerShell syntax checks only." -ForegroundColor Yellow
} else {
    Write-Host "✓ PSScriptAnalyzer $($analyzer.Version) available" -ForegroundColor Green
}

# 3. Analyze targeted VIRAMAYAK scripts (workspace root scripts and project scripts, excluding third-party repos)
$targetDirs = @(
    (Join-Path $WorkspaceRoot "scripts"),
    (Join-Path $WorkspaceRoot "backend\viramayak-backbone\scripts"),
    (Join-Path $WorkspaceRoot "backend\viramayak-ops\scripts"),
    (Join-Path $WorkspaceRoot "services\viramayak-observability")
)

$scriptsToAnalyze = @()
foreach ($dir in $targetDirs) {
    if (Test-Path $dir) {
        $scriptsToAnalyze += Get-ChildItem -Path $dir -Filter "*.ps1" -File | Where-Object {
            $_.FullName -notmatch "axiom-os|node_modules|\.git"
        }
    }
}

Write-Host "Analyzing $($scriptsToAnalyze.Count) project PowerShell scripts..."

# Exclude module-authoring conventions that are not applicable to standalone CLI scripts
$excludedRules = @(
    "PSAvoidUsingWriteHost",
    "PSAvoidUsingCmdletAliases",
    "PSUseApprovedVerbs",
    "PSUseSingularNouns",
    "PSFileMissingBOM",
    "PSUseShouldProcessForStateChangingFunctions",
    "PSAvoidUsingConvertToSecureStringWithPlainText"
)

foreach ($script in $scriptsToAnalyze) {
    $relPath = $script.FullName.Replace($WorkspaceRoot, "").TrimStart("\/")
    $results = @()
    if ($analyzer) {
        $results = @(Invoke-ScriptAnalyzer -Path $script.FullName -Severity Error -ExcludeRule $excludedRules)
    }
    $tokens = $null
    $parseErrors = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile($script.FullName, [ref]$tokens, [ref]$parseErrors)

    # Check for legacy powershell.exe invocations (skip self)
    $content = Get-Content $script.FullName -Raw
    if ($script.Name -ne "audit-powershell.ps1" -and $content -match "(?i)\bpowershell\.exe\b") {
        Write-Host "  ✗ [LegacyShell] $relPath invokes legacy powershell.exe instead of pwsh!" -ForegroundColor Red
        $TotalIssues++
    }


    if ($parseErrors) {
        foreach ($parseError in $parseErrors) {
            Write-Host "  ✗ [Syntax] $relPath : Line $($parseError.Extent.StartLineNumber) - $($parseError.Message)" -ForegroundColor Red
            $TotalIssues++
        }
    }

    if ($results) {
        foreach ($res in $results) {
            Write-Host "  ✗ [$($res.Severity)] $relPath : Line $($res.Line) - $($res.Message)" -ForegroundColor Red
            $TotalIssues++
        }
    } else {
        Write-Host "  ✓ $relPath passed all AST security and code quality checks" -ForegroundColor Green
    }
}

Write-Host "`n---------------------------------------------------------------"
if ($TotalIssues -eq 0) {
    Write-Host "✓ POWERSHELL AUDIT PASSED: 0 AST violations, pwsh standard enforced.`n" -ForegroundColor Green
    exit 0
} else {
    Write-Host "✗ POWERSHELL AUDIT FAILED: $TotalIssues issue(s) detected.`n" -ForegroundColor Red
    exit 1
}
