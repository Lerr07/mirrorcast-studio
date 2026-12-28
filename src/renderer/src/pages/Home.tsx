import { useEffect, useState } from 'react'
import { useApp, PLATFORMS } from '../store'
import PreviewView from '../components/PreviewView'

const RES = [
  { label: 'Native (no limit)', v: 0 },
  { label: '2560 (1440p)', v: 2560 },
  { label: '1920 (1080p)', v: 1920 },
  { label: '1280 (720p)', v: 1280 },
  { label: '1024', v: 1024 },
  { label: '800', v: 800 }
]

export default function Home() {
  const { profile, patchProfile, status, selected, devices, toastMsg, encoder, settings } = useApp()
  const api = (window as any).mc
  const [preview, setPreview] = useState<{ status: string; message?: string }>({ status: 'off' })
  const dev = devices.find(d => d.serial === selected)
  const ready = dev?.state === 'ready'
  const running = status.scrcpy === 'running'
  const live = status.stream === 'live'
  const reconnecting = status.stream === 'reconnecting'

  if (!profile) return null

  const start = async () => {
    if (!ready) { toastMsg('HP belum siap — selesaikan izin dulu.'); return }
    const r = await api.session.start(profile, selected)
    if (!r?.ok) toastMsg(r?.message ?? 'gagal memulai mirror')
  }

  const goLive = async () => {
    if (!ready) { toastMsg('HP belum siap.'); return }
    // Endpoint comes from the platform preset, never from an empty string:
    // an empty server used to make ffmpeg write the stream key to a local file
    // and exit, which the reconnect loop then retried forever.
    const platform = settings?.stream.platform ?? 'youtube'
    const server = settings?.stream.server || PLATFORMS[platform]?.server || ''
    const r = await api.stream.start({
      platform,
      server,
      secretRef: 'stream.default',
      videoBitrateMbps: profile.video.bitrateMbps,
      preset: 'veryfast',
      audioBitrateKbps: 160
    })
    if (!r.ok) toastMsg(r.message)
    else toastMsg('Menyambung ke server…')
  }

  return (
    <>
      <PreviewView onState={(s, m) => setPreview({ status: s, message: m })} />

      <div className="actions">
        <button className="primary" disabled={!ready || running} onClick={start}>Mulai Mirror</button>
        <button disabled={!running} onClick={() => api.session.stop()}>Stop</button>
        <button className="live" disabled={!ready || live || reconnecting} onClick={goLive}>
          {live ? 'LIVE ●' : reconnecting ? 'Menyambung…' : 'LIVE ▸'}
        </button>
        {live && <button onClick={() => api.stream.stop()}>Stop LIVE</button>}
      </div>

      <div className="card">
        <h3>Kualitas</h3>
        <div className="row">
          <span className="label">Resolusi (sisi terpanjang)</span>
          <select value={profile.video.maxSize}
            onChange={e => patchProfile(p => ({ ...p, video: { ...p.video, maxSize: Number(e.target.value) } }))}>
            {RES.map(r => <option key={r.v} value={r.v}>{r.label}</option>)}
          </select>
        </div>
        <div className="row">
          <span className="label">FPS</span>
          <select value={profile.video.fps}
            onChange={e => patchProfile(p => ({ ...p, video: { ...p.video, fps: Number(e.target.value) } }))}>
            {[15, 24, 30, 60, 90, 120].map(f => <option key={f} value={f}>{f}</option>)}
          </select>
        </div>
        <div className="row">
          <span className="label">Bitrate <b style={{ color: '#dbe4ee' }}>{profile.video.bitrateMbps} Mbps</b></span>
          <input type="range" min={1} max={40} step={1} value={profile.video.bitrateMbps}
            onChange={e => patchProfile(p => ({ ...p, video: { ...p.video, bitrateMbps: Number(e.target.value) } }))} />
        </div>
        <div className="row">
          <span className="label">Codec</span>
          <select value={profile.video.codec}
            onChange={e => patchProfile(p => ({ ...p, video: { ...p.video, codec: e.target.value as any } }))}>
            <option value="h264">H.264 (paling kompatibel)</option>
            <option value="h265">H.265 (kualitas/warna lebih baik)</option>
            <option value="av1">AV1 (perangkat baru)</option>
          </select>
        </div>
        <div className="row">
          <span className="label">Audio</span>
          <select value={profile.audio.source}
            onChange={e => patchProfile(p => ({ ...p, audio: { ...p.audio, source: e.target.value as any } }))}>
            <option value="output">Output HP (Android 11+)</option>
            <option value="playback">Playback (bisa opt-out)</option>
            <option value="mic">Mikrofon HP</option>
            <option value="none">Tanpa audio</option>
          </select>
        </div>
        <div className="small">
          Video di-copy (tanpa re-encode), audio {profile.audio.codec === 'aac' ? 'AAC copy' : 'di-transcode ke AAC'}.
          Encoder cadangan: <b>{encoder.video}</b> — {encoder.note}
        </div>
        {running && (
          <div className="small" style={{ marginTop: 6 }}>
            Ubah resolusi/FPS/bitrate lalu tekan Stop → Mulai Mirror lagi untuk menerapkan.
          </div>
        )}
      </div>

      <div className="card">
        <h3>Status</h3>
        <div className="kv"><span className="k">preview</span><span>{preview.status}{preview.message ? ` — ${preview.message}` : ''}</span></div>
        <div className="kv"><span className="k">mirror</span><span>{status.scrcpy}</span></div>
        <div className="kv"><span className="k">stream</span><span>{status.stream}{status.reconnects ? ` · reconnect ${status.reconnects}` : ''}</span></div>
        {status.message && <div className="small" style={{ marginTop: 4 }}>{status.message}</div>}
      </div>
    </>
  )
}
