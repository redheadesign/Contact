# Windows maintainer only. Run from a reviewed, clean checkout.
param([Parameter(Mandatory=$true)][ValidateSet("Init","Sign","SignAll")][string]$Action)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Join-Path $PSScriptRoot '..')
Add-Type -AssemblyName System.Security
$root = Join-Path (Get-Location).Path '.signing'
$key = Join-Path $root 'release.dpapi'
$public = Join-Path (Get-Location).Path 'src-tauri/update.pub'
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
$utf = [Text.UTF8Encoding]::new($false)
if ($Action -eq 'Init') {
    if ((Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath $public)) {
        throw 'A signing identity already exists. Refusing to rotate it.'
    }
    [void][IO.Directory]::CreateDirectory($root)
    $tmp = Join-Path $root ([guid]::NewGuid().ToString() + '.key')
    $pass = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
    try {
        node node_modules/@tauri-apps/cli/tauri.js signer generate --ci -p $pass -w $tmp *> $null
        if ($LASTEXITCODE -ne 0) { throw 'Signing key generation failed.' }
        $info = @{ key=[IO.File]::ReadAllText($tmp).Trim(); password=$pass } | ConvertTo-Json -Compress
        $data = [Security.Cryptography.ProtectedData]::Protect($utf.GetBytes($info),$null,$scope)
        [IO.File]::WriteAllBytes($key,$data)
        $pub = [IO.File]::ReadAllText("$tmp.pub").Trim()
        if ($utf.GetString([Convert]::FromBase64String($pub)) -notmatch '^untrusted comment: .*public key') {
            throw 'Unexpected public key.'
        }
        [IO.File]::WriteAllText($public, $pub + [Environment]::NewLine, $utf)
        Write-Output 'Signing key protected with DPAPI. Only src-tauri/update.pub can be shared.'
    } finally {
        foreach ($file in @($tmp,"$tmp.pub")) {
            if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
        }
    }
    exit 0
}
$info = $utf.GetString([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($key),$null,$scope)) | ConvertFrom-Json
$oldKey = $env:TAURI_SIGNING_PRIVATE_KEY
$oldPass = $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD
try {
    $env:TAURI_SIGNING_PRIVATE_KEY = $info.key
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $info.password
    $mode = if ($Action -eq 'SignAll') { 'sign-all' } else { 'sign' }
    node scripts/release.mjs $mode
    if ($LASTEXITCODE -ne 0) { throw 'Signing failed.' }
} finally {
    $env:TAURI_SIGNING_PRIVATE_KEY = $oldKey
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $oldPass
}
