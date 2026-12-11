# Plan: pasar Propertia de Hospitable a Beds24

Objetivo (David, 11 dic 2026): dejar de depender de Hospitable y quedarse con lo mejor de Hospitable dentro de Propertia:
precios dinámicos, experiencia del huésped, reseñas, inbox y manejo de reservas. Beds24 pasa a ser el channel manager
(la conexión con Airbnb, Booking.com y los demás canales) y Propertia la herramienta de trabajo.

Nada de este plan corta Hospitable por sí solo. El interruptor es `bnb.parametros` → `canal.proveedor`:
mientras diga `hospitable`, todo sigue como hoy.

## Qué hace hoy Hospitable y quién lo hará

| Pieza | Hoy (Hospitable) | Beds24 por API | Lo construye Propertia |
|---|---|---|---|
| Casas y reservas | `bnb-hospitable-sync` | Sí: `GET /properties`, `GET /bookings` (ya hecho en `bnb-beds24-sync`) | Nada nuevo |
| Calendario, cierres manuales | `PUT /calendar` de Hospitable | Sí: `GET/POST /inventory/rooms/calendar` | Acción `ajustar_calendario`; falta conectar el formulario de bloqueo manual |
| Precios dinámicos | Algoritmo de Hospitable | Solo recibe precios (`price1` por noche) | Sí: `bnb.precio_sugerido` + calibración + publicación diaria |
| Noches sueltas (bajar estadía mínima) | `bnb-huecos` vía Hospitable | Sí: `minStay` en el mismo calendario | Cambiar el escritor de `bnb-huecos` (etapa 3) |
| Inbox (leer y enviar) | Mensajes de Hospitable | Sí: `GET/POST /bookings/messages` (solo reservas de canal) | Lectura en `bnb-beds24-sync`, envío en `bnb-mensajes` |
| Mensajes automáticos | Reglas de Hospitable (encendidas allá) | No los manda Beds24 | Ya existen en Propertia (13 reglas copiadas, apagadas); ahora eligen español o inglés |
| Agente IA y traducción | Propertia | No aplica | Ya existe |
| Guías | Importadas de Hospitable | No | Ya viven en Propertia |
| Reseñas de huéspedes (leer, responder) | Hospitable | Lectura: `GET /channels/airbnb/reviews` (beta) y `/channels/booking/reviews`. Responder por API no está documentado | Leer sí; responder probablemente en Airbnb directo |
| Reseñar al huésped | Hospitable lo hace solo | No por API | Recordatorio en Propertia y se publica en Airbnb a mano |

## Etapas

**1. Modo sombra (este cambio, no toca a los huéspedes)**
- Migración `20261211000100`: parámetro `canal`, historial diario de tarifas, reglas nuevas de precio, `precio_sugerido`,
  `comparar_precios`, `calibrar_precios`, registro de publicaciones y dos tareas programadas.
- Migración `20261211000200`: descarta los borradores del agente que quedaron viejos porque el anfitrión ya respondió
  por fuera (hoy hay 16 de 32 en esa situación).
- `bnb-beds24-sync`: calendario, mensajes, publicación de precios (por defecto solo prueba), ajuste de calendario y `cron`.
- `bnb-mensajes`: envía por Beds24 cuando el proveedor es Beds24; los automáticos usan la versión en español cuando corresponde.
- Calendario > Precios: botón "Copiar curva de Hospitable" y la tabla compara con el sugerido que calcula la base.

Para probar: aplicar migraciones, desplegar las dos funciones, calibrar cada casa y mirar la diferencia por noche
durante unas semanas. El historial de tarifas sirve para afinar el descuento por anticipación.

**2. Conectar Beds24 en paralelo**
- En Beds24: crear la cuenta, las 7 casas y conectar Airbnb (y Booking si aplica). Hospitable sigue conectado mientras tanto,
  así que en esta etapa Beds24 no debe publicar precios ni disponibilidad a los canales.
- En Propertia: Configuración > Beds24 con el código de invitación (permisos de lectura y escritura de bookings,
  bookings-personal, inventory y properties), asignar cada casa a su habitación.
- Confirmar con la cuenta real los campos marcados `VERIFICAR` en el código (forma del calendario, `source` de mensajes,
  id del mensaje enviado, cierre con `numAvail`).

**3. Cambio de proveedor**
- Desconectar los canales en Hospitable y conectarlos en Beds24 el mismo día.
- `canal.proveedor = "beds24"`; desde ese momento Beds24 llena tarifas y mensajes y el inbox envía por Beds24.
- Encender `mensajes_automaticos.activos` y apagar las reglas en Hospitable (si no, llegan dobles).
- Pasar `bnb-huecos` y el bloqueo manual a `ajustar_calendario`.
- Cuando la comparación se vea bien: `canal.publicar_precios = true`.

**4. Cerrar Hospitable**
- Reseñas: leer de Beds24, responder desde Airbnb; quitar `bnb-hospitable-sync` del cron; cancelar la suscripción.

## Riesgos

- Doble publicación si Hospitable y Beds24 quedan conectados a la vez al mismo anuncio de Airbnb.
- Límite de Beds24: 100 créditos cada 5 minutos por cuenta. El cron lee mensajes cada 10 minutos y el calendario cada hora;
  los precios salen en un solo envío diario por casa.
- Precios: la calibración reproduce la curva actual con una diferencia típica de pocos puntos, pero no tiene los datos de
  mercado de Hospitable. El ajuste por ocupación lo reemplaza en parte; por eso la etapa 1 deja semanas de comparación antes de publicar.
