import { describe, expect, it } from 'vitest'

import { fail, H1, H2, harness, I1, I2, I3, N1, N2, ok, P1, query, S1, G1, NOW } from './helpers.js'

const json = async (res: Response) => (await res.json()) as Record<string, unknown>

describe('habits', () => {
  const habitBody = {
    name: 'Correr', description: null, icon: 'run', schedule_type: 'weekdays', weekdays: [1, 3, 5], month_days: [], interval_days: 1,
    freq_times: 1, freq_period_days: 7, start_date: '2026-12-07', end_date: null,
  }

  it('POST /habits inserts the row the form sends and answers its id', async () => {
    const { send, calls } = harness((call) => (call.method === 'POST' ? ok([{ id: H1 }]) : undefined))
    const res = await send('POST', '/api/habits', habitBody)
    expect(res.status).toBe(201)
    expect(await json(res)).toEqual({ id: H1 })
    expect(calls[0]).toMatchObject({ method: 'POST', table: 'habits', body: habitBody })
  })

  it('POST /habits from "Añadir a meta" omits the interval and frequency keys', async () => {
    const { send, calls } = harness((call) => (call.method === 'POST' ? ok([{ id: H1 }]) : undefined))
    const quick = { name: 'Leer', description: null, icon: 'read', schedule_type: 'weekdays', weekdays: [1, 2], month_days: [], start_date: '2026-12-07', end_date: null }
    expect((await send('POST', '/api/habits', quick)).status).toBe(201)
    expect(calls[0]!.body).toEqual(quick)
  })

  it.each([
    [{ ...habitBody, name: '' }],
    [{ ...habitBody, schedule_type: 'daily' }],
    [{ ...habitBody, weekdays: [0] }],
    [{ ...habitBody, weekdays: [8] }],
    [{ ...habitBody, month_days: [32] }],
    [{ ...habitBody, interval_days: 0 }],
    [{ ...habitBody, start_date: 'mañana' }],
    [{ name: 'x' }],
  ])('POST /habits rejects invalid input %j', async (body) => {
    const { send, calls } = harness()
    expect((await send('POST', '/api/habits', body)).status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it('PUT /habits/:id patches and answers the id; 404 when missing', async () => {
    const found = harness((call) => (call.method === 'PATCH' ? ok([{ id: H1 }]) : undefined))
    const res = await found.send('PUT', `/api/habits/${H1}`, habitBody)
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ id: H1 })
    expect(found.calls[0]).toMatchObject({ method: 'PATCH', table: 'habits' })
    expect(query(found.calls[0]!)).toEqual({ id: `eq.${H1}` })
    const missing = harness((call) => (call.method === 'PATCH' ? ok([]) : undefined))
    expect((await missing.send('PUT', `/api/habits/${H1}`, habitBody)).status).toBe(404)
  })

  it('PUT /habits/:id surfaces a schedule the database rejects', async () => {
    const { send } = harness(() => fail(400, '23514', 'new row violates check constraint "habits_schedule_chk"'))
    const res = await send('PUT', `/api/habits/${H1}`, { ...habitBody, schedule_type: 'frequency', freq_times: 9, freq_period_days: 7 })
    expect(res.status).toBe(400)
    expect(String((await json(res)).error)).toContain('frecuencia')
  })

  it('DELETE /habits/:id', async () => {
    const found = harness((call) => (call.method === 'DELETE' ? ok([{ id: H1 }]) : undefined))
    expect((await found.send('DELETE', `/api/habits/${H1}`)).status).toBe(200)
    const missing = harness((call) => (call.method === 'DELETE' ? ok([]) : undefined))
    expect((await missing.send('DELETE', `/api/habits/${H1}`)).status).toBe(404)
  })

  it('POST /habits/:id/log marks the day once (idempotent) after checking the habit is yours', async () => {
    const { send, calls } = harness((call) => (call.method === 'GET' ? ok([{ id: H1 }]) : undefined))
    const res = await send('POST', `/api/habits/${H1}/log`, { date: '2026-12-07', done: true })
    expect(res.status).toBe(200)
    expect(calls[0]).toMatchObject({ method: 'GET', table: 'habits' })
    expect(query(calls[0]!)).toMatchObject({ id: `eq.${H1}` })
    expect(calls[1]).toMatchObject({ method: 'POST', table: 'habit_logs', body: { habit_id: H1, log_date: '2026-12-07' } })
    expect(query(calls[1]!)).toEqual({ on_conflict: 'habit_id,log_date' })
    expect(calls[1]!.prefer).toContain('resolution=ignore-duplicates')
  })

  it('POST /habits/:id/log with done=false removes the log of that day', async () => {
    const { send, calls } = harness((call) => (call.method === 'GET' ? ok([{ id: H1 }]) : undefined))
    expect((await send('POST', `/api/habits/${H1}/log`, { date: '2026-12-07', done: false })).status).toBe(200)
    expect(calls[1]).toMatchObject({ method: 'DELETE', table: 'habit_logs' })
    expect(query(calls[1]!)).toEqual({ habit_id: `eq.${H1}`, log_date: 'eq.2026-12-07' })
  })

  it('POST /habits/:id/log answers 404 for a habit that is not yours and 400 for a bad date', async () => {
    const { send, calls } = harness()
    expect((await send('POST', `/api/habits/${H1}/log`, { date: '2026-12-07', done: true })).status).toBe(404)
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
    expect((await send('POST', `/api/habits/${H1}/log`, { date: '07/12/2026', done: true })).status).toBe(400)
    expect((await send('POST', `/api/habits/${H1}/log`, { date: '2026-12-07' })).status).toBe(400)
  })
})

describe('systems', () => {
  const body = { name: 'Mañana', description: null, emoji: '☀️', habits: [{ habit_id: H1, weight: 60 }, { habit_id: H2, weight: 40 }] }

  it('POST /systems inserts the system and its habits in order', async () => {
    const { send, calls } = harness((call) => (call.method === 'POST' && call.table === 'systems' ? ok([{ id: S1 }]) : undefined))
    const res = await send('POST', '/api/systems', body)
    expect(res.status).toBe(201)
    expect(await json(res)).toEqual({ id: S1 })
    expect(calls[0]).toMatchObject({ table: 'systems', body: { name: 'Mañana', description: null, emoji: '☀️' } })
    expect(calls[1]).toMatchObject({ method: 'POST', table: 'system_habits' })
    expect(calls[1]!.body).toEqual([
      { system_id: S1, habit_id: H1, weight: 60, position: 0 },
      { system_id: S1, habit_id: H2, weight: 40, position: 1 },
    ])
  })

  it('POST /systems removes the system when its habits are rejected', async () => {
    const { send, calls } = harness((call) => {
      if (call.method === 'POST' && call.table === 'systems') return ok([{ id: S1 }])
      if (call.table === 'system_habits') return fail(409, '23503', 'fk')
      return undefined
    })
    expect((await send('POST', '/api/systems', body)).status).toBe(409)
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', table: 'systems' })
    expect(query(calls.at(-1)!)).toEqual({ id: `eq.${S1}` })
  })

  it('POST /systems rejects a missing name or a weight out of range', async () => {
    const { send, calls } = harness()
    expect((await send('POST', '/api/systems', { ...body, name: ' ' })).status).toBe(400)
    expect((await send('POST', '/api/systems', { ...body, habits: [{ habit_id: H1, weight: 101 }] })).status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it('PUT /systems/:id patches and replaces its habits', async () => {
    const { send, calls } = harness((call) => {
      if (call.method === 'PATCH') return ok([{ id: S1 }])
      if (call.method === 'GET') return ok([{ system_id: S1, habit_id: H1, weight: 100, position: 0 }])
      return undefined
    })
    const res = await send('PUT', `/api/systems/${S1}`, body)
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ id: S1 })
    expect(calls.map((c) => `${c.method} ${c.table}`)).toEqual(['PATCH systems', 'GET system_habits', 'DELETE system_habits', 'POST system_habits'])
    expect(query(calls[2]!)).toEqual({ system_id: `eq.${S1}` })
  })

  it('DELETE /systems/:id leaves the habits alone (only the join rows cascade)', async () => {
    const found = harness((call) => (call.method === 'DELETE' ? ok([{ id: S1 }]) : undefined))
    expect((await found.send('DELETE', `/api/systems/${S1}`)).status).toBe(200)
    expect(found.calls).toHaveLength(1)
    const missing = harness((call) => (call.method === 'DELETE' ? ok([]) : undefined))
    expect((await missing.send('DELETE', `/api/systems/${S1}`)).status).toBe(404)
  })
})

describe('projects', () => {
  const items = [
    { id: I1, parent_id: null, kind: 'stage', name: 'Diseño', weight: 50, status: 'pending', due_date: null },
    { id: I2, parent_id: I1, kind: 'task', name: 'Wireframes', weight: 100, status: 'done', due_date: '2026-12-10' },
    { id: I3, parent_id: null, kind: 'task', name: 'Publicar', weight: 50, status: 'in_progress', due_date: null },
  ]
  const body = { name: 'Lanzar la app', code: 'la-01', description: null, start_date: '2026-11-01', end_date: null, items }

  it('POST /projects uppercases the code and inserts every item in one statement, in display order', async () => {
    const { send, calls } = harness((call) => (call.method === 'POST' && call.table === 'projects' ? ok([{ id: P1 }]) : undefined))
    const res = await send('POST', '/api/projects', body)
    expect(res.status).toBe(201)
    expect(await json(res)).toEqual({ id: P1 })
    expect(calls[0]!.body).toEqual({ name: 'Lanzar la app', code: 'LA-01', description: null, start_date: '2026-11-01', end_date: null })
    expect(calls[1]).toMatchObject({ method: 'POST', table: 'project_items' })
    expect(calls[1]!.body).toEqual([
      { id: I1, project_id: P1, parent_id: null, kind: 'stage', name: 'Diseño', weight: 50, position: 0, status: 'pending', due_date: null, due_time: null, remind_minutes: null, completed_at: null },
      { id: I2, project_id: P1, parent_id: I1, kind: 'task', name: 'Wireframes', weight: 100, position: 1, status: 'done', due_date: '2026-12-10', due_time: null, remind_minutes: null, completed_at: NOW },
      { id: I3, project_id: P1, parent_id: null, kind: 'task', name: 'Publicar', weight: 50, position: 2, status: 'in_progress', due_date: null, due_time: null, remind_minutes: null, completed_at: null },
    ])
  })

  it('POST /projects without items creates only the project', async () => {
    const { send, calls } = harness((call) => (call.method === 'POST' ? ok([{ id: P1 }]) : undefined))
    expect((await send('POST', '/api/projects', { name: 'x', code: 'AB-1', items: [] })).status).toBe(201)
    expect(calls).toHaveLength(1)
  })

  it('POST /projects answers a clear 409 for a repeated code and does not create items', async () => {
    const { send, calls } = harness(() => fail(409, '23505', 'duplicate key value violates unique constraint "projects_code_unique"'))
    const res = await send('POST', '/api/projects', body)
    expect(res.status).toBe(409)
    expect((await json(res)).error).toBe('Ya existe un proyecto con ese código.')
    expect(calls).toHaveLength(1)
  })

  it('POST /projects removes the project when its items are rejected', async () => {
    const { send, calls } = harness((call) => {
      if (call.method === 'POST' && call.table === 'projects') return ok([{ id: P1 }])
      if (call.table === 'project_items') return fail(400, '23514', 'x')
      return undefined
    })
    expect((await send('POST', '/api/projects', body)).status).toBe(400)
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', table: 'projects' })
  })

  it.each([
    [{ ...body, code: 'ABCD-1' }],
    [{ ...body, code: 'A-1234' }],
    [{ ...body, code: '' }],
    [{ ...body, name: '' }],
    [{ ...body, items: [{ ...items[0], id: 'nope' }] }],
    [{ ...body, items: [{ ...items[0], status: 'doing' }] }],
    [{ ...body, items: [{ ...items[0], kind: 'epic' }] }],
    [{ ...body, items: [items[0], items[0]] }],
    [{ ...body, items: [{ ...items[0], weight: -1 }] }],
  ])('POST /projects rejects invalid input', async (invalid) => {
    const { send, calls } = harness()
    expect((await send('POST', '/api/projects', invalid)).status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it('PUT /projects/:id syncs the items: upserts the sent ones, keeps completed_at of already done items, deletes the missing ones', async () => {
    const OLD = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    const { send, calls } = harness((call) => {
      if (call.method === 'PATCH') return ok([{ id: P1 }])
      if (call.method === 'GET' && call.table === 'project_items') {
        return ok([
          { id: I2, status: 'done', completed_at: '2026-11-10T10:00:00+00:00' },
          { id: I3, status: 'pending', completed_at: null },
          { id: OLD, status: 'pending', completed_at: null },
        ])
      }
      return undefined
    })
    const res = await send('PUT', `/api/projects/${P1}`, body)
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ id: P1 })
    expect(calls.map((c) => `${c.method} ${c.table}`)).toEqual(['PATCH projects', 'GET project_items', 'POST project_items', 'DELETE project_items'])
    expect(query(calls[1]!)).toMatchObject({ project_id: `eq.${P1}` })
    const upsert = calls[2]!
    expect(query(upsert)).toEqual({ on_conflict: 'id' })
    expect(upsert.prefer).toContain('resolution=merge-duplicates')
    const rows = upsert.body as { id: string; completed_at: string | null; position: number }[]
    expect(rows.map((r) => [r.id, r.position])).toEqual([[I1, 0], [I2, 1], [I3, 2]])
    expect(rows.find((r) => r.id === I2)!.completed_at).toBe('2026-11-10T10:00:00+00:00') // already done: kept
    expect(rows.find((r) => r.id === I1)!.completed_at).toBeNull()
    expect(query(calls[3]!)).toEqual({ project_id: `eq.${P1}`, id: `in.(${OLD})` })
  })

  it('PUT /projects/:id stamps completed_at on an item that becomes done and clears it when it is reopened', async () => {
    const { send, calls } = harness((call) => {
      if (call.method === 'PATCH') return ok([{ id: P1 }])
      if (call.method === 'GET') return ok([{ id: I2, status: 'pending', completed_at: null }, { id: I3, status: 'done', completed_at: '2026-11-10T10:00:00+00:00' }])
      return undefined
    })
    await send('PUT', `/api/projects/${P1}`, body) // I2 done in body, I3 in_progress in body
    const rows = calls.find((c) => c.method === 'POST')!.body as { id: string; completed_at: string | null }[]
    expect(rows.find((r) => r.id === I2)!.completed_at).toBe(NOW)
    expect(rows.find((r) => r.id === I3)!.completed_at).toBeNull()
  })

  it('PUT /projects/:id with no items deletes them all', async () => {
    const { send, calls } = harness((call) => {
      if (call.method === 'PATCH') return ok([{ id: P1 }])
      if (call.method === 'GET') return ok([{ id: I1, status: 'pending', completed_at: null }])
      return undefined
    })
    expect((await send('PUT', `/api/projects/${P1}`, { ...body, items: [] })).status).toBe(200)
    expect(calls.map((c) => `${c.method} ${c.table}`)).toEqual(['PATCH projects', 'GET project_items', 'DELETE project_items'])
    expect(query(calls[2]!)).toEqual({ project_id: `eq.${P1}`, id: `in.(${I1})` })
  })

  it('PUT /projects/:id answers 404 and does not touch items when the project does not exist', async () => {
    const { send, calls } = harness((call) => (call.method === 'PATCH' ? ok([]) : undefined))
    expect((await send('PUT', `/api/projects/${P1}`, body)).status).toBe(404)
    expect(calls).toHaveLength(1)
  })

  it('DELETE /projects/:id', async () => {
    const found = harness((call) => (call.method === 'DELETE' ? ok([{ id: P1 }]) : undefined))
    expect((await found.send('DELETE', `/api/projects/${P1}`)).status).toBe(200)
    const missing = harness((call) => (call.method === 'DELETE' ? ok([]) : undefined))
    expect((await missing.send('DELETE', `/api/projects/${P1}`)).status).toBe(404)
  })
})

describe('items', () => {
  it('PATCH /items/:id sets the status and stamps or clears completed_at', async () => {
    const { send, calls } = harness((call) => (call.method === 'PATCH' ? ok([{ id: I1 }]) : undefined))
    expect((await send('PATCH', `/api/items/${I1}`, { status: 'done' })).status).toBe(200)
    expect(calls[0]!.body).toEqual({ status: 'done', completed_at: NOW })
    expect(query(calls[0]!)).toEqual({ id: `eq.${I1}` })
    expect((await send('PATCH', `/api/items/${I1}`, { status: 'in_progress' })).status).toBe(200)
    expect(calls[1]!.body).toEqual({ status: 'in_progress', completed_at: null })
    expect((await send('PATCH', `/api/items/${I1}`, { status: 'pending' })).status).toBe(200)
    expect(calls[2]!.body).toEqual({ status: 'pending', completed_at: null })
  })

  it('rejects an unknown status and answers 404 for an unknown item', async () => {
    const bad = harness()
    expect((await bad.send('PATCH', `/api/items/${I1}`, { status: 'finished' })).status).toBe(400)
    expect(bad.calls).toHaveLength(0)
    const missing = harness((call) => (call.method === 'PATCH' ? ok([]) : undefined))
    expect((await missing.send('PATCH', `/api/items/${I1}`, { status: 'done' })).status).toBe(404)
  })
})

describe('notes', () => {
  it('POST /notes creates the note and its links in one insert', async () => {
    const { send, calls } = harness((call) => (call.method === 'POST' && call.table === 'notes' ? ok([{ id: N1 }]) : undefined))
    const res = await send('POST', '/api/notes', { content: '  Una idea  ', links: [{ goal_id: G1 }, { project_id: P1 }, { parent_note_id: N2 }] })
    expect(res.status).toBe(201)
    expect(await json(res)).toEqual({ id: N1 })
    expect(calls[0]!.body).toEqual({ content: 'Una idea' })
    expect(calls[1]).toMatchObject({ method: 'POST', table: 'note_links' })
    expect(calls[1]!.body).toEqual([{ note_id: N1, goal_id: G1 }, { note_id: N1, project_id: P1 }, { note_id: N1, parent_note_id: N2 }])
  })

  it('POST /notes without links creates a loose note', async () => {
    const { send, calls } = harness((call) => (call.method === 'POST' ? ok([{ id: N1 }]) : undefined))
    expect((await send('POST', '/api/notes', { content: 'suelta', links: [] })).status).toBe(201)
    expect(calls).toHaveLength(1)
  })

  it('POST /notes removes the note when a link is rejected (so no note is left half-created)', async () => {
    const { send, calls } = harness((call) => {
      if (call.method === 'POST' && call.table === 'notes') return ok([{ id: N1 }])
      if (call.table === 'note_links') return fail(400, 'P0001', 'Esa nota ya contiene a la otra.')
      return undefined
    })
    const res = await send('POST', '/api/notes', { content: 'x', links: [{ parent_note_id: N2 }] })
    expect(res.status).toBe(400)
    expect((await json(res)).error).toBe('Esa nota ya contiene a la otra.')
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', table: 'notes' })
    expect(query(calls.at(-1)!)).toEqual({ id: `eq.${N1}` })
  })

  it.each([
    [{ content: '' }],
    [{ content: '   ' }],
    [{ content: 'x'.repeat(5001) }],
    [{ content: 'x', links: [{ goal_id: G1, project_id: P1 }] }],
    [{ content: 'x', links: [{}] }],
    [{ content: 'x', links: [{ goal_id: 'nope' }] }],
    [{}],
  ])('POST /notes rejects invalid input', async (body) => {
    const { send, calls } = harness()
    expect((await send('POST', '/api/notes', body)).status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it('accepts a note of exactly 5000 characters', async () => {
    const { send } = harness((call) => (call.method === 'POST' ? ok([{ id: N1 }]) : undefined))
    expect((await send('POST', '/api/notes', { content: 'x'.repeat(5000), links: [] })).status).toBe(201)
  })

  it('PUT /notes/:id updates the content; 404 when missing', async () => {
    const found = harness((call) => (call.method === 'PATCH' ? ok([{ id: N1 }]) : undefined))
    const res = await found.send('PUT', `/api/notes/${N1}`, { content: 'nuevo' })
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ id: N1 })
    expect(found.calls[0]!.body).toEqual({ content: 'nuevo' })
    const missing = harness((call) => (call.method === 'PATCH' ? ok([]) : undefined))
    expect((await missing.send('PUT', `/api/notes/${N1}`, { content: 'nuevo' })).status).toBe(404)
  })

  it('DELETE /notes/:id deletes only the note (links cascade, notes inside stay)', async () => {
    const found = harness((call) => (call.method === 'DELETE' ? ok([{ id: N1 }]) : undefined))
    expect((await found.send('DELETE', `/api/notes/${N1}`)).status).toBe(200)
    expect(found.calls).toHaveLength(1)
    expect(found.calls[0]).toMatchObject({ method: 'DELETE', table: 'notes' })
    const missing = harness((call) => (call.method === 'DELETE' ? ok([]) : undefined))
    expect((await missing.send('DELETE', `/api/notes/${N1}`)).status).toBe(404)
  })

  it('POST /notes/:id/links adds each link and skips the ones that already exist', async () => {
    const { send, calls } = harness((call) => {
      if (call.method === 'GET') return ok([{ id: N1 }])
      if (call.table === 'note_links' && call.body && (call.body as { goal_id?: string }).goal_id === G1) return fail(409, '23505', 'duplicate key value violates unique constraint "note_links_uq_goal"')
      return undefined
    })
    const res = await send('POST', `/api/notes/${N1}/links`, { links: [{ goal_id: G1 }, { project_id: P1 }] })
    expect(res.status).toBe(200)
    const inserts = calls.filter((c) => c.method === 'POST')
    expect(inserts.map((c) => c.body)).toEqual([{ note_id: N1, goal_id: G1 }, { note_id: N1, project_id: P1 }])
  })

  it('POST /notes/:id/links stops at a real error and answers 404 for a note that is not yours', async () => {
    const failing = harness((call) => {
      if (call.method === 'GET') return ok([{ id: N1 }])
      return call.method === 'POST' ? fail(400, 'P0001', 'Ciclo de notas.') : undefined
    })
    const res = await failing.send('POST', `/api/notes/${N1}/links`, { links: [{ parent_note_id: N2 }, { goal_id: G1 }] })
    expect(res.status).toBe(400)
    expect(failing.calls.filter((c) => c.method === 'POST')).toHaveLength(1)
    const missing = harness()
    expect((await missing.send('POST', `/api/notes/${N1}/links`, { links: [{ goal_id: G1 }] })).status).toBe(404)
    const empty = harness()
    expect((await empty.send('POST', `/api/notes/${N1}/links`, { links: [] })).status).toBe(200) // nothing to link: no-op
    expect(empty.calls).toHaveLength(0)
  })

  it('DELETE /note-links/:id', async () => {
    const found = harness((call) => (call.method === 'DELETE' ? ok([{ id: N1 }]) : undefined))
    expect((await found.send('DELETE', `/api/note-links/${N1}`)).status).toBe(200)
    expect(found.calls[0]).toMatchObject({ method: 'DELETE', table: 'note_links' })
    const missing = harness((call) => (call.method === 'DELETE' ? ok([]) : undefined))
    expect((await missing.send('DELETE', `/api/note-links/${N1}`)).status).toBe(404)
  })
})
