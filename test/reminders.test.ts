import { describe, expect, it } from 'vitest'

import { G1, harness, I1, I2, ok, P1, query } from './helpers.js'

const json = async (res: Response) => (await res.json()) as Record<string, unknown>
const created = (call: { method: string }) => (call.method === 'POST' ? ok([{ id: G1 }]) : undefined)

describe('task reminders', () => {
  const task = { name: 'Cita', temporality: 'daily', start_date: '2026-12-20', start_time: '18:30' }

  it('POST /goals sends remind_minutes', async () => {
    const { send, calls } = harness(created)
    expect((await send('POST', '/api/goals', { ...task, remind_minutes: 15 })).status).toBe(201)
    expect(calls[0]!.body).toMatchObject({ remind_minutes: 15 })
  })

  it('PUT /goals/:id with remind_minutes null clears it; without the key keeps it', async () => {
    const cleared = harness((call) => (call.method === 'PATCH' ? ok([{ id: G1 }]) : undefined))
    await cleared.send('PUT', `/api/goals/${G1}`, { ...task, remind_minutes: null })
    expect(cleared.calls[0]!.body).toMatchObject({ remind_minutes: null })
    const kept = harness((call) => (call.method === 'PATCH' ? ok([{ id: G1 }]) : undefined))
    await kept.send('PUT', `/api/goals/${G1}`, task)
    expect(kept.calls[0]!.body).not.toHaveProperty('remind_minutes')
  })

  it.each([10081, -1, 1.5, '15'])('POST /goals rejects remind_minutes %j', async (value) => {
    const { send, calls } = harness(created)
    const res = await send('POST', '/api/goals', { ...task, remind_minutes: value })
    expect(res.status).toBe(400)
    expect((await json(res)).error).toMatch(/aviso\.$/)
    expect(calls).toHaveLength(0)
  })
})

describe('project task time and reminders', () => {
  const body = {
    name: 'P', code: 'AB-1',
    items: [
      { id: I1, parent_id: null, kind: 'task', name: 'Llamar', weight: 50, status: 'pending', due_date: '2026-12-21', due_time: '08:00', remind_minutes: 60 },
      { id: I2, parent_id: null, kind: 'task', name: 'Sin hora', weight: 50, status: 'pending', due_date: null },
    ],
  }

  it('sends due_time and remind_minutes on every item (null when missing) so the upsert never drops them', async () => {
    const { send, calls } = harness((call) => (call.method === 'PATCH' ? ok([{ id: P1 }]) : undefined))
    expect((await send('PUT', `/api/projects/${P1}`, body)).status).toBe(200)
    const rows = calls.find((call) => call.method === 'POST' && call.table === 'project_items')!.body as Record<string, unknown>[]
    expect(rows[0]).toMatchObject({ due_time: '08:00', remind_minutes: 60 })
    expect(rows[1]).toMatchObject({ due_time: null, remind_minutes: null })
  })

  it('an item sent without due_time/remind_minutes (older apps) keeps the stored ones; null clears them', async () => {
    const { send, calls } = harness((call) => {
      if (call.method === 'PATCH') return ok([{ id: P1 }])
      if (call.method === 'GET' && call.table === 'project_items') {
        return ok([
          { id: I1, status: 'pending', completed_at: null, due_time: '09:00:00', remind_minutes: 30 },
          { id: I2, status: 'pending', completed_at: null, due_time: '10:00:00', remind_minutes: 5 },
        ])
      }
      return undefined
    })
    const legacy = { name: 'P', code: 'AB-1', items: [
      { id: I1, parent_id: null, kind: 'task', name: 'Llamar', weight: 50, status: 'pending', due_date: '2026-12-21' },
      { id: I2, parent_id: null, kind: 'task', name: 'Sin hora', weight: 50, status: 'pending', due_date: '2026-12-21', due_time: null, remind_minutes: null },
    ] }
    expect((await send('PUT', `/api/projects/${P1}`, legacy)).status).toBe(200)
    const get = calls.find((call) => call.method === 'GET' && call.table === 'project_items')!
    expect(query(get).select).toContain('due_time')
    const rows = calls.find((call) => call.method === 'POST' && call.table === 'project_items')!.body as Record<string, unknown>[]
    expect(rows[0]).toMatchObject({ due_time: '09:00:00', remind_minutes: 30 })
    expect(rows[1]).toMatchObject({ due_time: null, remind_minutes: null })
  })

  it.each([{ due_time: '25:00' }, { due_time: '8:00' }, { remind_minutes: 99999 }])('rejects item %j', async (patch) => {
    const { send, calls } = harness()
    const res = await send('POST', '/api/projects', { ...body, items: [{ ...body.items[0], ...patch }] })
    expect(res.status).toBe(400)
    expect(calls).toHaveLength(0)
  })
})

describe('push subscriptions', () => {
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'BPub', auth: 'sec' }, user_agent: 'Firefox' }

  it('POST /push/subscriptions upserts by endpoint with the user token', async () => {
    const { send, calls } = harness()
    const res = await send('POST', '/api/push/subscriptions', subscription)
    expect(res.status).toBe(201)
    expect(await json(res)).toEqual({ ok: true })
    expect(calls[0]).toMatchObject({ method: 'POST', table: 'push_subscriptions', token: 'token-1' })
    expect(query(calls[0]!)).toEqual({ on_conflict: 'endpoint' })
    expect(calls[0]!.prefer).toContain('resolution=merge-duplicates')
    expect(calls[0]!.body).toEqual({ endpoint: subscription.endpoint, p256dh: 'BPub', auth: 'sec', user_agent: 'Firefox' })
  })

  it.each([
    [{ ...subscription, endpoint: 'http://insecure.example/push' }],
    [{ ...subscription, endpoint: 'no es una url' }],
    [{ ...subscription, endpoint: `https://x.example/${'a'.repeat(1000)}` }],
    [{ ...subscription, keys: { p256dh: '', auth: 'sec' } }],
    [{ endpoint: subscription.endpoint }],
  ])('POST /push/subscriptions rejects %#', async (invalid) => {
    const { send, calls } = harness()
    expect((await send('POST', '/api/push/subscriptions', invalid)).status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it('DELETE /push/subscriptions removes it by endpoint', async () => {
    const { send, calls } = harness()
    const res = await send('DELETE', '/api/push/subscriptions', { endpoint: subscription.endpoint })
    expect(res.status).toBe(200)
    expect(calls[0]).toMatchObject({ method: 'DELETE', table: 'push_subscriptions' })
    expect(query(calls[0]!)).toEqual({ endpoint: `eq.${subscription.endpoint}` })
  })

  it('requires a session', async () => {
    const { send } = harness()
    expect((await send('POST', '/api/push/subscriptions', subscription, null)).status).toBe(401)
  })
})
