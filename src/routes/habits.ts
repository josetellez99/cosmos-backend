import type { Hono } from 'hono'
import { z } from 'zod'

import type { AppEnv } from '../core/context.js'
import { assertExists, deleteById, patchById } from '../core/crud.js'
import { createdId, run, type Row } from '../core/db.js'
import { idParam, isoDate, pickColumns, readBody } from '../core/validate.js'

const habitSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().nullish(),
  icon: z.string().nullish(),
  schedule_type: z.enum(['weekdays', 'monthdays', 'interval', 'frequency']),
  weekdays: z.array(z.number().int().min(1).max(7)).optional(),
  month_days: z.array(z.number().int().min(1).max(31)).optional(),
  interval_days: z.number().int().min(1).nullish(),
  freq_times: z.number().int().min(1).nullish(),
  freq_period_days: z.number().int().min(1).nullish(),
  start_date: isoDate.optional(),
  end_date: isoDate.nullish(),
})
const logSchema = z.object({ date: isoDate, done: z.boolean() })

const COLUMNS = ['name', 'description', 'icon', 'schedule_type', 'weekdays', 'month_days', 'interval_days', 'freq_times', 'freq_period_days', 'start_date', 'end_date'] as const
/** `icon` and `start_date` cannot be null: sending null keeps the default. */
const habitRow = (body: Partial<z.infer<typeof habitSchema>>): Row => pickColumns(body, COLUMNS, ['icon', 'start_date'])

const NOT_FOUND = 'No existe ese hábito.'

export const habitRoutes = (app: Hono<AppEnv>) => {
  app.post('/habits', async (c) => {
    const body = await readBody(c, habitSchema)
    const id = createdId(await run(c.get('db')({ method: 'POST', table: 'habits', body: habitRow(body), prefer: ['return=representation'] })))
    return c.json({ id }, 201)
  })

  app.put('/habits/:id', async (c) => {
    const id = idParam(c)
    const row = habitRow(await readBody(c, habitSchema.partial()))
    await patchById(c.get('db'), 'habits', id, Object.keys(row).length > 0 ? row : { updated_at: c.get('now')().toISOString() }, NOT_FOUND)
    return c.json({ id })
  })

  app.delete('/habits/:id', async (c) => {
    await deleteById(c.get('db'), 'habits', idParam(c), NOT_FOUND)
    return c.json({ ok: true })
  })

  // Marks (or unmarks) a day. Marking twice is harmless: the unique (habit, day) pair is ignored on conflict.
  app.post('/habits/:id/log', async (c) => {
    const id = idParam(c)
    const { date, done } = await readBody(c, logSchema)
    const db = c.get('db')
    await assertExists(db, 'habits', id, NOT_FOUND)
    if (done) {
      await run(db({ method: 'POST', table: 'habit_logs', params: [['on_conflict', 'habit_id,log_date']], body: { habit_id: id, log_date: date }, prefer: ['resolution=ignore-duplicates'] }))
    } else {
      await run(db({ method: 'DELETE', table: 'habit_logs', params: [['habit_id', `eq.${id}`], ['log_date', `eq.${date}`]] }))
    }
    return c.json({ ok: true })
  })
}
