import { dateInZone, diffDays } from '../core/dates.js'
import { habitStats } from './habits.js'
import type { GoalChildRow, GoalRow, HabitRow, ProjectItemRow, Rows } from './types.js'

/**
 * Builds the response of `GET /state`: the rows of the `cosmos` schema plus everything the app shows computed
 * (progress, streaks, cycles, "today" lists). Pure: no I/O, so it is tested without a database.
 *
 * Progress is always 0..1 and `null` when it cannot be computed. A weighted average treats a child without
 * progress as 0 unless none of them has any.
 */

const round4 = (value: number) => Math.round(value * 10_000) / 10_000
const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

type Weighted = { weight: number; value: number | null }

const weightedAverage = (entries: Weighted[]): number | null => {
  if (entries.length === 0 || entries.every((entry) => entry.value === null)) return null
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0)
  const sum =
    total > 0
      ? entries.reduce((acc, entry) => acc + entry.weight * (entry.value ?? 0), 0) / total
      : entries.reduce((acc, entry) => acc + (entry.value ?? 0), 0) / entries.length
  return round4(clamp01(sum))
}

const byCreation = <T extends { created_at: string; id: string }>(a: T, b: T) =>
  a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0

const groupBy = <T>(list: T[], key: (entry: T) => string | null): Map<string, T[]> => {
  const groups = new Map<string, T[]>()
  for (const entry of list) {
    const k = key(entry)
    if (k === null) continue
    const group = groups.get(k)
    if (group) group.push(entry)
    else groups.set(k, [entry])
  }
  return groups
}

const childTarget = (child: GoalChildRow): string =>
  (child.child_type === 'goal' ? child.child_goal_id : child.child_type === 'habit' ? child.child_habit_id : child.child_type === 'system' ? child.child_system_id : child.child_project_id) ?? ''

/** Items in display order: each stage followed by its children, siblings by position. */
const treeOrder = (items: ProjectItemRow[]): ProjectItemRow[] => {
  const ids = new Set(items.map((entry) => entry.id))
  const children = groupBy(items, (entry) => (entry.parent_id !== null && ids.has(entry.parent_id) ? entry.parent_id : null))
  const roots = items.filter((entry) => entry.parent_id === null || !ids.has(entry.parent_id))
  const ordered: ProjectItemRow[] = []
  const seen = new Set<string>()
  const visit = (entry: ProjectItemRow) => {
    if (seen.has(entry.id)) return
    seen.add(entry.id)
    ordered.push(entry)
    for (const child of [...(children.get(entry.id) ?? [])].sort((a, b) => a.position - b.position)) visit(child)
  }
  for (const root of [...roots].sort((a, b) => a.position - b.position)) visit(root)
  for (const entry of items) visit(entry)
  return ordered
}

const timeProgress = (goal: GoalRow, ref: string): number | null => {
  if (goal.start_date === null || goal.end_date === null) return null
  const total = diffDays(goal.start_date, goal.end_date) + 1
  const elapsed = diffDays(goal.start_date, ref) + 1
  return round4(clamp01(elapsed / total))
}

