-- BNB Admin: funciones que escriben la contabilidad.
-- Todas son security definer y revisan el rol del usuario antes de escribir.

-- Cuenta configurada para un asiento automático
create function bnb.cuenta_config(p_clave text) returns uuid
language sql stable security definer set search_path = ''
as $$
  select c.cuenta_id from bnb.config_cuentas c where c.clave = p_clave
$$;

-- Crea un asiento con sus líneas y verifica el cuadre. Uso interno.
create function bnb.crear_asiento(
  p_fecha date,
  p_descripcion text,
  p_origen text,
  p_origen_id uuid,
  p_lineas jsonb,
  p_reversa_de uuid default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_linea jsonb;
  v_debitos numeric := 0;
  v_creditos numeric := 0;
  v_debito numeric;
  v_credito numeric;
begin
  if p_fecha is null then
    raise exception 'La fecha es obligatoria';
  end if;
  if jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) < 2 then
    raise exception 'Un asiento necesita al menos dos líneas';
  end if;

  insert into bnb.asientos (fecha, descripcion, origen, origen_id, reversa_de, creado_por)
  values (p_fecha, p_descripcion, p_origen, p_origen_id, p_reversa_de, auth.uid())
  returning id into v_id;

  for v_linea in select * from jsonb_array_elements(p_lineas) loop
    v_debito := round(coalesce((v_linea ->> 'debito')::numeric, 0), 2);
    v_credito := round(coalesce((v_linea ->> 'credito')::numeric, 0), 2);
    if (v_linea ->> 'cuenta_id') is null then
      raise exception 'Cada línea necesita una cuenta';
    end if;
    insert into bnb.lineas_asiento (asiento_id, cuenta_id, centro_costo_id, tercero_id, debito, credito, detalle)
    values (
      v_id,
      (v_linea ->> 'cuenta_id')::uuid,
      nullif(v_linea ->> 'centro_costo_id', '')::uuid,
      nullif(v_linea ->> 'tercero_id', '')::uuid,
      v_debito,
      v_credito,
      nullif(v_linea ->> 'detalle', '')
    );
    v_debitos := v_debitos + v_debito;
    v_creditos := v_creditos + v_credito;
  end loop;

  if v_debitos <> v_creditos then
    raise exception 'El asiento no cuadra: débitos % y créditos %', v_debitos, v_creditos;
  end if;
  return v_id;
end
$$;

