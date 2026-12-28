import { useEffect, useState } from 'react'
import { useApp, PLATFORMS } from '../store'

export default function Output() {
  const { settings, profile, toastMsg, status, saveSettings } = useApp()
  const api = (window as any).mc
  const [platform, setPlatform] = useState<string>(settings?.stream.platform ?? 'youtube')
  const [server, setServer] = useState<string>(settings?.stream.server || PLATFORMS.youtube.server)
  const [key, setKey] = useState('')
  const [mask, setMask] = useState<string | null>(null)

  useEffect(() => {
    void api.stream.status().then((s: any) => setMask(s.mask))
  }, [])

  // Keep the local form in sync when settings arrive after first render.
  useEffect(() => {
    if (!settings) return
    setPlatform(settings.stream.platform)
    setServer(settings.stream.server || PLATFORMS[settings.stream.platform]?.server || '')
  }, [settings?.stream.platform, settings?.stream.server])

  const applyPreset = (p: string) => {
    setPlatform(p)
    setServer(PLATFORMS[p].server)
    // Persist immediately — the LIVE button reads the server from settings, and
    // the old build never saved it, which is how the empty endpoint happened.
    void saveSettings({ stream: { ...(settings?.stream ?? {} as any), platform: p as any, server: PLATFORMS[p].server } })
  }

  const saveKey = async () => {
    if (!key.trim()) { toastMsg('Key kosong.'); return }
    const r = await api.stream.setKey(key.trim())
    setMask(r.mask)
    setKey('')
    // Persist endpoint too, so the key and the server it belongs to travel together.
    await saveSettings({ stream: { ...(settings?.stream ?? {} as any), platform: platform as any, server, secretRef: 'stream.default' } })
    toastMsg('Stream key tersimpan terenkripsi.')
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
        <div className="small" style={{ marginTop: 8 }}>{PLATFORMS[platform]?.note}</div>
        <div className="sectitle" style={{ marginTop: 12 }}>Endpoint RTMP</div>
        <input
          type="text"
          value={server}
          placeholder="rtmp://a.rtmp.youtube.com/live2"
          onChange={e => setServer(e.target.value)}
          onBlur={() => void saveSettings({ stream: { ...(settings?.stream ?? {} as any), platform: platform as any, server } })}
          style={{ width: '100%' }}
        />
        <div className="small" style={{ marginTop: 6 }}>
          Harus <code>rtmp://</code> atau <code>rtmps://</code>. Aplikasi menolak endpoint kosong, karena ffmpeg
          akan memperlakukannya sebagai nama file lokal.
        </div>
      </div>

      <div className="card">
        <h3>Stream Key</h3>
        <div className="grid2">
          <input type="password" placeholder={mask ? `tersimpan ${mask}` : 'paste stream key'} value={key}
            onChange={e => setKey(e.target.value)} />
          <button onClick={saveKey}>Simpan aman</button>
        </div>
        <div className="small" style={{ marginTop: 8 }}>
          Disimpan lewat safeStorage Electron (DPAPI di Windows), tidak pernah masuk settings.json maupun log.
        </div>
      </div>

      <div className="card">
        <h3>Status Stream</h3>
        <div className="kv"><span className="k">state</span><span>{status.stream}</span></div>
        <div className="kv"><span className="k">reconnects</span><span>{status.reconnects}</span></div>
        {status.message && <div className="small">{status.message}</div>}
        <div className="actions" style={{ marginTop: 10 }}>
          <button className="live" disabled={status.stream === 'live'} onClick={async () => {
            if (!profile) return
            const r = await api.stream.start({
              platform, server, secretRef: 'stream.default',
              videoBitrateMbps: profile.video.bitrateMbps, preset: 'veryfast', audioBitrateKbps: 160
            })
            toastMsg(r.ok ? 'Menyambung ke server…' : r.message)
          }}>Mulai LIVE</button>
          <button onClick={() => api.stream.stop()}>Stop LIVE</button>
        </div>
      </div>

      <div className="card">
        <h3>Catatan platform</h3>
        <div className="small" style={{ lineHeight: 1.7 }}>
          <b>YouTube</b> — key dari YouTube Studio → Go Live. Butuh keyframe tiap 2 s; aplikasi sudah mengaturnya.<br />
          <b>Twitch</b> — Dashboard → Settings → Stream → Primary Stream key.<br />
          <b>Facebook</b> — Live Producer, endpoint memakai <code>rtmps://</code> port 443.<br />
          <b>TikTok</b> — tidak ada RTMP publik. Pakai TikTok LIVE Studio (akun eligible) dan tempel key-nya di Custom RTMP.
        </div>
      </div>
    </>
  )
}
