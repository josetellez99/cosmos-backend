import { JOBS } from './jobs/index.js'
import { runDueJobs, type JobsEnv } from './registry.js'

type ScheduledController = { scheduledTime: number; cron: string }
type ExecutionContext = { waitUntil(promise: Promise<unknown>): void }

// Punto de entrada del Worker `cosmos-jobs`: el cron (`* * * * *`, wrangler.jsonc) llama a `scheduled` cada minuto.
// No atiende peticiones HTTP.
export default {
  scheduled(controller: ScheduledController, env: JobsEnv, ctx: ExecutionContext): void {
    ctx.waitUntil(runDueJobs(JOBS, env, new Date(controller.scheduledTime)))
  },
  fetch(): Response {
    return new Response('Not found', { status: 404 })
  },
}
