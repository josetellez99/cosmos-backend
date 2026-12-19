# cosmos-jobs

Worker de Cloudflare con los **trabajos programados** de Cosmos (procesos automáticos). Vive aquí, junto a las
migraciones de `../db` que usa, pero se despliega aparte: no forma parte del backend de Vercel (`../.vercelignore`).

## Cómo funciona

- Un solo cron, cada minuto (`wrangler.jsonc`). En cada ejecución, `src/registry.ts` mira qué trabajos tocan
  (`every-minute` o `daily` a una hora `HH:MM` de Madrid) y los ejecuta uno a uno, aislados: si uno falla, los demás
  siguen y el error queda en el log del Worker (JSON por línea).
- Así los trabajos nuevos no gastan más crons de la cuenta de Cloudflare.

## Trabajos

| Trabajo | Cuándo | Qué hace |
|---|---|---|
| `send-reminders` | cada minuto | Reclama los avisos vencidos con `cosmos.claim_due_reminders()` (los marca como enviados; como mucho 1 h tarde) y manda un Web Push a cada navegador del usuario. Borra con `forget_push_subscription()` las suscripciones caducadas (404/410). Sin secretos, no hace nada. |

Para añadir uno: crea `src/jobs/<nombre>.ts` que exporte un `Job` (`name`, `schedule`, `run(env, now)`), añádelo a
`JOBS` en `src/jobs/index.ts` y escribe su test en `test/`.

Web Push va sin librerías (`src/push/webpush.ts`): cifrado RFC 8291 (`aes128gcm`) y VAPID (RFC 8292) con WebCrypto,
comprobado contra el ejemplo del RFC.

## Configuración

| Nombre | Tipo | Qué es |
|---|---|---|
| `SUPABASE_URL` | var | URL del proyecto Supabase |
| `VAPID_PUBLIC_KEY` | var | Clave pública VAPID (base64url). La misma que `VITE_VAPID_PUBLIC_KEY` de `cosmos-web` |
| `VAPID_SUBJECT` | var | Contacto para los servicios push, p. ej. `mailto:tu@correo` |
| `SUPABASE_SECRET_KEY` | secreto | Clave secreta de Supabase (`sb_secret_…`) o la `service_role` antigua. Solo puede llamar a las dos funciones de avisos que necesita, pero salta la RLS: no la pongas en ningún otro sitio |
| `VAPID_PRIVATE_KEY` | secreto | Clave privada VAPID (base64url) |

Generar un par VAPID (una vez):

```bash
npx web-push generate-vapid-keys --json
```

## Desarrollo y despliegue

```bash
pnpm install
pnpm typecheck && pnpm test
pnpm dev                      # wrangler dev --test-scheduled; dispara el cron con curl "localhost:8787/__scheduled"
wrangler secret put SUPABASE_SECRET_KEY
wrangler secret put VAPID_PRIVATE_KEY
pnpm deploy                   # wrangler deploy
```

Antes del primer despliegue hay que aplicar `../db/2026-12-19_reminders.sql`.
