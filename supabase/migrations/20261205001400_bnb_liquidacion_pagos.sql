-- Liquidación de pagos de plataforma
-- Las reservas en dólares no se contabilizan al llegar el huésped ni con una TRM automática.
-- El operador las liquida el día que recibe la transferencia: escribe la TRM que aplicó el banco y
-- lo que llegó en pesos. En ese asiento quedan el ingreso, la comisión de la plataforma y, como
-- gasto bancario, lo que el banco o la transferencia descontaron.
-- Las reservas en pesos (Booking) se siguen causando al llegar y el pago cancela la cuenta por cobrar.

insert into bnb.config_cuentas (clave, cuenta_id, descripcion)
select 'gastos_bancarios', id, 'Descuentos del banco al recibir pagos de plataformas' from bnb.cuentas where codigo = '530505'
on conflict (clave) do nothing;

-- Una reserva contabilizada conserva sus datos, salvo cuando se deshace su contabilización
-- (por ejemplo, al anular la liquidación que la registró)
create or replace function bnb.tg_reserva_contabilizada() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.asiento_id is not null and new.asiento_id is not distinct from old.asiento_id then
    new.total := old.total;
    new.comision := old.comision;
    new.moneda := old.moneda;
    new.check_in := old.check_in;
    new.propiedad_id := old.propiedad_id;
    new.fecha_reserva := old.fecha_reserva;
    new.trm := old.trm;
    new.neto_cop := old.neto_cop;
  end if;
  return new;
end $$;