export const buildState = (rows: Rows, ref: string, timeZone: string) => {
  // ---- habits
  const logsByHabit = new Map<string, Set<string>>()
  for (const log of rows.habitLogs) {
    const set = logsByHabit.get(log.habit_id)
    if (set) set.add(log.log_date)
    else logsByHabit.set(log.habit_id, new Set([log.log_date]))
  }
  const statsByHabit = new Map(rows.habits.map((habit) => [habit.id, habitStats(habit, logsByHabit.get(habit.id) ?? new Set<string>(), ref)]))
  const habitProgress = (id: string) => statsByHabit.get(id)?.progress ?? null

  // ---- systems
  const systemHabitsBySystem = groupBy(rows.systemHabits, (entry) => entry.system_id)
  const orderedSystemHabits = (systemId: string) => [...(systemHabitsBySystem.get(systemId) ?? [])].sort((a, b) => a.position - b.position)
  const systemProgressById = new Map(
    rows.systems.map((system) => [
      system.id,
      weightedAverage(orderedSystemHabits(system.id).map((entry) => ({ weight: entry.weight, value: habitProgress(entry.habit_id) }))),
    ]),
  )

  // ---- projects
  const itemsByProject = groupBy(rows.projectItems, (entry) => entry.project_id)
  const itemProgress = new Map<string, number>()
  const projectProgressById = new Map<string, number | null>()
  const orderedItemsByProject = new Map<string, ProjectItemRow[]>()
  for (const project of rows.projects) {
    const ordered = treeOrder(itemsByProject.get(project.id) ?? [])
    orderedItemsByProject.set(project.id, ordered)
    const kids = groupBy(ordered, (entry) => entry.parent_id)
    const progressOf = (entry: ProjectItemRow, depth = 0): number => {
      const known = itemProgress.get(entry.id)
      if (known !== undefined) return known
      const own = kids.get(entry.id) ?? []
      let value: number
      if (entry.kind === 'stage' && own.length > 0 && depth < 50) {
        value = weightedAverage(own.map((kid) => ({ weight: kid.weight, value: progressOf(kid, depth + 1) }))) ?? 0
      } else {
        value = entry.status === 'done' ? 1 : 0
      }
      itemProgress.set(entry.id, value)
      return value
    }
    for (const entry of ordered) progressOf(entry)
    const ids = new Set(ordered.map((entry) => entry.id))
    const roots = ordered.filter((entry) => entry.parent_id === null || !ids.has(entry.parent_id))
    projectProgressById.set(project.id, weightedAverage(roots.map((entry) => ({ weight: entry.weight, value: itemProgress.get(entry.id) ?? 0 }))))
  }

  // ---- goals
  const goalById = new Map(rows.goals.map((goal) => [goal.id, goal]))
  const childrenByGoal = groupBy(rows.goalChildren, (entry) => entry.goal_id)
  const orderedChildren = (goalId: string) => [...(childrenByGoal.get(goalId) ?? [])].sort((a, b) => a.position - b.position)
  const goalProgressMemo = new Map<string, number | null>()
  const visiting = new Set<string>()
  const goalProgress = (id: string): number | null => {
    if (goalProgressMemo.has(id)) return goalProgressMemo.get(id) ?? null
    const goal = goalById.get(id)
    if (!goal || visiting.has(id)) return null
    if (goal.completed_at !== null) {
      goalProgressMemo.set(id, 1)
      return 1
    }
    visiting.add(id)
    const value = weightedAverage(orderedChildren(id).map((child) => ({ weight: child.weight, value: childProgress(child) })))
    visiting.delete(id)
    goalProgressMemo.set(id, value)
    return value
  }
  const childProgress = (child: GoalChildRow): number | null => {
    const target = childTarget(child)
    switch (child.child_type) {
      case 'habit':
        return habitProgress(target)
      case 'system':
        return systemProgressById.get(target) ?? null
      case 'project':
        return projectProgressById.get(target) ?? null
      case 'goal': {
        const value = goalProgress(target)
        // A goal without children (a task) that is not completed counts as 0, not as "unknown".
        return value === null && goalById.has(target) && (childrenByGoal.get(target)?.length ?? 0) === 0 ? 0 : value
      }
    }
  }

  const goalIdsOf = (type: GoalChildRow['child_type'], id: string) =>
    rows.goalChildren.filter((child) => child.child_type === type && childTarget(child) === id).map((child) => child.goal_id)
  const parentIds = groupBy(
    rows.goalChildren.filter((child) => child.child_type === 'goal'),
    (child) => childTarget(child),
  )

  const goals = rows.goals.map((goal: GoalRow) => ({
    id: goal.id,
    name: goal.name,
    description: goal.description,
    color: goal.color,
    temporality: goal.temporality,
    start_date: goal.start_date,
    end_date: goal.end_date,
    start_time: goal.start_time,
    end_time: goal.end_time,
    location: goal.location,
    remind_minutes: goal.remind_minutes,
    remind_at: goal.remind_at,
    completed_at: goal.completed_at,
    archived: goal.archived,
    created_at: goal.created_at,
    progress: goalProgress(goal.id),
    time_progress: timeProgress(goal, ref),
    days_left: goal.end_date !== null && goal.end_date >= ref ? diffDays(ref, goal.end_date) : null,
    active_today: goal.start_date !== null && goal.start_date <= ref && (goal.end_date === null || ref <= goal.end_date),
    children: orderedChildren(goal.id).map((child) => ({
      id: child.id,
      child_type: child.child_type,
      child_id: childTarget(child),
      weight: child.weight,
      progress: childProgress(child),
    })),
    parent_ids: (parentIds.get(goal.id) ?? []).map((child) => child.goal_id),
  }))

  const dailyGoals = rows.goals.filter((goal) => goal.temporality === 'daily' && !goal.archived).sort(byCreation)
  const todayDailyGoalIds = dailyGoals
    .filter((goal) => goal.start_date !== null && goal.start_date <= ref && ref <= (goal.end_date ?? goal.start_date))
    .map((goal) => goal.id)
  const backlogGoalIds = dailyGoals
    .filter((goal) => goal.start_date === null && (goal.completed_at === null || dateInZone(goal.completed_at, timeZone) === ref))
    .map((goal) => goal.id)

  // ---- outputs
  const systemsOfHabit = groupBy(rows.systemHabits, (entry) => entry.habit_id)
  const systemOrder = new Map(rows.systems.map((system, index) => [system.id, index]))
  const habits = rows.habits.map((habit: HabitRow) => {
    const stats = statsByHabit.get(habit.id)!
    return {
      id: habit.id,
      name: habit.name,
      description: habit.description,
      icon: habit.icon,
      schedule_type: habit.schedule_type,
      weekdays: habit.weekdays,
      month_days: habit.month_days,
      interval_days: habit.interval_days,
      freq_times: habit.freq_times,
      freq_period_days: habit.freq_period_days,
      start_date: habit.start_date,
      end_date: habit.end_date,
      archived: habit.archived,
      due_today: stats.due_today,
      done_today: stats.done_today,
      cycle: stats.cycle,
      streak: stats.streak,
      progress: stats.progress,
      done: stats.done,
      expected: stats.expected,
      recent_logs: stats.recent_logs,
      system_ids: (systemsOfHabit.get(habit.id) ?? []).map((entry) => entry.system_id).sort((a, b) => (systemOrder.get(a) ?? 0) - (systemOrder.get(b) ?? 0)),
      goal_ids: goalIdsOf('habit', habit.id),
    }
  })

  const systems = rows.systems.map((system) => ({
    id: system.id,
    name: system.name,
    description: system.description,
    emoji: system.emoji,
    archived: system.archived,
    progress: systemProgressById.get(system.id) ?? null,
    habits: orderedSystemHabits(system.id).map((entry) => ({ habit_id: entry.habit_id, weight: entry.weight, progress: habitProgress(entry.habit_id) })),
    goal_ids: goalIdsOf('system', system.id),
  }))

  const todayTasks: { project_id: string; item_id: string; overdue: boolean; due_time: string | null }[] = []
  const projects = rows.projects.map((project) => {
    const items = orderedItemsByProject.get(project.id) ?? []
    const tasks = items.filter((entry) => entry.kind === 'task')
    if (!project.archived) {
      for (const entry of tasks) {
        if (entry.status !== 'done' && entry.due_date !== null && entry.due_date <= ref) {
          todayTasks.push({ project_id: project.id, item_id: entry.id, overdue: entry.due_date < ref, due_time: entry.due_time })
        }
      }
    }
    return {
      id: project.id,
      name: project.name,
      description: project.description,
      code: project.code,
      start_date: project.start_date,
      end_date: project.end_date,
      archived: project.archived,
      progress: projectProgressById.get(project.id) ?? null,
      tasks_done: tasks.filter((entry) => entry.status === 'done').length,
      tasks_total: tasks.length,
      items: items.map((entry) => ({
        id: entry.id,
        parent_id: entry.parent_id,
        kind: entry.kind,
        name: entry.name,
        description: entry.description,
        weight: entry.weight,
        position: entry.position,
        status: entry.status,
        due_date: entry.due_date,
        due_time: entry.due_time,
        remind_minutes: entry.remind_minutes,
        remind_at: entry.remind_at,
        completed_at: entry.completed_at,
        progress: itemProgress.get(entry.id) ?? 0,
      })),
      goal_ids: goalIdsOf('project', project.id),
    }
  })

  const linksByNote = groupBy(rows.noteLinks, (link) => link.note_id)
  const linksInside = groupBy(rows.noteLinks, (link) => link.parent_note_id)
  const notes = [...rows.notes]
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
    .map((note) => ({
      id: note.id,
      content: note.content,
      created_at: note.created_at,
      updated_at: note.updated_at,
      links: linksByNote.get(note.id) ?? [],
      child_links: linksInside.get(note.id) ?? [],
    }))

  return {
    today: ref,
    goals,
    habits,
    systems,
    projects,
    notes,
    today_daily_goal_ids: todayDailyGoalIds,
    backlog_goal_ids: backlogGoalIds,
    today_tasks: todayTasks,
  }
}

export type AppState = ReturnType<typeof buildState>
