import { createDbFactory } from './core/db.js'
import { missingKeys, parseEnv } from './core/env.js'
import { createStorageFactory } from './core/storage.js'
import type { AppDeps } from './create-app.js'

/** Builds the app's dependencies from the environment. */
export const depsFromEnv = (source: NodeJS.ProcessEnv): AppDeps => {
  const env = parseEnv(source)
  const missing = missingKeys(env)
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = env
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    console.warn(`cosmos-backend: missing ${missing.join(', ')}`)
    return { runtime: null, missing }
  }
  return {
    runtime: {
      db: createDbFactory({ supabaseUrl: SUPABASE_URL, publishableKey: SUPABASE_PUBLISHABLE_KEY }),
      storage: createStorageFactory({ supabaseUrl: SUPABASE_URL, publishableKey: SUPABASE_PUBLISHABLE_KEY }),
      timeZone: env.COSMOS_TIMEZONE,
    },
    missing: [],
  }
}
