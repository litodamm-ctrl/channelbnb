-- pg_net permite llamar funciones (por ejemplo bnb-usuarios o una sincronización programada) desde la base de datos.
-- El primer administrador se creó con la acción "inicial" de bnb-usuarios usando un secreto de un solo uso
-- guardado en bnb.integraciones, que la función borra al usarlo.
create extension if not exists pg_net;
