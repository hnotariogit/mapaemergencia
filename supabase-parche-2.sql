-- =====================================================================
--  PARCHE 2 · Cambios de estado (correr UNA vez en SQL Editor)
--  Compara cada reporte con el anterior del mismo vecino y devuelve
--  solo los cambios: volvió / se cortó la luz o el agua, mejoró /
--  empeoró la señal. Mira las últimas 48 h para que sea liviano.
-- =====================================================================
create or replace view public.cambios with (security_invoker = true) as
with r as (
  select device_id, barrio_id, created_at, luz, agua, senal_nivel,
         lag(luz)         over w as luz_ant,
         lag(agua)        over w as agua_ant,
         lag(senal_nivel) over w as senal_ant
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
  from r where senal_ant is not null and senal_nivel <> senal_ant;

grant select on public.cambios to anon, authenticated;
