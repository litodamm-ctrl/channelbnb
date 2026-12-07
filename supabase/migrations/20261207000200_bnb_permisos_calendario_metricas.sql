-- Propertia · Permisos que faltaban
-- bnb.tarifas y bnb.precios se crearon sin GRANT: la app recibía "permission denied for table tarifas".
-- bnb.metricas_periodo corre con los permisos de quien llama y usa bnb.exigir_rol, que los usuarios no podían ejecutar.
-- exigir_rol solo comprueba el rol de quien llama, así que ejecutarla no expone nada.

grant select on bnb.tarifas to authenticated;
grant all on bnb.tarifas to service_role;

grant select, insert, update, delete on bnb.precios to authenticated;
grant all on bnb.precios to service_role;

grant execute on function bnb.exigir_rol(text[]) to authenticated;
