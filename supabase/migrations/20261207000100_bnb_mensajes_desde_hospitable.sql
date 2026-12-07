-- Propertia · Reglas de mensajería copiadas de Hospitable
-- Los mensajes automáticos y las respuestas guardadas que BNB Rentals usa en Hospitable,
-- con las variables de Hospitable convertidas a las de Propertia. Los automáticos quedan apagados:
-- mientras Hospitable esté conectado, los sigue enviando Hospitable.

alter table bnb.automatizaciones add column cuerpo_es text;
alter table bnb.automatizaciones add column origen text unique;
alter table bnb.plantillas add column origen text unique;

-- Ejemplos iniciales que las reglas reales reemplazan (solo si nadie los editó)
delete from bnb.automatizaciones
where origen is null and activa = false
  and nombre in ('Confirmación de la reserva', 'Instrucciones de llegada', 'Recordatorio de salida', 'Gracias y reseña')
  and actualizado_en <= creado_en + interval '1 minute';

-- Variables nuevas: {huespedes}, {plataforma} y {total}
create or replace function bnb.redactar(p_texto text, p_reserva_id uuid)
returns text
language plpgsql stable set search_path = '' as $$
declare
  r record;
  g bnb.guias;
  v text := coalesce(p_texto, '');
begin
  select res.*, p.nombre as casa into r
  from bnb.reservas res left join bnb.propiedades p on p.id = res.propiedad_id
  where res.id = p_reserva_id;
  if not found then
    return v;
  end if;
  select * into g from bnb.guias where propiedad_id = r.propiedad_id;
  v := replace(v, '{huesped}', coalesce(nullif(split_part(coalesce(r.huesped, ''), ' ', 1), ''), 'huésped'));
  v := replace(v, '{nombre_completo}', coalesce(r.huesped, ''));
  v := replace(v, '{casa}', coalesce(r.casa, ''));
  v := replace(v, '{llegada}', to_char(r.check_in, 'DD/MM/YYYY'));
  v := replace(v, '{salida}', to_char(r.check_out, 'DD/MM/YYYY'));
  v := replace(v, '{noches}', (r.check_out - r.check_in)::text);
  v := replace(v, '{huespedes}', coalesce((coalesce(r.adultos, 0) + coalesce(r.ninos, 0))::text, ''));
  v := replace(v, '{plataforma}', case r.canal when 'airbnb' then 'Airbnb' when 'booking' then 'Booking.com'
                                    when 'vrbo' then 'Vrbo' else 'BNB Rentals' end);
  v := replace(v, '{total}', case when r.total > 0 then r.moneda || ' ' || to_char(r.total, 'FM999G999G990D00') else '' end);
  v := replace(v, '{codigo}', coalesce(r.codigo_plataforma, ''));
  v := replace(v, '{hora_check_in}', coalesce(g.hora_check_in, ''));
  v := replace(v, '{hora_check_out}', coalesce(g.hora_check_out, ''));
  v := replace(v, '{direccion}', coalesce(g.direccion, ''));
  v := replace(v, '{como_llegar}', coalesce(g.como_llegar, ''));
  v := replace(v, '{acceso}', coalesce(g.acceso, ''));
  v := replace(v, '{wifi_red}', coalesce(g.wifi_red, ''));
  v := replace(v, '{wifi_clave}', coalesce(g.wifi_clave, ''));
  v := replace(v, '{parqueo}', coalesce(g.parqueo, ''));
  return v;
end $$;

