import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AdmissionCheck } from './rpc.js'

export interface ConnectionSeamLike {
  admit?(request: unknown): unknown
  requestRejection?(request: unknown): unknown
}

export interface WebServerLike {
  getOrigin?(): string
  register(route: {
    kind: 'prefix'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }): () => void
}

export interface WebAppLike {
  getAdvertisedUrl?(): string
}

export interface CordisHostLike {
  get?(name: string): unknown
  effect(execute: () => () => void, label?: string): unknown
  inject(
    deps: string[],
    callback: (scope: CordisHostLike & { webServer?: WebServerLike }) => void,
  ): unknown
  webServer?: WebServerLike
}

export function buildDshAdmission(ctx: CordisHostLike): AdmissionCheck {
  return req => {
    const raw = req.rawNodeRequest ?? req
    let connection: ConnectionSeamLike | undefined
    try {
      connection = ctx.get?.('connection') as ConnectionSeamLike | undefined
    } catch {
      return false
    }
    if (!connection) return false

    if (typeof connection.admit === 'function') {
      try {
        const admission = connection.admit(raw)
        if (typeof admission !== 'object' || admission === null) return false
        if ('rejection' in admission) {
          const rejection = (admission as { rejection?: unknown }).rejection
          return typeof rejection === 'number' ? rejection : false
        }
        return 'peer' in admission
      } catch {
        return false
      }
    }

    if (typeof connection.requestRejection === 'function') {
      try {
        const rejection = connection.requestRejection(raw)
        if (rejection === undefined) return true
        return typeof rejection === 'number' ? rejection : false
      } catch {
        return false
      }
    }

    return false
  }
}

export function resolveDshOrigins(ctx: CordisHostLike): readonly string[] {
  const origins: string[] = []
  const candidates: Array<() => string | undefined> = [
    () => (ctx.get?.('webServer') as WebServerLike | undefined)?.getOrigin?.(),
    () => (ctx.get?.('webApp') as WebAppLike | undefined)?.getAdvertisedUrl?.(),
  ]
  for (const read of candidates) {
    try {
      const value = read()
      if (!value) continue
      const parsed = new URL(value)
      if (!origins.includes(parsed.origin)) origins.push(parsed.origin)
    } catch {
      // ignore unavailable or malformed origin
    }
  }
  return origins
}
