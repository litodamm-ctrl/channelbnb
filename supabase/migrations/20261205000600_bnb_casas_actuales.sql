-- BNB Admin: Badillo 2, 3, 4 y Moneda 1 ya no hacen parte de BNB Rentals.
-- No tenían reservas ni movimientos, así que se quitan junto con sus centros de costo.

delete from bnb.propiedades
where nombre in ('Badillo 2', 'Badillo 3', 'Badillo 4', 'Moneda 1')
  and not exists (select 1 from bnb.reservas r where r.propiedad_id = bnb.propiedades.id);

delete from bnb.centros_costo cc
where cc.nombre in ('Badillo 2', 'Badillo 3', 'Badillo 4', 'Moneda 1')
  and not exists (select 1 from bnb.lineas_asiento l where l.centro_costo_id = cc.id)
  and not exists (select 1 from bnb.movimientos m where m.centro_costo_id = cc.id)
  and not exists (select 1 from bnb.propiedades p where p.centro_costo_id = cc.id);
