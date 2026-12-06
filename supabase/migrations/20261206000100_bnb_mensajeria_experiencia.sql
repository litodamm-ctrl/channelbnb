-- Inbox de huéspedes, agente de IA y experiencia del huésped
-- Los mensajes llegan de Hospitable (por reserva) y se envían por su API. El agente de IA usa la
-- cuenta de OpenAI de la empresa y solo deja borradores: una persona los revisa y los envía.
-- Los mensajes automáticos quedan configurados pero apagados mientras Hospitable los siga enviando.

-- 1. Experiencia: guía por casa, respuestas guardadas, mensajes automáticos
create table bnb.guias (
  propiedad_id uuid primary key references bnb.propiedades(id) on delete cascade,
  direccion text,
  como_llegar text,
  acceso text,
  wifi_red text,
  wifi_clave text,
  hora_check_in text,
  hora_check_out text,
  parqueo text,
  reglas text,
  casa_info text,
  recomendaciones text,
  emergencias text,
  notas_agente text,
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid
);

create table bnb.plantillas (
  id uuid primary key default gen_random_uuid(),
  titulo text not null check (length(trim(titulo)) between 1 and 120),
  cuerpo text not null check (length(trim(cuerpo)) between 1 and 4000),
  categoria text,
  orden integer not null default 0,
  activa boolean not null default true,
  creado_en timestamptz not null default now()
);

create table bnb.automatizaciones (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(trim(nombre)) between 1 and 120),
  momento text not null check (momento in (
    'al_confirmar', 'antes_llegada', 'dia_llegada', 'despues_llegada', 'antes_salida', 'dia_salida', 'despues_salida')),
  dias integer not null default 0 check (dias between 0 and 60),
  hora time not null default '10:00',
  cuerpo text not null check (length(trim(cuerpo)) between 1 and 4000),
  canales text[],
  propiedades uuid[],
  activa boolean not null default false,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

-- 2. Conversaciones
create table bnb.mensajes (
  id uuid primary key default gen_random_uuid(),
  reserva_id uuid not null references bnb.reservas(id) on delete cascade,
  externo_id text not null unique,
  remitente text not null check (remitente in ('huesped', 'anfitrion')),
  origen text,
  autor text,
  cuerpo text not null default '',
  adjuntos jsonb not null default '[]',
  enviado_en timestamptz not null,
  referencia_envio text,
  creado_en timestamptz not null default now()
);
create index mensajes_reserva_idx on bnb.mensajes(reserva_id, enviado_en desc);
create index mensajes_referencia_idx on bnb.mensajes(referencia_envio) where referencia_envio is not null;

create table bnb.conversaciones (
  reserva_id uuid primary key references bnb.reservas(id) on delete cascade,
  leido_hasta timestamptz,
  archivada boolean not null default false,
  ultimo_mensaje_hospitable timestamptz,
  mensajes_sincronizados_en timestamptz,
  actualizado_en timestamptz not null default now()
);

create table bnb.borradores (
  id uuid primary key default gen_random_uuid(),
  reserva_id uuid not null references bnb.reservas(id) on delete cascade,
  texto text not null,
  origen text not null check (origen in ('ia', 'plantilla')),
  modelo text,
  responde_a uuid references bnb.mensajes(id) on delete set null,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'enviado', 'descartado')),
  creado_en timestamptz not null default now(),
  creado_por uuid
);
create index borradores_reserva_idx on bnb.borradores(reserva_id, creado_en desc);

create table bnb.envios (
  id uuid primary key default gen_random_uuid(),
  reserva_id uuid not null references bnb.reservas(id) on delete cascade,
  cuerpo text not null,
  origen text not null check (origen in ('manual', 'ia', 'automatico')),
  automatizacion_id uuid references bnb.automatizaciones(id) on delete set null,
  borrador_id uuid references bnb.borradores(id) on delete set null,
  referencia text,
  enviado_por uuid,
  enviado_en timestamptz not null default now()
);
create index envios_reserva_idx on bnb.envios(reserva_id);
create unique index envios_automatizacion_unica on bnb.envios(automatizacion_id, reserva_id) where automatizacion_id is not null;

