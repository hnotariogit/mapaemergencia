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
