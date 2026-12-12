-- =====================================================================
--  PARCHE 1 · Freno contra spam masivo (correr UNA vez en SQL Editor)
--  Si entran más de 400 reportes en un minuto (muy por encima del uso
--  normal), se rechazan los nuevos hasta que baje. Protege la base y
--  los datos si alguien intenta inundar el mapa con un script.
-- =====================================================================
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
