import type { Context } from 'hono'

import type { Db } from './db.js'
import type { Storage } from './storage.js'

/** What the auth middleware puts on every API request. */
export type AppEnv = { Variables: { db: Db; storage: Storage; token: string; now: () => Date; timeZone: string } }
export type Ctx = Context<AppEnv>
