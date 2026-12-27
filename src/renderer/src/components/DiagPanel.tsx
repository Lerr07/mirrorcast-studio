import { useState } from 'react'
import { useApp } from '../store'

/** "HP nggak muncul" is almost always one of four things. This panel names which. */
export default function DiagPanel() {
  const { diag, diagBusy, adbError } = useApp()
  const [open, setOpen] = useState(false)
  const [local, setLocal] = useState<typeof diag>(null)
  const [busy, setBusy] = useState(false)
  const api = (window as any).mc

  const report = diag ?? local

  const run = async () => {
    setBusy(true)
    try {
      const r = await api.diag.run()
      setLocal(r)
      setOpen(true)
    } finally { setBusy(false) }
  }

  return (
    <div className="card">
      <h3>HP tidak terdeteksi?</h3>
      <div className="small" style={{ marginBottom: 8, lineHeight: 1.6 }}>
        Jalankan diagnosa untuk tahu persis di mana rantainya putus: kabel/mode USB → driver Windows → adb → izin HP.
      </div>
      <div className="actions">
        <button className="primary" disabled={busy || diagBusy} onClick={run}>
          {busy ? 'Memeriksa…' : 'Jalankan Diagnosa'}
        </button>
        <button onClick={() => api.diag.openLogs()}>Buka folder log</button>
        {report && <button onClick={() => setOpen(o => !o)}>{open ? 'Sembunyikan detail' : 'Lihat detail'}</button>}
      </div>

      {adbError && (
        <div className="small" style={{ marginTop: 10, color: '#ffb84d' }}>
          adb error: <span className="mono">{adbError}</span>
        </div>
      )}

      {report && (
        <>
          <div style={{ marginTop: 10, padding: '9px 11px', borderRadius: 8, background: '#1b2530', border: '1px solid #2b3a49', fontSize: 12.5 }}>
            {report.summary}
          </div>
          {open && (
            <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {report.sections.map((s, i) => (
                <div key={i} style={{ border: '1px solid #232d38', borderRadius: 8, padding: '8px 10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <i className={'dot ' + (s.ok === true ? 'ok' : s.ok === false ? 'err' : 'warn')} />
                    <b style={{ fontSize: 12 }}>{s.title}</b>
                  </div>
                  <pre className="mono" style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: '#a9bbcd', fontSize: 11.5 }}>
{s.body}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
