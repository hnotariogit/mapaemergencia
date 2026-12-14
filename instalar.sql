-- =====================================================================
--  INSTALACIÓN COMPLETA en un proyecto de Supabase NUEVO (un solo paso)
--  Supabase → SQL Editor → New query → pegar TODO este archivo → Run.
--
--  Es la unión, en el orden que indica TECNICO.md, de:
--  supabase.sql, supabase-parche-5.sql, supabase-parche-6.sql, supabase-parche-7.sql, supabase-parche-8.sql, supabase-parche-9.sql, supabase-parche-10.sql, supabase-parche-11.sql
--  (supabase.sql ya trae lo de los parches 1 a 4). No se cambió nada de su contenido.
--  Para una base que YA tiene datos, no uses este archivo: corré solo los parches que falten.
-- =====================================================================


-- ############################ supabase.sql ############################

-- =====================================================================
--  Semáforo de barrios · Asunción — base de datos (Supabase / Postgres)
--  Pegá TODO este archivo en Supabase → SQL Editor → New query → Run
-- =====================================================================

-- 1) Tabla de reportes (anónimos)
create table if not exists public.reportes (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  device_id   text not null check (char_length(device_id) between 8 and 64),
  lat         double precision not null check (lat between -25.60 and -25.05),
  lng         double precision not null check (lng between -57.85 and -57.35),
  barrio_id   text check (barrio_id is null or barrio_id ~ '^00[0-9]{5}$'),
  luz         boolean not null,
  agua        boolean not null,
  senal       boolean not null,              -- true si tiene algo de señal (buena o intermitente)
  senal_nivel smallint not null check (senal_nivel between 0 and 2), -- 0 sin señal · 1 intermitente/débil · 2 buena
  operadora   text not null check (operadora in ('Tigo','Personal','Claro')),
  nota        text check (nota is null or char_length(nota) <= 140),
  sin_luz_desde timestamptz,             -- inicio del corte general si sigue sin luz desde entonces
  recorte     boolean not null default false,  -- volvió la luz y se cortó otra vez
  arbol       smallint check (arbol between 0 and 4)  -- árbol caído: 0 no · 1 vereda · 2 un carril · 3 corta el paso · 4 sobre cables
);
alter table public.reportes add column if not exists sin_luz_desde timestamptz;
alter table public.reportes add column if not exists recorte boolean not null default false;
alter table public.reportes add column if not exists arbol smallint check (arbol between 0 and 4);
create index if not exists reportes_created_idx on public.reportes (created_at desc);
create index if not exists reportes_device_idx  on public.reportes (device_id, created_at desc);

-- 2) Antiabuso: 1 reporte por minuto por dispositivo, hora del servidor,
--    y ubicación redondeada a ~100 m (privacidad)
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
  new.nota := nullif(btrim(new.nota), '');
  return new;
end $$;
drop trigger if exists reportes_bi on public.reportes;
create trigger reportes_bi before insert on public.reportes
  for each row execute function public.reportes_antes_de_insertar();

-- 3) Permisos: cualquiera puede LEER (datos abiertos) y AGREGAR reportes.
--    Nadie puede editar ni borrar desde la web (solo vos desde el panel).
alter table public.reportes enable row level security;
drop policy if exists "leer publico" on public.reportes;
create policy "leer publico" on public.reportes for select to anon, authenticated using (true);
drop policy if exists "insertar publico" on public.reportes;
create policy "insertar publico" on public.reportes for insert to anon, authenticated with check (true);
grant select, insert on public.reportes to anon, authenticated;

-- 4) Vista: último reporte de cada dispositivo en las últimas 24 h (lo que usa el mapa)
drop view if exists public.ultimos;
create view public.ultimos with (security_invoker = true) as
  select distinct on (device_id)
         id, created_at, device_id, lat, lng, barrio_id, luz, agua, senal, senal_nivel,
         operadora, sin_luz_desde, recorte, arbol
  from public.reportes
  where created_at > now() - interval '24 hours'
  order by device_id, created_at desc;
grant select on public.ultimos to anon, authenticated;

-- 5) Tiempo real: avisar a los navegadores cada vez que entra un reporte
do $$ begin
  alter publication supabase_realtime add table public.reportes;
