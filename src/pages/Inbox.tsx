import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { invocarHospitable, invocarMensajes, mensajeError, supabase } from "../lib/supabase";
import { NOMBRE_CANAL, NOMBRE_ESTADO, fecha } from "../lib/formato";
import type { Borrador, Conversacion, Mensaje, Plantilla } from "../lib/tipos";
import { Aviso, Cargando, EncabezadoPagina, Pestanas, Vacio, useAvisar } from "../components/ui";

type Filtro = "todas" | "sin_leer" | "archivadas";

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

export default function Inbox() {
  const avisar = useAvisar();
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [buscar, setBuscar] = useState("");
  const [abierta, setAbierta] = useState<string | null>(null);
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
        (filtro !== "sin_leer" || c.no_leidos > 0) &&
        (!q || (c.huesped ?? "").toLowerCase().includes(q) || (c.propiedad ?? "").toLowerCase().includes(q))
    );
  }, [lista.datos, buscar, filtro]);

  const seleccionada = (lista.datos ?? []).find((c) => c.reserva_id === abierta) ?? null;
  const sinLeer = (lista.datos ?? []).filter((c) => c.no_leidos > 0).length;

  return (
    <div>
      <EncabezadoPagina
        titulo="Inbox"
        descripcion="Mensajes de Airbnb, Booking y Vrbo que llegan por Hospitable. El agente deja borradores; nada sale sin que alguien lo envíe."
        acciones={
          <button className="btn btn-secundario" onClick={() => sincronizar(true)} disabled={sincronizando}>
            {sincronizando ? "Actualizando…" : "Actualizar"}
          </button>
        }
      />
      {errorSync && (
        <div className="mb-3">
          <Aviso tipo="error">No se pudieron traer los mensajes nuevos: {errorSync}</Aviso>
        </div>
      )}

      <div className="grid overflow-hidden rounded-lg border border-linea bg-white lg:h-[calc(100vh-12rem)] lg:grid-cols-[22rem_1fr]">
        <aside className={`flex min-h-0 flex-col border-linea lg:border-r ${abierta ? "hidden lg:flex" : "flex"}`}>
          <div className="space-y-2 border-b border-linea p-3">
            <Pestanas
              valor={filtro}
              onCambio={setFiltro}
              opciones={[
                { valor: "todas", etiqueta: "Todas" },
                { valor: "sin_leer", etiqueta: sinLeer ? `Sin leer (${sinLeer})` : "Sin leer" },
                { valor: "archivadas", etiqueta: "Archivadas" },
              ]}
            />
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
              <Vacio>
                {filtro === "sin_leer"
                  ? "Estás al día: no hay mensajes sin leer."
                  : filtro === "archivadas"
                    ? "No hay conversaciones archivadas."
                    : "Todavía no hay conversaciones. Se traen las de reservas activas o de los últimos 30 días."}
              </Vacio>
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
                        <span className={`truncate ${c.no_leidos ? "font-semibold" : "font-medium"}`}>{c.huesped ?? "Sin nombre"}</span>
                        <span className="shrink-0 text-xs text-gris">{cuandoCorto(c.ultimo_en)}</span>
                      </span>
                      <span className="block truncate text-xs text-gris">
                        {c.propiedad ?? "Sin casa"}, {fecha(c.check_in)} a {fecha(c.check_out)}
                      </span>
                      <span className="mt-0.5 flex items-center gap-2">
                        <span className={`line-clamp-1 flex-1 text-sm ${c.no_leidos ? "text-tinta" : "text-gris"}`}>
                          {c.ultimo_remitente === "anfitrion" ? "Tú: " : ""}
                          {c.ultimo_cuerpo || "(sin texto)"}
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
              onVolver={() => setAbierta(null)}
              onCambio={lista.recargar}
            />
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

function Hilo({ c, onVolver, onCambio }: { c: Conversacion; onVolver: () => void; onCambio: () => void }) {
  const avisar = useAvisar();
  const { puede } = useSesion();
  const [texto, setTexto] = useState("");
  const [deBorrador, setDeBorrador] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [sugiriendo, setSugiriendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fin = useRef<HTMLDivElement>(null);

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

  async function archivar() {
    const { error: err } = await supabase.rpc("archivar_conversacion", { p_reserva_id: c.reserva_id, p_archivar: !c.archivada });
    if (err) return avisar(mensajeError(err), "error");
    avisar(c.archivada ? "Conversación de vuelta en el inbox" : "Conversación archivada");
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
        <button className="btn btn-secundario py-1 text-sm" onClick={archivar}>
          {c.archivada ? "Devolver al inbox" : "Archivar"}
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-fondo px-4 py-4">
        {hilo.cargando && !hilo.datos ? (
          <Cargando />
        ) : (
          (hilo.datos?.mensajes ?? []).map((m) => {
            const propio = m.remitente === "anfitrion";
            const origen = etiquetaOrigen(m.origen);
            return (
              <div key={m.id} className={`flex ${propio ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-lg px-3 py-2 text-sm shadow-sm sm:max-w-[70%] ${
                    propio ? "bg-puerta text-white" : "border border-linea bg-white text-tinta"
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">{m.cuerpo || "(sin texto)"}</p>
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
              {(plantillas.datos ?? []).map((p) => (
                <option key={p.id} value={p.id}>{p.titulo}</option>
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
