import { useApp } from '../store'

export default function Advanced() {
  const { profile, patchProfile } = useApp()
  if (!profile) return null
  const b = profile.behavior
  const setB = (k: keyof typeof b, v: any) => patchProfile(p => ({ ...p, behavior: { ...p.behavior, [k]: v } }))
  const toggles: Array<[keyof typeof b, string, string]> = [
    ['stayAwake', 'Stay awake', 'Layar HP tidak mati selama mirror'],
    ['turnScreenOff', 'Matikan layar HP', 'Hemat baterai, mirror tetap jalan'],
    ['showTouches', 'Tampilkan sentuhan', 'Indikator titik sentuh di video'],
    ['noControl', 'View only', 'Blokir keyboard/mouse ke HP'],
    ['controlWindow', 'Jendela kontrol (sentuh HP)', 'Tampilkan jendela scrcpy untuk input sentuh; preview & stream tetap jalan'],
    ['alwaysOnTop', 'Selalu di atas', 'Jendela kontrol selalu paling depan'],
    ['fullscreen', 'Fullscreen', 'Jendela kontrol mulai dalam mode layar penuh']
  ]
  return (
    <>
      <div className="card">
        <h3>Perilaku</h3>
        {toggles.map(([k, label, hint]) => (
          <div className="row" key={String(k)}>
            <span className="label">{label} <span className="small">— {hint}</span></span>
            <input type="checkbox" checked={Boolean(b[k])} onChange={e => setB(k, e.target.checked)} />
          </div>
        ))}
        <div className="small" style={{ marginTop: 8 }}>
          Preview di panel Dashboard selalu tampil dari video yang sama dengan yang di-stream.
          Kalau butuh menyentuh layar HP, nyalakan "Jendela kontrol".
        </div>
      </div>

      <div className="card">
        <h3>Pengaturan Ulang</h3>
        <div className="small" style={{ lineHeight: 1.65 }}>
          Perubahan resolusi / FPS / bitrate / codec butuh <b>Stop → Mulai Mirror</b>.
          Perubahan itu mengubah encoder di HP, bukan sekadar pilihan di sisi PC.
          <br />
          Stream berjalan di atas mirror yang sama; menekan LIVE tidak menutup preview.
        </div>
      </div>

      <div className="card">
        <h3>Rekaman</h3>
        <div className="kv"><span className="k">enabled</span><span>{String(profile.record.enabled)}</span></div>
        <div className="kv"><span className="k">path</span><span className="mono">{profile.record.path || '—'}</span></div>
        <div className="kv"><span className="k">format</span><span>{profile.record.format}</span></div>
        <div className="small" style={{ marginTop: 6 }}>
          Merekam ke file memakai recorder scrcpy. Saat stream aktif, pipa video dipakai untuk
          mengirim ke RTMP, jadi tombol LIVE dan rekam-ke-file tidak dipakai bersamaan.
        </div>
      </div>
    </>
  )
}