-- Asiento que invierte otro. Uso interno.
create function bnb.reversar_asiento(p_asiento uuid, p_fecha date, p_descripcion text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_lineas jsonb;
begin
  if exists (select 1 from bnb.asientos a where a.reversa_de = p_asiento) then
    raise exception 'Ese asiento ya tiene una reversa';
  end if;
  select jsonb_agg(jsonb_build_object(
    'cuenta_id', l.cuenta_id,
    'centro_costo_id', l.centro_costo_id,
    'tercero_id', l.tercero_id,
    'debito', l.credito,
    'credito', l.debito,
    'detalle', l.detalle
  ))
  into v_lineas
  from bnb.lineas_asiento l where l.asiento_id = p_asiento;

  if v_lineas is null then
    raise exception 'El asiento no existe';
  end if;
  return bnb.crear_asiento(p_fecha, p_descripcion, 'reversa', p_asiento, v_lineas, p_asiento);
end
$$;

-- Fecha para una reversa: la original si su mes sigue abierto, si no hoy
create function bnb.fecha_reversa(p_fecha date) returns date
language sql stable security definer set search_path = ''
as $$
  select case
    when exists (
      select 1 from bnb.periodos p
      where p.mes = date_trunc('month', p_fecha)::date and p.cerrado
    ) then current_date
    else p_fecha
  end
$$;

-- ---------------------------------------------------------------
-- Ingresos, gastos, transferencias y cobros
-- ---------------------------------------------------------------
create function bnb.registrar_movimiento(
  p_tipo text,
  p_fecha date,
  p_monto numeric,
  p_cuenta_dinero_id uuid,
  p_descripcion text,
  p_cuenta_id uuid default null,
  p_centro_costo_id uuid default null,
  p_tercero_id uuid default null,
  p_cuenta_dinero_destino_id uuid default null,
  p_reserva_id uuid default null,
  p_soporte_url text default null,
  p_numero_documento text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_monto numeric := round(p_monto, 2);
  v_origen bnb.cuentas_dinero;
  v_destino bnb.cuentas_dinero;
  v_cuenta bnb.cuentas;
  v_cuenta_id uuid := p_cuenta_id;
  v_lineas jsonb;
  v_mov uuid := gen_random_uuid();
  v_asiento uuid;
  v_requiere_soporte boolean := false;
begin
  perform bnb.exigir_rol(array['admin', 'contador', 'operador']);

  if p_tipo not in ('ingreso', 'gasto', 'transferencia', 'cobro') then
    raise exception 'Tipo de movimiento no válido';
  end if;
  if v_monto is null or v_monto <= 0 then
    raise exception 'El monto debe ser mayor que cero';
  end if;
  if coalesce(trim(p_descripcion), '') = '' then
    raise exception 'Escribe una descripción';
  end if;

  select * into v_origen from bnb.cuentas_dinero d where d.id = p_cuenta_dinero_id and d.activa;
  if not found then
    raise exception 'Elige una caja o cuenta bancaria válida';
  end if;

  if p_tipo = 'transferencia' then
    select * into v_destino from bnb.cuentas_dinero d where d.id = p_cuenta_dinero_destino_id and d.activa;
    if not found or v_destino.id = v_origen.id then
      raise exception 'Elige una cuenta de destino distinta a la de origen';
    end if;
    v_lineas := jsonb_build_array(
      jsonb_build_object('cuenta_id', v_destino.cuenta_id, 'debito', v_monto),
      jsonb_build_object('cuenta_id', v_origen.cuenta_id, 'credito', v_monto)
    );
  else
    if p_tipo = 'cobro' and v_cuenta_id is null then
      v_cuenta_id := bnb.cuenta_config('cxc_plataformas');
    end if;
    select * into v_cuenta from bnb.cuentas c
    where c.id = v_cuenta_id and c.activa and c.acepta_movimientos;
    if not found then
      raise exception 'Elige una categoría válida';
    end if;
    if p_tipo = 'ingreso' and v_cuenta.clase <> 4 then
      raise exception 'La categoría de un ingreso debe ser una cuenta de ingresos (clase 4)';
    end if;
    if p_tipo = 'gasto' and v_cuenta.clase not in (5, 6, 7) then
      raise exception 'La categoría de un gasto debe ser una cuenta de gastos o costos (clases 5, 6 o 7)';
    end if;
    if p_tipo = 'cobro' and v_cuenta.clase <> 1 then
      raise exception 'Un cobro debe abonar a una cuenta por cobrar (clase 1)';
    end if;

    if p_tipo in ('ingreso', 'cobro') then
      v_lineas := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_origen.cuenta_id, 'debito', v_monto, 'tercero_id', p_tercero_id),
        jsonb_build_object('cuenta_id', v_cuenta.id, 'credito', v_monto,
                           'centro_costo_id', p_centro_costo_id, 'tercero_id', p_tercero_id)
      );
    else
      v_lineas := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cuenta.id, 'debito', v_monto,
                           'centro_costo_id', p_centro_costo_id, 'tercero_id', p_tercero_id),
        jsonb_build_object('cuenta_id', v_origen.cuenta_id, 'credito', v_monto, 'tercero_id', p_tercero_id)
      );
      select not t.obligado_facturar into v_requiere_soporte
      from bnb.terceros t where t.id = p_tercero_id;
    end if;
  end if;

  v_asiento := bnb.crear_asiento(p_fecha, trim(p_descripcion), p_tipo, v_mov, v_lineas);

  insert into bnb.movimientos (
    id, tipo, fecha, monto, cuenta_dinero_id, cuenta_dinero_destino_id, cuenta_id,
    centro_costo_id, tercero_id, reserva_id, descripcion, soporte_url, numero_documento,
    requiere_documento_soporte, asiento_id, creado_por
  ) values (
    v_mov, p_tipo, p_fecha, v_monto, v_origen.id, v_destino.id, v_cuenta.id,
    p_centro_costo_id, p_tercero_id, p_reserva_id, trim(p_descripcion),
    nullif(trim(p_soporte_url), ''), nullif(trim(p_numero_documento), ''),
    coalesce(v_requiere_soporte, false), v_asiento, auth.uid()
  );
  return v_mov;
end
$$;

