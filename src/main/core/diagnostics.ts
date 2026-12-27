import { existsSync, statSync } from 'node:fs'
import { run } from './proc'

export interface DiagSection {
  title: string
  ok: boolean | null
  body: string
}

async function ps(command: string, adbPath: string): Promise<string> {
  const r = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], 20000)
  return (r.stdout + r.stderr).trim()
}

/** Everything needed to explain "kenapa HP tidak terdeteksi". */
export async function collectDiagnostics(adbPath: string, scrcpyPath: string): Promise<{
  sections: DiagSection[]
  summary: string
}> {
  const sections: DiagSection[] = []
  const isWin = process.platform === 'win32'

  const fileLine = (p: string, label: string) => {
    if (!existsSync(p)) return `${label}: TIDAK ADA di ${p}`
    const st = statSync(p)
    return `${label}: ${p} (${st.size} bytes)`
  }

  sections.push({
    title: 'Environment',
    ok: true,
    body: [
      `platform: ${process.platform} ${process.arch}`,
      `electron: ${process.versions.electron}`,
      `app packaged: ${process.env.MIRRORCAST_PACKAGED ?? 'n/a'}`,
      fileLine(adbPath, 'adb'),
      fileLine(scrcpyPath, 'scrcpy')
    ].join('\n')
  })

  const adbVer = await run(adbPath, ['version'], 15000)
  sections.push({
    title: 'adb version',
    ok: adbVer.code === 0,
    body: adbVer.code === 0
      ? (adbVer.stdout + adbVer.stderr).trim()
      : `GAGAL menjalankan adb (exit ${adbVer.code}).\n${(adbVer.stderr || adbVer.stdout).trim()}\n` +
        'Ini biasanya berarti file adb.exe diblokir antivirus atau path-nya salah.'
  })

  if (adbVer.code === 0) {
    await run(adbPath, ['start-server'], 20000)
    const list = await run(adbPath, ['devices', '-l'], 15000)
    sections.push({
      title: 'adb devices -l',
      ok: /\tdevice\b/.test(list.stdout),
      body: (list.stdout + list.stderr).trim() || '(kosong — tidak ada device yang dikenali adb)'
    })

    const ver = await run(adbPath, ['shell', 'getprop', 'ro.build.version.release'], 8000)
    if (/^\d/.test(ver.stdout.trim())) {
      sections.push({ title: 'Shell test', ok: true, body: `Android ${ver.stdout.trim()} — shell jalan, device benar-benar authorized.` })
    }
  }

  if (isWin) {
    const usb = await ps(
      "Get-PnpDevice -PresentOnly | Where-Object { $_.FriendlyName -match 'ADB|Android|Composite|MTP|Galaxy|Xiaomi|Redmi|Oppo|Vivo|Realme|Pixel|Huawei|Infinix|Tecno' } | " +
      "Select-Object Status,Class,FriendlyName,InstanceId | Format-Table -AutoSize | Out-String -Width 200", adbPath)
    sections.push({
      title: 'Perangkat USB/Android terlihat Windows',
      ok: /OK/.test(usb) || /Android|ADB/i.test(usb),
      body: usb || '(tidak ada perangkat Android terdeteksi Windows)'
    })

    const unknown = await ps(
      "Get-PnpDevice -PresentOnly -Status Error | Select-Object Class,FriendlyName,InstanceId | Format-Table -AutoSize | Out-String -Width 200", adbPath)
    sections.push({
      title: 'Device Manager — entri bermasalah',
      ok: unknown.trim().length === 0,
      body: unknown.trim() || '(tidak ada entri error)'
    })

    const mode = await ps(
      "Get-PnpDevice -PresentOnly | Where-Object { $_.FriendlyName -match 'Android|MTP' } | Select-Object -ExpandProperty FriendlyName", adbPath)
    sections.push({
      title: 'Mode USB HP',
      ok: null,
      body: mode.trim() || '(Windows tidak melihat perangkat MTP/Android sama sekali — cek kabel & mode USB di HP)'
    })
  }

  const summary = buildSummary(sections)
  return { sections, summary }
}

function buildSummary(s: DiagSection[]): string {
  const body = s.map(x => `### ${x.title}\n${x.body}`).join('\n\n')
  const adbVer = s.find(x => x.title === 'adb version')
  if (adbVer && adbVer.ok === false) {
    return 'MASALAH: adb.exe tidak bisa dijalankan. Kemungkinan antivirus memblokir atau path salah.'
  }
  const dev = s.find(x => x.title === 'adb devices -l')
  if (dev) {
    if (/unauthorized/.test(dev.body)) return 'HP terdeteksi tapi BELUM diizinkan — tekan "Izinkan" pada dialog di layar HP.'
    if (/offline/.test(dev.body)) return 'HP terdeteksi tapi adb bilang offline — cabut-colok kabel atau restart adb server.'
    if (/no permissions/.test(dev.body)) return 'Izin sistem ditolak (udev/plugdev).'
    if (dev.ok) return 'adb sudah melihat device dan authorized.'
  }
  const usb = s.find(x => x.title.startsWith('Perangkat USB'))
  if (usb && !usb.ok) return 'HP sama sekali tidak terlihat Windows — hampir pasti kabel charge-only, port USB rusak, atau driver belum terpasang.'
  if (usb && usb.ok) return 'Windows melihat perangkat Android, tapi adb belum — biasanya driver ADB interface belum terpasang atau USB debugging masih mati.'
  return 'Belum ada device yang dikenali adb.'
}
