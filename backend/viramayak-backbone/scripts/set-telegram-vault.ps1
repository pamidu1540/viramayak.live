# SPDX-License-Identifier: MPL-2.0
# Store credentials through the encrypted workspace vault without literal secrets in commands.
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$vaultScript = $env:VIRAMAYAK_VAULT_SCRIPT
if ([string]::IsNullOrWhiteSpace($vaultScript) -or -not (Test-Path -LiteralPath $vaultScript -PathType Leaf)) { throw 'Set VIRAMAYAK_VAULT_SCRIPT to the encrypted workspace vault helper.' }

$secureToken = Read-Host 'Telegram bot token (hidden)' -AsSecureString
$tokenHandle = [IntPtr]::Zero
$telegramToken = $null
try {
    $tokenHandle = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    $telegramToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenHandle).Trim()
    if ($telegramToken.Length -lt 32 -or $telegramToken.Length -gt 256 -or $telegramToken -cnotmatch '^\d+:[A-Za-z0-9_-]+$') {
        throw 'The bot token format is invalid.'
    }
    $telegramChatId = (Read-Host 'Verifier group chat ID (negative number)').Trim()
    if ($telegramChatId -notmatch '^-[1-9]\d{0,18}$') { throw 'Enter a numeric Telegram group chat ID.' }
    & $vaultScript -Action set -Key TELEGRAM_BOT_TOKEN -Value $telegramToken -Description 'Viramayak direct verifier notification bot' -Tags 'viramayak,telegram,beta'
    & $vaultScript -Action set -Key TELEGRAM_CHAT_ID -Value $telegramChatId -Description 'Viramayak verifier group destination' -Tags 'viramayak,telegram,beta'
    Write-Host 'Telegram credentials saved to the encrypted workspace vault. No message was sent.'
} finally {
    $telegramToken = $null
    if ($tokenHandle -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenHandle) }
    $secureToken.Dispose()
}
