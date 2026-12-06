-- Propertia · Guías de las casas desde Hospitable
-- Hospitable guarda (y envía a Airbnb) dirección, horarios, wifi, acceso, manual de la casa, reglas, cómo moverse y el barrio.
-- Esta función llena la guía de una casa con esos datos SOLO en los campos vacíos: nunca pisa lo que el equipo editó.
-- La llama la Edge Function bnb-mensajes (acción guias_importar) con la respuesta de GET /properties/{id}?include=details.

create or replace function bnb.hora_legible(p text)
returns text
language sql immutable set search_path = '' as $$
  select case
    when p ~ '^\d{1,2}:\d{2}' then
      to_char(p::time, 'FMHH12:MI') || case when p::time < time '12:00' then ' a. m.' else ' p. m.' end
    else nullif(trim(p), '')
  end
$$;

create or replace function bnb.guia_desde_hospitable(p_propiedad_id uuid, p_datos jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  d jsonb := coalesce(p_datos -> 'details', '{}'::jsonb);
  v_resumen text := nullif(trim(coalesce(d ->> 'space_overview', p_datos ->> 'description', '')), '');
begin
  insert into bnb.guias (
    propiedad_id, direccion, como_llegar, acceso, wifi_red, wifi_clave, hora_check_in, hora_check_out,
    reglas, casa_info, recomendaciones, notas_agente, actualizado_en
  ) values (
    p_propiedad_id,
    nullif(trim(p_datos -> 'address' ->> 'display'), ''),
    nullif(trim(d ->> 'getting_around'), ''),
    nullif(trim(d ->> 'guest_access'), ''),
    nullif(trim(d ->> 'wifi_name'), ''),
    nullif(trim(d ->> 'wifi_password'), ''),
    bnb.hora_legible(p_datos ->> 'checkin'),
    bnb.hora_legible(p_datos ->> 'checkout'),
    nullif(trim(d ->> 'additional_rules'), ''),
    nullif(trim(d ->> 'house_manual'), ''),
    nullif(concat_ws(E'\n\n', nullif(trim(d ->> 'neighborhood_description'), ''), nullif(trim(d ->> 'other_details'), '')), ''),
    case when v_resumen is not null then 'Descripción del anuncio (contexto; no copiar tal cual):' || E'\n' || v_resumen end,
    now()
  )
  on conflict (propiedad_id) do update set
    direccion       = coalesce(nullif(bnb.guias.direccion, ''), excluded.direccion),
    como_llegar     = coalesce(nullif(bnb.guias.como_llegar, ''), excluded.como_llegar),
    acceso          = coalesce(nullif(bnb.guias.acceso, ''), excluded.acceso),
    wifi_red        = coalesce(nullif(bnb.guias.wifi_red, ''), excluded.wifi_red),
    wifi_clave      = coalesce(nullif(bnb.guias.wifi_clave, ''), excluded.wifi_clave),
    hora_check_in   = coalesce(nullif(bnb.guias.hora_check_in, ''), excluded.hora_check_in),
    hora_check_out  = coalesce(nullif(bnb.guias.hora_check_out, ''), excluded.hora_check_out),
    reglas          = coalesce(nullif(bnb.guias.reglas, ''), excluded.reglas),
    casa_info       = coalesce(nullif(bnb.guias.casa_info, ''), excluded.casa_info),
    recomendaciones = coalesce(nullif(bnb.guias.recomendaciones, ''), excluded.recomendaciones),
    notas_agente    = coalesce(nullif(bnb.guias.notas_agente, ''), excluded.notas_agente),
    actualizado_en  = now();
end $$;

revoke execute on function bnb.guia_desde_hospitable(uuid, jsonb) from public, anon, authenticated;
grant execute on function bnb.guia_desde_hospitable(uuid, jsonb) to service_role;
