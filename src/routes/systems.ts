import type { Hono } from 'hono'
import { z } from 'zod'

import type { AppEnv } from '../core/context.js'
import { deleteById, patchById } from '../core/crud.js'
import { createdId, replaceRows, run, type Row } from '../core/db.js'
import { failure } from '../core/errors.js'
import { idParam, pickColumns, readBody, uuid } from '../core/validate.js'

const systemSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().nullish(),
  emoji: z.string().nullish(),
  habits: z.array(z.object({ habit_id: uuid, weight: z.number().min(0).max(100) })).optional(),
})

const NOT_FOUND = 'No existe ese sistema.'

const habitRows = (systemId: string, habits: NonNullable<z.infer<typeof systemSchema>['habits']>): Row[] =>
  habits.map((habit, position) => ({ system_id: systemId, habit_id: habit.habit_id, weight: habit.weight, position }))

/** `emoji` cannot be null: sending null keeps the default. */
const systemRow = (body: Partial<z.infer<typeof systemSchema>>): Row => pickColumns(body, ['name', 'description', 'emoji'], ['emoji'])

export const systemRoutes = (app: Hono<AppEnv>) => {
  app.post('/systems', async (c) => {
    const body = await readBody(c, systemSchema)
    const db = c.get('db')
    const id = createdId(await run(db({ method: 'POST', table: 'systems', body: systemRow(body), prefer: ['return=representation'] })))
    if (body.habits?.length) {
      const inserted = await db({ method: 'POST', table: 'system_habits', body: habitRows(id, body.habits) })
      if (!inserted.ok) {
        await db({ method: 'DELETE', table: 'systems', params: [['id', `eq.${id}`]] })
        throw failure(inserted)
      }
    }
    return c.json({ id }, 201)
  })

  app.put('/systems/:id', async (c) => {
    const id = idParam(c)
    const body = await readBody(c, systemSchema.partial())
    const db = c.get('db')
    const row = systemRow(body)
    await patchById(db, 'systems', id, Object.keys(row).length > 0 ? row : { updated_at: c.get('now')().toISOString() }, NOT_FOUND)
    if (body.habits) await replaceRows(db, 'system_habits', [['system_id', `eq.${id}`]], habitRows(id, body.habits))
    return c.json({ id })
  })

  // The habits are not deleted: only their rows in `system_habits` cascade.
  app.delete('/systems/:id', async (c) => {
    await deleteById(c.get('db'), 'systems', idParam(c), NOT_FOUND)
    return c.json({ ok: true })
  })
}
