# Propertia

Sistema de gestión de propiedades utilizado por BNB Rentals (Cartagena) para reservas, caja, ingresos y gastos, y estados financieros.

- **Frontend:** React 19 + Vite + Tailwind 4 (`src/`)
- **Base de datos:** Supabase, proyecto *Bahia Padel Project* (`tvdppgtvqzbahsmjuaej`), esquema propio `bnb` separado de las tablas de Bahía Pádel
- **Reservas:** Edge Functions `bnb-hospitable-sync` (Hospitable, mientras se usa) y `bnb-beds24-sync` (Beds24, cuando se migre)
- **Usuarios:** Edge Function `bnb-usuarios`, que crea la cuenta y devuelve un enlace de activación de un solo uso
- **Publicación:** Netlify (sitio `channelbnb`), despliegue automático desde `main`

## Puesta en marcha

1. **Exponer el esquema `bnb`.** Supabase → Project Settings → Data API → Exposed schemas → agregar `bnb`. Sin esto la app responde "La base de datos todavía no expone el esquema bnb".
2. **Usuarios.** El primer administrador (casa915ctg@gmail.com) ya existe. Los demás se invitan desde Configuración → Usuarios: la app crea la cuenta y entrega un enlace `/activar?token=…` para compartir por WhatsApp. El enlace sirve una vez y vence; si vence, se invita de nuevo.
3. **Correr la app local:** `npm install` y `npm run dev`. Las variables están en `.env` (URL y clave publicable de Supabase).
4. **Publicar en Netlify:** conectar el repositorio; `netlify.toml` ya define el build y la redirección de rutas. Agregar en Netlify las mismas dos variables de `.env`.
5. **Conectar Hospitable:** en Hospitable, Apps → API access → crear un token de acceso con lectura de propiedades y reservas. Pegarlo en Configuración → Hospitable y sincronizar. Las casas se asignan solas cuando el nombre coincide; las demás se asignan a mano. Los montos llegan en centavos y se convierten a pesos: compara las primeras reservas con Hospitable antes de contabilizarlas.
6. **Conectar Beds24 (cuando exista la cuenta):** antes, volver a desplegar `bnb-beds24-sync` desde este repositorio (incluye la deduplicación con Hospitable por código de plataforma). en Beds24, Settings → Apps & Integrations → API → crear un código de invitación con lectura de reservas (incluidos datos personales y financieros) y propiedades. Pegarlo en Configuración → Beds24, sincronizar y asignar cada habitación a su casa.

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
  pages/        Tablero, Reservas, Movimientos, Caja, Reportes, Configuracion, Login
  components/   Layout y componentes de interfaz
  lib/          Cliente de Supabase, sesión, formatos y tipos
supabase/
  migrations/   Esquema, funciones contables, reportes, datos iniciales y usuarios
  functions/bnb-beds24-sync/   Sincronización con Beds24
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

## Reservas en dólares (TRM)

- Hospitable entrega casi todas las reservas en USD. Se guardan en su moneda (`total`, `comision`, `moneda`) y con `fecha_reserva`, el día en que el huésped reservó (hora de Colombia).
- Al contabilizar, una reserva en USD se pasa a pesos con la TRM oficial vigente en `fecha_reserva` (`bnb.trm_de`). El asiento queda fechado el día de llegada y guarda en la reserva `trm` y `neto_cop` (la cuenta por cobrar en pesos).
- La TRM se carga sola desde datos.gov.co (dataset `32sa-8pi3`, Superintendencia Financiera) en cada sincronización de Hospitable, o con `{ "accion": "trm" }`. Si una reserva no tiene TRM cargada, se omite y se avisa.
- Cobro de reservas (`Ingresos y gastos → Cobro de plataforma`): se marcan las reservas que incluye el pago y se escribe lo que llegó al banco en pesos. `bnb.registrar_cobro_reservas` cancela la cuenta por cobrar de esas reservas y lleva la diferencia a 421020 (ganancia) o 530525 (pérdida) por diferencia en cambio. Rechaza diferencias mayores al 20 %. Si se anula el cobro, las reservas vuelven a quedar por cobrar.
- Reportes de ocupación y flujo proyectado convierten a pesos (`bnb.en_pesos`): con la TRM usada si ya se contabilizó, y si no con la del día de la reserva o la última disponible.

## Inicio de la contabilidad

`bnb.parametros.inicio_contabilidad` (hoy 2026-12-01): solo se contabilizan reservas con llegada desde esa fecha. Las anteriores ya se cobraron fuera de la app. Un admin la cambia en `Configuración → Cierre de meses`; no se puede mover después de reservas ya contabilizadas.

