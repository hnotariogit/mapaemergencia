-- ÁRBOLES CAÍDOS · cifras conservadoras
-- Supabase → SQL Editor → pegar → Run. Solo lee.
-- Usa el último reporte de cada vecino que todavía marca un árbol (no lo dio por levantado),
-- ubicado donde lo marcó (o en su casa si no marcó otro lugar).

with u as (
  select distinct on (device_id) device_id, created_at, arbol,
         coalesce(arbol_lat, lat) as y, coalesce(arbol_lng, lng) as x
  from public.reportes
  order by device_id, created_at desc
),
a as (select * from u where arbol > 0),
z100 as (  -- zonas de ~100 m
  select round(y::numeric, 3) as zy, round(x::numeric, 3) as zx, count(*) as vecinos, max(arbol) as peor
  from a group by 1, 2
),
z200 as (  -- zonas de ~200 m
  select floor(y / 0.002) as zy, floor(x / 0.002) as zx, count(*) as vecinos
  from a group by 1, 2
)
select indicador, valor from (
  select 1 as o, 'Reportes de árbol vigentes (sin depurar)' as indicador, count(*)::text as valor from a
  union all select 2, 'Zonas de ~100 m con al menos un reporte', count(*)::text from z100
  union all select 3, 'Zonas de ~200 m con al menos un reporte', count(*)::text from z200
  union all select 4, 'Zonas de ~100 m confirmadas por 2 o más vecinos', count(*)::text from z100 where vecinos >= 2
  union all select 5, 'Zonas de ~100 m con árbol urgente (cables o corta el paso)', count(*)::text from z100 where peor >= 3
  union all select 6, 'Urgentes y confirmados por 2 o más vecinos', count(*)::text from z100 where peor >= 3 and vecinos >= 2
  union all select 7, 'Zonas de ~100 m reportadas en las últimas 12 h', (select count(distinct (round(y::numeric, 3), round(x::numeric, 3)))::text from a where created_at > now() - interval '12 hours')
  union all select 8, 'Vecinos que reportaron un árbol / total de vecinos',
    (select count(*) filter (where arbol > 0) || ' / ' || count(*) || ' (' || round(100.0 * count(*) filter (where arbol > 0) / nullif(count(*), 0)) || '%)' from u)
) x order by o;
