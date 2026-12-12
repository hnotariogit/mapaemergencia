-- =====================================================================
--  PARCHE 6 · Ubicación propia del árbol caído
--  Correr UNA vez en SQL Editor, ANTES de subir la versión de la app
--  con UBICACION_ARBOL: true. (Requiere los parches 4 y 5.)
-- =====================================================================
begin;

-- 1) dónde está el árbol, si no es en la cuadra del vecino
alter table public.reportes add column if not exists arbol_lat double precision check (arbol_lat is null or arbol_lat between -25.60 and -25.05);
alter table public.reportes add column if not exists arbol_lng double precision check (arbol_lng is null or arbol_lng between -57.85 and -57.35);
grant select (arbol_lat, arbol_lng) on public.reportes to anon, authenticated;

-- 2) reglas al guardar: igual que antes + ubicación del árbol redondeada a ~10 m
create or replace function public.reportes_antes_de_insertar()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.reportes where created_at > now() - interval '1 minute') > 400 then
    raise exception 'Demasiados reportes en este momento, probá en un minuto';
  end if;
  if exists (select 1 from public.reportes
             where device_id = new.device_id and created_at > now() - interval '1 minute') then
    raise exception 'Esperá un par de minutos antes de volver a reportar';
  end if;
  new.created_at := now();
  new.senal := new.senal_nivel > 0;
  if new.luz then new.sin_luz_desde := null; new.recorte := false;
  elsif new.sin_luz_desde > now() then new.sin_luz_desde := now();
  elsif new.sin_luz_desde < now() - interval '60 days' then new.sin_luz_desde := null;
  end if;
  new.lat := round(new.lat::numeric, 3);
  new.lng := round(new.lng::numeric, 3);
  if coalesce(new.arbol, 0) = 0 then
    new.arbol_lat := null; new.arbol_lng := null;
  else
    new.arbol_lat := round(new.arbol_lat::numeric, 4);
    new.arbol_lng := round(new.arbol_lng::numeric, 4);
  end if;
  new.nota := nullif(btrim(new.nota), '');
  return new;
end $$;

-- 3) la vista del mapa suma la ubicación del árbol
drop view if exists public.ultimos;
create view public.ultimos with (security_invoker = true) as
  select distinct on (device_id)
         id, created_at, device_id, lat, lng, barrio_id, luz, agua, senal, senal_nivel,
         operadora, sin_luz_desde, recorte, arbol, foto, arbol_lat, arbol_lng
  from public.reportes
  where created_at > now() - interval '24 hours'
  order by device_id, created_at desc;
grant select on public.ultimos to anon, authenticated;

commit;
