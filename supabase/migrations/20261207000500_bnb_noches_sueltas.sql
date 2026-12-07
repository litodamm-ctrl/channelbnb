-- Propertia · Noches sueltas
-- Cada hora Propertia revisa los próximos días (90 por defecto). Si entre dos reservas o bloqueos queda un hueco
-- más corto que la estadía mínima de su primera noche, nadie lo puede reservar: la función bnb-hospitable-sync
-- (acción "huecos") baja en Hospitable la estadía mínima de esas noches al tamaño del hueco, y Hospitable la manda
-- a Airbnb y Booking. Cuando el hueco deja de existir, vuelve a poner la estadía mínima que tenía.
-- Aquí queda cada noche que Propertia cambió, con el valor original, para poder deshacerlo.

create table bnb.huecos_ajustes (
  id uuid primary key default gen_random_uuid(),
  propiedad_id uuid not null references bnb.propiedades(id) on delete cascade,
  fecha date not null,
  min_original integer not null,
  min_nuevo integer not null,
  hueco_desde date not null,
  hueco_noches integer not null,
  -- aplicado: Propertia lo cambió y Hospitable lo confirmó
  -- no_aplicado: Hospitable no lo tomó (por ejemplo, un rule-set fija la estadía mínima de esas fechas)
  -- restaurado: el hueco dejó de existir y se devolvió la estadía mínima original
  -- cambiado_afuera: alguien cambió la estadía mínima en Hospitable después; Propertia ya no la toca
  estado text not null default 'aplicado'
    check (estado in ('aplicado', 'no_aplicado', 'restaurado', 'cambiado_afuera')),
  detalle text,
  ajustado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  unique (propiedad_id, fecha)
);
create index huecos_ajustes_fecha_idx on bnb.huecos_ajustes(fecha);

alter table bnb.huecos_ajustes enable row level security;
create policy huecos_ajustes_lectura on bnb.huecos_ajustes for select to authenticated using ((select bnb.es_miembro()));
revoke all on bnb.huecos_ajustes from public, anon, authenticated;
grant select on bnb.huecos_ajustes to authenticated;
grant all on bnb.huecos_ajustes to service_role;

insert into bnb.parametros (clave, valor) values ('huecos', '{"activo": true, "dias": 90}')
on conflict (clave) do nothing;

-- El admin puede pausar el ajuste desde Calendarios > Noches sueltas
create or replace function bnb.guardar_parametro(p_clave text, p_valor jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform bnb.exigir_rol(array['admin']);
  if p_clave not in ('agente', 'mensajes_automaticos', 'huecos') then
    raise exception 'Ese parámetro no se cambia desde aquí';
  end if;
  if jsonb_typeof(p_valor) <> 'object' then
    raise exception 'Valor no válido';
  end if;
  insert into bnb.parametros (clave, valor, actualizado_en, actualizado_por)
  values (p_clave, p_valor, now(), auth.uid())
  on conflict (clave) do update set valor = excluded.valor, actualizado_en = now(), actualizado_por = auth.uid();
end $$;

-- Cada hora, a los 47 minutos (después de la sincronización de las 17)
select cron.schedule('bnb-huecos', '47 * * * *', $$select bnb.llamar_funcion('bnb-hospitable-sync', '{"accion":"huecos"}'::jsonb)$$);