-- 3. Reseñas
create table bnb.resenas (
  id uuid primary key default gen_random_uuid(),
  hospitable_id text not null unique,
  propiedad_id uuid references bnb.propiedades(id) on delete set null,
  reserva_id uuid references bnb.reservas(id) on delete set null,
  plataforma text,
  huesped text,
  calificacion numeric(3, 1),
  publica text,
  privada text,
  respuesta text,
  respondida_en timestamptz,
  publicada_en timestamptz,
  puede_responder boolean not null default false,
  borrador text,
  datos jsonb,
  sincronizado_en timestamptz not null default now()
);
create index resenas_fecha_idx on bnb.resenas(publicada_en desc nulls last);

-- 4. Seguridad: los miembros leen; escriben guías y respuestas guardadas; solo admin los automáticos.
-- Mensajes, envíos, borradores y reseñas se escriben desde la función del servidor o con funciones de abajo.
alter table bnb.guias enable row level security;
alter table bnb.plantillas enable row level security;
alter table bnb.automatizaciones enable row level security;
alter table bnb.mensajes enable row level security;
alter table bnb.conversaciones enable row level security;
alter table bnb.borradores enable row level security;
alter table bnb.envios enable row level security;
alter table bnb.resenas enable row level security;

create policy guias_lectura on bnb.guias for select to authenticated using ((select bnb.es_miembro()));
create policy guias_escritura on bnb.guias for insert to authenticated with check ((select bnb.es_miembro()));
create policy guias_edicion on bnb.guias for update to authenticated using ((select bnb.es_miembro())) with check ((select bnb.es_miembro()));
create policy plantillas_lectura on bnb.plantillas for select to authenticated using ((select bnb.es_miembro()));
create policy plantillas_escritura on bnb.plantillas for insert to authenticated with check ((select bnb.es_miembro()));
create policy plantillas_edicion on bnb.plantillas for update to authenticated using ((select bnb.es_miembro())) with check ((select bnb.es_miembro()));
create policy plantillas_borrado on bnb.plantillas for delete to authenticated using ((select bnb.es_miembro()));
create policy automatizaciones_lectura on bnb.automatizaciones for select to authenticated using ((select bnb.es_miembro()));
create policy automatizaciones_escritura on bnb.automatizaciones for insert to authenticated with check ((select bnb.rol_actual()) = 'admin');
create policy automatizaciones_edicion on bnb.automatizaciones for update to authenticated using ((select bnb.rol_actual()) = 'admin') with check ((select bnb.rol_actual()) = 'admin');
create policy automatizaciones_borrado on bnb.automatizaciones for delete to authenticated using ((select bnb.rol_actual()) = 'admin');
create policy mensajes_lectura on bnb.mensajes for select to authenticated using ((select bnb.es_miembro()));
create policy conversaciones_lectura on bnb.conversaciones for select to authenticated using ((select bnb.es_miembro()));
create policy borradores_lectura on bnb.borradores for select to authenticated using ((select bnb.es_miembro()));
create policy envios_lectura on bnb.envios for select to authenticated using ((select bnb.es_miembro()));
create policy resenas_lectura on bnb.resenas for select to authenticated using ((select bnb.es_miembro()));

revoke all on bnb.guias, bnb.plantillas, bnb.automatizaciones, bnb.mensajes, bnb.conversaciones,
  bnb.borradores, bnb.envios, bnb.resenas from public, anon, authenticated;
grant select on bnb.guias, bnb.plantillas, bnb.automatizaciones, bnb.mensajes, bnb.conversaciones,
  bnb.borradores, bnb.envios, bnb.resenas to authenticated;
grant insert, update on bnb.guias to authenticated;
grant insert, update, delete on bnb.plantillas, bnb.automatizaciones to authenticated;
grant all on bnb.guias, bnb.plantillas, bnb.automatizaciones, bnb.mensajes, bnb.conversaciones,
  bnb.borradores, bnb.envios, bnb.resenas to service_role;

-- 5. Parámetros del agente y de los automáticos
insert into bnb.parametros (clave, valor) values
  ('agente', '{"modelo": null, "instrucciones": "", "sugerir_automatico": true}'),
  ('mensajes_automaticos', '{"activos": false}')
on conflict (clave) do nothing;

