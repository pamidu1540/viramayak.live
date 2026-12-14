# SPDX-License-Identifier: MPL-2.0
[CmdletBinding()]
param(
    [ValidateSet('homepage', 'backbone', 'ops')][string]$Target = 'homepage',
    [ValidateSet('status', 'build', 'deploy')][string]$Action = 'status',
    [switch]$Remote
)
$ErrorActionPreference = 'Stop'
$workspace = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$roots = @{
    homepage = 'apps/viramayak-website'
    backbone = 'backend/viramayak-backbone'
    ops = 'backend/viramayak-ops'
}
$repo = Join-Path $workspace $roots[$Target]
$receiptDir = Join-Path $repo '.deploy-state'
$wranglerRoot = if ($Target -eq 'homepage') { $workspace } else { $repo }
$wrangler = Join-Path $wranglerRoot 'node_modules/wrangler/bin/wrangler.js'
$previousLogPath = $env:WRANGLER_LOG_PATH
$env:WRANGLER_LOG_PATH = Join-Path $receiptDir 'logs'
$previousNpmPrefix = $env:npm_config_prefix
# Wrangler discovers its native keyring through npm's global prefix. Reuse an
# existing Windows binding when the pinned Node installation has a new prefix.
if ($IsWindows -and !$env:npm_config_prefix -and $env:APPDATA) {
    $userPrefix = Join-Path $env:APPDATA 'npm'
    $nativeBinding = Join-Path $userPrefix 'node_modules/@napi-rs/keyring/index.js'
    if (Test-Path -LiteralPath $nativeBinding) { $env:npm_config_prefix = $userPrefix }
}