-- Instrucciones de llegada: el mismo texto por casa, cambian el ama de llaves y la dirección
with plantilla(en, es) as (values ('Hi {huesped},

It would be my pleasure to welcome you on {llegada} for your trip in Cartagena.

Could you please let me know as early as possible at what time you plan on arriving?
You are welcome to check-in from {hora_check_in}, any other check-in time would have to be mutually agreed in advance as the house may be occupied at that time.

If you have questions about checkin, you can contact our housekeeper [[AMA]]

Wifi is {wifi_red} and the password is {wifi_clave}

Here are some directions that may help you reach the flat:

[[DIR]]

I hope that you will have an enjoyable stay at our house!

Best regards,

David', 'Hola {huesped},

Será un placer darle la bienvenida el {llegada} para su viaje en Cartagena.

¿Podría decirme lo antes posible a qué hora planea llegar?
Le invitamos a realizar el check-in desde {hora_check_in}, cualquier otro horario de check-in deberá acordarse mutuamente con anticipación, ya que la casa puede estar ocupada en ese momento.

Si tiene preguntas sobre el check-in, puede comunicarse con nuestro ama de llaves [[AMA]]

[[WEB]]Wifi es {wifi_red} y la contraseña es {wifi_clave}

Aquí hay algunas direcciones que pueden ayudarlo a llegar al apartamento:

[[DIR]]

¡Espero que disfrute de su estadía en nuestra casa!

Saludos,

David')),
reglas(origen, nombre, dias, ama_en, ama_es, dir_en, dir_es, web, casas) as (values

('hospitable:4481530', 'Instrucciones de llegada Moneda 2 (Maikelis)', 7, 'Maikelis  whatsapp +57 301 3030042', 'Maikelis  whatsapp +57 301 3030042', '{direccion}', '{direccion}', true, array(select id from bnb.propiedades where nombre in ('Moneda 2'))),
('hospitable:17426916', 'Instrucciones de llegada Moneda Apto (Maikelis)', 7, 'Maikelis  whatsapp +57 301 3030042', 'Maikelis  whatsapp +57 301 3030042', 'centro Calle de La Moneda N 7 12 Apto 3', 'Centro Calle de La Moneda N 7 12 Apto 3', true, array(select id from bnb.propiedades where nombre in ('Moneda Apto'))),
('hospitable:4762392', 'Instrucciones de llegada Casa 914 (Sugey)', 5, 'Sugey  whatsapp +57 305 3890036', 'Sugey  whatsapp +57 305 3890036', '{direccion}', '{direccion}', false, array(select id from bnb.propiedades where nombre in ('Casa 914'))),
('hospitable:17385272', 'Instrucciones de llegada Casa 915 (Sugey)', 5, 'Sugey  whatsapp +57 305 3890036', 'Sugey  whatsapp +57 305 3890036', 'Centro calle quero n 915', 'Centro calle quero n 915', false, array(select id from bnb.propiedades where nombre in ('Casa 915'))),
('hospitable:15999602', 'Instrucciones de llegada Casa 954 (Sugey)', 5, 'Sugey  whatsapp +57 305 3890036', 'Sugey  whatsapp +57 305 3890036', 'Calle quero 954 antes del restaurante la mulata', 'Calle quero 954 antes del restaurante la mulata', false, array(select id from bnb.propiedades where nombre in ('Casa 914', 'Casa 915', 'Casa 954'))),
('hospitable:5035606', 'Instrucciones de llegada Moneda 3 y 4 (Alejandrina)', 5, 'Alejandrina whatsapp +57 321 7587664', 'Alejandrina whatsapp +57 324 2927422', '{direccion}', '{direccion}', false, array(select id from bnb.propiedades where nombre in ('Moneda 4', 'Moneda 3'))),
('hospitable:5035598', 'Instrucciones de llegada (Sayury, sin casas asignadas)', 5, 'Sayury whatsapp +57 324 3289691', 'Sayury al whatsapp +57 324 3289691', '{direccion}', '{direccion}', false, '{}'::uuid[])
)
insert into bnb.automatizaciones (nombre, momento, dias, hora, cuerpo, cuerpo_es, canales, propiedades, activa, origen)
select r.nombre, 'antes_llegada', r.dias, '10:00',
  replace(replace(p.en, '[[AMA]]', r.ama_en), '[[DIR]]', r.dir_en),
  replace(replace(replace(p.es, '[[AMA]]', r.ama_es), '[[DIR]]', r.dir_es), '[[WEB]]', case when r.web then E'Nuestra pagina web es bnbrentalcartagena.com\n\n' else '' end),
  null, r.casas, false, r.origen
from reglas r cross join plantilla p
on conflict (origen) do update set cuerpo = excluded.cuerpo, cuerpo_es = excluded.cuerpo_es, propiedades = excluded.propiedades, actualizado_en = now();

insert into bnb.automatizaciones (nombre, momento, dias, hora, cuerpo, cuerpo_es, propiedades, activa, origen)
select n, m, d, h::time, c, ce, p::uuid[], false, o from (values
('Nueva reserva', 'al_confirmar', 0, '10:00', 'Hello {huesped}, and thanks for your reservation!

I wanted to confirm, right away, your reservation at our house starting on {llegada} for {noches} nights with {huespedes} guests.

If you need any additional information, please do not hesitate to ask, it would be my pleasure to answer any questions you may have!

We manage our own agency we can help you with tours, boat rentals, transportation and events our number is +57 301 6326364 or Bnbrentalsctg.com

Our corporate cell phone is +57 300 4037576

Remember to present your passport and that of your friends with the housekeeper at check-in.

In any case, I will contact you a few days before your arrival to make sure that everything is okay on your side, and give you some additional instructions for a smooth check-in.

I look forward to hosting you!

Best regards,

David', 'Hola {huesped}, y gracias por tu reserva.

Quería confirmar, de inmediato, su reserva en nuestro casa a partir del {llegada} para {noches} noches con {huespedes} huéspedes.

Si necesita información adicional, no dude en preguntar, ¡será un placer responder cualquier pregunta que pueda tener!

Manejamos nuestra propia agencia te podemos ayudar con tours, alquiler de botes, transporte y eventos nuestro numero es +57 301 6326364 o bnbrentalcartagena.com

Nuestro telefono corporativo es +57 300 4037576

Recuerda en el checkin presentar tu pasaporte y el de tus amigos con el ama de llaves.

En cualquier caso, me pondré en contacto contigo unos días antes de tu llegada para asegurarme de que todo está bien por tu parte y darte algunas instrucciones adicionales para un check-in sin problemas.

¡Espero recibirte!

Saludos,

David', null, 'hospitable:4481544'),
('Servicios BNB Experiences (15 días antes)', 'antes_llegada', 15, '10:00', 'Hello {huesped}

If you need any additional information, please do not hesitate to ask, it would be my pleasure to answer any questions you may have!

We manage our own agency, we can help you in tours, guard, boat rentals, chef, transportation and events this is our number +57 301 6326364 and our website is bnbrentalcartagena.com. Valentina will contact you by whatsapp to give you more information about all the plans you can do in your stay in Cartagena.

Our corporate cell phone is https://w.app/ead06s', 'Hola {huesped}

Si necesitas información adicional, no dudes en preguntar, ¡será un placer responder cualquier pregunta que puedas tener!

Manejamos nuestra propia agencia, te podemos ayudar en tours, guardia, alquiler de embarcaciones, chef, transporte y eventos este es nuestro numero +57 301 6326364 y nuestra web es bnbrentalcartagena.com. Te contactara por whatsapp Valentina para brindarte mayor informacion sobre todo los planes que puedas hacer en tu estadia en Cartagena.

Nuestro celular corporativo es https://w.app/ead06s', null, 'hospitable:7614746'),
('Servicios BNB Experiences (3 días antes)', 'antes_llegada', 3, '10:00', 'Hello {huesped}

Remember if you need tours, boats or service chef, please do not hesitate to ask, it would be my pleasure to answer any questions you may have!

We manage our own agency, we can help you in tours, guard, boat rentals, chef, transportation and events this is our number +57 301 6326364 and our website is bnbrentalcartagena.com. Valentina will contact you by whatsapp to give you more information about all the plans you can do in your stay in Cartagena.

Our corporate cell phone is https://w.app/ead06s', 'Hola {huesped}

Recuerde que si necesita tours, barcos o servicio de chef, no dude en preguntar. ¡Será un placer responder cualquier pregunta que tenga!

Administramos nuestra propia agencia y podemos ayudarle con tours, guardias, alquiler de barcos, chef, transporte y eventos. Nuestro número es +57 301 6326364 y nuestro sitio web es bnbrentalcartagena.com. Valentina se comunicará con usted por WhatsApp para brindarle más información sobre todos los planes que puede hacer durante su estadía en Cartagena.

Nuestro teléfono corporativo es https://w.app/ead06s', null, 'hospitable:12198038'),
('Primera mañana', 'despues_llegada', 1, '09:00', 'Hi {huesped}, 

We hope that you have settled in alright and that you are enjoying your stay. Please let me know if there is anything you need or if we can assist you in any way!

If you have questions about the cleaning you can contact our housekeeper at whatsapp https://wa.link/vzq7xr

All the best and enjoy your stay!

David', 'Hola {huesped},

Esperamos que se haya instalado bien y que esté disfrutando de su estadía. ¡Déjame saber si hay algo que necesites o si podemos ayudarte de alguna manera!

Si tiene preguntas sobre la limpieza, puede comunicarse con nuestra ama de llaves al whatsapp https://wa.link/vzq7xr

¡Todo lo mejor y disfruta de tu estancia!

David', null, 'hospitable:4481536'),
('Instrucciones de salida', 'antes_salida', 1, '17:00', 'Hi {huesped},

I hope that you are having an excellent stay so far at our airbnb!
I would like to remind you that check-out is tomorrow at 11 am , unless explicitly agreed otherwise.

Let me know if you have any questions!

Safe travels!

David', 'Hola {huesped},

¡Espero que estés teniendo una excelente estadía hasta ahora en nuestro airbnb!
Me gustaría recordarle que el check-out es mañana a las 11 a.m., a menos que se acuerde explícitamente lo contrario.

¡Hazme saber si tienes alguna pregunta!

¡Viajes seguros!

David', null, 'hospitable:4481532'),
('Solicitud de reseña', 'despues_salida', 3, '10:00', 'Hi {huesped}, 

It was a pleasure hosting you in Cartagena. We will certainly be leaving you a great review for your stay and I hope you have more great trips with {plataforma}.

How do reviews work on ArbnB?
5 stars – Everything was as expected: cleanliness, good communication, and prompt attention to every detail.
4 stars – Something wasn''t working properly or didn''t quite meet your expectations.
3 stars or less – The experience was disappointing, and there are several areas where improvements could be made.

We appreciate any recommendation for us and the best rating you can give us 🌟🌟🌟🌟🌟.

Best regards, 

David', 'Hola {huesped},

Ha sido un placer hospedarle en Cartagena. Sin duda, le dejaremos una excelente reseña de su estadía y espero que tenga más viajes excelentes con {plataforma}.

¿Cómo funcionan las reseñas en arbnb?

5 estrellas – Todo fue como esperabas: limpieza, buena comunicación y atención rápida a cualquier detalle.
4 estrellas – Algo no funcionaba bien o no cumplió del todo con tus expectativas.
3 estrellas o menos – La experiencia fue decepcionante y hay varios puntos por mejorar.

Agradecemos cualquier recomendación para nosotros y la mejor calificación que nos puedan dar 🌟🌟🌟🌟🌟.

Saludos,

David', null, 'hospitable:4481548')
) v(n, m, d, h, c, ce, p, o)
on conflict (origen) do update set cuerpo = excluded.cuerpo, cuerpo_es = excluded.cuerpo_es, actualizado_en = now();

insert into bnb.plantillas (titulo, cuerpo, categoria, orden, activa, origen)
select t, c, cat, o, true, ori from (values
('Nueva consulta (inglés)', 'Hello {huesped}!

Thanks a lot for your interest in our airbnb for your trip in Cartagena!

We accept guests and their visits.

Although the property is still available at this time, I may have received requests for those dates. I would advise you to book quickly.

If you need any additional information, please do not hesitate to ask, it would be my pleasure to answer any questions you may have!

I look forward to hosting you!

Best regards,

David', 'Consultas y solicitudes', 101, 'hospitable:4481538:en'),
('Nueva consulta (español)', '¡Hola {huesped}!

¡Muchas gracias por tu interés en nuestro airbnb para tu viaje en Cartagena!

Aceptamos huéspedes y sus visitas.

Aunque la propiedad todavía está disponible en este momento, es posible que haya recibido solicitudes para esas fechas. Te aconsejo que reserves rápido.

Si necesita información adicional, no dude en preguntar, ¡será un placer responder cualquier pregunta que pueda tener!

¡Espero recibirte!

Saludos,

David', 'Consultas y solicitudes', 102, 'hospitable:4481538:es'),
('Preaprobación (inglés)', 'Hello {huesped},

I wanted to confirm that you have been pre-approved to book the house. According to {plataforma}, you will have 24 hours to book, after which the approval will expire.

The pre-approval would concern a reservation from {llegada}, with {huespedes} guests for {noches} nights.

If you need any additional information, please do not hesitate to ask, it would be my pleasure to answer any questions you may have!

Best regards,

David', 'Consultas y solicitudes', 103, 'hospitable:4481540:en'),
('Preaprobación (español)', 'Hola {huesped},

Quería confirmar que ha sido preaprobado para reservar la casa. Según {plataforma}, tendrá 24 horas para reservar, después de lo cual caducará la aprobación.

La aprobación previa se referiría a una reserva de {llegada}, con {huespedes} huéspedes para {noches} noches.

Si necesita información adicional, no dude en preguntar, ¡será un placer responder cualquier pregunta que pueda tener!

Saludos,

David', 'Consultas y solicitudes', 104, 'hospitable:4481540:es'),
('Solicitud de reserva recibida (inglés)', 'Hello {huesped}, and thanks for your interest in our airbnb!

I wanted to confirm right away that I have received your request to book my house from {llegada}, with {huespedes} guests for {noches} nights. The total price would be {total}.

I will review your request and will come up with an answer as soon as possible so that you can prepare your trip accordingly.

If you need any additional information, please do not hesitate to ask, it would be my pleasure to answer any questions you may have!

Best regards,

David', 'Consultas y solicitudes', 105, 'hospitable:4481542:en'),
('Solicitud de reserva recibida (español)', 'Hola {huesped}, y gracias por tu interés en nuestro airbnb.

Quería confirmar de inmediato que he recibido su solicitud para reservar mi casa de {llegada}, con {huespedes} huéspedes para {noches} noches. El precio total sería {total}.

Revisaré su solicitud y le daré una respuesta lo antes posible para que pueda preparar su viaje en consecuencia.

Si necesita información adicional, no dude en preguntar, ¡será un placer responder cualquier pregunta que pueda tener!

Saludos,

David', 'Consultas y solicitudes', 106, 'hospitable:4481542:es'),
('Entrada temprana (inglés)', 'Hello {huesped}, you can check in at 2 or leave your luggage with the housekeeper after 9 am.

Let me know if that''s okay

David', 'Preguntas frecuentes', 107, 'hospitable:10406512:en'),
('Entrada temprana (español)', 'Hola {huesped}, puedes hacer el check-in a las 2 o dejar tu equipaje con la camarera despues de las 9 am.

Avísame si te parece bien.

David', 'Preguntas frecuentes', 108, 'hospitable:10406512:es'),
('Salida tarde (inglés)', 'Hello {huesped}, you can check out at 12 and leave your luggage with the housekeeper at any time you need.

Let me know if that''s okay

David', 'Preguntas frecuentes', 109, 'hospitable:9204218:en'),
('Salida tarde (español)', 'Hola {huesped}, puedes hacer el check out a las 12 y dejar tu equipaje con la camarera y retirarlo en cualquier momento que lo necesites.

Avísame si te parece bien.

David', 'Preguntas frecuentes', 110, 'hospitable:9204218:es'),
('Wifi (inglés)', 'hello  {huesped} 

Wifi: {wifi_red}
Password: {wifi_clave}

if you have any additional questions, please let me know.

David', 'Preguntas frecuentes', 111, 'hospitable:10406220:en'),
('Wifi (español)', 'Hola {huesped} 

Red: {wifi_red}
Contraseña: {wifi_clave}

Si tienes alguna pregunta adicional, házmelo saber.

David', 'Preguntas frecuentes', 112, 'hospitable:10406220:es')
) v(t, c, cat, o, ori)
on conflict (origen) do update set cuerpo = excluded.cuerpo, titulo = excluded.titulo, categoria = excluded.categoria;
