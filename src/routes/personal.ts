import { randomUUID } from 'node:crypto'

import type { Hono } from 'hono'
import { z } from 'zod'

import type { AppEnv, Ctx } from '../core/context.js'
import { deleteById, patchById } from '../core/crud.js'
import { createdId, rowsOf, run, selectAll, type Row } from '../core/db.js'
import { ApiError } from '../core/errors.js'
import { userIdOf } from '../core/storage.js'
import { idParam, pickColumns, readBody, uuid } from '../core/validate.js'

/** Personales: lists of books, places and films/series, grouped in the user's own areas. */
const section = z.enum(['books', 'places', 'watch'])

const areaSchema = z.object({ section, name: z.string().trim().min(1).max(80) })

const text = (max: number) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((value) => (value == null ? value : value.trim() || null))

const itemSchema = z.object({
  section,
  area_id: uuid.nullish(),
  name: z.string().trim().min(1).max(200),
  description: text(5000),
  location: text(300),
  done: z.boolean().optional(),
})

const AREA_NOT_FOUND = 'No existe esa área.'
const ITEM_NOT_FOUND = 'No existe ese elemento.'
const ITEM_COLUMNS = ['section', 'area_id', 'name', 'description', 'location', 'done'] as const

const IMAGE_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const MAX_IMAGE_BYTES = 4 * 1024 * 1024
/** Signed photo URLs last a week; the apps cache the picture by `image_path`, which never changes for a given photo. */
const SIGN_SECONDS = 7 * 24 * 60 * 60

const imagePathOf = async (c: Ctx, id: string): Promise<string | null> => {
  const rows = rowsOf(await run(c.get('db')({ method: 'GET', table: 'personal_items', params: [['select', 'id,image_path'], ['id', `eq.${id}`]] })))
  if (rows.length === 0) throw new ApiError(404, ITEM_NOT_FOUND)
  const path = rows[0]!.image_path
  return typeof path === 'string' ? path : null
}

export const personalRoutes = (app: Hono<AppEnv>) => {
  app.get('/personal', async (c) => {
    const db = c.get('db')
    const [areas, items] = await Promise.all([
      selectAll(db, 'personal_areas', [['select', 'id,section,name,position'], ['order', 'position.asc,created_at.asc,id.asc']]),
      selectAll(db, 'personal_items', [['select', 'id,section,area_id,name,description,location,image_path,done,created_at,updated_at'], ['order', 'created_at.desc,id.asc']]),
    ])
    const paths = items.map((item) => item.image_path).filter((path): path is string => typeof path === 'string')
    const urls = await c.get('storage').sign(paths, SIGN_SECONDS)
    return c.json({ areas, items: items.map((item) => ({ ...item, image_url: typeof item.image_path === 'string' ? (urls[item.image_path] ?? null) : null })) })
  })

  app.post('/personal/areas', async (c) => {
    const body = await readBody(c, areaSchema)
    const db = c.get('db')
    const last = rowsOf(await run(db({ method: 'GET', table: 'personal_areas', params: [['select', 'position'], ['section', `eq.${body.section}`], ['order', 'position.desc'], ['limit', '1']] })))
    const position = typeof last[0]?.position === 'number' ? last[0].position + 1 : 0
    const id = createdId(await run(db({ method: 'POST', table: 'personal_areas', body: { ...body, position }, prefer: ['return=representation'] })))
    return c.json({ id }, 201)
  })

  app.put('/personal/areas/:id', async (c) => {
    const id = idParam(c)
    const body = await readBody(c, z.object({ name: areaSchema.shape.name, position: z.number().int().min(0).optional() }))
    await patchById(c.get('db'), 'personal_areas', id, pickColumns(body, ['name', 'position']), AREA_NOT_FOUND)
    return c.json({ id })
  })

  // Its items are kept: they just lose the area (`on delete set null`).
  app.delete('/personal/areas/:id', async (c) => {
    await deleteById(c.get('db'), 'personal_areas', idParam(c), AREA_NOT_FOUND)
    return c.json({ ok: true })
  })

  app.post('/personal/items', async (c) => {
    const body = await readBody(c, itemSchema)
    const id = createdId(await run(c.get('db')({ method: 'POST', table: 'personal_items', body: pickColumns(body, ITEM_COLUMNS, ['done']), prefer: ['return=representation'] })))
    return c.json({ id }, 201)
  })

  app.put('/personal/items/:id', async (c) => {
    const id = idParam(c)
    const body = await readBody(c, itemSchema.partial())
    const row: Row = pickColumns(body, ITEM_COLUMNS, ['section', 'name', 'done'])
    await patchById(c.get('db'), 'personal_items', id, Object.keys(row).length > 0 ? row : { updated_at: c.get('now')().toISOString() }, ITEM_NOT_FOUND)
    return c.json({ id })
  })

  app.delete('/personal/items/:id', async (c) => {
    const id = idParam(c)
    const path = await imagePathOf(c, id)
    await deleteById(c.get('db'), 'personal_items', id, ITEM_NOT_FOUND)
    if (path) await c.get('storage').remove([path])
    return c.json({ ok: true })
  })

  /** The photo itself as the body (`Content-Type: image/jpeg|png|webp`, ≤ 4 MB). Replaces the previous one. */
  app.put('/personal/items/:id/image', async (c) => {
    const id = idParam(c)
    const contentType = (c.req.header('Content-Type') ?? '').split(';')[0]!.trim().toLowerCase()
    const extension = IMAGE_TYPES[contentType]
    if (!extension) throw new ApiError(415, 'La foto debe ser JPG, PNG o WebP.')
    const bytes = await c.req.arrayBuffer()
    if (bytes.byteLength === 0) throw new ApiError(400, 'La foto está vacía.')
    if (bytes.byteLength > MAX_IMAGE_BYTES) throw new ApiError(413, 'La foto pesa demasiado.')
    const userId = userIdOf(c.get('token'))
    if (!userId) throw new ApiError(401, 'La sesión ya no es válida. Vuelve a iniciar sesión.')

    const previous = await imagePathOf(c, id)
    const path = `${userId}/${id}-${randomUUID()}.${extension}`
    const storage = c.get('storage')
    await storage.upload(path, bytes, contentType)
    try {
      await patchById(c.get('db'), 'personal_items', id, { image_path: path }, ITEM_NOT_FOUND)
    } catch (error) {
      await storage.remove([path])
      throw error
    }
    if (previous) await storage.remove([previous])
    const urls = await storage.sign([path], SIGN_SECONDS)
    return c.json({ id, image_path: path, image_url: urls[path] ?? null })
  })

  app.delete('/personal/items/:id/image', async (c) => {
    const id = idParam(c)
    const previous = await imagePathOf(c, id)
    if (previous) {
      await patchById(c.get('db'), 'personal_items', id, { image_path: null }, ITEM_NOT_FOUND)
      await c.get('storage').remove([previous])
    }
    return c.json({ ok: true })
  })
}
