import { createServer, type Server } from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, normalize, sep } from 'node:path'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json'
}

export interface StaticServer { origin: string; port: number; close: () => Promise<void> }

/**
 * Serve the built renderer on 127.0.0.1.
 *
 * Why not file:// and not a custom scheme: Chromium's HTMLMediaElement
 * `IsSafeToLoadURL` refuses `blob:` media URLs unless the document origin is a
 * "safe" one, and neither file:// nor a registered custom scheme qualifies —
 * measured as `MEDIA_ELEMENT_ERROR: Media load rejected by URL safety check`
 * while `MediaSource.isTypeSupported()` returned true. `blob:` is the only way to
 * attach a MediaSource without a real network stream, and http://127.0.0.1 is
 * the origin where those blob URLs load.
 *
 * Binds loopback only. Path traversal is rejected, and only the renderer
 * directory is served — nothing above it is reachable.
 */
export function startStaticServer(rootDir: string): Promise<StaticServer> {
  const root = normalize(rootDir)

  const server: Server = createServer((req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const rel = decodeURIComponent(url.pathname)
      // normalize() collapses `..`, then the prefix check makes traversal a 403.
      const target = normalize(join(root, rel === '/' ? '/index.html' : rel))
      if (target !== root && !target.startsWith(root + sep)) {
        res.writeHead(403).end('forbidden')
        return
      }
      let file = target
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
      if (!existsSync(file)) {
        // SPA fallback: unknown path → index.html, but never for asset requests.
        if (extname(file)) { res.writeHead(404).end('not found'); return }
        file = join(root, 'index.html')
        if (!existsSync(file)) { res.writeHead(404).end('not found'); return }
      }
      res.writeHead(200, {
        'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
        'Cache-Control': 'no-store'
      })
      createReadStream(file).pipe(res)
    } catch {
      res.writeHead(500).end('error')
    }
  })

  return new Promise((resolve, reject) => {
    server.on('error', reject)
    // port 0 → OS picks a free port; never collides with anything else.
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') { reject(new Error('no port')); return }
      resolve({
        origin: `http://127.0.0.1:${addr.port}`,
        port: addr.port,
        close: () => new Promise<void>(r => server.close(() => r()))
      })
    })
  })
}
