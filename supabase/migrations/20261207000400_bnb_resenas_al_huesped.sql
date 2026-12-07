-- Propertia · Reseñas automáticas al huésped, copiadas de Hospitable
-- Hospitable califica a cada huésped de Airbnb con 5 estrellas 3 días después de la salida, con una de las
-- plantillas activas elegida al azar (Review rules). Aquí quedan las mismas reglas para verlas y editarlas.
-- Propertia no las publica: la API pública de Hospitable no tiene cómo reseñar huéspedes y mientras Hospitable
-- esté conectado las sigue publicando Hospitable. Airbnb es el único canal que deja calificar al huésped.

create table bnb.reglas_resena (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(trim(nombre)) between 1 and 120),
  cuerpo text not null check (length(trim(cuerpo)) between 1 and 1000),
  -- Airbnb deja reseñar hasta 14 días después de la salida
  dias integer not null default 3 check (dias between 1 and 13),
  hora time not null default '11:00',
  calificacion smallint not null default 5 check (calificacion between 1 and 5),
  propiedades uuid[],
  activa boolean not null default true,
  orden integer not null default 0,
  origen text unique,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

alter table bnb.reglas_resena enable row level security;
create policy reglas_resena_lectura on bnb.reglas_resena for select to authenticated using ((select bnb.es_miembro()));
create policy reglas_resena_escritura on bnb.reglas_resena for insert to authenticated with check ((select bnb.rol_actual()) = 'admin');
create policy reglas_resena_edicion on bnb.reglas_resena for update to authenticated
  using ((select bnb.rol_actual()) = 'admin') with check ((select bnb.rol_actual()) = 'admin');
create policy reglas_resena_borrado on bnb.reglas_resena for delete to authenticated using ((select bnb.rol_actual()) = 'admin');
revoke all on bnb.reglas_resena from public, anon, authenticated;
grant select, insert, update, delete on bnb.reglas_resena to authenticated;
grant all on bnb.reglas_resena to service_role;

-- Qué reseña le toca a cada reserva de Airbnb y cuándo (hora de Colombia).
-- Como Hospitable, una plantilla al azar entre las activas de la casa; aquí el azar sale del id de la reserva,
-- así la vista previa no cambia cada vez que se abre.
create function bnb.resenas_programadas(p_desde timestamptz, p_hasta timestamptz)
returns table (
  reserva_id uuid, huesped text, propiedad text, check_out date, programado_en timestamptz,
  regla_id uuid, regla text, calificacion smallint, texto text
)
language sql stable set search_path = '' as $$
  with candidatas as (
    select res.id as rid, res.huesped, p.nombre as casa, res.check_out,
      g.id as gid, g.nombre, g.calificacion, g.cuerpo,
      ((res.check_out + g.dias) + g.hora) at time zone 'America/Bogota' as cuando,
      row_number() over (partition by res.id order by g.orden, g.creado_en, g.id) - 1 as n,
      count(*) over (partition by res.id) as total
    from bnb.reservas res
    join bnb.propiedades p on p.id = res.propiedad_id
    join bnb.reglas_resena g on g.activa and (g.propiedades is null or res.propiedad_id = any (g.propiedades))
    where res.estado = 'confirmada'
      and res.canal = 'airbnb'
      and (res.datos_hospitable ->> 'owner_stay') is distinct from 'true'
      and res.check_out between (p_desde at time zone 'America/Bogota')::date - 14
                            and (p_hasta at time zone 'America/Bogota')::date
  )
  select c.rid, c.huesped, c.casa, c.check_out, c.cuando, c.gid, c.nombre, c.calificacion, bnb.redactar(c.cuerpo, c.rid)
  from candidatas c
  where c.n = ((hashtext(c.rid::text)::bigint % c.total) + c.total) % c.total
    and c.cuando between p_desde and p_hasta
  order by c.cuando, c.casa
$$;

revoke execute on function bnb.resenas_programadas(timestamptz, timestamptz) from public, anon;
grant execute on function bnb.resenas_programadas(timestamptz, timestamptz) to authenticated, service_role;

-- Las 7 reglas activas de Hospitable (la regla "Review a guest" está apagada y sin texto: no se copia).
-- %guest_first_name% pasa a {huesped}; %listing_type% no existe en Propertia y queda como "home".
insert into bnb.reglas_resena (nombre, cuerpo, dias, calificacion, propiedades, activa, orden, origen)
values
('Reseña 1', '{huesped} was great and a pleasure to host! We would certainly welcome back such lovely guests anytime. Happy Travels!',
  3, 5, array(select id from bnb.propiedades where nombre in ('Casa 914', 'Casa 915', 'Casa 954', 'Moneda 2')), true, 1, 'hospitable:4481550'),
('Reseña 2', '{huesped} was simply wonderful & we were fortunate to host them. Would definitely recommend them as guests!!',
  3, 5, null, true, 2, 'hospitable:4481552'),
('Reseña 3', 'Thank you very much again {huesped}, for having chosen us for your stay! It was truly a pleasure hosting you. Please visit again.',
  3, 5, null, true, 3, 'hospitable:4481554'),
('Reseña 4', 'I gladly recommend {huesped} to other hosts. My experience was wonderful. Thanks and all the best to you!',
  3, 5, null, true, 4, 'hospitable:4481556'),
('Reseña 5', 'I loved having {huesped} stay with us. They treated our property with respect. Any other host would be lucky to host them!',
  3, 5, null, true, 5, 'hospitable:4481558'),
('Reseña 6', 'I’d be glad to host {huesped} again anytime. {huesped} took great care of my home, left it clean and tidy, and was a pleasure to speak with. Highly recommended!',
  3, 5, null, true, 6, 'hospitable:4481560'),
('Reseña 7', '{huesped} was an amazing guest. Communication was smooth, the place was left in great condition, and the house rules were respected. I hope to host {huesped} again in the future!',
  3, 5, null, true, 7, 'hospitable:4481562')
on conflict (origen) do update set cuerpo = excluded.cuerpo, propiedades = excluded.propiedades, actualizado_en = now();
