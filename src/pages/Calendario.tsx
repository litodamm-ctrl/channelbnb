import { useMemo, useState, type CSSProperties, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { invocar, mensajeError, supabase } from "../lib/supabase";
import { colorFachada, deISO, dinero, fecha, fechaHora, hoyISO, inicioMes, nombreMes, sumarDias, sumarMeses } from "../lib/formato";
import type { ComparacionPrecio, HuecoAjuste, PrecioCasa, Reserva, Tarifa } from "../lib/tipos";
import { Aviso, Campo, Cargando, EncabezadoPagina, Modal, Pestanas, Seccion, SelectorMes, Vacio, useAvisar } from "../components/ui";
import { AvisoSinFuente, FormReservaManual, ListaReservas, ModalReserva, useAccionesReservas } from "../components/Reservas";

// Calendarios: reemplaza la antigua página Reservas. Todas las casas en un mes (como el calendario de Hospitable),
// la lista de reservas con su estado contable y las reglas de precio. Cada casa abre su propio calendario.

type Vista = "casas" | "lista" | "precios" | "huecos";
const VISTAS: Vista[] = ["casas", "lista", "precios", "huecos"];

const DIAS_CORTOS = ["D", "L", "M", "M", "J", "V", "S"];

export function mesDeParametro(v: string | null): string {
  return v && /^\d{4}-\d{2}-01$/.test(v) ? v : inicioMes(hoyISO());
}

function diasDelMes(mes: string): string[] {
  const fin = deISO(sumarDias(inicioMes(sumarMeses(mes, 1)), -1)).getDate();
  return Array.from({ length: fin }, (_, i) => `${mes.slice(0, 7)}-${String(i + 1).padStart(2, "0")}`);
}

export default function Calendario() {
  const { puede } = useSesion();
  const [params, setParams] = useSearchParams();
  const vista = (VISTAS.includes(params.get("vista") as Vista) ? params.get("vista") : "casas") as Vista;
  const mes = mesDeParametro(params.get("mes"));
  const [version, setVersion] = useState(0);
  const [manual, setManual] = useState(false);
  const acciones = useAccionesReservas(() => setVersion((v) => v + 1));

  function cambiar(cambios: Record<string, string | null>) {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(cambios)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    setParams(p, { replace: true });
  }

  return (
    <div>
      <EncabezadoPagina
        titulo="Calendarios"
        descripcion="Las reservas de todas las casas, con el precio de cada noche libre. Toca el nombre de una casa para abrir su calendario. Las reservas en pesos se contabilizan el día de llegada; las de dólares, cuando se liquida el pago."
        acciones={
          <>
            {puede("admin") && (
              <button className="btn btn-secundario" onClick={() => setManual(true)}>
                Registrar reserva manual
              </button>
            )}
            <button className="btn btn-secundario" onClick={acciones.contabilizar} disabled={acciones.ocupado !== null}>
              {acciones.ocupado === "contab" ? "Contabilizando…" : "Contabilizar reservas"}
            </button>
            <button className="btn btn-primario" onClick={acciones.sincronizar} disabled={acciones.ocupado !== null || !acciones.conectado}>
              {acciones.ocupado === "sync" ? "Sincronizando…" : `Sincronizar con ${acciones.fuente}`}
            </button>
          </>
        }
      />
      {!acciones.cargando && !acciones.conectado && (
        <div className="mb-4">
          <AvisoSinFuente />
        </div>
      )}
      {acciones.ultimaSync && (
        <p className="-mt-2 mb-3 text-sm text-gris">
          Última sincronización con {acciones.fuente}: {fechaHora(acciones.ultimaSync)}
        </p>
      )}
      <Pestanas
        valor={vista}
        onCambio={(v) => cambiar({ vista: v === "casas" ? null : v })}
        opciones={[
          { valor: "casas", etiqueta: "Todas las casas" },
          { valor: "lista", etiqueta: "Lista de reservas" },
          { valor: "precios", etiqueta: "Precios" },
          { valor: "huecos", etiqueta: "Noches sueltas" },
        ]}
      />
      {vista === "casas" && <Ocupacion mes={mes} onMes={(m) => cambiar({ mes: m })} version={version} />}
      {vista === "lista" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <SelectorMes mes={mes} onCambio={(m) => cambiar({ mes: m })} etiqueta={nombreMes(mes)} />
            <button className="text-sm font-medium text-puerta hover:underline" onClick={() => cambiar({ mes: null })}>
              Ir a hoy
            </button>
          </div>
          <ListaReservas mes={mes} version={version} onCambio={() => setVersion((v) => v + 1)} />
        </div>
      )}
      {vista === "precios" && <Precios casaInicial={params.get("casa")} />}
      {vista === "huecos" && <NochesSueltas />}

      <Modal titulo="Registrar reserva manual" abierto={manual} onCerrar={() => setManual(false)}>
        <FormReservaManual
          onListo={() => {
            setManual(false);
            setVersion((v) => v + 1);
          }}
        />
      </Modal>
    </div>
  );
}