create function bnb.guardar_parametro(p_clave text, p_valor jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform bnb.exigir_rol(array['admin']);
  if p_clave not in ('agente', 'mensajes_automaticos') then
    raise exception 'Ese parámetro no se cambia desde aquí';
  end if;
  if jsonb_typeof(p_valor) <> 'object' then
    raise exception 'Valor no válido';
  end if;
  insert into bnb.parametros (clave, valor, actualizado_en, actualizado_por)
  values (p_clave, p_valor, now(), auth.uid())
  on conflict (clave) do update set valor = excluded.valor, actualizado_en = now(), actualizado_por = auth.uid();
end $$;

-- 6. Inbox
create function bnb.inbox(p_archivadas boolean default false)
returns table (
  reserva_id uuid, huesped text, propiedad_id uuid, propiedad text, canal text, estado text,
  check_in date, check_out date, ultimo_cuerpo text, ultimo_remitente text, ultimo_en timestamptz,
  no_leidos integer, borrador_pendiente boolean, archivada boolean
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
    coalesce(c.archivada, false)
  from ult u
  join bnb.reservas r on r.id = u.reserva_id
  left join bnb.propiedades p on p.id = r.propiedad_id
  left join bnb.conversaciones c on c.reserva_id = r.id
  where coalesce(c.archivada, false) = p_archivadas
  order by u.enviado_en desc
  limit 300
$$;

create function bnb.marcar_leida(p_reserva_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform bnb.exigir_rol(array['admin', 'contador', 'operador']);
  insert into bnb.conversaciones (reserva_id, leido_hasta) values (p_reserva_id, now())
  on conflict (reserva_id) do update set leido_hasta = now(), actualizado_en = now();
end $$;

create function bnb.archivar_conversacion(p_reserva_id uuid, p_archivar boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform bnb.exigir_rol(array['admin', 'contador', 'operador']);
  insert into bnb.conversaciones (reserva_id, archivada, leido_hasta) values (p_reserva_id, p_archivar, now())
  on conflict (reserva_id) do update set archivada = p_archivar, leido_hasta = now(), actualizado_en = now();
end $$;

create function bnb.descartar_borrador(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform bnb.exigir_rol(array['admin', 'contador', 'operador']);
  update bnb.borradores set estado = 'descartado' where id = p_id and estado = 'pendiente';
end $$;

-- 7. Variables de las plantillas: {huesped}, {nombre_completo}, {casa}, {llegada}, {salida}, {noches},
-- {hora_check_in}, {hora_check_out}, {direccion}, {como_llegar}, {acceso}, {wifi_red}, {wifi_clave},
-- {parqueo}, {codigo}
create function bnb.redactar(p_texto text, p_reserva_id uuid) returns text
language plpgsql stable set search_path = '' as $$
declare
  r record;
  g bnb.guias;
  v text := coalesce(p_texto, '');
begin
  select res.*, p.nombre as casa into r
  from bnb.reservas res left join bnb.propiedades p on p.id = res.propiedad_id
  where res.id = p_reserva_id;
  if not found then
    return v;
  end if;
  select * into g from bnb.guias where propiedad_id = r.propiedad_id;
  v := replace(v, '{huesped}', coalesce(nullif(split_part(coalesce(r.huesped, ''), ' ', 1), ''), 'huésped'));
  v := replace(v, '{nombre_completo}', coalesce(r.huesped, ''));
  v := replace(v, '{casa}', coalesce(r.casa, ''));
  v := replace(v, '{llegada}', to_char(r.check_in, 'DD/MM/YYYY'));
  v := replace(v, '{salida}', to_char(r.check_out, 'DD/MM/YYYY'));
  v := replace(v, '{noches}', (r.check_out - r.check_in)::text);
  v := replace(v, '{codigo}', coalesce(r.codigo_plataforma, ''));
  v := replace(v, '{hora_check_in}', coalesce(g.hora_check_in, ''));
  v := replace(v, '{hora_check_out}', coalesce(g.hora_check_out, ''));
  v := replace(v, '{direccion}', coalesce(g.direccion, ''));
  v := replace(v, '{como_llegar}', coalesce(g.como_llegar, ''));
  v := replace(v, '{acceso}', coalesce(g.acceso, ''));
  v := replace(v, '{wifi_red}', coalesce(g.wifi_red, ''));
  v := replace(v, '{wifi_clave}', coalesce(g.wifi_clave, ''));
  v := replace(v, '{parqueo}', coalesce(g.parqueo, ''));
  return v;
end $$;

-- 8. Cuándo le toca a cada reserva cada mensaje automático (hora de Colombia)
create function bnb.automatizaciones_programadas(p_desde timestamptz, p_hasta timestamptz)
returns table (
  automatizacion_id uuid, automatizacion text, activa boolean, reserva_id uuid, huesped text,
  propiedad text, canal text, programado_en timestamptz, enviado boolean
)
language sql stable set search_path = '' as $$
  with base as (
    select a.id as aid, a.nombre, a.activa, res.id as rid, res.huesped, p.nombre as casa, res.canal,
      case a.momento
        when 'al_confirmar' then coalesce(
          (res.datos_hospitable ->> 'booking_date')::timestamptz,
          (res.datos_beds24 ->> 'bookingTime')::timestamptz,
          res.creado_en) + make_interval(days => a.dias)
        when 'antes_llegada' then ((res.check_in - a.dias) + a.hora) at time zone 'America/Bogota'
        when 'dia_llegada' then (res.check_in + a.hora) at time zone 'America/Bogota'
        when 'despues_llegada' then ((res.check_in + a.dias) + a.hora) at time zone 'America/Bogota'
        when 'antes_salida' then ((res.check_out - a.dias) + a.hora) at time zone 'America/Bogota'
        when 'dia_salida' then (res.check_out + a.hora) at time zone 'America/Bogota'
        when 'despues_salida' then ((res.check_out + a.dias) + a.hora) at time zone 'America/Bogota'
      end as cuando
    from bnb.automatizaciones a
    cross join bnb.reservas res
    join bnb.propiedades p on p.id = res.propiedad_id
    where res.estado = 'confirmada'
      and (a.canales is null or res.canal = any (a.canales))
      and (a.propiedades is null or res.propiedad_id = any (a.propiedades))
  )
  select b.aid, b.nombre, b.activa, b.rid, b.huesped, b.casa, b.canal, b.cuando,
    exists (select 1 from bnb.envios e where e.automatizacion_id = b.aid and e.reserva_id = b.rid)
  from base b
  where b.cuando between p_desde and p_hasta
  order by b.cuando
$$;

revoke execute on function bnb.guardar_parametro(text, jsonb), bnb.inbox(boolean), bnb.marcar_leida(uuid),
  bnb.archivar_conversacion(uuid, boolean), bnb.descartar_borrador(uuid), bnb.redactar(text, uuid),
  bnb.automatizaciones_programadas(timestamptz, timestamptz) from public, anon;
grant execute on function bnb.guardar_parametro(text, jsonb), bnb.inbox(boolean), bnb.marcar_leida(uuid),
  bnb.archivar_conversacion(uuid, boolean), bnb.descartar_borrador(uuid), bnb.redactar(text, uuid),
  bnb.automatizaciones_programadas(timestamptz, timestamptz) to authenticated, service_role;

-- 9. Respuestas guardadas y automáticos de ejemplo (los automáticos quedan apagados)
insert into bnb.plantillas (titulo, cuerpo, categoria, orden) values
  ('Bienvenida', 'Hola {huesped}, ¡gracias por reservar {casa}! Te esperamos el {llegada}. Unos días antes te enviamos las instrucciones de llegada. Cualquier pregunta, aquí estamos.', 'Reserva', 1),
  ('Wifi', 'Hola {huesped}, la red de wifi es {wifi_red} y la clave es {wifi_clave}.', 'Durante la estadía', 2),
  ('Horarios de llegada y salida', 'Hola {huesped}, la entrada es desde las {hora_check_in} y la salida hasta las {hora_check_out}. Si necesitas otro horario, cuéntanos y revisamos disponibilidad.', 'Reserva', 3),
  ('Cómo llegar', 'Hola {huesped}, la dirección es {direccion}. {como_llegar}', 'Llegada', 4);

insert into bnb.automatizaciones (nombre, momento, dias, hora, cuerpo, activa) values
  ('Confirmación de la reserva', 'al_confirmar', 0, '10:00',
   'Hola {huesped}, ¡gracias por reservar {casa}! Te esperamos el {llegada}. Unos días antes te enviamos las instrucciones de llegada.', false),
  ('Instrucciones de llegada', 'antes_llegada', 2, '10:00',
   'Hola {huesped}, ¡ya casi llegas a {casa}! Dirección: {direccion}. {como_llegar} Entrada desde las {hora_check_in}. Acceso: {acceso} Wifi: {wifi_red} / {wifi_clave}.', false),
  ('Recordatorio de salida', 'antes_salida', 1, '18:00',
   'Hola {huesped}, esperamos que estés disfrutando {casa}. Te recordamos que mañana la salida es hasta las {hora_check_out}. ¡Buen viaje!', false),
  ('Gracias y reseña', 'despues_salida', 1, '11:00',
   'Hola {huesped}, gracias por quedarte en {casa}. Si disfrutaste tu estadía, nos ayudaría mucho una reseña. ¡Esperamos verte pronto en Cartagena!', false);
