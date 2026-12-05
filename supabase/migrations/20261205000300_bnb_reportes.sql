-- BNB Admin: reportes. Son security invoker: cada usuario solo ve lo que su rol le permite (RLS).

-- Saldos por cuenta en un rango (base del estado de resultados y del balance)
create function bnb.saldos_cuentas(
  p_desde date default null,
  p_hasta date default current_date,
  p_centro uuid default null
)
returns table (
  cuenta_id uuid, codigo text, nombre text, clase smallint,
  debitos numeric, creditos numeric, saldo numeric
)
language sql stable set search_path = ''
as $$
  select
    c.id, c.codigo, c.nombre, c.clase,
    coalesce(sum(l.debito), 0),
    coalesce(sum(l.credito), 0),
    case when c.naturaleza = 'debito'
      then coalesce(sum(l.debito - l.credito), 0)
      else coalesce(sum(l.credito - l.debito), 0)
    end
  from bnb.cuentas c
  join bnb.lineas_asiento l on l.cuenta_id = c.id
  join bnb.asientos a on a.id = l.asiento_id
  where (p_desde is null or a.fecha >= p_desde)
    and a.fecha <= p_hasta
    and (p_centro is null or l.centro_costo_id = p_centro)
  group by c.id
  order by c.codigo
$$;

-- Rentabilidad por centro de costo (cada casa, tours, administración)
create function bnb.resultados_por_centro(p_desde date, p_hasta date)
returns table (centro_costo_id uuid, centro text, ingresos numeric, costos_gastos numeric, utilidad numeric)
language sql stable set search_path = ''
as $$
  select
    cc.id,
    coalesce(cc.nombre, 'Sin centro de costo'),
    coalesce(sum(case when c.clase = 4 then l.credito - l.debito end), 0),
    coalesce(sum(case when c.clase in (5, 6, 7) then l.debito - l.credito end), 0),
    coalesce(sum(case when c.clase = 4 then l.credito - l.debito end), 0)
      - coalesce(sum(case when c.clase in (5, 6, 7) then l.debito - l.credito end), 0)
  from bnb.lineas_asiento l
  join bnb.asientos a on a.id = l.asiento_id
  join bnb.cuentas c on c.id = l.cuenta_id
  left join bnb.centros_costo cc on cc.id = l.centro_costo_id
  where a.fecha between p_desde and p_hasta and c.clase >= 4
  group by cc.id, cc.nombre
  order by 5 desc
$$;

-- Saldo de cada caja, banco o billetera a una fecha
create function bnb.saldos_dinero(p_hasta date default current_date)
returns table (cuenta_dinero_id uuid, nombre text, tipo text, codigo text, saldo numeric)
language sql stable set search_path = ''
as $$
  select
    d.id, d.nombre, d.tipo, c.codigo,
    coalesce((
      select sum(l.debito - l.credito)
      from bnb.lineas_asiento l
      join bnb.asientos a on a.id = l.asiento_id
      where l.cuenta_id = d.cuenta_id and a.fecha <= p_hasta
    ), 0)
  from bnb.cuentas_dinero d
  join bnb.cuentas c on c.id = d.cuenta_id
  where d.activa
  order by d.tipo, d.nombre
$$;

-- Flujo de caja real por mes y concepto (método directo).
-- Monto positivo = entrada, negativo = salida. Las transferencias entre cajas se netean solas.
create function bnb.flujo_caja(p_desde date, p_hasta date)
returns table (mes date, codigo text, concepto text, monto numeric)
language sql stable set search_path = ''
as $$
  with caja as (
    select d.cuenta_id from bnb.cuentas_dinero d
  ),
  neto as (
    select a.id, a.fecha, sum(l.debito - l.credito) as neto
    from bnb.asientos a
    join bnb.lineas_asiento l on l.asiento_id = a.id
    where a.fecha between p_desde and p_hasta
      and l.cuenta_id in (select cuenta_id from caja)
    group by a.id, a.fecha
    having sum(l.debito - l.credito) <> 0
  ),
  contrapartida as (
    select distinct on (l.asiento_id) l.asiento_id, c.codigo, c.nombre
    from bnb.lineas_asiento l
    join bnb.cuentas c on c.id = l.cuenta_id
    where l.asiento_id in (select id from neto)
      and l.cuenta_id not in (select cuenta_id from caja)
    order by l.asiento_id, (l.debito + l.credito) desc
  )
  select
    date_trunc('month', n.fecha)::date,
    coalesce(cp.codigo, ''),
    coalesce(cp.nombre, 'Sin contrapartida'),
    sum(n.neto)
  from neto n
  left join contrapartida cp on cp.asiento_id = n.id
  group by 1, 2, 3
  order by 1, 2
