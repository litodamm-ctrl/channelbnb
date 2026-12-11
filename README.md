# Propertia

Sistema de gestión de propiedades utilizado por BNB Rentals (Cartagena) para reservas, caja, ingresos y gastos, y estados financieros.

- **Frontend:** React 19 + Vite + Tailwind 4 (`src/`)
- **Base de datos:** Supabase, proyecto *Bahia Padel Project* (`tvdppgtvqzbahsmjuaej`), esquema propio `bnb` separado de las tablas de Bahía Pádel
- **Reservas:** Edge Functions `bnb-hospitable-sync` (Hospitable, mientras se usa) y `bnb-beds24-sync` (Beds24, cuando se migre)
- **Mensajes, agente de IA y reseñas:** Edge Function `bnb-mensajes` (Hospitable para los mensajes y reseñas, OpenAI para los borradores)
- **Usuarios:** Edge Function `bnb-usuarios`, que crea la cuenta y devuelve un enlace de activación de un solo uso
- **Publicación:** Netlify (sitio `channelbnb`), despliegue automático desde `main`

## Puesta en marcha

1. **Exponer el esquema `bnb`.** Supabase → Project Settings → Data API → Exposed schemas → agregar `bnb`. Sin esto la app responde "La base de datos todavía no expone el esquema bnb".
2. **Usuarios.** El primer administrador (casa915ctg@gmail.com) ya existe. Los demás se invitan desde Configuración → Usuarios: la app crea la cuenta y entrega un enlace `/activar?token=…` para compartir por WhatsApp. El enlace sirve una vez y vence; si vence, se invita de nuevo.
3. **Correr la app local:** `npm install` y `npm run dev`. Las variables están en `.env` (URL y clave publicable de Supabase).
4. **Publicar en Netlify:** conectar el repositorio; `netlify.toml` ya define el build y la redirección de rutas. Agregar en Netlify las mismas dos variables de `.env`.
5. **Conectar Hospitable:** en Hospitable, Apps → API access → crear un token de acceso con permiso Read y Write (Write hace falta para responder mensajes y reseñas desde el inbox). Pegarlo en Configuración → Hospitable y sincronizar. Las casas se asignan solas cuando el nombre coincide; las demás se asignan a mano. Los montos llegan en centavos y se convierten a pesos: compara las primeras reservas con Hospitable antes de contabilizarlas.
6. **Conectar Beds24 (cuando exista la cuenta):** antes, volver a desplegar `bnb-beds24-sync` desde este repositorio (incluye la deduplicación con Hospitable por código de plataforma). en Beds24, Settings → Apps & Integrations → API → crear un código de invitación con lectura de reservas (incluidos datos personales y financieros) y propiedades. Pegarlo en Configuración → Beds24, sincronizar y asignar cada habitación a su casa.

7. **Conectar el agente de IA (opcional):** en platform.openai.com activar la facturación de la API (es aparte de ChatGPT Plus), crear una clave en API keys y pegarla en Configuración → Agente IA. Ahí se elige el modelo y se escriben las instrucciones del agente.

## Cómo funciona la contabilidad

- Partida doble: cada ingreso, gasto, transferencia, cobro, reserva o cierre de caja crea un asiento que debe cuadrar.
- Los asientos no se editan ni se borran; se corrigen con una reversa (botón Anular).
- Solo las cuentas de 6 dígitos reciben movimientos. El plan de cuentas inicial sigue la estructura del PUC y se debe revisar con el contador.
- Reservas: el ingreso se causa en la fecha de llegada (débito cuenta por cobrar 130505 y comisión 529505, crédito alojamiento 415505). El pago de Airbnb o Booking se registra como **Cobro de plataforma** y cancela la cuenta por cobrar. Si una reserva contabilizada se cancela, se reversa sola al contabilizar.
- Los meses se cierran en Configuración → Cierre de meses; un mes cerrado no acepta asientos.
- Las cuentas que usan los asientos automáticos están en `bnb.config_cuentas` y se pueden cambiar.