exception when duplicate_object then null; end $$;

-- =====================================================================
--  PUNTOS DE AYUDA: locales o vecinos que ofrecen internet, carga, agua…
-- =====================================================================
create table if not exists public.puntos (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  device_id     text not null check (char_length(device_id) between 8 and 64),
  nombre        text not null check (char_length(btrim(nombre)) between 2 and 80),
  tipos         text[] not null check (cardinality(tipos) between 1 and 7
                  and tipos <@ array['internet','carga','agua','comida','bano','refugio','otro']),
  detalle       text check (detalle is null or char_length(detalle) <= 300),
  horario       text check (horario is null or char_length(horario) <= 80),
  contacto      text check (contacto is null or char_length(contacto) <= 40),
  es_responsable boolean not null default false,   -- lo cargó el propio local
  lat           double precision not null check (lat between -25.60 and -25.05),
  lng           double precision not null check (lng between -57.85 and -57.35),
  barrio_id     text check (barrio_id is null or barrio_id ~ '^00[0-9]{5}$')
);
create index if not exists puntos_created_idx on public.puntos (created_at desc);

-- Confirmaciones: "sigue activo" / "ya no está"
create table if not exists public.puntos_votos (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  punto_id    bigint not null references public.puntos(id) on delete cascade,
  device_id   text not null check (char_length(device_id) between 8 and 64),
  activo      boolean not null
);
create index if not exists puntos_votos_idx on public.puntos_votos (punto_id, created_at desc);

-- Antiabuso: 1 punto nuevo cada 10 min y 1 voto por punto cada 10 min, por dispositivo
create or replace function public.puntos_antes_de_insertar()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.puntos where device_id = new.device_id and created_at > now() - interval '10 minutes') then
    raise exception 'Esperá unos minutos antes de cargar otro punto';
  end if;
  new.created_at := now();
  new.lat := round(new.lat::numeric, 5);
  new.lng := round(new.lng::numeric, 5);
  new.nombre := btrim(new.nombre);
  new.detalle := nullif(btrim(new.detalle), '');
  new.horario := nullif(btrim(new.horario), '');
  new.contacto := nullif(btrim(new.contacto), '');
  return new;
end $$;
drop trigger if exists puntos_bi on public.puntos;
create trigger puntos_bi before insert on public.puntos for each row execute function public.puntos_antes_de_insertar();

create or replace function public.votos_antes_de_insertar()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.puntos_votos where device_id = new.device_id and punto_id = new.punto_id
             and created_at > now() - interval '10 minutes') then
    raise exception 'Ya confirmaste este punto hace poco';
  end if;
  new.created_at := now();
  return new;
end $$;
drop trigger if exists votos_bi on public.puntos_votos;
create trigger votos_bi before insert on public.puntos_votos for each row execute function public.votos_antes_de_insertar();

alter table public.puntos enable row level security;
alter table public.puntos_votos enable row level security;
drop policy if exists "leer publico" on public.puntos;
create policy "leer publico" on public.puntos for select to anon, authenticated using (true);
drop policy if exists "insertar publico" on public.puntos;
create policy "insertar publico" on public.puntos for insert to anon, authenticated with check (true);
drop policy if exists "leer publico" on public.puntos_votos;
create policy "leer publico" on public.puntos_votos for select to anon, authenticated using (true);
drop policy if exists "insertar publico" on public.puntos_votos;
create policy "insertar publico" on public.puntos_votos for insert to anon, authenticated with check (true);
grant select, insert on public.puntos, public.puntos_votos to anon, authenticated;

do $$ begin alter publication supabase_realtime add table public.puntos;
exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.puntos_votos;
exception when duplicate_object then null; end $$;

-- =====================================================================
--  CONTADORES PÚBLICOS (para mostrar tracción en la app)
-- =====================================================================
create or replace view public.estadisticas with (security_invoker = true) as
select
  (select count(*) from public.reportes)                                                 as reportes,
  (select count(distinct device_id) from public.reportes)                                as vecinos,
  (select count(*) from public.reportes where created_at > now() - interval '1 hour')    as ultima_hora,
  (select count(distinct barrio_id) from public.reportes where barrio_id is not null)    as barrios,
  (select count(*) from public.puntos)                                                   as puntos;
