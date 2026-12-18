import { describe, expect, it } from 'vitest'

import { createApp } from '../src/create-app.js'
import { fail, G1, G2, H1, harness, ok, query, type Call } from './helpers.js'

const json = async (res: Response) => (await res.json()) as Record<string, unknown>

describe('access', () => {
  it('/health is public and says the app is configured', async () => {
    const { send } = harness()
    const res = await send('GET', '/health', undefined, null)
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ status: 'ok', configured: true, missing: [] })
  })

  it('/api/health works too', async () => {
    const res = await harness().send('GET', '/api/health', undefined, null)
    expect(res.status).toBe(200)
  })

  it('rejects API calls without a bearer token before touching the database', async () => {
    const { send, calls } = harness()
    const res = await send('GET', '/api/state?today=2026-12-07', undefined, null)
    expect(res.status).toBe(401)
    expect(typeof (await json(res)).error).toBe('string')
    expect(calls).toHaveLength(0)
  })

  it('rejects an Authorization header that is not a bearer token', async () => {
    const { app, calls } = harness()
    const res = await app.request('/api/state?today=2026-12-07', { headers: { Authorization: 'Basic abc' } })
    expect(res.status).toBe(401)
    expect(calls).toHaveLength(0)
  })

  it('unknown routes answer a JSON 404', async () => {
    const res = await harness().send('GET', '/api/nope')
    expect(res.status).toBe(404)
    expect(await json(res)).toEqual({ error: 'No encontrado.' })
  })

  it('answers 503 and reports the missing configuration while it is incomplete', async () => {
    const app = createApp({ runtime: null, missing: ['SUPABASE_URL'] })
    const api = await app.request('/api/state?today=2026-12-07', { headers: { Authorization: 'Bearer t' } })
    expect(api.status).toBe(503)
    expect(String((await json(api)).error)).toContain('SUPABASE_URL')
    const health = await app.request('/health')
    expect(await json(health)).toEqual({ status: 'ok', configured: false, missing: ['SUPABASE_URL'] })
  })

  it('does not accept a malformed JSON body', async () => {
    const { app } = harness()
    const res = await app.request('/api/goals', { method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: '{nope' })
    expect(res.status).toBe(400)
    expect(typeof (await json(res)).error).toBe('string')
  })
})

