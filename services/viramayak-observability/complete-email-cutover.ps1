# SPDX-License-Identifier: MPL-2.0
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$vaultScript = $env:VIRAMAYAK_VAULT_SCRIPT
if ([string]::IsNullOrWhiteSpace($vaultScript) -or -not (Test-Path -LiteralPath $vaultScript -PathType Leaf)) { throw 'Set VIRAMAYAK_VAULT_SCRIPT to the encrypted workspace vault helper.' }
$statePath = Join-Path $PSScriptRoot 'feed-state.json'
$state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
$resendKey = $null
$datadogKey = $null
$signingSecret = $null
try {
    $resendKey = & $vaultScript -Action get -Key RESEND_MANAGEMENT_API_KEY
    $datadogKey = & $vaultScript -Action get -Key DATADOG_API_KEY
    $signingSecret = & $vaultScript -Action get -Key RESEND_WEBHOOK_SECRET
    $timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds().ToString()
    $messageId = 'msg_telemetry_cutover'
    $rawBody = '{"type":"contact.updated"}'
    $bytes = [Convert]::FromBase64String(($signingSecret -replace '^whsec_', ''))
    $signature = [Convert]::ToBase64String([Security.Cryptography.HMACSHA256]::HashData($bytes, [Text.Encoding]::UTF8.GetBytes("$messageId.$timestamp.$rawBody")))
    $probe = Invoke-WebRequest -Uri $state.endpoint -Method Post -ContentType 'application/json' -Body $rawBody -Headers @{'svix-id'=$messageId;'svix-timestamp'=$timestamp;'svix-signature'="v1,$signature"} -SkipHttpErrorCheck
    if ($probe.StatusCode -ne 204) { throw 'Signed receiver is not ready for cutover' }
    $headers = @{Authorization="Bearer $resendKey"}
    $hooks = Invoke-RestMethod -Uri 'https://api.resend.com/webhooks' -Headers $headers
    $target = @($hooks.data | Where-Object { $_.id -eq $state.webhook_id -and $_.status -eq 'enabled' })
    if ($target.Count -ne 1) { throw 'Expected filtered webhook is not enabled' }
    $legacy = @($hooks.data | Where-Object { ([Uri]$_.endpoint).Host -eq 'http-intake.logs.us5.datadoghq.com' -and $_.status -eq 'enabled' })
    $disabledIds = @()
    $sharesCurrentKey = $false
    foreach ($hook in $legacy) {
        if ($hook.endpoint.Contains($datadogKey)) { $sharesCurrentKey = $true }
        $null = Invoke-RestMethod -Uri "https://api.resend.com/webhooks/$($hook.id)" -Method Patch -Headers $headers -ContentType 'application/json' -Body '{"status":"disabled"}'
        $disabledIds += $hook.id
    }
    $state | Add-Member -NotePropertyName disabled_legacy_webhook_ids -NotePropertyValue $disabledIds -Force
    $state | Add-Member -NotePropertyName cutover_at -NotePropertyValue ([DateTimeOffset]::UtcNow.ToString('o')) -Force
    $state | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $statePath -Encoding utf8
    Write-Output "Email cutover complete: filtered webhook enabled; $($disabledIds.Count) legacy direct-intake webhook(s) disabled."
    Write-Output "Current exporter key shared with legacy endpoint: $sharesCurrentKey"
} catch {
    Write-Error "Email cutover failed: $($_.Exception.GetType().Name). Legacy endpoints and credentials were not printed."
    exit 1
} finally {
    $resendKey=$null; $datadogKey=$null; $signingSecret=$null; $headers=$null; $bytes=$null; $signature=$null; $hooks=$null; $legacy=$null
}
