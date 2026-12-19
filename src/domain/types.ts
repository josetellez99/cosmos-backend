/** Rows of the `cosmos` schema as PostgREST returns them (only the columns the API reads). */

export type GoalRow = {
  id: string
  name: string
  description: string | null
  color: string
  temporality: string | null
  start_date: string | null
  end_date: string | null
  start_time: string | null
  end_time: string | null
  location: string | null
  remind_minutes: number | null
  remind_at: string | null
  completed_at: string | null
  archived: boolean
  created_at: string
}

export type GoalChildRow = {
  id: string
  goal_id: string
  child_type: 'goal' | 'habit' | 'system' | 'project'
  child_goal_id: string | null
  child_habit_id: string | null
  child_system_id: string | null
  child_project_id: string | null
  weight: number
  position: number
}

export type HabitRow = {
  id: string
  name: string
  description: string | null
  icon: string
  schedule_type: 'weekdays' | 'monthdays' | 'interval' | 'frequency'
  weekdays: number[]
  month_days: number[]
  interval_days: number | null
  freq_times: number | null
  freq_period_days: number | null
  start_date: string
  end_date: string | null
  archived: boolean
}

export type HabitLogRow = { habit_id: string; log_date: string }

export type SystemRow = {
  id: string
  name: string
  description: string | null
  emoji: string
  archived: boolean
}

export type SystemHabitRow = { system_id: string; habit_id: string; weight: number; position: number }

export type ProjectRow = {
  id: string
  name: string
  description: string | null
  code: string
  start_date: string | null
  end_date: string | null
  archived: boolean
}

export type ProjectItemRow = {
  id: string
  project_id: string
  parent_id: string | null
  kind: 'task' | 'stage'
  name: string
  description: string | null
  weight: number
  position: number
  status: 'pending' | 'in_progress' | 'done'
  due_date: string | null
  due_time: string | null
  remind_minutes: number | null
  remind_at: string | null
  completed_at: string | null
}

export type NoteRow = { id: string; content: string; created_at: string; updated_at: string }

export type NoteLinkRow = {
  id: string
  note_id: string
  goal_id: string | null
  project_id: string | null
  parent_note_id: string | null
}

export type Rows = {
  goals: GoalRow[]
  goalChildren: GoalChildRow[]
  habits: HabitRow[]
  habitLogs: HabitLogRow[]
  systems: SystemRow[]
  systemHabits: SystemHabitRow[]
  projects: ProjectRow[]
  projectItems: ProjectItemRow[]
  notes: NoteRow[]
  noteLinks: NoteLinkRow[]
}
