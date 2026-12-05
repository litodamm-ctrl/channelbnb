
-- Agenda de pagos de gestión: programar no causa gasto; pagar usa el libro existente.
create table bnb.compromisos (
 id uuid primary key default gen_random_uuid(),
 descripcion text not null check(length(trim(descripcion)) between 1 and 500),
 vencimiento date not null,
 monto numeric(16,2) not null check(monto>0),
 cuenta_id uuid not null references bnb.cuentas(id),
 centro_costo_id uuid references bnb.centros_costo(id),
 tercero_id uuid references bnb.terceros(id),
 numero_documento text,
 cancelado boolean not null default false,
 creado_por uuid not null,
 creado_en timestamptz not null default now()
);
create table bnb.pagos_compromiso (
 solicitud_id uuid primary key,
 compromiso_id uuid not null references bnb.compromisos(id),
 movimiento_id uuid not null unique references bnb.movimientos(id),
 creado_en timestamptz not null default now()
);
create index compromisos_vencimiento_idx on bnb.compromisos(vencimiento);
create index pagos_compromiso_compromiso_idx on bnb.pagos_compromiso(compromiso_id);
create index compromisos_cuenta_idx on bnb.compromisos(cuenta_id);
create index compromisos_centro_idx on bnb.compromisos(centro_costo_id);
create index compromisos_tercero_idx on bnb.compromisos(tercero_id);
alter table bnb.compromisos enable row level security;
alter table bnb.pagos_compromiso enable row level security;
create policy compromisos_lectura on bnb.compromisos for select to authenticated using ((select bnb.es_miembro()));
create policy pagos_compromiso_lectura on bnb.pagos_compromiso for select to authenticated using ((select bnb.es_miembro()));
revoke all on bnb.compromisos, bnb.pagos_compromiso from public, anon, authenticated;
grant select on bnb.compromisos, bnb.pagos_compromiso to authenticated;
grant all on bnb.compromisos, bnb.pagos_compromiso to service_role;

