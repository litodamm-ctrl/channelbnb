-- Propertia · Noches sueltas en su propia función (bnb-huecos)
-- La tarea de cada hora llama a bnb-huecos en vez de bnb-hospitable-sync.

create or replace function bnb.llamar_funcion(p_funcion text, p_cuerpo jsonb)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_secreto text;
begin
  if p_funcion not in ('bnb-mensajes', 'bnb-hospitable-sync', 'bnb-huecos') then
    raise exception 'Función no permitida';
  end if;
  select valor ->> 'secreto' into v_secreto from bnb.integraciones where clave = 'cron_mensajes';
  if v_secreto is null then
    return null;
  end if;
  return net.http_post(
    url := 'https://tvdppgtvqzbahsmjuaej.supabase.co/functions/v1/' || p_funcion,
    body := p_cuerpo,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secreto', v_secreto),
    timeout_milliseconds := 60000
  );
end $$;

revoke execute on function bnb.llamar_funcion(text, jsonb) from public, anon, authenticated;

select cron.unschedule('bnb-huecos');
select cron.schedule('bnb-huecos', '47 * * * *', $$select bnb.llamar_funcion('bnb-huecos', '{"accion":"cron"}'::jsonb)$$);
