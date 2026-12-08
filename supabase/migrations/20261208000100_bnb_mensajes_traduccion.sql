-- Traducción de los mensajes del Inbox al español.
-- La hace la función bnb-mensajes (acción "traducir") con OpenAI, una sola vez por mensaje, y queda guardada.

alter table bnb.mensajes
  add column if not exists idioma text,                 -- idioma original detectado (código ISO: en, pt, fr...)
  add column if not exists texto_es text,               -- traducción al español; null si el original ya está en español
  add column if not exists traducido_en timestamptz;    -- cuándo se tradujo; null = falta traducir

comment on column bnb.mensajes.idioma is 'Idioma original del mensaje (ISO 639-1), detectado al traducir.';
comment on column bnb.mensajes.texto_es is 'Traducción al español. Null si el mensaje ya está en español o aún no se ha traducido.';

-- Si el texto de un mensaje cambia al sincronizar, su traducción deja de valer
create or replace function bnb.mensajes_limpiar_traduccion() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.cuerpo is distinct from old.cuerpo then
    new.idioma := null;
    new.texto_es := null;
    new.traducido_en := null;
  end if;
  return new;
end $$;

drop trigger if exists mensajes_limpiar_traduccion on bnb.mensajes;
create trigger mensajes_limpiar_traduccion
  before update of cuerpo on bnb.mensajes
  for each row execute function bnb.mensajes_limpiar_traduccion();

-- La lista del Inbox también trae la vista previa en español del último mensaje
drop function if exists bnb.inbox(boolean);
create function bnb.inbox(p_archivadas boolean default false)
returns table (
  reserva_id uuid, huesped text, propiedad_id uuid, propiedad text, canal text, estado text,
  check_in date, check_out date, ultimo_cuerpo text, ultimo_remitente text, ultimo_en timestamptz,
  no_leidos integer, borrador_pendiente boolean, archivada boolean, destacada boolean, ultimo_cuerpo_es text
)
language sql stable set search_path = '' as $$
  with ult as (
    select distinct on (m.reserva_id) m.reserva_id, m.cuerpo, m.texto_es, m.remitente, m.enviado_en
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
    coalesce(c.destacada, false),
    left(u.texto_es, 160)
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
