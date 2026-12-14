#!/usr/bin/env pwsh
# SPDX-License-Identifier: MPL-2.0
# Phase 3 DR: Backup viramayak-db D1 (remote) to timestamped SQL dump
Set-StrictMode -Version Latest; $ErrorActionPreference = \ Stop\
$BackupDir = Join-Path $PSScriptRoot \..\backups\
$Timestamp = Get-Date -Format \yyyyMMdd_HHmmss\
$OutputFile = Join-Path $BackupDir \viramayak-db-$Timestamp.sql\
if (-not (Test-Path $BackupDir)) { New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null }
Write-Host \[DR Backup] Exporting D1 remote to $OutputFile ...\ -ForegroundColor Yellow
npx wrangler d1 export viramayak-db --remote --output=$OutputFile
if ($LASTEXITCODE -ne 0) { Write-Error \[DR Backup] Export FAILED\; exit 1 }
Write-Host \[DR Backup] Done: $OutputFile\ -ForegroundColor Green
