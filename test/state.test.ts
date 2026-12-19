import { describe, expect, it } from 'vitest'

import { buildState } from '../src/domain/state.js'
import type { GoalChildRow, GoalRow, HabitRow, NoteLinkRow, NoteRow, ProjectItemRow, ProjectRow, Rows, SystemRow } from '../src/domain/types.js'

const TODAY = '2026-12-07' // Monday
const TZ = 'Europe/Madrid'

const goal = (id: string, patch: Partial<GoalRow> = {}): GoalRow => ({
  id,
  name: id,
  description: null,
  color: 'lavanda',
  temporality: 'yearly',
  start_date: '2026-01-01',
  end_date: '2026-12-31',
  start_time: null,
  end_time: null,
  location: null,
  remind_minutes: null,
  remind_at: null,
  completed_at: null,
  archived: false,
  created_at: '2026-01-01T09:00:00+00:00',
  ...patch,
})
const task = (id: string, patch: Partial<GoalRow> = {}): GoalRow =>
  goal(id, { temporality: 'daily', start_date: TODAY, end_date: TODAY, ...patch })
const habit = (id: string, patch: Partial<HabitRow> = {}): HabitRow => ({
  id,
  name: id,
  description: null,
  icon: 'star',
  schedule_type: 'interval',
  weekdays: [],
  month_days: [],
  interval_days: 1,
  freq_times: null,
  freq_period_days: null,
  start_date: '2026-12-01',
  end_date: null,
  archived: false,
  ...patch,
})
const system = (id: string): SystemRow => ({ id, name: id, description: null, emoji: '✨', archived: false })
const project = (id: string, patch: Partial<ProjectRow> = {}): ProjectRow => ({
  id,
  name: id,
  description: null,
  code: 'AB-01',
  start_date: null,
  end_date: null,
  archived: false,
  ...patch,
})
const item = (id: string, project_id: string, patch: Partial<ProjectItemRow> = {}): ProjectItemRow => ({
  id,
  project_id,
  parent_id: null,
  kind: 'task',
  name: id,
  description: null,
  weight: 100,
  position: 0,
  status: 'pending',
  due_date: null,
  due_time: null,
  remind_minutes: null,
  remind_at: null,
  completed_at: null,
  ...patch,
})
const child = (id: string, goal_id: string, type: GoalChildRow['child_type'], target: string, weight: number, position = 0): GoalChildRow => ({
  id,
  goal_id,
  child_type: type,
  child_goal_id: type === 'goal' ? target : null,
  child_habit_id: type === 'habit' ? target : null,
  child_system_id: type === 'system' ? target : null,
  child_project_id: type === 'project' ? target : null,
  weight,
  position,
})
const note = (id: string, created = '2026-12-01T10:00:00+00:00'): NoteRow => ({ id, content: id, created_at: created, updated_at: created })
const link = (id: string, note_id: string, target: Partial<NoteLinkRow>): NoteLinkRow => ({
  id,
  note_id,
  goal_id: null,
  project_id: null,
  parent_note_id: null,
  ...target,
})

const rows = (patch: Partial<Rows>): Rows => ({
  goals: [],
  goalChildren: [],
  habits: [],
  habitLogs: [],
  systems: [],
  systemHabits: [],
  projects: [],
  projectItems: [],
  notes: [],
  noteLinks: [],
  ...patch,
})
const state = (patch: Partial<Rows>, ref = TODAY) => buildState(rows(patch), ref, TZ)
const byId = <T extends { id: string }>(list: T[], id: string): T => {
  const found = list.find((entry) => entry.id === id)
  if (!found) throw new Error(`missing ${id}`)
  return found
}

