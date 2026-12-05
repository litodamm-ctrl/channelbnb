-- BNB Admin: esquema base (reservas + contabilidad por partida doble)
-- Vive en el esquema "bnb", separado de las tablas de Bahía Pádel (public).

create schema if not exists bnb;
revoke all on schema bnb from public;
grant usage on schema bnb to authenticated, service_role;

-- ---------------------------------------------------------------
-- Usuarios de la app y roles
-- ---------------------------------------------------------------
create table bnb.miembros (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nombre text not null,
  rol text not null check (rol in ('admin', 'contador', 'operador')),
  activo boolean not null default true,
  creado_en timestamptz not null default now()
);

create function bnb.rol_actual() returns text
language sql stable security definer set search_path = ''
as $$
  select m.rol from bnb.miembros m where m.user_id = auth.uid() and m.activo
$$;

create function bnb.es_miembro() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from bnb.miembros m where m.user_id = auth.uid() and m.activo)
$$;

create function bnb.exigir_rol(p_roles text[]) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if coalesce(bnb.rol_actual(), '') <> all (p_roles) then
    raise exception 'No tienes permiso para esta acción' using errcode = '42501';
  end if;
end
$$;

-- ---------------------------------------------------------------
-- Catálogos
-- ---------------------------------------------------------------
create table bnb.cuentas (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique check (codigo ~ '^[0-9]{1,10}$'),
  nombre text not null,
  clase smallint generated always as ((left(codigo, 1))::smallint) stored,
  naturaleza text generated always as (
    case when left(codigo, 1) in ('1', '5', '6', '7') then 'debito' else 'credito' end
  ) stored,
  acepta_movimientos boolean not null default true,
  activa boolean not null default true,
  creado_en timestamptz not null default now()
);

create table bnb.centros_costo (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  tipo text not null default 'otro' check (tipo in ('propiedad', 'tours', 'administracion', 'otro')),
  activo boolean not null default true,
  creado_en timestamptz not null default now()
);

create table bnb.propiedades (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  habitaciones smallint check (habitaciones >= 0),
  camas smallint check (camas >= 0),
  capacidad smallint check (capacidad >= 0),
  beds24_property_id bigint,
  beds24_room_id bigint unique,
  centro_costo_id uuid references bnb.centros_costo(id),
  activa boolean not null default true,
  creado_en timestamptz not null default now()
);

create table bnb.cuentas_dinero (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  tipo text not null check (tipo in ('caja', 'banco', 'billetera')),
  cuenta_id uuid not null unique references bnb.cuentas(id),
  activa boolean not null default true,
  creado_en timestamptz not null default now()
);

create table bnb.terceros (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  tipo text not null default 'otro'
    check (tipo in ('cliente', 'proveedor', 'propietario', 'plataforma', 'empleado', 'otro')),
  tipo_documento text,
  numero_documento text,
  obligado_facturar boolean not null default true,
  canal text unique, -- para plataformas: 'airbnb', 'booking'
  telefono text,
  email text,
  notas text,
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  unique (tipo_documento, numero_documento)
);

-- Cuentas que usan los asientos automáticos (editable por el contador)
create table bnb.config_cuentas (
  clave text primary key,
  cuenta_id uuid not null references bnb.cuentas(id),
  descripcion text not null
);

-- ---------------------------------------------------------------
-- Reservas
-- ---------------------------------------------------------------
create table bnb.reservas (
  id uuid primary key default gen_random_uuid(),
  propiedad_id uuid references bnb.propiedades(id),
  beds24_id bigint unique,
  canal text not null default 'directo',
  estado text not null default 'confirmada'
    check (estado in ('confirmada', 'nueva', 'solicitud', 'consulta', 'cancelada', 'bloqueo')),
  huesped text,
  email text,
  telefono text,
  check_in date not null,
  check_out date not null,
  noches integer generated always as (check_out - check_in) stored,
  adultos smallint,
  ninos smallint,
  total numeric(16, 2) not null default 0 check (total >= 0),
  comision numeric(16, 2) not null default 0 check (comision >= 0),
  moneda text not null default 'COP',
  notas text,
  asiento_id uuid,
  asiento_reversa_id uuid,
  datos_beds24 jsonb,
  sincronizado_en timestamptz,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  check (check_out > check_in),
  check (comision <= total)
);

