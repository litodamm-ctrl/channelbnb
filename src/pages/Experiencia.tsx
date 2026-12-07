import { useEffect, useState, type FormEvent } from "react";
import { datosDe, useConsulta, useSesion } from "../lib/sesion";
import { invocarMensajes, mensajeError, supabase } from "../lib/supabase";
import { NOMBRE_CANAL, fecha, fechaHora } from "../lib/formato";
import type { Automatizacion, Guia, Plantilla, ReglaResena, Resena } from "../lib/tipos";
import { Aviso, Campo, Cargando, EncabezadoPagina, Modal, Pestanas, Seccion, Vacio, useAvisar } from "../components/ui";

type Vista = "guias" | "respuestas" | "automaticos" | "resenas";

const VARIABLES =
  "{huesped}, {nombre_completo}, {casa}, {llegada}, {salida}, {noches}, {huespedes}, {plataforma}, {total}, {hora_check_in}, {hora_check_out}, {direccion}, {como_llegar}, {acceso}, {wifi_red}, {wifi_clave}, {parqueo}, {codigo}";

export default function Experiencia() {
  const [vista, setVista] = useState<Vista>("automaticos");
  return (
    <div>
      <EncabezadoPagina
        titulo="Experiencia del huésped"
        descripcion="La información de cada casa, las respuestas que el equipo reutiliza, los mensajes automáticos y las reseñas. El agente de IA usa las guías y las respuestas guardadas para redactar."
      />
      <Pestanas
        valor={vista}
        onCambio={setVista}
        opciones={[
          { valor: "automaticos", etiqueta: "Mensajes automáticos" },
          { valor: "respuestas", etiqueta: "Respuestas guardadas" },
          { valor: "guias", etiqueta: "Guía de las casas" },
          { valor: "resenas", etiqueta: "Reseñas" },
        ]}
      />
      {vista === "guias" && <Guias />}
      {vista === "respuestas" && <Respuestas />}
      {vista === "automaticos" && <Automaticos />}
      {vista === "resenas" && <Resenas />}
    </div>
  );
}

// ---------- Guías ----------

const CAMPOS_GUIA: { k: keyof Guia; etiqueta: string; ayuda?: string; largo?: boolean }[] = [
  { k: "direccion", etiqueta: "Dirección" },
  { k: "hora_check_in", etiqueta: "Hora de entrada", ayuda: "Por ejemplo: 3:00 p. m." },
  { k: "hora_check_out", etiqueta: "Hora de salida", ayuda: "Por ejemplo: 11:00 a. m." },
  { k: "wifi_red", etiqueta: "Wifi: nombre de la red" },
  { k: "wifi_clave", etiqueta: "Wifi: clave" },
  { k: "como_llegar", etiqueta: "Cómo llegar", largo: true, ayuda: "Desde el aeropuerto, puntos de referencia, en qué puerta tocar." },
  { k: "acceso", etiqueta: "Acceso a la casa", largo: true, ayuda: "Códigos, cajilla de llaves o quién recibe. El agente solo lo comparte cerca de la llegada." },
  { k: "parqueo", etiqueta: "Parqueo", largo: true },
  { k: "reglas", etiqueta: "Reglas de la casa", largo: true },
  { k: "casa_info", etiqueta: "Cómo funciona la casa", largo: true, ayuda: "Aire acondicionado, agua caliente, piscina, basura, lavadora." },
  { k: "recomendaciones", etiqueta: "Recomendaciones", largo: true, ayuda: "Restaurantes, playas, tours y transporte que recomiendan." },
  { k: "emergencias", etiqueta: "Emergencias", largo: true, ayuda: "Teléfono del equipo, clínica cercana, qué hacer si se va la luz." },
  { k: "notas_agente", etiqueta: "Notas internas para el agente", largo: true, ayuda: "Lo que el agente debe saber pero no copiar tal cual (políticas, excepciones, tono)." },
];

