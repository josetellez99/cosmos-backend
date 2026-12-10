import type { Hono } from 'hono'
import { z } from 'zod'

import type { AppEnv } from '../core/context.js'
import { assertExists, deleteById, patchById } from '../core/crud.js'
import { createdId, run, type Row } from '../core/db.js'
import { failure } from '../core/errors.js'
import { idParam, readBody, uuid } from '../core/validate.js'

const content = z.string().trim().min(1).max(5000)

/** Where a note lives: exactly one of a goal, a project or another note. */
const linkSchema = z
  .object({ goal_id: uuid.nullish(), project_id: uuid.nullish(), parent_note_id: uuid.nullish() })
  .refine((link) => [link.goal_id, link.project_id, link.parent_note_id].filter(Boolean).length === 1, 'enlace no válido')

const createSchema = z.object({ content, links: z.array(linkSchema).optional() })

type Link = z.infer<typeof linkSchema>

const NOT_FOUND = 'No existe esa nota.'

const linkRow = (noteId: string, link: Link): Row => ({
  note_id: noteId,
  ...(link.goal_id ? { goal_id: link.goal_id } : link.project_id ? { project_id: link.project_id } : { parent_note_id: link.parent_note_id }),
})

const distinct = (noteId: string, links: Link[]): Row[] => {
  const rows = new Map<string, Row>()
  for (const link of links) rows.set(JSON.stringify(linkRow(noteId, link)), linkRow(noteId, link))
  return [...rows.values()]
}

export const noteRoutes = (app: Hono<AppEnv>) => {
  app.post('/notes', async (c) => {
    const body = await readBody(c, createSchema)
    const db = c.get('db')
    const id = createdId(await run(db({ method: 'POST', table: 'notes', body: { content: body.content }, prefer: ['return=representation'] })))
    if (body.links?.length) {
      const inserted = await db({ method: 'POST', table: 'note_links', body: distinct(id, body.links) })
      if (!inserted.ok) {
        await db({ method: 'DELETE', table: 'notes', params: [['id', `eq.${id}`]] })
        throw failure(inserted)
      }
    }
    return c.json({ id }, 201)
  })

  app.put('/notes/:id', async (c) => {
    const id = idParam(c)
    const body = await readBody(c, z.object({ content }))
    await patchById(c.get('db'), 'notes', id, { content: body.content }, NOT_FOUND)
    return c.json({ id })
  })

  // The notes that live inside are not deleted: their links to this one cascade, so they become loose notes.
  app.delete('/notes/:id', async (c) => {
    await deleteById(c.get('db'), 'notes', idParam(c), NOT_FOUND)
    return c.json({ ok: true })
  })

  // One insert per link: the uniqueness constraints are partial, so a link that already exists is skipped.
  app.post('/notes/:id/links', async (c) => {
    const id = idParam(c)
    const { links } = await readBody(c, z.object({ links: z.array(linkSchema) }))
    if (links.length === 0) return c.json({ ok: true })
    const db = c.get('db')
    await assertExists(db, 'notes', id, NOT_FOUND)
    for (const row of distinct(id, links)) {
      const result = await db({ method: 'POST', table: 'note_links', body: row })
      if (!result.ok && result.error.code !== '23505') throw failure(result)
    }
    return c.json({ ok: true })
  })

  app.delete('/note-links/:id', async (c) => {
    await deleteById(c.get('db'), 'note_links', idParam(c), 'No existe ese enlace.')
    return c.json({ ok: true })
  })
}