// ---------- Todas las casas ----------

function Ocupacion({ mes, onMes, version }: { mes: string; onMes: (m: string) => void; version: number }) {
  const { catalogos } = useSesion();
  const hoy = hoyISO();
  const [abierta, setAbierta] = useState<Reserva | null>(null);
  const casas = catalogos.propiedades.filter((p) => p.activa);
  const indiceCasa = new Map(catalogos.propiedades.map((p, i) => [p.id, i]));
  const dias = useMemo(() => diasDelMes(mes), [mes]);
  const desde = dias[0];
  const hasta = dias[dias.length - 1];

  const { datos, cargando, error, recargar } = useConsulta(async () => {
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
  }, [desde, hasta, version]);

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

  const sinCasa = (datos?.reservas ?? []).filter((r) => !r.propiedad_id && r.estado !== "bloqueo").length;

  // Noches ocupadas por casa según las reservas de la app: ahí no se muestra precio
  const nochesOcupadas = useMemo(() => {
    const s = new Set<string>();
    for (const r of datos?.reservas ?? []) {
      if (!r.propiedad_id) continue;
      for (let d = r.check_in; d < r.check_out; d = sumarDias(d, 1)) s.add(`${r.propiedad_id}:${d}`);
    }
    return s;
  }, [datos?.reservas]);

  return (
    <Seccion
      titulo={
        <span className="flex items-center gap-2">
          <SelectorMes mes={mes} onCambio={onMes} etiqueta={nombreMes(mes)} />
        </span>
      }
      acciones={
        <span className="flex items-center gap-3 text-xs text-gris">
          <button className="btn btn-secundario py-1 text-sm" onClick={() => onMes(inicioMes(hoy))}>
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
      {sinCasa > 0 && (
        <div className="px-4 pt-3">
          <Aviso tipo="info">
            {sinCasa} {sinCasa === 1 ? "reserva no tiene" : "reservas no tienen"} casa asignada: aparecen en la Lista de reservas.
          </Aviso>
        </div>
      )}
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

            {casas.map((casa) => {
              const ocupadas = ocupadosPorCasa.get(casa.id) ?? 0;
              const reservas = (datos?.reservas ?? []).filter((r) => r.propiedad_id === casa.id);
              return (
                <div
                  key={casa.id}
                  className="relative grid items-stretch border-t border-linea"
                  style={{ gridTemplateColumns: `9rem repeat(${dias.length}, minmax(0, 1fr))`, minHeight: "3.4rem" }}
                >
                  <Link
                    to={`/calendario/${casa.id}?mes=${mes}`}
                    className="group flex flex-col justify-center rounded-md py-1 pr-2 hover:bg-fondo"
                    title={`Abrir el calendario de ${casa.nombre}`}
                  >
                    <span className="flex items-center gap-1.5 truncate text-sm font-medium group-hover:text-puerta group-hover:underline">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colorFachada(indiceCasa.get(casa.id) ?? 0) }} />
                      {casa.nombre}
                      <span className="text-gris opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true">
                        ›
                      </span>
                    </span>
                    <span className="text-xs text-gris">{Math.round((ocupadas / dias.length) * 100)}% ocupada</span>
                  </Link>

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
                        {t?.precio != null && t.disponible && !nochesOcupadas.has(`${casa.id}:${d}`) ? (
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
                      return (
                        <BarraReserva
                          key={r.id}
                          r={r}
                          empieza={empieza}
                          termina={termina}
                          style={{ left: `calc(${ini * 100}% + 1px)`, width: `calc(${(fin - ini) * 100}% - 2px)` }}
                          onAbrir={setAbierta}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <ModalReserva r={abierta} onCerrar={() => setAbierta(null)} onCambio={recargar} />
    </Seccion>
  );
}

// Barra de una reserva o un bloqueo, compartida por el calendario general y el de cada casa
export function BarraReserva({
  r,
  empieza,
  termina,
  style,
  onAbrir,
  className = "top-1/2 h-7 -translate-y-1/2",
}: {
  r: Reserva;
  empieza: boolean;
  termina: boolean;
  style: CSSProperties;
  onAbrir: (r: Reserva) => void;
  className?: string;
}) {
  const estilo =
    r.estado === "bloqueo"
      ? "bg-[#c8ccd2] text-tinta cursor-default"
      : r.estado === "confirmada"
        ? "bg-puerta text-white hover:brightness-125"
        : "bg-[#e8c35a] text-tinta hover:brightness-105";
  const nombre = r.estado === "bloqueo" ? "Bloqueado" : r.huesped ?? "Reserva";
  return (
    <button
      onClick={() => r.estado !== "bloqueo" && onAbrir(r)}
      className={`pointer-events-auto absolute flex items-center overflow-hidden px-2 text-xs font-medium shadow-sm ${className} ${estilo} ${
        empieza ? "rounded-l-full" : ""
      } ${termina ? "rounded-r-full" : ""}`}
      style={style}
      title={`${nombre}: ${fecha(r.check_in)} a ${fecha(r.check_out)}`}
    >
      <span className="truncate">{nombre}</span>
    </button>
  );
}

// ---------- Precios dinámicos ----------

const CONFIG_VACIA = { base: "", moneda: "USD", minimo: "", maximo: "", fin_semana_pct: "0" };

function Precios({ casaInicial }: { casaInicial: string | null }) {
  const { catalogos, puede } = useSesion();
  const avisar = useAvisar();
  const casas = catalogos.propiedades.filter((p) => p.activa);
  const [casa, setCasa] = useState(casas.find((c) => c.id === casaInicial)?.id ?? casas[0]?.id ?? "");
  const [f, setF] = useState<typeof CONFIG_VACIA>(CONFIG_VACIA);
  const [temporadas, setTemporadas] = useState<{ nombre: string; desde: string; hasta: string; pct: string }[]>([]);
  const [ultima, setUltima] = useState({ dias: "", pct: "" });
  const [guardando, setGuardando] = useState(false);
  const admin = puede("admin");
  const hoy = hoyISO();

  const { datos, cargando, recargar } = useConsulta(async () => {
    const [p, t, c] = await Promise.all([
      supabase.from("precios").select("*").eq("propiedad_id", casa).maybeSingle(),
      supabase.from("tarifas").select("*").eq("propiedad_id", casa).gte("fecha", hoy).lte("fecha", sumarDias(hoy, 59)).order("fecha"),
      supabase.rpc("comparar_precios", { p_propiedad: casa, p_desde: hoy, p_dias: 60 }),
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
    // Si la función todavía no existe en la base (migración sin aplicar), la tabla sigue mostrando Hospitable
    const sugeridos = new Map(((c.error ? [] : c.data ?? []) as ComparacionPrecio[]).map((n) => [n.fecha, n.sugerido]));
    return { config, tarifas: datosDe(t) as Tarifa[], sugeridos };
  }, [casa]);

  // El precio sugerido lo calcula la base (bnb.precio_sugerido) con las reglas guardadas
  function sugerido(fechaISO: string): number | null {
    const v = datos?.sugeridos.get(fechaISO);
    return v != null ? Number(v) : null;
  }

  async function calibrar() {
    if (datos?.config && !window.confirm("Esto reemplaza las reglas de esta casa por las que salen de los precios actuales de Hospitable. ¿Seguir?")) return;
    setGuardando(true);
    const { data, error } = await supabase.rpc("calibrar_precios", { p_propiedad: casa, p_guardar: true });
    setGuardando(false);
    if (error) return avisar(mensajeError(error), "error");
    const err = (data as { error_mediano_pct?: number } | null)?.error_mediano_pct;
    avisar(err != null ? `Reglas copiadas de Hospitable. Diferencia típica por noche: ${err} %` : "Reglas copiadas de Hospitable");
    recargar();
  }

  const DIAS_LARGOS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  const resumenCalibrado = datos?.config?.calibrado_en
    ? [
        Object.entries(datos.config.dias_semana ?? {})
          .filter(([, v]) => Math.abs(Number(v)) >= 3)
          .map(([d, v]) => `${DIAS_LARGOS[Number(d)]} ${Number(v) > 0 ? "+" : ""}${v} %`)
          .join(", "),
        (datos.config.anticipacion ?? []).map((a) => `a ${a.hasta_dias} días ${a.pct > 0 ? "+" : ""}${a.pct} %`).join(", "),
        datos.config.ocupacion?.objetivo != null
          ? `ocupación objetivo ${datos.config.ocupacion.objetivo} %, ajuste hasta ±${datos.config.ocupacion.max_pct ?? 10} %`
          : "",
      ].filter(Boolean)
    : [];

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

            {resumenCalibrado.length > 0 && (
              <Aviso tipo="info">
                Copiado de Hospitable el {fechaHora(datos!.config!.calibrado_en!)}: {resumenCalibrado.join("; ")}.
                {datos?.config?.calibracion?.error_mediano_pct != null && ` Diferencia típica por noche: ${datos.config.calibracion.error_mediano_pct} %.`}
                {" "}Con días de la semana copiados, el recargo de fin de semana de arriba no se usa.
              </Aviso>
            )}

            {admin ? (
              <div className="flex flex-wrap gap-2">
                <button className="btn btn-primario" disabled={guardando}>{guardando ? "Guardando…" : "Guardar precios"}</button>
                <button type="button" className="btn btn-secundario" disabled={guardando} onClick={calibrar} title="Saca base, días, temporadas y descuento por anticipación de los precios actuales de Hospitable">
                  Copiar curva de Hospitable
                </button>
              </div>
            ) : (
              <p className="text-gris">Solo un administrador cambia los precios.</p>
            )}
          </form>
        </Seccion>

        <Seccion titulo="Próximos 60 días: Hospitable frente al sugerido (reglas guardadas)">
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

// ---------- Noches sueltas ----------
// La función bnb-huecos revisa cada hora los próximos 90 días: si entre dos reservas queda un hueco más corto que la
// estadía mínima, la baja en Hospitable al tamaño del hueco, y la devuelve cuando el hueco deja de existir.

const ESTADO_HUECO: Record<HuecoAjuste["estado"], string> = {
  aplicado: "Abierta",
  no_aplicado: "Hospitable no la aplicó",
  restaurado: "Devuelta",
  cambiado_afuera: "Cambiada a mano en Hospitable",
};

function NochesSueltas() {
  const { catalogos, puede } = useSesion();
  const avisar = useAvisar();
  const [ocupado, setOcupado] = useState(false);
  const admin = puede("admin");
  const hoy = hoyISO();
  const nombreCasa = new Map(catalogos.propiedades.map((p) => [p.id, p.nombre]));

  const { datos, cargando, recargar } = useConsulta(async () => {
    const [a, c] = await Promise.all([
      supabase.from("huecos_ajustes").select("*").gte("fecha", hoy).order("fecha").limit(300),
      supabase.from("parametros").select("valor").eq("clave", "huecos").maybeSingle(),
    ]);
    const ajustes = datosDe(a) as HuecoAjuste[];
    const fechas = [...new Set(ajustes.map((x) => x.fecha))];
    const t = fechas.length
      ? datosDe(await supabase.from("tarifas").select("propiedad_id, fecha, disponible").in("fecha", fechas)) as Pick<Tarifa, "propiedad_id" | "fecha" | "disponible">[]
      : [];
    const libre = new Map(t.map((x) => [`${x.propiedad_id}|${x.fecha}`, x.disponible]));
    const cfg = ((datosDe(c) as { valor: { activo?: boolean; dias?: number } } | null)?.valor ?? {}) as { activo?: boolean; dias?: number };
    return { ajustes, libre, cfg };
  }, []);

  const activo = datos?.cfg.activo !== false;
  const dias = datos?.cfg.dias ?? 90;

  async function revisar() {
    setOcupado(true);
    try {
      const r = await invocar<{ ajustadas?: unknown[]; restauradas?: unknown[]; no_aplicadas?: unknown[]; errores?: string[]; huecos?: number }>("bnb-huecos", { accion: "revisar" });
      const cambios = [`${r.ajustadas?.length ?? 0} noches abiertas ahora`, `${r.restauradas?.length ?? 0} devueltas`];
      if (r.no_aplicadas?.length) cambios.push(`${r.no_aplicadas.length} sin aplicar`);
      avisar(`Revisión lista: ${r.huecos ?? 0} huecos en el calendario; en esta revisión, ${cambios.join(", ")}`, r.errores?.length ? "error" : undefined);
      if (r.errores?.length) avisar(r.errores.join(" · "), "error");
      recargar();
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setOcupado(false);
    }
  }

  async function pausar(nuevo: boolean) {
    const { error } = await supabase.rpc("guardar_parametro", { p_clave: "huecos", p_valor: { ...(datos?.cfg ?? {}), activo: nuevo, dias } });
    if (error) return avisar(mensajeError(error), "error");
    avisar(nuevo ? "Ajuste de noches sueltas encendido" : "Ajuste de noches sueltas en pausa");
    recargar();
  }

  const lista = datos?.ajustes ?? [];
  const abiertas = lista.filter((x) => x.estado === "aplicado");

  return (
    <div className="space-y-4">
      <Aviso tipo="info">
        Cada hora Propertia revisa los próximos {dias} días. Si entre dos reservas queda un hueco más corto que la estadía mínima, nadie lo puede
        reservar: Propertia baja la estadía mínima de esas noches al tamaño del hueco en Hospitable, que la pasa a Airbnb y Booking. Cuando el hueco
        deja de existir, devuelve la estadía mínima que tenía. Si alguien la cambia a mano en Hospitable, Propertia ya no la toca.
      </Aviso>
      {!activo && <Aviso tipo="error">El ajuste está en pausa: los huecos nuevos no se abren.</Aviso>}

      <Seccion
        titulo={`Noches abiertas (${abiertas.length})`}
        acciones={
          admin && (
            <div className="flex gap-2">
              <button className="btn btn-secundario py-1.5 text-sm" onClick={() => pausar(!activo)} disabled={!datos}>
                {activo ? "Pausar" : "Encender"}
              </button>
              {activo && (
                <button className="btn btn-primario py-1.5 text-sm" onClick={revisar} disabled={ocupado}>
                  {ocupado ? "Revisando…" : "Revisar ahora"}
                </button>
              )}
            </div>
          )
        }
      >
        {cargando && !datos ? (
          <Cargando />
        ) : !lista.length ? (
          <Vacio>No hay noches sueltas en los próximos {dias} días.</Vacio>
        ) : (
          <div className="overflow-x-auto">
            <table className="tabla">
              <thead>
                <tr>
                  <th>Noche</th>
                  <th>Casa</th>
                  <th>Hueco</th>
                  <th>Estadía mínima</th>
                  <th>Estado</th>
                  <th>Actualizado</th>
                </tr>
              </thead>
              <tbody>
                {lista.map((x) => {
                  const reservada = x.estado === "aplicado" && datos?.libre.get(`${x.propiedad_id}|${x.fecha}`) === false;
                  return (
                    <tr key={x.id}>
                      <td className="whitespace-nowrap">{fecha(x.fecha, true)}</td>
                      <td>{nombreCasa.get(x.propiedad_id) ?? "Casa"}</td>
                      <td className="whitespace-nowrap">
                        {x.hueco_noches} {x.hueco_noches === 1 ? "noche" : "noches"} desde {fecha(x.hueco_desde)}
                      </td>
                      <td className="whitespace-nowrap">
                        {x.estado === "restaurado" ? `${x.min_nuevo} → ${x.min_original}` : `${x.min_original} → ${x.min_nuevo}`}
                      </td>
                      <td>
                        {reservada ? "Reservada" : ESTADO_HUECO[x.estado]}
                        {x.detalle && <span className="block text-xs text-gris">{x.detalle}</span>}
                      </td>
                      <td className="whitespace-nowrap text-sm text-gris">{fechaHora(x.actualizado_en)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Seccion>
    </div>
  );
}
