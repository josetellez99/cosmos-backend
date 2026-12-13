/**
 * Photos of Cosmos: Supabase Storage, private bucket `cosmos-personal`, always with the signed-in user's token.
 * The bucket's policies only let a user touch `<their uid>/…`, so the API never decides ownership itself.
 */
import { ApiError } from './errors.js'

export const BUCKET = 'cosmos-personal'

export type Storage = {
  upload: (path: string, bytes: ArrayBuffer, contentType: string) => Promise<void>
  /** Best effort: a file that is already gone is not an error. */
  remove: (paths: string[]) => Promise<void>
  /** Temporary URLs anyone holding them can read, by path. Paths that cannot be signed are left out. */
  sign: (paths: string[], expiresInSeconds: number) => Promise<Record<string, string>>
}
export type StorageFactory = (accessToken: string) => Storage

const TIMEOUT_MS = 25_000

export const createStorageFactory =
  ({ supabaseUrl, publishableKey }: { supabaseUrl: string; publishableKey: string }): StorageFactory =>
  (accessToken) => {
    const root = `${supabaseUrl.replace(/\/+$/, '')}/storage/v1`
    const headers = { apikey: publishableKey, Authorization: `Bearer ${accessToken}` }
    const call = async (path: string, init: RequestInit): Promise<Response> => {
      try {
        return await fetch(`${root}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) }, signal: AbortSignal.timeout(TIMEOUT_MS) })
      } catch {
        throw new ApiError(503, 'No se pudo contactar con el almacén de fotos.')
      }
    }
    return {
      upload: async (path, bytes, contentType) => {
        const response = await call(`/object/${BUCKET}/${path}`, { method: 'POST', headers: { 'Content-Type': contentType, 'Cache-Control': 'max-age=31536000' }, body: bytes })
        if (response.status === 401) throw new ApiError(401, 'La sesión ya no es válida. Vuelve a iniciar sesión.')
        if (!response.ok) throw new ApiError(response.status === 413 ? 413 : 502, response.status === 413 ? 'La foto pesa demasiado.' : 'No se pudo guardar la foto.')
      },
      remove: async (paths) => {
        if (paths.length === 0) return
        try {
          await call(`/object/${BUCKET}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: paths }) })
        } catch {
          // An orphan file is harmless; the row is what the app shows.
        }
      },
      sign: async (paths, expiresInSeconds) => {
        if (paths.length === 0) return {}
        const response = await call(`/object/sign/${BUCKET}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: expiresInSeconds, paths }) })
        if (!response.ok) return {}
        const rows = (await response.json().catch(() => [])) as { path?: string; signedURL?: string | null }[]
        const urls: Record<string, string> = {}
        for (const row of Array.isArray(rows) ? rows : []) if (row.path && row.signedURL) urls[row.path] = `${root}${row.signedURL}`
        return urls
      },
    }
  }

/** The `sub` of a Supabase access token. It is not verified here: Supabase verifies the token on every call it receives. */
export const userIdOf = (accessToken: string): string | null => {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as { sub?: unknown }
    return typeof payload.sub === 'string' && /^[0-9a-f-]{36}$/i.test(payload.sub) ? payload.sub.toLowerCase() : null
  } catch {
    return null
  }
}
