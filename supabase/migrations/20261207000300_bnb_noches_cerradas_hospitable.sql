-- Noches que Propertia cerró en Hospitable (y por lo tanto en Airbnb y Booking) para una reserva o bloqueo registrado a mano.
-- Sirve para volver a abrir exactamente esas noches si la reserva se elimina o cambia de fechas, sin tocar bloqueos hechos en Hospitable.
alter table bnb.reservas
  add column if not exists noches_cerradas_hospitable date[] not null default '{}';

comment on column bnb.reservas.noches_cerradas_hospitable is
  'Noches que Propertia cerró en Hospitable para esta reserva manual. Las escribe la función bnb-hospitable-sync (acción bloqueo_hospitable).';
