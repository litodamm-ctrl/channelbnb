-- Fecha desde la cual la app contabiliza reservas (por fecha de llegada).
-- Las reservas anteriores ya se cobraron fuera de la app: quedan en el calendario y la ocupación,
-- pero no generan asientos ni cuentas por cobrar.

create table bnb.parametros (
  clave text primary key,
  valor jsonb not null,
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid
);
alter table bnb.parametros enable row level security;
create policy parametros_lectura on bnb.parametros for select to authenticated using ((select bnb.es_miembro()));
revoke all on bnb.parametros from public, anon, authenticated;
grant select on bnb.parametros to authenticated;
grant all on bnb.parametros to service_role;

insert into bnb.parametros (clave, valor) values ('inicio_contabilidad', '"2026-12-01"');

create function bnb.inicio_contabilidad() returns date
language sql stable set search_path = '' as $$
  select coalesce((select (p.valor #>> '{}')::date from bnb.parametros p where p.clave = 'inicio_contabilidad'), date '1900-01-01')
$$;

-- Solo un admin la cambia, y no a una fecha posterior a reservas ya contabilizadas
create function bnb.fijar_inicio_contabilidad(p_fecha date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform bnb.exigir_rol(array['admin']);
  if p_fecha is null then
    raise exception 'Elige una fecha';
  end if;
  if exists (select 1 from bnb.reservas r where r.asiento_id is not null and r.asiento_reversa_id is null and r.check_in < p_fecha) then
    raise exception 'Ya hay reservas contabilizadas con llegada antes del %. Elige una fecha igual o anterior.', to_char(p_fecha, 'DD/MM/YYYY');
  end if;
  insert into bnb.parametros (clave, valor, actualizado_en, actualizado_por)
  values ('inicio_contabilidad', to_jsonb(p_fecha::text), now(), auth.uid())
  on conflict (clave) do update set valor = excluded.valor, actualizado_en = now(), actualizado_por = auth.uid();
end $$;

-- Contabilizar respeta la fecha de inicio
create or replace function bnb.contabilizar_reservas(p_hasta date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_inicio date := bnb.inicio_contabilidad();
  v_lineas jsonb;
  v_asiento uuid;
  v_tercero uuid;
  v_trm numeric;
  v_total numeric;
  v_comision numeric;
  v_neto numeric;
  v_nota text;
  v_contabilizadas integer := 0;
  v_revertidas integer := 0;
  v_omitidas integer := 0;
  v_sin_trm integer := 0;
begin
  perform bnb.exigir_rol(array['admin', 'contador', 'operador']);

  for r in
    select res.*, p.centro_costo_id, p.nombre as propiedad
    from bnb.reservas res
    join bnb.propiedades p on p.id = res.propiedad_id
    where res.estado = 'confirmada'
      and res.asiento_id is null
      and res.check_in >= v_inicio
      and res.check_in <= p_hasta
      and res.total > 0
    order by res.check_in
    for update of res
  loop
    if r.moneda = 'COP' then
      v_trm := 1;
      v_total := round(r.total, 2);
      v_comision := round(r.comision, 2);
      v_nota := '';
    elsif r.moneda = 'USD' then
      v_trm := case when r.fecha_reserva is null then null else bnb.trm_de(r.fecha_reserva) end;
      if v_trm is null then
        v_sin_trm := v_sin_trm + 1;
        continue;
      end if;
      v_total := round(r.total * v_trm, 0);
      v_comision := round(r.comision * v_trm, 0);
      v_nota := format(' (USD %s a TRM %s del %s)', r.total - r.comision, v_trm, to_char(r.fecha_reserva, 'DD/MM/YYYY'));
    else
      v_omitidas := v_omitidas + 1;
      continue;
    end if;
    v_neto := v_total - v_comision;

    select t.id into v_tercero from bnb.terceros t where t.canal = r.canal;

    v_lineas := jsonb_build_array(
      jsonb_build_object('cuenta_id', bnb.cuenta_config('cxc_plataformas'),
        'debito', v_neto, 'tercero_id', v_tercero,
        'centro_costo_id', r.centro_costo_id, 'detalle', coalesce(r.huesped, '') || v_nota),
      jsonb_build_object('cuenta_id', bnb.cuenta_config('ingreso_alojamiento'),
        'credito', v_total, 'tercero_id', v_tercero, 'centro_costo_id', r.centro_costo_id)
    );
    if v_comision > 0 then
      v_lineas := v_lineas || jsonb_build_array(
        jsonb_build_object('cuenta_id', bnb.cuenta_config('comision_plataformas'),
          'debito', v_comision, 'tercero_id', v_tercero, 'centro_costo_id', r.centro_costo_id));
    end if;
    if v_neto = 0 then
      v_lineas := v_lineas - 0;
    end if;

    v_asiento := bnb.crear_asiento(
      r.check_in,
      'Reserva ' || r.propiedad || ' · ' || coalesce(r.huesped, 'sin nombre') || ' · ' || r.canal,
      'reserva', r.id, v_lineas
    );
    update bnb.reservas res set asiento_id = v_asiento, trm = v_trm, neto_cop = v_neto where res.id = r.id;
    v_contabilizadas := v_contabilizadas + 1;
  end loop;

  for r in
    select res.* from bnb.reservas res
    where res.estado = 'cancelada' and res.asiento_id is not null and res.asiento_reversa_id is null
    for update
  loop
    v_asiento := bnb.reversar_asiento(
      r.asiento_id,
      bnb.fecha_reversa(r.check_in),
      'Cancelación de reserva · ' || coalesce(r.huesped, 'sin nombre')
    );
    update bnb.reservas res set asiento_reversa_id = v_asiento where res.id = r.id;
    v_revertidas := v_revertidas + 1;
  end loop;

  return jsonb_build_object(
    'contabilizadas', v_contabilizadas,
    'revertidas', v_revertidas,
    'omitidas_por_moneda', v_omitidas,
    'omitidas_sin_trm', v_sin_trm,
    'inicio', v_inicio
  );
end $$;

revoke execute on function bnb.inicio_contabilidad(), bnb.fijar_inicio_contabilidad(date) from public, anon;
grant execute on function bnb.inicio_contabilidad(), bnb.fijar_inicio_contabilidad(date) to authenticated, service_role;
