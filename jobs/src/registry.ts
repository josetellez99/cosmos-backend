/**
 * Registro de trabajos programados. El Worker tiene un solo cron (`* * * * *`) y en cada minuto ejecuta los trabajos
 * a los que les toca, cada uno aislado: si uno falla, los demás siguen y el error queda en el log.
 * Para añadir un trabajo: crea `src/jobs/<nombre>.ts` que exporte un `Job` y añádelo a `JOBS` en `src/jobs/index.ts`.
 */

export const TIME_ZONE = 'Europe/Madrid'

export type JobsEnv = {
  SUPABASE_URL?: string
  SUPABASE_SECRET_KEY?: string
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  VAPID_SUBJECT?: string
}

/** `every-minute`: en cada ejecución del cron. `daily`: una vez al día a esa hora (`HH:MM`, hora de Madrid). */
export type Schedule = { kind: 'every-minute' } | { kind: 'daily'; at: string }

export type Job = {
  name: string
  schedule: Schedule
  run: (env: JobsEnv, now: Date) => Promise<unknown>
}

export type JobResult = { name: string; ok: true; result: unknown } | { name: string; ok: false; error: string }

const clockIn = (now: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now)

export const dueJobs = (jobs: Job[], now: Date, timeZone = TIME_ZONE): Job[] => {
  const clock = clockIn(now, timeZone)
  return jobs.filter((job) => job.schedule.kind === 'every-minute' || job.schedule.at === clock)
}

export const runDueJobs = async (jobs: Job[], env: JobsEnv, now: Date): Promise<JobResult[]> => {
  const results: JobResult[] = []
  for (const job of dueJobs(jobs, now)) {
    try {
      const result = await job.run(env, now)
      console.log(JSON.stringify({ job: job.name, ok: true, result }))
      results.push({ name: job.name, ok: true, result })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(JSON.stringify({ job: job.name, ok: false, error: message }))
      results.push({ name: job.name, ok: false, error: message })
    }
  }
  return results
}
