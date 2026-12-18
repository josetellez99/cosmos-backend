import { describe, expect, it } from 'vitest'

import { completionStamp, markableDays, stampOnDay } from '../src/core/dates.js'
import { G1, harness, ok } from './helpers.js'

const MADRID = 'Europe/Madrid'
const ITEM = '99999999-9999-4999-8999-999999999999'
// 2026-12-14 00:48 in Madrid (UTC+1) = 2026-12-13T23:48Z
const AFTER_MIDNIGHT = '2026-12-13T23:48:00.000Z'
// 2026-12-14 06:00 in Madrid = 05:00Z
const SIX_AM = '2026-12-14T05:00:00.000Z'

describe('grace window to mark the previous day', () => {
  it('markableDays: yesterday stays markable until 06:00 local time', () => {
    expect(markableDays(MADRID, new Date(AFTER_MIDNIGHT))).toEqual(['2026-12-13', '2026-12-14'])
    expect(markableDays(MADRID, new Date('2026-12-14T04:59:59.000Z'))).toEqual(['2026-12-13', '2026-12-14'])
    expect(markableDays(MADRID, new Date(SIX_AM))).toEqual(['2026-12-14'])
    expect(markableDays(MADRID, new Date('2026-12-14T15:00:00.000Z'))).toEqual(['2026-12-14'])
  })

  it('completionStamp: moves the timestamp back to the day it is for, rejects older days', () => {
    expect(completionStamp(undefined, MADRID, new Date(AFTER_MIDNIGHT))!.toISOString()).toBe(AFTER_MIDNIGHT)
    expect(completionStamp('2026-12-14', MADRID, new Date(AFTER_MIDNIGHT))!.toISOString()).toBe(AFTER_MIDNIGHT)
    expect(completionStamp('2026-12-13', MADRID, new Date(AFTER_MIDNIGHT))!.toISOString()).toBe('2026-12-12T23:48:00.000Z')
    expect(completionStamp('2026-12-12', MADRID, new Date(AFTER_MIDNIGHT))).toBeNull()
    expect(completionStamp('2026-12-15', MADRID, new Date(AFTER_MIDNIGHT))).toBeNull()
    expect(completionStamp('2026-12-13', MADRID, new Date(SIX_AM))).toBeNull()
  })

  it('POST /goals/:id/complete with `date` = yesterday inside the window stamps that day', async () => {
    const { send, calls } = harness((call) => (call.method === 'PATCH' ? ok([{ id: G1 }]) : undefined), AFTER_MIDNIGHT)
    const res = await send('POST', `/api/goals/${G1}/complete`, { completed: true, today: '2026-12-14', date: '2026-12-13' })
    expect(res.status).toBe(200)
    expect(calls[0]!.body).toEqual({ completed_at: '2026-12-12T23:48:00.000Z' })
  })

  it('POST /goals/:id/complete accepts any day (tasks can be completed late) and stamps that day', async () => {
    const { send, calls } = harness((call) => (call.method === 'PATCH' ? ok([{ id: G1 }]) : undefined), SIX_AM)
    expect((await send('POST', `/api/goals/${G1}/complete`, { completed: true, date: '2026-12-09' })).status).toBe(200)
    expect(calls[0]!.body).toEqual({ completed_at: '2026-12-09T05:00:00.000Z' })
    expect((await send('POST', `/api/goals/${G1}/complete`, { completed: true, date: '2026-12-20' })).status).toBe(200)
    expect(calls[1]!.body).toEqual({ completed_at: '2026-12-20T05:00:00.000Z' })
  })

  it('stampOnDay: any day, same time of day', () => {
    expect(stampOnDay(undefined, MADRID, new Date(SIX_AM)).toISOString()).toBe(SIX_AM)
    expect(stampOnDay('2026-12-01', MADRID, new Date(SIX_AM)).toISOString()).toBe('2026-12-01T05:00:00.000Z')
  })

  it('PATCH /items/:id keeps the 06:00 rule (only tasks can be completed late)', async () => {
    const inside = harness((call) => (call.method === 'PATCH' ? ok([{ id: ITEM }]) : undefined), AFTER_MIDNIGHT)
    expect((await inside.send('PATCH', `/api/items/${ITEM}`, { status: 'done', date: '2026-12-13' })).status).toBe(200)
    expect(inside.calls[0]!.body).toEqual({ status: 'done', completed_at: '2026-12-12T23:48:00.000Z' })
    const late = harness(undefined, SIX_AM)
    expect((await late.send('PATCH', `/api/items/${ITEM}`, { status: 'done', date: '2026-12-13' })).status).toBe(400)
    expect(late.calls).toHaveLength(0)
  })
})
