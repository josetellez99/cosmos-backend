import type { Hono } from 'hono'
import { z } from 'zod'

import type { AppEnv } from '../core/context.js'
import { stampOnDay } from '../core/dates.js'
import { deleteById, patchById } from '../core/crud.js'
import { createdId, replaceRows, run, type Row } from '../core/db.js'
import { failure } from '../core/errors.js'
import { clock, idParam, isoDate, pickColumns, readBody, remindMinutes, uuid } from '../core/validate.js'

const TEMPORALITIES = ['long_term', 'yearly', 'semiannual', 'quarterly', 'monthly', 'weekly', 'daily'] as const
const CHILD_COLUMN = { goal: 'child_goal_id', habit: 'child_habit_id', system: 'child_system_id', project: 'child_project_id' } as const

const goalSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().nullish(),
  color: z.string().nullish(),
  temporality: z.enum(TEMPORALITIES).nullish(),
  start_date: isoDate.nullish(),
  end_date: isoDate.nullish(),
  start_time: clock.nullish(),
  end_time: clock.nullish(),
  location: z.string().trim().max(500).nullish(),
  remind_minutes: remindMinutes.nullish(),
  children: z.array(z.object({ child_type: z.enum(['goal', 'habit', 'system', 'project']), child_id: uuid, weight: z.number().min(0).max(100) })).optional(),
})
/** `date`: the day the completion is for; any day (unlike habits and project items, a task can be completed late). */
const completeSchema = z.object({ completed: z.boolean(), today: isoDate.optional(), date: isoDate.optional() })

type GoalBody = z.infer<typeof goalSchema>

const COLUMNS = ['name', 'description', 'color', 'temporality', 'start_date', 'end_date', 'start_time', 'end_time', 'location', 'remind_minutes'] as const
/** `color` cannot be null: sending null keeps the default ("lavanda"). */
const goalRow = (body: Partial<GoalBody>): Row => pickColumns(body, COLUMNS, ['color'])

const childRows = (goalId: string, children: NonNullable<GoalBody['children']>): Row[] =>
  children.map((child, position) => ({ goal_id: goalId, child_type: child.child_type, [CHILD_COLUMN[child.child_type]]: child.child_id, weight: child.weight, position }))

const NOT_FOUND = 'No existe esa meta.'

export const goalRoutes = (app: Hono<AppEnv>) => {
  app.post('/goals', async (c) => {
    const body = await readBody(c, goalSchema)
    const db = c.get('db')
    const id = createdId(await run(db({ method: 'POST', table: 'goals', body: goalRow(body), prefer: ['return=representation'] })))
    if (body.children?.length) {
      const inserted = await db({ method: 'POST', table: 'goal_children', body: childRows(id, body.children) })
      if (!inserted.ok) {
        await db({ method: 'DELETE', table: 'goals', params: [['id', `eq.${id}`]] })
        throw failure(inserted)
      }
    }
    return c.json({ id }, 201)
  })

  app.put('/goals/:id', async (c) => {
    const id = idParam(c)
    const body = await readBody(c, goalSchema.partial())
    const db = c.get('db')
    const row = goalRow(body)
    await patchById(db, 'goals', id, Object.keys(row).length > 0 ? row : { updated_at: c.get('now')().toISOString() }, NOT_FOUND)
    if (body.children) await replaceRows(db, 'goal_children', [['goal_id', `eq.${id}`]], childRows(id, body.children))
    return c.json({ id })
  })

  app.delete('/goals/:id', async (c) => {
    await deleteById(c.get('db'), 'goals', idParam(c), NOT_FOUND)
    return c.json({ ok: true })
  })

  app.post('/goals/:id/complete', async (c) => {
    const id = idParam(c)
    const { completed, date } = await readBody(c, completeSchema)
    const stamp = stampOnDay(date, c.get('timeZone'), c.get('now')())
    await patchById(c.get('db'), 'goals', id, { completed_at: completed ? stamp.toISOString() : null }, NOT_FOUND)
    return c.json({ ok: true })
  })
}
