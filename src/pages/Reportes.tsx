import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { mensajeError, supabase } from "../lib/supabase";
import { descargarCSV, fecha, finMes, hoyISO, inicioMes, nombreCanal, nombreMes, pesos, sumarMeses } from "../lib/formato";
import type { SaldoCuenta } from "../lib/tipos";
import type { Compromiso } from "../lib/administracion";
import { Aviso, Campo, Cargando, EncabezadoPagina, Modal, Monto, Pestanas, Seccion, Vacio, opcionesCuenta, useAvisar } from "../components/ui";

type Vista = "resultados" | "casas" | "balance" | "flujo" | "diario";

export default function Reportes() {
  const [vista, setVista] = useState<Vista>("resultados");
  const hoy = hoyISO();
  const [desde, setDesde] = useState(inicioMes(hoy));
  const [hasta, setHasta] = useState(finMes(hoy));

  const rango = (
    <div className="flex flex-wrap items-end gap-3">
      <Campo etiqueta="Desde">
        <input className="campo" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
      </Campo>
      <Campo etiqueta="Hasta">
        <input className="campo" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
      </Campo>
      <div className="flex gap-1 pb-0.5">
        <Atajo onClick={() => { setDesde(inicioMes(hoy)); setHasta(finMes(hoy)); }}>Este mes</Atajo>
        <Atajo onClick={() => { const m = sumarMeses(hoy, -1); setDesde(m); setHasta(finMes(m)); }}>Mes anterior</Atajo>
        <Atajo onClick={() => { setDesde(hoy.slice(0, 4) + "-01-01"); setHasta(hoy.slice(0, 4) + "-12-31"); }}>Este año</Atajo>
      </div>
    </div>
  );

  return (
    <div>
      <EncabezadoPagina
        titulo="Estados financieros"
        descripcion="Cifras de gestión salidas de la contabilidad de la app. Los estados oficiales los revisa, ajusta y firma el contador."
      />
      <Pestanas
        valor={vista}
        onCambio={setVista}
        opciones={[
          { valor: "resultados", etiqueta: "Estado de resultados" },
          { valor: "casas", etiqueta: "Por casa" },
          { valor: "balance", etiqueta: "Balance general" },
          { valor: "flujo", etiqueta: "Flujo de caja" },
          { valor: "diario", etiqueta: "Libro diario" },
        ]}
      />
      {vista !== "balance" && <div className="mb-5">{rango}</div>}
      {vista === "resultados" && <EstadoResultados desde={desde} hasta={hasta} />}
      {vista === "casas" && <PorCasa desde={desde} hasta={hasta} />}
      {vista === "balance" && <Balance />}
      {vista === "flujo" && <Flujo desde={desde} hasta={hasta} />}
      {vista === "diario" && <LibroDiario desde={desde} hasta={hasta} />}
    </div>
  );
}

function Atajo({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded-md border border-linea bg-white px-2.5 py-2 text-xs font-medium text-gris hover:text-tinta">
      {children}
    </button>
  );
}

function FilaTotal({ etiqueta, valor, fuerte = false, signo = false }: { etiqueta: string; valor: number; fuerte?: boolean; signo?: boolean }) {
  return (
    <tr className={fuerte ? "bg-fondo" : ""}>
      <td colSpan={2} className={fuerte ? "font-display text-base font-bold" : "font-semibold"}>{etiqueta}</td>
      <td className="num">
        <Monto valor={valor} fuerte signo={signo} />
      </td>
    </tr>
  );
}

function Grupo({ titulo, filas }: { titulo: string; filas: SaldoCuenta[] }) {
  if (filas.length === 0) return null;
  return (
    <>
      <tr>
        <td colSpan={3} className="pt-4 text-sm font-semibold text-gris">{titulo}</td>
      </tr>
      {filas.map((f) => (
        <tr key={f.cuenta_id}>
          <td className="w-24 text-gris">{f.codigo}</td>
          <td>{f.nombre}</td>
          <td className="num">{pesos(f.saldo)}</td>
        </tr>
      ))}
    </>
  );
}

