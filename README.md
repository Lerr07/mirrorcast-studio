# MirrorCast Studio

GUI desktop untuk [scrcpy](https://github.com/Genymobile/scrcpy): colok HP, izinkan, atur FPS/resolusi/bitrate, lalu mirror, rekam, atau langsung live ke YouTube/Twitch/Facebook/custom RTMP.

## Download

Halaman rilis: **https://github.com/Lerr07/mirrorcast-studio/releases**

- **Windows** — `MirrorCast-Studio-0.3.0-win-x64.exe` (installer NSIS, x64). Semua yang dibutuhkan sudah di dalamnya: adb, scrcpy + scrcpy-server, ffmpeg.
- **Linux** — `MirrorCast-Studio-0.3.0-linux-x86_64.AppImage` (chmod +x lalu jalankan).

Kalau HP tidak muncul di tab Device, buka tab **Device** → **Jalankan Diagnosa**. Panel itu memeriksa env, adb, ADB Interface, dan driver Windows, lalu memberi tahu persis di tahap mana rantainya putus.

Installer Windows belum ditandatangani secara komersial, jadi SmartScreen/antivirus bisa memberi peringatan pertama kali ("More info" → "Run anyway"). Itu normal untuk build tanpa sertifikat code signing.

## Cara preview bekerja (0.3.0)

Tidak ada lagi penanaman jendela scrcpy lewat Win32 `SetParent` — jalur itu dibuang di 0.3.0.

Alurnya satu jalur untuk semua OS:

```
scrcpy --record=- --record-format=mkv --audio-codec=aac
        │  matroska (h264 + aac) lewat stdout
        ├──> ffmpeg #1 ──> fMP4 ──> IPC ──> <video> + MediaSource di renderer
        └──> ffmpeg #2 ──> FLV  ──> RTMP (YouTube / Twitch / custom)
```

Kedua ffmpeg membaca stream yang sama, jadi preview dan yang dikirim ke YouTube selalu identik,
dan keduanya `-c:v copy` (scrcpy sudah meng-encode h264) — tidak ada transcode ganda.

Preview digambar renderer lewat MediaSource, bukan oleh OS. Keuntungannya: tidak ada jendela
scrcpy terpisah yang bisa ketutup, tidak perlu `koffi`/`SetParent`/OBS Virtual Camera/xdotool,
dan hasilnya sama di Windows dan Linux.

Kalau butuh menyentuh layar HP, tab **Advanced** → **Jendela kontrol (sentuh HP)** menyalakan
jendela scrcpy biasa. Pipa video tetap jalan, jadi preview dan stream tidak terganggu.

## Kenapa dulu preview hitam

Tiga hal terpisah, semuanya sudah ditutup:

1. `koffi` (native `.node`) tidak ikut ter-bundle di `app.asar`, jadi `koffi.load()` melempar di
   setiap instalasi hasil build — penanaman jendela tidak pernah berjalan.
2. `FindWindowW` mencocokkan judul persis, sedangkan scrcpy/SDL menambahkan akhiran pada judul.
3. `SetParent` menaruh jendela anak di dasar z-order di bawah compositor Chromium → panel hitam.

Yang sekarang dipakai (fMP4 + MediaSource) tidak bergantung pada tiga hal itu.

## Kenapa dulu stream reconnect terus

- `server` kosong dengan platform custom menghasilkan URL `/<key>`. ffmpeg menganggapnya nama file
  lokal, menulis FLV ke disk, lalu keluar dengan exit 0 — reconnect loop tanpa akhir.
- `+nobuffer` pada input matroska membuang semua frame (`Output file is empty`). Sudah dihapus.
- `-max_muxing_queue_size` default 1280 membuat "Too many packets buffered" yang terlihat seperti
  reconnect acak; dinaikkan ke 2048.
- Backoff sekarang dibatasi 8 percobaan dengan jeda 1→2→4→8→16→30 s, dan **tidak** di-reset saat
  pipeline di-rebuild (dulu reset tiap reconnect, jadi jeda tidak pernah naik dan loop selamanya).
- Kegagalan permanen (stream key salah, 401/403, encoder tidak dikenal) berhenti dengan pesan,
  bukan diulang terus. Kegagalan jaringan (Connection refused/reset, broken pipe) tetap di-retry.

## Fitur

- Deteksi HP otomatis (USB & wireless) dengan panduan izin 3 langkah: aktifkan USB Debugging → tekan "Izinkan" pada dialog RSA di HP → siap.
- Notifikasi OS saat HP dicolok, saat menunggu izin, saat izin diterima, dan saat HP dicabut.
- Pengaturan resolusi, FPS, bitrate, codec (H.264/H.265/AV1), sumber audio.
- Mirror, rekam ke file (MP4/MKV), dan live streaming RTMP.
- Stream key disimpan terenkripsi lewat OS secure storage (DPAPI/Keychain), tidak pernah masuk log.
- Auto-reconnect encoder dengan backoff; deteksi gagal permanen (mis. stream key salah).
- Panel log menampilkan perintah scrcpy/ffmpeg yang benar-benar dijalankan, dengan stream key dimask.

## Batasan yang perlu diketahui

- Izin USB debugging tidak bisa di-bypass: itu dialog sistem Android. Aplikasi ini memandu dan otomatis lanjut begitu kamu menekan Izinkan.
- Preview hanya menonton. Untuk input sentuh, nyalakan **Jendela kontrol** di tab Advanced.
- TikTok tidak menyediakan RTMP publik. Gunakan LIVE dari app TikTok, atau TikTok LIVE Studio bila akunmu eligible, lalu masukkan key-nya di tab Custom RTMP.
- Aplikasi yang memblokir screen capture (Netflix, dsb.) akan tampil hitam. Itu batasan Android, bukan bug.
- Rekam ke file dan LIVE tidak dipakai bersamaan: keduanya butuh pipa video yang sama.

## Build dari source

```bash
npm ci
npm run dev          # mode development
npm test             # unit test argumen & parser
MC_E2E=1 npm test    # + uji end-to-end yang menjalankan ffmpeg asli (~10 s)
npm run build        # bundle main/preload/renderer
npx electron-builder --win    # butuh resources/bin/windows terisi
```

Binary yang di-bundle ada di `resources/bin/<os>/` (adb, scrcpy, ffmpeg). Folder itu diisi otomatis oleh workflow CI.

## Lisensi

MIT untuk kode aplikasi ini. scrcpy (Apache-2.0), adb/platform-tools (Apache-2.0), dan ffmpeg (LGPL/GPL sesuai build) tetap milik proyek masing-masing.
