-- DIAGNÓSTICO DE USO Y RENDIMIENTO · Mapa de emergencia Asunción
-- Supabase → SQL Editor → pegar todo → Run → botón para copiar/exportar el resultado.
-- Solo lee. Devuelve una sola tabla: sección · dato · valor.

with
t as (
  select device_id, created_at, luz, agua, senal, arbol,
         lag(luz) over w as luz_a, lag(agua) over w as agua_a, lag(senal) over w as senal_a, lag(arbol) over w as arbol_a,
         row_number() over w as nro
  from public.reportes
  window w as (partition by device_id order by created_at)
),
upd as (select * from t where nro > 1),
h24 as (
  select date_trunc('hour', created_at at time zone 'America/Asuncion') as h,
         count(*) as total, count(*) filter (where nro = 1) as nuevos
  from t where created_at > now() - interval '24 hours' group by 1
),
tramos as (
  select to_timestamp(floor(extract(epoch from created_at) / 300) * 300) as tramo, count(distinct sesion) as p
  from public.visitas where created_at > now() - interval '24 hours' group by 1
),
q as (
  select calls, total_exec_time, mean_exec_time,
         100 * total_exec_time / nullif(sum(total_exec_time) over (), 0) as pct,
         left(regexp_replace(query, '\s+', ' ', 'g'), 110) as consulta
  from extensions.pg_stat_statements
  order by total_exec_time desc limit 12
)
select seccion, dato, valor from (
  -- 1. tamaño de la base
  select 1 as o, 'Tamaño' as seccion, 'Base completa' as dato, pg_size_pretty(pg_database_size(current_database())) as valor
  union all
  select 2, 'Tamaño', relname || ' (' || n_live_tup || ' filas)', pg_size_pretty(pg_total_relation_size(relid))
  from pg_stat_user_tables where schemaname = 'public'

  -- 2. qué son las actualizaciones
  union all select 10, 'Actualizaciones', 'Total (reportes después del primero)', count(*)::text from upd
  union all select 11, 'Actualizaciones', 'Sin cambios ("sigo igual")', count(*)::text from upd
    where luz = luz_a and agua = agua_a and senal = senal_a and arbol is not distinct from arbol_a
  union all select 12, 'Actualizaciones', 'Solo respondió lo del árbol', count(*)::text from upd
    where luz = luz_a and agua = agua_a and senal = senal_a and arbol is distinct from arbol_a
  union all select 13, 'Actualizaciones', 'Cambió luz, agua o señal', count(*)::text from upd
    where luz <> luz_a or agua <> agua_a or senal <> senal_a
  union all select 14, 'Actualizaciones', 'Vecinos con 5 o más reportes', count(*)::text
    from (select device_id from public.reportes group by 1 having count(*) >= 5) x

  -- 3. ritmo de las últimas 24 h
  union all select 20, 'Últimas 24 h', 'Reportes (nuevos + actualizaciones)', coalesce(sum(total), 0)::text from h24
  union all select 21, 'Últimas 24 h', 'Vecinos nuevos', coalesce(sum(nuevos), 0)::text from h24
  union all select 22, 'Últimas 24 h', 'Hora con más reportes', (select to_char(h, 'DD/MM HH24:00') || ' · ' || total from h24 order by total desc limit 1)
  union all select 23, 'Últimas 24 h', 'Hora más tranquila', (select to_char(h, 'DD/MM HH24:00') || ' · ' || total from h24 order by total limit 1)
  union all select 24, 'Últimas 24 h', 'Pico de personas en simultáneo', (select p || ' · ' || to_char(tramo at time zone 'America/Asuncion', 'DD/MM HH24:MI') from tramos order by p desc limit 1)
  union all select 25, 'Últimas 24 h', 'Registros de visitas guardados', (select count(*)::text from public.visitas where created_at > now() - interval '24 hours')

  -- 4. salud de la base
  union all select 30, 'Base', 'Conexiones activas / abiertas',
    (select count(*) filter (where state = 'active') || ' / ' || count(*) from pg_stat_activity where datname = current_database())
  union all select 31, 'Base', 'Lecturas desde memoria (ideal > 99%)',
    (select round(100.0 * sum(heap_blks_hit) / nullif(sum(heap_blks_hit + heap_blks_read), 0), 2) || '%' from pg_statio_user_tables)
  union all select 32, 'Base', 'Informe en vivo actualizado', (select to_char(actualizado at time zone 'America/Asuncion', 'DD/MM HH24:MI:SS') from public.informe_cache where id = 1)
  union all select 33, 'Base', 'Reloj del informe: últimas ejecuciones OK / con error',
    (select count(*) filter (where status = 'succeeded') || ' / ' || count(*) filter (where status = 'failed') from cron.job_run_details where start_time > now() - interval '24 hours')

  -- 5. consultas que más tiempo de base consumen (desde el último reinicio de estadísticas)
  union all
  select 40 + row_number() over (order by total_exec_time desc), 'Consultas pesadas',
         round(pct::numeric, 1) || '% · ' || calls || ' veces · ' || round(mean_exec_time::numeric, 1) || ' ms c/u',
         consulta
  from q
) x
order by o;
