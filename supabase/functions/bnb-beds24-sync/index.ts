// BNB Admin · Sincronización con Beds24 (API V2)
//
// Acciones (POST JSON):
//   { "accion": "conectar", "codigo": "<código de invitación de Beds24>" }  -> guarda el refresh token
//   { "accion": "sincronizar", "completa": false }                          -> trae habitaciones y reservas
//   { "accion": "estado" }
//   { "accion": "calendario", "dias"?: 365 }        -> precios, estadía mínima y disponibilidad por noche
//   { "accion": "mensajes", "horas"?: 48 }          -> mensajes de las reservas (solo con proveedor beds24)
//   { "accion": "publicar_precios", "prueba"?: true, "propiedad_id"?, "dias"? } -> precios de Propertia a Beds24
//   { "accion": "ajustar_calendario", "propiedad_id", "desde", "hasta", "min_noches"?, "cerrar"? }
// Con el encabezado x-cron-secreto (tarea bnb-beds24 de 20261211000100_bnb_beds24_precios_propios.sql):
//   { "accion": "cron" } -> no hace nada hasta que Beds24 esté conectado
//
// Quién manda lo decide bnb.parametros 'canal'.proveedor:
//   "hospitable" (hoy): de Beds24 solo se traen reservas; calendario y mensajes se leen para comparar, sin guardar,
//                       y publicar_precios solo arma el envío (prueba), nunca lo manda.
//   "beds24":           Beds24 llena bnb.tarifas y bnb.mensajes, y publicar_precios envía si canal.publicar_precios = true.
//
// Requiere el JWT de un miembro de BNB con rol admin u operador (contador puede sincronizar).
// El refresh token se guarda en bnb.integraciones, que solo puede leer service_role.
//
// Campos de la API V2 de Beds24 que aún hay que confirmar con la cuenta conectada (marcados VERIFICAR abajo):
// forma de la respuesta de /inventory/rooms/calendar (por día o por rangos) y valores de "source" en /bookings/messages.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const BEDS24 = "https://api.beds24.com/v2";
const MONEDA = Deno.env.get("BEDS24_MONEDA") ?? "COP";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respuesta(cuerpo: unknown, status = 200) {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

type Db = SupabaseClient<any, "bnb", any>;

async function leerIntegracion(db: Db, clave: string) {
  const { data, error } = await db.from("integraciones").select("valor").eq("clave", clave).maybeSingle();
  if (error) throw new Error(`No pude leer ${clave}: ${error.message}`);
  return data?.valor ?? null;
}

async function guardarIntegracion(db: Db, clave: string, valor: unknown) {
  const { error } = await db
    .from("integraciones")
    .upsert({ clave, valor, actualizado_en: new Date().toISOString() }, { onConflict: "clave" });
  if (error) throw new Error(`No pude guardar ${clave}: ${error.message}`);
}

async function tokenBeds24(db: Db): Promise<string> {
  const cache = await leerIntegracion(db, "beds24_token");
  if (cache?.token && cache?.expira && Date.parse(cache.expira) > Date.now() + 60_000) {
    return cache.token;
  }
  const credenciales = await leerIntegracion(db, "beds24_refresh");
  if (!credenciales?.refreshToken) {
    throw new Error("Beds24 no está conectado. Pega un código de invitación en Configuración > Beds24.");
  }
  const r = await fetch(`${BEDS24}/authentication/token`, {
    headers: { refreshToken: credenciales.refreshToken, accept: "application/json" },
  });
  const cuerpo = await r.json().catch(() => ({}));
  if (!r.ok || !cuerpo.token) {
    throw new Error(`Beds24 rechazó el refresh token (${r.status}): ${JSON.stringify(cuerpo)}`);
  }
  const segundos = Number(cuerpo.expiresIn ?? 3600);
  await guardarIntegracion(db, "beds24_token", {
    token: cuerpo.token,
    expira: new Date(Date.now() + segundos * 1000).toISOString(),
  });
  return cuerpo.token;
}

async function getBeds24(token: string, ruta: string, params: Record<string, string>) {
  const url = new URL(`${BEDS24}${ruta}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const r = await fetch(url, { headers: { token, accept: "application/json" } });
  const cuerpo = await r.json().catch(() => ({}));
  if (!r.ok || cuerpo.success === false) {
    throw new Error(`Beds24 ${ruta} respondió ${r.status}: ${JSON.stringify(cuerpo).slice(0, 400)}`);
  }
  return cuerpo;
}

async function enviarBeds24(token: string, metodo: "POST" | "PATCH", ruta: string, cuerpo: unknown) {
  const r = await fetch(`${BEDS24}${ruta}`, {
    method: metodo,
    headers: { token, accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  });
  const datos = await r.json().catch(() => ({}));
  // Beds24 responde 200 con un arreglo de resultados; cada uno trae success y errors
  const fallas = (Array.isArray(datos) ? datos : [datos]).filter((x: any) => x && x.success === false);
  if (!r.ok || fallas.length) {
    throw new Error(`Beds24 ${ruta} respondió ${r.status}: ${JSON.stringify(fallas.length ? fallas : datos).slice(0, 400)}`);
  }
  return datos;
}

async function canal(db: Db): Promise<{ proveedor: string; publicar_precios: boolean; dias_publicar: number }> {
  const { data } = await db.from("parametros").select("valor").eq("clave", "canal").maybeSingle();
  const v = (data?.valor ?? {}) as any;
  return {
    proveedor: v.proveedor === "beds24" ? "beds24" : "hospitable",
    publicar_precios: v.publicar_precios === true,
    dias_publicar: Math.min(Math.max(Number(v.dias_publicar) || 365, 1), 540),
  };
}

function hoyBogota(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
}

function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

async function casasConHabitacion(db: Db) {
  const { data, error } = await db
    .from("propiedades")
    .select("id, nombre, beds24_room_id")
    .eq("activa", true)
    .not("beds24_room_id", "is", null);
  if (error) throw new Error(error.message);
  return (data ?? []) as { id: string; nombre: string; beds24_room_id: number }[];
}

// Trae todas las páginas de un listado
async function getTodo(token: string, ruta: string, params: Record<string, string>) {
  const filas: any[] = [];
  for (let pagina = 1; pagina <= 50; pagina++) {
    const cuerpo = await getBeds24(token, ruta, { ...params, page: String(pagina) });
    const datos = Array.isArray(cuerpo.data) ? cuerpo.data : [];
    filas.push(...datos);
    const hayMas = cuerpo.pages?.nextPageExists ?? Boolean(cuerpo.nextPageLink) ?? false;
    if (!hayMas || datos.length === 0) break;
  }
  return filas;
}

const ESTADOS: Record<string, string> = {
  confirmed: "confirmada",
  new: "nueva",
  request: "solicitud",
  inquiry: "consulta",
  cancelled: "cancelada",
  black: "bloqueo",
};

function canalDe(b: any): string {
  const fuente = [b.channel, b.referer, b.apiSource].filter(Boolean).join(" ").toLowerCase();
  if (fuente.includes("airbnb")) return "airbnb";
  if (fuente.includes("booking")) return "booking";
  if (fuente.includes("expedia")) return "expedia";
  if (fuente.includes("vrbo") || fuente.includes("homeaway")) return "vrbo";
  return fuente.trim() === "" ? "directo" : fuente.trim().slice(0, 40);
}

// Fecha en Colombia del momento en que se hizo la reserva (para la TRM)
function fechaBogota(v: unknown): string | null {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(d);
}

function numero(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.round(n * 100) / 100) : 0;
}

async function sincronizar(db: Db, completa: boolean) {
  const token = await tokenBeds24(db);
  const inicio = new Date().toISOString();

  // 1. Habitaciones de Beds24, para asignarlas a las propiedades de la app
  const propiedades = await getTodo(token, "/properties", { includeAllRooms: "true" });
  const habitaciones = propiedades.flatMap((p: any) =>
    (p.roomTypes ?? p.rooms ?? []).map((h: any) => ({
      propertyId: p.id,
      propiedad: p.name,
      roomId: h.id,
      habitacion: h.name,
    }))
  );
  await guardarIntegracion(db, "beds24_habitaciones", habitaciones);

  const { data: mapeo, error: errMapeo } = await db
    .from("propiedades")
    .select("id, beds24_room_id")
    .not("beds24_room_id", "is", null);
  if (errMapeo) throw new Error(errMapeo.message);
  const porHabitacion = new Map<number, string>(mapeo!.map((p: any) => [Number(p.beds24_room_id), p.id]));

  // 2. Reservas: completas el primer día, luego solo las modificadas
  const ultima = completa ? null : await leerIntegracion(db, "beds24_ultima_sync");
  const params: Record<string, string> = ultima?.fecha
    ? { modifiedFrom: ultima.fecha }
    : { departureFrom: new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10) };
  const reservas = await getTodo(token, "/bookings", params);

  const filas = reservas
    .filter((b: any) => b.id && b.arrival && b.departure && b.departure > b.arrival)
    .map((b: any) => {
      const total = numero(b.price);
      const comision = Math.min(numero(b.commission), total);
      return {
        beds24_id: Number(b.id),
        codigo_plataforma: b.apiReference ? String(b.apiReference) : null,
        propiedad_id: porHabitacion.get(Number(b.roomId)) ?? null,
        canal: canalDe(b),
        estado: ESTADOS[String(b.status ?? "").toLowerCase()] ?? "nueva",
        huesped: [b.firstName, b.lastName].filter(Boolean).join(" ").trim() || null,
        email: b.email || null,
        telefono: b.phone || b.mobile || null,
        check_in: b.arrival,
        check_out: b.departure,
        adultos: b.numAdult ?? null,
        ninos: b.numChild ?? null,
        total,
        comision,
        moneda: MONEDA,
        fecha_reserva: fechaBogota(b.bookingTime),
        datos_beds24: b,
        sincronizado_en: inicio,
      };
    });

  // Reservas que ya llegaron desde Hospitable: se les asigna el id de Beds24 para no duplicarlas
  const codigos = [...new Set(filas.map((f: any) => f.codigo_plataforma).filter(Boolean))] as string[];
  for (let i = 0; i < codigos.length; i += 100) {
    const { data: previas, error } = await db
      .from("reservas")
      .select("id, codigo_plataforma")
      .in("codigo_plataforma", codigos.slice(i, i + 100))
      .is("beds24_id", null);
    if (error) throw new Error(error.message);
    for (const previa of previas ?? []) {
      const fila = filas.find((f: any) => f.codigo_plataforma === previa.codigo_plataforma);
      if (!fila) continue;
      const r = await db.from("reservas").update({ beds24_id: fila.beds24_id }).eq("id", previa.id);
      if (r.error) throw new Error(r.error.message);
    }
  }

  for (let i = 0; i < filas.length; i += 200) {
    const { error } = await db.from("reservas").upsert(filas.slice(i, i + 200), { onConflict: "beds24_id" });
    if (error) throw new Error(`No pude guardar reservas: ${error.message}`);
  }

  // 3. Reservas ya guardadas cuya habitación se asignó después
  for (const [roomId, propiedadId] of porHabitacion) {
    const { error } = await db
      .from("reservas")
      .update({ propiedad_id: propiedadId })
      .is("propiedad_id", null)
      .eq("datos_beds24->>roomId", String(roomId));
    if (error) throw new Error(error.message);
  }

  await guardarIntegracion(db, "beds24_ultima_sync", { fecha: inicio });

  const asignadas = new Set(porHabitacion.keys());
  return {
    reservas_recibidas: filas.length,
    habitaciones: habitaciones.length,
    habitaciones_sin_asignar: habitaciones.filter((h: any) => !asignadas.has(Number(h.roomId))),
    sincronizado_en: inicio,
  };
}

// ---------- Calendario: precios, estadía mínima y disponibilidad ----------

// VERIFICAR: la documentación muestra el calendario por rangos {from, to, ...}; se acepta también {date, ...}.
function nochesDe(entrada: any): { fecha: string; precio: number | null; min: number | null; libre: boolean | null }[] {
  const desde = String(entrada.date ?? entrada.from ?? "");
  const hasta = String(entrada.date ?? entrada.to ?? entrada.from ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) return [];
  const precio = entrada.price1 != null ? Number(entrada.price1) : null;
  const min = entrada.minStay != null ? Number(entrada.minStay) : null;
  const libre = entrada.numAvail != null ? Number(entrada.numAvail) > 0 : null;
  const filas = [];
  for (let f = desde; f <= hasta && filas.length < 600; f = sumarDias(f, 1)) {
    filas.push({ fecha: f, precio: Number.isFinite(precio) ? precio : null, min: Number.isFinite(min) ? min : null, libre });
  }
  return filas;
}

async function calendario(db: Db, dias: number) {
  const token = await tokenBeds24(db);
  const { proveedor } = await canal(db);
  const casas = await casasConHabitacion(db);
  if (!casas.length) return { casas: 0, noches: 0, guardado: false, nota: "Ninguna casa tiene habitación de Beds24 asignada" };
  const hoy = hoyBogota();
  const fin = sumarDias(hoy, Math.min(Math.max(dias, 1), 540));
  const porHabitacion = new Map(casas.map((c) => [Number(c.beds24_room_id), c]));

  const params = new URLSearchParams({
    startDate: hoy,
    endDate: fin,
    includePrices: "true",
    includeMinStay: "true",
    includeNumAvail: "true",
  });
  for (const c of casas) params.append("roomId", String(c.beds24_room_id));
  const url = new URL(`${BEDS24}/inventory/rooms/calendar`);
  url.search = params.toString();
  const r = await fetch(url, { headers: { token, accept: "application/json" } });
  const cuerpo = await r.json().catch(() => ({}));
  if (!r.ok || cuerpo.success === false) throw new Error(`Beds24 calendario respondió ${r.status}: ${JSON.stringify(cuerpo).slice(0, 400)}`);

  const filas: any[] = [];
  for (const hab of Array.isArray(cuerpo.data) ? cuerpo.data : []) {
    const casa = porHabitacion.get(Number(hab.roomId));
    if (!casa) continue;
    for (const entrada of Array.isArray(hab.calendar) ? hab.calendar : [hab]) {
      for (const n of nochesDe(entrada)) {
        filas.push({
          propiedad_id: casa.id,
          fecha: n.fecha,
          precio: n.precio,
          min_noches: n.min,
          disponible: n.libre ?? true,
          sincronizado_en: new Date().toISOString(),
        });
      }
    }
  }

  // Mientras Hospitable mande, bnb.tarifas es de Hospitable: solo se devuelve la lectura para comparar.
  if (proveedor !== "beds24") {
    return { casas: casas.length, noches: filas.length, guardado: false, muestra: filas.slice(0, 5) };
  }
  for (let i = 0; i < filas.length; i += 500) {
    const { error } = await db.from("tarifas").upsert(filas.slice(i, i + 500), { onConflict: "propiedad_id,fecha" });
    if (error) throw new Error(`No pude guardar tarifas: ${error.message}`);
  }
  return { casas: casas.length, noches: filas.length, guardado: true };
}

// ---------- Mensajes ----------

// VERIFICAR: valores de "source". Desde 2024-07 la API distingue guest, host, internalNote y system.
function remitenteDe(m: any): "huesped" | "anfitrion" | null {
  const fuente = String(m.source ?? "").toLowerCase();
  if (fuente === "guest") return "huesped";
  if (fuente === "host") return "anfitrion";
  return null; // notas internas y mensajes del sistema no van al inbox
}

async function mensajes(db: Db, horas: number) {
  const { proveedor } = await canal(db);
  if (proveedor !== "beds24") return { omitido: "Los mensajes siguen llegando por Hospitable" };
  const token = await tokenBeds24(db);
  const lista = await getTodo(token, "/bookings/messages", { maxAge: String(Math.min(Math.max(horas, 1), 720) * 3600) });

  const ids = [...new Set(lista.map((m: any) => Number(m.bookingId)).filter(Boolean))];
  const porBooking = new Map<number, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.from("reservas").select("id, beds24_id").in("beds24_id", ids.slice(i, i + 100));
    if (error) throw new Error(error.message);
    for (const r of data ?? []) porBooking.set(Number(r.beds24_id), r.id);
  }

  const filas = lista
    .map((m: any) => {
      const remitente = remitenteDe(m);
      const reserva = porBooking.get(Number(m.bookingId));
      const cuerpo = String(m.message ?? "").trim();
      if (!remitente || !reserva || !m.id) return null;
      return {
        reserva_id: reserva,
        externo_id: `b24:${m.id}`,
        remitente,
        origen: "beds24",
        autor: remitente === "huesped" ? null : "Beds24",
        cuerpo,
        adjuntos: m.attachment ? [{ url: m.attachment, nombre: m.attachmentName ?? null }] : [],
        enviado_en: new Date(String(m.time)).toISOString(),
      };
    })
    .filter(Boolean);

  for (let i = 0; i < filas.length; i += 200) {
    const { error } = await db.from("mensajes").upsert(filas.slice(i, i + 200), { onConflict: "externo_id", ignoreDuplicates: true });
    if (error) throw new Error(`No pude guardar mensajes: ${error.message}`);
  }
  return { recibidos: lista.length, guardados: filas.length, sin_reserva: lista.filter((m: any) => !porBooking.has(Number(m.bookingId))).length };
}

// ---------- Precios de Propertia hacia Beds24 ----------

async function publicarPrecios(db: Db, opciones: { prueba: boolean; propiedadId?: string; dias?: number }) {
  const cfg = await canal(db);
  const enviarDeVerdad = !opciones.prueba && cfg.proveedor === "beds24" && cfg.publicar_precios;
  const dias = Math.min(Math.max(Number(opciones.dias) || cfg.dias_publicar, 1), 540);
  const hoy = hoyBogota();
  const casas = (await casasConHabitacion(db)).filter((c) => !opciones.propiedadId || c.id === opciones.propiedadId);
  const resumen = [];

  for (const casa of casas) {
    const { data, error } = await db.rpc("comparar_precios", { p_propiedad: casa.id, p_desde: hoy, p_dias: dias });
    if (error) throw new Error(`No pude calcular precios de ${casa.nombre}: ${error.message}`);
    const noches = ((data ?? []) as any[]).filter((n) => n.sugerido != null && Number(n.sugerido) > 0);
    if (!noches.length) {
      resumen.push({ casa: casa.nombre, noches: 0, nota: "Sin reglas de precio: calibra o configura la casa" });
      continue;
    }
    // Junta noches seguidas con el mismo precio en un solo rango
    const rangos: { from: string; to: string; price1: number }[] = [];
    for (const n of noches) {
      const ultimo = rangos[rangos.length - 1];
      const precio = Number(n.sugerido);
      if (ultimo && ultimo.price1 === precio && sumarDias(ultimo.to, 1) === n.fecha) ultimo.to = n.fecha;
      else rangos.push({ from: n.fecha, to: n.fecha, price1: precio });
    }
    const envio = [{ roomId: Number(casa.beds24_room_id), calendar: rangos }];
    let respuesta: unknown = null;
    let estado = "prueba";
    try {
      if (enviarDeVerdad) {
        respuesta = await enviarBeds24(await tokenBeds24(db), "POST", "/inventory/rooms/calendar", envio);
        estado = "enviado";
      }
    } catch (e) {
      estado = "error";
      respuesta = { error: e instanceof Error ? e.message : String(e) };
    }
    await db.from("publicaciones_precios").insert({
      propiedad_id: casa.id,
      desde: noches[0].fecha,
      hasta: noches[noches.length - 1].fecha,
      noches: noches.length,
      prueba: !enviarDeVerdad,
      estado,
      enviado: envio,
      respuesta,
    });
    resumen.push({ casa: casa.nombre, noches: noches.length, rangos: rangos.length, estado });
  }
  return {
    enviado: enviarDeVerdad,
    motivo: enviarDeVerdad
      ? null
      : cfg.proveedor !== "beds24"
      ? "Hospitable sigue siendo el proveedor: solo se armó el envío"
      : !cfg.publicar_precios
      ? "canal.publicar_precios está apagado: solo se armó el envío"
      : "Modo prueba",
    casas: resumen,
  };
}

// Cierra o abre noches y cambia la estadía mínima (para bloqueos manuales y huecos)
// VERIFICAR: se cierra con numAvail 0 y se abre con numAvail 1 (casas de una unidad).
async function ajustarCalendario(db: Db, c: any) {
  const { proveedor } = await canal(db);
  if (proveedor !== "beds24") throw new Error("Mientras Hospitable sea el proveedor, el calendario se ajusta en Hospitable");
  const desde = String(c.desde ?? "");
  const hasta = String(c.hasta ?? desde);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta) || hasta < desde) {
    throw new Error("Fechas no válidas");
  }
  const { data: casa, error } = await db.from("propiedades").select("beds24_room_id").eq("id", String(c.propiedad_id ?? "")).maybeSingle();
  if (error) throw new Error(error.message);
  if (!casa?.beds24_room_id) throw new Error("La casa no tiene habitación de Beds24 asignada");
  const rango: Record<string, unknown> = { from: desde, to: hasta };
  if (c.min_noches != null) {
    const min = Number(c.min_noches);
    if (!Number.isInteger(min) || min < 1 || min > 60) throw new Error("La estadía mínima va de 1 a 60 noches");
    rango.minStay = min;
  }
  if (c.cerrar != null) rango.numAvail = c.cerrar ? 0 : 1;
  if (Object.keys(rango).length === 2) throw new Error("Indica min_noches o cerrar");
  await enviarBeds24(await tokenBeds24(db), "POST", "/inventory/rooms/calendar", [{ roomId: Number(casa.beds24_room_id), calendar: [rango] }]);
  return { ajustado: true, ...rango };
}

// ---------- Tarea programada ----------

async function cron(db: Db) {
  const refresh = await leerIntegracion(db, "beds24_refresh");
  if (!refresh?.refreshToken) return { conectado: false };
  const cfg = await canal(db);
  const resultado: Record<string, unknown> = { conectado: true, proveedor: cfg.proveedor };
  const intentar = async (nombre: string, f: () => Promise<unknown>) => {
    try {
      resultado[nombre] = await f();
    } catch (e) {
      resultado[nombre] = { error: e instanceof Error ? e.message : String(e) };
    }
  };
  await intentar("reservas", () => sincronizar(db, false));
  if (cfg.proveedor === "beds24") {
    await intentar("mensajes", () => mensajes(db, 2));
    const ahora = new Date();
    const minuto = ahora.getUTCMinutes();
    const hora = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Bogota", hour: "numeric", hourCycle: "h23" }).format(ahora));
    // Calendario cada hora; precios una vez al día (01:00 en Bogotá)
    if (minuto < 10) await intentar("calendario", () => calendario(db, 365));
    if (hora === 1 && minuto < 10 && cfg.publicar_precios) await intentar("precios", () => publicarPrecios(db, { prueba: false }));
  }
  return resultado;
}

async function conectar(db: Db, codigo: string) {
  if (!codigo?.trim()) throw new Error("Pega el código de invitación de Beds24");
  const r = await fetch(`${BEDS24}/authentication/setup`, {
    headers: { code: codigo.trim(), deviceName: "BNB Admin", accept: "application/json" },
  });
  const cuerpo = await r.json().catch(() => ({}));
  if (!r.ok || !cuerpo.refreshToken) {
    throw new Error(`Beds24 no aceptó el código (${r.status}): ${JSON.stringify(cuerpo).slice(0, 400)}`);
  }
  await guardarIntegracion(db, "beds24_refresh", { refreshToken: cuerpo.refreshToken, conectado_en: new Date().toISOString() });
  if (cuerpo.token) {
    await guardarIntegracion(db, "beds24_token", {
      token: cuerpo.token,
      expira: new Date(Date.now() + Number(cuerpo.expiresIn ?? 3600) * 1000).toISOString(),
    });
  }
  return { conectado: true };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return respuesta({ error: "Usa POST" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const servicio = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const db: Db = createClient(url, servicio, {
      db: { schema: "bnb" },
      auth: { persistSession: false },
    });

    const cuerpo = await req.json().catch(() => ({}));

    // La tarea programada entra con el secreto guardado en la base y solo puede correr "cron"
    const secreto = req.headers.get("x-cron-secreto");
    if (secreto) {
      const cfg = await leerIntegracion(db, "cron_mensajes");
      if (!cfg?.secreto || cfg.secreto !== secreto || cuerpo.accion !== "cron") return respuesta({ error: "No autorizado" }, 401);
      return respuesta(await cron(db));
    }

    // Quién llama y con qué rol
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: usuario, error: errUsuario } = await db.auth.getUser(jwt);
    if (errUsuario || !usuario?.user) return respuesta({ error: "Sesión no válida" }, 401);
    const { data: miembro } = await db
      .from("miembros")
      .select("rol, activo")
      .eq("user_id", usuario.user.id)
      .maybeSingle();
    if (!miembro?.activo) return respuesta({ error: "No eres miembro de BNB Admin" }, 403);

    if (cuerpo.accion === "conectar") {
      if (miembro.rol !== "admin") return respuesta({ error: "Solo un admin puede conectar Beds24" }, 403);
      return respuesta(await conectar(db, cuerpo.codigo));
    }
    if (cuerpo.accion === "sincronizar") {
      return respuesta(await sincronizar(db, Boolean(cuerpo.completa)));
    }
    if (cuerpo.accion === "calendario") {
      return respuesta(await calendario(db, Number(cuerpo.dias) || 365));
    }
    if (cuerpo.accion === "mensajes") {
      return respuesta(await mensajes(db, Number(cuerpo.horas) || 48));
    }
    if (cuerpo.accion === "publicar_precios") {
      if (miembro.rol !== "admin") return respuesta({ error: "Solo un admin puede publicar precios" }, 403);
      return respuesta(
        await publicarPrecios(db, {
          prueba: cuerpo.prueba !== false,
          propiedadId: cuerpo.propiedad_id ? String(cuerpo.propiedad_id) : undefined,
          dias: cuerpo.dias,
        })
      );
    }
    if (cuerpo.accion === "ajustar_calendario") {
      if (!["admin", "operador"].includes(miembro.rol)) return respuesta({ error: "No tienes permiso para cambiar el calendario" }, 403);
      return respuesta(await ajustarCalendario(db, cuerpo));
    }
    if (cuerpo.accion === "estado") {
      const refresh = await leerIntegracion(db, "beds24_refresh");
      const ultima = await leerIntegracion(db, "beds24_ultima_sync");
      const habitaciones = await leerIntegracion(db, "beds24_habitaciones");
      return respuesta({
        conectado: Boolean(refresh?.refreshToken),
        proveedor: (await canal(db)).proveedor,
        conectado_en: refresh?.conectado_en ?? null,
        ultima_sync: ultima?.fecha ?? null,
        habitaciones: habitaciones ?? [],
      });
    }
    return respuesta({ error: "Acción no válida" }, 400);
  } catch (e) {
    return respuesta({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
