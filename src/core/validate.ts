import { z } from 'zod'

import { ApiError } from './errors.js'
import type { Ctx } from './context.js'
import { isIsoDate } from './dates.js'

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const uuid = z.string().regex(UUID_PATTERN, 'identificador no válido').transform((value) => value.toLowerCase())
export const isoDate = z.string().refine(isIsoDate, 'fecha no válida')
export const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'hora no válida')
/** Minutes before the task time for its reminder (0 = at the time, up to 7 days); null = no reminder. */
export const remindMinutes = z.number().int().min(0).max(10080)

const LABELS: Record<string, string> = {
  name: 'nombre',
  description: 'descripción',
  color: 'color',
  temporality: 'temporalidad',
  start_date: 'fecha de inicio',
  end_date: 'fecha de fin',
  start_time: 'hora de inicio',
  end_time: 'hora de fin',
  children: 'elementos de la meta',
  child_type: 'tipo de elemento',
  child_id: 'elemento',
  weight: 'peso',
  completed: 'completada',
  icon: 'icono',
  schedule_type: 'tipo de frecuencia',
  weekdays: 'días de la semana',
  month_days: 'días del mes',
  interval_days: 'intervalo',
  freq_times: 'veces',
  freq_period_days: 'periodo',
  date: 'fecha',
  done: 'hecho',
  emoji: 'emoji',
  habits: 'hábitos',
  habit_id: 'hábito',
  code: 'código',
  items: 'elementos del proyecto',
  kind: 'tipo',
  status: 'estado',
  due_date: 'fecha límite',
  parent_id: 'elemento padre',
  content: 'contenido',
  links: 'enlaces',
  section: 'sección',
  area_id: 'área',
  location: 'ubicación',
  remind_minutes: 'aviso',
  due_time: 'hora',
  endpoint: 'dirección de avisos',
  keys: 'claves de avisos',
  p256dh: 'claves de avisos',
  auth: 'claves de avisos',
  user_agent: 'navegador',
  position: 'posición',
}

const describe = (issue: z.core.$ZodIssue): string => {
  const field = [...issue.path].reverse().find((part): part is string => typeof part === 'string')
  const label = field ? (LABELS[field] ?? field) : 'cuerpo de la petición'
  if (issue.code === 'invalid_type' && issue.input === undefined) return `Falta el dato obligatorio: ${label}.`
  return `Dato no válido: ${label}.`
}

export const parseWith = <S extends z.ZodType>(schema: S, input: unknown): z.infer<S> => {
  const result = schema.safeParse(input)
  if (result.success) return result.data
  throw new ApiError(400, describe(result.error.issues[0]!))
}

/** The JSON body of a request, validated. A malformed body or an invalid field answers 400. */
export const readBody = async <S extends z.ZodType>(c: Ctx, schema: S): Promise<z.infer<S>> => {
  let input: unknown
  try {
    input = await c.req.json()
  } catch {
    throw new ApiError(400, 'El cuerpo de la petición no es JSON válido.')
  }
  return parseWith(schema, input)
}

/** A uuid path parameter. */
export const idParam = (c: Ctx, name = 'id'): string => {
  const value = c.req.param(name)
  if (!value || !UUID_PATTERN.test(value)) throw new ApiError(400, 'Identificador no válido.')
  return value.toLowerCase()
}

/** Keeps the keys of `source` that were sent; `null` is dropped for the columns that cannot be null (they take their default). */
export const pickColumns = (source: Record<string, unknown>, keys: readonly string[], notNullable: readonly string[] = []): Record<string, unknown> => {
  const row: Record<string, unknown> = {}
  for (const key of keys) {
    const value = source[key]
    if (value === undefined) continue
    if (value === null && notNullable.includes(key)) continue
    row[key] = value
  }
  return row
}
