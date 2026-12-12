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
