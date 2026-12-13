-- Personales: listas de libros, lugares y películas/series. Aplicada en Supabase (proyecto "personals") el 2026-12-13.
-- Tablas cosmos.personal_areas y cosmos.personal_items (RLS user_id = auth.uid()) y bucket privado `cosmos-personal`
-- (cada persona solo lee/escribe <uid>/...). Ver README para el contrato.
create table cosmos.personal_areas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  section text not null constraint personal_areas_section_chk check (section in ('books','places','watch')),
  name text not null constraint personal_areas_name_chk check (char_length(name) between 1 and 80),
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create index personal_areas_user_idx on cosmos.personal_areas (user_id, section, position);

create table cosmos.personal_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  section text not null constraint personal_items_section_chk check (section in ('books','places','watch')),
  area_id uuid references cosmos.personal_areas(id) on delete set null,
  name text not null constraint personal_items_name_chk check (char_length(name) between 1 and 200),
  description text constraint personal_items_description_chk check (description is null or char_length(description) <= 5000),
  location text constraint personal_items_location_chk check (location is null or char_length(location) <= 300),
  image_path text,
  done boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index personal_items_user_idx on cosmos.personal_items (user_id, section, created_at desc);
create index personal_items_area_idx on cosmos.personal_items (area_id);
create trigger personal_items_touch before update on cosmos.personal_items for each row execute function cosmos.touch_updated_at();

alter table cosmos.personal_areas enable row level security;
alter table cosmos.personal_items enable row level security;
create policy personal_areas_own on cosmos.personal_areas for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy personal_items_own on cosmos.personal_items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on cosmos.personal_areas, cosmos.personal_items from anon, public;
grant select, insert, update, delete on cosmos.personal_areas, cosmos.personal_items to authenticated;
grant all on cosmos.personal_areas, cosmos.personal_items to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cosmos-personal', 'cosmos-personal', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
create policy cosmos_personal_select on storage.objects for select to authenticated
  using (bucket_id = 'cosmos-personal' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy cosmos_personal_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'cosmos-personal' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy cosmos_personal_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cosmos-personal' and (storage.foldername(name))[1] = (select auth.uid())::text);
