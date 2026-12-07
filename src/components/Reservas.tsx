// Reservas: lo que antes era la página Reservas y ahora vive dentro de Calendarios.
// Sincronizar con Hospitable o Beds24, contabilizar, registrar reservas a mano, la lista del mes y el detalle de una reserva.
import { useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { invocarBeds24, invocarHospitable, mensajeError, supabase } from "../lib/supabase";
import { NOMBRE_ESTADO, dinero, fecha, finMes, hoyISO, nombreCanal, nombreMes, pesos, sumarDias, tasa } from "../lib/formato";
import type { Reserva } from "../lib/tipos";
import { Aviso, Campo, Cargando, Modal, Seccion, Vacio, useAvisar } from "./ui";

interface EstadoFuente {
  conectado: boolean;
  ultima_sync: string | null;
}

// Estado de las fuentes de reservas y las acciones de sincronizar y contabilizar
export function useAccionesReservas(alTerminar: () => void) {
  const avisar = useAvisar();
  const [ocupado, setOcupado] = useState<"sync" | "contab" | null>(null);
  const beds24 = useConsulta<EstadoFuente | null>(() => invocarBeds24<EstadoFuente>({ accion: "estado" }).catch(() => null), []);
  const hospitable = useConsulta<EstadoFuente | null>(() => invocarHospitable<EstadoFuente>({ accion: "estado" }).catch(() => null), []);
  const conectado = Boolean(beds24.datos?.conectado || hospitable.datos?.conectado);
  const fuente = beds24.datos?.conectado ? "Beds24" : "Hospitable";
  const ultimaSync = [beds24.datos?.ultima_sync, hospitable.datos?.ultima_sync].filter(Boolean).sort().pop() ?? null;
  const cargando = beds24.cargando || hospitable.cargando;

  async function sincronizar() {
    setOcupado("sync");
    try {
      let recibidas = 0;
      let tarifas = 0;
      let errorTrm: string | null = null;
      if (hospitable.datos?.conectado) {
        const r = await invocarHospitable<{ reservas_recibidas: number; tarifas_recibidas?: number; trm_error?: string | null }>({
          accion: "sincronizar",
        });
        recibidas += r.reservas_recibidas;
        tarifas += r.tarifas_recibidas ?? 0;
        errorTrm = r.trm_error ?? null;
      }
      if (beds24.datos?.conectado) {
        const r = await invocarBeds24<{ reservas_recibidas: number }>({ accion: "sincronizar" });
        recibidas += r.reservas_recibidas;
      }
      avisar(`Sincronizado: ${recibidas} reservas${tarifas ? ` y ${tarifas} noches de precios` : ""}`);
      if (errorTrm) avisar(`No se pudo actualizar la TRM (${errorTrm}). Las reservas en dólares nuevas esperarán a la próxima sincronización.`, "error");
      alTerminar();
      beds24.recargar();
      hospitable.recargar();
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setOcupado(null);
    }
  }

  async function contabilizar() {
    setOcupado("contab");
    try {
      const { data, error: err } = await supabase.rpc("contabilizar_reservas", { p_hasta: hoyISO() });
      if (err) throw err;
      const r = data as { contabilizadas: number; revertidas: number; por_liquidar?: number; canceladas_ya_liquidadas?: number };
      const partes = [`${r.contabilizadas} reservas en pesos contabilizadas`];
      if (r.revertidas) partes.push(`${r.revertidas} cancelaciones reversadas`);
      if (r.por_liquidar) partes.push(`${r.por_liquidar} en dólares se registran al liquidar el pago en Ingresos y gastos`);
      if (r.canceladas_ya_liquidadas) partes.push(`${r.canceladas_ya_liquidadas} canceladas que ya se liquidaron: registra el reembolso a mano`);
      avisar(partes.join(", "));
      alTerminar();
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setOcupado(null);
    }
  }

  return { ocupado, conectado, fuente, ultimaSync, cargando, sincronizar, contabilizar };
}

// Aviso cuando no hay fuente conectada
export function AvisoSinFuente() {
  const { puede } = useSesion();
  return (
    <Aviso tipo="info">
      Todavía no hay una fuente de reservas conectada (Hospitable o Beds24).{" "}
      {puede("admin") ? (
        <Link to="/configuracion" className="font-semibold underline">Conéctalo en Configuración</Link>
      ) : (
        "Pídele a un administrador que lo conecte."
      )}
    </Aviso>
  );
}

// Lista de las reservas del mes, con su estado contable
export function ListaReservas({ mes, version, propiedadId }: { mes: string; version: number; propiedadId?: string }) {
  const { catalogos } = useSesion();
  const [detalle, setDetalle] = useState<Reserva | null>(null);
  const fin = finMes(mes);
  const nombreCasa = new Map(catalogos.propiedades.map((p) => [p.id, p.nombre]));

  const { datos, cargando, error } = useConsulta(async () => {
    let q = supabase.from("reservas").select("*").lte("check_in", fin).gt("check_out", mes).order("check_in");
    if (propiedadId) q = q.eq("propiedad_id", propiedadId);
    return datosDe(await q) as Reserva[];
  }, [mes, version, propiedadId]);

  return (
    <Seccion titulo={`Reservas de ${nombreMes(mes).toLowerCase()}`}>
      {error && <div className="p-4"><Aviso tipo="error">{error}</Aviso></div>}
      {cargando && !datos ? (
        <Cargando />
      ) : datos && datos.length === 0 ? (
        <Vacio>No hay reservas en este mes.</Vacio>
      ) : (
        <div className="overflow-x-auto">
          <table className="tabla">
            <thead>
              <tr>
                <th>Huésped</th>
                {!propiedadId && <th>Casa</th>}
                <th>Canal</th>
                <th>Llegada</th>
                <th>Salida</th>
                <th className="num">Noches</th>
                <th className="num">Total</th>
                <th className="num">Comisión</th>
                <th>Estado</th>
                <th>Contabilidad</th>
              </tr>
            </thead>
            <tbody>
              {(datos ?? []).map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-[#f8f9fa]" onClick={() => setDetalle(r)}>
                  <td className="font-medium">{r.huesped ?? (r.estado === "bloqueo" ? "Bloqueo" : "Sin nombre")}</td>
                  {!propiedadId && (
                    <td>{(r.propiedad_id && nombreCasa.get(r.propiedad_id)) || <span className="text-salida">Sin asignar</span>}</td>
                  )}
                  <td>{nombreCanal(r.canal)}</td>
                  <td>{fecha(r.check_in)}</td>
                  <td>{fecha(r.check_out)}</td>
                  <td className="num">{r.noches}</td>
                  <td className="num">{dinero(r.total, r.moneda)}</td>
                  <td className="num text-gris">{dinero(r.comision, r.moneda)}</td>
                  <td>{NOMBRE_ESTADO[r.estado] ?? r.estado}</td>
                  <td className="text-gris">{estadoContable(r, catalogos.inicioContabilidad)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ModalReserva r={detalle} onCerrar={() => setDetalle(null)} />
    </Seccion>
  );
}

// Detalle de una reserva con accesos al inbox y al calendario de la casa
export function ModalReserva({ r, onCerrar }: { r: Reserva | null; onCerrar: () => void }) {
  const { catalogos } = useSesion();
  const { pathname } = useLocation();
  const casa = r?.propiedad_id ? catalogos.propiedades.find((p) => p.id === r.propiedad_id)?.nombre : null;
  return (
    <Modal titulo="Reserva" abierto={r !== null} onCerrar={onCerrar}>
      {r && (
        <>
          <DetalleReserva r={r} casa={casa ?? "Sin casa asignada"} />
          {r.estado !== "bloqueo" && (
            <p className="mt-4 flex flex-wrap gap-4 border-t border-linea pt-3 text-sm">
              <Link className="font-medium text-puerta hover:underline" to={`/inbox?reserva=${r.id}`} onClick={onCerrar}>
                Abrir la conversación
              </Link>
              {r.propiedad_id && pathname !== `/calendario/${r.propiedad_id}` && (
                <Link
                  className="font-medium text-puerta hover:underline"
                  to={`/calendario/${r.propiedad_id}?mes=${r.check_in.slice(0, 7)}-01`}
                  onClick={onCerrar}
                >
                  Ver el calendario de {casa}
                </Link>
              )}
            </p>
          )}
        </>
      )}
    </Modal>
  );
}

export function estadoContable(r: Reserva, inicio: string) {
  if (r.asiento_reversa_id) return "Reversada";
  if (r.asiento_id && r.cobro_movimiento_id) return r.moneda === "COP" ? "Cobrada" : "Liquidada";
  if (r.asiento_id) return "Contabilizada";
  if (r.check_in < inicio) return "Antes del inicio";
  if (r.moneda !== "COP" && r.estado === "confirmada" && r.total > 0) return r.check_in <= hoyISO() ? "Por liquidar" : "";
  if (r.estado === "confirmada" && r.total > 0) return "Pendiente";
  return "";
}

export function DetalleReserva({ r, casa }: { r: Reserva; casa: string }) {
  const { catalogos } = useSesion();
  const inicio = catalogos.inicioContabilidad;
  const filas: [string, string][] = [
    ["Casa", casa],
    ["Canal", nombreCanal(r.canal)],
    ["Estado", NOMBRE_ESTADO[r.estado] ?? r.estado],
    ["Llegada", fecha(r.check_in, true)],
    ["Salida", fecha(r.check_out, true)],
    ["Noches", String(r.noches)],
    ["Huéspedes", [r.adultos ? `${r.adultos} adultos` : "", r.ninos ? `${r.ninos} niños` : ""].filter(Boolean).join(", ") || "Sin dato"],
    ["Reservada el", r.fecha_reserva ? fecha(r.fecha_reserva, true) : ""],
    ["Total", dinero(r.total, r.moneda)],
    ["Comisión", dinero(r.comision, r.moneda)],
    ["Neto a recibir", dinero(r.total - r.comision, r.moneda)],
    ...(r.moneda !== "COP"
      ? ([
          ["TRM", r.trm ? `${tasa(r.trm)}, la del día en que llegó el pago` : "Se escribe al liquidar el pago"],
          ["Neto en pesos", r.neto_cop != null ? pesos(r.neto_cop) : ""],
        ] as [string, string][])
      : []),
    ["Correo", r.email ?? ""],
    ["Teléfono", r.telefono ?? ""],
    ["Contabilidad", estadoContable(r, inicio) || "No aplica"],
    ["Código de la plataforma", r.codigo_plataforma ?? ""],
    ["Origen", r.beds24_id ? `Beds24 #${r.beds24_id}` : r.hospitable_id ? "Hospitable" : "Registrada a mano"],
  ];
  return (
    <div>
      <p className="mb-3 font-display text-xl font-semibold">{r.huesped ?? "Sin nombre"}</p>
      <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-1.5 text-sm">
        {filas
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-gris">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      {r.notas && <p className="mt-3 rounded-md bg-fondo p-3 text-sm">{r.notas}</p>}
    </div>
  );
}

export function FormReservaManual({ onListo }: { onListo: () => void }) {
  const { catalogos } = useSesion();
  const avisar = useAvisar();
  const hoy = hoyISO();
  const [f, setF] = useState({
    propiedad_id: "",
    huesped: "",
    canal: "directo",
    estado: "confirmada",
    check_in: hoy,
    check_out: sumarDias(hoy, 1),
    total: "",
    comision: "0",
    telefono: "",
    notas: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const cambiar = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!f.propiedad_id) return setError("Elige la casa.");
    if (f.check_out <= f.check_in) return setError("La salida debe ser después de la llegada.");
    setGuardando(true);
    const { error: err } = await supabase.from("reservas").insert({
      propiedad_id: f.propiedad_id,
      huesped: f.huesped.trim() || null,
      canal: f.canal,
      estado: f.estado,
      check_in: f.check_in,
      check_out: f.check_out,
      total: Number(f.total || 0),
      comision: Number(f.comision || 0),
      telefono: f.telefono.trim() || null,
      notas: f.notas.trim() || null,
    });
    setGuardando(false);
    if (err) return setError(mensajeError(err));
    avisar("Reserva registrada");
    onListo();
  }

  return (
    <form onSubmit={guardar} className="space-y-3">
      <Aviso tipo="alerta">
        Una reserva registrada aquí no bloquea el calendario de Airbnb ni de Booking. Úsala para reservas que ya bloqueaste allá o para cargar el historial.
      </Aviso>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Campo etiqueta="Casa">
          <select className="campo" value={f.propiedad_id} onChange={cambiar("propiedad_id")}>
            <option value="">Elige una casa</option>
            {catalogos.propiedades.filter((p) => p.activa).map((p) => (
              <option key={p.id} value={p.id}>{p.nombre}</option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Huésped">
          <input className="campo" value={f.huesped} onChange={cambiar("huesped")} />
        </Campo>
        <Campo etiqueta="Llegada">
          <input className="campo" type="date" value={f.check_in} onChange={cambiar("check_in")} />
        </Campo>
        <Campo etiqueta="Salida">
          <input className="campo" type="date" value={f.check_out} onChange={cambiar("check_out")} />
        </Campo>
        <Campo etiqueta="Canal">
          <select className="campo" value={f.canal} onChange={cambiar("canal")}>
            <option value="directo">Directa</option>
            <option value="airbnb">Airbnb</option>
            <option value="booking">Booking.com</option>
            <option value="manual">Otro</option>
          </select>
        </Campo>
        <Campo etiqueta="Estado">
          <select className="campo" value={f.estado} onChange={cambiar("estado")}>
            <option value="confirmada">Confirmada</option>
            <option value="nueva">Nueva</option>
            <option value="bloqueo">Bloqueo</option>
          </select>
        </Campo>
        <Campo etiqueta="Total (COP)">
          <input className="campo num text-left" inputMode="decimal" value={f.total} onChange={cambiar("total")} />
        </Campo>
        <Campo etiqueta="Comisión de la plataforma (COP)">
          <input className="campo num text-left" inputMode="decimal" value={f.comision} onChange={cambiar("comision")} />
        </Campo>
        <Campo etiqueta="Teléfono" className="sm:col-span-2">
          <input className="campo" value={f.telefono} onChange={cambiar("telefono")} />
        </Campo>
        <Campo etiqueta="Notas" className="sm:col-span-2">
          <textarea className="campo" rows={2} value={f.notas} onChange={cambiar("notas")} />
        </Campo>
      </div>
      <div className="flex justify-end pt-2">
        <button className="btn btn-primario" disabled={guardando}>
          {guardando ? "Guardando…" : "Registrar reserva"}
        </button>
      </div>
    </form>
  );
}
