-- Ubicación opcional en metas (la usan las tareas = metas diarias): texto libre, normalmente un enlace de Google Maps.
alter table cosmos.goals
  add column location text constraint goals_location_chk check (location is null or char_length(location) <= 500);