create function bnb.tg_actualizado_en() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.actualizado_en := now();
  return new;
end
$$;

create trigger reservas_actualizado_en before update on bnb.reservas
for each row execute function bnb.tg_actualizado_en();

-- ---------------------------------------------------------------
-- Contabilidad: periodos, asientos y líneas (partida doble)
-- ---------------------------------------------------------------
create table bnb.periodos (
  mes date primary key check (extract(day from mes) = 1),
  cerrado boolean not null default false,
  cerrado_en timestamptz,
  cerrado_por uuid
);

create table bnb.asientos (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity unique,
  fecha date not null,
  descripcion text not null,
  origen text not null check (origen in (
    'manual', 'apertura', 'ingreso', 'gasto', 'transferencia', 'cobro',
    'reserva', 'cierre_caja', 'reversa'
  )),
  origen_id uuid,
  reversa_de uuid unique references bnb.asientos(id),
  creado_por uuid,
  creado_en timestamptz not null default now()
);

create table bnb.lineas_asiento (
  id uuid primary key default gen_random_uuid(),
  asiento_id uuid not null references bnb.asientos(id),
  cuenta_id uuid not null references bnb.cuentas(id),
  centro_costo_id uuid references bnb.centros_costo(id),
  tercero_id uuid references bnb.terceros(id),
  debito numeric(16, 2) not null default 0 check (debito >= 0),
  credito numeric(16, 2) not null default 0 check (credito >= 0),
  detalle text,
  check ((debito > 0) <> (credito > 0))
);

alter table bnb.reservas
  add constraint reservas_asiento_fk foreign key (asiento_id) references bnb.asientos(id),
  add constraint reservas_asiento_reversa_fk foreign key (asiento_reversa_id) references bnb.asientos(id);

-- Registro amigable de ingresos, gastos, transferencias y cobros
create table bnb.movimientos (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('ingreso', 'gasto', 'transferencia', 'cobro')),
  fecha date not null,
  monto numeric(16, 2) not null check (monto > 0),
  cuenta_dinero_id uuid not null references bnb.cuentas_dinero(id),
  cuenta_dinero_destino_id uuid references bnb.cuentas_dinero(id),
  cuenta_id uuid references bnb.cuentas(id),
  centro_costo_id uuid references bnb.centros_costo(id),
  tercero_id uuid references bnb.terceros(id),
  reserva_id uuid references bnb.reservas(id),
  descripcion text not null,
  soporte_url text,
  numero_documento text,
  requiere_documento_soporte boolean not null default false,
  asiento_id uuid not null references bnb.asientos(id),
  anulado boolean not null default false,
  anulado_en timestamptz,
  anulado_por uuid,
  motivo_anulacion text,
  asiento_anulacion_id uuid references bnb.asientos(id),
  creado_por uuid,
  creado_en timestamptz not null default now()
);

create table bnb.cierres_caja (
  id uuid primary key default gen_random_uuid(),
  cuenta_dinero_id uuid not null references bnb.cuentas_dinero(id),
  fecha date not null,
  saldo_sistema numeric(16, 2) not null,
  saldo_contado numeric(16, 2) not null,
  diferencia numeric(16, 2) generated always as (saldo_contado - saldo_sistema) stored,
  asiento_id uuid references bnb.asientos(id),
  notas text,
  creado_por uuid,
  creado_en timestamptz not null default now(),
  unique (cuenta_dinero_id, fecha)
);

-- Datos internos de integraciones (token de Beds24). Solo service_role.
create table bnb.integraciones (
  clave text primary key,
  valor jsonb not null,
  actualizado_en timestamptz not null default now()
);

-- Índices
create index on bnb.lineas_asiento (asiento_id);
create index on bnb.lineas_asiento (cuenta_id);
create index on bnb.lineas_asiento (centro_costo_id);
create index on bnb.lineas_asiento (tercero_id);
create index on bnb.asientos (fecha);
create index on bnb.movimientos (fecha);
create index on bnb.movimientos (asiento_id);
create index on bnb.movimientos (cuenta_dinero_id);
create index on bnb.movimientos (cuenta_id);
create index on bnb.movimientos (centro_costo_id);
create index on bnb.movimientos (tercero_id);
create index on bnb.movimientos (reserva_id);
create index on bnb.reservas (check_in);
create index on bnb.reservas (propiedad_id);
create index on bnb.cierres_caja (fecha);
create index on bnb.propiedades (centro_costo_id);

