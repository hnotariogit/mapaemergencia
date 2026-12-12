-- =====================================================================
--  PARCHE 5 · Niveles de urgencia y foto opcional del árbol caído
--  Correr UNA vez en SQL Editor, DESPUÉS del parche 4 y ANTES de subir
--  la versión de la app con FOTOS_ARBOL: true.
-- =====================================================================
begin;

-- 0) niveles de urgencia del árbol: 0 no · 1 vereda · 2 un carril · 3 corta el paso · 4 sobre cables
alter table public.reportes drop constraint if exists reportes_arbol_check;
alter table public.reportes add constraint reportes_arbol_check check (arbol between 0 and 4);

-- 1) columna con la ruta de la foto (dentro del bucket "arboles")
alter table public.reportes add column if not exists foto text
  check (foto is null or foto ~ '^[0-9a-z/_.-]{10,120}$');
grant select (foto) on public.reportes to anon, authenticated;

-- 2) la vista del mapa suma la foto
drop view if exists public.ultimos;
create view public.ultimos with (security_invoker = true) as
  select distinct on (device_id)
         id, created_at, device_id, lat, lng, barrio_id, luz, agua, senal, senal_nivel,
         operadora, sin_luz_desde, recorte, arbol, foto
  from public.reportes
  where created_at > now() - interval '24 hours'
  order by device_id, created_at desc;
grant select on public.ultimos to anon, authenticated;

-- 3) almacenamiento de fotos: público para ver, máx. 1 MB, solo JPEG
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('arboles', 'arboles', true, 1048576, array['image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = 1048576, allowed_mime_types = array['image/jpeg'];

-- cualquiera puede SUBIR fotos a ese bucket; nadie puede borrarlas ni reemplazarlas desde la web
drop policy if exists "subir fotos de arboles" on storage.objects;
create policy "subir fotos de arboles" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'arboles');

commit;
