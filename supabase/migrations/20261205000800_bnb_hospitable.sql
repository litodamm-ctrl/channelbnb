-- BNB Admin: reservas desde Hospitable mientras llega Beds24.

alter table bnb.propiedades add column hospitable_property_id text unique;

alter table bnb.reservas
  add column hospitable_id text unique,
  add column codigo_plataforma text;

create index on bnb.reservas (codigo_plataforma);

-- Las reservas que vienen de Hospitable tampoco se editan a mano
drop policy reservas_escritura on bnb.reservas;
drop policy reservas_edicion on bnb.reservas;

create policy reservas_escritura on bnb.reservas for insert to authenticated
  with check ((select bnb.rol_actual()) = 'admin' and beds24_id is null and hospitable_id is null and asiento_id is null);
create policy reservas_edicion on bnb.reservas for update to authenticated
  using ((select bnb.rol_actual()) = 'admin' and beds24_id is null and hospitable_id is null and asiento_id is null)
  with check (beds24_id is null and hospitable_id is null and asiento_id is null);
