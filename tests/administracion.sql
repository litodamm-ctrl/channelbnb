
begin;
-- Elige un administrador existente únicamente dentro de esta transacción de prueba.
select set_config('request.jwt.claim.sub',(select user_id::text from bnb.miembros where rol='admin' and activo limit 1),true);
do $$
declare c uuid; cuenta uuid; caja uuid; destino uuid; solicitud uuid:=gen_random_uuid(); m uuid; repetido uuid;
 v numeric; antes record; despues record; hoy date:=(now() at time zone 'America/Bogota')::date;
begin
 select id into cuenta from bnb.cuentas where activa and acepta_movimientos and clase in(5,6,7) order by codigo limit 1;
 select id into caja from bnb.cuentas_dinero where activa order by nombre limit 1;
 select id into destino from bnb.cuentas_dinero where activa and id<>caja order by nombre limit 1;
 if cuenta is null or caja is null then raise exception 'Faltan catálogos de prueba'; end if;
 select * into antes from bnb.gestion_mensual(hoy,hoy);
 c:=bnb.programar_gasto('PRUEBA TRANSACCIONAL · NO CONSERVAR',hoy,1000,cuenta);
 select pendiente into v from bnb.agenda_pagos() where id=c;
 if v<>1000 then raise exception 'Saldo inicial incorrecto'; end if;
 m:=bnb.pagar_compromiso(c,solicitud,400,hoy,caja);
 repetido:=bnb.pagar_compromiso(c,solicitud,400,hoy,caja);
 if m<>repetido then raise exception 'Se duplicó el pago'; end if;
 select pendiente into v from bnb.agenda_pagos() where id=c;
 if v<>600 then raise exception 'Abono o idempotencia incorrectos'; end if;
 begin
  perform bnb.pagar_compromiso(c,gen_random_uuid(),601,hoy,caja);
  raise exception 'ACEPTO_SOBREPAGO';
 exception when raise_exception then
  if sqlerrm='ACEPTO_SOBREPAGO' then raise; end if;
 end;
 begin
  perform bnb.cancelar_compromiso(c);
  raise exception 'CANCELO_CON_ABONO';
 exception when raise_exception then
  if sqlerrm='CANCELO_CON_ABONO' then raise; end if;
 end;
 if destino is not null then
  perform bnb.registrar_movimiento('transferencia',hoy,20,caja,'PRUEBA transferencia',p_cuenta_dinero_destino_id=>destino);
 end if;
 select * into despues from bnb.gestion_mensual(hoy,hoy);
 if despues.gastos-antes.gastos<>400 or despues.salidas-antes.salidas<>400 or despues.entradas<>antes.entradas then
  raise exception 'Comparativo contable/caja incorrecto o transferencia incluida';
 end if;
 perform bnb.anular_movimiento(m,'Prueba de reversión de abono');
 select pendiente into v from bnb.agenda_pagos() where id=c;
 if v<>1000 then raise exception 'La reversión no reabrió el pendiente'; end if;
 perform bnb.cancelar_compromiso(c);
 if not (select cancelado from bnb.compromisos where id=c) then raise exception 'No canceló'; end if;
end $$;
-- Un usuario sin membresía no puede programar pagos ni leer la agenda.
select set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
set local role authenticated;
do $$
begin
 if exists(select 1 from bnb.agenda_pagos()) then raise exception 'Fuga RLS'; end if;
 begin
  perform bnb.programar_gasto('NO AUTORIZADO',current_date,10,gen_random_uuid());
  raise exception 'ACCESO_NO_AUTORIZADO';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;
select 'OK: abono parcial, reintento, sobrepago, cancelación, reversión, flujo sin transferencias y RLS' as pruebas;
rollback;
