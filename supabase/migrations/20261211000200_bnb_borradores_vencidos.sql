-- Propertia · Borradores del agente que ya quedaron viejos
--
-- Si el anfitrión le contesta al huésped por fuera de la app (Hospitable, Airbnb, Beds24), el borrador
-- pendiente del agente seguía apareciendo en el inbox y se podía enviar una respuesta ya superada.
-- Este disparador lo descarta en cuanto llega un mensaje del anfitrión posterior al borrador.
-- También descarta los que ya están en esa situación.

create or replace function bnb.descartar_borradores_vencidos() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.remitente = 'anfitrion' then
    update bnb.borradores b
       set estado = 'descartado'
     where b.reserva_id = new.reserva_id
       and b.estado = 'pendiente'
       and b.creado_en < new.enviado_en;
  end if;
  return null;
end
$$;
revoke execute on function bnb.descartar_borradores_vencidos() from public, anon, authenticated;

create trigger mensajes_descartan_borradores
  after insert on bnb.mensajes
  for each row execute function bnb.descartar_borradores_vencidos();

update bnb.borradores b
   set estado = 'descartado'
 where b.estado = 'pendiente'
   and exists (
     select 1 from bnb.mensajes m
     where m.reserva_id = b.reserva_id and m.remitente = 'anfitrion' and m.enviado_en > b.creado_en
   );
