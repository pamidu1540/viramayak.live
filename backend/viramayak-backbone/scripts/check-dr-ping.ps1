# SPDX-License-Identifier: MPL-2.0
$ErrorActionPreference = 'Stop'
$vault = $env:VIRAMAYAK_VAULT_SCRIPT
if ([string]::IsNullOrWhiteSpace($vault) -or -not (Test-Path -LiteralPath $vault -PathType Leaf)) { throw 'Set VIRAMAYAK_VAULT_SCRIPT to the encrypted workspace vault helper.' }
$endpoint = (& pwsh -File $vault -Action get -Key GOOGLE_FORM_URL | Out-String).Trim()
$signingKey = (& pwsh -File $vault -Action get -Key GOOGLE_FORM_HMAC_SECRET | Out-String).Trim()
if ($endpoint -notmatch '/macros/s/' -or $signingKey.Length -lt 32) {
    throw 'Google Apps Script URL or HMAC key is missing from the workspace vault.'
}

$timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds().ToString()
$nonce = [guid]::NewGuid().ToString('N')
$canonical = "GET`nping`n$timestamp`n$nonce`n"
$hmac = [System.Security.Cryptography.HMACSHA256]::new([Text.Encoding]::UTF8.GetBytes($signingKey))
try {
    $signature = [Convert]::ToBase64String($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes($canonical))).TrimEnd('=').Replace('+', '-').Replace('/', '_')
    $uri = [UriBuilder]::new($endpoint)
    $uri.Query = "action=ping&dr_ts=$timestamp&dr_nonce=$nonce&dr_sig=$signature"
    $result = Invoke-RestMethod -Uri $uri.Uri -TimeoutSec 20
    Write-Output "success=$($result.success) error=$($result.error) version=$($result.version)"
    if ($result.success -ne $true) { exit 1 }
} finally {
    $hmac.Dispose()
    Remove-Variable signingKey, signature -ErrorAction SilentlyContinue
}
