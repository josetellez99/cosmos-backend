import { describe, expect, it } from 'vitest'

import { harness, ok, type Call } from './helpers.js'

const H_WEEK = '11111111-1111-4111-8111-111111111111'
const H_FREQ = '22222222-2222-4222-8222-222222222222'
const T1 = '33333333-3333-4333-8333-333333333333'
const T2 = '44444444-4444-4444-8444-444444444444'
const T3 = '55555555-5555-4555-8555-555555555555'

const habit = (id: string, patch: Record<string, unknown>) => ({
  id, name: id, description: null, icon: 'run', schedule_type: 'weekdays', weekdays: [], month_days: [], interval_days: null,
  freq_times: null, freq_period_days: null, start_date: '2026-11-30', end_date: null, archived: false, ...patch,
})

const rows: Record<string, unknown[]> = {
  // Mondays and Wednesdays; frequency 1 time every 7 days (cycles start on Monday 30 Nov)
  habits: [habit(H_WEEK, { weekdays: [1, 3] }), habit(H_FREQ, { schedule_type: 'frequency', freq_times: 1, freq_period_days: 7 })],
  habit_logs: [
    { habit_id: H_WEEK, log_date: '2026-12-07' },
    { habit_id: H_WEEK, log_date: '2026-12-08' }, // logged on a non-scheduled day: still listed, as done
    { habit_id: H_FREQ, log_date: '2026-12-08' },
  ],
  goals: [
    { id: T1, start_date: '2026-12-07', start_time: null, completed_at: null, created_at: '2026-12-01T08:00:00Z' },
    { id: T2, start_date: '2026-12-07', start_time: '09:00:00', completed_at: '2026-12-07T10:00:00Z', created_at: '2026-12-02T08:00:00Z' },
    { id: T3, start_date: '2026-12-09', start_time: null, completed_at: null, created_at: '2026-12-02T08:00:00Z' },
  ],
}
const responder = (call: Call) => (call.method === 'GET' ? ok(rows[call.table] ?? []) : undefined)
const query = (call: Call) => Object.fromEntries(call.params ?? [])

describe('GET /api/calendar', () => {
  it('lists, per day, due or logged habits with `done` and the tasks of the day ordered by time', async () => {
    const { send, calls } = harness(responder)
    const res = await send('GET', '/api/calendar?from=2026-12-07&to=2026-12-10')
    expect(res.status).toBe(200)
    const body = (await res.json()) as { from: string; to: string; days: { date: string; habits: { id: string; done: boolean }[]; tasks: { id: string; done: boolean }[] }[] }
    expect(body.from).toBe('2026-12-07')
    expect(body.days.map((d) => d.date)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'])
    const [mon, tue, wed, thu] = body.days
    expect(mon!.habits).toEqual([{ id: H_WEEK, done: true }, { id: H_FREQ, done: false }])
    expect(mon!.tasks).toEqual([{ id: T2, done: true }, { id: T1, done: false }])
    expect(tue!.habits).toEqual([{ id: H_WEEK, done: true }, { id: H_FREQ, done: true }])
    expect(wed!.habits).toEqual([{ id: H_WEEK, done: false }]) // frequency met this cycle: no longer due
    expect(wed!.tasks).toEqual([{ id: T3, done: false }])
    expect(thu).toEqual({ date: '2026-12-10', habits: [], tasks: [] })

    const goals = calls.find((c) => c.table === 'goals')!
    expect(query(goals)).toMatchObject({ temporality: 'eq.daily', archived: 'is.false', and: '(start_date.gte.2026-12-07,start_date.lte.2026-12-10)' })
    expect(query(calls.find((c) => c.table === 'habit_logs')!).log_date).toBe('lte.2026-12-10')
    expect(calls.every((c) => c.method === 'GET' && c.token === 'token-1')).toBe(true)
  })

  it.each([
    ['', 'missing dates'],
    ['?from=2026-12-07', 'missing to'],
    ['?from=2026-12-10&to=2026-12-07', 'reversed'],
    ['?from=2026-01-01&to=2026-12-31', 'too long'],
    ['?from=2026-02-30&to=2026-03-02', 'invalid date'],
  ])('answers 400 without querying the database (%s: %s)', async (qs) => {
    const { send, calls } = harness(responder)
    const res = await send('GET', `/api/calendar${qs}`)
    expect(res.status).toBe(400)
    expect(calls).toHaveLength(0)
  })
})
