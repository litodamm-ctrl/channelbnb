import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { invocarBeds24, invocarHospitable, mensajeError, supabase } from "../lib/supabase";
import {
  NOMBRE_ESTADO,
  colorFachada,
  deISO,
  dinero,
  fecha,
  fechaHora,
  finMes,
  hoyISO,
  tasa,
  inicioMes,
  nombreCanal,
  nombreMes,
  pesos,
  sumarDias,
} from "../lib/formato";
import type { Reserva } from "../lib/tipos";
import { Aviso, Campo, Cargando, EncabezadoPagina, Modal, Seccion, SelectorMes, Vacio, useAvisar } from "../components/ui";

interface EstadoBeds24 {
  conectado: boolean;
  ultima_sync: string | null;
}

export default function Reservas() {
  const { catalogos, puede } = useSesion();
  const avisar = useAvisar();
  const [mes, setMes] = useState(inicioMes(hoyISO()));
  const [detalle, setDetalle] = useState<Reserva | null>(null);
  const [manual, setManual] = useState(false);
  const [ocupado, setOcupado] = useState<"sync" | "contab" | null>(null);

  const inicio = mes;
  const fin = finMes(mes);
  const dias = deISO(fin).getDate();

  const { datos, cargando, error, recargar } = useConsulta(async () => {
    const r = await supabase
      .from("reservas")
      .select("*")
      .lte("check_in", fin)
      .gt("check_out", inicio)
      .order("check_in");
    return datosDe(r) as Reserva[];
  }, [mes]);

  const beds24 = useConsulta<EstadoBeds24 | null>(
    () => invocarBeds24<EstadoBeds24>({ accion: "estado" }).catch(() => null),
    []
  );
  const hospitable = useConsulta<EstadoBeds24 | null>(
    () => invocarHospitable<EstadoBeds24>({ accion: "estado" }).catch(() => null),
    []
  );
  const conectado = Boolean(beds24.datos?.conectado || hospitable.datos?.conectado);
  const fuente = beds24.datos?.conectado ? "Beds24" : "Hospitable";
  const ultimaSync = [beds24.datos?.ultima_sync, hospitable.datos?.ultima_sync].filter(Boolean).sort().pop() ?? null;

  const propiedades = catalogos.propiedades.filter((p) => p.activa);
  const indiceCasa = new Map(catalogos.propiedades.map((p, i) => [p.id, i]));
  const nombreCasa = new Map(catalogos.propiedades.map((p) => [p.id, p.nombre]));

  const visibles = (datos ?? []).filter((r) => r.estado !== "cancelada" && r.estado !== "consulta");
  const porCasa = useMemo(() => {
    const m = new Map<string, Reserva[]>();
    for (const r of visibles) {
      const k = r.propiedad_id ?? "sin";
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return m;
  }, [visibles]);

  async function sincronizar() {
    setOcupado("sync");
    try {
      let recibidas = 0;
      let errorTrm: string | null = null;
      if (hospitable.datos?.conectado) {
        const r = await invocarHospitable<{ reservas_recibidas: number; trm_error?: string | null }>({ accion: "sincronizar" });
        recibidas += r.reservas_recibidas;
        errorTrm = r.trm_error ?? null;
      }
      if (beds24.datos?.conectado) {
        const r = await invocarBeds24<{ reservas_recibidas: number }>({ accion: "sincronizar" });
        recibidas += r.reservas_recibidas;
      }
      avisar(`Sincronizado: ${recibidas} reservas recibidas`);
      if (errorTrm) avisar(`No se pudo actualizar la TRM (${errorTrm}). Las reservas en dólares nuevas esperarán a la próxima sincronización.`, "error");
      recargar();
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
      recargar();
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setOcupado(null);
    }
  }

  const hoy = hoyISO();
  const diasMes = Array.from({ length: dias }, (_, i) => sumarDias(inicio, i));

  return (
    <div>
      <EncabezadoPagina
        titulo="Reservas"
        descripcion="Calendario de las casas. Las reservas llegan desde Hospitable o Beds24. Las de pesos se contabilizan el día de llegada; las de dólares, cuando se liquida el pago."
        acciones={
          <>
            {puede("admin") && (
              <button className="btn btn-secundario" onClick={() => setManual(true)}>
                Registrar reserva manual
              </button>
            )}
            <button className="btn btn-secundario" onClick={contabilizar} disabled={ocupado !== null}>
              {ocupado === "contab" ? "Contabilizando…" : "Contabilizar reservas"}
            </button>
            <button className="btn btn-primario" onClick={sincronizar} disabled={ocupado !== null || !conectado}>
              {ocupado === "sync" ? "Sincronizando…" : `Sincronizar con ${fuente}`}
            </button>
          </>
        }
      />

      {!beds24.cargando && !hospitable.cargando && !conectado && (
        <div className="mb-4">
          <Aviso tipo="info">
            Todavía no hay una fuente de reservas conectada (Hospitable o Beds24).{" "}
            {puede("admin") ? (
              <Link to="/configuracion" className="font-semibold underline">Conéctalo en Configuración</Link>
            ) : (
              "Pídele a un administrador que lo conecte."
            )}
          </Aviso>
        </div>
      )}
      {ultimaSync && (
        <p className="mb-3 text-sm text-gris">Última sincronización con {fuente}: {fechaHora(ultimaSync)}</p>
      )}
      {error && <Aviso tipo="error">{error}</Aviso>}

      <Seccion
        titulo={<SelectorMes mes={mes} onCambio={setMes} etiqueta={nombreMes(mes)} />}
        acciones={
          <button className="text-sm font-medium text-puerta hover:underline" onClick={() => setMes(inicioMes(hoy))}>
            Ir a hoy
          </button>
        }
      >
        {cargando && !datos ? (
          <Cargando />
        ) : (
          <div className="overflow-x-auto">
            <div style={{ minWidth: `${9 + dias * 1.75}rem` }}>
              {/* Encabezado de días */}
              <div className="grid border-b border-linea" style={{ gridTemplateColumns: `9rem repeat(${dias}, 1fr)` }}>
                <div className="sticky left-0 z-10 bg-white" />
                {diasMes.map((d) => {
                  const dia = deISO(d);
                  const finde = dia.getDay() === 0 || dia.getDay() === 6;
                  return (
                    <div
                      key={d}
                      className={`py-1.5 text-center text-xs ${d === hoy ? "font-bold text-puerta" : finde ? "text-tinta" : "text-gris"}`}
                    >
                      <span className="block">{"DLMMJVS"[dia.getDay()]}</span>
                      <span className="num block text-center text-[0.8rem]">{dia.getDate()}</span>
                    </div>
                  );
                })}
              </div>

              {/* Una fila por casa */}
              {[...propiedades.map((p) => ({ id: p.id, nombre: p.nombre })), ...(porCasa.has("sin") ? [{ id: "sin", nombre: "Sin casa asignada" }] : [])].map((p) => (
                <div
                  key={p.id}
                  className="grid border-b border-[#eef1f3] last:border-b-0"
                  style={{ gridTemplateColumns: `9rem 1fr` }}
                >
                  <div className="sticky left-0 z-10 flex items-center gap-2 bg-white px-3 py-2.5 text-sm font-medium">
                    <span
                      className="h-3 w-3 shrink-0 rounded-sm"
                      style={{ background: p.id === "sin" ? "#aab3bd" : colorFachada(indiceCasa.get(p.id) ?? 0) }}
                    />
                    <span className="truncate">{p.nombre}</span>
                  </div>
                  <div className="relative h-11">
                    {/* Fondo: fines de semana y hoy */}
                    <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${dias}, 1fr)` }}>
                      {diasMes.map((d) => {
                        const dow = deISO(d).getDay();
                        return (
                          <div
                            key={d}
                            className={`border-l border-[#f0f2f4] ${dow === 0 || dow === 6 ? "bg-[#f8f9fa]" : ""} ${d === hoy ? "bg-[#fdf3dc]" : ""}`}
                          />
                        );
                      })}
                    </div>
                    {(porCasa.get(p.id) ?? []).map((r) => {
                      const desde = Math.max(0, (deISO(r.check_in).getTime() - deISO(inicio).getTime()) / 86_400_000 + 0.5);
                      const hasta = Math.min(dias, (deISO(r.check_out).getTime() - deISO(inicio).getTime()) / 86_400_000 + 0.5);
                      if (hasta <= desde) return null;
                      const color = p.id === "sin" ? "#7d8792" : colorFachada(indiceCasa.get(p.id) ?? 0);
                      const tentativa = r.estado !== "confirmada";
                      return (
                        <button
                          key={r.id}
                          onClick={() => setDetalle(r)}
                          title={`${r.huesped ?? "Sin nombre"} · ${fecha(r.check_in)} a ${fecha(r.check_out)}`}
                          className="absolute top-1.5 flex h-8 items-center overflow-hidden rounded-md px-2 text-left text-xs font-semibold text-white"
                          style={{
                            left: `calc(${(desde / dias) * 100}% + 1px)`,
                            width: `calc(${((hasta - desde) / dias) * 100}% - 2px)`,
                            background: r.estado === "bloqueo"
                              ? "repeating-linear-gradient(45deg,#9aa3ad 0 6px,#b4bbc3 6px 12px)"
                              : tentativa
                                ? "white"
                                : color,
                            color: tentativa && r.estado !== "bloqueo" ? color : undefined,
                            border: tentativa && r.estado !== "bloqueo" ? `2px dashed ${color}` : undefined,
                          }}
                        >
                          <span className="truncate">{r.estado === "bloqueo" ? "Bloqueo" : r.huesped ?? "Sin nombre"}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Seccion>

      <p className="mt-2 text-xs text-gris">
        Barra llena: confirmada. Barra punteada: nueva o en solicitud. Rayada: bloqueo de calendario.
      </p>

      <Seccion titulo={`Reservas de ${nombreMes(mes).toLowerCase()}`} className="mt-6">
        {datos && datos.length === 0 ? (
          <Vacio>No hay reservas en este mes.</Vacio>
        ) : (
          <div className="overflow-x-auto">
            <table className="tabla">
              <thead>
                <tr>
                  <th>Huésped</th>
                  <th>Casa</th>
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
                    <td className="font-medium">{r.huesped ?? "Sin nombre"}</td>
                    <td>{(r.propiedad_id && nombreCasa.get(r.propiedad_id)) || <span className="text-salida">Sin asignar</span>}</td>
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
      </Seccion>

      <Modal titulo="Reserva" abierto={detalle !== null} onCerrar={() => setDetalle(null)}>
        {detalle && <DetalleReserva r={detalle} casa={(detalle.propiedad_id && nombreCasa.get(detalle.propiedad_id)) || "Sin casa asignada"} />}
      </Modal>

      <Modal titulo="Registrar reserva manual" abierto={manual} onCerrar={() => setManual(false)}>
        <FormReservaManual
          onListo={() => {
            setManual(false);
            recargar();
          }}
        />
      </Modal>
    </div>
  );
}

function estadoContable(r: Reserva, inicio: string) {
  if (r.asiento_reversa_id) return "Reversada";
  if (r.asiento_id && r.cobro_movimiento_id) return r.moneda === "COP" ? "Cobrada" : "Liquidada";
  if (r.asiento_id) return "Contabilizada";
  if (r.check_in < inicio) return "Antes del inicio";
  if (r.moneda !== "COP" && r.estado === "confirmada" && r.total > 0) return r.check_in <= hoyISO() ? "Por liquidar" : "";
  if (r.estado === "confirmada" && r.total > 0) return "Pendiente";
  return "";
}

function DetalleReserva({ r, casa }: { r: Reserva; casa: string }) {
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
          ["Neto en pesos", r.neto_cop !== null ? pesos(r.neto_cop) : ""],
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

function FormReservaManual({ onListo }: { onListo: () => void }) {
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
