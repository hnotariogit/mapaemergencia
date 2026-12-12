-- =====================================================================
--  PARCHE 3 · Privacidad: los comentarios dejan de ser públicos
--  (correr UNA vez en SQL Editor, DESPUÉS de subir la versión nueva de la app)
-- =====================================================================
begin;

revoke select on public.reportes from anon, authenticated;
grant select (id, created_at, device_id, lat, lng, barrio_id, luz, agua, senal, senal_nivel,
              operadora, sin_luz_desde, recorte) on public.reportes to anon, authenticated;

-- la vista del mapa, sin comentarios (se borra y se crea de nuevo)
drop view if exists public.ultimos;
create view public.ultimos with (security_invoker = true) as
  select distinct on (device_id)
         id, created_at, device_id, lat, lng, barrio_id, luz, agua, senal, senal_nivel,
         operadora, sin_luz_desde, recorte
  from public.reportes
  where created_at > now() - interval '24 hours'
  order by device_id, created_at desc;
grant select on public.ultimos to anon, authenticated;

commit;