function Guias() {
  const { catalogos } = useSesion();
  const avisar = useAvisar();
  const casas = catalogos.propiedades.filter((p) => p.activa);
  const [casa, setCasa] = useState(casas[0]?.id ?? "");
  const [f, setF] = useState<Partial<Guia>>({});
  const [guardando, setGuardando] = useState(false);
  const [importando, setImportando] = useState(false);

  const { datos, cargando, recargar } = useConsulta(async () => {
    const r = await supabase.from("guias").select("*");
    return datosDe(r) as Guia[];
  }, []);

  useEffect(() => {
    const g = datos?.find((x) => x.propiedad_id === casa);
    setF(g ?? { propiedad_id: casa });
  }, [datos, casa]);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setGuardando(true);
    const fila: Record<string, unknown> = { propiedad_id: casa, actualizado_en: new Date().toISOString() };
    for (const c of CAMPOS_GUIA) fila[c.k] = (f[c.k] as string | null | undefined)?.trim() || null;
    const { error } = await supabase.from("guias").upsert(fila, { onConflict: "propiedad_id" });
    setGuardando(false);
    if (error) return avisar(mensajeError(error), "error");
    avisar("Guía guardada");
    recargar();
  }

  async function importar() {
    setImportando(true);
    try {
      const r = await invocarMensajes<{ guias: number }>({ accion: "guias_importar" });
      avisar(`Guías actualizadas desde Hospitable: ${r.guias} casas`);
      recargar();
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setImportando(false);
    }
  }

  if (!casas.length) return <Vacio>No hay casas activas.</Vacio>;
  const llenas = new Set((datos ?? []).filter((g) => g.direccion || g.acceso || g.wifi_red).map((g) => g.propiedad_id));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-linea bg-white px-4 py-3 text-sm">
        <p className="max-w-2xl text-gris">
          Las guías se copian de Hospitable, que es lo mismo que ve el huésped en Airbnb. Traerlas de nuevo solo llena los campos vacíos: lo que
          edites aquí no se pierde.
        </p>
        <button className="btn btn-secundario py-1.5 text-sm" onClick={importar} disabled={importando}>
          {importando ? "Trayendo…" : "Traer de Hospitable"}
        </button>
      </div>
      <div className="grid gap-6 lg:grid-cols-[14rem_1fr]">
        <nav className="flex flex-wrap gap-1 lg:flex-col" aria-label="Casas">
          {casas.map((c) => (
            <button
              key={c.id}
              onClick={() => setCasa(c.id)}
              className={`flex items-center justify-between rounded-md px-3 py-2 text-left text-sm ${
                casa === c.id ? "bg-puerta font-semibold text-white" : "hover:bg-white"
              }`}
            >
              {c.nombre}
              {!llenas.has(c.id) && <span className={`ml-2 text-xs ${casa === c.id ? "text-white/70" : "text-gris"}`}>sin guía</span>}
            </button>
          ))}
        </nav>
        <Seccion titulo={casas.find((c) => c.id === casa)?.nombre ?? ""}>
          {cargando && !datos ? (
            <Cargando />
          ) : (
            <form onSubmit={guardar} className="grid gap-3 p-4 sm:grid-cols-2">
              {CAMPOS_GUIA.map((c) => (
                <Campo key={c.k} etiqueta={c.etiqueta} ayuda={c.ayuda} className={c.largo ? "sm:col-span-2" : ""}>
                  {c.largo ? (
                    <textarea
                      className="campo min-h-20"
                      value={(f[c.k] as string) ?? ""}
                      onChange={(e) => setF({ ...f, [c.k]: e.target.value })}
                    />
                  ) : (
                    <input className="campo" value={(f[c.k] as string) ?? ""} onChange={(e) => setF({ ...f, [c.k]: e.target.value })} />
                  )}
                </Campo>
              ))}
              <div className="flex justify-end sm:col-span-2">
                <button className="btn btn-primario" disabled={guardando}>
                  {guardando ? "Guardando…" : "Guardar guía"}
                </button>
              </div>
            </form>
          )}
        </Seccion>
      </div>
    </div>
  );
}

// ---------- Respuestas guardadas ----------