describe('GET /api/state', () => {
  const rowsByTable: Record<string, unknown[]> = {
    goals: [
      {
        id: G1, name: 'Meta', description: null, color: 'lavanda', temporality: 'yearly', start_date: '2026-01-01', end_date: '2026-12-31',
        start_time: null, end_time: null, location: null, completed_at: null, archived: false, created_at: '2026-01-01T09:00:00+00:00',
      },
    ],
    habits: [
      {
        id: H1, name: 'Leer', description: null, icon: 'read', schedule_type: 'interval', weekdays: [], month_days: [], interval_days: 1,
        freq_times: null, freq_period_days: null, start_date: '2026-12-01', end_date: null, archived: false,
      },
    ],
    habit_logs: [{ habit_id: H1, log_date: '2026-12-07' }],
  }
  const responder = (call: Call) => (call.method === 'GET' ? ok(rowsByTable[call.table] ?? []) : undefined)

  it('reads the ten tables with the user token and answers the computed state', async () => {
    const { send, calls } = harness(responder)
    const res = await send('GET', '/api/state?today=2026-12-07')
    expect(res.status).toBe(200)
    const body = (await json(res)) as { today: string; goals: { id: string; active_today: boolean }[]; habits: { id: string; done_today: boolean; streak: number }[] }
    expect(body.today).toBe('2026-12-07')
    expect(body.goals[0]).toMatchObject({ id: G1, active_today: true })
    expect(body.habits[0]).toMatchObject({ id: H1, done_today: true, streak: 1 })
    expect(new Set(calls.map((c) => c.table))).toEqual(
      new Set(['goals', 'goal_children', 'habits', 'habit_logs', 'systems', 'system_habits', 'projects', 'project_items', 'notes', 'note_links']),
    )
    expect(calls.every((c) => c.method === 'GET' && c.token === 'token-1')).toBe(true)
    expect(calls.every((c) => query(c).order && query(c).select)).toBe(true)
  })

  it('computes the state for `date` when given (Inicio shows another day)', async () => {
    const { send } = harness(responder)
    const body = (await json(await send('GET', '/api/state?today=2026-12-07&date=2026-12-06'))) as { today: string; habits: { done_today: boolean }[] }
    expect(body.today).toBe('2026-12-06')
    expect(body.habits[0]!.done_today).toBe(false)
  })

  it('falls back to today in the configured time zone when the query has no date', async () => {
    const { send } = harness(responder)
    expect((await json(await send('GET', '/api/state'))).today).toBe('2026-12-07')
  })

  it.each(['today=2026-13-01', 'today=hoy', 'today=2026-12-07&date=2026-02-30'])('rejects an invalid date (%s)', async (qs) => {
    const { send, calls } = harness(responder)
    const res = await send('GET', `/api/state?${qs}`)
    expect(res.status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it('pages through tables with more than 1000 rows', async () => {
    const make = (n: number, offset: number) => Array.from({ length: n }, (_, i) => ({ habit_id: H1, log_date: `d${offset + i}` }))
    const { send, calls } = harness((call) => {
      if (call.method !== 'GET') return undefined
      if (call.table !== 'habit_logs') return ok([])
      const offset = Number(query(call).offset)
      return ok(offset === 0 ? make(1000, 0) : make(3, 1000))
    })
    const res = await send('GET', '/api/state?today=2026-12-07')
    expect(res.status).toBe(200)
    const logCalls = calls.filter((c) => c.table === 'habit_logs')
    expect(logCalls.map((c) => [query(c).limit, query(c).offset])).toEqual([['1000', '0'], ['1000', '1000']])
  })

  it('passes a 401 from the database through so the app refreshes its token', async () => {
    const { send } = harness(() => fail(401, 'PGRST301', 'JWT expired'))
    const res = await send('GET', '/api/state?today=2026-12-07')
    expect(res.status).toBe(401)
    expect(typeof (await json(res)).error).toBe('string')
  })

  it('answers 503 when the database is unavailable', async () => {
    const { send } = harness(() => fail(503, 'db_unavailable', 'x'))
    const res = await send('GET', '/api/state?today=2026-12-07')
    expect(res.status).toBe(503)
    expect(typeof (await json(res)).error).toBe('string')
  })
})

describe('database error mapping', () => {
  const via = async (result: ReturnType<typeof fail>) => {
    const { send } = harness((call) => (call.method === 'POST' ? result : undefined))
    const res = await send('POST', '/api/goals', { name: 'x', temporality: 'daily' })
    return { status: res.status, error: (await json(res)).error }
  }

  it('translates check constraints', async () => {
    expect(await via(fail(400, '23514', 'new row for relation "goals" violates check constraint "goals_dates_chk"'))).toEqual({
      status: 400,
      error: 'La fecha de fin no puede ser anterior a la de inicio.',
    })
  })

  it('passes trigger messages through', async () => {
    expect(await via(fail(400, 'P0001', 'Una meta diaria no puede tener hijos.'))).toEqual({ status: 400, error: 'Una meta diaria no puede tener hijos.' })
  })

  it('maps foreign key and unique violations to 409', async () => {
    expect((await via(fail(409, '23503', 'violates foreign key constraint'))).status).toBe(409)
    expect((await via(fail(409, '23505', 'duplicate key value violates unique constraint "projects_code_unique"'))).error).toBe('Ya existe un proyecto con ese código.')
  })

  it('never leaks raw database messages for unknown errors', async () => {
    expect((await via(fail(400, 'XX000', 'relation "secret" does not exist'))).error).toBe('No se pudo completar la operación.')
  })
})

describe('goals', () => {
  it('POST /goals creates a task with explicit nulls and no children call', async () => {
    const { send, calls } = harness((call) => (call.method === 'POST' && call.table === 'goals' ? ok([{ id: G1 }]) : undefined))
    const res = await send('POST', '/api/goals', {
      name: ' Llamar al dentista ', description: null, color: 'rosa', temporality: 'daily', start_date: null, end_date: null, start_time: '09:30', end_time: null, location: ' https://maps.app.goo.gl/abc ', children: [],
    })
    expect(res.status).toBe(201)
    expect(await json(res)).toEqual({ id: G1 })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ method: 'POST', table: 'goals', token: 'token-1' })
    expect(calls[0]!.body).toEqual({
      name: 'Llamar al dentista', description: null, color: 'rosa', temporality: 'daily', start_date: null, end_date: null, start_time: '09:30', end_time: null, location: 'https://maps.app.goo.gl/abc',
    })
    expect(calls[0]!.prefer).toContain('return=representation')
  })

  it('POST /goals with children inserts them in order, one column per child type', async () => {
    const { send, calls } = harness((call) => (call.method === 'POST' && call.table === 'goals' ? ok([{ id: G1 }]) : undefined))
    const res = await send('POST', '/api/goals', {
      name: 'Meta', description: 'd', color: null, temporality: 'yearly', start_date: '2026-01-01', end_date: '2026-12-31',
      children: [{ child_type: 'habit', child_id: H1, weight: 60 }, { child_type: 'goal', child_id: G2, weight: 40 }],
    })
    expect(res.status).toBe(201)
    expect('color' in (calls[0]!.body as object)).toBe(false) // null color → database default
    expect(calls[1]).toMatchObject({ method: 'POST', table: 'goal_children' })
    expect(calls[1]!.body).toEqual([
      { goal_id: G1, child_type: 'habit', child_habit_id: H1, weight: 60, position: 0 },
      { goal_id: G1, child_type: 'goal', child_goal_id: G2, weight: 40, position: 1 },
    ])
  })

  it('POST /goals removes the goal when its children are rejected', async () => {
    const { send, calls } = harness((call) => {
      if (call.method === 'POST' && call.table === 'goals') return ok([{ id: G1 }])
      if (call.table === 'goal_children') return fail(400, 'P0001', 'Un objetivo hijo no puede tener mayor temporalidad que su padre.')
      return undefined
    })
    const res = await send('POST', '/api/goals', { name: 'Meta', temporality: 'weekly', children: [{ child_type: 'goal', child_id: G2, weight: 100 }] })
    expect(res.status).toBe(400)
    expect((await json(res)).error).toBe('Un objetivo hijo no puede tener mayor temporalidad que su padre.')
    const last = calls.at(-1)!
    expect(last).toMatchObject({ method: 'DELETE', table: 'goals' })
    expect(query(last)).toEqual({ id: `eq.${G1}` })
  })

  it.each([
    [{ name: '' }],
    [{ name: 'x', temporality: 'decadal' }],
    [{ name: 'x', start_date: '2026-02-30' }],
    [{ name: 'x', start_time: '9am' }],
    [{ name: 'x', children: [{ child_type: 'goal', child_id: 'nope', weight: 10 }] }],
    [{ name: 'x', children: [{ child_type: 'goal', child_id: G2, weight: 101 }] }],
    [{}],
  ])('POST /goals rejects invalid input %j without touching the database', async (body) => {
    const { send, calls } = harness()
    const res = await send('POST', '/api/goals', body)
    expect(res.status).toBe(400)
    expect(typeof (await json(res)).error).toBe('string')
    expect(calls).toHaveLength(0)
  })

  it('PUT /goals/:id patches only the fields sent and leaves children alone when `children` is absent', async () => {
    const { send, calls } = harness((call) => (call.method === 'PATCH' ? ok([{ id: G1 }]) : undefined))
    const res = await send('PUT', `/api/goals/${G1}`, { name: 'Nuevo', description: null, color: 'rosa', temporality: 'daily', start_date: '2026-12-07', end_date: '2026-12-07' })
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ id: G1 })
    expect(calls).toHaveLength(1)
    expect(query(calls[0]!)).toEqual({ id: `eq.${G1}` })
    expect(calls[0]!.body).toMatchObject({ name: 'Nuevo', description: null, color: 'rosa', temporality: 'daily', start_date: '2026-12-07', end_date: '2026-12-07' })
    expect(calls[0]!.body).not.toHaveProperty('start_time')
  })

  it('PUT /goals/:id replaces the children', async () => {
    const { send, calls } = harness((call) => {
      if (call.method === 'PATCH') return ok([{ id: G1 }])
      if (call.method === 'GET') return ok([{ id: 'old', goal_id: G1 }])
      return undefined
    })
    const res = await send('PUT', `/api/goals/${G1}`, { name: 'Meta', children: [{ child_type: 'system', child_id: G2, weight: 100 }] })
    expect(res.status).toBe(200)
    expect(calls.map((c) => `${c.method} ${c.table}`)).toEqual(['PATCH goals', 'GET goal_children', 'DELETE goal_children', 'POST goal_children'])
    expect(calls[3]!.body).toEqual([{ goal_id: G1, child_type: 'system', child_system_id: G2, weight: 100, position: 0 }])
  })

  it('PUT /goals/:id restores the previous children when the new ones are rejected', async () => {
    const old = { id: 'old', goal_id: G1, child_type: 'habit', child_habit_id: H1, weight: 100, position: 0 }
    let inserts = 0
    const { send, calls } = harness((call) => {
      if (call.method === 'PATCH') return ok([{ id: G1 }])
      if (call.method === 'GET') return ok([old])
      if (call.method === 'POST' && ++inserts === 1) return fail(400, 'P0001', 'No válido')
      return undefined
    })
    const res = await send('PUT', `/api/goals/${G1}`, { name: 'Meta', children: [{ child_type: 'goal', child_id: G2, weight: 100 }] })
    expect(res.status).toBe(400)
    expect(calls.at(-1)).toMatchObject({ method: 'POST', table: 'goal_children', body: [old] })
  })

  it('PUT /goals/:id answers 404 when the goal does not exist', async () => {
    const { send } = harness((call) => (call.method === 'PATCH' ? ok([]) : undefined))
    const res = await send('PUT', `/api/goals/${G1}`, { name: 'x' })
    expect(res.status).toBe(404)
    expect(typeof (await json(res)).error).toBe('string')
  })

  it('rejects ids that are not uuids', async () => {
    const { send, calls } = harness()
    expect((await send('PUT', '/api/goals/abc', { name: 'x' })).status).toBe(400)
    expect((await send('DELETE', '/api/goals/abc')).status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it('DELETE /goals/:id deletes (children and links cascade in the database) or answers 404', async () => {
    const found = harness((call) => (call.method === 'DELETE' ? ok([{ id: G1 }]) : undefined))
    expect((await found.send('DELETE', `/api/goals/${G1}`)).status).toBe(200)
    expect(query(found.calls[0]!)).toEqual({ id: `eq.${G1}` })
    const missing = harness((call) => (call.method === 'DELETE' ? ok([]) : undefined))
    expect((await missing.send('DELETE', `/api/goals/${G1}`)).status).toBe(404)
  })

  it('POST /goals/:id/complete sets and clears completed_at', async () => {
    const { send, calls } = harness((call) => (call.method === 'PATCH' ? ok([{ id: G1 }]) : undefined))
    expect((await send('POST', `/api/goals/${G1}/complete`, { completed: true, today: '2026-12-07' })).status).toBe(200)
    expect(calls[0]!.body).toEqual({ completed_at: '2026-12-07T10:00:00.000Z' })
    expect((await send('POST', `/api/goals/${G1}/complete`, { completed: false, today: '2026-12-07' })).status).toBe(200)
    expect(calls[1]!.body).toEqual({ completed_at: null })
    expect(query(calls[1]!)).toEqual({ id: `eq.${G1}` })
  })

  it('POST /goals/:id/complete answers 404 for an unknown goal and 400 without `completed`', async () => {
    const { send } = harness((call) => (call.method === 'PATCH' ? ok([]) : undefined))
    expect((await send('POST', `/api/goals/${G1}/complete`, { completed: true })).status).toBe(404)
    expect((await send('POST', `/api/goals/${G1}/complete`, {})).status).toBe(400)
  })
})
