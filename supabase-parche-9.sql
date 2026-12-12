-- PARCHE 9 · Copia guardada de los "cambios de estado" + árboles confirmados en el informe
-- Supabase → SQL Editor → pegar todo → Run. Se puede correr más de una vez. Requiere el parche 8.
--
-- Antes, cada visitante que abría el Resumen o tocaba un barrio le pedía a la base recalcular
-- los cambios de las últimas 24 h (160 ms cada vez, decenas de miles de veces).
-- Ahora la base los calcula una vez cada 2 minutos y todos reciben la misma copia.
-- Además, el informe en vivo suma la cifra conservadora de árboles: zonas de ~100 m
-- donde 2 o más vecinos distintos reportaron un árbol caído.

begin;

create table if not exists public.cambios_cache (
  id          int primary key check (id = 1),
  datos       jsonb not null,
  actualizado timestamptz not null
);
alter table public.cambios_cache enable row level security;
revoke all on public.cambios_cache from anon, authenticated;

create or replace function public.cambios_refrescar() returns void
language plpgsql security definer set search_path = public as $$
begin
  if pg_try_advisory_xact_lock(7342002) then
    insert into public.cambios_cache (id, datos, actualizado)
    select 1, coalesce(jsonb_agg(jsonb_build_object('created_at', created_at, 'barrio_id', barrio_id, 'servicio', servicio, 'cambio', cambio) order by created_at desc), '[]'::jsonb), now()
    from (select created_at, barrio_id, servicio, cambio from public.cambios
          where created_at > now() - interval '24 hours' order by created_at desc limit 20000) z
    on conflict (id) do update set datos = excluded.datos, actualizado = excluded.actualizado;
  end if;
end $$;
revoke all on function public.cambios_refrescar() from public, anon, authenticated;

create or replace function public.cambios_rapidos() returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb; a timestamptz;
begin
  select datos, actualizado into d, a from public.cambios_cache where id = 1;
  if a is null or a < now() - interval '10 minutes' then   -- por si el reloj se frenara
    perform public.cambios_refrescar();
    select datos into d from public.cambios_cache where id = 1;
  end if;
  return coalesce(d, '[]'::jsonb);
end $$;
revoke all on function public.cambios_rapidos() from public;
grant execute on function public.cambios_rapidos() to anon, authenticated;

-- informe en vivo: suma árboles confirmados
create or replace function public.informe_calcular() returns jsonb
language sql stable security definer set search_path = public as $$
with t as (
  select device_id, created_at, luz, arbol,
         lag(luz)   over w as luz_ant,
         lag(arbol) over w as arbol_ant
  from public.reportes
  window w as (partition by device_id order by created_at)
),
u as (select distinct on (device_id) * from public.reportes order by device_id, created_at desc),
ua as (select * from u where created_at > now() - interval '24 hours'),
serie as (
  select date_trunc('hour', created_at at time zone 'America/Asuncion') as h,
         count(*) as n,
         round(100.0 * avg(luz::int), 1) as luz_pct,
         count(*) filter (where arbol > 0 and coalesce(arbol_ant, 0) = 0) as arb_n,
         count(*) filter (where arbol_ant > 0 and arbol = 0) as arb_l
  from t where created_at > now() - interval '14 days'
  group by 1
),
v as (select * from public.visitas),
vd as (select device_id, count(distinct sesion) as s,
              count(distinct (created_at at time zone 'America/Asuncion')::date) as d
       from v group by 1),
