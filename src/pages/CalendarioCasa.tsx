import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { supabase } from "../lib/supabase";
import { colorFachada, deISO, dinero, fecha, finMes, hoyISO, inicioMes, nombreCanal, nombreMes, sumarDias } from "../lib/formato";
import type { Reserva, Tarifa } from "../lib/tipos";
import { Aviso, Cargando, EncabezadoPagina, Modal, Seccion, SelectorMes, Vacio, useAvisar } from "../components/ui";
import { FormReservaManual, ListaReservas, ModalReserva } from "../components/Reservas";
import { BarraReserva, mesDeParametro } from "./Calendario";

// Calendario de una sola casa: el mes en semanas, con el precio y la estadía mínima de cada noche libre
// y las reservas de mediodía a mediodía, como el calendario de una propiedad en Hospitable.

const SEMANA = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

function diasEntre(a: string, b: string) {
  return Math.round((deISO(b).getTime() - deISO(a).getTime()) / 86_400_000);
}

export default function CalendarioCasa() {
  const { id = "" } = useParams();
  const navegar = useNavigate();
  const [params, setParams] = useSearchParams();
  const { catalogos, puede } = useSesion();
  const avisar = useAvisar();
  const hoy = hoyISO();
  const mes = mesDeParametro(params.get("mes"));
  const [abierta, setAbierta] = useState<Reserva | null>(null);
  const [version, setVersion] = useState(0);
  const admin = puede("admin");
  // Registrar tocando el calendario: primero la noche de llegada, después la última noche
  const [seleccion, setSeleccion] = useState<string | null>(null);
  const [encima, setEncima] = useState<string | null>(null);
  const [nueva, setNueva] = useState<{ check_in: string; check_out: string } | null>(null);
  const recargarTodo = () => setVersion((v) => v + 1);

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && setSeleccion(null);
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, []);
  useEffect(() => setSeleccion(null), [id]);

  const casas = catalogos.propiedades.filter((p) => p.activa);
  const indice = catalogos.propiedades.findIndex((p) => p.id === id);
  const casa = catalogos.propiedades[indice] ?? null;

  // La cuadrícula empieza el lunes de la primera semana y termina el domingo de la última
  const finDelMes = finMes(mes);
  const inicioGrid = sumarDias(mes, -((deISO(mes).getDay() + 6) % 7));
  const finGrid = sumarDias(finDelMes, (7 - deISO(finDelMes).getDay()) % 7);
  const semanas = useMemo(() => {
    const total = diasEntre(inicioGrid, finGrid) + 1;
    const dias = Array.from({ length: total }, (_, i) => sumarDias(inicioGrid, i));
    return Array.from({ length: total / 7 }, (_, i) => dias.slice(i * 7, i * 7 + 7));
  }, [inicioGrid, finGrid]);

  const { datos, cargando, error } = useConsulta(async () => {
    if (!id) return null;
    const [r, t, prox] = await Promise.all([
      supabase
        .from("reservas")
        .select("*")
        .eq("propiedad_id", id)
        .in("estado", ["confirmada", "bloqueo", "solicitud", "nueva"])
        .lte("check_in", finGrid)
        .gte("check_out", inicioGrid)
        .order("check_in"),
      supabase.from("tarifas").select("*").eq("propiedad_id", id).gte("fecha", inicioGrid).lte("fecha", finGrid),
      supabase
        .from("reservas")
        .select("*")
        .eq("propiedad_id", id)
        .in("estado", ["confirmada", "solicitud", "nueva"])
        .gte("check_in", hoy)
        .order("check_in")
        .limit(5),
    ]);
    return { reservas: datosDe(r) as Reserva[], tarifas: datosDe(t) as Tarifa[], proximas: datosDe(prox) as Reserva[] };
  }, [id, inicioGrid, finGrid, version]);

  const tarifaDe = useMemo(() => new Map((datos?.tarifas ?? []).map((t) => [t.fecha, t])), [datos?.tarifas]);

  // Noches ocupadas según las reservas de la app (por si la plataforma aún no marcó el día como no disponible)
  const ocupadas = useMemo(() => {
    const s = new Set<string>();
    for (const r of datos?.reservas ?? []) {
      for (let d = r.check_in; d < r.check_out; d = sumarDias(d, 1)) s.add(d);
    }
    return s;
  }, [datos?.reservas]);

  // Resumen del mes: noches ocupadas, llegadas, ingresos confirmados (repartidos por noche) y precio medio de las noches libres
  const resumen = useMemo(() => {
    const nochesMes = deISO(finDelMes).getDate();
    let ocupadas = 0;
    let llegadas = 0;
    const ingresos = new Map<string, number>();
    for (const r of datos?.reservas ?? []) {
      if (r.estado !== "confirmada") continue;
      const desde = r.check_in < mes ? mes : r.check_in;
      const hasta = r.check_out > finDelMes ? sumarDias(finDelMes, 1) : r.check_out;
      const n = Math.max(0, diasEntre(desde, hasta));
      ocupadas += n;
      if (r.check_in >= mes && r.check_in <= finDelMes) llegadas++;
      if (r.noches > 0 && r.total > 0) ingresos.set(r.moneda, (ingresos.get(r.moneda) ?? 0) + (r.total * n) / r.noches);
    }
    const nochesOcupadas = new Set<string>();
    for (const r of datos?.reservas ?? []) for (let d = r.check_in; d < r.check_out; d = sumarDias(d, 1)) nochesOcupadas.add(d);
    const libres = (datos?.tarifas ?? []).filter(
      (t) => t.fecha >= mes && t.fecha <= finDelMes && t.disponible && t.precio != null && !nochesOcupadas.has(t.fecha)
    );
    const moneda = libres[0]?.moneda ?? "USD";
    const precioMedio = libres.length ? libres.reduce((s, t) => s + Number(t.precio), 0) / libres.length : null;
    return { nochesMes, ocupadas, llegadas, ingresos: [...ingresos.entries()], libres: libres.length, precioMedio, moneda };
  }, [datos, mes, finDelMes]);

  function tocarDia(d: string) {
    if (!admin) return;
    if (ocupadas.has(d)) {
      if (seleccion) avisar("Esa noche ya está ocupada. Elige noches libres.", "error");
      return;
    }
    if (!seleccion || d < seleccion) {
      setSeleccion(d);
      return;
    }
    for (let x = seleccion; x <= d; x = sumarDias(x, 1)) {
      if (ocupadas.has(x)) {
        avisar(`La noche del ${fecha(x)} ya está ocupada. Elige noches seguidas libres.`, "error");
        setSeleccion(d);
        return;
      }
    }
    setNueva({ check_in: seleccion, check_out: sumarDias(d, 1) });
    setSeleccion(null);
  }

  // Noches que quedan dentro de la selección mientras se elige la última
  const finPrevio = seleccion && encima && encima >= seleccion ? encima : seleccion;
  const enSeleccion = (d: string) => Boolean(seleccion && finPrevio && d >= seleccion && d <= finPrevio);

  function cambiarMes(m: string) {
    const p = new URLSearchParams(params);
    p.set("mes", m);
    setParams(p, { replace: true });
  }

  if (!casa) {
    return (
      <div>
        <EncabezadoPagina titulo="Calendario" />
        <Vacio>
          No encontré esa casa.{" "}
          <Link to="/calendario" className="font-medium text-puerta underline">
            Volver a todos los calendarios
          </Link>
        </Vacio>
      </div>
    );
  }

  const detalles = [
    casa.capacidad ? `${casa.capacidad} huéspedes` : null,
    casa.habitaciones ? `${casa.habitaciones} habitaciones` : null,
    casa.camas ? `${casa.camas} camas` : null,
  ].filter(Boolean);

  return (
    <div>
      <Link to={`/calendario?mes=${mes}`} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-puerta hover:underline">
        <span aria-hidden="true">‹</span> Todos los calendarios
      </Link>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2.5 font-display text-3xl font-bold">
            <span className="h-3.5 w-3.5 rounded-full" style={{ background: colorFachada(indice) }} aria-hidden="true" />
            {casa.nombre}
          </h1>
          {detalles.length > 0 && <p className="mt-1 text-sm text-gris">{detalles.join(", ")}</p>}
        </div>
        <div className="flex flex-wrap items-end gap-3">
        {admin && (
          <button className="btn btn-primario" onClick={() => setNueva({ check_in: hoy, check_out: sumarDias(hoy, 1) })}>
            Registrar reserva
          </button>
        )}
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs text-gris">Cambiar de casa</span>
          <select
            className="campo py-1.5"
            value={casa.id}
            onChange={(e) => navegar(`/calendario/${e.target.value}?mes=${mes}`)}
          >
            {casas.map((c) => (
              <option key={c.id} value={c.id}>{c.nombre}</option>
            ))}
          </select>
        </label>
        </div>
      </div>

      {error && <div className="mb-4"><Aviso tipo="error">{error}</Aviso></div>}

      <div className="grid gap-6 xl:grid-cols-[1fr_17rem]">
        <Seccion
          titulo={<SelectorMes mes={mes} onCambio={cambiarMes} etiqueta={nombreMes(mes)} />}
          acciones={
            <button className="btn btn-secundario py-1 text-sm" onClick={() => cambiarMes(inicioMes(hoy))}>
              Hoy
            </button>
          }
        >
          {cargando && !datos ? (
            <Cargando />
          ) : (
            <div className="p-2 sm:p-3">
              {seleccion && (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md bg-[#eef3f9] px-3 py-2 text-sm">
                  <span>
                    Llegada el <strong>{fecha(seleccion)}</strong>. Ahora toca la última noche de la estadía (la misma, si es una sola noche).
                  </span>
                  <button className="font-medium text-puerta hover:underline" onClick={() => setSeleccion(null)}>
                    Cancelar
                  </button>
                </div>
              )}
              <div className="grid grid-cols-7 pb-1">
                {SEMANA.map((d) => (
                  <span key={d} className="text-center text-xs font-medium text-gris">{d}</span>
                ))}
              </div>
              <div className="overflow-hidden rounded-md border border-linea">
                {semanas.map((semana) => {
                  const w0 = semana[0];
                  const w6 = semana[6];
                  return (
                    <div key={w0} className="relative grid grid-cols-7 border-b border-linea last:border-b-0">
                      {semana.map((d) => {
                        const t = tarifaDe.get(d);
                        const fuera = d < mes || d > finDelMes;
                        const pasado = d < hoy;
                        const bloqueado = t && !t.disponible && !t.reserva_externa;
                        const libre = t?.disponible && t.precio != null && !ocupadas.has(d);
                        return (
                          <div
                            key={d}
                            role={admin && !ocupadas.has(d) ? "button" : undefined}
                            tabIndex={admin && !ocupadas.has(d) ? 0 : undefined}
                            aria-label={admin && !ocupadas.has(d) ? `${fecha(d, true)}, noche libre` : undefined}
                            onClick={() => tocarDia(d)}
                            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), tocarDia(d))}
                            onMouseEnter={() => setEncima(d)}
                            onMouseLeave={() => setEncima((x) => (x === d ? null : x))}
                            className={`flex h-20 flex-col justify-between border-r border-linea p-1 outline-offset-[-2px] last:border-r-0 sm:h-24 sm:p-1.5 ${
                              fuera ? "bg-fondo/70" : ""
                            } ${bloqueado ? "bg-[repeating-linear-gradient(135deg,#eceef1,#eceef1_4px,#f7f8f9_4px,#f7f8f9_8px)]" : ""} ${
                              enSeleccion(d) ? "!bg-[#dce8f5]" : ""
                            } ${admin && !ocupadas.has(d) ? "cursor-pointer hover:bg-[#f3f7fb]" : ""}`}
                            title={
                              bloqueado
                                ? `Bloqueado${t?.motivo ? ` (${t.motivo})` : ""}`
                                : libre
                                  ? `${fecha(d)}: ${dinero(Number(t!.precio), t!.moneda ?? "USD")}${t!.min_noches ? `, mínimo ${t!.min_noches} noches` : ""}`
                                  : undefined
                            }
                          >
                            <span
                              className={`flex h-6 w-6 items-center justify-center rounded-full text-xs sm:text-sm ${
                                d === hoy ? "bg-puerta font-semibold text-white" : fuera || pasado ? "text-gris/70" : "font-medium text-tinta"
                              }`}
                            >
                              {Number(d.slice(8))}
                            </span>
                            {libre && (
                              <span className={`leading-tight ${pasado ? "opacity-50" : ""}`}>
                                <span className="block text-[0.65rem] font-semibold tabular-nums text-tinta sm:text-xs">
                                  {t!.moneda === "USD" ? "$" : ""}
                                  {Math.round(Number(t!.precio)).toLocaleString("es-CO")}
                                </span>
                                {t!.min_noches && t!.min_noches > 1 ? (
                                  <span className="hidden text-[0.65rem] text-gris sm:block">mín. {t!.min_noches} noches</span>
                                ) : null}
                              </span>
                            )}
                          </div>
                        );
                      })}

                      {/* Reservas que tocan esta semana, de mediodía a mediodía */}
                      <div className="pointer-events-none absolute inset-0">
                        {(datos?.reservas ?? []).map((r) => {
                          if (r.check_in > w6 || r.check_out < w0) return null;
                          const empieza = r.check_in >= w0;
                          const termina = r.check_out <= w6;
                          const ini = empieza ? (diasEntre(w0, r.check_in) + 0.5) / 7 : 0;
                          const fin = termina ? (diasEntre(w0, r.check_out) + 0.5) / 7 : 1;
                          if (fin <= ini) return null;
                          return (
                            <BarraReserva
                              key={r.id}
                              r={r}
                              empieza={empieza}
                              termina={termina}
                              onAbrir={setAbierta}
                              className="top-8 h-7 sm:top-9"
                              style={{ left: `calc(${ini * 100}% + 1px)`, width: `calc(${(fin - ini) * 100}% - 2px)` }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gris">
                <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-puerta" /> Reserva</span>
                <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-[#e8c35a]" /> Solicitud</span>
                <span className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-[#c8ccd2]" /> Bloqueado</span>
                <span>Precio por noche de Hospitable en los días libres.</span>
                {admin && !seleccion && <span className="font-medium text-tinta">Toca un día libre para registrar una reserva.</span>}
              </p>
            </div>
          )}
        </Seccion>

        <aside className="space-y-4">
          <Seccion titulo={<span className="first-letter:uppercase">{nombreMes(mes)}</span>}>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-3 p-4 text-sm">
              <div>
                <dt className="text-xs text-gris">Ocupación</dt>
                <dd className="font-display text-xl font-semibold tabular-nums">
                  {Math.round((resumen.ocupadas / resumen.nochesMes) * 100)}%
                </dd>
                <dd className="text-xs text-gris">{resumen.ocupadas} de {resumen.nochesMes} noches</dd>
              </div>
              <div>
                <dt className="text-xs text-gris">Llegadas</dt>
                <dd className="font-display text-xl font-semibold tabular-nums">{resumen.llegadas}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-gris">Ingresos de las noches del mes</dt>
                {resumen.ingresos.length ? (
                  resumen.ingresos.map(([m, v]) => (
                    <dd key={m} className="font-display text-xl font-semibold tabular-nums">{dinero(v, m)}</dd>
                  ))
                ) : (
                  <dd className="text-gris">Sin reservas confirmadas</dd>
                )}
                <dd className="text-xs text-gris">Antes de comisiones</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-gris">Noches libres</dt>
                <dd className="tabular-nums">
                  {resumen.libres}
                  {resumen.precioMedio != null ? `, a ${dinero(resumen.precioMedio, resumen.moneda)} en promedio` : ""}
                </dd>
              </div>
            </dl>
            <p className="border-t border-linea px-4 py-3 text-sm">
              <Link to={`/calendario?vista=precios&casa=${casa.id}`} className="font-medium text-puerta hover:underline">
                Reglas de precio de esta casa
              </Link>
            </p>
          </Seccion>

          <Seccion titulo="Próximas llegadas">
            {!datos?.proximas.length ? (
              <p className="p-4 text-sm text-gris">No hay llegadas próximas.</p>
            ) : (
              <ul className="divide-y divide-linea">
                {datos.proximas.map((r) => (
                  <li key={r.id}>
                    <button className="block w-full px-4 py-2.5 text-left text-sm hover:bg-fondo" onClick={() => setAbierta(r)}>
                      <span className="block font-medium">{r.huesped ?? "Sin nombre"}</span>
                      <span className="block text-xs text-gris">
                        {fecha(r.check_in)} a {fecha(r.check_out)}, {nombreCanal(r.canal)}
                        {r.estado !== "confirmada" ? ", sin confirmar" : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Seccion>
        </aside>
      </div>

      <div className="mt-6">
        <ListaReservas mes={mes} version={version} propiedadId={casa.id} onCambio={recargarTodo} />
      </div>

      <ModalReserva r={abierta} onCerrar={() => setAbierta(null)} onCambio={recargarTodo} />

      <Modal titulo={`Registrar reserva en ${casa.nombre}`} abierto={nueva !== null} onCerrar={() => setNueva(null)}>
        {nueva && (
          <FormReservaManual
            key={`${nueva.check_in}-${nueva.check_out}`}
            inicial={{ propiedad_id: casa.id, ...nueva }}
            onListo={() => {
              setNueva(null);
              recargarTodo();
            }}
          />
        )}
      </Modal>
    </div>
  );
}
