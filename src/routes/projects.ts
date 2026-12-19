import type { Hono } from 'hono'
import { z } from 'zod'

import type { AppEnv } from '../core/context.js'
import { completionStamp } from '../core/dates.js'
import { deleteById, patchById } from '../core/crud.js'
import { createdId, run, selectAll, type Db, type Row } from '../core/db.js'
import { ApiError, failure, LATE_MARK } from '../core/errors.js'
import { clock, idParam, isoDate, pickColumns, readBody, remindMinutes, uuid } from '../core/validate.js'

const STATUSES = ['pending', 'in_progress', 'done'] as const

const itemSchema = z.object({
  id: uuid,
  parent_id: uuid.nullish(),
  kind: z.enum(['task', 'stage']),
  name: z.string().trim().min(1).max(300),
  weight: z.number().min(0).max(100),
  status: z.enum(STATUSES).default('pending'),
  due_date: isoDate.nullish(),
  due_time: clock.nullish(),
  remind_minutes: remindMinutes.nullish(),
})

const projectSchema = z.object({
  name: z.string().trim().min(1).max(200),
  code: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{1,3}-[0-9]{1,3}$/, 'código no válido')),
  description: z.string().nullish(),
  start_date: isoDate.nullish(),
  end_date: isoDate.nullish(),
  items: z
    .array(itemSchema)
    .refine((items) => new Set(items.map((item) => item.id)).size === items.length, 'elementos duplicados')
    .refine((items) => items.every((item) => !item.parent_id || items.some((other) => other.id === item.parent_id)), 'padre inexistente')
    .optional(),
})

type Item = z.infer<typeof itemSchema>
type Existing = { status?: unknown; completed_at?: unknown; due_time?: unknown; remind_minutes?: unknown }

/** A key the app did not send (older versions) keeps the stored value; `null` clears it. */
const keep = (sent: unknown, stored: unknown): unknown => (sent !== undefined ? sent : (stored ?? null))

const NOT_FOUND = 'No existe ese proyecto.'

const projectRow = (body: Partial<z.infer<typeof projectSchema>>): Row => pickColumns(body, ['name', 'code', 'description', 'start_date', 'end_date'])

/** Items in display order: the position is the index in the list the app sends. A done item keeps its original completion time. */
const itemRows = (projectId: string, items: Item[], existing: Map<string, Existing>, now: string): Row[] =>
  items.map((item, position) => {
    const previous = existing.get(item.id)
    const completedAt = item.status !== 'done' ? null : previous?.status === 'done' && typeof previous.completed_at === 'string' ? previous.completed_at : now
    return {
      id: item.id,
      project_id: projectId,
      parent_id: item.parent_id ?? null,
      kind: item.kind,
      name: item.name,
      weight: item.weight,
      position,
      status: item.status,
      due_date: item.due_date ?? null,
      due_time: keep(item.due_time, previous?.due_time),
      remind_minutes: keep(item.remind_minutes, previous?.remind_minutes),
      completed_at: completedAt,
    }
  })

const syncItems = async (db: Db, projectId: string, items: Item[], now: string): Promise<void> => {
  const current = await selectAll(db, 'project_items', [['select', 'id,status,completed_at,due_time,remind_minutes'], ['project_id', `eq.${projectId}`], ['order', 'id.asc']])
  const existing = new Map(current.map((row) => [String(row.id), row as Existing]))
  if (items.length > 0) {
    // One statement: parents and children may arrive in any order because the foreign key is checked at its end.
    await run(db({ method: 'POST', table: 'project_items', params: [['on_conflict', 'id']], body: itemRows(projectId, items, existing, now), prefer: ['resolution=merge-duplicates'] }))
  }
  const kept = new Set(items.map((item) => item.id))
  const removed = [...existing.keys()].filter((id) => !kept.has(id))
  if (removed.length > 0) await run(db({ method: 'DELETE', table: 'project_items', params: [['project_id', `eq.${projectId}`], ['id', `in.(${removed.join(',')})`]] }))
}

export const projectRoutes = (app: Hono<AppEnv>) => {
  app.post('/projects', async (c) => {
    const body = await readBody(c, projectSchema)
    const db = c.get('db')
    const id = createdId(await run(db({ method: 'POST', table: 'projects', body: projectRow(body), prefer: ['return=representation'] })))
    if (body.items?.length) {
      const inserted = await db({ method: 'POST', table: 'project_items', body: itemRows(id, body.items, new Map(), c.get('now')().toISOString()) })
      if (!inserted.ok) {
        await db({ method: 'DELETE', table: 'projects', params: [['id', `eq.${id}`]] })
        throw failure(inserted)
      }
    }
    return c.json({ id }, 201)
  })

  app.put('/projects/:id', async (c) => {
    const id = idParam(c)
    const body = await readBody(c, projectSchema.partial())
    const db = c.get('db')
    const now = c.get('now')().toISOString()
    const row = projectRow(body)
    await patchById(db, 'projects', id, Object.keys(row).length > 0 ? row : { updated_at: now }, NOT_FOUND)
    if (body.items) await syncItems(db, id, body.items, now)
    return c.json({ id })
  })

  app.delete('/projects/:id', async (c) => {
    await deleteById(c.get('db'), 'projects', idParam(c), NOT_FOUND)
    return c.json({ ok: true })
  })

  app.patch('/items/:id', async (c) => {
    const id = idParam(c)
    const { status, date } = await readBody(c, z.object({ status: z.enum(STATUSES), date: isoDate.optional() }))
    const stamp = completionStamp(date, c.get('timeZone'), c.get('now')())
    if (stamp === null) throw new ApiError(400, LATE_MARK)
    await patchById(c.get('db'), 'project_items', id, { status, completed_at: status === 'done' ? stamp.toISOString() : null }, 'No existe esa tarea.')
    return c.json({ ok: true })
  })
}

