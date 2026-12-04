import { createHash } from 'crypto'
import { Injectable, type OnApplicationShutdown } from '@nestjs/common'
import * as http2 from 'http2'
import type { SecureClientSessionOptions } from 'http2'

export interface ApnsHttpRequest {
  host: string
  path: string
  headers: Record<string, string>
  body: Record<string, unknown>
  tls?: SecureClientSessionOptions
}

export interface ApnsHttpResponse {
  status: number
  headers: http2.IncomingHttpHeaders
  body?: Record<string, unknown>
}

@Injectable()
export class ApnsHttpClient implements OnApplicationShutdown {
  private readonly sessions = new Map<string, http2.ClientHttp2Session>()

  post(request: ApnsHttpRequest): Promise<ApnsHttpResponse> {
    return new Promise((resolve, reject) => {
      const sessionKey = this.buildSessionKey(request.host, request.tls)
      const client = this.getOrCreateSession(
        sessionKey,
        request.host,
        request.tls,
      )
      const req = client.request({
        ':method': 'POST',
        ':path': request.path,
        ...request.headers,
      })
      const chunks: Buffer[] = []
      let settled = false

      const finishReject = (error: Error) => {
        if (settled) {
          return
        }
        settled = true
        reject(error)
      }

      req.setEncoding('utf8')
      req.on('response', (headers) => {
        req.on('data', (chunk) => {
          chunks.push(Buffer.from(chunk))
        })
        req.on('end', () => {
          if (settled) {
            return
          }
          settled = true
          const rawBody = Buffer.concat(chunks).toString('utf8')
          let parsedBody: Record<string, unknown> | undefined
          if (rawBody) {
            try {
              parsedBody = JSON.parse(rawBody)
            } catch {
              parsedBody = { raw: rawBody }
            }
          }
          resolve({
            status: Number(headers[':status'] || 0),
            headers,
            body: parsedBody,
          })
        })
      })
      req.on('error', (error) => {
        this.evictSession(sessionKey, client)
        finishReject(error)
      })
      req.end(JSON.stringify(request.body))
    })
  }

  onApplicationShutdown() {
    for (const session of this.sessions.values()) {
      try {
        session.close()
      } catch {
        // Ignore shutdown close errors.
      }
    }
    this.sessions.clear()
  }

  private getOrCreateSession(
    sessionKey: string,
    host: string,
    tls?: SecureClientSessionOptions,
  ): http2.ClientHttp2Session {
    const existing = this.sessions.get(sessionKey)
    if (existing && !existing.closed && !existing.destroyed) {
      return existing
    }

    const session = http2.connect(`https://${host}`, tls)
    const cleanup = () => this.evictSession(sessionKey, session)
    session.on('error', cleanup)
    session.on('goaway', cleanup)
    session.on('close', cleanup)

    this.sessions.set(sessionKey, session)
    return session
  }

  private evictSession(sessionKey: string, session: http2.ClientHttp2Session) {
    if (this.sessions.get(sessionKey) === session) {
      this.sessions.delete(sessionKey)
    }
    if (!session.closed && !session.destroyed) {
      try {
        session.close()
      } catch {
        // Ignore close errors.
      }
    }
  }

  private buildSessionKey(host: string, tls?: SecureClientSessionOptions) {
    if (!tls?.cert && !tls?.key) {
      return host
    }
    const hash = createHash('sha256')
    if (tls.cert) {
      hash.update(String(tls.cert))
    }
    if (tls.key) {
      hash.update(String(tls.key))
    }
    return `${host}:${hash.digest('hex').slice(0, 16)}`
  }
}
