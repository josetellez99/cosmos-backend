import { describe, expect, it, vi } from 'vitest'

import { dueJobs, runDueJobs, type Job } from '../src/registry.js'

const job = (name: string, schedule: Job['schedule'], run: Job['run'] = async () => 'ok'): Job => ({ name, schedule, run })

describe('dueJobs', () => {
  it('an every-minute job is always due', () => {
    const every = job('every', { kind: 'every-minute' })
    expect(dueJobs([every], new Date('2026-12-19T13:37:00Z'))).toEqual([every])
  })

  it('a daily 07:00 job is due only at 07:00 Madrid time, in winter and in summer', () => {
    const daily = job('daily', { kind: 'daily', at: '07:00' })
    expect(dueJobs([daily], new Date('2026-12-19T06:00:00Z'))).toEqual([daily]) // CET = UTC+1
    expect(dueJobs([daily], new Date('2026-12-19T07:00:00Z'))).toEqual([])
    expect(dueJobs([daily], new Date('2026-07-01T05:00:00Z'))).toEqual([daily]) // CEST = UTC+2
    expect(dueJobs([daily], new Date('2026-07-01T05:01:00Z'))).toEqual([])
  })
})

describe('runDueJobs', () => {
  it('a failing job does not stop the others and is reported', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const later = vi.fn(async () => ({ sent: 1 }))
    const results = await runDueJobs(
      [job('broken', { kind: 'every-minute' }, async () => { throw new Error('boom') }), job('later', { kind: 'every-minute' }, later)],
      {},
      new Date('2026-12-19T10:00:00Z'),
    )
    expect(later).toHaveBeenCalledOnce()
    expect(results).toEqual([
      { name: 'broken', ok: false, error: 'boom' },
      { name: 'later', ok: true, result: { sent: 1 } },
    ])
  })
})
