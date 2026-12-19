import type { Job, JobsEnv } from '../registry.js'
import { TIME_ZONE } from '../registry.js'
import { sendWebPush, type PushSubscription, type VapidKeys } from '../push/webpush.js'

/** One row of `cosmos.claim_due_reminders()` (db/2026-12-19_reminders.sql). */
export type DueReminder = {
  kind: 'goal' | 'project_item'
  item_id: string
  project_id: string | null
  user_id: string
  name: string
  starts_at: string
  remind_minutes: number
  subscriptions: PushSubscription[]
}

export type DispatchDeps = { supabaseUrl: string; secretKey: string; vapid: VapidKeys; fetchFn: typeof fetch; now: () => Date }
export type DispatchResult = { claimed: number; sent: number; forgotten: number }

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic']

const partsIn = (date: Date, timeZone: string) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  )
  return { day: `${parts.year}-${parts.month}-${parts.day}`, month: Number(parts.month), dayOfMonth: Number(parts.day), clock: `${parts.hour}:${parts.minute}` }
}

const nextDay = (day: string): string => {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

/**
 * Texto del aviso: "Ahora · 18:30", "En 15 min · 18:30", "En 1 h · 18:30", "Mañana · 18:30" o "22 dic · 18:30".
 * Se calcula con lo que falta de verdad (el envío puede llegar algo tarde), en la hora de Madrid.
 */
export const reminderBody = (startsAt: Date, now: Date, timeZone = TIME_ZONE): string => {
  const start = partsIn(startsAt, timeZone)
  const minutes = Math.round((startsAt.getTime() - now.getTime()) / 60_000)
  let when: string
  if (minutes <= 0) when = 'Ahora'
  else if (minutes < 60 * 12 && minutes % 60 === 0) when = `En ${minutes / 60} h`
  else if (minutes < 60 * 12) when = `En ${minutes} min`
  else if (start.day === partsIn(now, timeZone).day) when = 'Hoy'
  else if (start.day === nextDay(partsIn(now, timeZone).day)) when = 'Mañana'
  else when = `${start.dayOfMonth} ${MONTHS[start.month - 1]}`
  return `${when} · ${start.clock}`
}

export const reminderPayload = (reminder: DueReminder, now: Date) => ({
  title: reminder.name,
  body: reminderBody(new Date(reminder.starts_at), now),
  url: reminder.kind === 'goal' ? `/metas/${reminder.item_id}` : `/proyectos/${reminder.project_id}`,
  tag: `cosmos-${reminder.item_id}`,
})

const rpc = async (deps: DispatchDeps, name: string, body: unknown): Promise<Response> => {
  const headers: Record<string, string> = { apikey: deps.secretKey, 'Content-Type': 'application/json', 'Content-Profile': 'cosmos', 'Accept-Profile': 'cosmos' }
  // Las claves secretas nuevas (sb_secret_…) no son JWT y van solo en `apikey`; la service_role antigua también como bearer.
  if (!deps.secretKey.startsWith('sb_')) headers.Authorization = `Bearer ${deps.secretKey}`
  const response = await deps.fetchFn(`${deps.supabaseUrl}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(body) })
  if (!response.ok) throw new Error(`${name}: ${response.status} ${await response.text()}`)
  return response
}

/**
 * Reclama los avisos vencidos (la base de datos los marca como enviados) y manda un Web Push a cada navegador del
 * usuario. Una suscripción que el servicio push da por caducada (404/410) se borra. Sin secretos, no hace nada.
 */
export const dispatchReminders = async (deps: DispatchDeps): Promise<DispatchResult> => {
  const result: DispatchResult = { claimed: 0, sent: 0, forgotten: 0 }
  if (!deps.secretKey || !deps.vapid.privateKey || !deps.vapid.publicKey) return result
  const due = (await (await rpc(deps, 'claim_due_reminders', {})).json()) as DueReminder[]
  result.claimed = due.length
  const now = deps.now()
  const deliveries = due.flatMap((reminder) => {
    const payload = JSON.stringify(reminderPayload(reminder, now))
    return reminder.subscriptions.map(async (subscription) => {
      const { status } = await sendWebPush(deps.fetchFn, subscription, payload, deps.vapid, now)
      if (status === 404 || status === 410) {
        await rpc(deps, 'forget_push_subscription', { p_endpoint: subscription.endpoint })
        result.forgotten++
      } else if (status >= 200 && status < 300) {
        result.sent++
      } else {
        console.error(JSON.stringify({ job: 'send-reminders', push_status: status, item_id: reminder.item_id }))
      }
    })
  })
  for (const outcome of await Promise.allSettled(deliveries)) {
    if (outcome.status === 'rejected') console.error(JSON.stringify({ job: 'send-reminders', error: String(outcome.reason) }))
  }
  return result
}

export const sendReminders: Job = {
  name: 'send-reminders',
  schedule: { kind: 'every-minute' },
  run: (env: JobsEnv, now: Date) =>
    dispatchReminders({
      supabaseUrl: env.SUPABASE_URL ?? '',
      secretKey: env.SUPABASE_SECRET_KEY ?? '',
      vapid: { publicKey: env.VAPID_PUBLIC_KEY ?? '', privateKey: env.VAPID_PRIVATE_KEY ?? '', subject: env.VAPID_SUBJECT || 'mailto:cosmos@localhost' },
      fetchFn: fetch,
      now: () => now,
    }),
}
