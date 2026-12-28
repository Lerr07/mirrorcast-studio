import { useEffect, useRef, useState } from 'react'

export type PreviewState = 'off' | 'starting' | 'playing' | 'error'

interface Props {
  onState?: (s: PreviewState, message?: string) => void
}

/**
 * Renders the phone screen from the fMP4 stream produced in the main process.
 *
 * Why MediaSource and not an <img> or a canvas fed by JPEG: scrcpy emits h264,
 * so the browser can decode it in hardware with zero re-encoding on our side.
 * The same bytes feed the RTMP leg, so what you see is exactly what is being
 * broadcast.
 */
export default function PreviewView({ onState }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const msRef = useRef<MediaSource | null>(null)
  const sbRef = useRef<SourceBuffer | null>(null)
  const queueRef = useRef<ArrayBuffer[]>([])
  const urlRef = useRef<string | null>(null)
  const [status, setStatus] = useState<PreviewState>('off')
  const [message, setMessage] = useState<string>('')
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null)

  // Latency control: if the buffer drifts far ahead of the playhead, drop back
  // to live. Without this a slow decoder accumulates minutes of delay and the
  // preview slowly stops matching what viewers see.
  const LIVE_EDGE_S = 0.35
  const MAX_BEHIND_S = 1.5

  useEffect(() => {
    const api = (window as any).mc
    if (!api?.preview) return

    const setState = (s: PreviewState, msg?: string) => {
      setStatus(s)
      setMessage(msg ?? '')
      onState?.(s, msg)
    }

    const appendNext = () => {
      const sb = sbRef.current
      const ms = msRef.current
      if (!sb || !ms || ms.readyState !== 'open') return
      if (sb.updating) return
      const next = queueRef.current.shift()
      if (!next) return
      try {
        sb.appendBuffer(next)
      } catch (err) {
        // QuotaExceededError means the buffer grew past the browser's limit;
        // trimming to the playhead is the standard recovery.
        if ((err as DOMException).name === 'QuotaExceededError') {
          prune()
          queueRef.current.unshift(next)
          setTimeout(appendNext, 120)
        } else {
          setState('error', `append gagal: ${(err as Error).message}`)
        }
      }
    }

    const prune = () => {
      const v = videoRef.current
      const sb = sbRef.current
      if (!v || !sb || sb.updating) return
      try {
        const keepFrom = Math.max(0, v.currentTime - 1)
        if (sb.buffered.length) {
          const start = sb.buffered.start(0)
          if (keepFrom - start > 4) sb.remove(start, keepFrom)
        }
      } catch { /* remove() on a non-open buffer is not fatal */ }
    }

    const seekToLive = () => {
      const v = videoRef.current
      const sb = sbRef.current
      if (!v || !sb || !sb.buffered.length) return
      const end = sb.buffered.end(sb.buffered.length - 1)
      if (end - v.currentTime > MAX_BEHIND_S) {
        v.currentTime = Math.max(0, end - LIVE_EDGE_S)
      }
    }

    const onInit = (msg: { mime: string; width?: number; height?: number; initSegment: ArrayBuffer }) => {
      // Tear down any previous session before starting a new one.
      cleanup()
      queueRef.current = []
      if (msg.width && msg.height) setDims({ w: msg.width, h: msg.height })

      if (typeof MediaSource === 'undefined') {
        setState('error', 'MediaSource tidak tersedia di Electron ini')
        return
      }
      if (!MediaSource.isTypeSupported(msg.mime)) {
        setState('error', `codec tidak didukung: ${msg.mime}`)
        return
      }

      const ms = new MediaSource()
      msRef.current = ms
      const url = URL.createObjectURL(ms)
      urlRef.current = url
      const v = videoRef.current
      if (!v) return
      v.src = url
      // Autoplay policy: a muted video is allowed to start, but only after data
      // exists. The retry lives in tryPlay()/updateend.
      v.muted = true
      v.setAttribute('muted', '')

      ms.addEventListener('sourceopen', () => {
        try {
          const sb = ms.addSourceBuffer(msg.mime)
          sbRef.current = sb
          sb.mode = 'segments'
          let firstAppend = true
          sb.addEventListener('updateend', () => {
            if (firstAppend) {
              firstAppend = false
              // Play only once real media has been appended. Calling play() right
              // after setting .src rejects with "not supported"/"interrupted",
              // which used to surface as "video tidak bisa diputar otomatis"
              // while the pipeline was actually fine.
              void tryPlay()
            }
            appendNext()
            seekToLive()
          })
          // init segment first, always
          sb.appendBuffer(msg.initSegment)
          setState('playing')
        } catch (err) {
          setState('error', `SourceBuffer gagal dibuat: ${(err as Error).message}`)
        }
      }, { once: true })

      ms.addEventListener('sourceclose', () => setState('off'))
    }

    const tryPlay = async () => {
      const v = videoRef.current
      if (!v) return
      v.muted = true
      v.setAttribute('muted', '')
      try {
        await v.play()
      } catch {
        // Keep the stream alive; 'canplay' fires once more and retries.
        setState('playing', 'menunggu frame pertama…')
      }
    }

    const onData = (chunk: ArrayBuffer) => {
      if (!sbRef.current) return
      queueRef.current.push(chunk)
      // Backpressure: if the decoder falls far behind, drop the backlog instead
      // of growing memory without bound.
      if (queueRef.current.length > 400) queueRef.current = queueRef.current.slice(-60)
      appendNext()
    }

    const onStateEvent = (s: { status: PreviewState; message?: string }) => {
      if (s.status === 'off' || s.status === 'starting') {
        // A pipeline restart invalidates the old MediaSource.
        cleanup()
        queueRef.current = []
      }
      setState(s.status, s.message)
    }

    function cleanup() {
      const v = videoRef.current
      try { sbRef.current?.abort() } catch { /* not open */ }
      sbRef.current = null
      if (msRef.current?.readyState === 'open') {
        try { msRef.current.endOfStream() } catch { /* already closed */ }
      }
      msRef.current = null
      if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null }
      if (v) { try { v.removeAttribute('src'); v.load() } catch { /* ignore */ } }
    }

    const offInit = api.preview.onInit(onInit)
    const offData = api.preview.onData(onData)
    const offState = api.preview.onState(onStateEvent)
    const timer = window.setInterval(prune, 5000)

    return () => {
      offInit(); offData(); offState()
      window.clearInterval(timer)
      cleanup()
    }
  }, [])

  return (
    <div className="preview">
      <video
        ref={videoRef}
        className="previewVideo"
        style={{ display: status === 'playing' && dims ? 'block' : 'none' }}
        muted
        playsInline
        autoPlay
      />
      {status !== 'playing' && (
        <div className="hint">
          {status === 'starting' && 'Menyiapkan preview…'}
          {status === 'off' && 'Tekan Mulai Mirror — preview muncul di panel ini.'}
          {status === 'error' && (
            <>
              <b style={{ color: '#ffb3b3' }}>Preview gagal</b>
              <br />
              {message || 'lihat panel Logs'}
            </>
          )}
        </div>
      )}
      {status === 'playing' && dims && (
        <div className="previewBadge">{dims.w}×{dims.h}</div>
      )}
    </div>
  )
}