create function bnb.anular_movimiento(p_movimiento_id uuid, p_motivo text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_mov bnb.movimientos;
  v_reversa uuid;
begin
  perform bnb.exigir_rol(array['admin', 'contador']);
  if coalesce(trim(p_motivo), '') = '' then
    raise exception 'Escribe el motivo de la anulación';
  end if;
  select * into v_mov from bnb.movimientos m where m.id = p_movimiento_id for update;
  if not found then
    raise exception 'El movimiento no existe';
  end if;
  if v_mov.anulado then
    raise exception 'Ese movimiento ya está anulado';
  end if;

  v_reversa := bnb.reversar_asiento(
    v_mov.asiento_id,
    bnb.fecha_reversa(v_mov.fecha),
    'Anulación: ' || v_mov.descripcion
  );
  update bnb.movimientos m set
    anulado = true,
    anulado_en = now(),
    anulado_por = auth.uid(),
    motivo_anulacion = trim(p_motivo),
    asiento_anulacion_id = v_reversa
  where m.id = p_movimiento_id;
  return v_reversa;
end
$$;

-- ---------------------------------------------------------------
-- Asientos manuales del contador
-- p_lineas: [{"cuenta_id": "...", "debito": 0, "credito": 0, "centro_costo_id": null, "tercero_id": null, "detalle": ""}]
-- ---------------------------------------------------------------
create function bnb.registrar_asiento_manual(p_fecha date, p_descripcion text, p_lineas jsonb) returns uuid
language plpgsql security definer set search_path = ''
as $$
begin
  perform bnb.exigir_rol(array['admin', 'contador']);
  if coalesce(trim(p_descripcion), '') = '' then
    raise exception 'Escribe una descripción';
  end if;
  return bnb.crear_asiento(p_fecha, trim(p_descripcion), 'manual', null, p_lineas);
end
$$;

-- ---------------------------------------------------------------
-- Caja
-- ---------------------------------------------------------------
create function bnb.saldo_cuenta_dinero(p_cuenta_dinero_id uuid, p_hasta date default current_date)
returns numeric
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(l.debito - l.credito), 0)
  from bnb.cuentas_dinero d
  join bnb.lineas_asiento l on l.cuenta_id = d.cuenta_id
  join bnb.asientos a on a.id = l.asiento_id
  where d.id = p_cuenta_dinero_id and a.fecha <= p_hasta
    and (select bnb.es_miembro())
$$;

