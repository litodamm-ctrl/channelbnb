import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { invocarHospitable, invocarMensajes, mensajeError, supabase } from "../lib/supabase";
import { NOMBRE_CANAL, NOMBRE_ESTADO, deISO, fecha, hoyISO } from "../lib/formato";
import type { Borrador, Conversacion, Mensaje, Plantilla } from "../lib/tipos";
import { Aviso, Cargando, EncabezadoPagina, Vacio, useAvisar } from "../components/ui";

// Mismas categorías que el Inbox de Hospitable: por estado de la conversación y por etapa de la estadía
type Filtro = "todas" | "sin_leer" | "esperando" | "destacadas" | "archivadas" | "llegan" | "alojados" | "salieron";

const ESTADOS: { valor: Filtro; etiqueta: string }[] = [
  { valor: "todas", etiqueta: "Todos los mensajes" },
  { valor: "sin_leer", etiqueta: "Sin leer" },
  { valor: "esperando", etiqueta: "Esperando respuesta" },
  { valor: "destacadas", etiqueta: "Destacadas" },
  { valor: "archivadas", etiqueta: "Resueltas" },
];

const ETAPAS: { valor: Filtro; etiqueta: string }[] = [
  { valor: "llegan", etiqueta: "Próximas llegadas" },
  { valor: "alojados", etiqueta: "Alojados ahora" },
  { valor: "salieron", etiqueta: "Ya salieron" },
];

const VACIOS: Record<Filtro, string> = {
  todas: "Todavía no hay conversaciones. Se traen las de reservas activas o de los últimos 30 días.",
  sin_leer: "Estás al día: no hay mensajes sin leer.",
  esperando: "Ningún huésped está esperando respuesta.",
  destacadas: "No hay conversaciones destacadas. Usa la estrella en una conversación para tenerla a mano.",
  archivadas: "No hay conversaciones resueltas.",
  llegan: "No hay conversaciones de próximas llegadas.",
  alojados: "No hay conversaciones de huéspedes alojados ahora.",
  salieron: "No hay conversaciones de huéspedes que ya salieron.",
};

function cumple(c: Conversacion, f: Filtro, hoy: string) {
  switch (f) {
    case "sin_leer":
      return c.no_leidos > 0;
    case "esperando":
      return c.ultimo_remitente === "huesped";
    case "destacadas":
      return c.destacada;
    case "llegan":
      return c.check_in > hoy && c.estado !== "cancelada";
    case "alojados":
      return c.check_in <= hoy && c.check_out > hoy && c.estado !== "cancelada";
    case "salieron":
      return c.check_out <= hoy;
    default:
      return true;
  }
}

// Etapa de la estadía, como la muestra Hospitable en cada conversación
function etapa(c: Conversacion, hoy: string) {
  if (c.estado === "cancelada") return "Cancelada";
  const dias = (a: string, b: string) => Math.round((deISO(a).getTime() - deISO(b).getTime()) / 86_400_000);
  if (c.check_in > hoy) {
    const n = dias(c.check_in, hoy);
    if (n === 1) return "Llega mañana";
    return n <= 14 ? `Llega en ${n} días` : `Llega el ${fecha(c.check_in)}`;
  }
  if (c.check_in === hoy) return "Llega hoy";
  if (c.check_out > hoy) return c.check_out === hoy ? "Sale hoy" : `Alojado, sale el ${fecha(c.check_out)}`;
  if (c.check_out === hoy) return "Sale hoy";
  const n = dias(hoy, c.check_out);
  return n === 1 ? "Salió ayer" : `Salió hace ${n} días`;
}

const hora = new Intl.DateTimeFormat("es-CO", { hour: "numeric", minute: "2-digit" });
const diaCorto = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short" });

function cuandoCorto(ts: string) {
  const d = new Date(ts);
  const hoy = new Date();
  return d.toDateString() === hoy.toDateString() ? hora.format(d) : diaCorto.format(d);
}

