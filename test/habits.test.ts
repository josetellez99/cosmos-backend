import { describe, expect, it } from 'vitest'

import { addDays } from '../src/core/dates.js'
import { habitStats, isScheduled } from '../src/domain/habits.js'
import type { HabitRow } from '../src/domain/types.js'

const base: HabitRow = {
  id: 'h1',
  name: 'Hábito',
  description: null,
  icon: 'star',
  schedule_type: 'weekdays',
  weekdays: [],
  month_days: [],
  interval_days: null,
  freq_times: null,
  freq_period_days: null,
  start_date: '2026-11-01',
  end_date: null,
  archived: false,
}
const habit = (patch: Partial<HabitRow>): HabitRow => ({ ...base, ...patch })
const TODAY = '2026-12-07' // Monday

describe('isScheduled', () => {
  it('weekdays: matches the ISO weekday inside the range', () => {
    const h = habit({ weekdays: [1, 3, 5] })
    expect(isScheduled(h, '2026-12-07')).toBe(true) // Mon
    expect(isScheduled(h, '2026-12-08')).toBe(false) // Tue
    expect(isScheduled(h, '2026-10-26')).toBe(false) // Mon before start
  })

  it('respects end_date inclusively', () => {
    const h = habit({ weekdays: [1], end_date: '2026-12-07' })
    expect(isScheduled(h, '2026-12-07')).toBe(true)
    expect(isScheduled(h, '2026-12-14')).toBe(false)
  })

  it('monthdays: matches the day, and falls back to the last day of short months', () => {
    const h = habit({ schedule_type: 'monthdays', month_days: [31], start_date: '2026-01-01' })
    expect(isScheduled(h, '2026-12-31')).toBe(true)
    expect(isScheduled(h, '2026-04-30')).toBe(true)
    expect(isScheduled(h, '2026-04-29')).toBe(false)
    expect(isScheduled(h, '2026-02-28')).toBe(true)
    const fifteenth = habit({ schedule_type: 'monthdays', month_days: [1, 15], start_date: '2026-01-01' })
    expect(isScheduled(fifteenth, '2026-02-28')).toBe(false)
  })

  it('interval: every N days counted from start_date', () => {
    const h = habit({ schedule_type: 'interval', interval_days: 3, start_date: '2026-12-01' })
    expect(isScheduled(h, '2026-12-01')).toBe(true)
    expect(isScheduled(h, '2026-12-02')).toBe(false)
    expect(isScheduled(h, '2026-12-04')).toBe(true)
    expect(isScheduled(h, '2026-11-28')).toBe(false)
  })

  it('frequency habits are never scheduled on a fixed day', () => {
    const h = habit({ schedule_type: 'frequency', freq_times: 3, freq_period_days: 7 })
    expect(isScheduled(h, TODAY)).toBe(false)
  })
})

describe('habitStats (scheduled habits)', () => {
  const daily = habit({ schedule_type: 'interval', interval_days: 1, start_date: '2026-12-01' })
  const logs = (...dates: string[]) => new Set(dates)

  it('a habit due today and not done yet does not break the streak or count as expected', () => {
    const stats = habitStats(daily, logs('2026-12-04', '2026-12-05', '2026-12-06'), TODAY)
    expect(stats.due_today).toBe(true)
    expect(stats.done_today).toBe(false)
    expect(stats.streak).toBe(3)
    expect(stats.expected).toBe(6) // 1..6 Dec
    expect(stats.done).toBe(3)
    expect(stats.progress).toBe(0.5)
    expect(stats.cycle).toBeNull()
  })

  it('a done day today extends the streak and counts as expected', () => {
    const stats = habitStats(daily, logs('2026-12-05', '2026-12-06', TODAY), TODAY)
    expect(stats.done_today).toBe(true)
    expect(stats.streak).toBe(3)
    expect(stats.expected).toBe(7)
    expect(stats.done).toBe(3)
  })

  it('a missed scheduled day resets the streak', () => {
    const stats = habitStats(daily, logs('2026-12-03', '2026-12-05', '2026-12-06'), TODAY)
    expect(stats.streak).toBe(2)
  })

  it('only scheduled days count: unscheduled days in between do not break the streak', () => {
    const mwf = habit({ weekdays: [1, 3, 5], start_date: '2026-11-01' })
    // Mon 7 (today, pending), Fri 4, Wed 2, Mon 30 Nov done; Fri 27 Nov missed
    const stats = habitStats(mwf, logs('2026-12-04', '2026-12-02', '2026-11-30'), TODAY)
    expect(stats.streak).toBe(3)
  })

  it('a habit not scheduled today is not due and has no progress before it starts', () => {
    const tue = habit({ weekdays: [2], start_date: '2026-12-08' })
    const stats = habitStats(tue, logs(), TODAY)
    expect(stats.due_today).toBe(false)
    expect(stats.expected).toBe(0)
    expect(stats.progress).toBeNull()
    expect(stats.streak).toBe(0)
  })

  it('progress is capped at 1 and extra logs on unscheduled days are ignored', () => {
    const mon = habit({ weekdays: [1], start_date: '2026-11-30' })
    const stats = habitStats(mon, logs('2026-11-30', '2026-12-01', '2026-12-02', TODAY), TODAY)
    expect(stats.done).toBe(2)
    expect(stats.expected).toBe(2)
    expect(stats.progress).toBe(1)
  })

  it('recent_logs lists logged dates up to the reference day within 26 weeks', () => {
    const old = addDays(TODAY, -200)
    const recent = addDays(TODAY, -30)
    const stats = habitStats(daily, logs(old, recent, TODAY, addDays(TODAY, 3)), TODAY)
    expect(stats.recent_logs).toEqual([recent, TODAY])
  })

  it('an ended habit stops counting at its end date', () => {
    const ended = habit({ schedule_type: 'interval', interval_days: 1, start_date: '2026-12-01', end_date: '2026-12-03' })
    const stats = habitStats(ended, logs('2026-12-01', '2026-12-02', '2026-12-03'), TODAY)
    expect(stats.due_today).toBe(false)
    expect(stats.expected).toBe(3)
    expect(stats.done).toBe(3)
    expect(stats.progress).toBe(1)
  })
})

