-- Reservas en dólares
-- Cada reserva en USD se contabiliza en pesos con la TRM oficial vigente el día en que se hizo
-- la reserva (fecha_reserva). El asiento sigue fechado el día de llegada.
-- Cuando Airbnb paga en pesos, el cobro cancela la cuenta por cobrar de las reservas que paga y la
-- diferencia contra lo que llegó al banco va a diferencia en cambio.

-- 1. Cuentas de diferencia en cambio
insert into bnb.cuentas (codigo, nombre) values
  ('421020', 'Diferencia en cambio (ganancia)'),
  ('530525', 'Diferencia en cambio (pérdida)')
on conflict (codigo) do nothing;

insert into bnb.config_cuentas (clave, cuenta_id, descripcion)
select 'dif_cambio_ingreso', id, 'Ganancia al cobrar reservas en moneda extranjera' from bnb.cuentas where codigo = '421020'
union all
select 'dif_cambio_gasto', id, 'Pérdida al cobrar reservas en moneda extranjera' from bnb.cuentas where codigo = '530525'
on conflict (clave) do nothing;

-- 2. TRM oficial (Superintendencia Financiera, publicada en datos.gov.co)
create table bnb.trm (
  vigencia_desde date primary key,
  vigencia_hasta date not null,
  valor numeric(12, 2) not null check (valor > 0),
  cargado_en timestamptz not null default now(),
  check (vigencia_hasta >= vigencia_desde)
);
alter table bnb.trm enable row level security;
create policy trm_lectura on bnb.trm for select to authenticated using ((select bnb.es_miembro()));
revoke all on bnb.trm from public, anon, authenticated;
grant select on bnb.trm to authenticated;
grant all on bnb.trm to service_role;

-- TRM vigente en una fecha (null si no está cargada)
create function bnb.trm_de(p_fecha date) returns numeric
language sql stable set search_path = '' as $$
  select t.valor from bnb.trm t
  where p_fecha between t.vigencia_desde and t.vigencia_hasta
  order by t.vigencia_desde desc limit 1
$$;

-- Para proyecciones: la de la fecha o, si aún no existe, la más reciente anterior
create function bnb.trm_estimada(p_fecha date) returns numeric
language sql stable set search_path = '' as $$
  select coalesce(
    bnb.trm_de(p_fecha),
    (select t.valor from bnb.trm t where t.vigencia_desde <= coalesce(p_fecha, current_date) order by t.vigencia_desde desc limit 1),
    (select t.valor from bnb.trm t order by t.vigencia_desde limit 1)
  )
$$;

create function bnb.en_pesos(p_monto numeric, p_moneda text, p_fecha date) returns numeric
language sql stable set search_path = '' as $$
  select case
    when coalesce(p_moneda, 'COP') = 'COP' then p_monto
    when p_moneda = 'USD' then round(p_monto * bnb.trm_estimada(p_fecha), 0)
  end
$$;

-- 3. Datos de cambio en la reserva
alter table bnb.reservas
  add column fecha_reserva date,
  add column trm numeric(12, 2),
  add column neto_cop numeric(16, 2),
  add column cobro_movimiento_id uuid references bnb.movimientos(id);
create index reservas_cobro_idx on bnb.reservas(cobro_movimiento_id);
create index reservas_por_cobrar_idx on bnb.reservas(check_in) where asiento_id is not null and cobro_movimiento_id is null;

update bnb.reservas
set fecha_reserva = ((datos_hospitable ->> 'booking_date')::timestamptz at time zone 'America/Bogota')::date
where coalesce(datos_hospitable ->> 'booking_date', '') <> '';

-- Reservas contabilizadas antes de esta migración (en pesos)
update bnb.reservas set trm = 1, neto_cop = total - comision
where asiento_id is not null and moneda = 'COP' and neto_cop is null;

-- Una reserva contabilizada conserva también la tasa, el neto en pesos y la fecha de reserva
create or replace function bnb.tg_reserva_contabilizada() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.asiento_id is not null then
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

-- 4. Contabilizar: pesos tal cual; dólares con la TRM del día de la reserva
create or replace function bnb.contabilizar_reservas(p_hasta date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r record;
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
    'omitidas_sin_trm', v_sin_trm
  );
end $$;

