import type { Context } from 'hono'

import type { Db } from './db.js'

/** What the auth middleware puts on every API request. */
export type AppEnv = { Variables: { db: Db; now: () => Date; timeZone: string } }
export type Ctx = Context<AppEnv>
