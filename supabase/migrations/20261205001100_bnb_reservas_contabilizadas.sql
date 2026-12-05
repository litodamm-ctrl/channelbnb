-- Una reserva ya contabilizada conserva los datos de su asiento.
-- Si Hospitable o Beds24 cambian después el precio, la fecha o la casa, el cambio
-- queda en datos_hospitable / datos_beds24, pero no desalinea la reserva de su asiento.
-- El estado sí se actualiza, para que una cancelación genere su reversa.
create function bnb.tg_reserva_contabilizada() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.asiento_id is not null then
    new.total := old.total;
    new.comision := old.comision;
    new.moneda := old.moneda;
    new.check_in := old.check_in;
    new.propiedad_id := old.propiedad_id;
  end if;
  return new;
end $$;

create trigger reservas_contabilizadas before update on bnb.reservas
  for each row execute function bnb.tg_reserva_contabilizada();

revoke execute on function bnb.tg_reserva_contabilizada() from public, anon, authenticated;
