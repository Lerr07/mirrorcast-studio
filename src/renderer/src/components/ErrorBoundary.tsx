import React from 'react'

interface State { error: Error | null }

/** A broken saved profile must never leave the user staring at a blank window. */
export default class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const msg = `${error.message}\n${(error.stack ?? '').split('\n').slice(0, 4).join('\n')}`
    void (window as any).mc?.log?.('error', msg)
    void (window as any).mc?.log?.('error', `component stack: ${info.componentStack}`)
  }

  private reset = (): void => {
    try {
      localStorage.removeItem('mc.profile.v1')
    } catch { /* ignore */ }
    location.reload()
  }

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div style={{ padding: 24, color: '#dbe4ee', fontFamily: 'ui-sans-serif,system-ui' }}>
        <h2 style={{ margin: '0 0 8px' }}>Ada error di antarmuka</h2>
        <p style={{ color: '#9fb0c2' }}>
          Biasanya karena profil tersimpan dari versi lama. Tekan tombol di bawah untuk memuat ulang dengan profil default.
        </p>
        <pre style={{
          background: '#0a0e12', border: '1px solid #232d38', borderRadius: 8,
          padding: 12, fontSize: 11.5, overflow: 'auto', maxHeight: 260, color: '#ffb3b3'
        }}>
{this.state.error.message}
{this.state.error.stack}
        </pre>
        <button
          onClick={this.reset}
          style={{ marginTop: 12, background: '#3ddc84', color: '#07280f', border: 'none', padding: '8px 14px', borderRadius: 8, fontWeight: 650, cursor: 'pointer' }}
        >
          Reset profil & muat ulang
        </button>
      </div>
    )
  }
}