-- ---------------------------------------------------------------
-- Reglas que protegen la contabilidad
-- ---------------------------------------------------------------
create function bnb.tg_inmutable() returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'Los asientos contables no se modifican ni se borran: registra una reversa';
end
$$;

create trigger asientos_inmutables before update or delete on bnb.asientos
for each row execute function bnb.tg_inmutable();
create trigger asientos_sin_truncate before truncate on bnb.asientos
for each statement execute function bnb.tg_inmutable();
create trigger lineas_inmutables before update or delete on bnb.lineas_asiento
for each row execute function bnb.tg_inmutable();
create trigger lineas_sin_truncate before truncate on bnb.lineas_asiento
for each statement execute function bnb.tg_inmutable();

create function bnb.tg_periodo_abierto() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if exists (
    select 1 from bnb.periodos p
    where p.mes = date_trunc('month', new.fecha)::date and p.cerrado
  ) then
    raise exception 'El periodo % está cerrado', to_char(new.fecha, 'YYYY-MM');
  end if;
  return new;
end
$$;

create trigger asientos_periodo_abierto before insert on bnb.asientos
for each row execute function bnb.tg_periodo_abierto();

create function bnb.tg_linea_valida() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if not exists (
    select 1 from bnb.cuentas c
    where c.id = new.cuenta_id and c.acepta_movimientos and c.activa
  ) then
    raise exception 'La cuenta no existe, está inactiva o es una cuenta de grupo que no acepta movimientos';
  end if;
  return new;
end
$$;

create trigger lineas_validas before insert on bnb.lineas_asiento
for each row execute function bnb.tg_linea_valida();

-- Cuadre: se revisa al final de la transacción
create function bnb.revisar_cuadre(p_asiento uuid) returns void
language plpgsql set search_path = ''
as $$
declare
  v_debitos numeric;
  v_creditos numeric;
  v_lineas integer;
  v_numero bigint;
begin
  select a.numero into v_numero from bnb.asientos a where a.id = p_asiento;
  select coalesce(sum(l.debito), 0), coalesce(sum(l.credito), 0), count(*)
    into v_debitos, v_creditos, v_lineas
  from bnb.lineas_asiento l where l.asiento_id = p_asiento;
  if v_lineas < 2 then
    raise exception 'El asiento % necesita al menos dos líneas', v_numero;
  end if;
  if v_debitos <> v_creditos then
    raise exception 'El asiento % no cuadra: débitos % y créditos %', v_numero, v_debitos, v_creditos;
  end if;
end
$$;

create function bnb.tg_cuadre_asiento() returns trigger
language plpgsql set search_path = ''
as $$
begin
  perform bnb.revisar_cuadre(new.id);
  return null;
end
$$;

create function bnb.tg_cuadre_linea() returns trigger
language plpgsql set search_path = ''
as $$
begin
  perform bnb.revisar_cuadre(new.asiento_id);
  return null;
end
$$;

create constraint trigger asiento_cuadrado after insert on bnb.asientos
deferrable initially deferred for each row execute function bnb.tg_cuadre_asiento();
create constraint trigger linea_cuadrada after insert on bnb.lineas_asiento
deferrable initially deferred for each row execute function bnb.tg_cuadre_linea();

-- ---------------------------------------------------------------
-- Permisos y seguridad por filas
-- ---------------------------------------------------------------
grant select, insert, update, delete on all tables in schema bnb to authenticated;
grant all on all tables in schema bnb to service_role;
revoke all on bnb.integraciones from authenticated;

