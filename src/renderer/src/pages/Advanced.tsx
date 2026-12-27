import { useApp } from '../store'

export default function Advanced() {
  const { profile, patchProfile, v4l2, dshow } = useApp()
  if (!profile) return null
  const b = profile.behavior
  const setB = (k: keyof typeof b, v: any) => patchProfile(p => ({ ...p, behavior: { ...p.behavior, [k]: v } }), true)
  const toggles: Array<[keyof typeof b, string, string]> = [
    ['stayAwake', 'Stay awake', 'Layar HP tidak mati selama mirror'],
    ['turnScreenOff', 'Matikan layar HP', 'Hemat baterai, mirror tetap jalan'],
    ['showTouches', 'Tampilkan sentuhan', 'Indikator titik sentuh di video'],
    ['noControl', 'View only', 'Blokir keyboard/mouse ke HP'],
    ['alwaysOnTop', 'Selalu di atas', 'Jendela scrcpy selalu paling depan'],
    ['fullscreen', 'Fullscreen', 'Mulai dalam mode layar penuh'],
    ['noPlayback', 'Tanpa jendela preview', 'Pakai kalau hanya butuh stream/rekam']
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
      </div>

      <div className="card">
        <h3>Sink Video (untuk streaming)</h3>
        {v4l2.length > 0 && (
          <div className="row">
            <span className="label">v4l2 loopback (Linux)</span>
            <select value={b.v4l2Sink ?? ''} onChange={e => setB('v4l2Sink', e.target.value || null)}>
              <option value="">— tidak dipakai —</option>
              {v4l2.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        )}
        {dshow.length > 0 && (
          <div className="small" style={{ marginTop: 6 }}>
            dshow terdeteksi: {dshow.slice(0, 8).join(', ')}
          </div>
        )}
        {v4l2.length === 0 && dshow.length === 0 && (
          <div className="small">
            Linux: install v4l2loopback lalu `sudo modprobe v4l2loopback`. Windows: pasang OBS dan aktifkan Virtual Camera.
          </div>
        )}
      </div>

      <div className="card">
        <h3>Rekaman</h3>
        <div className="kv"><span className="k">enabled</span><span>{String(profile.record.enabled)}</span></div>
        <div className="kv"><span className="k">path</span><span className="mono">{profile.record.path || '—'}</span></div>
        <div className="kv"><span className="k">format</span><span>{profile.record.format}</span></div>
      </div>
    </>
  )
}
