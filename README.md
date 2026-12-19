# cosmos-backend

API REST de **Cosmos** (metas, hábitos, sistemas, proyectos y notas). Hono + TypeScript en Vercel, sobre el Supabase
del proyecto (esquema `cosmos`). Es el backend que usa la app de Android (`cosmos-android-`); su contrato está en
[`docs/API.md` de esa app](https://github.com/josetellez99/cosmos-android-/blob/main/docs/API.md).

## Cómo funciona

- La app inicia sesión directamente contra Supabase Auth y manda el `access_token` como `Authorization: Bearer …`.
- La API **no guarda secretos ni verifica el token por su cuenta**: lo reenvía a PostgREST junto con la clave pública
  (publishable). Es Supabase quien decide qué ve y cambia el usuario (RLS `user_id = auth.uid()`, restricciones y triggers).
  Un token caducado o falso vuelve como `401` y la app lo renueva.
- Las fotos van al bucket privado `cosmos-personal` de Supabase Storage, en `<uid>/…`, también con el token del usuario.
- CORS abierto (`*`): la web de escritorio vive en otro dominio y nada depende de cookies.
- Los errores salen como `{ "error": "<mensaje en español>" }` con un código no 2xx.

## Endpoints (`/api`)

| Método y ruta | Respuesta |
|---|---|
| `GET /state?today=YYYY-MM-DD[&date=YYYY-MM-DD]` | Todo el estado calculado (ver más abajo) |
| `POST /goals` · `PUT /goals/:id` · `DELETE /goals/:id` | `{ id }` (201 al crear) · `{ id }` · `{ ok }` |
| `POST /goals/:id/complete` `{ completed, today, date? }` | `{ ok }` |

Las metas aceptan `location` (texto ≤ 500, opcional; las tareas guardan ahí un enlace de Google Maps). Un `PUT` sin `location` la conserva.
Avisos: las metas aceptan `remind_minutes` (0–10080 minutos antes de la hora de inicio; `null` = sin aviso) y los elementos de proyecto `due_time` (`HH:MM`) y `remind_minutes`. `GET /state` devuelve además `remind_at` (lo calcula la base de datos, zona `Europe/Madrid`) y `today_tasks[].due_time`. Ver [Avisos](#avisos-de-tareas).
| `POST /habits` · `PUT /habits/:id` · `DELETE /habits/:id` | igual |
| `POST /habits/:id/log` `{ date, done }` | `{ ok }` (idempotente) |
| `POST /systems` · `PUT /systems/:id` · `DELETE /systems/:id` | igual |
| `POST /projects` · `PUT /projects/:id` · `DELETE /projects/:id` | igual; `items` en orden de pantalla |
| `PATCH /items/:id` `{ status, date? }` | `{ ok }` |
| `POST /notes` · `PUT /notes/:id` · `DELETE /notes/:id` | igual |
| `POST /notes/:id/links` `{ links }` · `DELETE /note-links/:id` | `{ ok }` |
| `GET /personal` | `{ areas, items }` de Personales (libros, lugares, películas/series); cada elemento con `image_url` firmada (7 días) |
| `POST /personal/areas` `{ section, name }` · `PUT /personal/areas/:id` `{ name }` · `DELETE …` | `{ id }` · `{ id }` · `{ ok }` (borrar un área deja sus elementos sin área) |
| `POST /personal/items` `{ section, area_id, name, description, location, done }` · `PUT …/:id` (parcial) · `DELETE …/:id` | igual; `section` = `books\|places\|watch` |
| `PUT /personal/items/:id/image` (cuerpo = la foto, `Content-Type: image/jpeg\|png\|webp`, ≤ 4 MB) · `DELETE …/image` | `{ id, image_path, image_url }` · `{ ok }` |
| `GET /calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` (≤ 62 días) | `{ from, to, days: [{ date, habits: [{ id, done }], tasks: [{ id, done }] }] }`: por día, los hábitos que tocan (misma regla que `due_today`) o que se registraron ese día, y las tareas (metas diarias) del día ordenadas por hora. Para la vista mensual de Inicio |
| `POST /push/subscriptions` `{ endpoint, keys: { p256dh, auth }, user_agent? }` · `DELETE /push/subscriptions` `{ endpoint }` | `{ ok }` (201 al registrar; upsert por `endpoint`): navegadores que reciben avisos (Web Push) |
| `GET /health` (también `/api/health`) | público; dice si falta configuración |

`date` es el día para el que se marca y `completed_at` cae en ese día. En `PATCH /items/:id` solo vale hoy o, hasta las 6:00 (zona `COSMOS_TIMEZONE`), también ayer; fuera de esa ventana responde 400. En `POST /goals/:id/complete` vale **cualquier día** (las tareas se pueden completar tarde). Los hábitos (`POST /habits/:id/log`) los limita la app a esa misma ventana.

PostgREST no tiene transacciones entre tablas: al crear una meta, sistema, proyecto o nota con hijos, si los hijos
fallan se borra lo recién creado; al reemplazar hijos (`PUT`) se restauran los anteriores. Los borrados dependen de
`ON DELETE CASCADE` de la base de datos (borrar una nota deja sueltas las notas que contenía).

## Cálculos de `GET /state`

El código original del servidor se perdió, así que estas fórmulas están **reconstruidas** a partir del contrato de la
app, los datos de ejemplo de sus tests y las reglas de la base de datos. Todo es 0–1 y `null` cuando no se puede calcular.

- **Día de referencia**: `date` si viene, si no `today`, si no hoy en `COSMOS_TIMEZONE`.
- **Hábito** (días programados: `weekdays`, `monthdays` con respaldo al último día de mes corto, `interval` desde `start_date`):
  `expected` = días programados anteriores al de referencia (+ el de referencia si ya está hecho, para que un día pendiente
  no cuente en contra); `done` = días programados con registro; `progress = done / expected` (máx. 1).
  `streak` = días programados consecutivos hechos hacia atrás (un día de referencia pendiente no rompe la racha).
- **Hábito de frecuencia** (N veces cada P días): ciclos de P días anclados en `start_date`; `cycle = { done, target, days_left }`
  (`days_left` 0 el último día). Un ciclo cerrado espera N y cuenta `min(registros, N)`; el abierto solo espera lo ya hecho.
  `streak` = ciclos consecutivos que cumplieron el objetivo. `due_today` mientras el ciclo no cumpla el objetivo (o si se hizo hoy).
- **Meta**: `progress` = media ponderada del progreso de sus hijos (hábito, sistema, proyecto u otra meta; un hijo sin dato cuenta 0);
  completada → 1; sin hijos → `null`. `time_progress` = días transcurridos / duración (inclusivo), `days_left` = días hasta `end_date`
  (`null` si ya pasó), `active_today` = `start_date ≤ día ≤ end_date`.
- **Sistema**: media ponderada de sus hábitos. **Proyecto**: media ponderada de los elementos raíz; una etapa promedia sus hijos;
  una tarea vale 1 si está hecha y 0 si no. `tasks_done/tasks_total` cuentan solo `kind = task`.
- **Tareas del día** (`today_daily_goal_ids`): metas `daily` fechadas ese día. **Backlog**: `daily` sin fecha, pendientes o completadas ese día.
  **`today_tasks`**: tareas de proyecto sin hacer con `due_date ≤ día` (`overdue` si es anterior).
- `recent_logs`: registros de las últimas 26 semanas.

## Avisos de tareas

Migración `db/2026-12-19_reminders.sql`: columnas `remind_minutes`/`remind_at`/`reminded_at` en `goals` y `project_items`
(+ `due_time` en `project_items`), tabla `push_subscriptions` y las funciones `claim_due_reminders()` y
`forget_push_subscription()`, solo para `service_role`. **Aplícala antes de desplegar este backend**: `GET /state` ya
pide esas columnas. Los avisos web los envía el Worker de trabajos programados de [`jobs/`](jobs/README.md); Android los
programa en el móvil.

## Trabajos programados (`jobs/`)

Los procesos automáticos (crons) viven en [`jobs/`](jobs/README.md): un Worker de Cloudflare aparte (`cosmos-jobs`), con un
solo cron por minuto y un registro de trabajos. El primero es `send-reminders`, que envía los avisos de tareas por Web
Push. Tiene su propio `package.json` y se despliega con `wrangler deploy` desde esa carpeta; Vercel lo ignora.

## Configuración

| Variable | Qué es |
|---|---|
| `SUPABASE_URL` | URL del proyecto Supabase (pública) |
| `SUPABASE_PUBLISHABLE_KEY` | Clave publishable (pública; nunca la service role) |
| `COSMOS_TIMEZONE` | Zona horaria de "hoy"; por defecto `Europe/Madrid` |

Copia `.env.example` a `.env` para desarrollar. Sin esas variables la función arranca igual y `/health` indica qué falta.

## Desarrollo

```bash
pnpm install
pnpm test        # vitest
pnpm typecheck   # tsc --noEmit
pnpm dev         # http://localhost:4300
```

Despliegue: Vercel (preset de Hono, entrada `src/index.ts`, región `dub1` como Supabase). Con la app de Android hay que
poner `apiBaseUrl` (`app-config.properties`) a `https://<dominio>/api` y recompilar.
