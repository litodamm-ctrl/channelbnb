import { useMemo, useState } from "react";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { supabase } from "../lib/supabase";
import { NOMBRE_CANAL, deISO, dinero, finMes, hoyISO, inicioMes, sumarDias, sumarMeses } from "../lib/formato";
import { Aviso, Cargando, EncabezadoPagina, Seccion, Vacio } from "../components/ui";

// Mismas métricas que el tablero de Hospitable: ingreso neto, reservas, tarifa promedio, ocupación,
// estadía media, cancelación, reservas por canal, calificación de reseñas y ocupación en el tiempo.

type Periodo = "este_mes" | "mes_pasado" | "proximos_30" | "ultimos_90" | "este_anio" | "personalizado";

interface Resumen {
  noches_calendario: number;
  noches_ocupadas: number;
  noches_bloqueadas: number;
  reservas: number;
  canceladas: number;
  llegadas: number;
  noches_estancias: number;
  noches_moneda: number;
  bruto: number;
  comisiones: number;
  neto: number;
}

interface PorCasa extends Resumen {
  id: string;
  nombre: string;
}

interface Metricas {
  moneda: string;
  resumen: Resumen;
  propiedades: PorCasa[];
  serie: { dia: string; noches_calendario: number; noches_ocupadas: number; bruto: number; neto: number }[];
  canales: { canal: string; reservas: number; canceladas: number; bruto: number; neto: number }[];
  calidad: { monedas_disponibles: string[]; ultima_sincronizacion: string | null };
}

function rango(p: Periodo, desdeP: string, hastaP: string): [string, string] {
  const hoy = hoyISO();
  switch (p) {
    case "este_mes":
      return [inicioMes(hoy), finMes(hoy)];
    case "mes_pasado": {
      const m = sumarMeses(inicioMes(hoy), -1);
      return [m, finMes(m)];
    }
    case "proximos_30":
      return [hoy, sumarDias(hoy, 29)];
    case "ultimos_90":
      return [sumarDias(hoy, -89), hoy];
    case "este_anio":
      return [`${hoy.slice(0, 4)}-01-01`, `${hoy.slice(0, 4)}-12-31`];
    default:
      return [desdeP, hastaP];
  }
}

// El periodo anterior de la misma duración, para la variación
function anterior(desde: string, hasta: string): [string, string] {
  const dias = Math.round((deISO(hasta).getTime() - deISO(desde).getTime()) / 86_400_000) + 1;
  return [sumarDias(desde, -dias), sumarDias(desde, -1)];
}

const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : 0);

function kpis(r: Resumen) {
  return {
    neto: r.neto,
    reservas: r.reservas,
    tarifa: r.noches_moneda > 0 ? r.bruto / r.noches_moneda : 0,
    ocupacion: pct(r.noches_ocupadas, r.noches_calendario),
    estadia: r.reservas > 0 ? r.noches_estancias / r.reservas : 0,
    cancelacion: pct(r.canceladas, r.reservas + r.canceladas),
  };
}