## Roles

| Rol | Puede |
| --- | --- |
| Operador | Registrar ingresos, gastos, cobros, transferencias y cierres de caja; contabilizar reservas |
| Contador | Lo anterior, más anular, asientos manuales, plan de cuentas y cierre de meses |
| Administrador | Todo, incluida la configuración, Beds24 y usuarios |

La seguridad vive en la base de datos: RLS en todas las tablas y escritura contable solo a través de funciones que revisan el rol.

## Estructura

```
src/
  pages/        Tablero, Inbox, Calendario, CalendarioCasa, Experiencia, Metricas, Movimientos, Administracion, Caja, Reportes, Configuracion, Login
  components/   Layout y componentes de interfaz
  lib/          Cliente de Supabase, sesión, formatos y tipos
supabase/
  migrations/   Esquema, funciones contables, reportes, datos iniciales y usuarios
  functions/bnb-hospitable-sync/   Casas y reservas desde Hospitable
  functions/bnb-beds24-sync/       Sincronización con Beds24
  functions/bnb-mensajes/          Inbox, agente de IA y reseñas
  functions/bnb-huecos/            Noches sueltas: estadía mínima de los huecos entre reservas
```

## Pendiente

- Integración de facturación electrónica (proveedor autorizado por la DIAN) y módulo POS.
- Gastos a crédito (cuentas por pagar) y liquidaciones a propietarios.
- Moneda distinta a COP en reservas de Beds24: hoy se omiten al contabilizar.

## Administración: agenda y comparación mensual

- `Administración → Agenda de pagos`: programa gastos futuros por categoría, centro y tercero; permite abonos parciales y conserva cancelaciones.
- Cada abono usa `registrar_movimiento` en una transacción y registra gasto y salida de caja. No genera transferencias bancarias. No uses la agenda para facturas ya causadas a crédito: se duplicaría el gasto.
- Los reintentos con el mismo identificador de pago no duplican movimientos. Al anular un movimiento, se reabre el pendiente de la agenda.
- `Comparativo mensual`: separa ingresos/gastos causados de entradas/salidas de efectivo. Las transferencias internas no inflan el flujo.
- Pruebas: `node --test tests/administracion.test.ts` (Node 24). La validación SQL está en `tests/administracion.sql` y termina con ROLLBACK.
- Al programar, `Repetir` crea un compromiso por mes (mismo día; si el mes es más corto, el último día).
- El Tablero avisa los pagos vencidos y muestra los de los próximos 15 días; `Estados financieros → Flujo de caja` suma lo pendiente por mes.

## Reservas ya contabilizadas

Una vez contabilizada, una reserva conserva monto, comisión, moneda, fecha de llegada y casa aunque Hospitable o Beds24 los cambien después (trigger `bnb.tg_reserva_contabilizada`). El estado sí se actualiza, así que una cancelación genera su reversa. El dato nuevo de la plataforma queda en `datos_hospitable` o `datos_beds24` para que el contador lo ajuste si hace falta.

## Reservas en dólares: liquidación con TRM manual

- Hospitable entrega casi todas las reservas en USD. Se guardan en su moneda (`total`, `comision`, `moneda`) con `fecha_reserva`.
- No hay TRM automática. Las reservas en dólares no se contabilizan al llegar el huésped: quedan "por liquidar".
- El día que llega la transferencia, el operador va a `Ingresos y gastos → Cobro de plataforma`, marca las reservas que incluye y escribe la TRM que aplicó el banco y lo que llegó en pesos. `bnb.liquidar_pago` registra en un solo asiento, con esa fecha: banco (lo recibido), ingreso de alojamiento y comisión de la plataforma por casa (USD × TRM, redondeado a pesos) y, como gasto bancario (530505), lo que el banco descontó. Si llegó de más, va a 421020.
- Rechaza una TRM fuera de 1.000–10.000, diferencias mayores al 20 % y reservas ya liquidadas. Si se anula la liquidación, las reservas vuelven a quedar por liquidar.
- Las reservas en pesos (Booking) se siguen causando el día de llegada con `Contabilizar`; su pago se registra con la misma pantalla y cancela la cuenta por cobrar.
- Una reserva liquidada que luego se cancela no se reversa sola: el reembolso lo registra el contador.
- `bnb.trm` se sigue cargando desde datos.gov.co solo como referencia (se muestra junto al campo de TRM) y para estimar en pesos los reportes de ocupación y flujo proyectado.

