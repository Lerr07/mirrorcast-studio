import { useApp } from '../store'

export default function Topbar() {
  const { devices, selected, status, permission } = useApp()
  const dev = devices.find(d => d.serial === selected)
  const devDot = !dev ? 'err' : dev.state === 'ready' ? 'ok' : dev.state === 'unauthorized' ? 'warn' : 'err'
  const streamLive = status.stream === 'live'
  return (
    <div className="topbar">
      <div className="brand">Mirror<span>Cast</span> Studio</div>
      <span className="pill">
        <i className={`dot ${devDot}`} />
        {dev ? `${dev.model ?? dev.serial} · ${dev.mode}` : 'tidak ada device'}
      </span>
      {dev?.state === 'unauthorized' && <span className="chip warn">menunggu izin di HP</span>}
      <div className="spacer" />
      {status.scrcpy === 'running' && <span className="pill"><i className="dot ok" />mirror jalan</span>}
      {streamLive && <span className="pill"><i className="dot live" />LIVE</span>}
      {status.stream === 'reconnecting' && <span className="pill"><i className="dot warn" />reconnect…</span>}
      {permission && permission.gate !== 'none' && <span className="chip warn">{permission.title}</span>}
    </div>
  )
}
