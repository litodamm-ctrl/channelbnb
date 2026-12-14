// BNB Admin · Sincronización con Hospitable (Public API v2), mientras llega Beds24.
//
// Acciones (POST JSON, con el JWT de un miembro de BNB):
//   { "accion": "conectar", "token": "<token de acceso personal de Hospitable>" }  -> solo admin
//   { "accion": "estado" }
//   { "accion": "sincronizar" }  -> trae la TRM, propiedades, reservas (un año atrás y un año adelante) y el calendario de precios
//   { "accion": "trm" }          -> solo carga la TRM oficial
//   { "accion": "bloqueo_hospitable", "reserva_id": "<uuid>", "liberar"?: true }  -> solo admin
//        Cierra en Hospitable (y así en Airbnb y Booking) las noches libres de una reserva o bloqueo registrado en Propertia.
//        Con "liberar" o si la reserva ya no ocupa noches, vuelve a abrir solo las noches que Propertia había cerrado.
//
// Lee y escribe con conexión directa a Postgres (SUPABASE_DB_URL).

import { createClient } from "npm:@supabase/supabase-js@2";
import postgres from "npm:postgres@3";

const API = "https://public.api.hospitable.com/v2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respuesta(cuerpo: unknown, status = 200) {
  return new Response(JSON.stringify(cuerpo), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

type Sql = ReturnType<typeof postgres>;

async function leer(sql: Sql, clave: string) {
  const [f] = await sql`select valor from bnb.integraciones where clave = ${clave}`;
  const v = f?.valor ?? null;
  // Versiones anteriores guardaron el JSON como texto: se lee igual
  if (typeof v === "string") {
    try {
      return JSON.parse(v);
    } catch {
      return null;
    }
  }
  return v;
}

async function guardar(sql: Sql, clave: string, valor: unknown) {
  await sql`
    insert into bnb.integraciones (clave, valor) values (${clave}, ${sql.json(valor as any)})
    on conflict (clave) do update set valor = excluded.valor, actualizado_en = now()`;
}

async function getH(token: string, ruta: string, params: [string, string][] = []) {
  const url = new URL(API + ruta);
  for (const [k, v] of params) url.searchParams.append(k, v);
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  const cuerpo = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Hospitable ${ruta} respondió ${r.status}: ${JSON.stringify(cuerpo).slice(0, 300)}`);
  return cuerpo;
}

async function todo(token: string, ruta: string, params: [string, string][] = []) {
  const filas: any[] = [];
  for (let pagina = 1; pagina <= 50; pagina++) {
    const c = await getH(token, ruta, [...params, ["page", String(pagina)], ["per_page", "100"]]);
    const datos = Array.isArray(c.data) ? c.data : [];
    filas.push(...datos);
    const ultima = Number(c.meta?.last_page ?? 0);
    if (datos.length === 0) break;
    if (ultima ? pagina >= ultima : !c.links?.next) break;
  }
  return filas;
}

const ESTADOS: Record<string, string> = {
  accepted: "confirmada",
  request: "solicitud",
  checkpoint: "nueva",
  not_accepted: "cancelada",
  cancelled: "cancelada",
  canceled: "cancelada",
};

// Estado de la app a partir del estado de Hospitable. Un "checkpoint" anulado no es una reserva.
function estadoDe(r: any): string {
  const actual = r.reservation_status?.current ?? {};
  const categoria = String(actual.category ?? r.status ?? "").toLowerCase().replace(/\s+/g, "_");
  const sub = String(actual.sub_category ?? "").toLowerCase();
  if (sub === "voided" || sub === "declined" || sub === "expired") return "cancelada";
  return ESTADOS[categoria] ?? "nueva";
}

function canalDe(plataforma: string): string {
  const p = (plataforma ?? "").toLowerCase();
  if (p.includes("airbnb")) return "airbnb";
  if (p.includes("booking")) return "booking";
  if (p.includes("vrbo") || p.includes("homeaway")) return "vrbo";
  if (p === "direct") return "directo";
  if (p === "manual" || p === "") return "manual";
  return p.slice(0, 40);
}

const pesos = (centavos: number) => Math.round(centavos) / 100;

// Fecha en Colombia de un instante (booking_date viene en UTC)
const diaBogota = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit" });
function fechaBogota(v: unknown): string | null {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : diaBogota.format(d);
}

// Calendario de precios por noche: precio, disponibilidad y estadía mínima de cada casa (hoy - 30 días a + 365)
async function sincronizarTarifas(sql: Sql, token: string, casas: { id: string; hospitable_property_id: string }[]) {
  const hoy = new Date();
  const desde = new Date(hoy.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
  const hasta = new Date(hoy.getTime() + 365 * 86_400_000).toISOString().slice(0, 10);
  const ahora = new Date().toISOString();

  const porCasa = await Promise.all(
    casas.map(async (casa) => {
      const c = await getH(token, `/properties/${casa.hospitable_property_id}/calendar`, [
        ["start_date", desde],
        ["end_date", hasta],
      ]);
      return { casa, dias: Array.isArray(c.data?.days) ? c.data.days : [] };
    })
  );

  const filas: Record<string, unknown>[] = [];
  for (const { casa, dias } of porCasa) {
    for (const d of dias) {
      const fila = filaTarifa(casa.id, d, ahora);
      if (fila) filas.push(fila);
    }
  }

  await sql.begin(async (tx) => {
    await guardarTarifas(tx as unknown as Sql, filas);
    await tx`delete from bnb.tarifas where fecha < current_date - 60`;
  });
  return filas.length;
}

function filaTarifa(propiedadId: string, d: any, ahora: string): Record<string, unknown> | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d?.date ?? ""))) return null;
  return {
    propiedad_id: propiedadId,
    fecha: d.date,
    precio: d.price?.amount != null ? pesos(Number(d.price.amount)) : null,
    moneda: d.price?.currency ? String(d.price.currency).toUpperCase() : null,
    disponible: d.status?.available !== false,
    motivo: d.status?.available === false ? (d.status?.reason ?? null) : null,
    reserva_externa: d.reservation_id ? String(d.reservation_id) : null,
    min_noches: d.min_stay ?? null,
    cerrado_llegada: Boolean(d.closed_for_checkin),
    cerrado_salida: Boolean(d.closed_for_checkout),
    sincronizado_en: ahora,
  };
}

async function guardarTarifas(sql: Sql, filas: Record<string, unknown>[]) {
  for (let i = 0; i < filas.length; i += 200) {
    await sql`
      insert into bnb.tarifas ${sql(filas.slice(i, i + 200) as any)}
      on conflict (propiedad_id, fecha) do update set
        precio = excluded.precio, moneda = excluded.moneda, disponible = excluded.disponible,
        motivo = excluded.motivo, reserva_externa = excluded.reserva_externa, min_noches = excluded.min_noches,
        cerrado_llegada = excluded.cerrado_llegada, cerrado_salida = excluded.cerrado_salida,
        sincronizado_en = excluded.sincronizado_en`;
  }
}

// ---------- Cerrar y abrir noches en Hospitable ----------

const ESTADOS_OCUPAN = ["confirmada", "nueva", "solicitud", "bloqueo"];

function sumarDia(iso: string, n = 1): string {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function nochesEntre(llegada: string, salida: string): string[] {
  const noches: string[] = [];
  for (let d = llegada; d < salida && noches.length < 400; d = sumarDia(d)) noches.push(d);
  return noches;
}

async function diasHospitable(token: string, casa: string, desde: string, hasta: string): Promise<Map<string, any>> {
  const c = await getH(token, `/properties/${casa}/calendar`, [
    ["start_date", desde],
    ["end_date", hasta],
  ]);
  const dias = Array.isArray(c.data?.days) ? c.data.days : [];
  return new Map(dias.map((d: any) => [String(d.date), d]));
}

function errorEscritura(status: number, texto: string): Error {
  if (status === 401 || status === 403) {
    return new Error(
      "El token de Hospitable no tiene permiso para cambiar el calendario. En Hospitable crea un token con lectura y escritura y conéctalo de nuevo en Configuración."
    );
  }
  return new Error(`Hospitable no aceptó el cambio (${status}): ${texto.slice(0, 300)}`);
}

// PUT /properties/{uuid}/calendar con hasta 60 días por llamada. Solo se manda la fecha y la disponibilidad:
// el precio y las demás reglas de la noche no se tocan.
async function cambiarDisponibilidad(token: string, casa: string, fechas: string[], disponible: boolean) {
  const url = `${API}/properties/${casa}/calendar`;
  const enviar = (cuerpo: unknown) =>
    fetch(url, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(cuerpo),
    });
  for (let i = 0; i < fechas.length; i += 60) {
    const dias = fechas.slice(i, i + 60).map((date) => ({ date, available: disponible }));
    let r = await enviar({ dates: dias });
    if (r.status === 400 || r.status === 422) {
      // Rechazado sin cambiar nada. Los clientes de la API no coinciden en el nombre de la lista: se prueba una vez con "data".
      const primero = await r.text();
      r = await enviar({ data: dias });
      if (!r.ok) throw errorEscritura(r.status, `${primero} | ${await r.text()}`);
    } else if (!r.ok) {
      throw errorEscritura(r.status, await r.text());
    }
  }
}

async function bloqueoHospitable(sql: Sql, reservaId: string, liberar: boolean) {
  const cred = await leer(sql, "hospitable_token");
  if (!cred?.token) throw new Error("Hospitable no está conectado. Conéctalo en Configuración.");
  const token = cred.token as string;

  const [r] = await sql`
    select r.id, r.estado, r.hospitable_id, r.beds24_id, r.propiedad_id,
           r.check_in::text as llegada, r.check_out::text as salida,
           r.noches_cerradas_hospitable::text[] as cerradas,
           p.hospitable_property_id as casa
    from bnb.reservas r left join bnb.propiedades p on p.id = r.propiedad_id
    where r.id = ${reservaId}`;
  if (!r) throw new Error("No encontré esa reserva");
  if (r.hospitable_id || r.beds24_id) throw new Error("Esta reserva viene de una plataforma: sus noches ya están cerradas allá.");
  if (!r.casa) throw new Error("Esta casa no está enlazada con Hospitable.");

  const cerradas: string[] = r.cerradas ?? [];
  const deseadas = liberar || !ESTADOS_OCUPAN.includes(r.estado) ? [] : nochesEntre(r.llegada, r.salida);
  const todas = [...new Set([...cerradas, ...deseadas])].sort();
  const vacio = { cerradas: [] as string[], ya_cerradas: [] as string[], abiertas: [] as string[], sin_confirmar: [] as string[], no_abiertas: [] as string[] };
  if (!todas.length) return vacio;

  const desde = todas[0];
  const hasta = sumarDia(todas[todas.length - 1]); // un día de más por si el final del rango no se incluye
  const antes = await diasHospitable(token, r.casa, desde, hasta);
  const libre = (d: string) => antes.has(d) && antes.get(d).status?.available !== false;

  // Cerrar solo las noches que hoy están a la venta. Las que ya estaban cerradas (otra reserva, un bloqueo hecho en Hospitable) no se tocan.
  const cerrar = deseadas.filter(libre);
  const yaCerradas = deseadas.filter((d) => !libre(d) && !cerradas.includes(d));
  // Abrir solo las que Propertia cerró, que ya no se necesitan y que siguen como bloqueo (no si ya entró una reserva)
  const abrir = cerradas.filter((d) => {
    if (deseadas.includes(d)) return false;
    const dia = antes.get(d);
    return dia && dia.status?.available === false && !dia.reservation_id && String(dia.status?.reason ?? "").toUpperCase() === "BLOCKED";
  });
  const noAbiertas = cerradas.filter((d) => !deseadas.includes(d) && !abrir.includes(d) && d >= new Date().toISOString().slice(0, 10));

  if (cerrar.length) await cambiarDisponibilidad(token, r.casa, cerrar, false);
  if (abrir.length) await cambiarDisponibilidad(token, r.casa, abrir, true);

  // Comprobar en Hospitable lo que quedó (puede tardar unos segundos en reflejarse)
  let despues = antes;
  let pendientes = [...cerrar, ...abrir];
  for (let intento = 0; intento < 3 && pendientes.length; intento++) {
    if (intento) await new Promise((ok) => setTimeout(ok, 2000));
    despues = await diasHospitable(token, r.casa, desde, hasta);
    pendientes = [
      ...cerrar.filter((d) => despues.get(d)?.status?.available !== false),
      ...abrir.filter((d) => despues.get(d)?.status?.available === false),
    ];
  }

  // Lo que Propertia tiene cerrado de esta reserva: lo que sigue sirviendo, más lo que acaba de cerrar
  const quedan = [...new Set([...cerradas.filter((d) => deseadas.includes(d) || noAbiertas.includes(d)), ...cerrar])].sort();
  const lista = `{${quedan.join(",")}}`;
  await sql`update bnb.reservas set noches_cerradas_hospitable = ${lista}::date[] where id = ${r.id}`;

  const ahora = new Date().toISOString();
  const filas = [...despues.values()].map((d) => filaTarifa(r.propiedad_id, d, ahora)).filter(Boolean) as Record<string, unknown>[];
  if (filas.length) await guardarTarifas(sql, filas);

  return {
    cerradas: cerrar.filter((d) => !pendientes.includes(d)),
    ya_cerradas: yaCerradas,
    abiertas: abrir.filter((d) => !pendientes.includes(d)),
    sin_confirmar: pendientes,
    no_abiertas: noAbiertas,
  };
}

// TRM oficial (Superintendencia Financiera) desde datos.gov.co; trae lo que falte desde 2025
async function cargarTRM(sql: Sql): Promise<number> {
  const [u] = await sql`select coalesce(to_char(max(vigencia_desde) - 10, 'YYYY-MM-DD'), '2025-01-01') as desde from bnb.trm`;
  const url = new URL("https://www.datos.gov.co/resource/32sa-8pi3.json");
  url.searchParams.set("$where", `vigenciadesde >= '${u.desde}T00:00:00.000'`);
  url.searchParams.set("$order", "vigenciadesde");
  url.searchParams.set("$limit", "5000");
  const r = await fetch(url, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`datos.gov.co respondió ${r.status}`);
  const datos = (await r.json()) as { valor: string; vigenciadesde: string; vigenciahasta: string }[];
  const filas = datos
    .map((x) => ({ vigencia_desde: String(x.vigenciadesde).slice(0, 10), vigencia_hasta: String(x.vigenciahasta).slice(0, 10), valor: Number(x.valor) }))
    .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.vigencia_desde) && x.vigencia_hasta >= x.vigencia_desde && x.valor > 0);
  for (let i = 0; i < filas.length; i += 500) {
    await sql`
      insert into bnb.trm ${sql(filas.slice(i, i + 500) as any)}
      on conflict (vigencia_desde) do update set vigencia_hasta = excluded.vigencia_hasta, valor = excluded.valor, cargado_en = now()`;
  }
  return filas.length;
}
const monto = (x: any) => Number(x?.amount ?? 0) || 0;

function normalizar(s: string) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

// Asigna automáticamente una casa de Hospitable a cada casa de la app cuando el nombre coincide sin ambigüedad
async function asignarPorNombre(sql: Sql, hospitable: { id: string; name: string }[]) {
  const casas = await sql`select id, nombre, hospitable_property_id from bnb.propiedades where activa`;
  const usadas = new Set(casas.map((c: any) => c.hospitable_property_id).filter(Boolean));
  for (const casa of casas) {
    if (casa.hospitable_property_id) continue;
    const palabras = normalizar(casa.nombre).split(/\s+/).filter(Boolean);
    const numero = casa.nombre.match(/\d+/)?.[0];
    const candidatas = hospitable.filter((h) => {
      if (usadas.has(h.id)) return false;
      const n = normalizar(h.name ?? "");
      return palabras.every((p) => n.includes(p)) || (numero ? new RegExp(`\\b${numero}\\b`).test(n) : false);
    });
    if (candidatas.length === 1) {
      await sql`update bnb.propiedades set hospitable_property_id = ${candidatas[0].id} where id = ${casa.id}`;
      usadas.add(candidatas[0].id);
    }
  }
}

async function sincronizar(sql: Sql) {
  const cred = await leer(sql, "hospitable_token");
  if (!cred?.token) throw new Error("Hospitable no está conectado. Pega el token en Configuración > Hospitable.");
  const token = cred.token as string;
  const inicio = new Date().toISOString();

  // La TRM se necesita para contabilizar las reservas en dólares; si datos.gov.co falla, la sincronización sigue
  let trm: number | null = null;
  let trmError: string | null = null;
  try {
    trm = await cargarTRM(sql);
  } catch (e) {
    trmError = e instanceof Error ? e.message : String(e);
  }

  const props = await todo(token, "/properties");
  const lista = props.map((p: any) => ({ id: String(p.id), name: p.name ?? p.public_name ?? String(p.id) }));
  await guardar(sql, "hospitable_propiedades", lista);
  await asignarPorNombre(sql, lista);

  const casas = await sql`select id, hospitable_property_id from bnb.propiedades where hospitable_property_id is not null`;
  const hoy = new Date();
  const desde = new Date(hoy.getTime() - 365 * 86_400_000).toISOString().slice(0, 10);
  const hasta = new Date(hoy.getTime() + 365 * 86_400_000).toISOString().slice(0, 10);

  // Trae las reservas de todas las casas en paralelo y las guarda por lotes (la función tiene tiempo limitado)
  const porCasa = await Promise.all(
    casas.map(async (casa: any) => ({
      casa,
      reservas: await todo(token, "/reservations", [
        ["properties[]", casa.hospitable_property_id],
        ["start_date", desde],
        ["end_date", hasta],
        ["include", "financials,guest"],
      ]),
    }))
  );

  const filas: Record<string, unknown>[] = [];
  for (const { casa, reservas } of porCasa) {
    for (const r of reservas) {
      const llegada = String(r.arrival_date ?? r.check_in ?? "").slice(0, 10);
      const salida = String(r.departure_date ?? r.check_out ?? "").slice(0, 10);
      if (!r.id || !/^\d{4}-\d{2}-\d{2}$/.test(llegada) || !(salida > llegada)) continue;

      const fin = r.financials ?? {};
      const tarifas = Array.isArray(fin.host?.host_fees) ? fin.host.host_fees : fin.host?.host_fees ? [fin.host.host_fees] : [];
      const comision = Math.abs(pesos(tarifas.reduce((s: number, t: any) => s + monto(t), 0)));
      const neto = pesos(monto(fin.host?.revenue));
      const total = Math.max(0, Math.round((neto + comision) * 100) / 100);
      const g = r.guest ?? {};
      const telefono = Array.isArray(g.phone_numbers) ? g.phone_numbers[0] : g.phone ?? null;

      filas.push({
        hospitable_id: String(r.id),
        codigo_plataforma: r.code ?? r.platform_id ?? null,
        propiedad_id: casa.id,
        canal: canalDe(r.platform),
        estado: estadoDe(r),
        huesped: [g.first_name, g.last_name].filter(Boolean).join(" ").trim() || null,
        email: g.email ?? null,
        telefono: telefono ? String(telefono) : null,
        check_in: llegada,
        check_out: salida,
        adultos: r.guests?.adult_count ?? r.guests?.adults ?? null,
        ninos: r.guests?.child_count ?? r.guests?.children ?? null,
        total,
        comision: Math.min(comision, total),
        moneda: String(fin.currency ?? "COP").toUpperCase(),
        fecha_reserva: fechaBogota(r.booking_date),
        datos_hospitable: sql.json(r),
        sincronizado_en: inicio,
      });
    }
  }

  // Una reserva repetida entre páginas haría fallar el lote: se deja la última
  const unicas = [...new Map(filas.map((f) => [f.hospitable_id, f])).values()];
  await sql.begin(async (tx) => {
    for (let i = 0; i < unicas.length; i += 100) {
      await tx`
        insert into bnb.reservas ${tx(unicas.slice(i, i + 100) as any)}
        on conflict (hospitable_id) do update set
          codigo_plataforma = excluded.codigo_plataforma,
          propiedad_id = excluded.propiedad_id,
          canal = excluded.canal,
          estado = excluded.estado,
          huesped = excluded.huesped,
          email = excluded.email,
          telefono = excluded.telefono,
          check_in = excluded.check_in,
          check_out = excluded.check_out,
          adultos = excluded.adultos,
          ninos = excluded.ninos,
          total = excluded.total,
          comision = excluded.comision,
          moneda = excluded.moneda,
          fecha_reserva = excluded.fecha_reserva,
          datos_hospitable = excluded.datos_hospitable,
          sincronizado_en = excluded.sincronizado_en`;
    }
  });
  const recibidas = unicas.length;

  // El calendario de precios alimenta la página Calendario; si falla, la sincronización de reservas sigue valiendo
  let tarifas = 0;
  let tarifasError: string | null = null;
  try {
    tarifas = await sincronizarTarifas(sql, token, casas as any);
  } catch (e) {
    tarifasError = e instanceof Error ? e.message : String(e);
  }

  // Precios sugeridos de Propertia (modo sombra): se recalculan con las reservas y los precios recién traídos
  let precios: number | null = null;
  let preciosError: string | null = null;
  try {
    const [p] = await sql`select bnb.calcular_precios() as n`;
    precios = Number(p?.n ?? 0);
  } catch (e) {
    preciosError = e instanceof Error ? e.message : String(e);
  }

  await guardar(sql, "hospitable_ultima_sync", { fecha: inicio });
  const asignadas = new Set(casas.map((c: any) => c.hospitable_property_id));
  return {
    reservas_recibidas: recibidas,
    tarifas_recibidas: tarifas,
    tarifas_error: tarifasError,
    precios_calculados: precios,
    precios_error: preciosError,
    casas_sincronizadas: casas.length,
    propiedades_sin_asignar: lista.filter((p) => !asignadas.has(p.id)),
    sincronizado_en: inicio,
    trm_cargadas: trm,
    trm_error: trmError,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return respuesta({ error: "Usa POST" }, 405);

  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 });
  try {
    // Tarea programada (cada hora): solo puede sincronizar, con el secreto guardado en la base
    const secreto = req.headers.get("x-cron-secreto");
    if (secreto) {
      const cfg = await leer(sql, "cron_mensajes");
      const cuerpo = await req.json().catch(() => ({}));
      if (!cfg?.secreto || cfg.secreto !== secreto || cuerpo.accion !== "sincronizar") return respuesta({ error: "No autorizado" }, 401);
      const cred = await leer(sql, "hospitable_token");
      if (!cred?.token) return respuesta({ omitido: "Hospitable no está conectado" });
      return respuesta(await sincronizar(sql));
    }
    const auth = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: quien, error } = await auth.auth.getUser(jwt);
    if (error || !quien?.user) return respuesta({ error: "Sesión no válida" }, 401);
    const [m] = await sql`select rol from bnb.miembros where user_id = ${quien.user.id} and activo`;
    if (!m) return respuesta({ error: "No eres miembro de Propertia" }, 403);

    const cuerpo = await req.json().catch(() => ({}));
    if (cuerpo.accion === "conectar") {
      if (m.rol !== "admin") return respuesta({ error: "Solo un admin puede conectar Hospitable" }, 403);
      const token = String(cuerpo.token ?? "").trim();
      if (!token) return respuesta({ error: "Pega el token de Hospitable" }, 400);
      const props = await todo(token, "/properties");
      await guardar(sql, "hospitable_token", { token, conectado_en: new Date().toISOString() });
      const lista = props.map((p: any) => ({ id: String(p.id), name: p.name ?? p.public_name ?? String(p.id) }));
      await guardar(sql, "hospitable_propiedades", lista);
      await asignarPorNombre(sql, lista);
      return respuesta({ conectado: true, propiedades: lista.length });
    }
    if (cuerpo.accion === "sincronizar") {
      return respuesta(await sincronizar(sql));
    }
    if (cuerpo.accion === "bloqueo_hospitable") {
      if (m.rol !== "admin") return respuesta({ error: "Solo un admin puede cerrar o abrir noches en Hospitable" }, 403);
      const id = String(cuerpo.reserva_id ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return respuesta({ error: "Falta la reserva" }, 400);
      return respuesta(await bloqueoHospitable(sql, id, cuerpo.liberar === true));
    }
    if (cuerpo.accion === "trm") {
      return respuesta({ trm_cargadas: await cargarTRM(sql) });
    }
    if (cuerpo.accion === "estado") {
      const cred = await leer(sql, "hospitable_token");
      const ultima = await leer(sql, "hospitable_ultima_sync");
      const propiedades = await leer(sql, "hospitable_propiedades");
      return respuesta({
        conectado: Boolean(cred?.token),
        conectado_en: cred?.conectado_en ?? null,
        ultima_sync: ultima?.fecha ?? null,
        propiedades: propiedades ?? [],
      });
    }
    return respuesta({ error: "Acción no válida" }, 400);
  } catch (e) {
    return respuesta({ error: e instanceof Error ? e.message : String(e) }, 500);
  } finally {
    await sql.end({ timeout: 2 });
  }
});
