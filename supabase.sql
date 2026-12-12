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