describe('buildState: goals', () => {
  it('echoes the reference day', () => {
    expect(state({}).today).toBe(TODAY)
  })

  it('computes time progress, days left and activity from the dates (inclusive)', () => {
    const s = state({ goals: [goal('y', { start_date: '2026-12-01', end_date: '2026-12-10' })] })
    const g = byId(s.goals, 'y')
    expect(g.time_progress).toBeCloseTo(7 / 10, 4)
    expect(g.days_left).toBe(3)
    expect(g.active_today).toBe(true)
  })

  it('a goal that has not started is inactive with zero time progress; an expired one has no days left', () => {
    const s = state({
      goals: [goal('future', { start_date: '2026-12-20', end_date: '2026-12-31' }), goal('past', { start_date: '2026-01-01', end_date: '2026-06-30' })],
    })
    expect(byId(s.goals, 'future')).toMatchObject({ active_today: false, time_progress: 0, days_left: 24 })
    expect(byId(s.goals, 'past')).toMatchObject({ active_today: false, time_progress: 1, days_left: null })
  })

  it('a goal without end date has no time progress or days left but is active once started', () => {
    const g = byId(state({ goals: [goal('open', { end_date: null, temporality: 'long_term' })] }).goals, 'open')
    expect(g).toMatchObject({ time_progress: null, days_left: null, active_today: true })
  })

  it('an undated daily goal (backlog) is not active', () => {
    const g = byId(state({ goals: [task('b', { start_date: null, end_date: null })] }).goals, 'b')
    expect(g).toMatchObject({ active_today: false, time_progress: null, days_left: null })
  })

  it('progress is the weighted average of the children progress', () => {
    const s = state({
      goals: [goal('parent')],
      habits: [habit('h')],
      habitLogs: [{ habit_id: 'h', log_date: '2026-12-01' }, { habit_id: 'h', log_date: '2026-12-02' }], // 2 of 6 expected
      projects: [project('p')],
      projectItems: [item('i1', 'p', { status: 'done', weight: 50 }), item('i2', 'p', { weight: 50, position: 1 })],
      goalChildren: [child('c1', 'parent', 'habit', 'h', 25), child('c2', 'parent', 'project', 'p', 75)],
    })
    // habit 2/6 = 0.3333, project 0.5 → 0.25 * 0.3333 + 0.75 * 0.5
    expect(byId(s.goals, 'parent').progress).toBeCloseTo(0.25 * (2 / 6) + 0.75 * 0.5, 3)
    const children = byId(s.goals, 'parent').children
    expect(children.map((c) => c.id)).toEqual(['c1', 'c2'])
    expect(children[1]).toMatchObject({ child_type: 'project', child_id: 'p', weight: 75, progress: 0.5 })
  })

  it('nests goals: a child goal contributes its own progress and lists its parents', () => {
    const s = state({
      goals: [goal('top'), goal('mid', { temporality: 'quarterly' })],
      projects: [project('p')],
      projectItems: [item('i1', 'p', { status: 'done' })],
      goalChildren: [child('c1', 'top', 'goal', 'mid', 100), child('c2', 'mid', 'project', 'p', 100)],
    })
    expect(byId(s.goals, 'top').progress).toBe(1)
    expect(byId(s.goals, 'mid').parent_ids).toEqual(['top'])
    expect(byId(s.goals, 'top').parent_ids).toEqual([])
  })

  it('a completed goal has progress 1; without children and not completed it is null', () => {
    const s = state({ goals: [goal('done', { completed_at: '2026-12-01T10:00:00+00:00' }), goal('empty')] })
    expect(byId(s.goals, 'done').progress).toBe(1)
    expect(byId(s.goals, 'empty').progress).toBeNull()
  })

  it('children weights that add up to zero are averaged equally', () => {
    const s = state({
      goals: [goal('parent')],
      projects: [project('p1'), project('p2', { code: 'CD-02' })],
      projectItems: [item('i1', 'p1', { status: 'done' }), item('i2', 'p2')],
      goalChildren: [child('c1', 'parent', 'project', 'p1', 0), child('c2', 'parent', 'project', 'p2', 0)],
    })
    expect(byId(s.goals, 'parent').progress).toBe(0.5)
  })

  it('survives a cycle in the goal graph', () => {
    const s = state({ goals: [goal('a'), goal('b')], goalChildren: [child('c1', 'a', 'goal', 'b', 100), child('c2', 'b', 'goal', 'a', 100)] })
    expect(byId(s.goals, 'a').progress).toBeNull()
  })

  it('includes archived rows (the app filters them) and keeps goal order by creation', () => {
    const s = state({ goals: [goal('a', { archived: true }), goal('b')] })
    expect(s.goals.map((g) => g.id)).toEqual(['a', 'b'])
    expect(byId(s.goals, 'a').archived).toBe(true)
  })
})