-- 5. Cobro de reservas: lo que llegó al banco contra la cuenta por cobrar de esas reservas
create function bnb.registrar_cobro_reservas(
  p_fecha date, p_monto numeric, p_cuenta_dinero_id uuid, p_reservas uuid[],
  p_descripcion text default null, p_tercero_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_monto numeric := round(p_monto, 2);
  v_dinero bnb.cuentas_dinero;
  v_pedidas integer;
  v_validas integer;
  v_cxc numeric;
  v_dif numeric;
  v_cuenta_cxc uuid := bnb.cuenta_config('cxc_plataformas');
  v_descripcion text;
  v_lineas jsonb;
  v_mov uuid := gen_random_uuid();
  v_asiento uuid;
begin
  perform bnb.exigir_rol(array['admin', 'contador', 'operador']);
  if v_monto is null or v_monto <= 0 then
    raise exception 'Escribe el valor que llegó al banco';
  end if;
  if p_fecha is null or p_fecha > (now() at time zone 'America/Bogota')::date then
    raise exception 'Usa la fecha real del pago, no una fecha futura';
  end if;
  select count(distinct x) into v_pedidas from unnest(p_reservas) x;
  if coalesce(v_pedidas, 0) = 0 then
    raise exception 'Elige las reservas que incluye este pago';
  end if;
  select * into v_dinero from bnb.cuentas_dinero d where d.id = p_cuenta_dinero_id and d.activa;
  if not found then
    raise exception 'Elige una caja o cuenta bancaria válida';
  end if;

  perform 1 from bnb.reservas res where res.id = any(p_reservas) for update;
  select count(*), sum(res.neto_cop) into v_validas, v_cxc
  from bnb.reservas res
  where res.id = any(p_reservas)
    and res.asiento_id is not null and res.asiento_reversa_id is null
    and res.cobro_movimiento_id is null and res.neto_cop is not null;
  if v_validas <> v_pedidas then
    raise exception 'Alguna de las reservas no está contabilizada, está cancelada o ya se cobró';
  end if;

  v_dif := v_monto - v_cxc;
  if abs(v_dif) > v_cxc * 0.2 then
    raise exception 'Lo recibido difiere más del 20%% de lo esperado (%). Revisa el valor o las reservas.', v_cxc;
  end if;

  v_descripcion := coalesce(nullif(trim(p_descripcion), ''), 'Cobro de ' || v_pedidas || ' reservas');
  v_lineas := jsonb_build_array(
    jsonb_build_object('cuenta_id', v_dinero.cuenta_id, 'debito', v_monto, 'tercero_id', p_tercero_id),
    jsonb_build_object('cuenta_id', v_cuenta_cxc, 'credito', v_cxc, 'tercero_id', p_tercero_id,
      'detalle', v_pedidas || ' reservas')
  );
  if v_dif > 0 then
    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object(
      'cuenta_id', bnb.cuenta_config('dif_cambio_ingreso'), 'credito', v_dif, 'tercero_id', p_tercero_id));
  elsif v_dif < 0 then
    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object(
      'cuenta_id', bnb.cuenta_config('dif_cambio_gasto'), 'debito', -v_dif, 'tercero_id', p_tercero_id));
  end if;

  v_asiento := bnb.crear_asiento(p_fecha, v_descripcion, 'cobro', v_mov, v_lineas);
  insert into bnb.movimientos (id, tipo, fecha, monto, cuenta_dinero_id, cuenta_id, tercero_id, descripcion, asiento_id, creado_por)
  values (v_mov, 'cobro', p_fecha, v_monto, v_dinero.id, v_cuenta_cxc, p_tercero_id, v_descripcion, v_asiento, auth.uid());
  update bnb.reservas res set cobro_movimiento_id = v_mov where res.id = any(p_reservas);
  return v_mov;
end $$;

-- Si se anula el cobro, sus reservas vuelven a quedar por cobrar
create function bnb.tg_cobro_anulado() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.anulado and not old.anulado then
    update bnb.reservas set cobro_movimiento_id = null where cobro_movimiento_id = new.id;
  end if;
  return new;
end $$;
create trigger movimientos_cobro_anulado after update of anulado on bnb.movimientos
  for each row execute function bnb.tg_cobro_anulado();

-- 6. Reportes en pesos
create or replace function bnb.flujo_proyectado(p_desde date default current_date, p_hasta date default (current_date + 90))
returns table (mes date, canal text, reservas bigint, monto numeric)
language sql stable set search_path = '' as $$
  select
    date_trunc('month', r.check_in)::date,
    r.canal,
    count(*),
    sum(coalesce(bnb.en_pesos(r.total - r.comision, r.moneda, coalesce(r.fecha_reserva, r.check_in)), 0))
  from bnb.reservas r
  where r.estado = 'confirmada'
    and r.asiento_id is null
    and r.check_in between p_desde and p_hasta
  group by 1, 2
  order by 1, 2
$$;

create or replace function bnb.ocupacion(p_desde date, p_hasta date)
returns table (
  propiedad_id uuid, propiedad text, noches_disponibles integer,
  noches_ocupadas integer, ocupacion numeric, ingresos numeric, tarifa_promedio numeric
)
language sql stable set search_path = '' as $$
  with base as (
    select
      p.id, p.nombre,
      case when r.id is null then 0
        else greatest(0, least(r.check_out, p_hasta + 1) - greatest(r.check_in, p_desde))
      end as noches,
      case when r.id is null then 0
        when r.trm is not null then round(r.total * r.trm, 0)
        else coalesce(bnb.en_pesos(r.total, r.moneda, coalesce(r.fecha_reserva, r.check_in)), 0)
      end as total,
      r.noches as noches_reserva
    from bnb.propiedades p
    left join bnb.reservas r
      on r.propiedad_id = p.id
      and r.estado in ('confirmada', 'nueva')
      and r.check_in <= p_hasta
      and r.check_out > p_desde
    where p.activa
  )
  select
    b.id, b.nombre,
    (p_hasta - p_desde + 1),
    coalesce(sum(b.noches), 0)::integer,
    round(coalesce(sum(b.noches), 0)::numeric / nullif(p_hasta - p_desde + 1, 0) * 100, 1),
    round(coalesce(sum(b.total * b.noches / nullif(b.noches_reserva, 0)), 0), 0),
    round(coalesce(sum(b.total * b.noches / nullif(b.noches_reserva, 0)), 0) / nullif(sum(b.noches), 0), 0)
  from base b
  group by b.id, b.nombre
  order by b.nombre
$$;

-- 7. Permisos
revoke execute on function bnb.trm_de(date), bnb.trm_estimada(date), bnb.en_pesos(numeric, text, date),
  bnb.registrar_cobro_reservas(date, numeric, uuid, uuid[], text, uuid),
  bnb.tg_cobro_anulado(), bnb.tg_reserva_contabilizada() from public, anon;
revoke execute on function bnb.tg_cobro_anulado(), bnb.tg_reserva_contabilizada() from authenticated;
grant execute on function bnb.trm_de(date), bnb.trm_estimada(date), bnb.en_pesos(numeric, text, date),
  bnb.registrar_cobro_reservas(date, numeric, uuid, uuid[], text, uuid) to authenticated, service_role;