$$;

-- Entradas esperadas por reservas confirmadas que aún no llegan
create function bnb.flujo_proyectado(p_desde date default current_date, p_hasta date default (current_date + 90))
returns table (mes date, canal text, reservas bigint, monto numeric)
language sql stable set search_path = ''
as $$
  select
    date_trunc('month', r.check_in)::date,
    r.canal,
    count(*),
    sum(r.total - r.comision)
  from bnb.reservas r
  where r.estado = 'confirmada'
    and r.asiento_id is null
    and r.check_in between p_desde and p_hasta
  group by 1, 2
  order by 1, 2
$$;

-- Ocupación, ingresos y tarifa promedio por propiedad en un rango
create function bnb.ocupacion(p_desde date, p_hasta date)
returns table (
  propiedad_id uuid, propiedad text, noches_disponibles integer,
  noches_ocupadas integer, ocupacion numeric, ingresos numeric, tarifa_promedio numeric
)
language sql stable set search_path = ''
as $$
  with base as (
    select
      p.id, p.nombre,
      case when r.id is null then 0
        else greatest(0, least(r.check_out, p_hasta + 1) - greatest(r.check_in, p_desde))
      end as noches,
      r.total, r.noches as noches_reserva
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

-- Libro diario
create function bnb.libro_diario(p_desde date, p_hasta date)
returns table (
  asiento_id uuid, numero bigint, fecha date, descripcion text, origen text,
  codigo text, cuenta text, centro_costo text, tercero text,
  debito numeric, credito numeric, detalle text
)
language sql stable set search_path = ''
as $$
  select
    a.id, a.numero, a.fecha, a.descripcion, a.origen,
    c.codigo, c.nombre, cc.nombre, t.nombre,
    l.debito, l.credito, l.detalle
  from bnb.asientos a
  join bnb.lineas_asiento l on l.asiento_id = a.id
  join bnb.cuentas c on c.id = l.cuenta_id
  left join bnb.centros_costo cc on cc.id = l.centro_costo_id
  left join bnb.terceros t on t.id = l.tercero_id
  where a.fecha between p_desde and p_hasta
  order by a.fecha, a.numero, l.debito desc, c.codigo
$$;

revoke execute on function bnb.saldos_cuentas(date, date, uuid) from public, anon;
revoke execute on function bnb.resultados_por_centro(date, date) from public, anon;
revoke execute on function bnb.saldos_dinero(date) from public, anon;
revoke execute on function bnb.flujo_caja(date, date) from public, anon;
revoke execute on function bnb.flujo_proyectado(date, date) from public, anon;
revoke execute on function bnb.ocupacion(date, date) from public, anon;
revoke execute on function bnb.libro_diario(date, date) from public, anon;

grant execute on function bnb.saldos_cuentas(date, date, uuid) to authenticated, service_role;
grant execute on function bnb.resultados_por_centro(date, date) to authenticated, service_role;
grant execute on function bnb.saldos_dinero(date) to authenticated, service_role;
grant execute on function bnb.flujo_caja(date, date) to authenticated, service_role;
grant execute on function bnb.flujo_proyectado(date, date) to authenticated, service_role;
grant execute on function bnb.ocupacion(date, date) to authenticated, service_role;
grant execute on function bnb.libro_diario(date, date) to authenticated, service_role;
