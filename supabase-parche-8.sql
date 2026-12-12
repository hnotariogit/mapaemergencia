-- PARCHE 8 · Informe en vivo (mapaemergencia.org/informe.html)
-- Supabase → SQL Editor → pegar todo → Run. Se puede correr más de una vez.
-- Requiere los parches 4 a 7.
--
-- La base recalcula el informe sola cada 5 minutos (pg_cron) y guarda una copia.
-- La página solo lee esa copia: aunque lo abran miles de personas, no carga la base.
-- Solo publica totales: nada de comentarios, ubicaciones exactas ni identificadores.

begin;

create table if not exists public.informe_cache (
  id          int primary key check (id = 1),
  datos       jsonb not null,
  actualizado timestamptz not null
);
alter table public.informe_cache enable row level security;
revoke all on public.informe_cache from anon, authenticated;

-- cálculo completo (no se puede llamar desde la página)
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

-- recalcula y guarda (lo usa el reloj interno; no se puede llamar desde la página)
create or replace function public.informe_refrescar() returns void
language plpgsql security definer set search_path = public as $$
begin
  if pg_try_advisory_xact_lock(7342001) then
    insert into public.informe_cache (id, datos, actualizado) values (1, public.informe_calcular(), now())
      on conflict (id) do update set datos = excluded.datos, actualizado = excluded.actualizado;
  end if;
end $$;
revoke all on function public.informe_refrescar() from public, anon, authenticated;

-- lo que pide la página: la copia guardada (si el reloj se frenara, la recalcula ella)
create or replace function public.informe() returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb; a timestamptz;
begin
  select datos, actualizado into d, a from public.informe_cache where id = 1;
  if a is null or a < now() - interval '20 minutes' then
    perform public.informe_refrescar();
    select datos, actualizado into d, a from public.informe_cache where id = 1;
  end if;
  return coalesce(d, '{}'::jsonb) || jsonb_build_object('actualizado', a);
end $$;
revoke all on function public.informe() from public;
grant execute on function public.informe() to anon, authenticated;

-- contadores de la barra superior del mapa (antes cada visitante los recalculaba)
create or replace function public.estadisticas_rapidas() returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb; a timestamptz;
begin
  select datos -> 'stats', actualizado into d, a from public.informe_cache where id = 1;
  if a is null or a < now() - interval '20 minutes' then
    perform public.informe_refrescar();
    select datos -> 'stats', actualizado into d, a from public.informe_cache where id = 1;
  end if;
  return d;
end $$;
revoke all on function public.estadisticas_rapidas() from public;
grant execute on function public.estadisticas_rapidas() to anon, authenticated;

commit;

-- primera copia
select public.informe_refrescar();

-- reloj interno: recalcula cada 5 minutos.
-- Si SOLO esta parte da error, avisame: el informe igual funciona, se recalcula al abrirlo.
create extension if not exists pg_cron;
select cron.schedule('informe-en-vivo', '*/5 * * * *', 'select public.informe_refrescar()');
