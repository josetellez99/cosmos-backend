import type { DbFactory, DbRequest, DbResult } from '../src/core/db.js'
import type { Storage } from '../src/core/storage.js'
import { createApp } from '../src/create-app.js'

export type Call = DbRequest & { token: string }

export const ok = (data: unknown = null): DbResult => ({ ok: true, status: 200, data })
export const fail = (status: number, code: string, message: string): DbResult => ({ ok: false, status, error: { code, message } })

export const NOW = '2026-12-07T10:00:00.000Z'

/** The app with a fake database: every PostgREST request is recorded and answered by `responder`. */
export const harness = (responder: (call: Call) => DbResult | undefined = () => undefined, now: string = NOW) => {
  const calls: Call[] = []
  const db: DbFactory = (token) => async (request) => {
    const call = { ...request, token }
    calls.push(call)
    return responder(call) ?? (request.method === 'GET' ? ok([]) : ok(null))
  }
  const files = { uploaded: [] as { path: string; size: number; contentType: string }[], removed: [] as string[] }
  const storage = (): Storage => ({
    upload: async (path, bytes, contentType) => void files.uploaded.push({ path, size: bytes.byteLength, contentType }),
    remove: async (paths) => void files.removed.push(...paths),
    sign: async (paths) => Object.fromEntries(paths.map((path) => [path, `https://files.test/${path}?token=t`])),
  })
  const app = createApp({ runtime: { db, storage, timeZone: 'Europe/Madrid', now: () => new Date(now) }, missing: [] })
  const send = (method: string, path: string, body?: unknown, token: string | null = 'token-1') =>
    app.request(path, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  return { app, calls, send, files }
}

export const query = (call: Call): Record<string, string> => Object.fromEntries(call.params ?? [])

export const G1 = '11111111-1111-4111-8111-111111111111'
export const G2 = '22222222-2222-4222-8222-222222222222'
export const H1 = '33333333-3333-4333-8333-333333333333'
export const H2 = '44444444-4444-4444-8444-444444444444'
export const S1 = '55555555-5555-4555-8555-555555555555'
export const P1 = '66666666-6666-4666-8666-666666666666'
export const N1 = '77777777-7777-4777-8777-777777777777'
export const N2 = '88888888-8888-4888-8888-888888888888'
export const I1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
export const I2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
export const I3 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