## Inicio de la contabilidad

`bnb.parametros.inicio_contabilidad` (hoy 2026-12-01): solo se contabilizan reservas con llegada desde esa fecha. Las anteriores ya se cobraron fuera de la app. Un admin la cambia en `Configuración → Cierre de meses`; no se puede mover después de reservas ya contabilizadas.

## Inbox y experiencia del huésped

- **Inbox.** Organizado como el de Hospitable: por estado (todos, sin leer, esperando respuesta, destacadas, resueltas) y por etapa de la estadía (próximas llegadas, alojados, ya salieron); cada conversación dice en qué etapa está ("Llega en 4 días"). Muestra las conversaciones de las reservas activas y de las que salieron en los últimos 30 días. Los mensajes se traen de Hospitable al abrir el inbox y cada minuto mientras esté abierto, y cada 5 minutos desde el servidor si la tarea programada está activa (ver abajo). Solo se piden las conversaciones cuyo último mensaje cambió. Las respuestas se envían por Hospitable, que limita a 2 mensajes por minuto por reserva.
- **Agente de IA.** Usa la clave de OpenAI de la empresa, guardada en `bnb.integraciones` (solo la lee el servidor). Redacta con la conversación, la reserva, la guía de la casa, las respuestas guardadas y las instrucciones de Configuración → Agente IA. **Nunca envía:** deja un borrador que una persona revisa, edita y envía. Si "Dejar un borrador listo" está activo, el borrador se genera solo cuando un huésped escribe y el inbox está abierto.
- **Guía de cada casa** (`bnb.guias`): dirección, acceso, wifi, horarios, reglas, recomendaciones y notas internas para el agente. Se copia de Hospitable (lo mismo que se publica en Airbnb) con el botón "Traer de Hospitable"; `bnb.guia_desde_hospitable` solo llena los campos vacíos, así que lo que el equipo edita no se pierde. El agente solo comparte el acceso si la llegada es en 2 días o menos.
- **Respuestas guardadas** (`bnb.plantillas`): se insertan desde el inbox con variables como `{huesped}`, `{casa}`, `{llegada}`, `{wifi_clave}`.
- **Mensajes automáticos** (`bnb.automatizaciones`): agrupados como en Hospitable (al reservar, antes de la llegada, durante la estadía, después de la salida). Las 13 reglas que BNB usa en Hospitable están copiadas con su versión en inglés (`cuerpo`) y en español (`cuerpo_es`), sus casas y su momento de envío; las variables de Hospitable (`%guest_first_name%`, `%check_in%`…) se convirtieron a las de Propertia. Las respuestas a preguntas detectadas por IA y a consultas están en Respuestas guardadas, en los dos idiomas.
  Al encender los automáticos falta que `bnb-mensajes` elija `cuerpo_es` para los huéspedes en español (hoy solo la vista previa lo hace).
  Configuración: se configuran y se ven en vista previa, pero **están apagados**: mientras se use Hospitable, los envía Hospitable. Se encienden al migrar a Beds24 (parámetro `mensajes_automaticos.activos`); los envía la tarea programada.
