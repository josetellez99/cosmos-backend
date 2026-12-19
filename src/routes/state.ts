import type { Hono } from 'hono'

import type { AppEnv } from '../core/context.js'
import { isIsoDate, todayIn } from '../core/dates.js'
import { selectAll, type Table } from '../core/db.js'
import { ApiError } from '../core/errors.js'
import { buildState } from '../domain/state.js'
import type { Rows } from '../domain/types.js'

const GOAL = 'id,name,description,color,temporality,start_date,end_date,start_time,end_time,location,remind_minutes,remind_at,completed_at,archived,created_at'
const GOAL_CHILD = 'id,goal_id,child_type,child_goal_id,child_habit_id,child_system_id,child_project_id,weight,position'
const HABIT = 'id,name,description,icon,schedule_type,weekdays,month_days,interval_days,freq_times,freq_period_days,start_date,end_date,archived'
const SYSTEM = 'id,name,description,emoji,archived'
const PROJECT = 'id,name,description,code,start_date,end_date,archived'
const ITEM = 'id,project_id,parent_id,kind,name,description,weight,position,status,due_date,due_time,remind_minutes,remind_at,completed_at'

/** Every table the state needs, each with a total order so paging is stable. */
const QUERIES: { key: keyof Rows; table: Table; select: string; order: string }[] = [
  { key: 'goals', table: 'goals', select: GOAL, order: 'created_at.asc,id.asc' },
  { key: 'goalChildren', table: 'goal_children', select: GOAL_CHILD, order: 'position.asc,id.asc' },
  { key: 'habits', table: 'habits', select: HABIT, order: 'created_at.asc,id.asc' },
  { key: 'habitLogs', table: 'habit_logs', select: 'habit_id,log_date', order: 'log_date.asc,id.asc' },
  { key: 'systems', table: 'systems', select: SYSTEM, order: 'created_at.asc,id.asc' },
  { key: 'systemHabits', table: 'system_habits', select: 'system_id,habit_id,weight,position', order: 'system_id.asc,habit_id.asc' },
  { key: 'projects', table: 'projects', select: PROJECT, order: 'created_at.asc,id.asc' },
  { key: 'projectItems', table: 'project_items', select: ITEM, order: 'position.asc,id.asc' },
  { key: 'notes', table: 'notes', select: 'id,content,created_at,updated_at', order: 'created_at.desc,id.asc' },
  { key: 'noteLinks', table: 'note_links', select: 'id,note_id,goal_id,project_id,parent_note_id', order: 'created_at.asc,id.asc' },
]

export const stateRoutes = (app: Hono<AppEnv>) => {
  app.get('/state', async (c) => {
    const today = c.req.query('today')
    const date = c.req.query('date')
    for (const value of [today, date]) if (value !== undefined && !isIsoDate(value)) throw new ApiError(400, 'La fecha debe tener el formato AAAA-MM-DD.')
    const timeZone = c.get('timeZone')
    const ref = date ?? today ?? todayIn(timeZone, c.get('now')())

    const db = c.get('db')
    const entries = await Promise.all(QUERIES.map(async ({ key, table, select, order }) => [key, await selectAll(db, table, [['select', select], ['order', order]])] as const))
    const rows = Object.fromEntries(entries) as unknown as Rows
    return c.json(buildState(rows, ref, timeZone))
  })
}