function EstadoResultados({ desde, hasta }: { desde: string; hasta: string }) {
  const { catalogos } = useSesion();
  const [centro, setCentro] = useState("");
  const { datos, cargando, error } = useConsulta(async () => {
    const r = await supabase.rpc("saldos_cuentas", { p_desde: desde, p_hasta: hasta, p_centro: centro || null });
    return (datosDe(r) as SaldoCuenta[]).filter((s) => s.clase >= 4 && Number(s.saldo) !== 0);
  }, [desde, hasta, centro]);

  const ingresos = (datos ?? []).filter((s) => s.clase === 4);
  const costos = (datos ?? []).filter((s) => s.clase === 6 || s.clase === 7);
  const gastos = (datos ?? []).filter((s) => s.clase === 5);
  const suma = (l: SaldoCuenta[]) => l.reduce((s, x) => s + Number(x.saldo), 0);
  const totalIngresos = suma(ingresos);
  const totalCostos = suma(costos);
  const totalGastos = suma(gastos);

  return (
    <Seccion
      titulo={`Estado de resultados del ${fecha(desde, true)} al ${fecha(hasta, true)}`}
      acciones={
        <div className="flex items-center gap-3">
          <select className="campo w-auto py-1.5" value={centro} onChange={(e) => setCentro(e.target.value)} aria-label="Centro de costo">
            <option value="">Toda la empresa</option>
            {catalogos.centros.map((c) => (
              <option key={c.id} value={c.id}>{c.nombre}</option>
            ))}
          </select>
          <button
            className="whitespace-nowrap text-sm font-medium text-puerta hover:underline"
            disabled={!datos?.length}
            onClick={() => descargarCSV(`estado-resultados-${desde}-${hasta}.csv`, (datos ?? []).map((d) => ({ codigo: d.codigo, cuenta: d.nombre, valor: d.saldo })))}
          >
            Descargar CSV
          </button>
        </div>
      }
    >
      {error && <div className="p-4"><Aviso tipo="error">{error}</Aviso></div>}
      {cargando && !datos ? (
        <Cargando />
      ) : datos && datos.length === 0 ? (
        <Vacio>No hay ingresos ni gastos en este rango.</Vacio>
      ) : (
        <table className="tabla">
          <tbody>
            <Grupo titulo="Ingresos" filas={ingresos} />
            <FilaTotal etiqueta="Total ingresos" valor={totalIngresos} />
            <Grupo titulo="Costos" filas={costos} />
            {costos.length > 0 && <FilaTotal etiqueta="Utilidad bruta" valor={totalIngresos - totalCostos} signo />}
            <Grupo titulo="Gastos" filas={gastos} />
            <FilaTotal etiqueta="Total gastos" valor={totalGastos} />
            <FilaTotal etiqueta="Utilidad del periodo" valor={totalIngresos - totalCostos - totalGastos} fuerte signo />
          </tbody>
        </table>
      )}
    </Seccion>
  );
}

interface PorCentro {
  centro_costo_id: string | null;
  centro: string;
  ingresos: number;
  costos_gastos: number;
  utilidad: number;
}
interface Ocup {
  propiedad_id: string;
  propiedad: string;
  noches_ocupadas: number;
  ocupacion: number;
  tarifa_promedio: number | null;
}

