import { useEffect, useState } from 'react'
import { useApp } from '../store'

const RES = [
  { label: 'Native (no limit)', v: 0 },
  { label: '2560 (1440p)', v: 2560 },
  { label: '1920 (1080p)', v: 1920 },
  { label: '1280 (720p)', v: 1280 },
  { label: '1024', v: 1024 },
  { label: '800', v: 800 }
]

export default function Home() {
  const { profile, patchProfile, status, selected, devices, toastMsg, encoder } = useApp()
  const api = (window as any).mc
  const [cmd, setCmd] = useState<string>('')
  const [embed, setEmbed] = useState<{ ok: boolean; message: string } | null>(null)
  const [embedding, setEmbedding] = useState(false)
  const dev = devices.find(d => d.serial === selected)
  const ready = dev?.state === 'ready'
  const running = status.scrcpy === 'running'

  useEffect(() => {
    if (running) void api.session.command().then((a: string[]) => setCmd(a.join(' ')))
  }, [running, profile?.video.fps, profile?.video.maxSize])

  // Attach the scrcpy window into this panel once it exists.
  useEffect(() => {
    if (!running || !profile) { setEmbed(null); return }
    let cancelled = false
    setEmbedding(true)
    void api.preview.attach(`MirrorCast: ${profile.name}`)
      .then((r: { ok: boolean; message: string }) => { if (!cancelled) setEmbed(r) })
      .finally(() => { if (!cancelled) setEmbedding(false) })
    return () => { cancelled = true }
  }, [running, profile?.name])

  if (!profile) return null
  const set = <K extends keyof typeof profile>(k: K, v: (typeof profile)[K]) =>
    patchProfile(p => ({ ...p, [k]: v }))

  const start = async () => {
    if (!ready) { toastMsg('HP belum siap — selesaikan izin dulu.'); return }
    await api.session.start(profile, selected)
  }

  const goLive = async () => {
    if (!ready) { toastMsg('HP belum siap.'); return }
    const r = await api.stream.start(profile, {
      platform: 'youtube', server: '', secretRef: 'stream.default',
      videoBitrateMbps: profile.video.bitrateMbps, preset: 'veryfast', audioBitrateKbps: 160
    })
    if (!r.ok) toastMsg(r.message)
  }

  return (
    <>
      <div className="preview">
        <div className="hint">
          {running
            ? embed?.ok
              ? 'Preview berjalan di panel ini (jendela scrcpy ditanam).'
              : embedding
                ? 'Menanam preview…'
                : embed?.message ?? 'Preview berjalan di jendela scrcpy terpisah.'
            : ready
              ? 'HP siap. Tekan Mulai Mirror untuk membuka jendela scrcpy.'
              : 'Colok HP dengan kabel data, lalu ikuti panduan izin yang muncul.'}
        </div>
        {running && !embed?.ok && (
          <div className="actions">
            <button onClick={() => api.preview.detach().then(() => setEmbed({ ok: false, message: 'preview dilepas ke jendela sendiri' }))}>
              Lepas preview
            </button>
          </div>
        )}
        {running && <div className="small mono">{cmd}</div>}
      </div>

      <div className="card">
        <h3>Kualitas</h3>
        <div className="row">
          <span className="label">Resolusi (sisi terpanjang)</span>
          <select value={profile.video.maxSize}
            onChange={e => patchProfile(p => ({ ...p, video: { ...p.video, maxSize: Number(e.target.value) } }), true)}>
            {RES.map(r => <option key={r.v} value={r.v}>{r.label}</option>)}
          </select>
        </div>
        <div className="row">
          <span className="label">FPS</span>
          <select value={profile.video.fps}
            onChange={e => patchProfile(p => ({ ...p, video: { ...p.video, fps: Number(e.target.value) } }), true)}>
            {[15, 24, 30, 60, 90, 120].map(f => <option key={f} value={f}>{f}</option>)}
          </select>
        </div>
        <div className="row">
          <span className="label">Bitrate <b style={{ color: '#dbe4ee' }}>{profile.video.bitrateMbps} Mbps</b></span>
          <input type="range" min={1} max={40} step={1} value={profile.video.bitrateMbps}
            onChange={e => patchProfile(p => ({ ...p, video: { ...p.video, bitrateMbps: Number(e.target.value) } }), true)} />
        </div>
        <div className="row">
          <span className="label">Codec</span>
          <select value={profile.video.codec}
            onChange={e => patchProfile(p => ({ ...p, video: { ...p.video, codec: e.target.value as any } }), true)}>
            <option value="h264">H.264 (paling kompatibel)</option>
            <option value="h265">H.265 (kualitas/warna lebih baik)</option>
            <option value="av1">AV1 (perangkat baru)</option>
          </select>
        </div>
        <div className="row">
          <span className="label">Audio</span>
          <select value={profile.audio.source}
            onChange={e => patchProfile(p => ({ ...p, audio: { ...p.audio, source: e.target.value as any } }), true)}>
            <option value="output">Output HP (Android 11+)</option>
            <option value="playback">Playback (bisa opt-out)</option>
            <option value="mic">Mikrofon HP</option>
            <option value="none">Tanpa audio</option>
          </select>
        </div>
        <div className="small">Encoder stream: <b>{encoder.video}</b> — {encoder.note}</div>
      </div>

      <div className="actions">
        <button className="primary" disabled={!ready} onClick={start}>Mulai Mirror</button>
        <button disabled={!running} onClick={() => api.session.stop()}>Stop</button>
        <button disabled={!ready} onClick={async () => {
          const path = await api.record.pick()
          if (!path) return
          const fmt = path.endsWith('.mp4') ? 'mp4' : 'mkv'
          patchProfile(p => ({ ...p, record: { enabled: true, path, format: fmt } }))
          await api.session.start({ ...profile, record: { enabled: true, path, format: fmt } }, selected)
          toastMsg(`Merekam ke ${path}`)
        }}>Rekam ke File</button>
        <button className="live" disabled={!ready} onClick={goLive}>LIVE ▸</button>
      </div>
    </>
  )
}
