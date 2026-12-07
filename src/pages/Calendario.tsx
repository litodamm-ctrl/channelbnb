import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { mensajeError, supabase } from "../lib/supabase";
import {
  NOMBRE_CANAL,
  NOMBRE_ESTADO,
  colorFachada,
  deISO,
  dinero,
  fecha,
  hoyISO,
  inicioMes,
  nombreMes,
  sumarDias,
  sumarMeses,
} from "../lib/formato";
import type { PrecioCasa, Reserva, Tarifa } from "../lib/tipos";
import { Aviso, Campo, Cargando, EncabezadoPagina, Modal, Pestanas, Seccion, Vacio, useAvisar } from "../components/ui";

type Vista = "ocupacion" | "precios";

const DIAS_CORTOS = ["D", "L", "M", "M", "J", "V", "S"];

function diasDelMes(mes: string): string[] {
  const fin = deISO(sumarDias(inicioMes(sumarMeses(mes, 1)), -1)).getDate();
  return Array.from({ length: fin }, (_, i) => `${mes.slice(0, 7)}-${String(i + 1).padStart(2, "0")}`);
}

export default function Calendario() {
  const [vista, setVista] = useState<Vista>("ocupacion");
  return (
    <div>
      <EncabezadoPagina
        titulo="Calendario"
        descripcion="La ocupación y el precio por noche de todas las casas, como en Hospitable. Los precios se traen al sincronizar."
      />
      <Pestanas
        valor={vista}
        onCambio={setVista}
        opciones={[
          { valor: "ocupacion", etiqueta: "Ocupación" },
          { valor: "precios", etiqueta: "Precios" },
        ]}
      />
      {vista === "ocupacion" ? <Ocupacion /> : <Precios />}
    </div>
  );
}

// ---------- Ocupación ----------