function PorCasa({ desde, hasta }: { desde: string; hasta: string }) {
  const { catalogos } = useSesion();
  const { datos, cargando, error } = useConsulta(async () => {
    const [r, o] = await Promise.all([
      supabase.rpc("resultados_por_centro", { p_desde: desde, p_hasta: hasta }),
      supabase.rpc("ocupacion", { p_desde: desde, p_hasta: hasta }),
    ]);
    return { resultados: datosDe(r) as PorCentro[], ocupacion: datosDe(o) as Ocup[] };
  }, [desde, hasta]);

  const ocupPorCentro = new Map<string, Ocup>();
  for (const p of catalogos.propiedades) {
    const o = datos?.ocupacion.find((x) => x.propiedad_id === p.id);
    if (o && p.centro_costo_id) ocupPorCentro.set(p.centro_costo_id, o);
  }

  const filas = [...(datos?.resultados ?? [])];
  const max = Math.max(1, ...filas.map((f) => Math.abs(Number(f.utilidad))));

  return (
    <Seccion titulo="Rentabilidad por casa y centro de costo">
      {error && <div className="p-4"><Aviso tipo="error">{error}</Aviso></div>}
      {cargando && !datos ? (
        <Cargando />
      ) : filas.length === 0 ? (
        <Vacio>No hay movimientos con centro de costo en este rango.</Vacio>
      ) : (
        <div className="overflow-x-auto">
          <table className="tabla">
            <thead>
              <tr>
                <th>Centro de costo</th>
                <th className="num">Ingresos</th>
                <th className="num">Costos y gastos</th>
                <th className="num">Utilidad</th>
                <th className="w-40"></th>
                <th className="num">Ocupación</th>
                <th className="num">Tarifa promedio</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => {
                const o = f.centro_costo_id ? ocupPorCentro.get(f.centro_costo_id) : undefined;
                const u = Number(f.utilidad);
                return (
                  <tr key={f.centro_costo_id ?? "sin"}>
                    <td className="font-medium">{f.centro}</td>
                    <td className="num">{pesos(f.ingresos)}</td>
                    <td className="num">{pesos(f.costos_gastos)}</td>
                    <td className="num"><Monto valor={u} signo fuerte /></td>
                    <td>
                      <span className="block h-2 rounded-full" style={{ width: `${(Math.abs(u) / max) * 100}%`, background: u >= 0 ? "var(--color-entrada)" : "var(--color-salida)" }} />
                    </td>
                    <td className="num text-gris">{o ? `${Math.round(Number(o.ocupacion))}%` : ""}</td>
                    <td className="num text-gris">{o?.tarifa_promedio ? pesos(o.tarifa_promedio) : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Seccion>
  );
}

function Balance() {
  const [corte, setCorte] = useState(hoyISO());
  const { datos, cargando, error } = useConsulta(async () => {
    const r = await supabase.rpc("saldos_cuentas", { p_desde: null, p_hasta: corte });
    return datosDe(r) as SaldoCuenta[];
  }, [corte]);

  const suma = (l: SaldoCuenta[]) => l.reduce((s, x) => s + Number(x.saldo), 0);
  const activos = (datos ?? []).filter((s) => s.clase === 1 && Number(s.saldo) !== 0);
  const pasivos = (datos ?? []).filter((s) => s.clase === 2 && Number(s.saldo) !== 0);
  const patrimonio = (datos ?? []).filter((s) => s.clase === 3 && Number(s.saldo) !== 0);
  const resultado =
    suma((datos ?? []).filter((s) => s.clase === 4)) - suma((datos ?? []).filter((s) => s.clase >= 5));
  const totalActivos = suma(activos);
  const totalPasivoPatrimonio = suma(pasivos) + suma(patrimonio) + resultado;
  const cuadra = Math.abs(totalActivos - totalPasivoPatrimonio) < 0.01;

  return (
    <div className="space-y-4">
      <Campo etiqueta="Fecha de corte" className="max-w-48">
        <input className="campo" type="date" value={corte} onChange={(e) => setCorte(e.target.value)} />
      </Campo>
      {error && <Aviso tipo="error">{error}</Aviso>}
      {cargando && !datos ? (
        <Cargando />
      ) : (
        <>
          <Aviso tipo={cuadra ? "ok" : "error"}>
            {cuadra
              ? `Activo = Pasivo + Patrimonio: ${pesos(totalActivos)}`
              : `El balance no cuadra por ${pesos(totalActivos - totalPasivoPatrimonio)}. Revisa los asientos manuales.`}
          </Aviso>
          <div className="grid gap-6 lg:grid-cols-2">
            <Seccion titulo={`Activo al ${fecha(corte, true)}`}>
              <table className="tabla">
                <tbody>
                  <Grupo titulo="Activo" filas={activos} />
                  <FilaTotal etiqueta="Total activo" valor={totalActivos} fuerte />
                </tbody>
              </table>
            </Seccion>
            <Seccion titulo={`Pasivo y patrimonio al ${fecha(corte, true)}`}>
              <table className="tabla">
                <tbody>
                  <Grupo titulo="Pasivo" filas={pasivos} />
                  <FilaTotal etiqueta="Total pasivo" valor={suma(pasivos)} />
                  <Grupo titulo="Patrimonio" filas={patrimonio} />
                  <tr>
                    <td className="text-gris"></td>
                    <td>Resultados acumulados sin cerrar</td>
                    <td className="num">{pesos(resultado)}</td>
                  </tr>
                  <FilaTotal etiqueta="Total pasivo y patrimonio" valor={totalPasivoPatrimonio} fuerte />
                </tbody>
              </table>
            </Seccion>
          </div>
        </>
      )}
    </div>
  );
}

interface FilaFlujo {
  mes: string;
  codigo: string;
  concepto: string;
  monto: number;
}
interface FilaProyeccion {
  mes: string;
  canal: string;
  reservas: number;
  monto: number;
}

function Flujo({ desde, hasta }: { desde: string; hasta: string }) {
  const { datos, cargando, error } = useConsulta(async () => {
    const [inicial, final, flujo, proyeccion, agenda] = await Promise.all([
      supabase.rpc("saldos_dinero", { p_hasta: addDias(desde, -1) }),
      supabase.rpc("saldos_dinero", { p_hasta: hasta }),
      supabase.rpc("flujo_caja", { p_desde: desde, p_hasta: hasta }),
      supabase.rpc("flujo_proyectado", { p_desde: hoyISO(), p_hasta: sumarMeses(hoyISO(), 3) }),
      supabase.rpc("agenda_pagos"),
    ]);
    // Pagos programados pendientes: los vencidos van juntos, el resto por mes
    const limite = finMes(sumarMeses(hoyISO(), 2));
    const porMes = new Map<string, { clave: string; etiqueta: string; pagos: number; monto: number }>();
    for (const c of datosDe(agenda) as Compromiso[]) {
      if (c.cancelado || Number(c.pendiente) <= 0 || c.vencimiento > limite) continue;
      const vencido = c.vencimiento < hoyISO();
      const clave = vencido ? "0" : inicioMes(c.vencimiento);
      const fila = porMes.get(clave) ?? { clave, etiqueta: vencido ? "Vencidos" : nombreMes(c.vencimiento), pagos: 0, monto: 0 };
      fila.pagos += 1;
      fila.monto += Number(c.pendiente);
      porMes.set(clave, fila);
    }
    const s = (r: { data: unknown; error: unknown }) => (datosDe(r) as { saldo: number }[]).reduce((t, x) => t + Number(x.saldo), 0);
    return {
      inicial: s(inicial),
      final: s(final),
      flujo: (datosDe(flujo) as FilaFlujo[]).filter((f) => Number(f.monto) !== 0),
      proyeccion: datosDe(proyeccion) as FilaProyeccion[],
      pagos: [...porMes.values()].sort((a, b) => a.clave.localeCompare(b.clave)),
    };
  }, [desde, hasta]);

  // Agrupa por concepto sumando todos los meses del rango
  const porConcepto = new Map<string, { codigo: string; concepto: string; monto: number }>();
  for (const f of datos?.flujo ?? []) {
    const k = f.codigo + f.concepto;
    const actual = porConcepto.get(k) ?? { codigo: f.codigo, concepto: f.concepto, monto: 0 };
    actual.monto += Number(f.monto);
    porConcepto.set(k, actual);
  }
  const conceptos = [...porConcepto.values()].filter((c) => c.monto !== 0);
  const entradas = conceptos.filter((c) => c.monto > 0).sort((a, b) => b.monto - a.monto);
  const salidas = conceptos.filter((c) => c.monto < 0).sort((a, b) => a.monto - b.monto);
  const totalEntradas = entradas.reduce((s, c) => s + c.monto, 0);
  const totalSalidas = salidas.reduce((s, c) => s + c.monto, 0);

  return (
    <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
      <Seccion titulo={`Flujo de caja del ${fecha(desde, true)} al ${fecha(hasta, true)}`}>
        {error && <div className="p-4"><Aviso tipo="error">{error}</Aviso></div>}
        {cargando && !datos ? (
          <Cargando />
        ) : (
          datos && (
            <table className="tabla">
              <tbody>
                <FilaTotal etiqueta="Saldo inicial en caja y bancos" valor={datos.inicial} />
                <tr><td colSpan={3} className="pt-4 text-sm font-semibold text-gris">Entradas</td></tr>
                {entradas.length === 0 && <tr><td colSpan={3} className="text-gris">Sin entradas</td></tr>}
                {entradas.map((c) => (
                  <tr key={c.codigo + c.concepto}>
                    <td className="w-24 text-gris">{c.codigo}</td>
                    <td>{c.concepto}</td>
                    <td className="num"><Monto valor={c.monto} signo /></td>
                  </tr>
                ))}
                <tr><td colSpan={3} className="pt-4 text-sm font-semibold text-gris">Salidas</td></tr>
                {salidas.length === 0 && <tr><td colSpan={3} className="text-gris">Sin salidas</td></tr>}
                {salidas.map((c) => (
                  <tr key={c.codigo + c.concepto}>
                    <td className="w-24 text-gris">{c.codigo}</td>
                    <td>{c.concepto}</td>
                    <td className="num"><Monto valor={c.monto} signo /></td>
                  </tr>
                ))}
                <FilaTotal etiqueta="Flujo neto del periodo" valor={totalEntradas + totalSalidas} signo />
                <FilaTotal etiqueta="Saldo final en caja y bancos" valor={datos.final} fuerte />
              </tbody>
            </table>
          )
        )}
      </Seccion>

      <Seccion titulo="Lo que viene">
        <h3 className="px-4 pt-4 font-display text-base font-semibold">Entradas esperadas por reservas</h3>
        <p className="px-4 pt-1 text-sm text-gris">
          Reservas confirmadas de los próximos 3 meses que todavía no llegan, netas de comisión.
        </p>
        {datos && datos.proyeccion.length === 0 ? (
          <Vacio>No hay reservas confirmadas por llegar.</Vacio>
        ) : (
          <table className="tabla mt-2">
            <thead>
              <tr>
                <th>Mes</th>
                <th>Canal</th>
                <th className="num">Reservas</th>
                <th className="num">Neto</th>
              </tr>
            </thead>
            <tbody>
              {(datos?.proyeccion ?? []).map((p) => (
                <tr key={p.mes + p.canal}>
                  <td>{nombreMes(p.mes)}</td>
                  <td>{nombreCanal(p.canal)}</td>
                  <td className="num">{p.reservas}</td>
                  <td className="num">{pesos(p.monto)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <h3 className="mt-2 border-t border-linea px-4 pt-4 font-display text-base font-semibold">Salidas por pagos programados</h3>
        <p className="px-4 pt-1 text-sm text-gris">
          Lo pendiente en la <Link to="/administracion" className="font-medium text-puerta hover:underline">agenda de pagos</Link> hasta {nombreMes(sumarMeses(hoyISO(), 2)).toLowerCase()}.
        </p>
        {datos && datos.pagos.length === 0 ? (
          <Vacio>No hay pagos programados pendientes.</Vacio>
        ) : (
          <table className="tabla mt-2">
            <thead>
              <tr>
                <th>Mes</th>
                <th className="num">Pagos</th>
                <th className="num">Pendiente</th>
              </tr>
            </thead>
            <tbody>
              {(datos?.pagos ?? []).map((p) => (
                <tr key={p.clave}>
                  <td className={p.clave === "0" ? "font-semibold text-salida" : ""}>{p.etiqueta}</td>
                  <td className="num">{p.pagos}</td>
                  <td className="num">{pesos(p.monto)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Seccion>
    </div>
  );
}

function addDias(iso: string, n: number) {
  const [y, m, d] = iso.split("-").map(Number);
  const f = new Date(y, m - 1, d + n);
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}-${String(f.getDate()).padStart(2, "0")}`;
}

interface LineaDiario {
  asiento_id: string;
  numero: number;
  fecha: string;
  descripcion: string;
  origen: string;
  codigo: string;
  cuenta: string;
  centro_costo: string | null;
  tercero: string | null;
  debito: number;
  credito: number;
  detalle: string | null;
}

function LibroDiario({ desde, hasta }: { desde: string; hasta: string }) {
  const { puede } = useSesion();
  const avisar = useAvisar();
  const [manual, setManual] = useState(false);
  const { datos, cargando, error, recargar } = useConsulta(async () => {
    const r = await supabase.rpc("libro_diario", { p_desde: desde, p_hasta: hasta });
    return datosDe(r) as LineaDiario[];
  }, [desde, hasta]);

  const asientos: { id: string; numero: number; fecha: string; descripcion: string; lineas: LineaDiario[] }[] = [];
  for (const l of datos ?? []) {
    const ultimo = asientos[asientos.length - 1];
    if (ultimo && ultimo.id === l.asiento_id) ultimo.lineas.push(l);
    else asientos.push({ id: l.asiento_id, numero: l.numero, fecha: l.fecha, descripcion: l.descripcion, lineas: [l] });
  }

  return (
    <Seccion
      titulo="Libro diario"
      acciones={
        <div className="flex items-center gap-3">
          <button
            className="whitespace-nowrap text-sm font-medium text-puerta hover:underline"
            disabled={!datos?.length}
            onClick={() =>
              descargarCSV(
                `libro-diario-${desde}-${hasta}.csv`,
                (datos ?? []).map((l) => ({
                  asiento: l.numero,
                  fecha: l.fecha,
                  descripcion: l.descripcion,
                  origen: l.origen,
                  codigo: l.codigo,
                  cuenta: l.cuenta,
                  centro_costo: l.centro_costo ?? "",
                  tercero: l.tercero ?? "",
                  debito: l.debito,
                  credito: l.credito,
                  detalle: l.detalle ?? "",
                }))
              )
            }
          >
            Descargar CSV para el contador
          </button>
          {puede("admin", "contador") && (
            <button className="btn btn-secundario py-1.5" onClick={() => setManual(true)}>
              Asiento manual
            </button>
          )}
        </div>
      }
    >
      {error && <div className="p-4"><Aviso tipo="error">{error}</Aviso></div>}
      {cargando && !datos ? (
        <Cargando />
      ) : asientos.length === 0 ? (
        <Vacio>No hay asientos en este rango.</Vacio>
      ) : (
        <div className="overflow-x-auto">
          <table className="tabla">
            <thead>
              <tr>
                <th>Código</th>
                <th>Cuenta</th>
                <th>Centro de costo</th>
                <th>Tercero</th>
                <th className="num">Débito</th>
                <th className="num">Crédito</th>
              </tr>
            </thead>
            {asientos.map((a) => (
              <tbody key={a.id}>
                <tr className="bg-fondo">
                  <td colSpan={6} className="text-sm">
                    <span className="font-semibold">Asiento {a.numero}</span>
                    <span className="text-gris"> · {fecha(a.fecha, true)} · {a.descripcion}</span>
                  </td>
                </tr>
                {a.lineas.map((l, i) => (
                  <tr key={i}>
                    <td className="text-gris">{l.codigo}</td>
                    <td className={Number(l.credito) > 0 ? "pl-8" : ""}>{l.cuenta}</td>
                    <td className="text-gris">{l.centro_costo}</td>
                    <td className="text-gris">{l.tercero}</td>
                    <td className="num">{Number(l.debito) ? pesos(l.debito) : ""}</td>
                    <td className="num">{Number(l.credito) ? pesos(l.credito) : ""}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}

      <Modal titulo="Asiento manual" abierto={manual} onCerrar={() => setManual(false)} ancho="max-w-3xl">
        <FormAsientoManual
          onListo={() => {
            setManual(false);
            avisar("Asiento registrado");
            recargar();
          }}
        />
      </Modal>
    </Seccion>
  );
}

interface LineaForm {
  cuenta_id: string;
  centro_costo_id: string;
  debito: string;
  credito: string;
}

function FormAsientoManual({ onListo }: { onListo: () => void }) {
  const { catalogos } = useSesion();
  const [dia, setDia] = useState(hoyISO());
  const [descripcion, setDescripcion] = useState("");
  const [lineas, setLineas] = useState<LineaForm[]>([
    { cuenta_id: "", centro_costo_id: "", debito: "", credito: "" },
    { cuenta_id: "", centro_costo_id: "", debito: "", credito: "" },
  ]);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const num = (s: string) => Number(s.replace(/\./g, "").replace(",", ".")) || 0;
  const debitos = lineas.reduce((s, l) => s + num(l.debito), 0);
  const creditos = lineas.reduce((s, l) => s + num(l.credito), 0);

  function cambiar(i: number, k: keyof LineaForm, v: string) {
    setLineas(lineas.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  }

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const validas = lineas.filter((l) => l.cuenta_id && (num(l.debito) > 0 || num(l.credito) > 0));
    if (validas.length < 2) return setError("Un asiento necesita al menos dos líneas con cuenta y valor.");
    if (validas.some((l) => num(l.debito) > 0 && num(l.credito) > 0)) return setError("Cada línea lleva débito o crédito, no ambos.");
    if (Math.abs(debitos - creditos) > 0.001) return setError("Los débitos y los créditos deben sumar lo mismo.");
    setGuardando(true);
    const { error: err } = await supabase.rpc("registrar_asiento_manual", {
      p_fecha: dia,
      p_descripcion: descripcion,
      p_lineas: validas.map((l) => ({
        cuenta_id: l.cuenta_id,
        centro_costo_id: l.centro_costo_id || null,
        debito: num(l.debito),
        credito: num(l.credito),
      })),
    });
    setGuardando(false);
    if (err) return setError(mensajeError(err));
    onListo();
  }

  return (
    <form onSubmit={guardar} className="space-y-3">
      <p className="text-sm text-gris">
        Para ajustes del contador: saldos iniciales, depreciaciones, provisiones o correcciones. Los asientos no se editan después; se corrigen con otro asiento.
      </p>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <Campo etiqueta="Fecha">
          <input className="campo" type="date" value={dia} onChange={(e) => setDia(e.target.value)} />
        </Campo>
        <Campo etiqueta="Descripción">
          <input className="campo" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} required />
        </Campo>
      </div>
      <div className="space-y-2">
        {lineas.map((l, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-[1fr_11rem_8rem_8rem]">
            <select className="campo" value={l.cuenta_id} onChange={(e) => cambiar(i, "cuenta_id", e.target.value)} aria-label="Cuenta">
              <option value="">Cuenta</option>
              {opcionesCuenta(catalogos.cuentas, [1, 2, 3, 4, 5, 6, 7])}
            </select>
            <select className="campo" value={l.centro_costo_id} onChange={(e) => cambiar(i, "centro_costo_id", e.target.value)} aria-label="Centro de costo">
              <option value="">Sin centro</option>
              {catalogos.centros.map((c) => (
                <option key={c.id} value={c.id}>{c.nombre}</option>
              ))}
            </select>
            <input className="campo num text-left" placeholder="Débito" inputMode="decimal" value={l.debito} onChange={(e) => cambiar(i, "debito", e.target.value)} aria-label="Débito" />
            <input className="campo num text-left" placeholder="Crédito" inputMode="decimal" value={l.credito} onChange={(e) => cambiar(i, "credito", e.target.value)} aria-label="Crédito" />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="whitespace-nowrap text-sm font-medium text-puerta hover:underline" onClick={() => setLineas([...lineas, { cuenta_id: "", centro_costo_id: "", debito: "", credito: "" }])}>
          Agregar línea
        </button>
        <p className={`text-sm ${Math.abs(debitos - creditos) < 0.001 && debitos > 0 ? "text-entrada" : "text-gris"}`}>
          Débitos {pesos(debitos)} · Créditos {pesos(creditos)}
        </p>
      </div>
      <div className="flex justify-end">
        <button className="btn btn-primario" disabled={guardando}>
          {guardando ? "Guardando…" : "Registrar asiento"}
        </button>
      </div>
    </form>
  );
}
