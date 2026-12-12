-- =====================================================================
--  CIFRAS PARA PRENSA · Mapa de emergencia Asunción
--  Pegar en Supabase → SQL Editor → Run. Son 3 consultas: correlas de a una
--  (seleccioná cada bloque y tocá Run) y copiá los resultados.
-- =====================================================================

-- 1) Cifras generales
with ahora as (   -- estado actual: último reporte de cada vecino en las últimas 3 h
  select distinct on (device_id) * from reportes
  where created_at > now() - interval '3 hours' order by device_id, created_at desc
), antes as (     -- estado hace 6 h, para comparar
  select distinct on (device_id) * from reportes
  where created_at between now() - interval '9 hours' and now() - interval '6 hours'
  order by device_id, created_at desc
)
select
  (select count(distinct device_id) from reportes)                         as vecinos_totales,
  (select count(*) from reportes)                                          as reportes_totales,
  (select count(distinct barrio_id) from reportes where barrio_id is not null) as barrios_con_datos_de_68,
  (select round(extract(epoch from now() - min(created_at)) / 3600, 1) from reportes) as horas_en_linea,
  (select count(*) from ahora)                                             as vecinos_activos_3h,
  (select round(100.0 * avg((not luz)::int))  from ahora)                  as pct_sin_luz_ahora,
  (select round(100.0 * avg((not luz)::int))  from antes)                  as pct_sin_luz_hace_6h,
  (select round(100.0 * avg((not agua)::int)) from ahora)                  as pct_sin_agua_ahora,
  (select round(100.0 * avg((senal_nivel = 0)::int)) from ahora)           as pct_sin_senal_ahora,
  (select count(*) from cambios where servicio = 'luz'  and cambio = 'volvio') as vecinos_les_volvio_luz_48h,
  (select count(*) from cambios where servicio = 'agua' and cambio = 'volvio') as vecinos_les_volvio_agua_48h,
  (select to_char(date_trunc('hour', created_at at time zone 'America/Asuncion'), 'DD/MM HH24:00')
     from reportes group by 1 order by count(*) desc limit 1)              as hora_con_mas_reportes;

-- 2) Barrios más críticos y más recuperados (estado de las últimas 3 h, con 5 reportes o más)
with nombres(id, nombre) as (values
    ('0000026','Banco San Miguel'),
    ('0000022','Bañado Cara Cara'),
    ('0000054','Bella Vista'),
    ('0000067','Botánico'),
    ('0000056','Cañada del Yvyray'),
    ('0000020','Ciudad Nueva'),
    ('0000003','Dr. Gaspar Rodríguez de Francia'),
    ('0000019','General Bernardino Caballero'),
    ('0000009','General José Eduvigis Díaz'),
    ('0000036','Hipódromo'),
    ('0000030','Itá Enramada'),
    ('0000004','Itá Pytâ Punta'),
    ('0000023','Jara'),
    ('0000007','Jukyty'),
    ('0000008','La Catedral'),
    ('0000005','La Encarnación'),
    ('0000059','Las Lomas'),
    ('0000021','Las Mercedes'),
    ('0000065','Loma Pyta'),
    ('0000039','Los Laureles'),
    ('0000046','Luis Alberto de Herrera'),
    ('0000061','Madame Elisa Alicia Linch'),
    ('0000058','Manorá'),
    ('0000024','Mariscal Francisco Solano López'),
    ('0000043','Mariscal José Félix Estigarribia'),
    ('0000063','Mbocayaty'),
    ('0000018','Mburicaó'),
    ('0000060','Mburucuyá'),
    ('0000034','Nazareth'),
    ('0000010','Obrero Intendente B. Guggiari'),
    ('0000016','Pinozá'),
    ('0000033','Presidente Carlos Antonio López'),
    ('0000041','Recoleta'),
    ('0000028','Republicano'),
    ('0000012','Ricardo Brugada'),
    ('0000011','Roberto L. Petit'),
    ('0000001','Sajonia'),
    ('0000062','Salvador del Mundo'),
    ('0000002','San Antonio'),
    ('0000066','San Blás'),
    ('0000027','San Cayetano'),
    ('0000044','San Cristóbal'),
    ('0000049','San Jorge'),
    ('0000032','San Juan'),
    ('0000037','San Pablo'),
    ('0000013','San Roque'),
    ('0000015','San Vicente'),
    ('0000029','Santa Ana'),
    ('0000031','Santa Librada'),
    ('0000047','Santa María'),
    ('0000052','Santa Rosa'),
    ('0000055','Santo Domingo'),
    ('0000057','Santísima Trinidad'),
    ('0000050','Tablada Nueva'),
    ('0000006','Tacumbú'),
    ('0000040','Tembetary'),
    ('0000035','Terminal'),
    ('0000014','Tte. Silvio Pettirossi'),
    ('0000038','Villa Aurelia'),
    ('0000042','Villa Morra'),
    ('0000051','Virgen de Fátima'),
    ('0000053','Virgen de la Asunción'),
    ('0000025','Virgen del Huerto'),
    ('0000017','Vista Alegre'),
    ('0000045','Ykuá Satí'),
    ('0000048','Ytay'),
    ('0000068','Zeballos Cué'),
    ('0000064','Ñu Guasu')
), ahora as (
  select distinct on (device_id) * from reportes
  where created_at > now() - interval '3 hours' order by device_id, created_at desc
)
select n.nombre as barrio, count(*) as vecinos,
       round(100.0 * avg((not a.luz)::int))  as pct_sin_luz,
       round(100.0 * avg((not a.agua)::int)) as pct_sin_agua
from ahora a join nombres n on n.id = a.barrio_id
group by n.nombre having count(*) >= 5
order by pct_sin_luz desc, vecinos desc;

-- 3) Señal por operadora (estado de las últimas 3 h)
with ahora as (
  select distinct on (device_id) * from reportes
  where created_at > now() - interval '3 hours' order by device_id, created_at desc
)
select operadora, count(*) as vecinos,
       round(100.0 * avg((senal_nivel = 2)::int)) as pct_buena,
       round(100.0 * avg((senal_nivel = 1)::int)) as pct_va_y_viene,
       round(100.0 * avg((senal_nivel = 0)::int)) as pct_sin_senal
from ahora group by operadora order by vecinos desc;
