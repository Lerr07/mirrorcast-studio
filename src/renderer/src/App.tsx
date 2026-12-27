import { useEffect, useState } from 'react'
import { useApp } from './store'
import Topbar from './components/Topbar'
import PermissionSheet from './components/PermissionSheet'
import Home from './pages/Home'
import Device from './pages/Device'
import Output from './pages/Output'
import Advanced from './pages/Advanced'

type Tab = 'home' | 'device' | 'output' | 'advanced' | 'logs'

const TABS: Array<[Tab, string]> = [
  ['home', 'Dashboard'],
  ['device', 'Device'],
  ['output', 'Output'],
  ['advanced', 'Advanced'],
  ['logs', 'Logs']
]

export default function App() {
  const { init, ready, logs, status, toast } = useApp()
  const [tab, setTab] = useState<Tab>('home')

  useEffect(() => { void init() }, [])
  useEffect(() => {
    const h = (e: Event) => setTab((e as CustomEvent).detail as Tab)
    document.addEventListener('mc:goto', h)
    return () => document.removeEventListener('mc:goto', h)
  }, [])

  if (!ready) return <div style={{ padding: 24 }} className="small">memuat…</div>

  return (
    <div className="app">
      <Topbar />
      <div className="body">
        <div className="main" style={{ position: 'relative' }}>
          <div className="tabs">
            {TABS.map(([k, label]) => (
              <div key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{label}</div>
            ))}
          </div>
          <div className="content">
            {tab === 'home' && <Home />}
            {tab === 'device' && <Device />}
            {tab === 'output' && <Output />}
            {tab === 'advanced' && <Advanced />}
            {tab === 'logs' && (
              <div className="small">Log stream live ada di panel kanan bawah. Gunakan tombol Clear untuk membersihkan.</div>
            )}
          </div>
          <PermissionSheet />
          {toast && (
            <div style={{ position: 'absolute', bottom: 14, left: 14, right: 14, background: '#1c2733', border: '1px solid #2b3a49', borderRadius: 9, padding: '9px 12px', fontSize: 12.5 }}>
              {toast}
            </div>
          )}
        </div>
        <div className="side">
          <div className="card" style={{ margin: 12, marginBottom: 0 }}>
            <h3>Sesi</h3>
            <div className="kv"><span className="k">scrcpy</span><span>{status.scrcpy}{status.scrcpyPid ? ` · pid ${status.scrcpyPid}` : ''}</span></div>
            <div className="kv"><span className="k">stream</span><span>{status.stream}</span></div>
            <div className="kv"><span className="k">reconnect</span><span>{status.reconnects}</span></div>
            {status.message && <div className="small" style={{ marginTop: 6 }}>{status.message}</div>}
          </div>
          <div className="logs">
            {logs.map((l, i) => (
              <div className="logline" key={i}>
                <span className={`src ${l.source}`}>{l.source}</span>
                <span className="txt">{l.line}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