describe('buildState: tasks of the day and backlog', () => {
  it('lists daily goals dated on the reference day, completed ones included, in creation order', () => {
    const s = state({
      goals: [
        task('t2', { created_at: '2026-12-02T09:00:00+00:00' }),
        task('t1', { created_at: '2026-12-01T09:00:00+00:00', completed_at: '2026-12-07T08:00:00+00:00' }),
        task('other-day', { start_date: '2026-12-08', end_date: '2026-12-08' }),
        task('archived', { archived: true }),
        goal('not-daily'),
      ],
    })
    expect(s.today_daily_goal_ids).toEqual(['t1', 't2'])
  })

  it('a dated task spanning several days shows on each day', () => {
    const s = state({ goals: [task('span', { start_date: '2026-12-06', end_date: '2026-12-09' })] })
    expect(s.today_daily_goal_ids).toEqual(['span'])
  })

  it('backlog: undated daily goals, pending ones plus the ones completed on the reference day', () => {
    const s = state({
      goals: [
        task('pending', { start_date: null, end_date: null, created_at: '2026-12-01T09:00:00+00:00' }),
        task('done-today', { start_date: null, end_date: null, completed_at: '2026-12-07T10:00:00+00:00', created_at: '2026-12-02T09:00:00+00:00' }),
        task('done-before', { start_date: null, end_date: null, completed_at: '2026-12-05T10:00:00+00:00' }),
        task('archived', { start_date: null, end_date: null, archived: true }),
      ],
    })
    expect(s.backlog_goal_ids).toEqual(['pending', 'done-today'])
  })

  it('uses the time zone to decide the day a backlog task was completed', () => {
    const s = state({ goals: [task('late', { start_date: null, end_date: null, completed_at: '2026-12-06T23:30:00+00:00' })] })
    expect(s.backlog_goal_ids).toEqual(['late']) // 00:30 of 7 Dec in Madrid
  })
})

describe('buildState: habits and systems', () => {
  it('attaches system_ids and goal_ids to habits and runs the stats', () => {
    const s = state({
      habits: [habit('h')],
      habitLogs: [{ habit_id: 'h', log_date: TODAY }],
      systems: [system('s')],
      systemHabits: [{ system_id: 's', habit_id: 'h', weight: 100, position: 0 }],
      goals: [goal('g')],
      goalChildren: [child('c1', 'g', 'habit', 'h', 100)],
    })
    expect(byId(s.habits, 'h')).toMatchObject({ system_ids: ['s'], goal_ids: ['g'], due_today: true, done_today: true, streak: 1 })
  })

  it('system progress is the weighted average of its habits and lists its goals', () => {
    const s = state({
      habits: [habit('a'), habit('b')],
      habitLogs: [{ habit_id: 'a', log_date: '2026-12-06' }, { habit_id: 'a', log_date: '2026-12-05' }],
      systems: [system('s')],
      systemHabits: [
        { system_id: 's', habit_id: 'a', weight: 60, position: 0 },
        { system_id: 's', habit_id: 'b', weight: 40, position: 1 },
      ],
      goals: [goal('g')],
      goalChildren: [child('c1', 'g', 'system', 's', 100)],
    })
    const sys = byId(s.systems, 's')
    const a = byId(s.habits, 'a').progress ?? 0
    expect(sys.progress).toBeCloseTo(0.6 * a, 3)
    expect(sys.habits).toEqual([
      { habit_id: 'a', weight: 60, progress: a },
      { habit_id: 'b', weight: 40, progress: byId(s.habits, 'b').progress },
    ])
    expect(sys.goal_ids).toEqual(['g'])
  })

  it('a system with no habits has null progress', () => {
    expect(byId(state({ systems: [system('s')] }).systems, 's').progress).toBeNull()
  })
})

