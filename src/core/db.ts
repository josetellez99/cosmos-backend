/**
 * Data access of Cosmos: Supabase PostgREST, schema `cosmos`, always with the signed-in user's token and the
 * publishable key. RLS (`user_id = auth.uid()` on every table), constraints and triggers protect and validate
 * everything; `id` and `user_id` are filled in by the database.
 */
import { ApiError, failure } from './errors.js'

export const SCHEMA = 'cosmos'

export type Table =
  | 'goals'
  | 'goal_children'
  | 'habits'
  | 'habit_logs'
  | 'systems'
  | 'system_habits'
  | 'projects'
  | 'project_items'
  | 'notes'
  | 'note_links'
  | 'personal_areas'
  | 'personal_items'
  | 'push_subscriptions'

export type DbRequest = {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  table: Table
  /** Query string pairs (select, order, limit, filters…), already in PostgREST form. */
  params?: [string, string][]
  body?: unknown
  /** PostgREST `Prefer` header parts. */
  prefer?: string[]
}

export type DbFailure = { ok: false; status: number; error: { code: string; message: string; details?: unknown; hint?: unknown } }
export type DbSuccess = { ok: true; status: number; data: unknown }
export type DbResult = DbSuccess | DbFailure

/** Bound to the user's token of one API request. */
export type Db = (request: DbRequest) => Promise<DbResult>
export type DbFactory = (accessToken: string) => Db

const TIMEOUT_MS = 25_000

export const createDbFactory =
  ({ supabaseUrl, publishableKey }: { supabaseUrl: string; publishableKey: string }): DbFactory =>
  (accessToken) => {
    const root = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1`
    return async ({ method, table, params, body, prefer }) => {
      const query = new URLSearchParams(params ?? []).toString()
      try {
        const response = await fetch(`${root}/${table}${query ? `?${query}` : ''}`, {
          method,
          headers: {
            apikey: publishableKey,
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json',
            'Accept-Profile': SCHEMA,
            // PostgREST picks the schema of every write (DELETE included, which has no body) from Content-Profile.
            ...(method !== 'GET' ? { 'Content-Profile': SCHEMA } : {}),
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(prefer?.length ? { Prefer: prefer.join(',') } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        const text = await response.text()
        let data: unknown = null
        try {
          data = text ? JSON.parse(text) : null
        } catch {
          data = text
        }
        if (response.ok) return { ok: true, status: response.status, data }
        if (response.status === 401) return { ok: false, status: 401, error: { code: 'unauthorized', message: 'JWT no válido.' } }
        const error = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
        return {
          ok: false,
          status: response.status,
          error: {
            code: typeof error.code === 'string' ? error.code : `http_${response.status}`,
            message: typeof error.message === 'string' ? error.message : `Supabase respondió ${response.status}.`,
            ...(error.details ? { details: error.details } : {}),
            ...(error.hint ? { hint: error.hint } : {}),
          },
        }
      } catch (cause) {
        const timeout = cause instanceof Error && cause.name === 'TimeoutError'
        return {
          ok: false,
          status: 503,
          error: { code: timeout ? 'db_timeout' : 'db_unavailable', message: timeout ? 'Timeout.' : 'No se pudo contactar con la base de datos.' },
        }
      }
    }
  }

export type Row = Record<string, unknown>

/** Data of a successful call; a failed one becomes the `ApiError` the API answers. */
export const run = async (call: Promise<DbResult>): Promise<unknown> => {
  const result = await call
  if (!result.ok) throw failure(result)
  return result.data
}

export const rowsOf = (data: unknown): Row[] => (Array.isArray(data) ? (data as Row[]) : [])

/** Id of the first row of an `insert … returning` answer. */
export const createdId = (data: unknown): string => {
  const id = rowsOf(data)[0]?.id
  if (typeof id !== 'string') throw new ApiError(502, 'La base de datos no devolvió el elemento creado.')
  return id
}

const PAGE = 1000
const MAX_PAGES = 50

/** Every row of a query, paged (PostgREST answers at most 1000 rows per request). The query needs a stable `order`. */
export const selectAll = async (db: Db, table: Table, params: [string, string][]): Promise<Row[]> => {
  const all: Row[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = rowsOf(await run(db({ method: 'GET', table, params: [...params, ['limit', String(PAGE)], ['offset', String(page * PAGE)]] })))
    all.push(...rows)
    if (rows.length < PAGE) break
  }
  return all
}

/** Replaces every row of `table` matching `filter` with `rows`; restores the previous rows if the insert fails. */
export const replaceRows = async (db: Db, table: Table, filter: [string, string][], rows: Row[]): Promise<void> => {
  const previous = rowsOf(await run(db({ method: 'GET', table, params: [['select', '*'], ...filter] })))
  await run(db({ method: 'DELETE', table, params: filter }))
  if (rows.length === 0) return
  const inserted = await db({ method: 'POST', table, body: rows })
  if (inserted.ok) return
  if (previous.length > 0) await db({ method: 'POST', table, body: previous })
  throw failure(inserted)
}
