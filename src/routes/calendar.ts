import type { Hono } from 'hono'

import type { AppEnv } from '../core/context.js'
import { addDays, diffDays, isIsoDate } from '../core/dates.js'
import { selectAll } from '../core/db.js'
import { ApiError } from '../core/errors.js'
import { habitStats } from '../domain/habits.js'
import type { HabitRow } from '../domain/types.js'

/** A month view is 6 weeks; a little more is allowed, not years. */
export const MAX_CALENDAR_DAYS = 62

const HABIT = 'id,name,description,icon,schedule_type,weekdays,month_days,interval_days,freq_times,freq_period_days,start_date,end_date,archived'

type TaskRow = { id: string; start_date: string; start_time: string | null; completed_at: string | null; created_at: string }

/**
 * `GET /calendar?from=YYYY-MM-DD&to=YYYY-MM-DD`: what Inicio shows on each day of a range (month view).
 * Per day: the habits due that day (same rule as `due_today` in `/state`) plus any other habit logged that day,
 * with `done`; and the tasks (daily goals) of that day, ordered by start time. Names and the rest come from `/state`.
 */
export const calendarRoutes = (app: Hono<AppEnv>) => {
  app.get('/calendar', async (c) => {
    const from = c.req.query('from')
    const to = c.req.query('to')
    if (!isIsoDate(from) || !isIsoDate(to)) throw new ApiError(400, 'Indica from y to con el formato AAAA-MM-DD.')
    if (to < from || diffDays(from, to) + 1 > MAX_CALENDAR_DAYS) throw new ApiError(400, `El rango debe ir de from a to y tener como mucho ${MAX_CALENDAR_DAYS} días.`)

    const db = c.get('db')
    const [habits, logs, tasks] = await Promise.all([
      selectAll(db, 'habits', [['select', HABIT], ['archived', 'is.false'], ['order', 'created_at.asc,id.asc']]),
      selectAll(db, 'habit_logs', [['select', 'habit_id,log_date'], ['log_date', `lte.${to}`], ['order', 'log_date.asc,id.asc']]),
      selectAll(db, 'goals', [
        ['select', 'id,start_date,start_time,completed_at,created_at'],
        ['temporality', 'eq.daily'],
        ['archived', 'is.false'],
        ['and', `(start_date.gte.${from},start_date.lte.${to})`],
        ['order', 'start_date.asc,created_at.asc,id.asc'],
      ]),
    ])

    const logsByHabit = new Map<string, Set<string>>()
    for (const log of logs as { habit_id: string; log_date: string }[]) {
      const set = logsByHabit.get(log.habit_id) ?? new Set<string>()
      set.add(log.log_date)
      logsByHabit.set(log.habit_id, set)
    }
    const tasksByDay = new Map<string, TaskRow[]>()
    for (const task of tasks as TaskRow[]) tasksByDay.set(task.start_date, [...(tasksByDay.get(task.start_date) ?? []), task])
    // Timed tasks first by time, then untimed by creation (same order as Inicio).
    const byTime = (a: TaskRow, b: TaskRow) =>
      a.start_time === b.start_time ? a.created_at.localeCompare(b.created_at) : a.start_time === null ? 1 : b.start_time === null ? -1 : a.start_time.localeCompare(b.start_time)

    const days = []
    for (let date = from; date <= to; date = addDays(date, 1)) {
      const dayHabits = (habits as HabitRow[]).flatMap((habit) => {
        const habitLogs = logsByHabit.get(habit.id) ?? new Set<string>()
        const done = habitLogs.has(date)
        const due = habitStats(habit, habitLogs, date).due_today
        return due || done ? [{ id: habit.id, done }] : []
      })
      days.push({
        date,
        habits: dayHabits,
        tasks: (tasksByDay.get(date) ?? []).sort(byTime).map((task) => ({ id: task.id, done: task.completed_at !== null })),
      })
    }
    return c.json({ from, to, days })
  })
}
