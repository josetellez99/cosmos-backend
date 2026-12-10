import { Hono } from 'hono'

import { createApp } from './create-app.js'
import { depsFromEnv } from './runtime.js'

// Vercel entrypoint (Hono preset). The preset only accepts an entrypoint that imports `hono` itself,
// so the factory's app is mounted on a root here.
const app = new Hono().route('/', createApp(depsFromEnv(process.env)))

export default app
