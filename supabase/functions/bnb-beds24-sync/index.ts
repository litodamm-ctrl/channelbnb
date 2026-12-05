// BNB Admin · Sincronización con Beds24 (API V2)
//
// Acciones (POST JSON):
//   { "accion": "conectar", "codigo": "<código de invitación de Beds24>" }  -> guarda el refresh token
//   { "accion": "sincronizar", "completa": false }                          -> trae habitaciones y reservas
//
// Requiere el JWT de un miembro de BNB con rol admin u operador (contador puede sincronizar).
// El refresh token se guarda en bnb.integraciones, que solo puede leer service_role.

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

    const cuerpo = await req.json().catch(() => ({}));
    if (cuerpo.accion === "conectar") {
      if (miembro.rol !== "admin") return respuesta({ error: "Solo un admin puede conectar Beds24" }, 403);
      return respuesta(await conectar(db, cuerpo.codigo));
    }
    if (cuerpo.accion === "sincronizar") {
      return respuesta(await sincronizar(db, Boolean(cuerpo.completa)));
    }
    if (cuerpo.accion === "estado") {
      const refresh = await leerIntegracion(db, "beds24_refresh");
      const ultima = await leerIntegracion(db, "beds24_ultima_sync");
      const habitaciones = await leerIntegracion(db, "beds24_habitaciones");
      return respuesta({
        conectado: Boolean(refresh?.refreshToken),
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
