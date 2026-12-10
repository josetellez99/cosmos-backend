import { serve } from '@hono/node-server'

import { parseEnv } from './core/env.js'
import { createApp } from './create-app.js'
import { depsFromEnv } from './runtime.js'

const { PORT } = parseEnv(process.env)
serve({ fetch: createApp(depsFromEnv(process.env)).fetch, port: PORT }, ({ port }) => {
  console.log(`cosmos-backend listening on http://localhost:${port}`)
})
