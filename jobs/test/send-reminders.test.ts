import { describe, expect, it, vi } from 'vitest'

import { dispatchReminders, reminderBody, reminderPayload, sendReminders, type DueReminder } from '../src/jobs/send-reminders.js'

const VAPID = {
  publicKey: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  privateKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  subject: 'mailto:cosmos@example.com',
}
const SUB = (n: string) => ({ endpoint: `https://push.example.net/${n}`, p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' })
const NOW = new Date('2026-12-19T17:15:00Z') // 18:15 en Madrid

const reminder = (patch: Record<string, unknown> = {}): DueReminder => ({
  kind: 'goal', item_id: 'g1', project_id: null, user_id: 'u1', name: 'Cita médico',
  starts_at: '2026-12-19T17:30:00+00:00', remind_minutes: 15, subscriptions: [SUB('a'), SUB('b')], ...patch,
}) as DueReminder

/** Fake network: the Supabase RPCs answer `claimed`; each push endpoint answers its status (201 by default). */
const network = (claimed: unknown[], pushStatus: Record<string, number> = {}) => {
  const calls: { url: string; init: RequestInit }[] = []
  const fetchFn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, init })
    if (url.endsWith('/rest/v1/rpc/claim_due_reminders')) return Response.json(claimed)
    if (url.endsWith('/rest/v1/rpc/forget_push_subscription')) return new Response(null, { status: 204 })
    return new Response(null, { status: pushStatus[url] ?? 201 })
  })
  return { calls, fetchFn: fetchFn as unknown as typeof fetch }
}
const deps = (fetchFn: typeof fetch, patch = {}) => ({ supabaseUrl: 'https://db.example.co', secretKey: 'sb_secret_x', vapid: VAPID, fetchFn, now: () => NOW, ...patch })

describe('reminderBody', () => {
  it.each([
    ['2026-12-19T17:15:00Z', 'Ahora · 18:15'],
    ['2026-12-19T17:14:00Z', 'Ahora · 18:14'],
    ['2026-12-19T17:30:00Z', 'En 15 min · 18:30'],
    ['2026-12-19T18:15:00Z', 'En 1 h · 19:15'],
    ['2026-12-19T18:45:00Z', 'En 90 min · 19:45'],
    ['2026-12-20T17:15:00Z', 'Mañana · 18:15'],
    ['2026-12-22T09:00:00Z', '22 dic · 10:00'],
  ])('starting at %s → %s', (startsAt, expected) => {
    expect(reminderBody(new Date(startsAt), NOW, 'Europe/Madrid')).toBe(expected)
  })
})

describe('reminderPayload', () => {
  it('a task opens its detail; a project task opens its project', () => {
    expect(reminderPayload(reminder(), NOW)).toEqual({ title: 'Cita médico', body: 'En 15 min · 18:30', url: '/metas/g1', tag: 'cosmos-g1' })
    expect(reminderPayload(reminder({ kind: 'project_item', item_id: 'i1', project_id: 'p1' }), NOW)).toMatchObject({ url: '/proyectos/p1', tag: 'cosmos-i1' })
  })
})

describe('dispatchReminders', () => {
  it('does nothing without the secret key or the VAPID private key', async () => {
    const { calls, fetchFn } = network([reminder()])
    expect(await dispatchReminders(deps(fetchFn, { secretKey: '' }))).toEqual({ claimed: 0, sent: 0, forgotten: 0 })
    expect(await dispatchReminders(deps(fetchFn, { vapid: { ...VAPID, privateKey: '' } }))).toEqual({ claimed: 0, sent: 0, forgotten: 0 })
    expect(calls).toHaveLength(0)
  })

  it('claims with the secret key on the cosmos schema and sends one push per subscription', async () => {
    const { calls, fetchFn } = network([reminder()])
    expect(await dispatchReminders(deps(fetchFn))).toEqual({ claimed: 1, sent: 2, forgotten: 0 })
    const claim = calls[0]!
    expect(claim.url).toBe('https://db.example.co/rest/v1/rpc/claim_due_reminders')
    const headers = new Headers(claim.init.headers)
    expect(headers.get('apikey')).toBe('sb_secret_x')
    expect(headers.get('Content-Profile')).toBe('cosmos')
    expect(headers.get('Authorization')).toBeNull() // the new secret keys are not JWTs
    expect(calls.slice(1).map((c) => c.url).sort()).toEqual(['https://push.example.net/a', 'https://push.example.net/b'])
  })

  it('a legacy service_role JWT also goes as bearer', async () => {
    const { calls, fetchFn } = network([])
    await dispatchReminders(deps(fetchFn, { secretKey: 'eyJhbGciOi.x.y' }))
    expect(new Headers(calls[0]!.init.headers).get('Authorization')).toBe('Bearer eyJhbGciOi.x.y')
  })

  it('forgets a subscription the push service answers 410 or 404 for', async () => {
    const { calls, fetchFn } = network([reminder()], { 'https://push.example.net/a': 410 })
    expect(await dispatchReminders(deps(fetchFn))).toEqual({ claimed: 1, sent: 1, forgotten: 1 })
    const forget = calls.find((c) => c.url.endsWith('forget_push_subscription'))!
    expect(JSON.parse(String(forget.init.body))).toEqual({ p_endpoint: 'https://push.example.net/a' })
  })

  it('a project task opens its project; a user without subscriptions sends nothing', async () => {
    const { calls, fetchFn } = network([reminder({ kind: 'project_item', item_id: 'i1', project_id: 'p1', subscriptions: [] })])
    expect(await dispatchReminders(deps(fetchFn))).toEqual({ claimed: 1, sent: 0, forgotten: 0 })
    expect(calls).toHaveLength(1)
  })

  it('a network error on one subscription does not stop the others', async () => {
    const { fetchFn } = network([reminder()])
    const flaky = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/a')) throw new Error('offline')
      return fetchFn(input, init)
    }) as typeof fetch
    expect(await dispatchReminders(deps(flaky))).toEqual({ claimed: 1, sent: 1, forgotten: 0 })
  })

  it('fails loudly when the claim is rejected', async () => {
    const fetchFn = (async () => new Response('{"message":"permission denied"}', { status: 401 })) as typeof fetch
    await expect(dispatchReminders(deps(fetchFn))).rejects.toThrow(/401/)
  })
})

describe('sendReminders job', () => {
  it('runs every minute', () => {
    expect(sendReminders.schedule).toEqual({ kind: 'every-minute' })
    expect(sendReminders.name).toBe('send-reminders')
  })
})