function Ocupacion() {
  const { catalogos } = useSesion();
  const hoy = hoyISO();
  const [mes, setMes] = useState(inicioMes(hoy));
  const [abierta, setAbierta] = useState<Reserva | null>(null);
  const casas = catalogos.propiedades.filter((p) => p.activa);
  const dias = useMemo(() => diasDelMes(mes), [mes]);
  const desde = dias[0];
  const hasta = dias[dias.length - 1];

  const { datos, cargando, error } = useConsulta(async () => {
    const [r, t] = await Promise.all([
      supabase
        .from("reservas")
        .select("*")
        .in("estado", ["confirmada", "bloqueo", "solicitud", "nueva"])
        .lte("check_in", hasta)
        .gt("check_out", desde)
        .order("check_in"),
      supabase.from("tarifas").select("*").gte("fecha", desde).lte("fecha", hasta),
    ]);
    return { reservas: datosDe(r) as Reserva[], tarifas: datosDe(t) as Tarifa[] };
  }, [desde, hasta]);

  const tarifaDe = useMemo(() => {
    const m = new Map<string, Tarifa>();
    for (const t of datos?.tarifas ?? []) m.set(`${t.propiedad_id}:${t.fecha}`, t);
    return m;
  }, [datos?.tarifas]);

  const ocupadosPorCasa = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of datos?.reservas ?? []) {
      if (r.estado !== "confirmada" || !r.propiedad_id) continue;
      let d = r.check_in < desde ? desde : r.check_in;
      const fin = r.check_out <= hasta ? r.check_out : sumarDias(hasta, 1);
      while (d < fin) {
        m.set(r.propiedad_id, (m.get(r.propiedad_id) ?? 0) + 1);
        d = sumarDias(d, 1);
      }
    }
    return m;
  }, [datos?.reservas, desde, hasta]);

  return (
    <Seccion
      titulo={
        <span className="flex items-center gap-2 font-display text-lg font-semibold">
          <button className="btn btn-secundario px-2 py-1 text-sm" onClick={() => setMes(sumarMeses(mes, -1))} aria-label="Mes anterior">
            ←
          </button>
          <span className="inline-block min-w-40 text-center first-letter:uppercase">{nombreMes(mes)}</span>
          <button className="btn btn-secundario px-2 py-1 text-sm" onClick={() => setMes(sumarMeses(mes, 1))} aria-label="Mes siguiente">
            →
          </button>
        </span>
      }
      acciones={
        <span className="flex items-center gap-3 text-xs text-gris">
          <button className="btn btn-secundario py-1 text-sm" onClick={() => setMes(inicioMes(hoy))}>
            Hoy
          </button>
          <span className="hidden items-center gap-3 sm:flex">
            <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-puerta" /> Reserva</span>
            <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-[#e8c35a]" /> Solicitud</span>
            <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-[#c8ccd2]" /> Bloqueado</span>
          </span>
        </span>
      }
    >
      {error && <div className="p-4"><Aviso tipo="error">{error}</Aviso></div>}
      {cargando && !datos ? (
        <Cargando />
      ) : !casas.length ? (
        <Vacio>No hay casas activas.</Vacio>
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[64rem] px-3 pb-4 pt-2">
            {/* Encabezado de días */}
            <div className="grid" style={{ gridTemplateColumns: `9rem repeat(${dias.length}, minmax(0, 1fr))` }}>
              <span />
              {dias.map((d) => {
                const esHoy = d === hoy;
                return (
                  <span key={d} className={`pb-1 text-center text-[0.65rem] leading-tight ${esHoy ? "font-bold text-puerta" : "text-gris"}`}>
                    {DIAS_CORTOS[deISO(d).getDay()]}
                    <span className={`mx-auto mt-0.5 block w-5 rounded-full ${esHoy ? "bg-puerta text-white" : ""}`}>{Number(d.slice(8))}</span>
                  </span>
                );
              })}
            </div>

            {casas.map((casa, i) => {
              const ocupadas = ocupadosPorCasa.get(casa.id) ?? 0;
              const reservas = (datos?.reservas ?? []).filter((r) => r.propiedad_id === casa.id);
              return (
                <div
                  key={casa.id}
                  className="relative grid items-stretch border-t border-linea"
                  style={{ gridTemplateColumns: `9rem repeat(${dias.length}, minmax(0, 1fr))`, minHeight: "3.4rem" }}
                >
                  <span className="flex flex-col justify-center py-1 pr-2">
                    <span className="flex items-center gap-1.5 truncate text-sm font-medium">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colorFachada(i) }} />
                      {casa.nombre}
                    </span>
                    <span className="text-xs text-gris">{Math.round((ocupadas / dias.length) * 100)}% ocupada</span>
                  </span>

                  {/* Celdas: precio por noche o día no disponible */}
                  {dias.map((d) => {
                    const t = tarifaDe.get(`${casa.id}:${d}`);
                    const bloqueado = t && !t.disponible && !t.reserva_externa;
                    return (
                      <span
                        key={d}
                        className={`flex items-end justify-center border-l border-linea/60 pb-0.5 text-[0.6rem] ${
                          d === hoy ? "bg-[#f3f7fb]" : ""
                        } ${bloqueado ? "bg-[repeating-linear-gradient(135deg,#eceef1,#eceef1_4px,#f7f8f9_4px,#f7f8f9_8px)]" : ""}`}
                        title={bloqueado ? `Bloqueado${t?.motivo ? ` (${t.motivo})` : ""}` : undefined}
                      >
                        {t?.precio != null && t.disponible ? (
                          <span className="text-gris">{t.moneda === "USD" ? "$" : ""}{Math.round(t.precio)}</span>
                        ) : null}
                      </span>
                    );
                  })}

                  {/* Barras de reservas: de mediodía de llegada a mediodía de salida, como en Hospitable */}
                  <div className="pointer-events-none absolute inset-y-0 right-0" style={{ left: "9rem" }}>
                    {reservas.map((r) => {
                      if (r.check_in > hasta || r.check_out <= desde) return null;
                      const n = dias.length;
                      const empieza = r.check_in >= desde;
                      const termina = r.check_out <= hasta;
                      const ini = empieza ? (dias.indexOf(r.check_in) + 0.5) / n : 0;
                      const fin = termina ? (dias.indexOf(r.check_out) + 0.5) / n : 1;
                      if (fin <= ini) return null;
                      const estilo =
                        r.estado === "bloqueo"
                          ? "bg-[#c8ccd2] text-tinta"
                          : r.estado === "confirmada"
                            ? "bg-puerta text-white hover:brightness-125"
                            : "bg-[#e8c35a] text-tinta hover:brightness-105";
                      return (
                        <button
                          key={r.id}
                          onClick={() => r.estado !== "bloqueo" && setAbierta(r)}
                          className={`pointer-events-auto absolute top-1/2 flex h-7 -translate-y-1/2 items-center overflow-hidden px-2 text-xs font-medium shadow-sm ${estilo} ${
                            empieza ? "rounded-l-full" : ""
                          } ${termina ? "rounded-r-full" : ""} ${r.estado === "bloqueo" ? "cursor-default" : ""}`}
                          style={{ left: `calc(${ini * 100}% + 1px)`, width: `calc(${(fin - ini) * 100}% - 2px)` }}
                          title={`${r.estado === "bloqueo" ? "Bloqueado" : r.huesped ?? "Reserva"}: ${fecha(r.check_in)} a ${fecha(r.check_out)}`}
                        >
                          <span className="truncate">{r.estado === "bloqueo" ? "Bloqueado" : r.huesped ?? "Reserva"}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <Modal titulo={abierta?.huesped ?? "Reserva"} abierto={abierta !== null} onCerrar={() => setAbierta(null)}>
        {abierta && (
          <div className="space-y-1.5 text-sm">
            <p className="text-gris">
              {catalogos.propiedades.find((p) => p.id === abierta.propiedad_id)?.nombre ?? "Sin casa"}, {NOMBRE_CANAL[abierta.canal] ?? abierta.canal},{" "}
              {(NOMBRE_ESTADO[abierta.estado] ?? abierta.estado).toLowerCase()}
            </p>
            <p>
              {fecha(abierta.check_in, true)} a {fecha(abierta.check_out, true)}, {abierta.noches} {abierta.noches === 1 ? "noche" : "noches"}
              {abierta.adultos ? `, ${abierta.adultos + (abierta.ninos ?? 0)} huéspedes` : ""}
            </p>
            {abierta.total > 0 && (
              <p>
                Total {dinero(abierta.total, abierta.moneda)}, comisión {dinero(abierta.comision, abierta.moneda)}
              </p>
            )}
            <p className="flex gap-4 pt-2">
              <Link className="font-medium text-puerta hover:underline" to="/reservas">
                Ver en Reservas
              </Link>
              <Link className="font-medium text-puerta hover:underline" to="/inbox">
                Abrir en el Inbox
              </Link>
            </p>
          </div>
        )}
      </Modal>
    </Seccion>
  );
}

// ---------- Precios dinámicos ----------

const CONFIG_VACIA = { base: "", moneda: "USD", minimo: "", maximo: "", fin_semana_pct: "0" };

function Precios() {
  const { catalogos, puede } = useSesion();
  const avisar = useAvisar();
  const casas = catalogos.propiedades.filter((p) => p.activa);
  const [casa, setCasa] = useState(casas[0]?.id ?? "");
  const [f, setF] = useState<typeof CONFIG_VACIA>(CONFIG_VACIA);
  const [temporadas, setTemporadas] = useState<{ nombre: string; desde: string; hasta: string; pct: string }[]>([]);
  const [ultima, setUltima] = useState({ dias: "", pct: "" });
  const [guardando, setGuardando] = useState(false);
  const admin = puede("admin");
  const hoy = hoyISO();

  const { datos, cargando, recargar } = useConsulta(async () => {
    const [p, t] = await Promise.all([
      supabase.from("precios").select("*").eq("propiedad_id", casa).maybeSingle(),
      supabase.from("tarifas").select("*").eq("propiedad_id", casa).gte("fecha", hoy).lte("fecha", sumarDias(hoy, 59)).order("fecha"),
    ]);
    const config = datosDe(p) as PrecioCasa | null;
    setF(
      config
        ? {
            base: String(config.base),
            moneda: config.moneda,
            minimo: config.minimo != null ? String(config.minimo) : "",
            maximo: config.maximo != null ? String(config.maximo) : "",
            fin_semana_pct: String(config.fin_semana_pct ?? 0),
          }
        : CONFIG_VACIA
    );
    setTemporadas((config?.temporadas ?? []).map((t) => ({ ...t, pct: String(t.pct) })));
    setUltima({ dias: config?.ultima_hora?.dias != null ? String(config.ultima_hora.dias) : "", pct: config?.ultima_hora?.pct != null ? String(config.ultima_hora.pct) : "" });
    return { config, tarifas: datosDe(t) as Tarifa[] };
  }, [casa]);

  function sugerido(fechaISO: string): number | null {
    const base = Number(f.base);
    if (!base) return null;
    let precio = base;
    const dia = deISO(fechaISO).getDay();
    if (dia === 5 || dia === 6) precio *= 1 + (Number(f.fin_semana_pct) || 0) / 100;
    for (const t of temporadas) {
      if (t.desde && t.hasta && fechaISO >= t.desde && fechaISO <= t.hasta) precio *= 1 + (Number(t.pct) || 0) / 100;
    }
    const dias = Number(ultima.dias);
    const pct = Number(ultima.pct);
    if (dias > 0 && pct > 0) {
      const faltan = Math.round((deISO(fechaISO).getTime() - deISO(hoy).getTime()) / 86_400_000);
      if (faltan <= dias) precio *= 1 - pct / 100;
    }
    if (f.minimo && precio < Number(f.minimo)) precio = Number(f.minimo);
    if (f.maximo && precio > Number(f.maximo)) precio = Number(f.maximo);
    return Math.round(precio);
  }

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setGuardando(true);
    const fila = {
      propiedad_id: casa,
      base: Number(f.base),
      moneda: f.moneda,
      minimo: f.minimo ? Number(f.minimo) : null,
      maximo: f.maximo ? Number(f.maximo) : null,
      fin_semana_pct: Number(f.fin_semana_pct) || 0,
      temporadas: temporadas
        .filter((t) => t.nombre.trim() && t.desde && t.hasta)
        .map((t) => ({ nombre: t.nombre.trim(), desde: t.desde, hasta: t.hasta, pct: Number(t.pct) || 0 })),
      ultima_hora: Number(ultima.dias) > 0 && Number(ultima.pct) > 0 ? { dias: Number(ultima.dias), pct: Number(ultima.pct) } : {},
      actualizado_en: new Date().toISOString(),
    };
    const { error } = await supabase.from("precios").upsert(fila, { onConflict: "propiedad_id" });
    setGuardando(false);
    if (error) return avisar(mensajeError(error), "error");
    avisar("Precios guardados");
    recargar();
  }

  if (!casas.length) return <Vacio>No hay casas activas.</Vacio>;

  return (
    <div className="space-y-4">
      <Aviso tipo="info">
        Mientras Hospitable esté conectado, el precio que ven los huéspedes es el de Hospitable y Airbnb. Esta configuración calcula el precio sugerido de
        Propertia y será la que se aplique al migrar a Beds24.
      </Aviso>
      <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
        <Seccion titulo="Reglas de precio">
          <form onSubmit={guardar} className="space-y-3 p-4 text-sm">
            <Campo etiqueta="Casa">
              <select className="campo" value={casa} onChange={(e) => setCasa(e.target.value)}>
                {casas.map((c) => (
                  <option key={c.id} value={c.id}>{c.nombre}</option>
                ))}
              </select>
            </Campo>
            <div className="grid grid-cols-2 gap-3">
              <Campo etiqueta="Precio base por noche">
                <input className="campo" type="number" min={1} step="any" value={f.base} onChange={(e) => setF({ ...f, base: e.target.value })} required disabled={!admin} />
              </Campo>
              <Campo etiqueta="Moneda">
                <select className="campo" value={f.moneda} onChange={(e) => setF({ ...f, moneda: e.target.value })} disabled={!admin}>
                  <option value="USD">USD</option>
                  <option value="COP">COP</option>
                </select>
              </Campo>
              <Campo etiqueta="Mínimo">
                <input className="campo" type="number" min={0} step="any" value={f.minimo} onChange={(e) => setF({ ...f, minimo: e.target.value })} disabled={!admin} />
              </Campo>
              <Campo etiqueta="Máximo">
                <input className="campo" type="number" min={0} step="any" value={f.maximo} onChange={(e) => setF({ ...f, maximo: e.target.value })} disabled={!admin} />
              </Campo>
            </div>
            <Campo etiqueta="Recargo de fin de semana (%)" ayuda="Viernes y sábado.">
              <input className="campo" type="number" step="any" value={f.fin_semana_pct} onChange={(e) => setF({ ...f, fin_semana_pct: e.target.value })} disabled={!admin} />
            </Campo>

            <fieldset>
              <legend className="mb-1 font-medium">Temporadas</legend>
              <div className="space-y-2">
                {temporadas.map((t, i) => (
                  <div key={i} className="grid grid-cols-[1fr_auto] items-end gap-2 rounded-md border border-linea p-2">
                    <div className="grid grid-cols-2 gap-2">
                      <input className="campo col-span-2 py-1" placeholder="Nombre (Fin de año, Semana Santa)" value={t.nombre} onChange={(e) => setTemporadas(temporadas.map((x, j) => (j === i ? { ...x, nombre: e.target.value } : x)))} disabled={!admin} />
                      <input className="campo py-1" type="date" value={t.desde} onChange={(e) => setTemporadas(temporadas.map((x, j) => (j === i ? { ...x, desde: e.target.value } : x)))} disabled={!admin} aria-label="Desde" />
                      <input className="campo py-1" type="date" value={t.hasta} onChange={(e) => setTemporadas(temporadas.map((x, j) => (j === i ? { ...x, hasta: e.target.value } : x)))} disabled={!admin} aria-label="Hasta" />
                      <input className="campo py-1" type="number" step="any" placeholder="% recargo" value={t.pct} onChange={(e) => setTemporadas(temporadas.map((x, j) => (j === i ? { ...x, pct: e.target.value } : x)))} disabled={!admin} aria-label="Porcentaje" />
                    </div>
                    {admin && (
                      <button type="button" className="pb-1 text-sm text-gris hover:text-salida" onClick={() => setTemporadas(temporadas.filter((_, j) => j !== i))}>
                        Quitar
                      </button>
                    )}
                  </div>
                ))}
                {admin && (
                  <button type="button" className="text-sm font-medium text-puerta hover:underline" onClick={() => setTemporadas([...temporadas, { nombre: "", desde: "", hasta: "", pct: "" }])}>
                    + Agregar temporada
                  </button>
                )}
              </div>
            </fieldset>

            <Campo etiqueta="Descuento de última hora" ayuda="Rebaja el precio cuando la noche está por vencerse sin reserva.">
              <span className="flex items-center gap-2">
                Si faltan
                <input className="campo w-16 py-1" type="number" min={0} value={ultima.dias} onChange={(e) => setUltima({ ...ultima, dias: e.target.value })} disabled={!admin} aria-label="Días" />
                días o menos, rebajar
                <input className="campo w-16 py-1" type="number" min={0} value={ultima.pct} onChange={(e) => setUltima({ ...ultima, pct: e.target.value })} disabled={!admin} aria-label="Porcentaje" />
                %
              </span>
            </Campo>

            {admin ? (
              <button className="btn btn-primario" disabled={guardando}>{guardando ? "Guardando…" : "Guardar precios"}</button>
            ) : (
              <p className="text-gris">Solo un administrador cambia los precios.</p>
            )}
          </form>
        </Seccion>

        <Seccion titulo="Próximos 60 días: Hospitable frente al sugerido">
          {cargando && !datos ? (
            <Cargando />
          ) : (
            <div className="max-h-[34rem] overflow-y-auto">
              <table className="tabla">
                <thead className="sticky top-0 bg-white">
                  <tr>
                    <th>Fecha</th>
                    <th className="text-right">Hospitable</th>
                    <th className="text-right">Sugerido</th>
                    <th className="text-right">Diferencia</th>
                    <th>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {(datos?.tarifas ?? []).map((t) => {
                    const s = sugerido(t.fecha);
                    const dif = s != null && t.precio != null ? s - t.precio : null;
                    return (
                      <tr key={t.fecha} className={!t.disponible ? "text-gris" : ""}>
                        <td className="whitespace-nowrap">{fecha(t.fecha)}</td>
                        <td className="text-right">{t.precio != null ? dinero(t.precio, t.moneda ?? "USD") : "—"}</td>
                        <td className="text-right">{s != null ? dinero(s, f.moneda) : "—"}</td>
                        <td className={`text-right ${dif == null ? "" : dif > 0 ? "text-entrada" : dif < 0 ? "text-salida" : ""}`}>
                          {dif != null && f.moneda === (t.moneda ?? "USD") ? (dif > 0 ? "+" : "") + dinero(dif, f.moneda) : "—"}
                        </td>
                        <td>{t.disponible ? (t.min_noches ? `Libre, mín. ${t.min_noches} noches` : "Libre") : t.reserva_externa ? "Reservado" : "Bloqueado"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!datos?.tarifas.length && <Vacio>No hay tarifas sincronizadas para esta casa. Sincroniza Hospitable en Configuración.</Vacio>}
            </div>
          )}
        </Seccion>
      </div>
    </div>
  );
}
