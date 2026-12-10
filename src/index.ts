import { Hono } from 'hono'

import { createApp, notFound } from './create-app.js'
import { depsFromEnv } from './runtime.js'

// Vercel entrypoint (Hono preset). The preset only accepts an entrypoint that imports `hono` itself,
// so the factory's app is mounted on a root here. A mounted app's `notFound` is not inherited, so the root gets it too.
const app = new Hono().notFound(notFound).route('/', createApp(depsFromEnv(process.env)))

export default app
