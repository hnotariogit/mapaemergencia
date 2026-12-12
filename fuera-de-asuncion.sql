-- REPORTES FUERA DE ASUNCIÓN · ¿se justifica expandir el mapa?
-- Supabase → SQL Editor → pegar → Run. Solo lee.
-- "Fuera de Asunción" = el reporte no cayó en ningún barrio de Asunción.
-- La ciudad se asigna por cercanía al centro de cada ciudad (aproximado, hasta tener sus barrios).

with ciudades(ciudad, clat, clng) as (values
  ('Lambaré',             -25.3468, -57.6065),
  ('Fernando de la Mora', -25.3281, -57.5509),
  ('San Lorenzo',         -25.3400, -57.5200),
  ('Luque',               -25.2700, -57.4872),
  ('Mariano Roque Alonso',-25.2079, -57.5320),
  ('Villa Elisa',         -25.3676, -57.5927),
  ('Ñemby',               -25.3949, -57.5357),
  ('San Antonio',         -25.4213, -57.5473),
  ('Limpio',              -25.1661, -57.4856),
  ('Capiatá',             -25.3552, -57.4454),
  ('Areguá',              -25.3125, -57.3847),
  ('Itauguá',             -25.3926, -57.3549),
  ('Ypané',               -25.4500, -57.5300),
  ('J. Augusto Saldívar', -25.4520, -57.4440)
),
u as (  -- último reporte de cada vecino
  select distinct on (device_id) device_id, created_at, lat, lng, barrio_id
  from public.reportes order by device_id, created_at desc
),
fuera as (
  select u.*, c.ciudad, c.km
  from u
  cross join lateral (
    select ciudad,
           111.32 * sqrt(power(u.lat - clat, 2) + power((u.lng - clng) * cos(radians(clat)), 2)) as km
    from ciudades order by 2 limit 1
  ) c
  where u.barrio_id is null
)
select zona, vecinos, ultimas_24h, pct_del_total from (
  select 0 as o, 'TOTAL de vecinos' as zona, count(*) as vecinos,
         count(*) filter (where created_at > now() - interval '24 hours') as ultimas_24h, 100.0 as pct_del_total
  from u
  union all
  select 1, 'Asunción', count(*), count(*) filter (where created_at > now() - interval '24 hours'),
         round(100.0 * count(*) / nullif((select count(*) from u), 0), 1)
  from u where barrio_id is not null
  union all
  select 2, 'Fuera de Asunción (total)', count(*), count(*) filter (where created_at > now() - interval '24 hours'),
         round(100.0 * count(*) / nullif((select count(*) from u), 0), 1)
  from fuera
  union all
  select 3, '   ' || ciudad, count(*), count(*) filter (where created_at > now() - interval '24 hours'),
         round(100.0 * count(*) / nullif((select count(*) from u), 0), 1)
  from fuera where km <= 8 group by ciudad
  union all
  select 4, '   Resto (a más de 8 km de esas ciudades)', count(*), count(*) filter (where created_at > now() - interval '24 hours'),
         round(100.0 * count(*) / nullif((select count(*) from u), 0), 1)
  from fuera where km > 8
) x
order by o, vecinos desc;