function etiquetaOrigen(origen: string | null) {
  switch ((origen ?? "").toLowerCase()) {
    case "automated":
      return "Automático";
    case "ai":
      return "IA de Hospitable";
    case "app":
      return "Enviado desde Propertia";
    case "public_api":
      return "Enviado por API";
    default:
      return null;
  }
}

// Ver los mensajes traducidos al español o en el idioma en que se escribieron. Se recuerda en este navegador.
type IdiomaVista = "es" | "original";
const CLAVE_IDIOMA = "propertia.inbox.idioma";

function idiomaGuardado(): IdiomaVista {
  try {
    return localStorage.getItem(CLAVE_IDIOMA) === "original" ? "original" : "es";
  } catch {
    return "es";
  }
}

const nombresIdioma = (() => {
  try {
    return new Intl.DisplayNames(["es"], { type: "language" });
  } catch {
    return null;
  }
})();

function nombreIdioma(codigo: string | null) {
  if (!codigo) return "otro idioma";
  try {
    return nombresIdioma?.of(codigo) ?? codigo;
  } catch {
    return codigo;
  }
}

function SelectorIdioma({ valor, onCambio }: { valor: IdiomaVista; onCambio: (v: IdiomaVista) => void }) {
  const opciones: { v: IdiomaVista; texto: string }[] = [
    { v: "es", texto: "Español" },
    { v: "original", texto: "Idioma original" },
  ];
  return (
    <div className="flex items-center gap-2">
      <span id="ver-mensajes" className="text-sm text-gris">
        Ver mensajes en
      </span>
      <div role="radiogroup" aria-labelledby="ver-mensajes" className="inline-flex rounded-md border border-linea bg-white p-0.5">
        {opciones.map((o) => (
          <button
            key={o.v}
            role="radio"
            aria-checked={valor === o.v}
            onClick={() => onCambio(o.v)}
            className={`rounded px-3 py-1 text-sm ${valor === o.v ? "bg-puerta font-semibold text-white" : "text-tinta hover:bg-fondo"}`}
          >
            {o.texto}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function Inbox() {
  const avisar = useAvisar();
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [idioma, setIdiomaVista] = useState<IdiomaVista>(idiomaGuardado);
  const cambiarIdioma = (v: IdiomaVista) => {
    setIdiomaVista(v);
    try {
      localStorage.setItem(CLAVE_IDIOMA, v);
    } catch {
      /* el navegador no guarda preferencias: queda solo para esta visita */
    }
  };
  const hoy = hoyISO();
  const [buscar, setBuscar] = useState("");
  // Desde una reserva (calendario o lista) se llega con ?reserva=<id>
  const [params] = useSearchParams();
  const [abierta, setAbierta] = useState<string | null>(params.get("reserva"));
  const [buscandoReserva, setBuscandoReserva] = useState(false);
  const [sincronizando, setSincronizando] = useState(false);
  const [ultimaSync, setUltimaSync] = useState<Date | null>(null);
  const [errorSync, setErrorSync] = useState<string | null>(null);
  const ultimaReservas = useRef(0);

  const lista = useConsulta(async () => {
    const r = await supabase.rpc("inbox", { p_archivadas: filtro === "archivadas" });
    return datosDe(r) as Conversacion[];
  }, [filtro]);

  // Trae lo nuevo de Hospitable; si llegaron reservas que la app no conoce, actualiza reservas (máximo cada 10 min)
  const sincronizar = useCallback(
    async (manual = false) => {
      setSincronizando(true);
      try {
        const r = await invocarMensajes<{ reservas_nuevas?: number; mensajes?: number }>({ accion: "sincronizar" });
        if ((r.reservas_nuevas ?? 0) > 0 && Date.now() - ultimaReservas.current > 10 * 60_000) {
          ultimaReservas.current = Date.now();
          await invocarHospitable({ accion: "sincronizar" });
          await invocarMensajes({ accion: "sincronizar" });
        }
        setUltimaSync(new Date());
        setErrorSync(null);
        lista.recargar();
      } catch (e) {
        setErrorSync(mensajeError(e));
        if (manual) avisar(mensajeError(e), "error");
      } finally {
        setSincronizando(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lista.recargar, avisar]
  );

  // Al abrir y cada minuto mientras la pantalla esté abierta
  useEffect(() => {
    sincronizar();
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") sincronizar();
    }, 60_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const conversaciones = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    return (lista.datos ?? []).filter(
      (c) =>
        cumple(c, filtro, hoy) &&
        (!q || (c.huesped ?? "").toLowerCase().includes(q) || (c.propiedad ?? "").toLowerCase().includes(q))
    );
  }, [lista.datos, buscar, filtro, hoy]);

  const seleccionada = (lista.datos ?? []).find((c) => c.reserva_id === abierta) ?? null;

  const pedida = params.get("reserva");
  const yaBuscada = useRef(false);
  useEffect(() => {
    if (!pedida || yaBuscada.current || !lista.datos || lista.datos.some((c) => c.reserva_id === pedida)) return;
    yaBuscada.current = true;
    setBuscandoReserva(true);
    invocarMensajes({ accion: "sincronizar", reserva_id: pedida })
      .then(() => lista.recargar())
      .catch(() => {})
      .finally(() => setBuscandoReserva(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedida, lista.datos]);
  // Los conteos solo tienen sentido sobre la lista activa (las resueltas vienen aparte)
  const conteo = (f: Filtro) => (filtro === "archivadas" ? null : (lista.datos ?? []).filter((c) => cumple(c, f, hoy)).length);

  return (
    <div>
      <EncabezadoPagina
        titulo="Inbox"
        descripcion="Mensajes de Airbnb, Booking y Vrbo que llegan por Hospitable. El agente deja borradores; nada sale sin que alguien lo envíe."
        acciones={
          <div className="flex flex-wrap items-center gap-3">
            <SelectorIdioma valor={idioma} onCambio={cambiarIdioma} />
            <button className="btn btn-secundario" onClick={() => sincronizar(true)} disabled={sincronizando}>
              {sincronizando ? "Actualizando…" : "Actualizar"}
            </button>
          </div>
        }
      />
      {errorSync && (
        <div className="mb-3">
          <Aviso tipo="error">No se pudieron traer los mensajes nuevos: {errorSync}</Aviso>
        </div>
      )}

      <div className="grid overflow-hidden rounded-lg border border-linea bg-white lg:h-[calc(100vh-12rem)] lg:grid-cols-[12rem_21rem_1fr]">
        <nav className="hidden min-h-0 overflow-y-auto border-r border-linea bg-fondo/60 py-3 lg:block" aria-label="Categorías del inbox">
          <p className="px-4 pb-1 text-xs font-semibold text-gris">Estado</p>
          {ESTADOS.map((o) => (
            <Categoria key={o.valor} activa={filtro === o.valor} n={o.valor === "archivadas" ? null : conteo(o.valor)} onClick={() => setFiltro(o.valor)}>
              {o.etiqueta}
            </Categoria>
          ))}
          <p className="px-4 pb-1 pt-4 text-xs font-semibold text-gris">Etapa de la estadía</p>
          {ETAPAS.map((o) => (
            <Categoria key={o.valor} activa={filtro === o.valor} n={conteo(o.valor)} onClick={() => setFiltro(o.valor)}>
              {o.etiqueta}
            </Categoria>
          ))}
        </nav>
        <aside className={`flex min-h-0 flex-col border-linea lg:border-r ${abierta ? "hidden lg:flex" : "flex"}`}>
          <div className="space-y-2 border-b border-linea p-3">
            <div className="lg:hidden">
            <select
              className="campo py-1.5"
              value={filtro}
              onChange={(e) => setFiltro(e.target.value as Filtro)}
              aria-label="Categoría"
            >
              <optgroup label="Estado">
                {ESTADOS.map((o) => (
                  <option key={o.valor} value={o.valor}>{o.etiqueta}</option>
                ))}
              </optgroup>
              <optgroup label="Etapa de la estadía">
                {ETAPAS.map((o) => (
                  <option key={o.valor} value={o.valor}>{o.etiqueta}</option>
                ))}
              </optgroup>
            </select>
            </div>
            <input
              className="campo py-1.5"
              placeholder="Buscar huésped o casa"
              value={buscar}
              onChange={(e) => setBuscar(e.target.value)}
              aria-label="Buscar conversación"
            />
            <p className="text-xs text-gris">
              {ultimaSync ? `Se actualiza cada minuto. Última vez: ${hora.format(ultimaSync)}` : "Buscando mensajes nuevos…"}
            </p>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {lista.cargando && !lista.datos ? (
              <Cargando />
            ) : conversaciones.length === 0 ? (
              <Vacio>{VACIOS[filtro]}</Vacio>
            ) : (
              <ul>
                {conversaciones.map((c) => (
                  <li key={c.reserva_id}>
                    <button
                      onClick={() => setAbierta(c.reserva_id)}
                      className={`block w-full border-b border-linea px-3 py-2.5 text-left hover:bg-fondo ${
                        abierta === c.reserva_id ? "bg-fondo" : ""
                      }`}
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <span className={`flex min-w-0 items-center gap-1 ${c.no_leidos ? "font-semibold" : "font-medium"}`}>
                          {c.destacada && <span className="shrink-0 text-ocre" aria-label="Destacada">★</span>}
                          <span className="truncate">{c.huesped ?? "Sin nombre"}</span>
                        </span>
                        <span className="shrink-0 text-xs text-gris">{cuandoCorto(c.ultimo_en)}</span>
                      </span>
                      <span className="block truncate text-xs text-gris">
                        <span className="font-medium text-tinta/80">{etapa(c, hoy)}</span>, {c.propiedad ?? "Sin casa"}
                      </span>
                      <span className="mt-0.5 flex items-center gap-2">
                        <span className={`line-clamp-1 flex-1 text-sm ${c.no_leidos ? "text-tinta" : "text-gris"}`}>
                          {c.ultimo_remitente === "anfitrion" ? "Tú: " : ""}
                          {(idioma === "es" && c.ultimo_cuerpo_es) || c.ultimo_cuerpo || "(sin texto)"}
                        </span>
                        {c.borrador_pendiente && (
                          <span className="shrink-0 rounded bg-[#eef3f9] px-1.5 py-0.5 text-[0.7rem] font-semibold text-puerta">Borrador</span>
                        )}
                        {c.no_leidos > 0 && (
                          <span className="shrink-0 rounded-full bg-puerta px-1.5 text-[0.7rem] font-semibold text-white">{c.no_leidos}</span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        <section className={`min-h-[28rem] min-w-0 flex-col ${abierta ? "flex" : "hidden lg:flex"}`}>
          {seleccionada ? (
            <Hilo
              key={seleccionada.reserva_id}
              c={seleccionada}
              idioma={idioma}
              onVolver={() => setAbierta(null)}
              onCambio={lista.recargar}
            />
          ) : abierta && lista.datos ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
              <Vacio>
                {buscandoReserva
                  ? "Buscando los mensajes de esta reserva en Hospitable…"
                  : filtro === "archivadas"
                    ? "Esta conversación no está entre las resueltas."
                    : "Esta reserva todavía no tiene mensajes en el inbox, o está entre las resueltas."}
              </Vacio>
              <button className="text-sm font-medium text-puerta hover:underline" onClick={() => setAbierta(null)}>
                Ver todas las conversaciones
              </button>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center p-8">
              <Vacio>Elige una conversación para leerla y responder.</Vacio>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Hilo({ c, idioma, onVolver, onCambio }: { c: Conversacion; idioma: IdiomaVista; onVolver: () => void; onCambio: () => void }) {
  const avisar = useAvisar();
  const { puede } = useSesion();
  const [texto, setTexto] = useState("");
  const [deBorrador, setDeBorrador] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [sugiriendo, setSugiriendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fin = useRef<HTMLDivElement>(null);
  // Mensajes en los que se pidió ver la otra versión (original o traducción)
  const [volteados, setVolteados] = useState<Set<string>>(new Set());
  const [traduciendo, setTraduciendo] = useState(false);
  const [errorTraduccion, setErrorTraduccion] = useState<string | null>(null);
  const intentoTraduccion = useRef("");

  const hilo = useConsulta(async () => {
    const [m, b] = await Promise.all([
      supabase.from("mensajes").select("*").eq("reserva_id", c.reserva_id).order("enviado_en"),
      supabase.from("borradores").select("*").eq("reserva_id", c.reserva_id).eq("estado", "pendiente").order("creado_en", { ascending: false }).limit(1),
    ]);
    return { mensajes: datosDe(m) as Mensaje[], borrador: (datosDe(b) as Borrador[])[0] ?? null };
  }, [c.reserva_id, c.ultimo_en, c.borrador_pendiente]);

  const plantillas = useConsulta(async () => {
    const r = await supabase.from("plantillas").select("*").eq("activa", true).order("orden").order("titulo");
    return datosDe(r) as Plantilla[];
  }, []);

  // Al abrir: trae el hilo completo y marca como leída
  useEffect(() => {
    invocarMensajes({ accion: "sincronizar", reserva_id: c.reserva_id })
      .then(() => hilo.recargar())
      .catch(() => {});
    supabase.rpc("marcar_leida", { p_reserva_id: c.reserva_id }).then(() => onCambio());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.reserva_id]);

  useEffect(() => {
    fin.current?.scrollIntoView({ block: "end" });
  }, [hilo.datos?.mensajes.length]);

  // En español: traduce (una sola vez, queda guardado) los mensajes que aún no tienen traducción
  const faltanTraducir = (hilo.datos?.mensajes ?? []).filter((m) => !m.traducido_en && m.cuerpo?.trim()).length;
  useEffect(() => {
    if (idioma !== "es") {
      intentoTraduccion.current = ""; // al volver a español se intenta de nuevo
      return;
    }
    if (!faltanTraducir) return;
    const clave = `${c.reserva_id}:${faltanTraducir}`;
    if (intentoTraduccion.current === clave) return; // no reintentar en bucle si algo falla
    intentoTraduccion.current = clave;
    let vigente = true;
    setTraduciendo(true);
    setErrorTraduccion(null);
    (async () => {
      try {
        for (let vuelta = 0; vuelta < 4; vuelta++) {
          const r = await invocarMensajes<{ traducidos: number; pendientes: number }>({ accion: "traducir", reserva_id: c.reserva_id });
          if (!vigente) return;
          if (!r.pendientes || !r.traducidos) break;
        }
        if (vigente) {
          hilo.recargar();
          onCambio();
        }
      } catch (e) {
        if (vigente) setErrorTraduccion(mensajeError(e));
      } finally {
        if (vigente) setTraduciendo(false);
      }
    })();
    return () => {
      vigente = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idioma, c.reserva_id, faltanTraducir]);

  // Al cambiar el selector general, todos los mensajes siguen la nueva elección
  useEffect(() => setVolteados(new Set()), [idioma]);

  function voltear(id: string) {
    setVolteados((v) => {
      const n = new Set(v);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function usarPlantilla(id: string) {
    const p = plantillas.datos?.find((x) => x.id === id);
    if (!p) return;
    const { data, error: err } = await supabase.rpc("redactar", { p_texto: p.cuerpo, p_reserva_id: c.reserva_id });
    if (err) return avisar(mensajeError(err), "error");
    // Si el texto viene del borrador del agente, sigue contando como respuesta de la IA
    setTexto((t) => (t.trim() ? `${t.trim()}\n\n${data}` : String(data)));
  }

  async function sugerir() {
    setSugiriendo(true);
    setError(null);
    try {
      await invocarMensajes({ accion: "sugerir", reserva_id: c.reserva_id });
      hilo.recargar();
      onCambio();
    } catch (e) {
      setError(mensajeError(e));
    } finally {
      setSugiriendo(false);
    }
  }

  async function descartar(b: Borrador) {
    const { error: err } = await supabase.rpc("descartar_borrador", { p_id: b.id });
    if (err) return avisar(mensajeError(err), "error");
    if (deBorrador === b.id) setDeBorrador(null);
    hilo.recargar();
    onCambio();
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!texto.trim()) return;
    setEnviando(true);
    setError(null);
    try {
      await invocarMensajes({ accion: "enviar", reserva_id: c.reserva_id, texto, borrador_id: deBorrador });
      setTexto("");
      setDeBorrador(null);
      hilo.recargar();
      onCambio();
    } catch (err) {
      setError(mensajeError(err));
    } finally {
      setEnviando(false);
    }
  }

  async function destacar() {
    const { error: err } = await supabase.rpc("destacar_conversacion", { p_reserva_id: c.reserva_id, p_destacar: !c.destacada });
    if (err) return avisar(mensajeError(err), "error");
    onCambio();
  }

  async function archivar() {
    const { error: err } = await supabase.rpc("archivar_conversacion", { p_reserva_id: c.reserva_id, p_archivar: !c.archivada });
    if (err) return avisar(mensajeError(err), "error");
    avisar(c.archivada ? "Conversación de vuelta en el inbox" : "Conversación marcada como resuelta");
    onCambio();
    onVolver();
  }

  const borrador = hilo.datos?.borrador ?? null;
  const puedeEscribir = puede("admin", "operador", "contador");

  return (
    <>
      <header className="flex flex-wrap items-center gap-3 border-b border-linea px-4 py-3">
        <button className="text-sm font-medium text-puerta lg:hidden" onClick={onVolver}>
          Volver
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-display text-lg font-semibold">{c.huesped ?? "Sin nombre"}</h2>
          <p className="truncate text-sm text-gris">
            {c.propiedad ?? "Sin casa"}, {fecha(c.check_in, true)} a {fecha(c.check_out, true)}, {NOMBRE_CANAL[c.canal] ?? c.canal},{" "}
            {(NOMBRE_ESTADO[c.estado] ?? c.estado).toLowerCase()}
          </p>
        </div>
        <button
          className={`btn btn-secundario px-2.5 py-1 text-base leading-none ${c.destacada ? "text-ocre" : "text-gris"}`}
          onClick={destacar}
          aria-pressed={c.destacada}
          aria-label={c.destacada ? "Quitar de destacadas" : "Destacar"}
          title={c.destacada ? "Quitar de destacadas" : "Destacar"}
        >
          {c.destacada ? "★" : "☆"}
        </button>
        <button className="btn btn-secundario py-1 text-sm" onClick={archivar}>
          {c.archivada ? "Devolver al inbox" : "Marcar resuelta"}
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-fondo px-4 py-4">
        {idioma === "es" && traduciendo && (
          <p className="text-center text-xs text-gris" role="status">
            Traduciendo al español…
          </p>
        )}
        {idioma === "es" && errorTraduccion && (
          <Aviso tipo="alerta">No se pudo traducir esta conversación: {errorTraduccion} Se muestra en el idioma original.</Aviso>
        )}
        {hilo.cargando && !hilo.datos ? (
          <Cargando />
        ) : (
          (hilo.datos?.mensajes ?? []).map((m) => {
            const propio = m.remitente === "anfitrion";
            const origen = etiquetaOrigen(m.origen);
            // Qué versión mostrar: la elegida arriba, salvo en los mensajes que se voltearon
            const traducible = Boolean(m.texto_es);
            const enEspanol = traducible && (idioma === "es") !== volteados.has(m.id);
            const texto = enEspanol ? m.texto_es : m.cuerpo;
            return (
              <div key={m.id} className={`flex ${propio ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-lg px-3 py-2 text-sm shadow-sm sm:max-w-[70%] ${
                    propio ? "bg-puerta text-white" : "border border-linea bg-white text-tinta"
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words" lang={enEspanol ? "es" : (m.idioma ?? undefined)}>
                    {texto || "(sin texto)"}
                  </p>
                  {(m.adjuntos ?? []).filter((a) => a?.url).map((a, i) => (
                    <a key={i} href={a.url} target="_blank" rel="noreferrer" className="mt-1 block text-xs underline">
                      {a.type === "video" ? "Ver video" : "Ver imagen"}
                    </a>
                  ))}
                  <p className={`mt-1 text-[0.7rem] ${propio ? "text-white/70" : "text-gris"}`}>
                    {[m.autor, origen, `${diaCorto.format(new Date(m.enviado_en))}, ${hora.format(new Date(m.enviado_en))}`]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                  {traducible && (
                    <p className={`mt-0.5 text-[0.7rem] ${propio ? "text-white/70" : "text-gris"}`}>
                      {enEspanol ? `Traducido del ${nombreIdioma(m.idioma)}. ` : ""}
                      <button
                        type="button"
                        onClick={() => voltear(m.id)}
                        className={`font-semibold underline ${propio ? "text-white" : "text-puerta"}`}
                      >
                        {enEspanol ? "Ver original" : "Ver en español"}
                      </button>
                    </p>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={fin} />
      </div>

      {puedeEscribir && (
        <form onSubmit={enviar} className="space-y-2 border-t border-linea p-3">
          {error && <Aviso tipo="error">{error}</Aviso>}
          {borrador && deBorrador !== borrador.id && (
            <div className="rounded-md border border-[#c9d6e6] bg-[#eef3f9] p-3 text-sm">
              <p className="mb-1 text-xs font-semibold text-puerta">Borrador del agente{borrador.modelo ? ` (${borrador.modelo})` : ""}</p>
              <p className="max-h-28 overflow-y-auto whitespace-pre-wrap text-tinta">{borrador.texto}</p>
              <div className="mt-2 flex gap-3">
                <button
                  type="button"
                  className="btn btn-primario py-1 text-sm"
                  onClick={() => {
                    setTexto(borrador.texto);
                    setDeBorrador(borrador.id);
                  }}
                >
                  Usar y revisar
                </button>
                <button type="button" className="text-sm font-medium text-gris hover:text-salida" onClick={() => descartar(borrador)}>
                  Descartar
                </button>
              </div>
            </div>
          )}
          <textarea
            className="campo min-h-24"
            placeholder="Escribe tu respuesta"
            value={texto}
            onChange={(e) => {
              setTexto(e.target.value);
              if (!e.target.value) setDeBorrador(null);
            }}
            aria-label="Respuesta"
          />
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="campo w-auto py-1.5 text-sm"
              value=""
              onChange={(e) => e.target.value && usarPlantilla(e.target.value)}
              aria-label="Insertar respuesta guardada"
            >
              <option value="">Respuesta guardada</option>
              {[...new Set((plantillas.datos ?? []).map((p) => p.categoria ?? "Otras"))].map((cat) => (
                <optgroup key={cat} label={cat}>
                  {(plantillas.datos ?? []).filter((p) => (p.categoria ?? "Otras") === cat).map((p) => (
                    <option key={p.id} value={p.id}>{p.titulo}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            <button type="button" className="btn btn-secundario py-1.5 text-sm" onClick={sugerir} disabled={sugiriendo}>
              {sugiriendo ? "Redactando…" : borrador ? "Otro borrador con IA" : "Borrador con IA"}
            </button>
            <span className="flex-1" />
            <button className="btn btn-primario" disabled={enviando || !texto.trim()}>
              {enviando ? "Enviando…" : "Enviar"}
            </button>
          </div>
        </form>
      )}
    </>
  );
}

function Categoria({ activa, n, onClick, children }: { activa: boolean; n: number | null; onClick: () => void; children: string }) {
  return (
    <button
      onClick={onClick}
      aria-current={activa ? "page" : undefined}
      className={`flex w-full items-center justify-between px-4 py-1.5 text-left text-sm ${
        activa ? "bg-white font-semibold text-puerta shadow-[inset_3px_0_0_var(--color-puerta)]" : "text-tinta hover:bg-white/70"
      }`}
    >
      <span className="truncate">{children}</span>
      {n ? <span className="ml-2 text-xs tabular-nums text-gris">{n}</span> : null}
    </button>
  );
}
