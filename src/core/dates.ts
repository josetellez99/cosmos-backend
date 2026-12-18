/** ISO date helpers (YYYY-MM-DD). All arithmetic runs on UTC epoch days, so it never depends on the server's zone. */

const DAY_MS = 86_400_000
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export const epochDay = (iso: string): number => {
  const year = Number(iso.slice(0, 4))
  const month = Number(iso.slice(5, 7))
  const day = Number(iso.slice(8, 10))
  return Math.round(Date.UTC(year, month - 1, day) / DAY_MS)
}

export const fromEpochDay = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10)

export const addDays = (iso: string, days: number): string => fromEpochDay(epochDay(iso) + days)

/** `to - from` in days. */
export const diffDays = (from: string, to: string): number => epochDay(to) - epochDay(from)

/** 1 = Monday … 7 = Sunday. */
export const isoWeekday = (iso: string): number => {
  const weekday = new Date(epochDay(iso) * DAY_MS).getUTCDay()
  return weekday === 0 ? 7 : weekday
}

export const dayOfMonth = (iso: string): number => Number(iso.slice(8, 10))

export const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate()

export const daysInMonthOf = (iso: string): number => daysInMonth(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)))

/** Adds months keeping the day of month, clamped to the last day of the target month. */
export const addMonths = (iso: string, months: number): string => {
  const year = Number(iso.slice(0, 4))
  const month = Number(iso.slice(5, 7)) - 1 + months
  const targetYear = year + Math.floor(month / 12)
  const targetMonth = ((month % 12) + 12) % 12
  const day = Math.min(dayOfMonth(iso), daysInMonth(targetYear, targetMonth + 1))
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** A real calendar date written as YYYY-MM-DD. */
export const isIsoDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false
  return fromEpochDay(epochDay(value)) === value
}

/** YYYY-MM-DD of an instant in a time zone. */
export const todayIn = (timeZone: string, now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

/** YYYY-MM-DD, in a time zone, of a timestamp. */
export const dateInZone = (timestamp: string, timeZone: string): string => todayIn(timeZone, new Date(timestamp))

/** Hours after midnight during which the previous day can still be marked. */
export const GRACE_HOURS = 6

/** Days a completion can be recorded for at `now`: today and, until 06:00, also yesterday. */
export const markableDays = (timeZone: string, now: Date): string[] => {
  const today = todayIn(timeZone, now)
  const shifted = todayIn(timeZone, new Date(now.getTime() - GRACE_HOURS * 3_600_000))
  return shifted === today ? [today] : [shifted, today]
}

/**
 * Timestamp stored for a completion done "for" `date` (default today): `now` moved back the days between
 * today and `date`, so it falls on that day. `null` when `date` can no longer be marked.
 */
export const completionStamp = (date: string | undefined, timeZone: string, now: Date): Date | null => {
  if (date === undefined) return now
  if (!markableDays(timeZone, now).includes(date)) return null
  return stampOnDay(date, timeZone, now)
}

/** Like {@link completionStamp} but for any day, past or future (tasks can be completed on whatever day they are for). */
export const stampOnDay = (date: string | undefined, timeZone: string, now: Date): Date =>
  date === undefined ? now : new Date(now.getTime() - diffDays(date, todayIn(timeZone, now)) * DAY_MS)