grant select on public.estadisticas to anon, authenticated;

-- =====================================================================
--  CAMBIOS DE ESTADO (progreso en tiempo real)
-- =====================================================================
create or replace view public.cambios with (security_invoker = true) as
with r as (
  select device_id, barrio_id, created_at, luz, agua, senal_nivel, arbol,
         lag(luz)         over w as luz_ant,
         lag(agua)        over w as agua_ant,
         lag(senal_nivel) over w as senal_ant,
         lag(arbol)       over w as arbol_ant
  from public.reportes
  where created_at > now() - interval '48 hours'
  window w as (partition by device_id order by created_at)
)
select created_at, barrio_id, 'luz'::text as servicio,
       case when luz then 'volvio' else 'se_corto' end as cambio
  from r where luz_ant is not null and luz <> luz_ant
union all
select created_at, barrio_id, 'agua',
       case when agua then 'volvio' else 'se_corto' end
  from r where agua_ant is not null and agua <> agua_ant
union all
select created_at, barrio_id, 'senal',
       case when senal_nivel > senal_ant then 'mejoro' else 'empeoro' end
  from r where senal_ant is not null and senal_nivel <> senal_ant
union all
select created_at, barrio_id, 'arbol', 'levantado'
  from r where arbol_ant > 0 and arbol = 0;
grant select on public.cambios to anon, authenticated;

-- 4) Evolución de la ciudad hora por hora (últimas 48 h): liviano, 48 filas
create or replace view public.evolucion with (security_invoker = true) as
  select date_trunc('hour', created_at) as hora,
         count(*)                               as reportes,
         count(*) filter (where not luz)        as sin_luz,
         count(*) filter (where not agua)       as sin_agua
  from public.reportes
  where created_at > now() - interval '48 hours'
  group by 1;
grant select on public.evolucion to anon, authenticated;

-- =====================================================================
--  PRIVACIDAD: los comentarios no son públicos
-- =====================================================================
revoke select on public.reportes from anon, authenticated;
grant select (id, created_at, device_id, lat, lng, barrio_id, luz, agua, senal, senal_nivel,
              operadora, sin_luz_desde, recorte, arbol) on public.reportes to anon, authenticated;


-- ############################ supabase-parche-5.sql ############################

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


-- ############################ supabase-parche-6.sql ############################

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


-- ############################ supabase-parche-7.sql ############################

-- PARCHE 7 · Contador anónimo de visitas (quién entra, quién vuelve, cuántos en simultáneo)
-- Supabase → SQL Editor → pegar todo → Run. Se puede correr más de una vez.
-- Guarda solo: el identificador aleatorio del navegador, un id de la pestaña, la hora del servidor
-- y si era su primera visita. Nada de IP, ubicación ni datos personales. No es público:
-- los vecinos solo pueden insertar, nadie puede leerlo desde la página.

begin;

create table if not exists public.visitas (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  device_id  text not null check (char_length(device_id) between 8 and 64),
  sesion     text not null check (char_length(sesion) between 8 and 64),
  tipo       text not null check (tipo in ('inicio', 'ping')),
  nuevo      boolean not null default false
);
create index if not exists visitas_created_idx on public.visitas (created_at);
create index if not exists visitas_device_idx  on public.visitas (device_id);

alter table public.visitas enable row level security;
drop policy if exists "visitas: insertar" on public.visitas;
create policy "visitas: insertar" on public.visitas for insert to anon with check (true);

-- solo insertar estas columnas (la hora la pone el servidor); sin lectura pública
revoke all on public.visitas from anon, authenticated;
grant insert (device_id, sesion, tipo, nuevo) on public.visitas to anon;

-- freno: máximo 3 registros por minuto por navegador
create or replace function public.visitas_antes_de_insertar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now();
  if (select count(*) from public.visitas
      where device_id = new.device_id and created_at > now() - interval '1 minute') >= 3 then
    return null;   -- se descarta en silencio
  end if;
  return new;
end $$;
drop trigger if exists visitas_antes_de_insertar on public.visitas;
create trigger visitas_antes_de_insertar before insert on public.visitas
  for each row execute function public.visitas_antes_de_insertar();