create function bnb.cerrar_caja(
  p_cuenta_dinero_id uuid,
  p_fecha date,
  p_saldo_contado numeric,
  p_notas text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_caja bnb.cuentas_dinero;
  v_sistema numeric;
  v_contado numeric := round(p_saldo_contado, 2);
  v_diferencia numeric;
  v_asiento uuid;
  v_id uuid;
begin
  perform bnb.exigir_rol(array['admin', 'contador', 'operador']);
  select * into v_caja from bnb.cuentas_dinero d where d.id = p_cuenta_dinero_id and d.activa;
  if not found then
    raise exception 'Elige una caja o cuenta válida';
  end if;
  if v_contado is null or v_contado < 0 then
    raise exception 'Escribe el saldo contado';
  end if;
  if p_fecha > current_date then
    raise exception 'No se puede cerrar una fecha futura';
  end if;

  v_sistema := bnb.saldo_cuenta_dinero(p_cuenta_dinero_id, p_fecha);
  v_diferencia := v_contado - v_sistema;

  if v_diferencia < 0 then
    v_asiento := bnb.crear_asiento(p_fecha, 'Faltante en cierre de ' || v_caja.nombre, 'cierre_caja', null,
      jsonb_build_array(
        jsonb_build_object('cuenta_id', bnb.cuenta_config('faltante_caja'), 'debito', -v_diferencia),
        jsonb_build_object('cuenta_id', v_caja.cuenta_id, 'credito', -v_diferencia)
      ));
  elsif v_diferencia > 0 then
    v_asiento := bnb.crear_asiento(p_fecha, 'Sobrante en cierre de ' || v_caja.nombre, 'cierre_caja', null,
      jsonb_build_array(
        jsonb_build_object('cuenta_id', v_caja.cuenta_id, 'debito', v_diferencia),
        jsonb_build_object('cuenta_id', bnb.cuenta_config('sobrante_caja'), 'credito', v_diferencia)
      ));
  end if;

  insert into bnb.cierres_caja (cuenta_dinero_id, fecha, saldo_sistema, saldo_contado, asiento_id, notas, creado_por)
  values (p_cuenta_dinero_id, p_fecha, v_sistema, v_contado, v_asiento, nullif(trim(p_notas), ''), auth.uid())
  returning id into v_id;
  return v_id;
end
$$;

-- ---------------------------------------------------------------
-- Periodos contables
-- ---------------------------------------------------------------
create function bnb.cerrar_periodo(p_mes date) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_mes date := date_trunc('month', p_mes)::date;
begin
  perform bnb.exigir_rol(array['admin', 'contador']);
  if v_mes >= date_trunc('month', current_date)::date then
    raise exception 'Solo se pueden cerrar meses ya terminados';
  end if;
  insert into bnb.periodos (mes, cerrado, cerrado_en, cerrado_por)
  values (v_mes, true, now(), auth.uid())
  on conflict (mes) do update set cerrado = true, cerrado_en = now(), cerrado_por = auth.uid();
end
$$;

create function bnb.reabrir_periodo(p_mes date) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform bnb.exigir_rol(array['admin']);
  update bnb.periodos p set cerrado = false, cerrado_en = null, cerrado_por = null
  where p.mes = date_trunc('month', p_mes)::date;
end
$$;

-- ---------------------------------------------------------------
-- Reservas: causación del ingreso en la fecha de llegada
-- Débito: cuenta por cobrar (neto) y comisión; crédito: ingreso por alojamiento (total).
-- Si una reserva contabilizada se cancela, se reversa su asiento.
-- ---------------------------------------------------------------
create function bnb.contabilizar_reservas(p_hasta date default current_date) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_lineas jsonb;
  v_asiento uuid;
  v_tercero uuid;
  v_contabilizadas integer := 0;
  v_revertidas integer := 0;
  v_omitidas integer := 0;
begin
  perform bnb.exigir_rol(array['admin', 'contador', 'operador']);

  for r in
    select res.*, p.centro_costo_id, p.nombre as propiedad
    from bnb.reservas res
    join bnb.propiedades p on p.id = res.propiedad_id
    where res.estado = 'confirmada'
      and res.asiento_id is null
      and res.check_in <= p_hasta
      and res.total > 0
    order by res.check_in
    for update of res
  loop
    if r.moneda <> 'COP' then
      v_omitidas := v_omitidas + 1;
      continue;
    end if;
    select t.id into v_tercero from bnb.terceros t where t.canal = r.canal;

    v_lineas := jsonb_build_array(
      jsonb_build_object('cuenta_id', bnb.cuenta_config('cxc_plataformas'),
        'debito', r.total - r.comision, 'tercero_id', v_tercero,
        'centro_costo_id', r.centro_costo_id, 'detalle', coalesce(r.huesped, '')),
      jsonb_build_object('cuenta_id', bnb.cuenta_config('ingreso_alojamiento'),
        'credito', r.total, 'tercero_id', v_tercero, 'centro_costo_id', r.centro_costo_id)
    );
    if r.comision > 0 then
      v_lineas := v_lineas || jsonb_build_array(
        jsonb_build_object('cuenta_id', bnb.cuenta_config('comision_plataformas'),
          'debito', r.comision, 'tercero_id', v_tercero, 'centro_costo_id', r.centro_costo_id));
    end if;
    -- si la comisión es igual al total, no hay cuenta por cobrar
    if r.total - r.comision = 0 then
      v_lineas := v_lineas - 0;
    end if;

    v_asiento := bnb.crear_asiento(
      r.check_in,
      'Reserva ' || r.propiedad || ' · ' || coalesce(r.huesped, 'sin nombre') || ' · ' || r.canal,
      'reserva', r.id, v_lineas
    );
    update bnb.reservas res set asiento_id = v_asiento where res.id = r.id;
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
    'omitidas_por_moneda', v_omitidas
  );
end
$$;

-- ---------------------------------------------------------------
-- Permisos de ejecución
-- ---------------------------------------------------------------
revoke execute on all functions in schema bnb from public, anon, authenticated;

grant execute on function bnb.rol_actual() to authenticated;
grant execute on function bnb.es_miembro() to authenticated;
grant execute on function bnb.saldo_cuenta_dinero(uuid, date) to authenticated;
grant execute on function bnb.registrar_movimiento(text, date, numeric, uuid, text, uuid, uuid, uuid, uuid, uuid, text, text) to authenticated;
grant execute on function bnb.anular_movimiento(uuid, text) to authenticated;
grant execute on function bnb.registrar_asiento_manual(date, text, jsonb) to authenticated;
grant execute on function bnb.cerrar_caja(uuid, date, numeric, text) to authenticated;
grant execute on function bnb.cerrar_periodo(date) to authenticated;
grant execute on function bnb.reabrir_periodo(date) to authenticated;
grant execute on function bnb.contabilizar_reservas(date) to authenticated;
grant execute on all functions in schema bnb to service_role;
