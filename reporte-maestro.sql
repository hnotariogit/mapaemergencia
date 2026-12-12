-- REPORTE MAESTRO · Mapa de emergencia Asunción
-- Supabase → SQL Editor → pegar todo → Run. Solo lee datos, no cambia nada.
-- Requiere los parches 5 y 6 (columnas foto y arbol_lat/arbol_lng).
-- Horas en hora de Paraguay.

with t as (
  select device_id, created_at, luz, arbol,
         lag(luz)   over w as luz_ant,
         lag(arbol) over w as arbol_ant
  from public.reportes
  window w as (partition by device_id order by created_at)
),
u as (   -- último reporte de cada vecino
  select distinct on (device_id) *
  from public.reportes
  order by device_id, created_at desc
),
ua as (select * from u where created_at > now() - interval '24 hours')
select indicador, valor from (
  select 1 as ord, 'Vecinos que reportaron (total)' as indicador, count(distinct device_id)::text as valor from public.reportes
  union all select 2, 'Reportes totales (incluye actualizaciones)', count(*)::text from public.reportes
  union all select 3, 'Vecinos que actualizaron al menos una vez', count(*)::text from (select device_id from public.reportes group by 1 having count(*) > 1) x
  union all select 4, 'Primer reporte', to_char(min(created_at) at time zone 'America/Asuncion', 'DD/MM HH24:MI') from public.reportes
  union all select 5, 'Hora con más reportes', (select to_char(h, 'DD/MM HH24:00') || ' · ' || n || ' reportes' from (select date_trunc('hour', created_at at time zone 'America/Asuncion') as h, count(*) as n from public.reportes group by 1) z order by n desc limit 1)
  union all select 10, '— SERVICIOS —', ''
  union all select 11, 'Vecinos activos (reportaron en las últimas 24 h)', count(*)::text from ua
  union all select 12, '% con luz (activos 24 h)', round(100.0 * avg(luz::int), 1)::text || '%' from ua
  union all select 13, '% con agua (activos 24 h)', round(100.0 * avg(agua::int), 1)::text || '%' from ua
  union all select 14, '% con señal (activos 24 h)', round(100.0 * avg(senal::int), 1)::text || '%' from ua
  union all select 15, 'Casos resueltos de luz (pasaron de sin luz a con luz)', count(*)::text from t where luz_ant = false and luz = true
  union all select 16, 'Recortes (tenían luz y se cortó otra vez)', count(*)::text from t where luz_ant = true and luz = false
  union all select 20, '— ÁRBOLES CAÍDOS —', ''
  union all select 21, 'Árboles reportados (total histórico)', count(*)::text from t where arbol > 0 and coalesce(arbol_ant, 0) = 0
  union all select 22, 'Árboles levantados (los vecinos marcaron resuelto)', count(*)::text from t where arbol_ant > 0 and arbol = 0
  union all select 23, 'Siguen caídos (reportes vigentes)', count(*)::text from u where arbol > 0
  union all select 24, 'Siguen caídos · en cuadras distintas', count(distinct round(coalesce(arbol_lat, lat)::numeric, 3)::text || ',' || round(coalesce(arbol_lng, lng)::numeric, 3)::text)::text from u where arbol > 0
  union all select 25, 'Siguen caídos · cortan todo el paso', count(*)::text from u where arbol = 3
  union all select 26, 'Siguen caídos · sobre cables', count(*)::text from u where arbol = 4
  union all select 27, 'Siguen caídos · ocupan un carril', count(*)::text from u where arbol = 2
  union all select 28, 'Siguen caídos · en la vereda', count(*)::text from u where arbol = 1
  union all select 29, 'Fotos de árboles subidas', count(*)::text from public.reportes where foto is not null
) x
order by ord;


-- ────────────────────────────────────────────────────────────────────
-- PICOS DE GENTE EN SIMULTÁNEO  (esto NO va en el SQL Editor)
-- Supabase → Logs → Logs Explorer (o "Logs & Analytics" → Explorer).
-- Arriba elegí el rango (últimas 24 h, 3 días…), pegá esto y Run:
--
--   select timestamp_trunc(t.timestamp, minute) as minuto, count(*) as consultas
--   from edge_logs t
--   cross join unnest(t.metadata) as m
--   cross join unnest(m.request) as r
--   where r.path = '/rest/v1/reportes' and r.search like '%created_at=gt.%'
--   group by minuto
--   order by consultas desc
--   limit 20
--
-- Cada celular con el mapa abierto EN PANTALLA consulta una vez cada 90 s,
-- así que:  personas en simultáneo ≈ consultas por minuto × 1,5
-- (Ej.: 800 consultas en un minuto ≈ 1.200 personas mirando el mapa.)
-- Las horas salen en UTC: restá 3 para la hora de Paraguay.
-- ────────────────────────────────────────────────────────────────────