create function bnb.programar_gasto(p_descripcion text,p_vencimiento date,p_monto numeric,p_cuenta_id uuid,
 p_centro_costo_id uuid default null,p_tercero_id uuid default null,p_numero_documento text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 perform bnb.exigir_rol(array['admin','contador','operador']);
 if p_vencimiento is null or p_monto is null or p_monto::text in ('NaN','Infinity','-Infinity') or round(p_monto,2)<=0 then
  raise exception 'Escribe un vencimiento y un monto mayor que cero';
 end if;
 if not exists(select 1 from bnb.cuentas where id=p_cuenta_id and activa and acepta_movimientos and clase in (5,6,7)) then
  raise exception 'Elige una categoría activa de gastos o costos';
 end if;
 if p_centro_costo_id is not null and not exists(select 1 from bnb.centros_costo where id=p_centro_costo_id and activo) then
  raise exception 'Elige un centro de costo activo';
 end if;
 if p_tercero_id is not null and not exists(select 1 from bnb.terceros where id=p_tercero_id and activo) then
  raise exception 'Elige un tercero activo';
 end if;
 insert into bnb.compromisos(descripcion,vencimiento,monto,cuenta_id,centro_costo_id,tercero_id,numero_documento,creado_por)
 values(trim(p_descripcion),p_vencimiento,round(p_monto,2),p_cuenta_id,p_centro_costo_id,p_tercero_id,nullif(trim(p_numero_documento),''),auth.uid())
 returning id into v_id;
 return v_id;
end $$;

create function bnb.pagar_compromiso(p_compromiso_id uuid,p_solicitud_id uuid,p_monto numeric,p_fecha date,p_cuenta_dinero_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare c bnb.compromisos; v_pagado numeric; v_id uuid; v_existente bnb.movimientos;
begin
 perform bnb.exigir_rol(array['admin','contador','operador']);
 select * into c from bnb.compromisos where id=p_compromiso_id for update;
 if not found then raise exception 'El compromiso no existe'; end if;
 if p_solicitud_id is null then raise exception 'Falta el identificador del pago'; end if;
 select m.* into v_existente from bnb.pagos_compromiso pc join bnb.movimientos m on m.id=pc.movimiento_id
 where pc.solicitud_id=p_solicitud_id and pc.compromiso_id=c.id;
 if found then
  if v_existente.monto is distinct from round(p_monto,2) or v_existente.fecha is distinct from p_fecha
    or v_existente.cuenta_dinero_id is distinct from p_cuenta_dinero_id then raise exception 'Esta solicitud ya se usó para otro pago'; end if;
  return v_existente.id;
 end if;
 if c.cancelado then raise exception 'Este compromiso está cancelado'; end if;
 if p_fecha is null or p_fecha>(now() at time zone 'America/Bogota')::date then raise exception 'Usa la fecha real del pago, no una fecha futura'; end if;
 select coalesce(sum(m.monto),0) into v_pagado from bnb.pagos_compromiso pc
 join bnb.movimientos m on m.id=pc.movimiento_id where pc.compromiso_id=c.id and not m.anulado;
 if p_monto is null or p_monto::text in ('NaN','Infinity','-Infinity') or round(p_monto,2)<=0 or round(p_monto,2)>c.monto-v_pagado then
  raise exception 'El abono debe ser mayor que cero y no superar el saldo pendiente';
 end if;
 v_id := bnb.registrar_movimiento(p_tipo=>'gasto',p_fecha=>p_fecha,p_monto=>round(p_monto,2),
  p_cuenta_dinero_id=>p_cuenta_dinero_id,p_cuenta_id=>c.cuenta_id,p_centro_costo_id=>c.centro_costo_id,
  p_tercero_id=>c.tercero_id,p_descripcion=>c.descripcion,p_numero_documento=>c.numero_documento);
 insert into bnb.pagos_compromiso(solicitud_id,compromiso_id,movimiento_id) values(p_solicitud_id,c.id,v_id);
 return v_id;
end $$;

create function bnb.cancelar_compromiso(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform bnb.exigir_rol(array['admin','contador']);
 perform 1 from bnb.compromisos where id=p_id for update;
 if not found then raise exception 'El compromiso no existe'; end if;
 if exists(select 1 from bnb.pagos_compromiso pc join bnb.movimientos m on m.id=pc.movimiento_id where pc.compromiso_id=p_id and not m.anulado) then
  raise exception 'Primero anula los pagos registrados desde Ingresos y gastos';
 end if;
 update bnb.compromisos set cancelado=true where id=p_id;
end $$;

create function bnb.agenda_pagos()
returns table(id uuid,descripcion text,vencimiento date,monto numeric,pagado numeric,pendiente numeric,
 cuenta_id uuid,centro_costo_id uuid,tercero_id uuid,numero_documento text,cancelado boolean)
language sql stable security invoker set search_path='' as $$
 select c.id,c.descripcion,c.vencimiento,c.monto,coalesce(p.total,0),c.monto-coalesce(p.total,0),
 c.cuenta_id,c.centro_costo_id,c.tercero_id,c.numero_documento,c.cancelado
 from bnb.compromisos c left join (
  select pc.compromiso_id,sum(m.monto) total from bnb.pagos_compromiso pc
  join bnb.movimientos m on m.id=pc.movimiento_id where not m.anulado group by pc.compromiso_id
 ) p on p.compromiso_id=c.id order by c.vencimiento,c.creado_en
$$;

create function bnb.gestion_mensual(p_desde date,p_hasta date)
returns table(mes date,ingresos numeric,gastos numeric,utilidad numeric,entradas numeric,salidas numeric,flujo_neto numeric)
language plpgsql stable security invoker set search_path='' as $$
begin
 if p_desde is null or p_hasta is null or p_hasta<p_desde or p_hasta-p_desde>3660 then
  raise exception 'Elige un rango válido de hasta diez años';
 end if;
 return query
 with meses as (select generate_series(date_trunc('month',p_desde::timestamp),date_trunc('month',p_hasta::timestamp),interval '1 month')::date m),
 resultados as (
  select date_trunc('month',a.fecha)::date m,
   sum(case when c.clase=4 then l.credito-l.debito else 0 end) ing,
   sum(case when c.clase in (5,6,7) then l.debito-l.credito else 0 end) gas
  from bnb.lineas_asiento l join bnb.asientos a on a.id=l.asiento_id join bnb.cuentas c on c.id=l.cuenta_id
  where a.fecha between p_desde and p_hasta group by 1
 ), efectivo_asiento as (
  select a.id,a.fecha,sum(l.debito-l.credito) neto
  from bnb.asientos a join bnb.lineas_asiento l on l.asiento_id=a.id
  where a.fecha between p_desde and p_hasta and l.cuenta_id in (select d.cuenta_id from bnb.cuentas_dinero d)
  group by a.id,a.fecha
 ), efectivo as (
  select date_trunc('month',e.fecha)::date m,sum(greatest(e.neto,0)) ent,sum(greatest(-e.neto,0)) sal
  from efectivo_asiento e group by 1
 )
 select ms.m,coalesce(r.ing,0),coalesce(r.gas,0),coalesce(r.ing,0)-coalesce(r.gas,0),
 coalesce(e.ent,0),coalesce(e.sal,0),coalesce(e.ent,0)-coalesce(e.sal,0)
 from meses ms left join resultados r on r.m=ms.m left join efectivo e on e.m=ms.m order by ms.m;
end $$;

revoke execute on function bnb.programar_gasto(text,date,numeric,uuid,uuid,uuid,text),bnb.pagar_compromiso(uuid,uuid,numeric,date,uuid),
 bnb.cancelar_compromiso(uuid),bnb.agenda_pagos(),bnb.gestion_mensual(date,date) from public,anon;
grant execute on function bnb.programar_gasto(text,date,numeric,uuid,uuid,uuid,text),bnb.pagar_compromiso(uuid,uuid,numeric,date,uuid),
 bnb.cancelar_compromiso(uuid),bnb.agenda_pagos(),bnb.gestion_mensual(date,date) to authenticated,service_role;
