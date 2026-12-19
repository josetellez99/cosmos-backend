import type { Hono } from 'hono'
import { z } from 'zod'

import type { AppEnv } from '../core/context.js'
import { run } from '../core/db.js'
import { readBody } from '../core/validate.js'

/** A Web Push endpoint: always https (the push services of the browsers), at most 1000 characters. */
const endpoint = z.url({ protocol: /^https$/ }).max(1000)

const subscriptionSchema = z.object({
  endpoint,
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  user_agent: z.string().max(300).nullish(),
})

/**
 * Browsers where the user accepted task reminders. The jobs Worker (`jobs/`) sends the pushes; here the web only
 * registers or forgets its subscription, with the user's token (RLS `user_id = auth.uid()`).
 */
export const pushRoutes = (app: Hono<AppEnv>) => {
  app.post('/push/subscriptions', async (c) => {
    const body = await readBody(c, subscriptionSchema)
    const row = { endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth, user_agent: body.user_agent ?? null }
    await run(c.get('db')({ method: 'POST', table: 'push_subscriptions', params: [['on_conflict', 'endpoint']], body: row, prefer: ['resolution=merge-duplicates'] }))
    return c.json({ ok: true }, 201)
  })

  app.delete('/push/subscriptions', async (c) => {
    const body = await readBody(c, z.object({ endpoint }))
    await run(c.get('db')({ method: 'DELETE', table: 'push_subscriptions', params: [['endpoint', `eq.${body.endpoint}`]] }))
    return c.json({ ok: true })
  })
}
