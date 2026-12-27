import { useApp } from '../store'

/** The "colok HP → muncul izin" flow. One gate at a time, big and unmissable. */
export default function PermissionSheet() {
  const { permission, devices, selected, refresh, toastMsg } = useApp()
  const api = (window as any).mc
  if (!permission || permission.gate === 'none') return null
  const dev = devices.find(d => d.serial === selected)

  const act = async (a: string) => {
    if (a === 'retry') {
      const r = await api.permission.retry()
      await refresh()
      toastMsg(r.ok ? 'adb server di-restart' : `gagal: ${r.message}`)
    } else if (a === 'open-dev-settings') {
      const r = await api.permission.openDevSettings()
      toastMsg(r.message)
    } else if (a === 'wireless-pair') {
      document.dispatchEvent(new CustomEvent('mc:goto', { detail: 'device' }))
    }
  }

  return (
    <div className="overlay">
      <div className="sheet">
        <div className="phone" />
        <h2>{permission.title}</h2>
        <p>{permission.detail}</p>
        {dev && <div className="small mono">serial: {dev.serial} · state: {dev.state}</div>}
        <div className="actions">
          {permission.gate === 'rsa-dialog' && (
            <button className="primary" onClick={() => act('retry')}>Sudah aku izinkan — cek lagi</button>
          )}
          {permission.actions.includes('open-dev-settings') && (
            <button onClick={() => act('open-dev-settings')}>Buka Opsi Pengembang di HP</button>
          )}
          {permission.actions.includes('retry') && permission.gate !== 'rsa-dialog' && (
            <button onClick={() => act('retry')}>Restart adb & coba lagi</button>
          )}
          {permission.actions.includes('wireless-pair') && (
            <button onClick={() => act('wireless-pair')}>Pairing wireless</button>
          )}
        </div>
        <div className="small">
          Jendela ini hilang otomatis begitu HP sudah authorize — tidak perlu klik apa-apa lagi.
        </div>
      </div>
    </div>
  )
}
