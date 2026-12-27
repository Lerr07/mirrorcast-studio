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
    const raw = await ps(
      "Get-PnpDevice -PresentOnly | Select-Object Status,Class,FriendlyName,InstanceId | ConvertTo-Json -Compress", adbPath)
    const all = parsePnpJson(raw)
    const phones = all.filter(isPhone)
    const adbIfaces = all.filter(isAdbInterface)

    sections.push({
      title: 'Perangkat Android terlihat Windows',
      ok: phones.length > 0,
      body: phones.length
        ? phones.map(d => `${d.Status.padEnd(6)} ${d.FriendlyName}\n       ${d.InstanceId}`).join('\n')
        : '(Windows tidak melihat perangkat Android sama sekali)'
    })

    sections.push({
      title: 'ADB Interface',
      ok: adbIfaces.length > 0,
      body: adbIfaces.length
        ? adbIfaces.map(d => `${d.Status.padEnd(6)} ${d.FriendlyName}\n       ${d.InstanceId}`).join('\n')
        : '(tidak ada ADB Interface — USB debugging di HP masih mati)'
    })

    const broken = all.filter(d => d.Status && d.Status !== 'OK' && isPhone(d))
    sections.push({
      title: 'Entri bermasalah (driver)',
      ok: broken.length === 0,
      body: broken.length
        ? broken.map(d => `${d.Status} ${d.FriendlyName}\n       ${d.InstanceId}`).join('\n')
        : '(tidak ada entri driver bermasalah untuk perangkat Android)'
    })

    const mtp = all.filter(d => /MTP|Portable Device|Android.*(Composite|Device)$/i.test(d.FriendlyName))
    sections.push({
      title: 'Mode USB HP',
      ok: mtp.length > 0 ? true : null,
      body: mtp.length
        ? mtp.map(d => d.FriendlyName).join('\n')
        : '(tidak terdeteksi sebagai MTP/portable device)'
    })
  }

  const summary = summarize(sections)
  return { sections, summary }
}

export function summarize(s: DiagSection[]): string {
  const adbVer = s.find(x => x.title === 'adb version')
  if (adbVer && adbVer.ok === false) {
    return 'MASALAH: adb.exe tidak bisa dijalankan — antivirus kemungkinan memblokir, atau path salah.'
  }
  const dev = s.find(x => x.title === 'adb devices -l')
  if (dev) {
    if (/unauthorized/.test(dev.body)) return 'HP terdeteksi tapi BELUM diizinkan — tekan "Izinkan" pada dialog di layar HP, centang "Always allow".'
    if (/offline/.test(dev.body)) return 'HP terdeteksi tapi adb bilang offline — cabut-colok kabel, atau tekan Restart adb.'
    if (/no permissions/.test(dev.body)) return 'Izin sistem ditolak (udev/plugdev).'
    // adb is the authority: if it lists the device as `device`, everything below
    // (ADB Interface rows, MTP naming) is noise and must not override this.
    if (/\tdevice\b/.test(dev.body) || dev.ok) {
      return 'adb sudah melihat HP dan sudah authorized. Siap mirror — kalau kartu perangkat masih kosong, tekan Scan ulang.'
    }
  }
  const phones = s.find(x => x.title === 'Perangkat Android terlihat Windows')
  const adbIf = s.find(x => x.title === 'ADB Interface')
  const broken = s.find(x => x.title.startsWith('Entri bermasalah'))

  if (phones && !phones.ok) {
    return 'HP sama sekali tidak terlihat Windows. Hampir pasti kabel charge-only, port USB bermasalah, atau HP terkunci saat dicolok.'
  }
  if (broken && broken.ok === false) {
    return 'Driver Android bermasalah (ada entri error di Device Manager). Update driver lewat folder resources\\bin\\windows di instalasi MirrorCast.'
  }
  if (phones?.ok && adbIf && !adbIf.ok) {
    return 'HP terlihat Windows, tapi ADB Interface tidak muncul → USB Debugging di HP masih MATI. ' +
      'Nyalakan: Pengaturan → Tentang HP → ketuk Nomor Build 7x → Opsi Pengembang → USB Debugging. Lalu cabut-colok kabel.'
  }
  if (phones?.ok && adbIf?.ok) {
    return 'ADB Interface aktif dan USB debugging nyala, tapi adb belum mendeteksi HP. Coba tekan Restart adb, lalu cek dialog izin di layar HP.'
  }
  return 'Belum ada device yang dikenali adb.'
}

interface PnpDevice { Status: string; Class: string; FriendlyName: string; InstanceId: string }

function parsePnpJson(raw: string): PnpDevice[] {
  try {
    const parsed = JSON.parse(raw)
    const arr = Array.isArray(parsed) ? parsed : [parsed]
    return arr.filter(Boolean).map((d: any) => ({
      Status: String(d.Status ?? ''),
      Class: String(d.Class ?? ''),
      FriendlyName: String(d.FriendlyName ?? d.Name ?? ''),
      InstanceId: String(d.InstanceId ?? '')
    }))
  } catch { return [] }
}

/** USB vendor IDs of phone makers. Matching on VID beats matching on the
 *  marketing name (Samsung names its device "SAMSUNG Mobile USB Composite Device",
 *  not "Android" or "MTP"). */
const PHONE_VIDS = new Set([
  '04E8', '18D1', '2717', '2A70', '22D9', '2D95', '12D1', '0FCE', '1004',
  '22B8', '0BB4', '0B05', '0421', '1D45', '1EBF', '29A9', '201E', '0E8D'
])

function vidOf(instanceId: string): string | null {
  const m = /VID_([0-9A-Fa-f]{4})/.exec(instanceId)
  return m ? m[1].toUpperCase() : null
}

function isPhone(d: PnpDevice): boolean {
  const vid = vidOf(d.InstanceId)
  if (vid && PHONE_VIDS.has(vid)) return true
  return /android|adb|galaxy|sm-\w|pixel|xiaomi|redmi|poco|oppo|vivo|realme|oneplus|huawei|honor|infinix|tecno|nokia|motorola|sony xperia|asus zenfone|portable device|mtp/i
    .test(d.FriendlyName)
}

function isAdbInterface(d: PnpDevice): boolean {
  if (/AndroidUsbDeviceClass/i.test(d.Class)) return true
  return /\badb\b|android adb interface|adb interface|android composite adb/i.test(d.FriendlyName)
}