describe('habitStats (frequency habits)', () => {
  // 3 times every 7 days, cycles anchored at start_date (Mon 2 Nov 2026): …, 30 Nov–6 Dec, 7–13 Dec
  const gym = habit({ schedule_type: 'frequency', freq_times: 3, freq_period_days: 7, start_date: '2026-11-02' })
  const logs = (...dates: string[]) => new Set(dates)

  it('reports the current cycle and days left', () => {
    const stats = habitStats(gym, logs('2026-12-07'), TODAY)
    expect(stats.cycle).toEqual({ done: 1, target: 3, days_left: 6 })
    expect(stats.done_today).toBe(true)
  })

  it('days_left is 0 on the last day of the cycle', () => {
    const stats = habitStats(gym, logs(), '2026-12-13')
    expect(stats.cycle).toEqual({ done: 0, target: 3, days_left: 0 })
  })

  it('is due while the cycle target is not met, or when it was done today', () => {
    expect(habitStats(gym, logs('2026-12-07', '2026-12-08'), '2026-12-09').due_today).toBe(true)
    expect(habitStats(gym, logs('2026-12-07', '2026-12-08', '2026-12-09'), '2026-12-10').due_today).toBe(false)
    expect(habitStats(gym, logs('2026-12-07', '2026-12-08', '2026-12-10'), '2026-12-10').due_today).toBe(true)
  })

  it('streak counts consecutive met cycles (the open one counts only once met)', () => {
    // cycle 30 Nov–6 Dec met (3), cycle 23–29 Nov met (3), cycle 16–22 Nov missed (2); current 7–13 Dec not met
    const l = logs('2026-11-30', '2026-12-02', '2026-12-04', '2026-11-23', '2026-11-25', '2026-11-27', '2026-11-16', '2026-11-18')
    expect(habitStats(gym, l, TODAY).streak).toBe(2)
    expect(habitStats(gym, new Set([...l, '2026-12-07', '2026-12-08', '2026-12-09']), '2026-12-09').streak).toBe(3)
  })

  it('done/expected: closed cycles expect the full target, the open one only what is done', () => {
    // 5 closed cycles (2 Nov … 6 Dec) → 15 expected; done: 3 + 3 + 2 + 0 + 0 = 8; open cycle: 1 log
    const l = logs('2026-11-30', '2026-12-02', '2026-12-04', '2026-11-23', '2026-11-25', '2026-11-27', '2026-11-16', '2026-11-18', '2026-12-07')
    const stats = habitStats(gym, l, TODAY)
    expect(stats.expected).toBe(16)
    expect(stats.done).toBe(9)
    expect(stats.progress).toBeCloseTo(9 / 16, 5)
  })

  it('extra logs beyond the target in a cycle do not inflate done', () => {
    const l = logs('2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06')
    const stats = habitStats(gym, l, '2026-11-09')
    expect(stats.done).toBe(3)
    expect(stats.expected).toBe(3)
  })

  it('has no cycle before the habit starts', () => {
    const stats = habitStats(gym, logs(), '2026-10-01')
    expect(stats.cycle).toBeNull()
    expect(stats.due_today).toBe(false)
  })
})
