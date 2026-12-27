import { useState } from 'react'
import { useApp } from '../store'
import DiagPanel from '../components/DiagPanel'

export default function Device() {
  const { devices, selected, setSelected, refresh, toastMsg, permission } = useApp()
  const api = (window as any).mc
  const [hostPort, setHostPort] = useState('192.168.1.50:5555')
  const [code, setCode] = useState('')
  const [pairHost, setPairHost] = useState('')

  return (
    <>
      <div className="card">
        <h3>Perangkat</h3>
        <div className="list">
          {devices.length === 0 && <div className="small">Belum ada device. Colok kabel data (mode MTP).</div>}
          {devices.map(d => (
            <div key={d.serial} className={`device ${selected === d.serial ? 'selected' : ''}`} onClick={() => setSelected(d.serial)}>
              <i className={`dot ${d.state === 'ready' ? 'ok' : d.state === 'unauthorized' ? 'warn' : 'err'}`} />
              <div style={{ flex: 1 }}>
                <div className="name">{d.model ?? d.serial}</div>
                <div className="sub">{d.serial} · {d.mode} · {d.state}{d.resolution ? ` · ${d.resolution}` : ''}{d.androidVersion ? ` · Android ${d.androidVersion}` : ''}</div>
              </div>
              {d.mode === 'wireless' && <span className="chip">wifi</span>}
            </div>
          ))}
        </div>
        <div className="actions" style={{ marginTop: 10 }}>
          <button onClick={() => refresh()}>Scan ulang</button>
          <button onClick={async () => { const r = await api.permission.retry(); await refresh(); toastMsg(r.message || 'adb restart') }}>Restart adb</button>
        </div>
        {permission && permission.gate !== 'none' && <div className="small" style={{ marginTop: 8 }}>{permission.detail}</div>}
      </div>

      <DiagPanel />

      <div className="card">
        <h3>Pairing Wireless (Android 11+)</h3>
        <div className="small" style={{ marginBottom: 8 }}>
          Di HP: Opsi Pengembang → Wireless debugging → Pair device with pairing code. Masukkan IP:port + 6 digit.
        </div>
        <div className="grid2">
          <input type="text" placeholder="IP:PORT pairing" value={pairHost} onChange={e => setPairHost(e.target.value)} />
          <input type="text" placeholder="6 digit kode" value={code} onChange={e => setCode(e.target.value)} />
        </div>
        <div className="actions" style={{ marginTop: 8 }}>
          <button className="primary" disabled={!pairHost || code.length < 6} onClick={async () => {
            const r = await api.permission.pair(pairHost, code)
            toastMsg(r.message)
            if (r.ok) { setPairHost(''); setCode('') }
          }}>Pair</button>
        </div>
        <div className="sectitle" style={{ marginTop: 14 }}>Setelah pairing, connect</div>
        <div className="grid2">
          <input type="text" placeholder="IP:PORT adb" value={hostPort} onChange={e => setHostPort(e.target.value)} />
          <button onClick={async () => { const r = await api.permission.connect(hostPort); toastMsg(r.message); await refresh() }}>Connect</button>
        </div>
      </div>
    </>
  )
}
