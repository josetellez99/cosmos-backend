import { addDays, dayOfMonth, daysInMonthOf, diffDays, isoWeekday } from '../core/dates.js'
import type { HabitRow } from './types.js'

/** Weeks of logs sent with each habit (the app draws a 12-week heatmap). */
export const RECENT_WEEKS = 26

export type HabitCycle = { done: number; target: number; days_left: number }

export type HabitStats = {
  due_today: boolean
  done_today: boolean
  cycle: HabitCycle | null
  streak: number
  progress: number | null
  done: number
  expected: number
  recent_logs: string[]
}

const round4 = (value: number) => Math.round(value * 10_000) / 10_000

/** The habit exists on `date` (between start and the optional end, both inclusive). */
export const inRange = (habit: HabitRow, date: string): boolean => date >= habit.start_date && (habit.end_date === null || date <= habit.end_date)

/**
 * The habit is scheduled on `date`. `monthdays` falls back to the last day of short months (a habit on the 31st
 * is due on 30 Apr and 28/29 Feb). `frequency` habits are never scheduled on a fixed day.
 */
export const isScheduled = (habit: HabitRow, date: string): boolean => {
  if (!inRange(habit, date)) return false
  switch (habit.schedule_type) {
    case 'weekdays':
      return habit.weekdays.includes(isoWeekday(date))
    case 'monthdays': {
      const day = dayOfMonth(date)
      if (habit.month_days.includes(day)) return true
      const last = daysInMonthOf(date)
      return day === last && habit.month_days.some((d) => d > last)
    }
    case 'interval': {
      const every = habit.interval_days ?? 1
      return every > 0 && diffDays(habit.start_date, date) % every === 0
    }
    default:
      return false
  }
}

const recentLogs = (logs: ReadonlySet<string>, ref: string): string[] => {
  const from = addDays(ref, -RECENT_WEEKS * 7)
  return [...logs].filter((date) => date >= from && date <= ref).sort()
}

/**
 * Progress of a habit on the reference day `ref`.
 *
 * - Scheduled habits: `expected` is every scheduled day before `ref` (plus `ref` itself once it is done, so a
 *   pending day never counts against you); `done` the scheduled days with a log. The streak walks back over the
 *   scheduled days until the first one without a log; a pending `ref` is skipped.
 * - Frequency habits (N times every P days): cycles of P days anchored at `start_date`. A closed cycle expects N
 *   and counts `min(logs, N)`; the open cycle expects only what is already done. The streak is the number of
 *   consecutive cycles that met their target (the open one counts once it is met).
 */
export const habitStats = (habit: HabitRow, logs: ReadonlySet<string>, ref: string): HabitStats => {
  const doneToday = logs.has(ref)
  const last = habit.end_date !== null && habit.end_date < ref ? habit.end_date : ref
  const common = { done_today: doneToday, recent_logs: recentLogs(logs, ref) }

  if (habit.schedule_type === 'frequency') {
    const times = habit.freq_times ?? 1
    const period = habit.freq_period_days ?? 7
    if (ref < habit.start_date) return { ...common, due_today: false, cycle: null, streak: 0, progress: null, done: 0, expected: 0 }

    const counts = new Map<number, number>()
    for (const date of logs) {
      if (date < habit.start_date || date > last) continue
      const index = Math.floor(diffDays(habit.start_date, date) / period)
      counts.set(index, (counts.get(index) ?? 0) + 1)
    }
    const lastIndex = Math.floor(diffDays(habit.start_date, last) / period)

    let done = 0
    let expected = 0
    let streak = 0
    let streakOpen = true
    for (let index = lastIndex; index >= 0; index--) {
      const count = counts.get(index) ?? 0
      const closed = addDays(habit.start_date, (index + 1) * period - 1) < ref
      const capped = Math.min(count, times)
      done += capped
      expected += closed ? times : capped
      if (!streakOpen) continue
      if (count >= times) streak++
      else if (closed) streakOpen = false
    }

    const active = inRange(habit, ref)
    const refIndex = Math.floor(diffDays(habit.start_date, ref) / period)
    const current = counts.get(refIndex) ?? 0
    const cycleEnd = addDays(habit.start_date, (refIndex + 1) * period - 1)
    return {
      ...common,
      due_today: active && (current < times || doneToday),
      cycle: active ? { done: current, target: times, days_left: diffDays(ref, cycleEnd) } : null,
      streak,
      progress: expected > 0 ? round4(Math.min(1, done / expected)) : null,
      done,
      expected,
    }
  }

  const scheduled: string[] = []
  for (let date = habit.start_date; date <= last; date = addDays(date, 1)) {
    if (isScheduled(habit, date)) scheduled.push(date)
  }
  const done = scheduled.filter((date) => logs.has(date)).length
  const expected = scheduled.filter((date) => date < ref || logs.has(date)).length

  let index = scheduled.length - 1
  if (scheduled[index] === ref && !doneToday) index--
  let streak = 0
  while (index >= 0 && logs.has(scheduled[index]!)) {
    streak++
    index--
  }

  return {
    ...common,
    due_today: isScheduled(habit, ref),
    cycle: null,
    streak,
    progress: expected > 0 ? round4(Math.min(1, done / expected)) : null,
    done,
    expected,
  }
}
