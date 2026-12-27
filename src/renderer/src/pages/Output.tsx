import { useEffect, useState } from 'react'
import { useApp, PLATFORMS } from '../store'

export default function Output() {
  const { settings, profile, toastMsg, status } = useApp()
  const api = (window as any).mc
  const [platform, setPlatform] = useState('youtube')
  const [server, setServer] = useState(PLATFORMS.youtube.server)
  const [key, setKey] = useState('')
  const [mask, setMask] = useState<string | null>(null)

  useEffect(() => { void api.stream.status().then((s: any) => setMask(s.mask)) }, [])

  const applyPreset = (p: string) => {
    setPlatform(p)
    setServer(PLATFORMS[p].server)
  }

  const saveKey = async () => {
    if (!key.trim()) { toastMsg('Key kosong.'); return }
    const r = await api.stream.setKey(key)
    setMask(r.mask)
    setKey('')
    toastMsg('Stream key tersimpan terenkripsi (OS secure storage).')
  }

  return (
    <>
      <div className="card">
        <h3>Platform</h3>
        <div className="grid2">
          {Object.entries(PLATFORMS).map(([k, v]) => (
            <button key={k} className={platform === k ? 'primary' : ''} onClick={() => applyPreset(k)}>{v.label}</button>
          ))}
        </div>
        <div className="small" style={{ marginTop: 8 }}>{PLATFORMS[platform].note}</div>
        <div className="sectitle" style={{ marginTop: 12 }}>Endpoint</div>
        <input type="text" value={server} onChange={e => setServer(e.target.value)} style={{ width: '100%' }} />
      </div>

      <div className="card">
        <h3>Stream Key</h3>
        <div className="grid2">
          <input type="password" placeholder={mask ? `tersimpan ${mask}` : 'paste stream key'} value={key} onChange={e => setKey(e.target.value)} />
          <button onClick={saveKey}>Simpan aman</button>
        </div>
        <div className="small" style={{ marginTop: 8 }}>
          Key disimpan lewat safeStorage Electron (DPAPI di Windows / Keychain di macOS), tidak pernah ditulis ke settings.json maupun log.
        </div>
      </div>

      <div className="card">
        <h3>Catatan TikTok</h3>
        <div className="small" style={{ lineHeight: 1.65 }}>
          TikTok tidak membuka RTMP publik. Tiga jalur nyata:
          <br />1. LIVE langsung dari app TikTok di HP — pakai mirror ini sebagai preview & kontrol.
          <br />2. TikTok LIVE Studio (desktop, butuh akun eligible) → key-nya masuk ke Custom RTMP.
          <br />3. Share layar scrcpy ke OBS, OBS yang push ke TikTok pihak ketiga.
        </div>
      </div>

      <div className="card">
        <h3>Status Stream</h3>
        <div className="kv"><span className="k">state</span><span>{status.stream}</span></div>
        <div className="kv"><span className="k">reconnects</span><span>{status.reconnects}</span></div>
        {status.message && <div className="small">{status.message}</div>}
        <div className="actions" style={{ marginTop: 10 }}>
          <button className="live" onClick={async () => {
            if (!profile) return
            const r = await api.stream.start(profile, { platform, server, secretRef: 'stream.default', videoBitrateMbps: profile.video.bitrateMbps, preset: 'veryfast', audioBitrateKbps: 160 })
            toastMsg(r.ok ? 'Menyambung ke server…' : r.message)
          }}>Mulai LIVE</button>
          <button onClick={() => api.stream.stop()}>Stop LIVE</button>
        </div>
      </div>
    </>
  )
}
