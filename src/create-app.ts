import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import { secureHeaders } from 'hono/secure-headers'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

import type { AppEnv } from './core/context.js'
import type { DbFactory } from './core/db.js'
import { ApiError } from './core/errors.js'
import type { StorageFactory } from './core/storage.js'
import { goalRoutes } from './routes/goals.js'
import { habitRoutes } from './routes/habits.js'
import { noteRoutes } from './routes/notes.js'
import { personalRoutes } from './routes/personal.js'
import { projectRoutes } from './routes/projects.js'
import { pushRoutes } from './routes/push.js'
import { calendarRoutes } from './routes/calendar.js'
import { stateRoutes } from './routes/state.js'
import { systemRoutes } from './routes/systems.js'

export type AppDeps = {
  /** `null` while the configuration is incomplete: /api answers 503 and /health lists what is missing. */
  runtime: { db: DbFactory; storage: StorageFactory; timeZone: string; now?: () => Date } | null
  missing: string[]
}

const BEARER = /^Bearer\s+(\S+)$/i

/** Unknown routes answer the same JSON contract as every other error. Exported so the entrypoint's root app can reuse it. */
export const notFound = (c: Context) => c.json({ error: 'No encontrado.' }, 404)

/**
 *   GET  /health, /api/health        public: is the server configured?
 *   …    /api/*                      the REST API of the app (needs `Authorization: Bearer <Supabase access token>`)
 *
 * The API never verifies the token itself: it forwards it to Supabase, where RLS decides what the user sees and
 * changes. An expired or forged token comes back as 401.
 */
export const createApp = ({ runtime, missing }: AppDeps): Hono<AppEnv> => {
  const app = new Hono<AppEnv>()

  // The web app lives on another origin. Nothing rides on cookies: every call carries its own bearer token.
  app.use('*', cors({ origin: '*', allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'], allowHeaders: ['Authorization', 'Content-Type'], maxAge: 86400 }))
  app.use('*', secureHeaders({ contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }))
  app.use('*', async (c, next) => {
    await next()
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store')
  })

  for (const path of ['/health', '/api/health']) {
    app.get(path, (c) => c.json({ status: 'ok', configured: missing.length === 0, missing }))
  }

  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ error: error.message }, error.status as ContentfulStatusCode)
    console.error('api.error', error instanceof Error ? error.message : error)
    return c.json({ error: 'Error interno del servidor.' }, 500)
  })
  app.notFound(notFound)

  const api = new Hono<AppEnv>()
  api.use('*', async (c, next) => {
    if (!runtime) throw new ApiError(503, `Servidor sin configurar. Falta: ${missing.join(', ')}`)
    const token = c.req.header('Authorization')?.match(BEARER)?.[1]
    if (!token) throw new ApiError(401, 'Falta la sesión. Vuelve a iniciar sesión.')
    c.set('db', runtime.db(token))
    c.set('storage', runtime.storage(token))
    c.set('token', token)
    c.set('now', runtime.now ?? (() => new Date()))
    c.set('timeZone', runtime.timeZone)
    await next()
  })
  stateRoutes(api)
  calendarRoutes(api)
  goalRoutes(api)
  habitRoutes(api)
  systemRoutes(api)
  projectRoutes(api)
  noteRoutes(api)
  personalRoutes(api)
  pushRoutes(api)

  app.route('/api', api)
  return app
}
