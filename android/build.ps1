#requires -Version 7.4
param([switch]$Offline)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (!$env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
$tools = "$env:ANDROID_HOME\build-tools\36.0.0"
$keys = "$HOME\.android\wanliyunyan-stock"
$options = @()
if ($Offline) { $options += '--offline' }
& "$PSScriptRoot\gradlew.bat" -p $PSScriptRoot @options assembleRelease
$release = "$PSScriptRoot\build\outputs\apk\release"
$unsigned = "$release\stock-release-unsigned.apk"
$signed = "$PSScriptRoot\build\stock.apk"
try {
    $env:STOCK_SIGN_PASS = [Net.NetworkCredential]::new('', (Import-Clixml "$keys\password.xml")).Password
    & "$tools\apksigner.bat" sign --ks "$keys\release.p12" --ks-pass env:STOCK_SIGN_PASS --v4-signing-enabled false --out $signed $unsigned
} finally {
    Remove-Item Env:STOCK_SIGN_PASS -ErrorAction SilentlyContinue
}
$cert = & "$tools\apksigner.bat" verify --print-certs $signed
if ($cert -notcontains 'Signer #1 certificate SHA-256 digest: a9e6ac5f9a2295d229f840dbfc234a92222c542261eda6c3d89a9ac471a705db') {
    throw '签名与 1.0 版本不一致，已停止发布。'
}
$manifest = & "$tools\aapt.exe" dump badging $signed
if ($manifest -notcontains "sdkVersion:'34'" -or !($manifest -like "package: name='io.github.wanliyunyan.stock' *")) {
    throw '应用包名或最低系统版本不符。'
}
Copy-Item $signed "$PSScriptRoot\stock.apk" -Force
Get-FileHash "$PSScriptRoot\stock.apk"
