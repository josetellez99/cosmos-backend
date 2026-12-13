import { describe, expect, it } from 'vitest'

import { G1, G2, harness, ok, query } from './helpers.js'

const json = async (res: Response) => (await res.json()) as Record<string, unknown>

const USER = '99999999-9999-4999-8999-999999999999'
/** A token shaped like Supabase's: only the `sub` of the payload matters here. */
const TOKEN = `h.${Buffer.from(JSON.stringify({ sub: USER })).toString('base64url')}.s`

describe('personal', () => {
  it('GET /personal answers areas and items with a signed photo URL', async () => {
    const { send } = harness((call) => {
      if (call.table === 'personal_areas') return ok([{ id: G1, section: 'books', name: 'Ciencia ficción', position: 0 }])
      if (call.table === 'personal_items') return ok([{ id: G2, section: 'books', area_id: G1, name: 'Dune', image_path: `${USER}/a.jpg` }, { id: G1, section: 'watch', name: 'Alien', image_path: null }])
      return undefined
    })
    const body = await json(await send('GET', '/api/personal'))
    expect(body.areas).toHaveLength(1)
    const items = body.items as Record<string, unknown>[]
    expect(items[0]!.image_url).toBe(`https://files.test/${USER}/a.jpg?token=t`)
    expect(items[1]!.image_url).toBeNull()
  })

  it('POST /personal/areas appends the area after the last one of its section', async () => {
    const { send, calls } = harness((call) => (call.method === 'GET' ? ok([{ position: 4 }]) : ok([{ id: G1 }])))
    const res = await send('POST', '/api/personal/areas', { section: 'places', name: ' Japón ' })
    expect(res.status).toBe(201)
    expect(calls[1]!.body).toEqual({ section: 'places', name: 'Japón', position: 5 })
  })

  it('PUT and DELETE /personal/areas/:id', async () => {
    const found = harness(() => ok([{ id: G1 }]))
    expect((await found.send('PUT', `/api/personal/areas/${G1}`, { name: 'Novela' })).status).toBe(200)
    expect(found.calls[0]).toMatchObject({ method: 'PATCH', table: 'personal_areas', body: { name: 'Novela' } })
    expect((await found.send('DELETE', `/api/personal/areas/${G1}`)).status).toBe(200)
    const missing = harness(() => ok([]))
    expect((await missing.send('DELETE', `/api/personal/areas/${G1}`)).status).toBe(404)
  })

  it('POST /personal/items stores the fields of the form, blank texts as null', async () => {
    const { send, calls } = harness(() => ok([{ id: G2 }]))
    const res = await send('POST', '/api/personal/items', { section: 'places', area_id: G1, name: 'Kioto', description: '  ', location: 'Japón' })
    expect(res.status).toBe(201)
    expect(await json(res)).toEqual({ id: G2 })
    expect(calls[0]!.body).toEqual({ section: 'places', area_id: G1, name: 'Kioto', description: null, location: 'Japón' })
  })

  it.each([[{ section: 'music', name: 'x' }], [{ section: 'books', name: '' }], [{ section: 'books', name: 'x', area_id: 'no' }], [{ name: 'x' }]])(
    'POST /personal/items rejects %j',
    async (body) => {
      const { send, calls } = harness()
      expect((await send('POST', '/api/personal/items', body)).status).toBe(400)
      expect(calls).toHaveLength(0)
    },
  )

  it('PUT /personal/items/:id patches only what was sent (area can be cleared)', async () => {
    const { send, calls } = harness(() => ok([{ id: G2 }]))
    expect((await send('PUT', `/api/personal/items/${G2}`, { done: true, area_id: null })).status).toBe(200)
    expect(calls[0]!.body).toEqual({ done: true, area_id: null })
    expect(query(calls[0]!)).toEqual({ id: `eq.${G2}` })
  })

  it('DELETE /personal/items/:id also removes its photo', async () => {
    const { send, files } = harness((call) => (call.method === 'GET' ? ok([{ id: G2, image_path: `${USER}/old.jpg` }]) : ok([{ id: G2 }])))
    expect((await send('DELETE', `/api/personal/items/${G2}`)).status).toBe(200)
    expect(files.removed).toEqual([`${USER}/old.jpg`])
  })

  it('PUT /personal/items/:id/image uploads into the user folder and replaces the old photo', async () => {
    const { app, files, calls } = harness((call) => (call.method === 'GET' ? ok([{ id: G2, image_path: `${USER}/old.jpg` }]) : ok([{ id: G2 }])))
    const res = await app.request(`/api/personal/items/${G2}/image`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'image/jpeg' },
      body: new Uint8Array([1, 2, 3]),
    })
    expect(res.status).toBe(200)
    const body = await json(res)
    expect(files.uploaded).toHaveLength(1)
    expect(files.uploaded[0]!.path).toMatch(new RegExp(`^${USER}/${G2}-[0-9a-f-]+\\.jpg$`))
    expect(body.image_path).toBe(files.uploaded[0]!.path)
    expect(calls.find((call) => call.method === 'PATCH')!.body).toEqual({ image_path: files.uploaded[0]!.path })
    expect(files.removed).toEqual([`${USER}/old.jpg`])
  })

  it('PUT image rejects other file types, empty bodies and unknown items', async () => {
    const { app, files } = harness((call) => (call.method === 'GET' ? ok([]) : undefined))
    const put = (type: string, body: Uint8Array<ArrayBuffer>) =>
      app.request(`/api/personal/items/${G2}/image`, { method: 'PUT', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': type }, body })
    expect((await put('application/pdf', new Uint8Array([1]))).status).toBe(415)
    expect((await put('image/png', new Uint8Array([]))).status).toBe(400)
    expect((await put('image/png', new Uint8Array([1]))).status).toBe(404)
    expect(files.uploaded).toHaveLength(0)
  })

  it('DELETE image clears the column and the file', async () => {
    const { send, calls, files } = harness((call) => (call.method === 'GET' ? ok([{ id: G2, image_path: `${USER}/old.jpg` }]) : ok([{ id: G2 }])))
    expect((await send('DELETE', `/api/personal/items/${G2}/image`)).status).toBe(200)
    expect(calls.find((call) => call.method === 'PATCH')!.body).toEqual({ image_path: null })
    expect(files.removed).toEqual([`${USER}/old.jpg`])
  })
})

describe('cors', () => {
  it('answers the preflight of the web app', async () => {
    const { app } = harness()
    const res = await app.request('/api/personal', { method: 'OPTIONS', headers: { Origin: 'https://cosmos.example', 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'authorization,content-type' } })
    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
  })
})