function Respuestas() {
  const avisar = useAvisar();
  const [editando, setEditando] = useState<Partial<Plantilla> | null>(null);
  const { datos, cargando, recargar } = useConsulta(async () => {
    const r = await supabase.from("plantillas").select("*").order("orden").order("titulo");
    return datosDe(r) as Plantilla[];
  }, []);

  async function borrar(p: Plantilla) {
    const { error } = await supabase.from("plantillas").delete().eq("id", p.id);
    if (error) return avisar(mensajeError(error), "error");
    avisar("Respuesta borrada");
    recargar();
  }

  return (
    <Seccion
      titulo="Respuestas guardadas"
      acciones={
        <button className="btn btn-primario py-1.5 text-sm" onClick={() => setEditando({ titulo: "", cuerpo: "", categoria: "", orden: (datos?.length ?? 0) + 1, activa: true })}>
          Nueva respuesta
        </button>
      }
    >
      <p className="px-4 pt-3 text-sm text-gris">
        Se insertan desde el inbox con los datos de la reserva y de la guía. Variables: {VARIABLES}.
      </p>
      {cargando && !datos ? (
        <Cargando />
      ) : !datos?.length ? (
        <Vacio>Todavía no hay respuestas guardadas.</Vacio>
      ) : (
        <ul className="divide-y divide-linea">
          {datos.map((p) => (
            <li key={p.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {p.titulo}
                  {p.categoria && <span className="ml-2 text-xs font-normal text-gris">{p.categoria}</span>}
                  {!p.activa && <span className="ml-2 text-xs font-normal text-gris">(oculta)</span>}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap text-sm text-gris">{p.cuerpo}</p>
              </div>
              <span className="flex gap-3 text-sm">
                <button className="font-medium text-puerta hover:underline" onClick={() => setEditando(p)}>Editar</button>
                <button className="font-medium text-gris hover:text-salida" onClick={() => borrar(p)}>Borrar</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <Modal titulo={editando?.id ? "Editar respuesta" : "Nueva respuesta"} abierto={editando !== null} onCerrar={() => setEditando(null)}>
        {editando && (
          <FormPlantilla
            p={editando}
            onListo={() => {
              setEditando(null);
              avisar("Respuesta guardada");
              recargar();
            }}
          />
        )}
      </Modal>
    </Seccion>
  );
}

function FormPlantilla({ p, onListo }: { p: Partial<Plantilla>; onListo: () => void }) {
  const [f, setF] = useState({ titulo: p.titulo ?? "", cuerpo: p.cuerpo ?? "", categoria: p.categoria ?? "", activa: p.activa ?? true });
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setGuardando(true);
    const fila = { titulo: f.titulo.trim(), cuerpo: f.cuerpo.trim(), categoria: f.categoria.trim() || null, activa: f.activa, orden: p.orden ?? 0 };
    const { error: err } = p.id
      ? await supabase.from("plantillas").update(fila).eq("id", p.id)
      : await supabase.from("plantillas").insert(fila);
    setGuardando(false);
    if (err) return setError(mensajeError(err));
    onListo();
  }

  return (
    <form onSubmit={guardar} className="space-y-3">
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Campo etiqueta="Título">
          <input className="campo" value={f.titulo} onChange={(e) => setF({ ...f, titulo: e.target.value })} required maxLength={120} />
        </Campo>
        <Campo etiqueta="Categoría">
          <input className="campo" value={f.categoria} onChange={(e) => setF({ ...f, categoria: e.target.value })} placeholder="Llegada, Durante la estadía" />
        </Campo>
      </div>
      <Campo etiqueta="Mensaje" ayuda={`Variables: ${VARIABLES}`}>
        <textarea className="campo min-h-36" value={f.cuerpo} onChange={(e) => setF({ ...f, cuerpo: e.target.value })} required maxLength={4000} />
      </Campo>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={f.activa} onChange={(e) => setF({ ...f, activa: e.target.checked })} />
        Mostrar en el inbox
      </label>
      <div className="flex justify-end">
        <button className="btn btn-primario" disabled={guardando}>{guardando ? "Guardando…" : "Guardar respuesta"}</button>
      </div>
    </form>
  );
}

// ---------- Mensajes automáticos ----------

const MOMENTOS: Record<Automatizacion["momento"], string> = {
  al_confirmar: "Al confirmarse la reserva",
  antes_llegada: "Días antes de la llegada",
  dia_llegada: "El día de llegada",
  despues_llegada: "Días después de la llegada",
  antes_salida: "Días antes de la salida",
  dia_salida: "El día de salida",
  despues_salida: "Días después de la salida",
};

// Mismas etapas en que Hospitable agrupa sus reglas de mensajería
const GRUPOS: { titulo: string; momentos: Automatizacion["momento"][] }[] = [
  { titulo: "Al reservar", momentos: ["al_confirmar"] },
  { titulo: "Antes de la llegada", momentos: ["antes_llegada"] },
  { titulo: "Durante la estadía", momentos: ["dia_llegada", "despues_llegada", "antes_salida", "dia_salida"] },
  { titulo: "Después de la salida", momentos: ["despues_salida"] },
];

function describirMomento(a: Automatizacion) {
  const h = a.hora.slice(0, 5);
  switch (a.momento) {
    case "al_confirmar":
      return a.dias ? `${a.dias} ${a.dias === 1 ? "día" : "días"} después de confirmarse` : "Apenas se confirma";
    case "dia_llegada":
      return `El día de llegada, ${h}`;
    case "dia_salida":
      return `El día de salida, ${h}`;
    case "antes_llegada":
      return `${a.dias} ${a.dias === 1 ? "día" : "días"} antes de la llegada, ${h}`;
    case "despues_llegada":
      return `${a.dias} ${a.dias === 1 ? "día" : "días"} después de la llegada, ${h}`;
    case "antes_salida":
      return `${a.dias} ${a.dias === 1 ? "día" : "días"} antes de la salida, ${h}`;
    case "despues_salida":
      return `${a.dias} ${a.dias === 1 ? "día" : "días"} después de la salida, ${h}`;
  }
}

interface Programado {
  automatizacion_id: string;
  automatizacion: string;
  activa: boolean;
  reserva_id: string;
  huesped: string | null;
  propiedad: string;
  canal: string;
  programado_en: string;
  enviado: boolean;
}

function Automaticos() {
  const { puede } = useSesion();
  const avisar = useAvisar();
  const [editando, setEditando] = useState<Partial<Automatizacion> | null>(null);
  const [vistaPrevia, setVistaPrevia] = useState<{ titulo: string; texto: string } | null>(null);
  const { catalogos } = useSesion();
  const nombreCasa = new Map(catalogos.propiedades.map((p) => [p.id, p.nombre]));

  const { datos, cargando, recargar } = useConsulta(async () => {
    const [a, p] = await Promise.all([
      supabase.from("automatizaciones").select("*").order("creado_en"),
      supabase.rpc("automatizaciones_programadas", {
        p_desde: new Date().toISOString(),
        p_hasta: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      }),
    ]);
    return { automatizaciones: datosDe(a) as Automatizacion[], programados: datosDe(p) as Programado[] };
  }, []);

  async function ver(p: Programado) {
    const a = datos?.automatizaciones.find((x) => x.id === p.automatizacion_id);
    if (!a) return;
    // Como en Hospitable: la versión en español va a los huéspedes que escriben en español
    const r = await supabase.from("reservas").select("idioma:datos_hospitable->guest->>language").eq("id", p.reserva_id).maybeSingle();
    const idioma = String((r.data as { idioma?: string } | null)?.idioma ?? "");
    const texto = idioma.startsWith("es") && a.cuerpo_es ? a.cuerpo_es : a.cuerpo;
    const { data, error } = await supabase.rpc("redactar", { p_texto: texto, p_reserva_id: p.reserva_id });
    if (error) return avisar(mensajeError(error), "error");
    setVistaPrevia({ titulo: `${a.nombre}: ${p.huesped ?? "huésped"}${idioma ? ` (${idioma.startsWith("es") ? "español" : "inglés"})` : ""}`, texto: String(data) });
  }

  return (
    <div className="space-y-6">
      <Aviso tipo="info">
        Apagados en Propertia: Hospitable sigue enviando tus mensajes automáticos, así el huésped no los recibe dos veces. Aquí quedan configurados para
        encenderlos el día que migres a Beds24.
      </Aviso>

      <Seccion
        titulo="Mensajes"
        acciones={
          puede("admin") && (
            <button
              className="btn btn-primario py-1.5 text-sm"
              onClick={() => setEditando({ nombre: "", momento: "antes_llegada", dias: 1, hora: "10:00", cuerpo: "", activa: false })}
            >
              Nuevo mensaje
            </button>
          )
        }
      >
        {cargando && !datos ? (
          <Cargando />
        ) : !datos?.automatizaciones.length ? (
          <Vacio>No hay mensajes automáticos.</Vacio>
        ) : (
          <div>
            {GRUPOS.map((g) => {
              const lista = datos.automatizaciones.filter((a) => g.momentos.includes(a.momento));
              if (!lista.length) return null;
              return (
                <div key={g.titulo}>
                  <p className="border-b border-linea bg-fondo px-4 py-1.5 text-xs font-semibold text-gris">
                    {g.titulo} <span className="font-normal">({lista.length})</span>
                  </p>
          <ul className="divide-y divide-linea">
            {lista.map((a) => (
              <li key={a.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{a.nombre}</p>
                  <p className="text-sm text-gris">
                    {describirMomento(a)}
                    {a.canales?.length ? `, solo ${a.canales.map((c) => NOMBRE_CANAL[c] ?? c).join(" y ")}` : ""}
                    {a.propiedades
                      ? a.propiedades.length
                        ? `, ${a.propiedades.map((id) => nombreCasa.get(id) ?? "casa").join(", ")}`
                        : ", ninguna casa asignada"
                      : ""}
                    {a.origen?.startsWith("hospitable:") ? ", copiado de Hospitable" : ""}
                  </p>
                  <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm">{a.cuerpo}</p>
                </div>
                {puede("admin") && (
                  <button className="text-sm font-medium text-puerta hover:underline" onClick={() => setEditando(a)}>
                    Editar
                  </button>
                )}
              </li>
            ))}
          </ul>
                </div>
              );
            })}
          </div>
        )}
      </Seccion>

      <Seccion titulo="Lo que se enviaría en los próximos 7 días">
        <p className="px-4 pt-3 text-sm text-gris">Vista previa con las reservas confirmadas. Toca una fila para ver el mensaje con los datos del huésped.</p>
        {cargando && !datos ? (
          <Cargando />
        ) : !datos?.programados.length ? (
          <Vacio>Nada programado en los próximos 7 días.</Vacio>
        ) : (
          <div className="overflow-x-auto">
            <table className="tabla mt-2">
              <thead>
                <tr>
                  <th>Cuándo</th>
                  <th>Mensaje</th>
                  <th>Huésped</th>
                  <th>Casa</th>
                </tr>
              </thead>
              <tbody>
                {datos.programados.map((p) => (
                  <tr key={`${p.automatizacion_id}-${p.reserva_id}`} className="cursor-pointer hover:bg-[#f8f9fa]" onClick={() => ver(p)}>
                    <td className="whitespace-nowrap">{fechaHora(p.programado_en)}</td>
                    <td>{p.automatizacion}</td>
                    <td>{p.huesped ?? "Sin nombre"}</td>
                    <td>{p.propiedad}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Seccion>

      <Modal titulo={editando?.id ? "Editar mensaje automático" : "Nuevo mensaje automático"} abierto={editando !== null} onCerrar={() => setEditando(null)} ancho="max-w-2xl">
        {editando && (
          <FormAutomatico
            a={editando}
            onListo={(texto) => {
              setEditando(null);
              avisar(texto);
              recargar();
            }}
          />
        )}
      </Modal>
      <Modal titulo={vistaPrevia?.titulo ?? ""} abierto={vistaPrevia !== null} onCerrar={() => setVistaPrevia(null)}>
        {vistaPrevia && <p className="whitespace-pre-wrap text-sm">{vistaPrevia.texto}</p>}
      </Modal>
    </div>
  );
}

function FormAutomatico({ a, onListo }: { a: Partial<Automatizacion>; onListo: (texto: string) => void }) {
  const [f, setF] = useState({
    nombre: a.nombre ?? "",
    momento: (a.momento ?? "antes_llegada") as Automatizacion["momento"],
    dias: String(a.dias ?? 1),
    hora: (a.hora ?? "10:00").slice(0, 5),
    cuerpo: a.cuerpo ?? "",
    cuerpo_es: a.cuerpo_es ?? "",
    canales: a.canales ?? [],
    casas: a.propiedades ?? null,
  });
  const { catalogos } = useSesion();
  const casasActivas = catalogos.propiedades.filter((p) => p.activa);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const usaDias = !["dia_llegada", "dia_salida"].includes(f.momento);
  const usaHora = f.momento !== "al_confirmar";

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setGuardando(true);
    const fila = {
      nombre: f.nombre.trim(),
      momento: f.momento,
      dias: usaDias ? Math.max(0, Math.min(60, Number(f.dias) || 0)) : 0,
      hora: f.hora || "10:00",
      cuerpo: f.cuerpo.trim(),
      cuerpo_es: f.cuerpo_es.trim() || null,
      canales: f.canales.length ? f.canales : null,
      propiedades: f.casas,
      actualizado_en: new Date().toISOString(),
    };
    const { error: err } = a.id
      ? await supabase.from("automatizaciones").update(fila).eq("id", a.id)
      : await supabase.from("automatizaciones").insert({ ...fila, activa: false });
    setGuardando(false);
    if (err) return setError(mensajeError(err));
    onListo("Mensaje automático guardado");
  }

  async function borrar() {
    if (!a.id) return;
    const { error: err } = await supabase.from("automatizaciones").delete().eq("id", a.id);
    if (err) return setError(mensajeError(err));
    onListo("Mensaje automático borrado");
  }

  const alternarCanal = (c: string) =>
    setF({ ...f, canales: f.canales.includes(c) ? f.canales.filter((x) => x !== c) : [...f.canales, c] });

  return (
    <form onSubmit={guardar} className="space-y-3">
      {error && <Aviso tipo="error">{error}</Aviso>}
      <Campo etiqueta="Nombre">
        <input className="campo" value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} required maxLength={120} />
      </Campo>
      <div className="grid gap-3 sm:grid-cols-3">
        <Campo etiqueta="Cuándo">
          <select className="campo" value={f.momento} onChange={(e) => setF({ ...f, momento: e.target.value as Automatizacion["momento"] })}>
            {Object.entries(MOMENTOS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </Campo>
        {usaDias && (
          <Campo etiqueta="Días">
            <input className="campo" type="number" min={0} max={60} value={f.dias} onChange={(e) => setF({ ...f, dias: e.target.value })} />
          </Campo>
        )}
        {usaHora && (
          <Campo etiqueta="Hora (Colombia)">
            <input className="campo" type="time" value={f.hora} onChange={(e) => setF({ ...f, hora: e.target.value })} />
          </Campo>
        )}
      </div>
      <fieldset className="text-sm">
        <legend className="mb-1 font-medium">Canales</legend>
        <div className="flex flex-wrap gap-4">
          {["airbnb", "booking", "vrbo", "manual"].map((c) => (
            <label key={c} className="flex items-center gap-2">
              <input type="checkbox" checked={f.canales.includes(c)} onChange={() => alternarCanal(c)} />
              {NOMBRE_CANAL[c] ?? c}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-gris">Sin marcar ninguno, aplica a todos.</p>
      </fieldset>
      <fieldset className="text-sm">
        <legend className="mb-1 font-medium">Casas</legend>
        <label className="mb-1 flex items-center gap-2">
          <input type="checkbox" checked={f.casas === null} onChange={(e) => setF({ ...f, casas: e.target.checked ? null : [] })} />
          Todas las casas
        </label>
        {f.casas !== null && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 pl-6">
            {casasActivas.map((c) => (
              <label key={c.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={f.casas?.includes(c.id) ?? false}
                  onChange={() =>
                    setF({ ...f, casas: f.casas?.includes(c.id) ? f.casas.filter((x) => x !== c.id) : [...(f.casas ?? []), c.id] })
                  }
                />
                {c.nombre}
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <Campo etiqueta="Mensaje" ayuda={`Variables: ${VARIABLES}`}>
        <textarea className="campo min-h-40" value={f.cuerpo} onChange={(e) => setF({ ...f, cuerpo: e.target.value })} required maxLength={4000} />
      </Campo>
      <Campo etiqueta="Versión en español (opcional)" ayuda="Se usa con los huéspedes que escriben en español, como en Hospitable.">
        <textarea className="campo min-h-32" value={f.cuerpo_es} onChange={(e) => setF({ ...f, cuerpo_es: e.target.value })} maxLength={4000} />
      </Campo>
      <div className="flex items-center justify-between">
        {a.id ? (
          <button type="button" className="text-sm font-medium text-gris hover:text-salida" onClick={borrar}>
            Borrar mensaje
          </button>
        ) : (
          <span />
        )}
        <button className="btn btn-primario" disabled={guardando}>{guardando ? "Guardando…" : "Guardar"}</button>
      </div>
    </form>
  );
}

// ---------- Reseñas ----------

function Estrellas({ valor }: { valor: number | null }) {
  if (valor === null) return <span className="text-gris">Sin calificación</span>;
  const llenas = Math.round(valor);
  return (
    <span className="whitespace-nowrap" aria-label={`${valor} de 5`}>
      <span className="text-[#c8902b]">{"★".repeat(llenas)}</span>
      <span className="text-linea">{"★".repeat(Math.max(0, 5 - llenas))}</span>
      <span className="ml-1 text-sm text-gris">{valor}</span>
    </span>
  );
}

function Resenas() {
  return (
    <div className="space-y-6">
      <ResenasAlHuesped />
      <ResenasRecibidas />
    </div>
  );
}

// ---------- Reseñas al huésped (automáticas, como las review rules de Hospitable) ----------

interface ResenaProgramada {
  reserva_id: string;
  huesped: string | null;
  propiedad: string;
  check_out: string;
  programado_en: string;
  regla_id: string;
  regla: string;
  calificacion: number;
  texto: string;
}

function describirRegla(g: ReglaResena) {
  return `${g.dias} ${g.dias === 1 ? "día" : "días"} después de la salida, ${g.hora.slice(0, 5)}`;
}

function ResenasAlHuesped() {
  const { puede, catalogos } = useSesion();
  const avisar = useAvisar();
  const [editando, setEditando] = useState<Partial<ReglaResena> | null>(null);
  const [viendo, setViendo] = useState<ResenaProgramada | null>(null);
  const nombreCasa = new Map(catalogos.propiedades.map((p) => [p.id, p.nombre]));

  const { datos, cargando, recargar } = useConsulta(async () => {
    const [g, p] = await Promise.all([
      supabase.from("reglas_resena").select("*").order("orden").order("creado_en"),
      supabase.rpc("resenas_programadas", {
        p_desde: new Date().toISOString(),
        p_hasta: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      }),
    ]);
    return { reglas: datosDe(g) as ReglaResena[], programadas: datosDe(p) as ResenaProgramada[] };
  }, []);

  const activas = datos?.reglas.filter((g) => g.activa) ?? [];

  return (
    <div className="space-y-6">
      <Aviso tipo="info">
        Hospitable reseña a cada huésped de Airbnb {activas[0]?.dias ?? 3} días después de la salida, con {activas[0]?.calificacion ?? 5} estrellas y una de estas plantillas al azar. Aquí quedan copiadas, pero las sigue publicando Hospitable:
        su API no deja reseñar huéspedes desde otra aplicación, así que lo que cambies aquí no cambia lo que se publica. Si a un huésped no se le
        deben dejar 5 estrellas, cámbialo en Hospitable antes de esa fecha. Booking.com y Vrbo no permiten calificar al huésped.
      </Aviso>

      <Seccion
        titulo="Reseñas al huésped"
        acciones={
          puede("admin") && (
            <button
              className="btn btn-primario py-1.5 text-sm"
              onClick={() => setEditando({ nombre: "", dias: 3, hora: "11:00", calificacion: 5, cuerpo: "", propiedades: null, activa: true })}
            >
              Nueva plantilla
            </button>
          )
        }
      >
        {cargando && !datos ? (
          <Cargando />
        ) : !datos?.reglas.length ? (
          <Vacio>No hay plantillas de reseña.</Vacio>
        ) : (
          <ul className="divide-y divide-linea">
            {datos.reglas.map((g) => (
              <li key={g.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {g.nombre}
                    {!g.activa && <span className="ml-2 text-sm font-normal text-gris">(apagada)</span>}
                  </p>
                  <p className="text-sm text-gris">
                    {describirRegla(g)}, <Estrellas valor={g.calificacion} />, solo Airbnb
                    {g.propiedades
                      ? g.propiedades.length
                        ? `, ${g.propiedades.map((id) => nombreCasa.get(id) ?? "casa").join(", ")}`
                        : ", ninguna casa asignada"
                      : ""}
                    {g.origen?.startsWith("hospitable:") ? ", copiado de Hospitable" : ""}
                  </p>
                  <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm">{g.cuerpo}</p>
                </div>
                {puede("admin") && (
                  <button className="text-sm font-medium text-puerta hover:underline" onClick={() => setEditando(g)}>
                    Editar
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Seccion>

      <Seccion titulo="Reseñas al huésped en los próximos 7 días">
        <p className="px-4 pt-3 text-sm text-gris">
          Reservas de Airbnb confirmadas y la plantilla que les tocaría. Toca una fila para ver la reseña con los datos del huésped.
        </p>
        {cargando && !datos ? (
          <Cargando />
        ) : !datos?.programadas.length ? (
          <Vacio>Ninguna reseña al huésped en los próximos 7 días.</Vacio>
        ) : (
          <div className="overflow-x-auto">
            <table className="tabla mt-2">
              <thead>
                <tr>
                  <th>Cuándo</th>
                  <th>Huésped</th>
                  <th>Casa</th>
                  <th>Salida</th>
                  <th>Plantilla</th>
                </tr>
              </thead>
              <tbody>
                {datos.programadas.map((p) => (
                  <tr key={p.reserva_id} className="cursor-pointer hover:bg-[#f8f9fa]" onClick={() => setViendo(p)}>
                    <td className="whitespace-nowrap">{fechaHora(p.programado_en)}</td>
                    <td>{p.huesped ?? "Sin nombre"}</td>
                    <td>{p.propiedad}</td>
                    <td className="whitespace-nowrap">{fecha(p.check_out)}</td>
                    <td>{p.regla}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Seccion>

      <Modal
        titulo={editando?.id ? "Editar plantilla de reseña" : "Nueva plantilla de reseña"}
        abierto={editando !== null}
        onCerrar={() => setEditando(null)}
        ancho="max-w-2xl"
      >
        {editando && (
          <FormReglaResena
            g={editando}
            onListo={(texto) => {
              setEditando(null);
              avisar(texto);
              recargar();
            }}
          />
        )}
      </Modal>
      <Modal titulo={viendo ? `Reseña para ${viendo.huesped ?? "el huésped"}` : ""} abierto={viendo !== null} onCerrar={() => setViendo(null)}>
        {viendo && (
          <div className="space-y-2 text-sm">
            <Estrellas valor={viendo.calificacion} />
            <p className="whitespace-pre-wrap">{viendo.texto}</p>
            <p className="text-gris">
              {viendo.regla}, {viendo.propiedad}, {fechaHora(viendo.programado_en)}
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}

function FormReglaResena({ g, onListo }: { g: Partial<ReglaResena>; onListo: (texto: string) => void }) {
  const [f, setF] = useState({
    nombre: g.nombre ?? "",
    dias: String(g.dias ?? 3),
    hora: (g.hora ?? "11:00").slice(0, 5),
    calificacion: String(g.calificacion ?? 5),
    cuerpo: g.cuerpo ?? "",
    casas: g.propiedades ?? null,
    activa: g.activa ?? true,
  });
  const { catalogos } = useSesion();
  const casasActivas = catalogos.propiedades.filter((p) => p.activa);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setGuardando(true);
    const fila = {
      nombre: f.nombre.trim(),
      dias: Math.max(1, Math.min(13, Number(f.dias) || 3)),
      hora: f.hora || "11:00",
      calificacion: Math.max(1, Math.min(5, Number(f.calificacion) || 5)),
      cuerpo: f.cuerpo.trim(),
      propiedades: f.casas,
      activa: f.activa,
      actualizado_en: new Date().toISOString(),
    };
    const { error: err } = g.id
      ? await supabase.from("reglas_resena").update(fila).eq("id", g.id)
      : await supabase.from("reglas_resena").insert(fila);
    setGuardando(false);
    if (err) return setError(mensajeError(err));
    onListo("Plantilla de reseña guardada");
  }

  async function borrar() {
    if (!g.id) return;
    const { error: err } = await supabase.from("reglas_resena").delete().eq("id", g.id);
    if (err) return setError(mensajeError(err));
    onListo("Plantilla de reseña borrada");
  }

  return (
    <form onSubmit={guardar} className="space-y-3">
      {error && <Aviso tipo="error">{error}</Aviso>}
      <Campo etiqueta="Nombre">
        <input className="campo" value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} required maxLength={120} />
      </Campo>
      <div className="grid gap-3 sm:grid-cols-3">
        <Campo etiqueta="Días después de la salida" ayuda="Airbnb deja reseñar hasta 14 días después.">
          <input className="campo" type="number" min={1} max={13} value={f.dias} onChange={(e) => setF({ ...f, dias: e.target.value })} />
        </Campo>
        <Campo etiqueta="Hora (Colombia)">
          <input className="campo" type="time" value={f.hora} onChange={(e) => setF({ ...f, hora: e.target.value })} />
        </Campo>
        <Campo etiqueta="Estrellas">
          <select className="campo" value={f.calificacion} onChange={(e) => setF({ ...f, calificacion: e.target.value })}>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </Campo>
      </div>
      <fieldset className="text-sm">
        <legend className="mb-1 font-medium">Casas</legend>
        <label className="mb-1 flex items-center gap-2">
          <input type="checkbox" checked={f.casas === null} onChange={(e) => setF({ ...f, casas: e.target.checked ? null : [] })} />
          Todas las casas
        </label>
        {f.casas !== null && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 pl-6">
            {casasActivas.map((c) => (
              <label key={c.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={f.casas?.includes(c.id) ?? false}
                  onChange={() =>
                    setF({ ...f, casas: f.casas?.includes(c.id) ? f.casas.filter((x) => x !== c.id) : [...(f.casas ?? []), c.id] })
                  }
                />
                {c.nombre}
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <Campo etiqueta="Reseña" ayuda="Se publica en Airbnb en el perfil del huésped. Usa {huesped} para su nombre.">
        <textarea className="campo min-h-32" value={f.cuerpo} onChange={(e) => setF({ ...f, cuerpo: e.target.value })} required maxLength={1000} />
      </Campo>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={f.activa} onChange={(e) => setF({ ...f, activa: e.target.checked })} />
        Activa: entra en el sorteo de plantillas
      </label>
      <div className="flex items-center justify-between">
        {g.id ? (
          <button type="button" className="text-sm font-medium text-gris hover:text-salida" onClick={borrar}>
            Borrar plantilla
          </button>
        ) : (
          <span />
        )}
        <button className="btn btn-primario" disabled={guardando}>{guardando ? "Guardando…" : "Guardar"}</button>
      </div>
    </form>
  );
}

// ---------- Reseñas que dejan los huéspedes ----------

function ResenasRecibidas() {
  const { catalogos } = useSesion();
  const avisar = useAvisar();
  const [sincronizando, setSincronizando] = useState(false);
  const [filtro, setFiltro] = useState<"pendientes" | "todas">("pendientes");
  const [respondiendo, setRespondiendo] = useState<Resena | null>(null);
  const casa = new Map(catalogos.propiedades.map((p) => [p.id, p.nombre]));

  const { datos, cargando, recargar } = useConsulta(async () => {
    const r = await supabase.from("resenas").select("*").order("publicada_en", { ascending: false, nullsFirst: false }).limit(300);
    return datosDe(r) as Resena[];
  }, []);

  async function sincronizar() {
    setSincronizando(true);
    try {
      const r = await invocarMensajes<{ resenas: number }>({ accion: "resenas_sincronizar" });
      avisar(`${r.resenas} reseñas actualizadas`);
      recargar();
    } catch (e) {
      avisar(mensajeError(e), "error");
    } finally {
      setSincronizando(false);
    }
  }

  const todas = datos ?? [];
  const pendientes = todas.filter((v) => v.puede_responder && !v.respuesta && v.publica);
  const lista = filtro === "pendientes" ? pendientes : todas;
  const conNota = todas.filter((v) => v.calificacion !== null);
  const promedio = conNota.length ? conNota.reduce((s, v) => s + Number(v.calificacion), 0) / conNota.length : null;

  return (
    <Seccion
      titulo="Reseñas de los huéspedes"
      acciones={
        <button className="btn btn-secundario py-1.5 text-sm" onClick={sincronizar} disabled={sincronizando}>
          {sincronizando ? "Trayendo…" : "Traer reseñas de Hospitable"}
        </button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-3">
        <Pestanas
          valor={filtro}
          onCambio={setFiltro}
          opciones={[
            { valor: "pendientes", etiqueta: `Por responder (${pendientes.length})` },
            { valor: "todas", etiqueta: `Todas (${todas.length})` },
          ]}
        />
        {promedio !== null && (
          <p className="pb-4 text-sm text-gris">
            Promedio <strong className="text-tinta">{promedio.toFixed(2)}</strong> en {conNota.length} reseñas
          </p>
        )}
      </div>
      {cargando && !datos ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <Vacio>
          {todas.length === 0
            ? "Todavía no hay reseñas en Propertia. Tráelas desde Hospitable."
            : "No hay reseñas por responder."}
        </Vacio>
      ) : (
        <ul className="divide-y divide-linea">
          {lista.map((v) => (
            <li key={v.id} className="px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium">
                  {v.huesped ?? "Huésped"}
                  <span className="ml-2 text-sm font-normal text-gris">
                    {[v.propiedad_id && casa.get(v.propiedad_id), v.plataforma && (NOMBRE_CANAL[v.plataforma] ?? v.plataforma), v.publicada_en && fecha(v.publicada_en.slice(0, 10), true)]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </p>
                <Estrellas valor={v.calificacion} />
              </div>
              {v.publica && <p className="mt-1 whitespace-pre-wrap text-sm">{v.publica}</p>}
              {v.privada && (
                <p className="mt-1 whitespace-pre-wrap rounded bg-fondo px-2 py-1 text-sm text-gris">
                  <span className="font-medium">Comentario privado: </span>
                  {v.privada}
                </p>
              )}
              {v.respuesta ? (
                <p className="mt-2 border-l-2 border-puerta pl-3 text-sm">
                  <span className="font-medium">Tu respuesta: </span>
                  {v.respuesta}
                </p>
              ) : v.puede_responder && v.publica ? (
                <button className="mt-2 text-sm font-medium text-puerta hover:underline" onClick={() => setRespondiendo(v)}>
                  Responder
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <Modal titulo={`Responder a ${respondiendo?.huesped ?? "la reseña"}`} abierto={respondiendo !== null} onCerrar={() => setRespondiendo(null)} ancho="max-w-2xl">
        {respondiendo && (
          <FormRespuesta
            v={respondiendo}
            onListo={() => {
              setRespondiendo(null);
              avisar("Respuesta publicada");
              recargar();
            }}
          />
        )}
      </Modal>
    </Seccion>
  );
}

function FormRespuesta({ v, onListo }: { v: Resena; onListo: () => void }) {
  const [texto, setTexto] = useState(v.borrador ?? "");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<"ia" | "enviar" | null>(null);

  async function sugerir() {
    setOcupado("ia");
    setError(null);
    try {
      const r = await invocarMensajes<{ borrador: string }>({ accion: "resena_sugerir", resena_id: v.id });
      setTexto(r.borrador);
    } catch (e) {
      setError(mensajeError(e));
    } finally {
      setOcupado(null);
    }
  }

  async function publicar(e: FormEvent) {
    e.preventDefault();
    setOcupado("enviar");
    setError(null);
    try {
      await invocarMensajes({ accion: "resena_responder", resena_id: v.id, texto });
      onListo();
    } catch (err) {
      setError(mensajeError(err));
    } finally {
      setOcupado(null);
    }
  }

  return (
    <form onSubmit={publicar} className="space-y-3">
      <div className="rounded-md bg-fondo p-3 text-sm">
        <Estrellas valor={v.calificacion} />
        <p className="mt-1 whitespace-pre-wrap">{v.publica}</p>
      </div>
      {error && <Aviso tipo="error">{error}</Aviso>}
      <Campo etiqueta="Respuesta pública" ayuda="Se publica en la plataforma tal como la escribas y no se puede editar después.">
        <textarea className="campo min-h-32" value={texto} onChange={(e) => setTexto(e.target.value)} required />
      </Campo>
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="btn btn-secundario" onClick={sugerir} disabled={ocupado !== null}>
          {ocupado === "ia" ? "Redactando…" : texto ? "Otro borrador con IA" : "Borrador con IA"}
        </button>
        <button className="btn btn-primario" disabled={ocupado !== null || !texto.trim()}>
          {ocupado === "enviar" ? "Publicando…" : "Publicar respuesta"}
        </button>
      </div>
    </form>
  );
}
