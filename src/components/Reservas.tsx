// Reservas: lo que antes era la página Reservas y ahora vive dentro de Calendarios.
// Sincronizar con Hospitable o Beds24, contabilizar, registrar reservas a mano, la lista del mes y el detalle de una reserva.
import { useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { invocarBeds24, invocarHospitable, mensajeError, supabase } from "../lib/supabase";
import { NOMBRE_ESTADO, deISO, dinero, fecha, finMes, hoyISO, nombreCanal, nombreMes, pesos, sumarDias, tasa } from "../lib/formato";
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
export function ListaReservas({
  mes,
  version,
  propiedadId,
  onCambio,
}: {
  mes: string;
  version: number;
  propiedadId?: string;
  onCambio?: () => void;
}) {
  const { catalogos } = useSesion();
  const [detalle, setDetalle] = useState<Reserva | null>(null);
  const fin = finMes(mes);
  const nombreCasa = new Map(catalogos.propiedades.map((p) => [p.id, p.nombre]));

  const { datos, cargando, error, recargar } = useConsulta(async () => {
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
      <ModalReserva
        r={detalle}
        onCerrar={() => setDetalle(null)}
        onCambio={() => {
          recargar();
          onCambio?.();
        }}
      />
    </Seccion>
  );
}

// Detalle de una reserva con accesos al inbox y al calendario de la casa.
// Las registradas a mano (sin plataforma y sin contabilizar) se pueden editar o eliminar.
export function ModalReserva({ r, onCerrar, onCambio }: { r: Reserva | null; onCerrar: () => void; onCambio?: () => void }) {
  const { catalogos, puede } = useSesion();
  const avisar = useAvisar();
  const { pathname } = useLocation();
  const [modo, setModo] = useState<"ver" | "editar" | "eliminar">("ver");
  const [ocupado, setOcupado] = useState(false);
  const casa = r?.propiedad_id ? catalogos.propiedades.find((p) => p.id === r.propiedad_id)?.nombre : null;
  const manual = Boolean(r && !r.hospitable_id && !r.beds24_id && !r.asiento_id);
  const editable = manual && puede("admin");

  function cerrar() {
    setModo("ver");
    onCerrar();
  }

  const cerradasHosp = r?.noches_cerradas_hospitable?.length ?? 0;

  async function eliminar() {
    if (!r) return;
    setOcupado(true);
    // Primero se vuelven a abrir en Hospitable las noches que Propertia cerró; si falla, la reserva no se borra
    let detalle = "";
    if (cerradasHosp) {
      try {
        detalle = textoBloqueo(await cerrarEnHospitable(r.id, true));
      } catch (e) {
        setOcupado(false);
        return avisar(`No se eliminó: Hospitable no volvió a abrir las noches (${mensajeError(e)}). Inténtalo de nuevo.`, "error");
      }
    }
    const { error } = await supabase.from("reservas").delete().eq("id", r.id);
    setOcupado(false);
    if (error) return avisar(mensajeError(error), "error");
    const base = r.estado === "bloqueo" ? "Bloqueo eliminado" : "Reserva eliminada";
    avisar(detalle ? `${base}: ${detalle}.` : base);
    onCambio?.();
    cerrar();
  }

  async function cerrarNoches() {
    if (!r) return;
    setOcupado(true);
    try {
      const x = await cerrarEnHospitable(r.id);
      avisar(textoBloqueo(x) || "No había noches por cerrar");
      onCambio?.();
      cerrar();
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Modal titulo={modo === "editar" ? "Editar reserva" : "Reserva"} abierto={r !== null} onCerrar={cerrar}>
      {r && modo === "editar" ? (
        <FormReservaManual
          reserva={r}
          onListo={() => {
            onCambio?.();
            cerrar();
          }}
        />
      ) : r ? (
        <>
          <DetalleReserva r={r} casa={casa ?? "Sin casa asignada"} />
          {modo === "eliminar" ? (
            <div className="mt-4 rounded-md border border-salida/30 bg-[#fbeeee] p-3 text-sm">
              <p className="font-medium">
                ¿Eliminar {r.estado === "bloqueo" ? "este bloqueo" : `la reserva de ${r.huesped ?? "este huésped"}`}? Las noches quedan libres en Propertia
                {cerradasHosp ? " y se vuelven a abrir en Airbnb y Booking a través de Hospitable" : ""}.
              </p>
              <div className="mt-2 flex gap-3">
                <button className="btn btn-secundario py-1 text-sm text-salida" onClick={eliminar} disabled={ocupado}>
                  {ocupado ? "Eliminando…" : "Sí, eliminar"}
                </button>
                <button className="text-sm font-medium text-gris hover:text-tinta" onClick={() => setModo("ver")}>
                  No, dejarla
                </button>
              </div>
            </div>
          ) : (
            <p className="mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t border-linea pt-3 text-sm">
              {r.estado !== "bloqueo" && (
                <Link className="font-medium text-puerta hover:underline" to={`/inbox?reserva=${r.id}`} onClick={cerrar}>
                  Abrir la conversación
                </Link>
              )}
              {r.propiedad_id && pathname !== `/calendario/${r.propiedad_id}` && (
                <Link
                  className="font-medium text-puerta hover:underline"
                  to={`/calendario/${r.propiedad_id}?mes=${r.check_in.slice(0, 7)}-01`}
                  onClick={cerrar}
                >
                  Ver el calendario de {casa}
                </Link>
              )}
              {editable && (
                <>
                  <button className="font-medium text-puerta hover:underline" onClick={() => setModo("editar")}>
                    Editar
                  </button>
                  {!cerradasHosp && r.estado !== "cancelada" && r.check_out > hoyISO() && (
                    <button className="font-medium text-puerta hover:underline disabled:opacity-50" onClick={cerrarNoches} disabled={ocupado}>
                      {ocupado ? "Cerrando…" : "Cerrar noches en Airbnb y Booking"}
                    </button>
                  )}
                  <button className="font-medium text-gris hover:text-salida" onClick={() => setModo("eliminar")}>
                    Eliminar
                  </button>
                </>
              )}
            </p>
          )}
        </>
      ) : null}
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
    [
      "Airbnb y Booking",
      r.hospitable_id || r.beds24_id
        ? ""
        : r.noches_cerradas_hospitable?.length
          ? `${nNoches(r.noches_cerradas_hospitable.length)} cerradas por Propertia en Hospitable`
          : "Propertia no ha cerrado noches en Hospitable",
    ],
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

// Resultado de cerrar o abrir noches en Hospitable (acción bloqueo_hospitable)
interface ResultadoBloqueo {
  cerradas: string[];
  ya_cerradas: string[];
  abiertas: string[];
  sin_confirmar: string[];
  no_abiertas: string[];
}

const nNoches = (n: number) => `${n} ${n === 1 ? "noche" : "noches"}`;

export function textoBloqueo(x: ResultadoBloqueo): string {
  const partes: string[] = [];
  if (x.cerradas.length) partes.push(`${nNoches(x.cerradas.length)} cerradas en Airbnb y Booking`);
  if (x.abiertas.length) partes.push(`${nNoches(x.abiertas.length)} abiertas de nuevo en Airbnb y Booking`);
  if (x.sin_confirmar.length) partes.push(`Hospitable recibió el cambio de ${nNoches(x.sin_confirmar.length)} pero aún no lo muestra; revisa en unos minutos`);
  if (x.no_abiertas.length) partes.push(`${nNoches(x.no_abiertas.length)} siguen cerradas porque ya tienen otra reserva o cambiaron en Hospitable`);
  if (!partes.length && x.ya_cerradas.length) partes.push("esas noches ya estaban cerradas en Hospitable");
  return partes.join(". ");
}

export function cerrarEnHospitable(reservaId: string, liberar = false) {
  return invocarHospitable<ResultadoBloqueo>({ accion: "bloqueo_hospitable", reserva_id: reservaId, liberar });
}

// Lee montos escritos a la colombiana o a la gringa: "1.250.000", "1.250.000,50", "1250000.5"
export function leerMonto(texto: string): number {
  const t = String(texto ?? "").trim().replace(/\s|\$|COP|USD/gi, "");
  if (!t) return 0;
  const normal = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, "") : t;
  return Number(normal);
}

const ESTADOS_OCUPAN = ["confirmada", "nueva", "solicitud", "bloqueo"];

// Registrar o editar una reserva hecha fuera de las plataformas (directa, de otro canal o un bloqueo).
// Desde el calendario de una casa llega con la casa y las fechas puestas.
export function FormReservaManual({
  onListo,
  inicial,
  reserva,
}: {
  onListo: () => void;
  inicial?: { propiedad_id?: string; check_in?: string; check_out?: string };
  reserva?: Reserva;
}) {
  const { catalogos } = useSesion();
  const avisar = useAvisar();
  const hoy = hoyISO();
  const [f, setF] = useState({
    propiedad_id: reserva?.propiedad_id ?? inicial?.propiedad_id ?? "",
    huesped: reserva?.huesped ?? "",
    canal: reserva?.canal ?? "directo",
    estado: reserva?.estado ?? "confirmada",
    check_in: reserva?.check_in ?? inicial?.check_in ?? hoy,
    check_out: reserva?.check_out ?? inicial?.check_out ?? sumarDias(inicial?.check_in ?? hoy, 1),
    adultos: reserva?.adultos != null ? String(reserva.adultos) : "",
    ninos: reserva?.ninos != null ? String(reserva.ninos) : "",
    moneda: reserva?.moneda ?? "USD",
    total: reserva ? String(reserva.total) : "",
    comision: reserva ? String(reserva.comision) : "0",
    telefono: reserva?.telefono ?? "",
    email: reserva?.email ?? "",
    notas: reserva?.notas ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  // Cerrar las noches en Hospitable (y así en Airbnb y Booking) al guardar
  const previas = reserva?.noches_cerradas_hospitable?.length ?? 0;
  const [cerrarHosp, setCerrarHosp] = useState(true);
  const cambiar = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const bloqueo = f.estado === "bloqueo";
  const noches = f.check_out > f.check_in ? Math.round((deISO(f.check_out).getTime() - deISO(f.check_in).getTime()) / 86_400_000) : 0;
  const casa = catalogos.propiedades.find((p) => p.id === f.propiedad_id);

  // Lo que dice el calendario de esas noches: reservas que se cruzan y si siguen a la venta en las plataformas
  const revision = useConsulta(async () => {
    if (!f.propiedad_id || !(f.check_out > f.check_in)) return null;
    let q = supabase
      .from("reservas")
      .select("id, huesped, check_in, check_out, estado")
      .eq("propiedad_id", f.propiedad_id)
      .in("estado", ESTADOS_OCUPAN)
      .lt("check_in", f.check_out)
      .gt("check_out", f.check_in);
    if (reserva) q = q.neq("id", reserva.id);
    const [cruces, tarifas] = await Promise.all([
      q,
      supabase
        .from("tarifas")
        .select("fecha, disponible")
        .eq("propiedad_id", f.propiedad_id)
        .gte("fecha", f.check_in)
        .lt("fecha", f.check_out),
    ]);
    const t = (datosDe(tarifas) as { fecha: string; disponible: boolean }[]) ?? [];
    return {
      cruces: datosDe(cruces) as Pick<Reserva, "id" | "huesped" | "check_in" | "check_out" | "estado">[],
      aLaVenta: t.filter((x) => x.disponible).length,
      conDato: t.length,
    };
  }, [f.propiedad_id, f.check_in, f.check_out, reserva?.id]);

  const cruces = revision.datos?.cruces ?? [];

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!f.propiedad_id) return setError("Elige la casa.");
    if (f.check_out <= f.check_in) return setError("La salida debe ser después de la llegada.");
    if (cruces.length) return setError("Esas noches ya están ocupadas en esta casa. Cambia las fechas.");
    const total = bloqueo ? 0 : leerMonto(f.total);
    const comision = bloqueo ? 0 : leerMonto(f.comision);
    if (!Number.isFinite(total) || total < 0) return setError("Revisa el total.");
    if (!Number.isFinite(comision) || comision < 0 || comision > total) return setError("La comisión no puede ser mayor que el total.");
    setGuardando(true);
    const fila = {
      propiedad_id: f.propiedad_id,
      huesped: f.huesped.trim() || null,
      canal: bloqueo ? "manual" : f.canal,
      estado: f.estado,
      check_in: f.check_in,
      check_out: f.check_out,
      adultos: f.adultos ? Number(f.adultos) : null,
      ninos: f.ninos ? Number(f.ninos) : null,
      moneda: f.moneda,
      total,
      comision,
      telefono: f.telefono.trim() || null,
      email: f.email.trim() || null,
      notas: f.notas.trim() || null,
    };
    const { data: guardada, error: err } = reserva
      ? await supabase.from("reservas").update(fila).eq("id", reserva.id).select("id").single()
      : await supabase.from("reservas").insert(fila).select("id").single();
    if (err || !guardada) {
      setGuardando(false);
      return setError(mensajeError(err ?? new Error("No se pudo guardar")));
    }
    const base = reserva ? "Reserva actualizada" : bloqueo ? "Noches bloqueadas en Propertia" : "Reserva registrada";
    const enlazada = Boolean(revision.datos && revision.datos.conDato > 0);
    const aLaVenta = revision.datos?.aLaVenta ?? 0;
    const tocaHospitable = enlazada && (cerrarHosp ? aLaVenta > 0 || previas > 0 : previas > 0);
    if (tocaHospitable) {
      try {
        const x = await cerrarEnHospitable(guardada.id, !cerrarHosp);
        const detalle = textoBloqueo(x);
        avisar(detalle ? `${base}: ${detalle}.` : base);
      } catch (e) {
        avisar(`${base} en Propertia, pero Hospitable no hizo el cambio: ${mensajeError(e)}`, "error");
      }
    } else {
      avisar(base);
    }
    setGuardando(false);
    onListo();
  }

  return (
    <form onSubmit={guardar} className="space-y-3">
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
        <Campo etiqueta="Tipo">
          <select className="campo" value={f.estado} onChange={cambiar("estado")}>
            <option value="confirmada">Reserva confirmada</option>
            <option value="nueva">Reserva por confirmar</option>
            <option value="bloqueo">Bloqueo (mantenimiento, uso propio)</option>
          </select>
        </Campo>
        <Campo etiqueta="Llegada">
          <input className="campo" type="date" value={f.check_in} onChange={cambiar("check_in")} required />
        </Campo>
        <Campo etiqueta="Salida" ayuda={noches ? `${noches} ${noches === 1 ? "noche" : "noches"}` : undefined}>
          <input className="campo" type="date" value={f.check_out} min={sumarDias(f.check_in, 1)} onChange={cambiar("check_out")} required />
        </Campo>
      </div>

      {cruces.length > 0 && (
        <Aviso tipo="error">
          Se cruza con{" "}
          {cruces
            .map((c) => `${c.estado === "bloqueo" ? "un bloqueo" : c.huesped ?? "una reserva"} (${fecha(c.check_in)} a ${fecha(c.check_out)})`)
            .join(", ")}
          .
        </Aviso>
      )}
      {!cruces.length && revision.datos && revision.datos.conDato > 0 && (
        revision.datos.aLaVenta > 0 ? (
          <Aviso tipo="alerta">
            <p>
              {revision.datos.aLaVenta === revision.datos.conDato ? "Estas noches siguen" : `${revision.datos.aLaVenta} de estas noches siguen`} a la venta en Airbnb y
              Booking.
            </p>
            <label className="mt-2 flex cursor-pointer items-start gap-2 font-medium text-tinta">
              <input type="checkbox" className="mt-1" checked={cerrarHosp} onChange={(e) => setCerrarHosp(e.target.checked)} />
              <span>Cerrarlas en Hospitable al guardar, para que nadie más las reserve en Airbnb ni Booking</span>
            </label>
            {!cerrarHosp && (
              <p className="mt-1">
                Si no las cierras aquí, ciérralas en el{" "}
                <a href="https://my.hospitable.com/calendar" target="_blank" rel="noreferrer" className="font-semibold underline">
                  calendario de Hospitable
                </a>
                .
              </p>
            )}
          </Aviso>
        ) : previas > 0 ? (
          <Aviso tipo="ok">
            <p>Propertia cerró estas noches en Hospitable para esta reserva.</p>
            <label className="mt-2 flex cursor-pointer items-start gap-2 font-medium text-tinta">
              <input type="checkbox" className="mt-1" checked={cerrarHosp} onChange={(e) => setCerrarHosp(e.target.checked)} />
              <span>Mantenerlas cerradas en Airbnb y Booking</span>
            </label>
          </Aviso>
        ) : (
          <Aviso tipo="ok">Estas noches ya están cerradas en Hospitable{casa ? ` para ${casa.nombre}` : ""}.</Aviso>
        )
      )}

      {!bloqueo && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo etiqueta="Huésped">
            <input className="campo" value={f.huesped} onChange={cambiar("huesped")} required={!bloqueo} />
          </Campo>
          <Campo etiqueta="Canal">
            <select className="campo" value={f.canal} onChange={cambiar("canal")}>
              <option value="directo">Directa</option>
              <option value="airbnb">Airbnb</option>
              <option value="booking">Booking.com</option>
              <option value="vrbo">Vrbo</option>
              <option value="manual">Otro</option>
            </select>
          </Campo>
          <div className="grid grid-cols-2 gap-3">
            <Campo etiqueta="Adultos">
              <input className="campo" type="number" min={0} value={f.adultos} onChange={cambiar("adultos")} />
            </Campo>
            <Campo etiqueta="Niños">
              <input className="campo" type="number" min={0} value={f.ninos} onChange={cambiar("ninos")} />
            </Campo>
          </div>
          <Campo etiqueta="Moneda" ayuda={f.moneda === "COP" ? "Se contabiliza el día de llegada." : "Se registra al liquidar el pago con la TRM del banco."}>
            <select className="campo" value={f.moneda} onChange={cambiar("moneda")}>
              <option value="USD">Dólares (USD)</option>
              <option value="COP">Pesos (COP)</option>
            </select>
          </Campo>
          <Campo etiqueta={`Total (${f.moneda})`}>
            <input className="campo" inputMode="decimal" placeholder="0" value={f.total} onChange={cambiar("total")} />
          </Campo>
          <Campo etiqueta={`Comisión de la plataforma (${f.moneda})`} ayuda="0 si es directa.">
            <input className="campo" inputMode="decimal" placeholder="0" value={f.comision} onChange={cambiar("comision")} />
          </Campo>
          <Campo etiqueta="Teléfono">
            <input className="campo" type="tel" value={f.telefono} onChange={cambiar("telefono")} />
          </Campo>
          <Campo etiqueta="Correo">
            <input className="campo" type="email" value={f.email} onChange={cambiar("email")} />
          </Campo>
        </div>
      )}
      <Campo etiqueta="Notas">
        <textarea className="campo" rows={2} value={f.notas} onChange={cambiar("notas")} />
      </Campo>
      <div className="flex justify-end pt-1">
        <button className="btn btn-primario" disabled={guardando || cruces.length > 0}>
          {guardando ? "Guardando…" : reserva ? "Guardar cambios" : bloqueo ? "Bloquear noches" : "Registrar reserva"}
        </button>
      </div>
    </form>
  );
}
