-- Propertia · Calendario con tarifas por noche, precios dinámicos y categorías del inbox
-- Replica la organización de Hospitable: calendario multi-casa con precio por noche,
-- configuración de precios por casa, y en el inbox destacadas + esperando respuesta.

-- 1. Tarifas por noche (se sincronizan del calendario de Hospitable; mañana, de Beds24)
create table bnb.tarifas (
  propiedad_id    uuid not null references bnb.propiedades (id) on delete cascade,
  fecha           date not null,
  precio          numeric(14,2),
  moneda          text,
  disponible      boolean not null default true,
  motivo          text,              -- RESERVED, BLOCKED u otro motivo cuando no está disponible
  reserva_externa text,              -- id de la reserva en la plataforma, si el día está reservado
  min_noches      integer,
  cerrado_llegada boolean not null default false,
  cerrado_salida  boolean not null default false,
  sincronizado_en timestamptz not null default now(),
  primary key (propiedad_id, fecha)
);

alter table bnb.tarifas enable row level security;
create policy tarifas_lectura on bnb.tarifas for select to authenticated using ((select bnb.es_miembro()));

-- 2. Precios dinámicos por casa. Mientras Hospitable esté conectado manda el precio de Hospitable;
--    esta configuración calcula el precio sugerido y se aplicará al migrar a Beds24.
create table bnb.precios (
  propiedad_id   uuid primary key references bnb.propiedades (id) on delete cascade,
  base           numeric(14,2) not null check (base > 0),
  moneda         text not null default 'USD',
  minimo         numeric(14,2),
  maximo         numeric(14,2),
  fin_semana_pct numeric(5,2) not null default 0,   -- recargo % viernes y sábado
  temporadas     jsonb not null default '[]'::jsonb, -- [{nombre, desde, hasta, pct}] recargo o rebaja %
  ultima_hora    jsonb not null default '{}'::jsonb, -- {dias, pct}: rebaja % si faltan <= dias
  estadia_larga  jsonb not null default '{}'::jsonb, -- {noches, pct}: rebaja % desde esas noches
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid
);

alter table bnb.precios enable row level security;
create policy precios_lectura on bnb.precios for select to authenticated using ((select bnb.es_miembro()));
create policy precios_escritura on bnb.precios for insert to authenticated
  with check ((select bnb.rol_actual()) = 'admin');
create policy precios_edicion on bnb.precios for update to authenticated
  using ((select bnb.rol_actual()) = 'admin') with check ((select bnb.rol_actual()) = 'admin');
create policy precios_borrado on bnb.precios for delete to authenticated
  using ((select bnb.rol_actual()) = 'admin');

-- 3. Inbox: conversaciones destacadas (estrella, como en Hospitable)
alter table bnb.conversaciones add column destacada boolean not null default false;

create function bnb.destacar_conversacion(p_reserva_id uuid, p_destacar boolean)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform bnb.exigir_rol(array['admin', 'contador', 'operador']);
  insert into bnb.conversaciones (reserva_id, destacada) values (p_reserva_id, p_destacar)
  on conflict (reserva_id) do update set destacada = excluded.destacada, actualizado_en = now();
end $$;

revoke execute on function bnb.destacar_conversacion(uuid, boolean) from public, anon;
grant execute on function bnb.destacar_conversacion(uuid, boolean) to authenticated, service_role;

-- 4. inbox() ahora devuelve destacada
drop function bnb.inbox(boolean);
create function bnb.inbox(p_archivadas boolean default false)
returns table (
  reserva_id uuid, huesped text, propiedad_id uuid, propiedad text, canal text, estado text,
  check_in date, check_out date, ultimo_cuerpo text, ultimo_remitente text, ultimo_en timestamptz,
  no_leidos integer, borrador_pendiente boolean, archivada boolean, destacada boolean
)
language sql stable set search_path = '' as $$
  with ult as (
    select distinct on (m.reserva_id) m.reserva_id, m.cuerpo, m.remitente, m.enviado_en
    from bnb.mensajes m
    order by m.reserva_id, m.enviado_en desc
  )
  select r.id, r.huesped, r.propiedad_id, p.nombre, r.canal, r.estado, r.check_in, r.check_out,
    left(u.cuerpo, 160), u.remitente, u.enviado_en,
    (select count(*)::integer from bnb.mensajes m
      where m.reserva_id = r.id and m.remitente = 'huesped'
        and m.enviado_en > coalesce(c.leido_hasta, '-infinity'::timestamptz)),
    exists (select 1 from bnb.borradores b where b.reserva_id = r.id and b.estado = 'pendiente'),
    coalesce(c.archivada, false),
    coalesce(c.destacada, false)
  from ult u
  join bnb.reservas r on r.id = u.reserva_id
  left join bnb.propiedades p on p.id = r.propiedad_id
  left join bnb.conversaciones c on c.reserva_id = r.id
  where coalesce(c.archivada, false) = p_archivadas
  order by u.enviado_en desc
  limit 300
$$;

revoke execute on function bnb.inbox(boolean) from public, anon;
grant execute on function bnb.inbox(boolean) to authenticated, service_role;