tramos as (
  select to_timestamp(floor(extract(epoch from created_at) / 300) * 300) as tramo,
         count(distinct sesion) as p
  from v where created_at > now() - interval '14 days'
  group by 1
),
uso_h as (
  select date_trunc('hour', tramo at time zone 'America/Asuncion') as h, max(p) as pico
  from tramos group by 1
)
select jsonb_build_object(
  'stats', jsonb_build_object(
     'reportes',    (select count(*) from public.reportes),
     'vecinos',     (select count(distinct device_id) from public.reportes),
     'ultima_hora', (select count(*) from public.reportes where created_at > now() - interval '1 hour'),
     'barrios',     (select count(distinct barrio_id) from public.reportes where barrio_id is not null),
     'puntos',      (select count(*) from public.puntos)),
  'desde',        (select min(created_at) from public.reportes),
  'vecinos',      (select count(distinct device_id) from public.reportes),
  'reportes',     (select count(*) from public.reportes),
  'actualizaron', (select count(*) from (select 1 from public.reportes group by device_id having count(*) > 1) x),
  'pico_hora',    (select jsonb_build_object('h', to_char(h, 'YYYY-MM-DD"T"HH24:00'), 'n', n) from serie order by n desc limit 1),
  'activos24',    (select count(*) from ua),
  'luz',          (select round(100.0 * avg(luz::int), 1) from ua),
  'agua',         (select round(100.0 * avg(agua::int), 1) from ua),
  'senal',        (select round(100.0 * avg(senal::int), 1) from ua),
  'luz_volvio',   (select count(*) from t where luz_ant = false and luz = true),
  'recortes',     (select count(*) from t where luz_ant = true and luz = false),
  'arboles', jsonb_build_object(
     'reportados', (select count(*) from t where arbol > 0 and coalesce(arbol_ant, 0) = 0),
     'levantados', (select count(*) from t where arbol_ant > 0 and arbol = 0),
     'vigentes',   (select count(*) from u where arbol > 0),
     'cuadras',    (select count(distinct round(coalesce(arbol_lat, lat)::numeric, 3)::text || ',' || round(coalesce(arbol_lng, lng)::numeric, 3)::text) from u where arbol > 0),
     -- zonas de ~100 m con árbol reportado por 2 o más vecinos distintos (cifra conservadora)
     'confirmados', (select count(*) from (select 1 from u where arbol > 0
                      group by round(coalesce(arbol_lat, lat)::numeric, 3), round(coalesce(arbol_lng, lng)::numeric, 3)
                      having count(*) >= 2) z),
     'conf_urg',    (select count(*) from (select 1 from u where arbol > 0
                      group by round(coalesce(arbol_lat, lat)::numeric, 3), round(coalesce(arbol_lng, lng)::numeric, 3)
                      having count(*) >= 2 and max(arbol) >= 3) z),
     'n1', (select count(*) from u where arbol = 1),
     'n2', (select count(*) from u where arbol = 2),
     'n3', (select count(*) from u where arbol = 3),
     'n4', (select count(*) from u where arbol = 4),
     'fotos', (select count(*) from public.reportes where foto is not null)),
  'barrios', (select coalesce(jsonb_agg(jsonb_build_object('id', barrio_id, 'n', n, 'l', l, 'a', a, 's', s)), '[]'::jsonb) from (
     select barrio_id, count(*) as n, round(100.0 * avg((not luz)::int)) as l, round(100.0 * avg((not agua)::int)) as a, round(100.0 * avg((not senal)::int)) as s
     from ua where barrio_id is not null group by 1 having count(*) >= 3) z),
  'barrios_arb', (select coalesce(jsonb_agg(jsonb_build_object('id', barrio_id, 'v', v, 'u', uu)), '[]'::jsonb) from (
     select barrio_id, count(*) as v, count(*) filter (where arbol >= 3) as uu
     from u where arbol > 0 and barrio_id is not null group by 1) z),
  'serie', (select coalesce(jsonb_agg(jsonb_build_object('h', to_char(h, 'YYYY-MM-DD"T"HH24:00'), 'n', n, 'luz', luz_pct, 'an', arb_n, 'al', arb_l) order by h), '[]'::jsonb) from serie),
  'uso', jsonb_build_object(
     'desde',      (select min(created_at) from v),
     'personas',   (select count(*) from vd),
     'nuevas',     (select count(distinct device_id) from v where nuevo),
     'volvieron',  (select count(*) from vd where s >= 2),
     'otro_dia',   (select count(*) from vd where d >= 2),
     'visitas',    (select coalesce(sum(s), 0) from vd),
     'reportaron', (select count(*) from vd where device_id in (select device_id from public.reportes)),
     'ahora',      (select count(distinct sesion) from v where created_at > now() - interval '5 minutes'),
     'p24',        (select count(distinct device_id) from v where created_at > now() - interval '24 hours'),
     'pico',       (select jsonb_build_object('n', p, 't', to_char(tramo at time zone 'America/Asuncion', 'YYYY-MM-DD"T"HH24:MI')) from tramos order by p desc limit 1),
     'serie',      (select coalesce(jsonb_agg(jsonb_build_object('h', to_char(h, 'YYYY-MM-DD"T"HH24:00'), 'p', pico) order by h), '[]'::jsonb) from uso_h))
);
$$;
revoke all on function public.informe_calcular() from public, anon, authenticated;

commit;

select public.cambios_refrescar();
select public.informe_refrescar();
select cron.schedule('cambios-rapidos', '*/2 * * * *', 'select public.cambios_refrescar()');
