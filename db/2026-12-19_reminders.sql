-- Avisos de tareas con antelación configurable.
-- Tareas = metas diarias (día + hora de inicio) y tareas de proyecto, que ganan una hora opcional (due_time).
-- remind_minutes: minutos de antelación (0 = a la hora; null = sin aviso). remind_at lo calcula un trigger (zona
-- Europe/Madrid, la misma que COSMOS_TIMEZONE), así el backend y el MCP (que escribe por PostgREST) obtienen lo mismo.
-- reminded_at: cuándo se envió el aviso; vuelve a null si cambia el momento del aviso.
-- Los avisos web los envía el Worker de trabajos (cosmos-backend/jobs) con claim_due_reminders(); Android los programa
-- en el móvil a partir de /state.

create or replace function cosmos.reminders_timezone() returns text
  language sql immutable set search_path = '' as $$ select 'Europe/Madrid'::text $$;

alter table cosmos.goals
  add column remind_minutes int constraint goals_remind_minutes_chk check (remind_minutes between 0 and 10080),
  add column remind_at timestamptz,
  add column reminded_at timestamptz;

alter table cosmos.project_items
  add column due_time time,
  add column remind_minutes int constraint project_items_remind_minutes_chk check (remind_minutes between 0 and 10080),
  add column remind_at timestamptz,
  add column reminded_at timestamptz;

create or replace function cosmos.set_goal_remind_at() returns trigger
  language plpgsql set search_path = '' as $$
begin
  new.remind_at := case
    when new.temporality::text = 'daily' and new.start_date is not null and new.start_time is not null and new.remind_minutes is not null
      then ((new.start_date + new.start_time) at time zone cosmos.reminders_timezone()) - make_interval(mins => new.remind_minutes)
  end;
  if tg_op = 'UPDATE' and new.remind_at is distinct from old.remind_at then
    new.reminded_at := null;
  end if;
  return new;
end $$;

create trigger goals_remind_at before insert or update on cosmos.goals
  for each row execute function cosmos.set_goal_remind_at();

create or replace function cosmos.set_project_item_remind_at() returns trigger
  language plpgsql set search_path = '' as $$
begin
  new.remind_at := case
    when new.kind::text = 'task' and new.due_date is not null and new.due_time is not null and new.remind_minutes is not null
      then ((new.due_date + new.due_time) at time zone cosmos.reminders_timezone()) - make_interval(mins => new.remind_minutes)
  end;
  if tg_op = 'UPDATE' and new.remind_at is distinct from old.remind_at then
    new.reminded_at := null;
  end if;
  return new;
end $$;

create trigger project_items_remind_at before insert or update on cosmos.project_items
  for each row execute function cosmos.set_project_item_remind_at();

create index goals_remind_at_idx on cosmos.goals (remind_at) where remind_at is not null and reminded_at is null;
create index project_items_remind_at_idx on cosmos.project_items (remind_at) where remind_at is not null and reminded_at is null;

-- Navegadores donde el usuario aceptó avisos (Web Push). Uno por endpoint.
create table cosmos.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique constraint push_subscriptions_endpoint_chk check (char_length(endpoint) <= 1000),
  p256dh text not null constraint push_subscriptions_p256dh_chk check (char_length(p256dh) <= 200),
  auth text not null constraint push_subscriptions_auth_chk check (char_length(auth) <= 100),
  user_agent text constraint push_subscriptions_user_agent_chk check (user_agent is null or char_length(user_agent) <= 300),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index push_subscriptions_user_idx on cosmos.push_subscriptions (user_id);

alter table cosmos.push_subscriptions enable row level security;
create policy push_subscriptions_select on cosmos.push_subscriptions for select to authenticated using (user_id = auth.uid());
create policy push_subscriptions_insert on cosmos.push_subscriptions for insert to authenticated with check (user_id = auth.uid());
create policy push_subscriptions_update on cosmos.push_subscriptions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy push_subscriptions_delete on cosmos.push_subscriptions for delete to authenticated using (user_id = auth.uid());
grant select, insert, update, delete on cosmos.push_subscriptions to authenticated;
grant all on cosmos.push_subscriptions to service_role;

-- Reclama los avisos vencidos (como mucho 1 hora tarde), los marca como enviados y los devuelve con las suscripciones
-- de su usuario. Solo para el Worker de trabajos (service_role).
create or replace function cosmos.claim_due_reminders()
  returns table (kind text, item_id uuid, project_id uuid, user_id uuid, name text, starts_at timestamptz, remind_minutes int, subscriptions jsonb)
  language sql security definer set search_path = '' as $$
  with due_goals as (
    update cosmos.goals g set reminded_at = now()
    where g.id in (
      select c.id from cosmos.goals c
      where c.remind_at <= now() and c.remind_at > now() - interval '1 hour'
        and c.reminded_at is null and c.completed_at is null and not c.archived
      for update skip locked
    )
    returning 'goal'::text as kind, g.id as item_id, null::uuid as project_id, g.user_id, g.name,
      g.remind_at + make_interval(mins => g.remind_minutes) as starts_at, g.remind_minutes
  ),
  due_items as (
    update cosmos.project_items i set reminded_at = now()
    from cosmos.projects p
    where p.id = i.project_id and i.id in (
      select c.id from cosmos.project_items c join cosmos.projects cp on cp.id = c.project_id
      where c.remind_at <= now() and c.remind_at > now() - interval '1 hour'
        and c.reminded_at is null and c.completed_at is null and c.status::text <> 'done' and not cp.archived
      for update of c skip locked
    )
    returning 'project_item'::text as kind, i.id as item_id, i.project_id, p.user_id, i.name,
      i.remind_at + make_interval(mins => i.remind_minutes) as starts_at, i.remind_minutes
  ),
  due as (select * from due_goals union all select * from due_items)
  select d.kind, d.item_id, d.project_id, d.user_id, d.name, d.starts_at, d.remind_minutes,
    coalesce((
      select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth) order by s.created_at)
      from cosmos.push_subscriptions s where s.user_id = d.user_id
    ), '[]'::jsonb)
  from due d
$$;

-- Borra una suscripción que el servicio push dio por caducada (404/410). Solo para el Worker de trabajos.
create or replace function cosmos.forget_push_subscription(p_endpoint text) returns void
  language sql security definer set search_path = '' as $$
  delete from cosmos.push_subscriptions where endpoint = p_endpoint
$$;

revoke all on function cosmos.claim_due_reminders() from public, anon, authenticated;
revoke all on function cosmos.forget_push_subscription(text) from public, anon, authenticated;
grant execute on function cosmos.claim_due_reminders() to service_role;
grant execute on function cosmos.forget_push_subscription(text) to service_role;