function Run([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed (exit $LASTEXITCODE). No successful deployment receipt was recorded." }
}
function Fingerprint([string]$Directory, [switch]$Artifact) {
    if ($Artifact) {
        $files = @(Get-ChildItem -LiteralPath $Directory -Recurse -File | ForEach-Object { [IO.Path]::GetRelativePath($Directory, $_.FullName).Replace('\', '/') })
    } else {
        $files = @(& git -C $Directory ls-files --cached --others --exclude-standard | Sort-Object -Unique | Where-Object {
            $_ -match '^(src/|public/|functions/|scripts/|migrations/|package[^/]*\.json$|pnpm-lock\.yaml$|astro\.config\.|wrangler\.|tsconfig\.)' -and
            (Test-Path -LiteralPath (Join-Path $Directory $_) -PathType Leaf)
        })
        if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect source files.' }
    }
    $lines = foreach ($file in ($files | Sort-Object)) {
        $hash = (Get-FileHash -LiteralPath (Join-Path $Directory $file) -Algorithm SHA256).Hash
        "$file`:$hash"
    }
    # Hash public build configuration without storing its values in receipts.
    if (!$Artifact -and $Target -eq 'homepage') {
        foreach ($envName in @('.env', '.env.local', '.env.production', '.env.production.local')) {
            $envPath = Join-Path $Directory $envName
            if (Test-Path -LiteralPath $envPath) { $lines += "$envName`:" + (Get-FileHash -LiteralPath $envPath -Algorithm SHA256).Hash }
        }
        $lines += @(Get-ChildItem Env:PUBLIC_* | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" })
    }
    [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes(($lines -join "`n")))).ToLowerInvariant()
}
function Save-Receipt([string]$Name, $Value) {
    New-Item -ItemType Directory -Path $receiptDir -Force | Out-Null
    $destination = Join-Path $receiptDir "$Name.json"
    $temporary = "$destination.tmp"
    $Value | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $temporary -Encoding utf8
    Move-Item -LiteralPath $temporary -Destination $destination -Force
}

Push-Location $repo
try {
    if ($Action -eq 'status') {
        $dirty = @(& git status --porcelain)
        $receiptPath = Join-Path $receiptDir 'production.json'
        $currentSource = Fingerprint $repo
        $result = [ordered]@{ target = $Target; gitChanges = $dirty.Count; sourceHash = $currentSource; deployment = 'UNVERIFIED_HISTORY'; remote = 'not queried' }
        if (Test-Path -LiteralPath $receiptPath) {
            $receipt = Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json
            $result.deployment = if ($currentSource -eq $receipt.sourceHash) { 'MATCHES_LAST_RECORDED_DEPLOYMENT' } else { 'SOURCE_CHANGED_SINCE_RECORDED_DEPLOYMENT' }
            $result.deploymentId = $receipt.deploymentId
            $result.deployedAt = $receipt.deployedAt
            if ($Remote) {
                $argsForList = if ($Target -eq 'homepage') { @($wrangler, 'pages', 'deployment', 'list', '--project-name', 'viramayak-live', '--json') } else { @($wrangler, 'deployments', 'list', '--json') }
                $raw = & node @argsForList
                if ($LASTEXITCODE -ne 0) { throw 'Remote deployment inspection failed; local receipt cannot confirm active traffic.' }
                $history = ($raw -join "`n") | ConvertFrom-Json
                if ($Target -eq 'homepage') {
                    $active = @($history | Where-Object Environment -eq 'Production')[0]
                    $result.remote = if ($active.Id -eq $receipt.deploymentId) { 'LATEST_PRODUCTION_HISTORY_MATCHES_RECEIPT' } else { 'LATEST_PRODUCTION_HISTORY_DIFFERS' }
                } else {
                    $active = @($history | Sort-Object created_on -Descending)[0]
                    $versions = @($active.versions)
                    $result.remote = if ($versions.Count -eq 1 -and $versions[0].version_id -eq $receipt.deploymentId -and $versions[0].percentage -eq 100) { 'MATCHES_RECEIPT' } else { 'REMOTE_CHANGED_OR_SPLIT_TRAFFIC' }
                }
            }
        }
        [pscustomobject]$result | ConvertTo-Json
        return
    }

    # Work in the actual checkout so Astro sees its existing local environment.
    # All compilation and configuration checks complete before a remote mutation.
    if ($Target -eq 'ops') { Run 'node' @('scripts/build-ui.cjs') }
    # Running this script does not install dependencies or change lockfiles.
    # Use the activated npm runner to avoid pnpm auto-installing its packageManager version.
    Run 'npm' @('run', 'check')
    $beforeCompile = Fingerprint $repo
    if ($Target -eq 'homepage') {
        Run 'npm' @('run', 'build')
        $artifactPath = Join-Path $repo 'dist'
    } else {
        $artifactPath = Join-Path $receiptDir 'worker'
        Run 'node' @($wrangler, 'deploy', '--dry-run', '--outdir', $artifactPath)
    }
    if ((Fingerprint $repo) -ne $beforeCompile) { throw 'Deployment inputs changed while compiling. Build again before publishing.' }
    $snapshot = [ordered]@{
        schema = 1; target = $Target; sourceHash = (Fingerprint $repo)
        artifactHash = (Fingerprint $artifactPath -Artifact)
        gitRevision = ((& git rev-parse HEAD) -join '').Trim()
        gitChanges = @(& git status --porcelain).Count
        builtAt = [DateTime]::UtcNow.ToString('o')
    }
    Save-Receipt 'build' $snapshot
    if ($Action -eq 'build') { 'Build verified; no deployment performed.'; return }
    if ((Fingerprint $repo) -ne $snapshot.sourceHash) { throw 'Source changed during preparation. Build again.' }
    $message = "local source=$($snapshot.sourceHash) git=$($snapshot.gitRevision) dirty=$($snapshot.gitChanges)"
    $deployArgs = if ($Target -eq 'homepage') {
        @($wrangler, 'pages', 'deploy', 'dist', '--project-name', 'viramayak-live', '--branch', 'main', '--commit-hash', $snapshot.gitRevision, '--commit-dirty=true', '--commit-message', $message)
    } else { @($wrangler, 'deploy', '--keep-vars', '--message', $message) }
    $output = & node @deployArgs 2>&1
    $exitCode = $LASTEXITCODE
    $output | ForEach-Object { Write-Host $_ }
    if ($exitCode -ne 0) { throw 'Deployment failed. The previous successful receipt remains intact.' }
    $text = $output -join "`n"
    if ($Target -eq 'homepage') {
        $urlMatch = [regex]::Match($text, 'https://[a-z0-9]+\.viramayak-live\.pages\.dev')
        if (!$urlMatch.Success) { throw 'Upload returned no deployment URL; remote state needs inspection.' }
        $raw = & node $wrangler pages deployment list --project-name viramayak-live --json
        if ($LASTEXITCODE -ne 0) { throw 'Uploaded, but could not verify the deployment ID. Remote state needs inspection.' }
        $deployment = @(($raw -join "`n" | ConvertFrom-Json) | Where-Object { $_.Deployment -eq $urlMatch.Value -and $_.Environment -eq 'Production' })[0]
        if (!$deployment) { throw 'Uploaded deployment was not listed as production. No success receipt recorded.' }
        $snapshot.deploymentId = $deployment.Id
        $snapshot.url = $deployment.Deployment
    } else {
        $versionMatch = [regex]::Match($text, 'Current Version ID:\s*([a-f0-9-]{36})')
        if (!$versionMatch.Success) { throw 'Deploy returned no Worker version ID; remote state needs inspection.' }
        $snapshot.deploymentId = $versionMatch.Groups[1].Value
    }
    $snapshot.deployedAt = [DateTime]::UtcNow.ToString('o')
    Save-Receipt 'production' $snapshot
    'Deployment recorded. Run status -Remote to compare current source and Cloudflare deployment history.'
} finally {
    $env:WRANGLER_LOG_PATH = $previousLogPath
    $env:npm_config_prefix = $previousNpmPrefix
    Pop-Location
}
