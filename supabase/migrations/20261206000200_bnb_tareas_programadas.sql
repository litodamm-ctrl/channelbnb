-- Propertia · Tareas programadas
-- Cada 5 minutos: mensajes nuevos de Hospitable, borradores del agente y (si se encienden) mensajes automáticos; reseñas una vez por hora.
-- Cada hora: reservas y casas desde Hospitable.
-- Las funciones reconocen la llamada por el encabezado x-cron-secreto, que se compara con bnb.integraciones('cron_mensajes').

create extension if not exists pg_cron;

-- Secreto de la tarea: solo lo lee el servidor (bnb.integraciones no tiene políticas para usuarios)
insert into bnb.integraciones (clave, valor)
values ('cron_mensajes', jsonb_build_object('secreto', encode(extensions.gen_random_bytes(32), 'hex'), 'creado_en', now()))
on conflict (clave) do nothing;

-- Llama una Edge Function con el secreto. El secreto se lee al momento: no queda escrito en cron.job
create or replace function bnb.llamar_funcion(p_funcion text, p_cuerpo jsonb)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_secreto text;
begin
  if p_funcion not in ('bnb-mensajes', 'bnb-hospitable-sync') then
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

select cron.schedule('bnb-mensajes', '*/5 * * * *', $$select bnb.llamar_funcion('bnb-mensajes', '{"accion":"cron"}'::jsonb)$$);
select cron.schedule('bnb-reservas', '17 * * * *', $$select bnb.llamar_funcion('bnb-hospitable-sync', '{"accion":"sincronizar"}'::jsonb)$$);
