#requires -Version 7.4
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$tools = "$sdk\build-tools\36.0.0"
$jar = "$sdk\platforms\android-36\android.jar"
$keys = "$HOME\.android\wanliyunyan-stock"
$work = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
New-Item -ItemType Directory -Force -Path "$work\classes",$keys | Out-Null
Push-Location $work
try {
    & "$tools\aapt2.exe" compile --dir "$PSScriptRoot\res" -o res.zip
    & "$tools\aapt2.exe" link -I $jar --manifest "$PSScriptRoot\AndroidManifest.xml" -o raw.apk res.zip
    javac -encoding UTF-8 -source 8 -target 8 -bootclasspath "$jar;$tools\core-lambda-stubs.jar" -d classes "$PSScriptRoot\MainActivity.java"
    jar cf code.jar -C classes .
    & "$tools\d8.bat" --min-api 26 --lib $jar --output . code.jar
    & "$tools\aapt.exe" add raw.apk classes.dex
    & "$tools\zipalign.exe" -f 4 raw.apk aligned.apk
    if (!(Test-Path "$keys\password.xml") -and !(Test-Path "$keys\release.p12")) {
        if (Test-Path "$PSScriptRoot\stock.apk") {
            throw '找不到原发布证书，请恢复密钥后再构建，避免生成无法覆盖安装的 APK。'
        }
        $bytes = [Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
        $env:STOCK_SIGN_PASS = [Convert]::ToBase64String($bytes)
        keytool -genkeypair -keystore "$keys\release.p12" -storetype PKCS12 -alias stock -keyalg RSA -keysize 3072 -validity 11000 -dname "CN=Wanliyunyan Stock" -storepass:env STOCK_SIGN_PASS
        ConvertTo-SecureString $env:STOCK_SIGN_PASS -AsPlainText -Force | Export-Clixml "$keys\password.xml"
    }
    $env:STOCK_SIGN_PASS = [Net.NetworkCredential]::new('', (Import-Clixml "$keys\password.xml")).Password
    & "$tools\apksigner.bat" sign --ks "$keys\release.p12" --ks-pass env:STOCK_SIGN_PASS --v4-signing-enabled false --out stock.apk aligned.apk
    & "$tools\apksigner.bat" verify --verbose stock.apk
    Copy-Item stock.apk "$PSScriptRoot\stock.apk" -Force
} finally {
    Remove-Item Env:STOCK_SIGN_PASS -ErrorAction SilentlyContinue
    Pop-Location
}