-- Contabilizar al llegar: solo reservas en pesos. Las de otra moneda esperan su liquidación.
create or replace function bnb.contabilizar_reservas(p_hasta date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_inicio date := bnb.inicio_contabilidad();
  v_lineas jsonb;
  v_asiento uuid;
  v_tercero uuid;
  v_total numeric;
  v_comision numeric;
  v_neto numeric;
  v_contabilizadas integer := 0;
  v_revertidas integer := 0;
  v_liquidadas_canceladas integer := 0;
  v_por_liquidar integer := 0;
begin
  perform bnb.exigir_rol(array['admin', 'contador', 'operador']);

  for r in
    select res.*, p.centro_costo_id, p.nombre as propiedad
    from bnb.reservas res
    join bnb.propiedades p on p.id = res.propiedad_id
    where res.estado = 'confirmada'
      and res.moneda = 'COP'
      and res.asiento_id is null
      and res.cobro_movimiento_id is null
      and res.check_in >= v_inicio
      and res.check_in <= p_hasta
      and res.total > 0
    order by res.check_in
    for update of res
  loop
    v_total := round(r.total, 2);
    v_comision := round(r.comision, 2);
    v_neto := v_total - v_comision;
    select t.id into v_tercero from bnb.terceros t where t.canal = r.canal;

    v_lineas := jsonb_build_array(
      jsonb_build_object('cuenta_id', bnb.cuenta_config('cxc_plataformas'),
        'debito', v_neto, 'tercero_id', v_tercero,
        'centro_costo_id', r.centro_costo_id, 'detalle', coalesce(r.huesped, '')),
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
    update bnb.reservas res set asiento_id = v_asiento, trm = 1, neto_cop = v_neto where res.id = r.id;
    v_contabilizadas := v_contabilizadas + 1;
  end loop;

  -- Cancelaciones de reservas causadas al llegar. Si la reserva se registró en una liquidación
  -- (ya entró el dinero), no se reversa sola: el reembolso lo registra el contador.
  for r in
    select res.* from bnb.reservas res
    where res.estado = 'cancelada' and res.asiento_id is not null and res.asiento_reversa_id is null
    for update
  loop
    if exists (select 1 from bnb.movimientos m where m.asiento_id = r.asiento_id) then
      v_liquidadas_canceladas := v_liquidadas_canceladas + 1;
      continue;
    end if;
    v_asiento := bnb.reversar_asiento(
      r.asiento_id,
      bnb.fecha_reversa(r.check_in),
      'Cancelación de reserva · ' || coalesce(r.huesped, 'sin nombre')
    );
    update bnb.reservas res set asiento_reversa_id = v_asiento where res.id = r.id;
    v_revertidas := v_revertidas + 1;
  end loop;

  select count(*) into v_por_liquidar
  from bnb.reservas res
  where res.estado = 'confirmada' and res.moneda <> 'COP' and res.asiento_id is null
    and res.cobro_movimiento_id is null and res.total > 0
    and res.check_in >= v_inicio and res.check_in <= p_hasta;

  return jsonb_build_object(
    'contabilizadas', v_contabilizadas,
    'revertidas', v_revertidas,
    'por_liquidar', v_por_liquidar,
    'canceladas_ya_liquidadas', v_liquidadas_canceladas,
    'inicio', v_inicio
  );
end $$;

-- El cobro con TRM automática se reemplaza por la liquidación
drop function if exists bnb.registrar_cobro_reservas(date, numeric, uuid, uuid[], text, uuid);

create function bnb.liquidar_pago(
  p_fecha date,
  p_cuenta_dinero_id uuid,
  p_reservas uuid[],
  p_recibido numeric,
  p_trm numeric default null,
  p_tercero_id uuid default null,
  p_descripcion text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_recibido numeric := round(p_recibido, 2);
  v_inicio date := bnb.inicio_contabilidad();
  v_dinero bnb.cuentas_dinero;
  v_pedidas integer;
  v_validas integer;
  v_monedas text[];
  v_moneda text;
  v_trm numeric;
  v_decimales integer;
  r record;
  v_lineas jsonb := '[]'::jsonb;
  v_esperado numeric := 0;
  v_total numeric;
  v_comision numeric;
  v_dif numeric;
  v_causadas integer := 0;
  v_mov uuid := gen_random_uuid();
  v_asiento uuid;
  v_descripcion text;
begin
  perform bnb.exigir_rol(array['admin', 'contador', 'operador']);
  if v_recibido is null or v_recibido <= 0 then
    raise exception 'Escribe lo que llegó al banco, en pesos';
  end if;
  if p_fecha is null or p_fecha > (now() at time zone 'America/Bogota')::date then
    raise exception 'Usa la fecha real en que llegó la transferencia';
  end if;
  if p_fecha < v_inicio then
    raise exception 'La contabilidad de la app empieza el %', to_char(v_inicio, 'DD/MM/YYYY');
  end if;
  select count(distinct x) into v_pedidas from unnest(p_reservas) x;
  if coalesce(v_pedidas, 0) = 0 then
    raise exception 'Elige las reservas que incluye la transferencia';
  end if;
  select * into v_dinero from bnb.cuentas_dinero d where d.id = p_cuenta_dinero_id and d.activa;
  if not found then
    raise exception 'Elige la cuenta donde llegó el dinero';
  end if;

  perform 1 from bnb.reservas res where res.id = any(p_reservas) for update;
  select count(*), array_agg(distinct res.moneda) into v_validas, v_monedas
  from bnb.reservas res
  where res.id = any(p_reservas)
    and res.estado = 'confirmada'
    and res.cobro_movimiento_id is null
    and res.asiento_reversa_id is null
    and res.propiedad_id is not null
    and res.total > 0
    and (res.asiento_id is null or res.neto_cop is not null);
  if v_validas <> v_pedidas then
    raise exception 'Alguna reserva está cancelada, sin casa asignada o ya se liquidó';
  end if;
  if array_length(v_monedas, 1) > 1 then
    raise exception 'Liquida por separado las reservas en pesos y las de otra moneda';
  end if;
  v_moneda := v_monedas[1];

  if v_moneda = 'COP' then
    v_trm := 1;
    v_decimales := 2;
  else
    v_trm := round(p_trm, 2);
    v_decimales := 0;
    if v_trm is null or v_trm <= 0 then
      raise exception 'Escribe la TRM que aplicó el banco a la transferencia';
    end if;
    if v_trm < 1000 or v_trm > 10000 then
      raise exception 'Revisa la TRM: % no parece una tasa de % a pesos', p_trm, v_moneda;
    end if;
  end if;

  for r in
    select res.*, p.centro_costo_id, t.id as tercero_canal
    from bnb.reservas res
    join bnb.propiedades p on p.id = res.propiedad_id
    left join bnb.terceros t on t.canal = res.canal
    where res.id = any(p_reservas)
    order by res.check_in
  loop
    if r.asiento_id is not null then
      -- Causada al llegar (pesos): el pago cancela su cuenta por cobrar
      v_lineas := v_lineas || jsonb_build_array(jsonb_build_object(
        'cuenta_id', bnb.cuenta_config('cxc_plataformas'), 'credito', r.neto_cop,
        'tercero_id', coalesce(p_tercero_id, r.tercero_canal), 'detalle', coalesce(r.huesped, '')));
      v_esperado := v_esperado + r.neto_cop;
    else
      -- Se registra hoy: ingreso y comisión a la TRM de la transferencia
      v_total := round(r.total * v_trm, v_decimales);
      v_comision := round(r.comision * v_trm, v_decimales);
      v_lineas := v_lineas || jsonb_build_array(jsonb_build_object(
        'cuenta_id', bnb.cuenta_config('ingreso_alojamiento'), 'credito', v_total,
        'tercero_id', coalesce(p_tercero_id, r.tercero_canal), 'centro_costo_id', r.centro_costo_id,
        'detalle', coalesce(r.huesped, '') ||
          case when v_moneda <> 'COP' then format(' (%s %s a TRM %s)', v_moneda, r.total, v_trm) else '' end));
      if v_comision > 0 then
        v_lineas := v_lineas || jsonb_build_array(jsonb_build_object(
          'cuenta_id', bnb.cuenta_config('comision_plataformas'), 'debito', v_comision,
          'tercero_id', coalesce(p_tercero_id, r.tercero_canal), 'centro_costo_id', r.centro_costo_id,
          'detalle', coalesce(r.huesped, '')));
      end if;
      v_esperado := v_esperado + v_total - v_comision;
      v_causadas := v_causadas + 1;
    end if;
  end loop;

  v_dif := v_esperado - v_recibido; -- positivo: el banco descontó; negativo: llegó más de lo esperado
  if abs(v_dif) > greatest(v_esperado, 0) * 0.2 then
    raise exception 'Lo que llegó difiere más del 20%% de lo esperado (%). Revisa la TRM, el valor recibido o las reservas.', v_esperado;
  end if;

  v_lineas := jsonb_build_array(jsonb_build_object(
    'cuenta_id', v_dinero.cuenta_id, 'debito', v_recibido, 'tercero_id', p_tercero_id)) || v_lineas;
  if v_dif > 0 then
    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object(
      'cuenta_id', bnb.cuenta_config('gastos_bancarios'), 'debito', v_dif,
      'detalle', 'Descuentos del banco y de la transferencia'));
  elsif v_dif < 0 then
    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object(
      'cuenta_id', case when v_moneda = 'COP' then bnb.cuenta_config('sobrante_caja') else bnb.cuenta_config('dif_cambio_ingreso') end,
      'credito', -v_dif, 'detalle', 'Llegó más de lo esperado'));
  end if;

  v_descripcion := coalesce(
    nullif(trim(p_descripcion), ''),
    case when v_moneda = 'COP' then 'Pago de ' else format('Liquidación %s a TRM %s, ', v_moneda, v_trm) end
      || v_pedidas || case when v_pedidas = 1 then ' reserva' else ' reservas' end
  );
  v_asiento := bnb.crear_asiento(p_fecha, v_descripcion, 'cobro', v_mov, v_lineas);

  insert into bnb.movimientos (id, tipo, fecha, monto, cuenta_dinero_id, cuenta_id, tercero_id, descripcion, asiento_id, creado_por)
  values (
    v_mov, 'cobro', p_fecha, v_recibido, v_dinero.id,
    case when v_causadas > 0 then bnb.cuenta_config('ingreso_alojamiento') else bnb.cuenta_config('cxc_plataformas') end,
    p_tercero_id, v_descripcion, v_asiento, auth.uid()
  );

  update bnb.reservas res set
    asiento_id = v_asiento,
    trm = v_trm,
    neto_cop = round(res.total * v_trm, v_decimales) - round(res.comision * v_trm, v_decimales)
  where res.id = any(p_reservas) and res.asiento_id is null;
  update bnb.reservas res set cobro_movimiento_id = v_mov where res.id = any(p_reservas);
  return v_mov;
end $$;

-- Al anular la liquidación, sus reservas vuelven a quedar por liquidar
create or replace function bnb.tg_cobro_anulado() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.anulado and not old.anulado then
    update bnb.reservas set asiento_id = null, trm = null, neto_cop = null, cobro_movimiento_id = null
    where cobro_movimiento_id = new.id and asiento_id = new.asiento_id;
    update bnb.reservas set cobro_movimiento_id = null where cobro_movimiento_id = new.id;
  end if;
  return new;
end $$;

revoke execute on function bnb.liquidar_pago(date, uuid, uuid[], numeric, numeric, uuid, text) from public, anon;
grant execute on function bnb.liquidar_pago(date, uuid, uuid[], numeric, numeric, uuid, text) to authenticated, service_role;
