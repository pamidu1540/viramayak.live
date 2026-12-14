# SPDX-License-Identifier: MPL-2.0
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$vaultScript = $env:VIRAMAYAK_VAULT_SCRIPT
if ([string]::IsNullOrWhiteSpace($vaultScript) -or -not (Test-Path -LiteralPath $vaultScript -PathType Leaf)) { throw 'Set VIRAMAYAK_VAULT_SCRIPT to the encrypted workspace vault helper.' }
$receiverBase = 'https://viramayak-observability.paminduvidusaka.workers.dev'
$previousDatadog = $env:DATADOG_API_KEY
$previousAnalytics = $env:CLOUDFLARE_ANALYTICS_TOKEN
try {
    $env:DATADOG_API_KEY = & $vaultScript -Action get -Key DATADOG_API_KEY
    $env:CLOUDFLARE_ANALYTICS_TOKEN = & $vaultScript -Action get -Key CLOUDFLARE_ANALYTICS_TOKEN
    Push-Location $PSScriptRoot
    try {
        @'
import { readFile } from 'node:fs/promises';
import { collectCloudflareMetrics } from './src/index.mjs';
const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
await collectCloudflareMetrics({...config.vars, DATADOG_API_KEY:process.env.DATADOG_API_KEY, CLOUDFLARE_ANALYTICS_TOKEN:process.env.CLOUDFLARE_ANALYTICS_TOKEN});
'@ | node --input-type=module
        if ($LASTEXITCODE -ne 0) { throw 'Real Cloudflare aggregate export failed' }
    } finally { Pop-Location }

    # A diagnostic log proves intake without fabricating an email or order event.
    $diagnostic = @(@{ message='telemetry_feed_check'; event='telemetry_feed_check'; service='viramayak-observability'; ddsource='cloudflare'; ddtags='env:production'; status='info' }) | ConvertTo-Json -AsArray -Compress
    $intake = Invoke-WebRequest -Uri 'https://http-intake.logs.us5.datadoghq.com/api/v2/logs' -Method Post -Headers @{'DD-API-KEY'=$env:DATADOG_API_KEY} -ContentType 'application/json' -Body $diagnostic
    Write-Output "Datadog diagnostic log accepted: HTTP $($intake.StatusCode)"

    $signingSecret = & $vaultScript -Action get -Key RESEND_WEBHOOK_SECRET
    $rawBody = '{"type":"contact.updated"}'
    $messageId = 'msg_telemetry_validation'
    $timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds().ToString()
    $secretBytes = [Convert]::FromBase64String(($signingSecret -replace '^whsec_', ''))
    $signature = [Convert]::ToBase64String([Security.Cryptography.HMACSHA256]::HashData($secretBytes, [Text.Encoding]::UTF8.GetBytes("$messageId.$timestamp.$rawBody")))
    $signed = Invoke-WebRequest -Uri "$receiverBase/webhooks/resend" -Method Post -ContentType 'application/json' -Body $rawBody -Headers @{'svix-id'=$messageId;'svix-timestamp'=$timestamp;'svix-signature'="v1,$signature"} -SkipHttpErrorCheck
    if ($signed.StatusCode -ne 204) { throw 'Signed Resend receiver check failed' }
    $unsigned = Invoke-WebRequest -Uri "$receiverBase/webhooks/resend" -Method Post -ContentType 'application/json' -Body $rawBody -SkipHttpErrorCheck
    if ($unsigned.StatusCode -ne 401) { throw 'Unsigned Resend event was not rejected' }
    Write-Output 'Receiver verification: signed payload accepted (204), unsigned payload rejected (401). No email or order was created.'
} finally {
    $env:DATADOG_API_KEY = $previousDatadog
    $env:CLOUDFLARE_ANALYTICS_TOKEN = $previousAnalytics
    $signingSecret = $null
    $secretBytes = $null
    $signature = $null
}
