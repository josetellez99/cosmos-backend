import type { Job } from '../registry.js'
import { sendReminders } from './send-reminders.js'

/** Todos los trabajos programados. Cada uno declara su horario en `schedule`. */
export const JOBS: Job[] = [sendReminders]
