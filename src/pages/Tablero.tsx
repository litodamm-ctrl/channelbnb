import { Link } from "react-router-dom";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { supabase } from "../lib/supabase";
import { colorFachada, fecha, finMes, hoyISO, inicioMes, nombreCanal, nombreMes, pesos, sumarDias } from "../lib/formato";
import type { Reserva, SaldoCuenta } from "../lib/tipos";
import type { Compromiso } from "../lib/administracion";
import { Aviso, Cargando, EncabezadoPagina, Monto, Seccion, Vacio } from "../components/ui";

interface SaldoDinero {
  cuenta_dinero_id: string;
  nombre: string;
  tipo: string;
  saldo: number;
}

interface Ocupacion {
  propiedad_id: string;
  propiedad: string;
  noches_ocupadas: number;
  noches_disponibles: number;
  ocupacion: number;
  ingresos: number;
}

export default function Tablero() {
  const { catalogos, miembro } = useSesion();
  const hoy = hoyISO();
  const desde = inicioMes(hoy);
  const hasta = finMes(hoy);

  const { datos, cargando, error } = useConsulta(async () => {
    const [saldos, resultados, ocupacion, proximas, pendientes, soporte, agenda] = await Promise.all([
      supabase.rpc("saldos_dinero"),
      supabase.rpc("saldos_cuentas", { p_desde: desde, p_hasta: hasta }),
      supabase.rpc("ocupacion", { p_desde: desde, p_hasta: hasta }),
      supabase
        .from("reservas")
        .select("*")
        .in("estado", ["confirmada", "nueva"])
        .or(`and(check_in.gte.${hoy},check_in.lte.${sumarDias(hoy, 7)}),and(check_out.gte.${hoy},check_out.lte.${sumarDias(hoy, 7)})`)
        .order("check_in"),
      supabase
        .from("reservas")
        .select("id", { count: "exact", head: true })
        .eq("estado", "confirmada")
        .eq("moneda", "COP")
        .is("asiento_id", null)
        .lte("check_in", hoy)
        .gte("check_in", catalogos.inicioContabilidad)
        .gt("total", 0),
      supabase
        .from("movimientos")
        .select("id", { count: "exact", head: true })
        .eq("requiere_documento_soporte", true)
        .is("numero_documento", null)
        .eq("anulado", false),
      supabase.rpc("agenda_pagos"),
    ]);
    const sinPropiedad = await supabase.from("reservas").select("id", { count: "exact", head: true }).is("propiedad_id", null);
    // Reservas en dólares que ya llegaron y esperan que se liquide su pago
    const porLiquidar = await supabase
      .from("reservas")
      .select("id", { count: "exact", head: true })
      .eq("estado", "confirmada")
      .neq("moneda", "COP")
      .is("asiento_id", null)
      .is("cobro_movimiento_id", null)
      .lte("check_in", hoy)
      .gte("check_in", catalogos.inicioContabilidad)
      .gt("total", 0);
    return {
      saldos: datosDe(saldos) as SaldoDinero[],
      resultados: datosDe(resultados) as SaldoCuenta[],
      ocupacion: datosDe(ocupacion) as Ocupacion[],
      proximas: datosDe(proximas) as Reserva[],
      porContabilizar: pendientes.count ?? 0,
      sinSoporte: soporte.count ?? 0,
      sinPropiedad: sinPropiedad.count ?? 0,
      porLiquidar: porLiquidar.count ?? 0,
      pagos: (datosDe(agenda) as Compromiso[]).filter((c) => !c.cancelado && Number(c.pendiente) > 0),
    };
  }, [hoy, catalogos.inicioContabilidad]);

  const indiceCasa = new Map(catalogos.propiedades.map((p, i) => [p.id, i]));
  const nombreCasa = new Map(catalogos.propiedades.map((p) => [p.id, p.nombre]));

  const disponible = datos?.saldos.reduce((s, x) => s + Number(x.saldo), 0) ?? 0;
  const ingresos = datos?.resultados.filter((r) => r.clase === 4).reduce((s, r) => s + Number(r.saldo), 0) ?? 0;
  const egresos = datos?.resultados.filter((r) => r.clase >= 5).reduce((s, r) => s + Number(r.saldo), 0) ?? 0;
  const ocupacionTotal = datos
    ? datos.ocupacion.reduce((s, o) => s + o.noches_ocupadas, 0) /
      Math.max(1, datos.ocupacion.reduce((s, o) => s + o.noches_disponibles, 0))
    : 0;

  const vencidos = datos?.pagos.filter((c) => c.vencimiento < hoy) ?? [];
  const porPagar = datos?.pagos.filter((c) => c.vencimiento <= sumarDias(hoy, 15)) ?? [];

  const llegadas = datos?.proximas.filter((r) => r.check_in >= hoy) ?? [];
  const salidas = datos?.proximas.filter((r) => r.check_out >= hoy && r.check_out <= sumarDias(hoy, 7)) ?? [];

  return (
    <div>
      <EncabezadoPagina
        titulo={`Hola, ${miembro?.nombre.split(" ")[0] ?? ""}`}
        descripcion={`Así va ${nombreMes(hoy).toLowerCase()} en tus propiedades.`}
      />
      {error && <Aviso tipo="error">{error}</Aviso>}
      {cargando && !datos && <Cargando />}

      {datos && (
        <div className="space-y-6">
          {/* Cifras del mes */}
          <div className="grid gap-px overflow-hidden rounded-lg border border-linea bg-linea sm:grid-cols-2 xl:grid-cols-4">
            <Cifra etiqueta="Disponible en caja y bancos" valor={pesos(disponible)} />
            <Cifra etiqueta={`Ingresos de ${nombreMes(hoy).split(" ")[0].toLowerCase()}`} valor={pesos(ingresos)} />
            <Cifra etiqueta="Gastos y costos del mes" valor={pesos(egresos)} />
            <Cifra
              etiqueta="Utilidad del mes"
              valor={pesos(ingresos - egresos)}
              color={ingresos - egresos >= 0 ? "text-entrada" : "text-salida"}
            />
          </div>

          {(vencidos.length > 0 || datos.porContabilizar > 0 || datos.porLiquidar > 0 || datos.sinSoporte > 0 || datos.sinPropiedad > 0) && (
            <div className="space-y-2">
              {vencidos.length > 0 && (
                <Aviso tipo="error">
                  Tienes {vencidos.length === 1 ? "1 pago vencido" : `${vencidos.length} pagos vencidos`} por{" "}
                  {pesos(vencidos.reduce((s, c) => s + Number(c.pendiente), 0))}.{" "}
                  <Link to="/administracion" className="font-semibold underline">Ver agenda de pagos</Link>
                </Aviso>
              )}
              {datos.porContabilizar > 0 && (
                <Aviso tipo="alerta">
                  Hay {datos.porContabilizar} reservas que ya llegaron y no se han contabilizado.{" "}
                  <Link to="/calendario?vista=lista" className="font-semibold underline">Contabilizarlas</Link>
                </Aviso>
              )}
              {datos.porLiquidar > 0 && (
                <Aviso tipo="info">
                  {datos.porLiquidar === 1
                    ? "1 reserva en dólares ya llegó y espera que se liquide su pago."
                    : `${datos.porLiquidar} reservas en dólares ya llegaron y esperan que se liquide su pago.`}{" "}
                  <Link to="/movimientos" className="font-semibold underline">Liquidar cuando llegue la transferencia</Link>
                </Aviso>
              )}
              {datos.sinPropiedad > 0 && (
                <Aviso tipo="alerta">
                  Hay {datos.sinPropiedad} reservas de Beds24 sin casa asignada.{" "}
                  <Link to="/configuracion" className="font-semibold underline">Asignar habitaciones</Link>
                </Aviso>
              )}
              {datos.sinSoporte > 0 && (
                <Aviso tipo="alerta">
                  Hay {datos.sinSoporte} gastos a personas no obligadas a facturar sin número de documento soporte.{" "}
                  <Link to="/movimientos" className="font-semibold underline">Revisarlos</Link>
                </Aviso>
              )}
            </div>
          )}

          <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
            <Seccion titulo="Próximos 7 días">
              {llegadas.length === 0 && salidas.length === 0 ? (
                <Vacio>No hay llegadas ni salidas en los próximos 7 días.</Vacio>
              ) : (
                <div className="grid gap-px bg-linea md:grid-cols-2">
                  <ListaMovimientoHuesped
                    titulo="Llegadas"
                    reservas={llegadas}
                    campo="check_in"
                    nombreCasa={nombreCasa}
                    indiceCasa={indiceCasa}
                  />
                  <ListaMovimientoHuesped
                    titulo="Salidas"
                    reservas={salidas}
                    campo="check_out"
                    nombreCasa={nombreCasa}
                    indiceCasa={indiceCasa}
                  />
                </div>
              )}
            </Seccion>

            <Seccion
              titulo={`Ocupación de ${nombreMes(hoy).split(" ")[0].toLowerCase()}`}
              acciones={<span className="num font-display text-xl font-bold">{Math.round(ocupacionTotal * 100)}%</span>}
            >
              <ul className="space-y-2.5 px-4 py-4">
                {datos.ocupacion.map((o) => (
                  <li key={o.propiedad_id} className="grid grid-cols-[7rem_1fr_3rem] items-center gap-3 text-sm">
                    <span className="truncate">{o.propiedad}</span>
                    <span className="h-2.5 overflow-hidden rounded-full bg-[#eef1f3]">
                      <span
                        className="block h-full rounded-full"
                        style={{
                          width: `${Math.min(100, Number(o.ocupacion))}%`,
                          background: colorFachada(indiceCasa.get(o.propiedad_id) ?? 0),
                        }}
                      />
                    </span>
                    <span className="num text-gris">{Math.round(Number(o.ocupacion))}%</span>
                  </li>
                ))}
              </ul>
            </Seccion>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <Seccion titulo="Saldos de caja y bancos" acciones={<Link to="/caja" className="text-sm font-medium text-puerta hover:underline">Ir a caja</Link>}>
              <table className="tabla">
                <tbody>
                  {datos.saldos.map((s) => (
                    <tr key={s.cuenta_dinero_id}>
                      <td>{s.nombre}</td>
                      <td className="text-gris capitalize">{s.tipo}</td>
                      <td className="num">
                        <Monto valor={s.saldo} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Seccion>

            <Seccion
              titulo="Pagos de los próximos 15 días"
              acciones={<Link to="/administracion" className="text-sm font-medium text-puerta hover:underline">Ir a la agenda</Link>}
            >
              {porPagar.length === 0 ? (
                <Vacio>Nada por pagar en los próximos 15 días.</Vacio>
              ) : (
                <table className="tabla">
                  <tbody>
                    {porPagar.slice(0, 6).map((c) => (
                      <tr key={c.id}>
                        <td className={`whitespace-nowrap ${c.vencimiento < hoy ? "font-semibold text-salida" : "text-gris"}`}>{fecha(c.vencimiento)}</td>
                        <td>{c.descripcion}</td>
                        <td className="num">
                          <Monto valor={c.pendiente} />
                        </td>
                      </tr>
                    ))}
                    {porPagar.length > 6 && (
                      <tr>
                        <td colSpan={3} className="text-sm text-gris">
                          Y {porPagar.length - 6} más en la <Link to="/administracion" className="font-medium text-puerta hover:underline">agenda de pagos</Link>.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </Seccion>
          </div>
        </div>
      )}
    </div>
  );
}

function Cifra({ etiqueta, valor, color = "" }: { etiqueta: string; valor: string; color?: string }) {
  return (
    <div className="bg-white px-5 py-4">
      <p className="text-sm text-gris">{etiqueta}</p>
      <p className={`num mt-1 text-left font-display text-2xl font-bold ${color}`}>{valor}</p>
    </div>
  );
}

function ListaMovimientoHuesped({
  titulo,
  reservas,
  campo,
  nombreCasa,
  indiceCasa,
}: {
  titulo: string;
  reservas: Reserva[];
  campo: "check_in" | "check_out";
  nombreCasa: Map<string, string>;
  indiceCasa: Map<string, number>;
}) {
  return (
    <div className="bg-white px-4 py-3">
      <h3 className="mb-2 text-sm font-semibold text-gris">{titulo}</h3>
      {reservas.length === 0 ? (
        <p className="text-sm text-gris">Ninguna.</p>
      ) : (
        <ul className="space-y-2">
          {reservas.map((r) => (
            <li key={r.id} className="flex items-start gap-3 text-sm">
              <span
                className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: r.propiedad_id ? colorFachada(indiceCasa.get(r.propiedad_id) ?? 0) : "#aab3bd" }}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{r.huesped ?? "Sin nombre"}</span>
                <span className="block text-gris">
                  {(r.propiedad_id && nombreCasa.get(r.propiedad_id)) || "Sin casa"} · {nombreCanal(r.canal)}
                </span>
              </span>
              <span className="whitespace-nowrap text-gris">{fecha(r[campo])}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
