# Bundled binaries

Folder ini diisi otomatis oleh GitHub Actions (`.github/workflows/build.yml`):

- `windows/` — adb.exe, AdbWinApi.dll, AdbWinUsbApi.dll, scrcpy.exe + scrcpy-server, ffmpeg.exe
- `linux/` — scrcpy, scrcpy-server, adb, ffmpeg
- `macos/` — (belum dipakai)

Isi folder ini tidak masuk repo supaya repo tetap ringan. Untuk development lokal:

```bash
mkdir -p resources/bin/linux
curl -sSL -o /tmp/scrcpy.tgz https://github.com/Genymobile/scrcpy/releases/download/v3.3.3/scrcpy-linux-x86_64-v3.3.3.tar.gz
tar -xzf /tmp/scrcpy.tgz -C resources/bin/linux --strip-components=1
```

Kalau binary tidak ada, aplikasi jatuh ke `adb`/`scrcpy`/`ffmpeg` dari PATH.
