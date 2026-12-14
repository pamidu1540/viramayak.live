# SPDX-License-Identifier: MPL-2.0
param([ValidateSet('Lint', 'Format', 'CheckFormat')][string]$Mode = 'Lint')

$ErrorActionPreference = 'Stop'
$modulePath = Join-Path $PSScriptRoot '.tools\powershell\PSScriptAnalyzer\1.25.0\PSScriptAnalyzer.psd1'
if (-not (Test-Path -LiteralPath $modulePath)) {
    throw 'Install PSScriptAnalyzer 1.25.0 in .tools/powershell using the README instructions.'
}
Import-Module $modulePath -MinimumVersion 1.25.0
$scriptFiles = Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.ps1' -File
$issues = @()
foreach ($scriptFile in $scriptFiles) {
    if ($Mode -eq 'Lint') {
        $issues += @(Invoke-ScriptAnalyzer -Path $scriptFile.FullName -Severity Warning, Error)
    }
    else {
        $original = [IO.File]::ReadAllText($scriptFile.FullName)
        $formatted = (Invoke-Formatter -ScriptDefinition $original).Replace("`r`n", "`n").TrimEnd([char[]]"`r`n") + "`n"
        if ($Mode -eq 'Format') {
            [IO.File]::WriteAllText($scriptFile.FullName, $formatted, [Text.UTF8Encoding]::new($false))
            Write-Output "Formatted $($scriptFile.Name)"
        }
        elseif ($original -cne $formatted) {
            $issues += $scriptFile.Name
        }
    }
}
if ($issues.Count -gt 0) {
    $issues | Format-Table -AutoSize | Out-Host
    throw "PowerShell $Mode failed."
}
Write-Output "PowerShell $Mode passed."