export default function Metricas() {
  const { catalogos } = useSesion();
  const hoy = hoyISO();
  const [periodo, setPeriodo] = useState<Periodo>("este_mes");
  const [desdeP, setDesdeP] = useState(inicioMes(hoy));
  const [hastaP, setHastaP] = useState(finMes(hoy));
  const [moneda, setMoneda] = useState("USD");
  const [casa, setCasa] = useState("");
  const [canal, setCanal] = useState("");
  const [desde, hasta] = rango(periodo, desdeP, hastaP);

  const { datos, cargando, error } = useConsulta(async () => {
    const [aDesde, aHasta] = anterior(desde, hasta);
    const args = { p_propiedades: casa ? [casa] : null, p_canal: canal || null, p_moneda: moneda };
    const [act, prev, res] = await Promise.all([
      supabase.rpc("metricas_periodo", { p_desde: desde, p_hasta: hasta, ...args }),
      supabase.rpc("metricas_periodo", { p_desde: aDesde, p_hasta: aHasta, ...args }),
      supabase
        .from("resenas")
        .select("calificacion, propiedad_id, publicada_en")
        .gte("publicada_en", desde)
        .lte("publicada_en", `${hasta}T23:59:59`)
        .not("calificacion", "is", null),
    ]);
    return {
      actual: datosDe(act) as Metricas,
      previo: datosDe(prev) as Metricas,
      resenas: (datosDe(res) as { calificacion: number; propiedad_id: string | null }[]).filter((v) => !casa || v.propiedad_id === casa),
    };
  }, [desde, hasta, moneda, casa, canal]);

  const k = datos ? kpis(datos.actual.resumen) : null;
  const kp = datos ? kpis(datos.previo.resumen) : null;
  const calificacion = datos?.resenas.length ? datos.resenas.reduce((s, v) => s + Number(v.calificacion), 0) / datos.resenas.length : null;

  return (
    <div>
      <EncabezadoPagina
        titulo="Métricas"
        descripcion="Cómo va el negocio de un vistazo: ingresos, ocupación, tarifas y canales, comparados con el periodo anterior de la misma duración."
      />

      {/* Filtros en una sola fila, arriba de todo */}
      <div className="mb-5 flex flex-wrap items-end gap-3 rounded-lg border border-linea bg-white p-3 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-gris">Periodo</span>
          <select className="campo py-1.5" value={periodo} onChange={(e) => setPeriodo(e.target.value as Periodo)}>
            <option value="este_mes">Este mes</option>
            <option value="mes_pasado">Mes pasado</option>
            <option value="proximos_30">Próximos 30 días</option>
            <option value="ultimos_90">Últimos 90 días</option>
            <option value="este_anio">Este año</option>
            <option value="personalizado">Personalizado</option>
          </select>
        </label>
        {periodo === "personalizado" && (
          <>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-gris">Desde</span>
              <input className="campo py-1.5" type="date" value={desdeP} onChange={(e) => setDesdeP(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-gris">Hasta</span>
              <input className="campo py-1.5" type="date" value={hastaP} min={desdeP} onChange={(e) => setHastaP(e.target.value)} />
            </label>
          </>
        )}
        <label className="flex flex-col gap-1">
          <span className="text-xs text-gris">Casa</span>
          <select className="campo py-1.5" value={casa} onChange={(e) => setCasa(e.target.value)}>
            <option value="">Todas</option>
            {catalogos.propiedades.filter((p) => p.activa).map((p) => (
              <option key={p.id} value={p.id}>{p.nombre}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-gris">Canal</span>
          <select className="campo py-1.5" value={canal} onChange={(e) => setCanal(e.target.value)}>
            <option value="">Todos</option>
            {["airbnb", "booking", "vrbo", "directo", "manual"].map((c) => (
              <option key={c} value={c}>{NOMBRE_CANAL[c] ?? c}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-gris">Moneda</span>
          <select className="campo py-1.5" value={moneda} onChange={(e) => setMoneda(e.target.value)}>
            <option value="USD">USD</option>
            <option value="COP">COP</option>
          </select>
        </label>
      </div>

      {error && <Aviso tipo="error">{error}</Aviso>}
      {cargando && !datos ? (
        <Cargando />
      ) : datos && k && kp ? (
        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile titulo="Ingreso neto" valor={dinero(k.neto, moneda)} actual={k.neto} previo={kp.neto} ayuda="Lo que queda después de comisiones de las plataformas, por las noches del periodo." />
            <Tile titulo="Reservas" valor={String(k.reservas)} actual={k.reservas} previo={kp.reservas} ayuda="Reservas confirmadas con noches en el periodo." />
            <Tile titulo="Tarifa promedio por noche" valor={dinero(k.tarifa, moneda)} actual={k.tarifa} previo={kp.tarifa} ayuda="Total cobrado dividido por las noches vendidas." />
            <Tile titulo="Ocupación" valor={`${k.ocupacion.toFixed(1)}%`} actual={k.ocupacion} previo={kp.ocupacion} ayuda="Noches ocupadas sobre todas las noches del periodo, incluidas las bloqueadas." />
            <Tile titulo="Estadía media" valor={`${k.estadia.toFixed(1)} noches`} actual={k.estadia} previo={kp.estadia} ayuda="Noches por reserva confirmada." />
            <Tile titulo="Cancelación" valor={`${k.cancelacion.toFixed(1)}%`} actual={k.cancelacion} previo={kp.cancelacion} invertido ayuda="Reservas canceladas sobre el total del periodo." />
            <Tile titulo="Calificación de reseñas" valor={calificacion != null ? `${calificacion.toFixed(2)} / 5` : "Sin reseñas"} ayuda={`${datos.resenas.length} reseñas publicadas en el periodo. Se traen desde Experiencia del huésped.`} />
            <Tile titulo="Comisiones de plataformas" valor={dinero(datos.actual.resumen.comisiones, moneda)} actual={datos.actual.resumen.comisiones} previo={datos.previo.resumen.comisiones} invertido ayuda="Lo que cobran Airbnb, Booking y Vrbo." />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Seccion titulo="Ocupación en el tiempo">
              <GraficoOcupacion serie={datos.actual.serie} />
            </Seccion>
            <Seccion titulo="Reservas por canal">
              <Canales canales={datos.actual.canales} moneda={moneda} />
            </Seccion>
          </div>

          <Seccion titulo="Por casa">
            <div className="overflow-x-auto">
              <table className="tabla">
                <thead>
                  <tr>
                    <th>Casa</th>
                    <th className="text-right">Ingreso neto</th>
                    <th className="text-right">Reservas</th>
                    <th className="text-right">Tarifa promedio</th>
                    <th className="text-right">Ocupación</th>
                    <th className="text-right">Estadía media</th>
                    <th className="text-right">Cancelación</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.actual.propiedades.map((p) => {
                    const c = kpis(p);
                    return (
                      <tr key={p.id}>
                        <td className="font-medium">{p.nombre}</td>
                        <td className="text-right">{dinero(c.neto, moneda)}</td>
                        <td className="text-right">{c.reservas}</td>
                        <td className="text-right">{c.tarifa ? dinero(c.tarifa, moneda) : "—"}</td>
                        <td className="text-right">
                          <span className="inline-flex items-center gap-2">
                            <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-linea sm:inline-block">
                              <span className="block h-full rounded-full bg-puerta" style={{ width: `${Math.min(100, c.ocupacion)}%` }} />
                            </span>
                            {c.ocupacion.toFixed(0)}%
                          </span>
                        </td>
                        <td className="text-right">{c.estadia ? c.estadia.toFixed(1) : "—"}</td>
                        <td className="text-right">{c.cancelacion.toFixed(0)}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Seccion>
          <p className="text-xs text-gris">
            Montos en {moneda}: las reservas en otra moneda no se suman aquí (cambia la moneda arriba). Los ingresos se reparten por noche, así que una
            reserva que cruza dos meses aporta a cada uno lo que le corresponde.
          </p>
        </div>
      ) : null}
    </div>
  );
}

function Tile({
  titulo,
  valor,
  actual,
  previo,
  invertido = false,
  ayuda,
}: {
  titulo: string;
  valor: string;
  actual?: number;
  previo?: number;
  invertido?: boolean;
  ayuda: string;
}) {
  const hayDelta = actual != null && previo != null && previo !== 0;
  const delta = hayDelta ? ((actual! - previo!) / Math.abs(previo!)) * 100 : 0;
  const bueno = invertido ? delta < 0 : delta > 0;
  return (
    <div className="rounded-lg border border-linea bg-white p-4" title={ayuda}>
      <p className="text-sm text-gris">{titulo}</p>
      <p className="mt-1 break-words font-display text-xl font-semibold tabular-nums sm:text-2xl lg:text-xl 2xl:text-2xl">{valor}</p>
      <p className="mt-1 text-xs">
        {hayDelta && Math.abs(delta) >= 0.05 ? (
          <span className={bueno ? "text-entrada" : "text-salida"}>
            {delta > 0 ? "▲" : "▼"} {Math.abs(delta).toFixed(1)}% <span className="text-gris">frente al periodo anterior</span>
          </span>
        ) : (
          <span className="text-gris">{hayDelta ? "Igual que el periodo anterior" : "Sin periodo anterior para comparar"}</span>
        )}
      </p>
    </div>
  );
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function GraficoOcupacion({ serie }: { serie: Metricas["serie"] }) {
  const [hover, setHover] = useState<number | null>(null);
  // Más de dos meses: se agrupa por mes; si no, por día
  const puntos = useMemo(() => {
    if (serie.length <= 62) {
      return serie.map((s) => ({
        etiqueta: `${Number(s.dia.slice(8))} ${MESES[Number(s.dia.slice(5, 7)) - 1]}`,
        corta: String(Number(s.dia.slice(8))),
        valor: pct(s.noches_ocupadas, s.noches_calendario),
        detalle: `${s.noches_ocupadas} de ${s.noches_calendario} casas`,
      }));
    }
    const porMes = new Map<string, { o: number; c: number }>();
    for (const s of serie) {
      const m = s.dia.slice(0, 7);
      const a = porMes.get(m) ?? { o: 0, c: 0 };
      a.o += s.noches_ocupadas;
      a.c += s.noches_calendario;
      porMes.set(m, a);
    }
    return [...porMes.entries()].map(([m, a]) => ({
      etiqueta: `${MESES[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`,
      corta: MESES[Number(m.slice(5)) - 1],
      valor: pct(a.o, a.c),
      detalle: `${a.o} de ${a.c} noches`,
    }));
  }, [serie]);

  if (!puntos.length) return <Vacio>Sin datos en el periodo.</Vacio>;
  const ancho = 640;
  const alto = 220;
  const izq = 34;
  const abajo = 22;
  const banda = (ancho - izq) / puntos.length;
  const barra = Math.min(24, Math.max(3, banda - 2));
  const arriba = 8;
  const y = (v: number) => arriba + (alto - abajo - arriba) * (1 - v / 100);
  const cadaCuanto = Math.ceil(puntos.length / 12);

  return (
    <div className="relative px-4 py-3">
      <svg viewBox={`0 0 ${ancho} ${alto}`} className="w-full" role="img" aria-label="Ocupación por periodo">
        {[0, 25, 50, 75, 100].map((t) => (
          <g key={t}>
            <line x1={izq} x2={ancho} y1={y(t)} y2={y(t)} stroke="var(--color-linea)" strokeWidth={1} />
            <text x={izq - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill="var(--color-gris)">
              {t}%
            </text>
          </g>
        ))}
        {puntos.map((p, i) => {
          const x = izq + i * banda + (banda - barra) / 2;
          const h = Math.max(0, alto - abajo - y(p.valor));
          const r = Math.min(4, h / 2, barra / 2);
          const top = y(p.valor);
          const base = alto - abajo;
          // Extremo redondeado arriba, recto en la base
          const d = h > 0
            ? `M${x},${base} L${x},${top + r} Q${x},${top} ${x + r},${top} L${x + barra - r},${top} Q${x + barra},${top} ${x + barra},${top + r} L${x + barra},${base} Z`
            : "";
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={izq + i * banda} y={0} width={banda} height={alto - abajo} fill="transparent" />
              {d && <path d={d} fill="var(--color-puerta)" opacity={hover === null || hover === i ? 1 : 0.45} />}
              {i % cadaCuanto === 0 && (
                <text x={izq + i * banda + banda / 2} y={alto - 6} textAnchor="middle" fontSize={10} fill="var(--color-gris)">
                  {p.corta}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div
          className="pointer-events-none absolute top-2 rounded-md border border-linea bg-white px-2 py-1 text-xs shadow"
          style={{ left: `calc(${((izq + hover * banda + banda / 2) / ancho) * 100}% )`, transform: "translateX(-50%)" }}
        >
          <p className="font-medium">{puntos[hover].etiqueta}</p>
          <p>
            {puntos[hover].valor.toFixed(0)}% ocupado, {puntos[hover].detalle}
          </p>
        </div>
      )}
    </div>
  );
}

function Canales({ canales, moneda }: { canales: Metricas["canales"]; moneda: string }) {
  const total = canales.reduce((s, c) => s + c.reservas, 0);
  if (!total) return <Vacio>Sin reservas en el periodo.</Vacio>;
  return (
    <ul className="space-y-3 px-4 py-4 text-sm">
      {canales
        .filter((c) => c.reservas > 0)
        .map((c) => {
          const p = pct(c.reservas, total);
          return (
            <li key={c.canal} title={`${c.canceladas} canceladas, ingreso neto ${dinero(c.neto, moneda)}`}>
              <div className="mb-1 flex justify-between">
                <span className="font-medium">{NOMBRE_CANAL[c.canal] ?? c.canal}</span>
                <span className="tabular-nums text-gris">
                  {c.reservas} reservas, {p.toFixed(0)}%
                </span>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-fondo">
                <div className="h-full rounded-r-full bg-puerta" style={{ width: `${p}%` }} />
              </div>
              <p className="mt-0.5 text-xs text-gris">Ingreso neto {dinero(c.neto, moneda)}</p>
            </li>
          );
        })}
    </ul>
  );
}
