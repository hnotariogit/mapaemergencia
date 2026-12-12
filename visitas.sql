-- VISITAS DE LA PÁGINA · Mapa de emergencia Asunción
-- Supabase → SQL Editor → pegar → Run. Solo lee. Requiere supabase-parche-7.sql.
-- Cuenta desde que se activó el contador (no hay datos de antes).
-- "Persona" = un navegador (un celular). Hora de Paraguay.

-- 1) RESUMEN
with v as (select * from public.visitas),
dias as (select device_id, count(distinct (created_at at time zone 'America/Asuncion')::date) as d,
                count(distinct sesion) as s from v group by 1),
rep as (select distinct device_id from public.reportes),
sim as (  -- personas en simultáneo, por tramos de 5 minutos
  select to_timestamp(floor(extract(epoch from created_at) / 300) * 300) as tramo,
         count(distinct sesion) as personas
  from v group by 1)
select indicador, valor from (
  select 1 as ord, 'Contando desde' as indicador, to_char(min(created_at) at time zone 'America/Asuncion', 'DD/MM HH24:MI') as valor from v
  union all select 2, 'Personas distintas que entraron', count(distinct device_id)::text from v
  union all select 3, '… primera vez en el mapa', count(distinct device_id) filter (where nuevo)::text from v
  union all select 4, '… ya habían entrado antes', (count(distinct device_id) - count(distinct device_id) filter (where nuevo))::text from v
  union all select 5, 'Visitas (veces que se abrió el mapa)', count(distinct sesion)::text from v
  union all select 6, 'Personas que volvieron (abrieron 2 veces o más)', count(*) filter (where s >= 2)::text from dias
  union all select 7, 'Personas que volvieron otro día', count(*) filter (where d >= 2)::text from dias
  union all select 8, 'Visitas por persona (promedio)', round(avg(s), 1)::text from dias
  union all select 9, 'Personas que entraron y reportaron', (select count(*) from dias join rep using (device_id))::text
  union all select 10, 'En simultáneo AHORA (últimos 5 min)', (select count(distinct sesion) from v where created_at > now() - interval '5 minutes')::text
  union all select 11, 'Pico en simultáneo', (select personas || ' personas · ' || to_char(tramo at time zone 'America/Asuncion', 'DD/MM HH24:MI') from sim order by personas desc limit 1)
  union all select 12, 'Personas últimas 24 h', (select count(distinct device_id) from v where created_at > now() - interval '24 hours')::text
  union all select 13, 'Personas última hora', (select count(distinct device_id) from v where created_at > now() - interval '1 hour')::text
) x order by ord;

-- 2) POR HORA (para graficar: en simultáneo = promedio de los tramos de 5 min de esa hora)
-- select to_char(date_trunc('hour', tramo at time zone 'America/Asuncion'), 'DD/MM HH24:00') as hora,
--        max(personas) as pico_simultaneo, round(avg(personas)) as promedio_simultaneo
-- from (select to_timestamp(floor(extract(epoch from created_at) / 300) * 300) as tramo, count(distinct sesion) as personas
--       from public.visitas group by 1) s
-- group by 1 order by 1;

-- 3) POR DÍA
-- select (created_at at time zone 'America/Asuncion')::date as dia,
--        count(distinct device_id) as personas,
--        count(distinct device_id) filter (where nuevo) as nuevas,
--        count(distinct sesion) as visitas
-- from public.visitas group by 1 order by 1;