- **Reseñas** (`bnb.resenas`): se traen de Hospitable con un botón, el agente propone una respuesta y se publica por Hospitable. La ruta de la API para responder reseñas está por confirmar con la primera respuesta real.
- **Reseñas al huésped** (`bnb.reglas_resena`): las 7 review rules activas de Hospitable, copiadas (5 estrellas, 3 días después de la salida, solo Airbnb, una plantilla al azar por reserva; `%listing_type%` quedó como "home"). `bnb.resenas_programadas` muestra cuál le toca a cada reserva en los próximos 7 días. Propertia no las publica: la API pública de Hospitable no tiene ruta para reseñar huéspedes, así que las sigue publicando Hospitable y editar aquí no cambia lo que sale allá. Booking.com y Vrbo no dejan calificar al huésped.

## Tareas programadas

Activas desde el 7 de diciembre de 2026 (pg_cron encendido con `supabase/migrations/20261206000200_bnb_tareas_programadas.sql`):

- **Cada 5 minutos (`bnb-mensajes`):** mensajes nuevos de Hospitable, borradores del agente para los mensajes nuevos de huéspedes (aunque nadie tenga el inbox abierto) y, si se encienden, mensajes automáticos. Las reseñas se traen una vez por hora.
- **Cada hora, minuto 17 (`bnb-reservas`):** casas, reservas y calendario desde Hospitable.
- **Cada hora, minuto 47 (`bnb-huecos`):** noches sueltas (ver abajo).
- **Cada día, 00:30 en Bogotá (`bnb-historial-tarifas`):** foto de las tarifas en `bnb.tarifas_historial` (solo las noches que cambiaron).
- **Cada 10 minutos (`bnb-beds24`):** reservas de Beds24 y, cuando Beds24 sea el proveedor, mensajes, calendario cada hora y precios una vez al día. No hace nada mientras Beds24 no esté conectado.

Usa pg_cron y pg_net. Las funciones reconocen la llamada por el encabezado `x-cron-secreto`, generado al correr la migración y guardado en `bnb.integraciones` (clave `cron_mensajes`); no queda escrito en las tareas.

Para detenerlas: `select cron.unschedule('bnb-mensajes'); select cron.unschedule('bnb-reservas'); select cron.unschedule('bnb-huecos');`. Para ver cómo van: `select * from cron.job_run_details order by start_time desc limit 20;` y `select * from net._http_response order by created desc limit 20;`.

## Noches sueltas

Función `bnb-huecos` (cada hora y con "Revisar ahora" en Calendarios → Noches sueltas). Revisa los próximos 90 días de cada casa en Hospitable: si entre dos reservas o bloqueos queda un hueco más corto que la estadía mínima de su primera noche, baja la estadía mínima de esas noches al tamaño del hueco (`PUT /properties/{uuid}/calendar` solo con `date` y `min_stay`) y comprueba en Hospitable que quedó. Hospitable la pasa a Airbnb y Booking. Cada noche cambiada queda en `bnb.huecos_ajustes` con la estadía mínima original: cuando el hueco deja de existir (por ejemplo, se cancela la reserva de al lado) la devuelve, y si alguien la cambió a mano en Hospitable ya no la toca. No cambia precios. Se pausa desde la misma pestaña (`bnb.parametros('huecos')`). La estadía mínima dinámica de Hospitable está apagada en las casas; si se enciende, revisar que no choquen.

## Calendario, precios y métricas

