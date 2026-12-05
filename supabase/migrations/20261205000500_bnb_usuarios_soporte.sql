-- BNB Admin: documento soporte y gestión de usuarios

-- Guarda el número del documento soporte de un gasto (no toca el asiento)
create function bnb.registrar_documento_soporte(p_movimiento_id uuid, p_numero text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform bnb.exigir_rol(array['admin', 'contador', 'operador']);
  if coalesce(trim(p_numero), '') = '' then
    raise exception 'Escribe el número del documento';
  end if;
  update bnb.movimientos m set numero_documento = trim(p_numero)
  where m.id = p_movimiento_id and not m.anulado;
  if not found then
    raise exception 'El movimiento no existe o está anulado';
  end if;
end
$$;

-- Autoriza a un usuario existente de Supabase Auth
create function bnb.agregar_miembro(p_email text, p_nombre text, p_rol text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid;
begin
  perform bnb.exigir_rol(array['admin']);
  if p_rol not in ('admin', 'contador', 'operador') then
    raise exception 'Rol no válido';
  end if;
  select u.id into v_user from auth.users u where lower(u.email) = lower(trim(p_email));
  if v_user is null then
    raise exception 'No hay una cuenta con el correo %. La persona debe crear su cuenta primero.', p_email;
  end if;
  insert into bnb.miembros (user_id, nombre, rol)
  values (v_user, trim(p_nombre), p_rol)
  on conflict (user_id) do update set nombre = excluded.nombre, rol = excluded.rol, activo = true;
  return v_user;
end
$$;

-- Cambia el rol o quita el acceso. No deja la app sin administradores.
create function bnb.cambiar_miembro(p_user_id uuid, p_rol text, p_activo boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform bnb.exigir_rol(array['admin']);
  if p_rol not in ('admin', 'contador', 'operador') then
    raise exception 'Rol no válido';
  end if;
  if (p_rol <> 'admin' or not p_activo) and not exists (
    select 1 from bnb.miembros m
    where m.rol = 'admin' and m.activo and m.user_id <> p_user_id
  ) then
    raise exception 'Debe quedar al menos un administrador activo';
  end if;
  update bnb.miembros m set rol = p_rol, activo = p_activo where m.user_id = p_user_id;
end
$$;

revoke execute on function bnb.registrar_documento_soporte(uuid, text) from public, anon;
revoke execute on function bnb.agregar_miembro(text, text, text) from public, anon;
revoke execute on function bnb.cambiar_miembro(uuid, text, boolean) from public, anon;
grant execute on function bnb.registrar_documento_soporte(uuid, text) to authenticated, service_role;
grant execute on function bnb.agregar_miembro(text, text, text) to authenticated, service_role;
grant execute on function bnb.cambiar_miembro(uuid, text, boolean) to authenticated, service_role;
