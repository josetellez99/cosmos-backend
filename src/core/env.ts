import { z } from 'zod'

const blankIsUnset = <S extends z.ZodType>(schema: S) =>
  z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), schema)

/**
 * Configuration. Everything is optional so the function always boots: while a value is missing, /health says
 * which one and /api answers 503. Nothing here is a secret: the Supabase URL and the publishable key are public
 * and every query carries the signed-in user's token, so RLS decides.
 */
const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4300),
  SUPABASE_URL: blankIsUnset(z.url().optional()),
  SUPABASE_PUBLISHABLE_KEY: blankIsUnset(z.string().min(1).optional()),
  /** Time zone for "today" when a request does not say it, and for "completed on day X" in the backlog. */
  COSMOS_TIMEZONE: z
    .string()
    .default('Europe/Madrid')
    .refine((zone) => Intl.supportedValuesOf('timeZone').includes(zone) || zone === 'UTC', 'zona horaria no válida'),
})

export type Env = z.infer<typeof EnvSchema>

export const parseEnv = (source: NodeJS.ProcessEnv): Env => EnvSchema.parse(source)

export const REQUIRED_KEYS = ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY'] as const

export const missingKeys = (env: Env): string[] => REQUIRED_KEYS.filter((key) => env[key] === undefined)
