#!/usr/bin/env bash
# Downloads the runtime binaries into resources/bin/linux. Idempotent.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="$root/resources/bin/linux"
mkdir -p "$dest"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

scrcpy_version="v3.3.3"

if [ ! -f "$dest/scrcpy" ]; then
  echo "fetching scrcpy..."
  curl -sSL -o "$tmp/scrcpy.tgz" "https://github.com/Genymobile/scrcpy/releases/download/$scrcpy_version/scrcpy-linux-x86_64-$scrcpy_version.tar.gz"
  mkdir -p "$tmp/scrcpy"
  tar -xzf "$tmp/scrcpy.tgz" -C "$tmp/scrcpy" --strip-components=1
  cp -r "$tmp/scrcpy"/* "$dest"/
fi

if [ ! -f "$dest/adb" ] && command -v adb >/dev/null 2>&1; then
  echo "using system adb"
  cp "$(command -v adb)" "$dest/adb" || true
fi

if [ ! -f "$dest/adb" ]; then
  echo "fetching adb..."
  curl -sSL -o "$tmp/pt.zip" https://dl.google.com/android/repository/platform-tools-latest-linux.zip
  ( cd "$tmp" && unzip -q pt.zip )
  cp "$tmp/platform-tools/adb" "$dest/adb"
fi

if [ ! -f "$dest/ffmpeg" ]; then
  echo "fetching ffmpeg..."
  curl -sSL -o "$tmp/ffmpeg.txz" https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz
  tar -xJf "$tmp/ffmpeg.txz" -C "$tmp"
  cp "$tmp/ffmpeg-master-latest-linux64-gpl/bin/ffmpeg" "$dest/ffmpeg"
  cp "$tmp/ffmpeg-master-latest-linux64-gpl/bin/ffprobe" "$dest/ffprobe" || true
fi

chmod +x "$dest"/*
ls -la "$dest"