describe('buildState: projects', () => {
  const items = [
    item('design', 'p', { kind: 'stage', weight: 30, position: 0 }),
    item('wire', 'p', { parent_id: 'design', weight: 50, position: 0, status: 'done', completed_at: '2026-11-10T10:00:00+00:00' }),
    item('ui', 'p', { parent_id: 'design', weight: 50, position: 1, status: 'done' }),
    item('dev', 'p', { kind: 'stage', weight: 50, position: 1 }),
    item('api', 'p', { parent_id: 'dev', weight: 50, position: 0, status: 'done' }),
    item('auth', 'p', { parent_id: 'dev', weight: 50, position: 1, status: 'in_progress', due_date: TODAY }),
    item('store', 'p', { weight: 20, position: 2, due_date: '2027-01-25' }),
    item('ads', 'p', { weight: 0, position: 3, due_date: '2026-12-04' }),
  ]

  it('stages average their children, the project averages its root items by weight, and tasks are counted', () => {
    const s = state({ projects: [project('p')], projectItems: items, goals: [goal('g')], goalChildren: [child('c1', 'g', 'project', 'p', 100)] })
    const p = byId(s.projects, 'p')
    expect(byId(p.items, 'design').progress).toBe(1)
    expect(byId(p.items, 'dev').progress).toBe(0.5)
    expect(byId(p.items, 'auth').progress).toBe(0)
    expect(byId(p.items, 'wire').progress).toBe(1)
    // (30*1 + 50*0.5 + 20*0 + 0*0) / 100
    expect(p.progress).toBeCloseTo(0.55, 4)
    expect(p.tasks_done).toBe(3) // wire, ui, api
    expect(p.tasks_total).toBe(6) // wire, ui, api, auth, store, ads
    expect(p.goal_ids).toEqual(['g'])
  })

  it('returns the items in tree order (each stage followed by its children, siblings by position) with the contract fields', () => {
    const p = byId(state({ projects: [project('p')], projectItems: [...items].reverse() }).projects, 'p')
    expect(p.items.map((i) => i.id)).toEqual(['design', 'wire', 'ui', 'dev', 'api', 'auth', 'store', 'ads'])
    expect(byId(p.items, 'wire')).toMatchObject({ parent_id: 'design', kind: 'task', status: 'done', weight: 50, position: 0, due_date: null, completed_at: '2026-11-10T10:00:00+00:00' })
  })

  it('a project without items has null progress and zero tasks', () => {
    expect(byId(state({ projects: [project('p')] }).projects, 'p')).toMatchObject({ progress: null, tasks_done: 0, tasks_total: 0 })
  })

  it('today_tasks: pending tasks due today or before, with overdue flag; stages, done items and archived projects excluded', () => {
    const s = state({
      projects: [project('p'), project('arch', { code: 'ZZ-09', archived: true })],
      projectItems: [...items, item('late', 'arch', { due_date: '2026-12-01' }), item('stage-due', 'p', { kind: 'stage', due_date: '2026-12-01', position: 9 })],
    })
    expect(s.today_tasks).toEqual([
      { project_id: 'p', item_id: 'auth', overdue: false, due_time: null },
      { project_id: 'p', item_id: 'ads', overdue: true, due_time: null },
    ])
  })

  it('today_tasks looks at the reference day, not the real one', () => {
    const s = state({ projects: [project('p')], projectItems: items }, '2027-01-26')
    expect(s.today_tasks.map((t) => t.item_id)).toEqual(['auth', 'store', 'ads'])
    expect(s.today_tasks.every((t) => t.overdue)).toBe(true)
  })
})

describe('buildState: notes', () => {
  it('attaches links (where the note lives) and child_links (notes that live inside it), newest first', () => {
    const s = state({
      notes: [note('old', '2026-11-01T10:00:00+00:00'), note('new', '2026-12-05T10:00:00+00:00'), note('inner', '2026-12-04T10:00:00+00:00')],
      noteLinks: [link('l1', 'inner', { parent_note_id: 'new' }), link('l2', 'new', { goal_id: 'g' }), link('l3', 'new', { project_id: 'p' })],
    })
    expect(s.notes.map((n) => n.id)).toEqual(['new', 'inner', 'old'])
    expect(byId(s.notes, 'new').links.map((l) => l.id)).toEqual(['l2', 'l3'])
    expect(byId(s.notes, 'new').child_links).toEqual([{ id: 'l1', note_id: 'inner', goal_id: null, project_id: null, parent_note_id: 'new' }])
    expect(byId(s.notes, 'old').links).toEqual([])
  })
})

describe('reminders in /state', () => {
  it('exposes remind_minutes and remind_at on goals, due_time/remind_minutes/remind_at on items and due_time on today_tasks', () => {
    const s = state({
      goals: [task('t', { start_time: '18:30:00', remind_minutes: 15, remind_at: '2026-12-07T17:15:00+00:00' })],
      projects: [project('p')],
      projectItems: [item('i', 'p', { due_date: TODAY, due_time: '08:00:00', remind_minutes: 60, remind_at: '2026-12-07T06:00:00+00:00' })],
    })
    expect(byId(s.goals, 't')).toMatchObject({ remind_minutes: 15, remind_at: '2026-12-07T17:15:00+00:00' })
    expect(byId(s.projects, 'p').items[0]).toMatchObject({ due_time: '08:00:00', remind_minutes: 60, remind_at: '2026-12-07T06:00:00+00:00' })
    expect(s.today_tasks).toEqual([{ project_id: 'p', item_id: 'i', overdue: false, due_time: '08:00:00' }])
  })
})
