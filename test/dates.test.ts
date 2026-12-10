import { describe, expect, it } from 'vitest'

import { addDays, addMonths, dateInZone, dayOfMonth, daysInMonthOf, diffDays, isIsoDate, isoWeekday, todayIn } from '../src/core/dates.js'

describe('dates', () => {
  it('adds and subtracts days across months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })

  it('diffs days', () => {
    expect(diffDays('2026-01-01', '2026-12-07')).toBe(340)
    expect(diffDays('2026-12-07', '2026-12-01')).toBe(-6)
  })

  it('knows the ISO weekday (1 = Monday … 7 = Sunday)', () => {
    expect(isoWeekday('2026-12-07')).toBe(1)
    expect(isoWeekday('2026-12-13')).toBe(7)
  })

  it('knows day of month and days in month', () => {
    expect(dayOfMonth('2026-12-07')).toBe(7)
    expect(daysInMonthOf('2026-02-10')).toBe(28)
    expect(daysInMonthOf('2028-02-10')).toBe(29)
    expect(daysInMonthOf('2026-04-01')).toBe(30)
  })

  it('adds months clamping the day', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15')
  })

  it('validates ISO dates', () => {
    expect(isIsoDate('2026-02-28')).toBe(true)
    expect(isIsoDate('2026-02-30')).toBe(false)
    expect(isIsoDate('2026-2-3')).toBe(false)
    expect(isIsoDate(undefined)).toBe(false)
    expect(isIsoDate(20260101)).toBe(false)
  })

  it('computes today in a time zone', () => {
    const instant = new Date('2026-12-07T23:30:00Z')
    expect(todayIn('Europe/Madrid', instant)).toBe('2026-12-08')
    expect(todayIn('UTC', instant)).toBe('2026-12-07')
  })

  it('converts a timestamp to a date in a time zone', () => {
    expect(dateInZone('2026-12-07T23:30:00+00:00', 'Europe/Madrid')).toBe('2026-12-08')
    expect(dateInZone('2026-12-07T08:00:00Z', 'Europe/Madrid')).toBe('2026-12-07')
  })
})
