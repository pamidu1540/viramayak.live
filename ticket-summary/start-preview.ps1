# SPDX-License-Identifier: MPL-2.0
param([ValidateRange(1, 65535)][int]$Port = 64769)
$ErrorActionPreference = 'Stop'
$vaultScript = $env:VIRAMAYAK_VAULT_SCRIPT
if ([string]::IsNullOrWhiteSpace($vaultScript) -or -not (Test-Path -LiteralPath $vaultScript -PathType Leaf)) {
    throw 'Set VIRAMAYAK_VAULT_SCRIPT to the encrypted workspace vault helper.'
}
$vaultScript = [IO.Path]::GetFullPath($vaultScript)
$sessionKey = & pwsh -NoProfile -File $vaultScript -Action get -Key TICKET_PORTAL_SESSION_KEY 2>$null
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace(($sessionKey | Out-String).Trim())) {
    $sessionValue = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
    & pwsh -NoProfile -File $vaultScript -Action set -Key TICKET_PORTAL_SESSION_KEY -Value $sessionValue -Description 'Ticket portal session signing key' -Tags 'ticket-portal'
    if ($LASTEXITCODE -ne 0) { throw 'Could not store the session key in the vault.' }
    $sessionValue = $null
}
$previousPin = $env:PORTAL_PIN
$previousSession = $env:PORTAL_SESSION_KEY
$previousPort = $env:PORTAL_PREVIEW_PORT
try {
    $env:PORTAL_PIN = & pwsh -NoProfile -File $vaultScript -Action get -Key TICKET_PORTAL_PIN
    if ($LASTEXITCODE -ne 0) { throw 'Could not load the portal PIN from the vault.' }
    $env:PORTAL_SESSION_KEY = & pwsh -NoProfile -File $vaultScript -Action get -Key TICKET_PORTAL_SESSION_KEY
    if ($LASTEXITCODE -ne 0) { throw 'Could not load the session key from the vault.' }
    if (-not $env:PORTAL_PIN -or -not $env:PORTAL_SESSION_KEY) { throw 'Portal secrets are missing from the vault.' }
    $env:PORTAL_PREVIEW_PORT = "$Port"
    & node (Join-Path $PSScriptRoot 'preview.cjs')
    if ($LASTEXITCODE -ne 0) { throw 'Preview did not start or stopped with an error.' }
}
finally {
    $env:PORTAL_PIN = $previousPin
    $env:PORTAL_SESSION_KEY = $previousSession
    $env:PORTAL_PREVIEW_PORT = $previousPort
}
