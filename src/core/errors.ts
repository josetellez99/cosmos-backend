import type { DbFailure } from './db.js'

/** An error with the HTTP status and the Spanish message the app shows as is (`{ "error": "…" }`). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** What each database constraint means for the person using the app. */
const CONSTRAINTS: Record<string, string> = {
  goals_dates_chk: 'La fecha de fin no puede ser anterior a la de inicio.',
  goals_time_order: 'La hora de fin debe ser posterior a la de inicio.',
  goals_times_only_daily: 'Solo las tareas pueden tener hora.',
  goals_undated_only_daily: 'Solo las tareas pueden no tener fecha.',
  habits_dates_chk: 'La fecha de fin no puede ser anterior a la de inicio.',
  habits_schedule_chk: 'La frecuencia del hábito no es válida (las veces deben caber en el periodo).',
  habits_weekdays_chk: 'Los días de la semana deben ir de 1 a 7.',
  habits_month_days_chk: 'Los días del mes deben ir de 1 a 31.',
  projects_dates_chk: 'La fecha de fin no puede ser anterior a la de inicio.',
  projects_code_unique: 'Ya existe un proyecto con ese código.',
  project_items_not_self: 'Un elemento no puede ser su propio padre.',
  goal_children_not_self: 'Una meta no puede contenerse a sí misma.',
  goal_children_one_child: 'El elemento de la meta no es válido.',
  note_links_not_self: 'Una nota no puede enlazarse consigo misma.',
  note_links_one_target: 'Cada enlace debe apuntar a una meta, un proyecto o una nota.',
  note_links_uq_goal: 'La nota ya está enlazada a esa meta.',
  note_links_uq_project: 'La nota ya está enlazada a ese proyecto.',
  note_links_uq_parent: 'La nota ya está dentro de esa nota.',
  habit_logs_unique: 'Ese día ya está marcado.',
}

const constraintOf = (message: string): string | undefined => /constraint "([^"]+)"/.exec(message)?.[1]

/** Maps a failed database call to the error the API answers. */
export const failure = ({ status, error }: DbFailure): ApiError => {
  const known = constraintOf(error.message)
  const friendly = known ? CONSTRAINTS[known] : undefined
  if (status === 401 || error.code === 'unauthorized' || error.code === 'PGRST301' || error.code === 'PGRST303') {
    return new ApiError(401, 'La sesión ya no es válida. Vuelve a iniciar sesión.')
  }
  if (status >= 500 || error.code === 'db_timeout' || error.code === 'db_unavailable') {
    return new ApiError(status === 503 ? 503 : 502, error.code === 'db_timeout' ? 'La base de datos tardó demasiado en responder.' : 'No se pudo contactar con la base de datos.')
  }
  switch (error.code) {
    case '23505':
      return new ApiError(409, friendly ?? 'Ya existe un elemento con esos datos.')
    case '23503':
      return new ApiError(409, 'El elemento relacionado no existe.')
    case '23514':
    case '23502':
    case '22P02':
    case '22007':
    case '22008':
      return new ApiError(400, friendly ?? 'Algún dato no es válido.')
    case '42501':
      return new ApiError(403, 'No tienes permiso para hacer eso.')
    default:
      // Triggers (`raise exception`) already carry a message written for people.
      return new ApiError(status === 404 ? 404 : 400, friendly ?? (error.code === 'P0001' && error.message ? error.message : 'No se pudo completar la operación.'))
  }
}

/** A completion for a day that can no longer be marked (only today, or yesterday until 06:00). */
export const LATE_MARK = 'El día anterior solo se puede marcar hasta las 6:00.'