- **Calendarios** (`/calendario`, reemplaza la antigua página Reservas; `/reservas` redirige a la lista): todas las casas en un mes, con las reservas de mediodía a mediodía como en Hospitable, los bloqueos y el precio de cada noche libre. Arriba están Sincronizar, Contabilizar reservas y Registrar reserva manual; la pestaña **Lista de reservas** tiene la tabla del mes con su estado contable (antes en Reservas). Las piezas compartidas viven en `src/components/Reservas.tsx`.
- **Calendario de una casa** (`/calendario/:id`, al tocar el nombre de la casa): el mes en semanas con el precio y la estadía mínima de cada noche libre, las reservas y bloqueos, el resumen del mes (ocupación, llegadas, ingresos de las noches del mes, noches libres y su precio promedio), las próximas llegadas y la lista de reservas de esa casa. El detalle de una reserva abre su conversación en el Inbox (`/inbox?reserva=<id>`).
- **Inbox en español o en el idioma original**: el selector "Ver mensajes en" (se recuerda en el navegador) muestra cada mensaje traducido al español o tal como se escribió, y cada mensaje traducido tiene "Ver original" / "Ver en español". La traducción la hace `bnb-mensajes` (acción `traducir`, con la clave de OpenAI del agente) una sola vez por mensaje y queda en `mensajes.idioma` y `mensajes.texto_es`; la tarea programada traduce los mensajes de los últimos 3 días para que la lista ya salga en español. Si el texto de un mensaje cambia, su traducción se borra y se vuelve a hacer.
- **Registrar reservas desde el calendario de una casa** (solo administradores, por la política de `bnb.reservas`): con el botón "Registrar reserva" o tocando la noche de llegada y después la última noche. El formulario trae la casa y las fechas, permite reservas confirmadas, por confirmar o bloqueos, en USD o COP, no deja guardar si se cruza con otra reserva o bloqueo de la casa, y dice si esas noches siguen a la venta en Hospitable (según `bnb.tarifas`). Si esas noches siguen a la venta, la casilla "Cerrarlas en Hospitable al guardar" (marcada por defecto) las cierra en Hospitable y así en Airbnb y Booking (acción `bloqueo_hospitable` de `bnb-hospitable-sync`, `PUT /properties/{uuid}/calendar` solo con fecha y disponibilidad). Propertia guarda en `reservas.noches_cerradas_hospitable` las noches que cerró, y al eliminar la reserva o cambiarle las fechas vuelve a abrir solo esas (si siguen como bloqueo y no entró otra reserva). Necesita un token de Hospitable con permiso de escritura. Las reservas registradas a mano (sin plataforma y sin contabilizar) se pueden editar o eliminar desde su detalle. Los precios, la disponibilidad y la estadía mínima se traen del calendario de Hospitable al sincronizar (`bnb.tarifas`, de 30 días atrás a un año adelante).
- **Precios** (pestaña del calendario): reglas por casa en `bnb.precios` (precio base, mínimo, máximo, recargo de fin de semana, temporadas y descuento de última hora) y una tabla de los próximos 60 días con el precio de Hospitable frente al sugerido. Mientras Hospitable esté conectado, el precio que ven los huéspedes es el de Hospitable; estas reglas son las que se aplicarán con Beds24. El cálculo vive en la base (`bnb.precio_sugerido`, `bnb.comparar_precios`) e incluye ajuste por día de la semana, por anticipación y por ocupación. "Copiar curva de Hospitable" (`bnb.calibrar_precios`) saca esas reglas de los precios actuales de Hospitable. El paso a Beds24 está en [docs/plan-beds24.md](docs/plan-beds24.md).
- **Métricas** (`/metricas`): los mismos indicadores del tablero de Hospitable (ingreso neto, reservas, tarifa promedio, ocupación, estadía media, cancelación, calificación de reseñas, comisiones, reservas por canal y ocupación en el tiempo), filtrables por periodo, casa, canal y moneda, y comparados con el periodo anterior. Usa `bnb.metricas_periodo`.

## Instalar como app

Propertia se puede instalar desde Chrome o Edge (computador y Android) y desde Safari en iPhone ("Agregar a pantalla de inicio"). Abre en su propia ventana, con ícono y accesos directos a Inbox, Calendarios e Ingresos y gastos.

- `public/manifest.webmanifest`: nombre, colores, íconos (`public/iconos/`, incluidos los "maskable" para Android) y accesos directos.
- `public/sw.js`: service worker mínimo. Las páginas van primero a la red (cada publicación se ve al instante) y, sin conexión, abre la última copia; los archivos versionados de `/assets/` se guardan al usarlos. Nunca guarda datos de Supabase ni de Hospitable.
- `src/lib/instalar.ts`: registra el service worker en la versión publicada y muestra el botón "Instalar Propertia en este equipo" en la barra lateral cuando Chrome lo permite.