commit;


-- ############################ supabase-parche-8.sql ############################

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


-- ############################ supabase-parche-9.sql ############################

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


-- ############################ supabase-parche-10.sql ############################

-- PARCHE 10 · Informe en vivo: barras de urgencia y ranking de barrios con los puntos confirmados
-- Supabase → SQL Editor → pegar todo → Run. Se puede correr más de una vez. Requiere el parche 9.
-- Cada punto confirmado (2 o más vecinos) se cuenta una vez, en su nivel más urgente,
-- así las barras suman lo mismo que la cifra principal.

begin;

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
     'puntos',      (select count(*) from public.puntos),
     -- total de la ciudad, igual que el informe en vivo
     'arb_conf',    (select count(*) from (select 1 from u where arbol > 0
                      group by round(coalesce(arbol_lat, lat)::numeric, 3), round(coalesce(arbol_lng, lng)::numeric, 3)
                      having count(*) >= 2) z)),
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
     -- puntos confirmados por su nivel más urgente (suman 'confirmados')
     'conf_niv',    (select jsonb_build_object('n1', count(*) filter (where peor = 1), 'n2', count(*) filter (where peor = 2),
                                               'n3', count(*) filter (where peor = 3), 'n4', count(*) filter (where peor = 4))
                     from (select max(arbol) as peor from u where arbol > 0
                           group by round(coalesce(arbol_lat, lat)::numeric, 3), round(coalesce(arbol_lng, lng)::numeric, 3)
                           having count(*) >= 2) z),
     'n1', (select count(*) from u where arbol = 1),
     'n2', (select count(*) from u where arbol = 2),
     'n3', (select count(*) from u where arbol = 3),
     'n4', (select count(*) from u where arbol = 4),
     'fotos', (select count(*) from public.reportes where foto is not null)),
  'barrios', (select coalesce(jsonb_agg(jsonb_build_object('id', barrio_id, 'n', n, 'l', l, 'a', a, 's', s)), '[]'::jsonb) from (
     select barrio_id, count(*) as n, round(100.0 * avg((not luz)::int)) as l, round(100.0 * avg((not agua)::int)) as a, round(100.0 * avg((not senal)::int)) as s
     from ua where barrio_id is not null group by 1 having count(*) >= 3) z),
  -- ranking de barrios: puntos confirmados (2 o más vecinos) y cuántos son urgentes
  'barrios_arb', (select coalesce(jsonb_agg(jsonb_build_object('id', barrio_id, 'v', v, 'u', uu)), '[]'::jsonb) from (
     select barrio_id, count(*) as v, count(*) filter (where peor >= 3) as uu
     from (select min(barrio_id) as barrio_id, max(arbol) as peor from u where arbol > 0
           group by round(coalesce(arbol_lat, lat)::numeric, 3), round(coalesce(arbol_lng, lng)::numeric, 3)
           having count(*) >= 2) zc
     where barrio_id is not null group by 1) z),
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

select public.informe_refrescar();


-- ############################ supabase-parche-11.sql ############################

-- PARCHE 11 · Gran Asunción: la base acepta códigos de barrio de Central (además de Asunción)
-- Supabase → SQL Editor → pegar todo → Run. Se puede correr más de una vez.
-- Correr ANTES de subir la versión del mapa con el Gran Asunción.
-- Códigos del INE: Asunción "00" + 5 dígitos (7) · Central "11" + 6 dígitos (8).

begin;

do $$
declare c record;
begin
  for c in
    select conrelid::regclass as tabla, conname
    from pg_constraint
    where contype = 'c' and conrelid in ('public.reportes'::regclass, 'public.puntos'::regclass)
      and pg_get_constraintdef(oid) ilike '%barrio_id%'
  loop
    execute format('alter table %s drop constraint %I', c.tabla, c.conname);
  end loop;
end $$;

alter table public.reportes add constraint reportes_barrio_id_check
  check (barrio_id is null or barrio_id ~ '^(00[0-9]{5}|11[0-9]{6})$');
alter table public.puntos add constraint puntos_barrio_id_check
  check (barrio_id is null or barrio_id ~ '^(00[0-9]{5}|11[0-9]{6})$');

commit;