alter table bnb.miembros enable row level security;
alter table bnb.cuentas enable row level security;
alter table bnb.centros_costo enable row level security;
alter table bnb.propiedades enable row level security;
alter table bnb.cuentas_dinero enable row level security;
alter table bnb.terceros enable row level security;
alter table bnb.config_cuentas enable row level security;
alter table bnb.reservas enable row level security;
alter table bnb.periodos enable row level security;
alter table bnb.asientos enable row level security;
alter table bnb.lineas_asiento enable row level security;
alter table bnb.movimientos enable row level security;
alter table bnb.cierres_caja enable row level security;
alter table bnb.integraciones enable row level security;

-- Lectura: cualquier miembro activo
create policy miembros_lectura on bnb.miembros for select to authenticated using ((select bnb.es_miembro()));
create policy cuentas_lectura on bnb.cuentas for select to authenticated using ((select bnb.es_miembro()));
create policy centros_lectura on bnb.centros_costo for select to authenticated using ((select bnb.es_miembro()));
create policy propiedades_lectura on bnb.propiedades for select to authenticated using ((select bnb.es_miembro()));
create policy dinero_lectura on bnb.cuentas_dinero for select to authenticated using ((select bnb.es_miembro()));
create policy terceros_lectura on bnb.terceros for select to authenticated using ((select bnb.es_miembro()));
create policy config_lectura on bnb.config_cuentas for select to authenticated using ((select bnb.es_miembro()));
create policy reservas_lectura on bnb.reservas for select to authenticated using ((select bnb.es_miembro()));
create policy periodos_lectura on bnb.periodos for select to authenticated using ((select bnb.es_miembro()));
create policy asientos_lectura on bnb.asientos for select to authenticated using ((select bnb.es_miembro()));
create policy lineas_lectura on bnb.lineas_asiento for select to authenticated using ((select bnb.es_miembro()));
create policy movimientos_lectura on bnb.movimientos for select to authenticated using ((select bnb.es_miembro()));
create policy cierres_lectura on bnb.cierres_caja for select to authenticated using ((select bnb.es_miembro()));

-- Escritura de catálogos: admin y contador
create policy cuentas_escritura on bnb.cuentas for insert to authenticated
  with check ((select bnb.rol_actual()) in ('admin', 'contador'));
create policy cuentas_edicion on bnb.cuentas for update to authenticated
  using ((select bnb.rol_actual()) in ('admin', 'contador'));
create policy config_edicion on bnb.config_cuentas for update to authenticated
  using ((select bnb.rol_actual()) in ('admin', 'contador'));
create policy centros_escritura on bnb.centros_costo for insert to authenticated
  with check ((select bnb.rol_actual()) in ('admin', 'contador'));
create policy centros_edicion on bnb.centros_costo for update to authenticated
  using ((select bnb.rol_actual()) in ('admin', 'contador'));
create policy dinero_escritura on bnb.cuentas_dinero for insert to authenticated
  with check ((select bnb.rol_actual()) in ('admin', 'contador'));
create policy dinero_edicion on bnb.cuentas_dinero for update to authenticated
  using ((select bnb.rol_actual()) in ('admin', 'contador'));
create policy terceros_escritura on bnb.terceros for insert to authenticated
  with check ((select bnb.rol_actual()) in ('admin', 'contador', 'operador'));
create policy terceros_edicion on bnb.terceros for update to authenticated
  using ((select bnb.rol_actual()) in ('admin', 'contador', 'operador'));

-- Propiedades y reservas manuales: admin
create policy propiedades_escritura on bnb.propiedades for insert to authenticated
  with check ((select bnb.rol_actual()) = 'admin');
create policy propiedades_edicion on bnb.propiedades for update to authenticated
  using ((select bnb.rol_actual()) = 'admin');
create policy reservas_escritura on bnb.reservas for insert to authenticated
  with check ((select bnb.rol_actual()) = 'admin' and beds24_id is null and asiento_id is null);
create policy reservas_edicion on bnb.reservas for update to authenticated
  using ((select bnb.rol_actual()) = 'admin' and beds24_id is null and asiento_id is null)
  with check (beds24_id is null and asiento_id is null);

-- Asientos, líneas, movimientos, cierres y periodos no tienen políticas de escritura:
-- solo se escriben a través de las funciones de la app (security definer).

revoke execute on all functions in schema bnb from public;
grant execute on function bnb.rol_actual() to authenticated;
grant execute on function bnb.es_miembro() to authenticated;
