# SPDX-License-Identifier: MPL-2.0
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$vaultScript = $env:VIRAMAYAK_VAULT_SCRIPT
if ([string]::IsNullOrWhiteSpace($vaultScript) -or -not (Test-Path -LiteralPath $vaultScript -PathType Leaf)) { throw 'Set VIRAMAYAK_VAULT_SCRIPT to the encrypted workspace vault helper.' }
$workspaceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$wranglerPath = if ($env:WRANGLER_PATH) { $env:WRANGLER_PATH } else { Join-Path $workspaceRoot 'backend\viramayak-backbone\node_modules\.bin\wrangler.cmd' }
$receiverUrl = 'https://viramayak-observability.paminduvidusaka.workers.dev/webhooks/resend'
$statePath = Join-Path $PSScriptRoot 'feed-state.json'
$env:WRANGLER_SEND_METRICS = 'false'

function Read-FeedSecret([string]$Name) {
    $secretValue = & $vaultScript -Action get -Key $Name
    if ($LASTEXITCODE -ne 0) { throw "Missing vault entry: $Name" }
    if ([string]::IsNullOrWhiteSpace($secretValue)) { throw "Empty vault entry: $Name" }
    return [string]$secretValue
}

$resendKey = $null
$datadogKey = $null
$analyticsKey = $null
$signingSecret = $null
$secretPayload = $null
try {
    $datadogKey = Read-FeedSecret 'DATADOG_API_KEY'
    $analyticsKey = Read-FeedSecret 'CLOUDFLARE_ANALYTICS_TOKEN'
    $resendKey = Read-FeedSecret 'RESEND_MANAGEMENT_API_KEY'
    $validation = Invoke-RestMethod -Uri 'https://api.us5.datadoghq.com/api/v1/validate' -Headers @{ 'DD-API-KEY' = $datadogKey }
    if (-not $validation.valid) { throw 'Datadog intake key was rejected' }

    $resendHeaders = @{ Authorization = "Bearer $resendKey" }
    $hooks = Invoke-RestMethod -Uri 'https://api.resend.com/webhooks' -Headers $resendHeaders
    $matching = @($hooks.data | Where-Object { $_.endpoint -eq $receiverUrl })
    if ($matching.Count -gt 1) { throw 'Duplicate filtered Resend receivers require review' }
    if ($matching.Count -eq 1) {
        $webhookId = $matching[0].id
        $signingSecret = Read-FeedSecret 'RESEND_WEBHOOK_SECRET'
    } else {
        $body = @{ endpoint = $receiverUrl; events = @('email.sent', 'email.delivered', 'email.delivery_delayed', 'email.bounced', 'email.failed', 'email.complained', 'email.suppressed') } | ConvertTo-Json -Compress
        $created = Invoke-RestMethod -Uri 'https://api.resend.com/webhooks' -Method Post -Headers $resendHeaders -ContentType 'application/json' -Body $body
        $webhookId = $created.id
        $signingSecret = $created.signing_secret
        if (-not $webhookId -or -not $signingSecret) { throw 'Resend did not return the receiver ID and signing secret' }
        & $vaultScript -Action set -Key RESEND_WEBHOOK_SECRET -Value $signingSecret -Description 'Filtered Datadog email delivery receiver Svix secret'
    }
    @{ webhook_id = $webhookId; endpoint = $receiverUrl } | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding utf8

    $secretPayload = @{ DATADOG_API_KEY = $datadogKey; CLOUDFLARE_ANALYTICS_TOKEN = $analyticsKey; RESEND_WEBHOOK_SECRET = $signingSecret } | ConvertTo-Json -Compress
    Push-Location $PSScriptRoot
    try {
        $secretPayload | & $wranglerPath secret bulk
        if ($LASTEXITCODE -ne 0) { throw 'Wrangler could not configure telemetry secrets' }
    } finally { Pop-Location }
    $health = Invoke-RestMethod -Uri 'https://viramayak-observability.paminduvidusaka.workers.dev/health'
    if ($health.status -ne 'ready') { throw 'Telemetry receiver is not ready' }
    Write-Output 'Telemetry secrets configured. Signed Resend receiver ready. Existing webhook preserved pending verification.'
} catch {
    # Avoid dumping HTTP request objects or webhook URLs containing legacy credentials.
    Write-Error "Feed connection failed: $($_.Exception.GetType().Name). Check the last completed step; credentials were not printed."
    exit 1
} finally {
    $resendKey = $null
    $datadogKey = $null
    $analyticsKey = $null
    $signingSecret = $null
    $secretPayload = $null
    $resendHeaders = $null
    $created = $null
}
