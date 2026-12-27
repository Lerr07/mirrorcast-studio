# Downloads the runtime binaries into resources/bin/windows.
# Idempotent: skips anything already present.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$dest = Join-Path $root 'resources\bin\windows'
New-Item -ItemType Directory -Force -Path $dest | Out-Null

$scrcpyVersion = 'v3.3.3'

if (-not (Test-Path (Join-Path $dest 'adb.exe'))) {
  Write-Host 'fetching platform-tools...'
  $tmp = Join-Path $env:TEMP 'pt.zip'
  curl.exe -sSL -o $tmp https://dl.google.com/android/repository/platform-tools-latest-windows.zip
  $ex = Join-Path $env:TEMP 'pt_extract'
  Remove-Item -Recurse -Force $ex -ErrorAction SilentlyContinue
  Expand-Archive $tmp -DestinationPath $ex -Force
  Copy-Item (Join-Path $ex 'platform-tools\adb.exe') $dest -Force
  Copy-Item (Join-Path $ex 'platform-tools\AdbWinApi.dll') $dest -Force
  Copy-Item (Join-Path $ex 'platform-tools\AdbWinUsbApi.dll') $dest -Force
} else { Write-Host 'adb ok' }

if (-not (Test-Path (Join-Path $dest 'scrcpy.exe'))) {
  Write-Host 'fetching scrcpy...'
  $tmp = Join-Path $env:TEMP 'scrcpy.zip'
  curl.exe -sSL -o $tmp "https://github.com/Genymobile/scrcpy/releases/download/$scrcpyVersion/scrcpy-win64-$scrcpyVersion.zip"
  $ex = Join-Path $env:TEMP 'scrcpy_extract'
  Remove-Item -Recurse -Force $ex -ErrorAction SilentlyContinue
  Expand-Archive $tmp -DestinationPath $ex -Force
  $inner = Get-ChildItem $ex -Directory | Select-Object -First 1
  Copy-Item (Join-Path $inner.FullName '*') $dest -Recurse -Force
} else { Write-Host 'scrcpy ok' }

if (-not (Test-Path (Join-Path $dest 'ffmpeg.exe'))) {
  Write-Host 'fetching ffmpeg...'
  $tmp = Join-Path $env:TEMP 'ffmpeg.zip'
  curl.exe -sSL -o $tmp https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip
  $ex = Join-Path $env:TEMP 'ffmpeg_extract'
  Remove-Item -Recurse -Force $ex -ErrorAction SilentlyContinue
  Expand-Archive $tmp -DestinationPath $ex -Force
  $inner = Get-ChildItem $ex -Directory | Select-Object -First 1
  Copy-Item (Join-Path $inner.FullName 'bin\ffmpeg.exe') $dest -Force
} else { Write-Host 'ffmpeg ok' }

Write-Host ''
Write-Host 'contents:'
Get-ChildItem $dest | Select-Object Name, Length | Format-Table -AutoSize
