// Propertia · Noches sueltas (Hospitable Public API v2)
//
// Un hueco son noches libres seguidas con una noche ocupada (reserva o bloqueo) justo después. Si es más corto que la
// estadía mínima de su primera noche, nadie lo puede reservar: se baja en Hospitable la estadía mínima de esas noches al
// tamaño del hueco (Hospitable la manda a Airbnb y Booking). Cuando el hueco deja de existir, se devuelve la estadía
// mínima original. Cada cambio queda en bnb.huecos_ajustes con el valor original.
//
// Acciones (POST JSON):
//   { "accion": "cron" }    -> con el encabezado x-cron-secreto (tarea programada cada hora)
//   { "accion": "revisar" } -> con el JWT de un admin (botón "Revisar ahora" en Calendarios > Noches sueltas)
//
// Se pausa con bnb.parametros('huecos') = {"activo": false}.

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
type DiaCal = { fecha: string; libre: boolean; min: number; conocido: boolean };
type Ajuste = { id: string; fecha: string; min_original: number; min_nuevo: number; estado: string; actualizado_en: Date };

async function leer(sql: Sql, tabla: "integraciones" | "parametros", clave: string) {
  const [f] = tabla === "integraciones"
    ? await sql`select valor from bnb.integraciones where clave = ${clave}`
    : await sql`select valor from bnb.parametros where clave = ${clave}`;
  const v = f?.valor ?? null;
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

const diaBogota = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit" });

function sumarDia(iso: string, n = 1): string {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function diasHospitable(token: string, casa: string, desde: string, hasta: string): Promise<Map<string, any>> {
  const url = new URL(`${API}/properties/${casa}/calendar`);
  url.searchParams.set("start_date", desde);
  url.searchParams.set("end_date", hasta);
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  const cuerpo = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Hospitable respondió ${r.status} al leer el calendario: ${JSON.stringify(cuerpo).slice(0, 300)}`);
  const dias = Array.isArray(cuerpo.data?.days) ? cuerpo.data.days : [];
  return new Map(dias.map((d: any) => [String(d.date), d]));
}

function errorEscritura(status: number, texto: string): Error {
  if (status === 401 || status === 403) {
    return new Error(
      "El token de Hospitable no tiene permiso para cambiar el calendario. En Hospitable crea un token con lectura y escritura y conéctalo de nuevo en Configuración.",
    );
  }
  return new Error(`Hospitable no aceptó el cambio (${status}): ${texto.slice(0, 300)}`);
}

// PUT /properties/{uuid}/calendar con hasta 60 días por llamada. Solo se manda la fecha y la estadía mínima:
// el precio y la disponibilidad no se tocan.
async function cambiarEstadiaMinima(token: string, casa: string, cambios: { fecha: string; min: number }[]) {
  const url = `${API}/properties/${casa}/calendar`;
  const enviar = (cuerpo: unknown) =>
    fetch(url, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(cuerpo),
    });
  for (let i = 0; i < cambios.length; i += 60) {
    const dias = cambios.slice(i, i + 60).map((c) => ({ date: c.fecha, min_stay: c.min }));
    let r = await enviar({ dates: dias });
    if (r.status === 400 || r.status === 422) {
      // Rechazado sin cambiar nada: se prueba una vez con la lista bajo "data"
      const primero = await r.text();
      r = await enviar({ data: dias });
      if (!r.ok) throw errorEscritura(r.status, `${primero} | ${await r.text()}`);
    } else if (!r.ok) {
      throw errorEscritura(r.status, await r.text());
    }
  }
}

// Misma forma en que bnb-hospitable-sync guarda el calendario en bnb.tarifas
function filaTarifa(propiedadId: string, d: any, ahora: string): Record<string, unknown> | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d?.date ?? ""))) return null;
  return {
    propiedad_id: propiedadId,
    fecha: d.date,
    precio: d.price?.amount != null ? Math.round(Number(d.price.amount)) / 100 : null,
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

function diasCalendario(desde: string, hasta: string, porFecha: Map<string, any>): DiaCal[] {
  const dias: DiaCal[] = [];
  for (let f = desde; f <= hasta; f = sumarDia(f)) {
    const d = porFecha.get(f);
    dias.push({
      fecha: f,
      libre: d ? d.status?.available !== false : true,
      min: Math.max(1, Number(d?.min_stay ?? 1) || 1),
      conocido: Boolean(d),
    });
  }
  return dias;
}

async function ajustarHuecos(sql: Sql, origen: "cron" | "manual") {
  const cfg = (await leer(sql, "parametros", "huecos")) ?? {};
  if (cfg.activo === false) return { activo: false };
  const cred = await leer(sql, "integraciones", "hospitable_token");
  if (!cred?.token) throw new Error("Hospitable no está conectado. Conéctalo en Configuración.");
  const token = cred.token as string;
  const ventana = Math.min(180, Math.max(14, Number(cfg.dias) || 90));

  const resumen = {
    activo: true,
    origen,
    dias: ventana,
    casas: 0,
    huecos: 0,
    ajustadas: [] as { casa: string; fecha: string; de: number; a: number }[],
    restauradas: [] as { casa: string; fecha: string; a: number }[],
    no_aplicadas: [] as { casa: string; fecha: string; motivo: string }[],
    errores: [] as string[],
  };
  const hoy = diaBogota.format(new Date());
  const limite = sumarDia(hoy, ventana); // última noche en la que puede empezar un hueco
  const fin = sumarDia(limite, 2); // se trae un poco más para saber qué hay después del último hueco
  const motivo = "Hospitable no aplicó el cambio: puede haber un rule-set con estadía mínima en esas fechas";
  const casas = await sql`
    select id, nombre, hospitable_property_id from bnb.propiedades
    where activa and hospitable_property_id is not null order by nombre`;

  for (const c of casas) {
    try {
      const antes = await diasHospitable(token, c.hospitable_property_id, hoy, fin);
      const dias = diasCalendario(hoy, fin, antes);
      const ajustes = (await sql`
        select id, fecha::text as fecha, min_original, min_nuevo, estado, actualizado_en
        from bnb.huecos_ajustes where propiedad_id = ${c.id} and fecha >= ${hoy}`) as unknown as Ajuste[];
      const ajustePor = new Map(ajustes.map((a) => [a.fecha, a]));
      const nuestro = (f: string) => {
        const a = ajustePor.get(f);
        return a && a.estado === "aplicado" ? a : null;
      };

      // 1. Huecos que nadie puede reservar y la estadía mínima que necesita cada noche
      const objetivo = new Map<string, { min: number; desde: string; noches: number }>();
      for (let i = 0; i < dias.length;) {
        if (!dias[i].libre) {
          i++;
          continue;
        }
        let j = i;
        while (j + 1 < dias.length && dias[j + 1].libre) j++;
        const tramo = dias.slice(i, j + 1);
        const siguiente = dias[j + 1];
        const cerrado = Boolean(siguiente && siguiente.conocido && !siguiente.libre && tramo.every((d) => d.conocido));
        // La estadía mínima de referencia es la original si Propertia ya la había bajado
        const minRef = nuestro(tramo[0].fecha)?.min_original ?? tramo[0].min;
        if (cerrado && tramo[0].fecha <= limite && tramo.length < minRef) {
          resumen.huecos++;
          for (const d of tramo) objetivo.set(d.fecha, { min: tramo.length, desde: tramo[0].fecha, noches: tramo.length });
        }
        i = j + 1;
      }

      // 2. Qué cambiar en Hospitable
      const bajar: { fecha: string; min: number; de: number; desde: string; noches: number; nuevo: boolean }[] = [];
      const restaurar: { fecha: string; min: number; id: string }[] = [];
      const afuera: string[] = [];
      for (const d of dias) {
        if (d.fecha > limite && !ajustePor.has(d.fecha)) continue;
        const obj = objetivo.get(d.fecha);
        const a = ajustePor.get(d.fecha);
        const mio = nuestro(d.fecha);
        if (obj) {
          if (mio) {
            if (d.min !== mio.min_nuevo) afuera.push(d.fecha);
            else if (mio.min_nuevo !== obj.min) {
              bajar.push({ fecha: d.fecha, min: obj.min, de: mio.min_original, desde: obj.desde, noches: obj.noches, nuevo: false });
            }
            continue;
          }
          if (a?.estado === "cambiado_afuera") continue; // el equipo la cambió a mano: se respeta
          if (a?.estado === "no_aplicado" && a.min_nuevo === obj.min && Date.now() - new Date(a.actualizado_en).getTime() < 24 * 3600_000) continue;
          if (d.min > obj.min) bajar.push({ fecha: d.fecha, min: obj.min, de: d.min, desde: obj.desde, noches: obj.noches, nuevo: true });
        } else if (mio && d.libre) {
          // Ya no es un hueco (se amplió o cambió): se devuelve la original si nadie la tocó
          if (d.min === mio.min_nuevo) restaurar.push({ fecha: d.fecha, min: mio.min_original, id: mio.id });
          else afuera.push(d.fecha);
        }
      }
      if (afuera.length) {
        await sql`
          update bnb.huecos_ajustes set estado = 'cambiado_afuera', actualizado_en = now(),
            detalle = 'La estadía mínima se cambió en Hospitable después del ajuste'
          where propiedad_id = ${c.id} and fecha in ${sql(afuera)}`;
      }
      const cambios = [
        ...bajar.map((b) => ({ fecha: b.fecha, min: b.min })),
        ...restaurar.map((r) => ({ fecha: r.fecha, min: r.min })),
      ].slice(0, 120);
      if (!cambios.length) {
        resumen.casas++;
        continue;
      }

      await cambiarEstadiaMinima(token, c.hospitable_property_id, cambios);

      // 3. Comprobar en Hospitable lo que quedó (puede tardar unos segundos en reflejarse)
      const desdeV = cambios.reduce((m, x) => (x.fecha < m ? x.fecha : m), cambios[0].fecha);
      const hastaV = sumarDia(cambios.reduce((m, x) => (x.fecha > m ? x.fecha : m), cambios[0].fecha));
      let despues = antes;
      let pendientes = cambios;
      for (let intento = 0; intento < 3 && pendientes.length; intento++) {
        await new Promise((ok) => setTimeout(ok, intento ? 3000 : 1500));
        despues = await diasHospitable(token, c.hospitable_property_id, desdeV, hastaV);
        pendientes = cambios.filter((x) => Number(despues.get(x.fecha)?.min_stay ?? 0) !== x.min);
      }
      const fallo = new Set(pendientes.map((x) => x.fecha));

      for (const b of bajar) {
        if (!fallo.has(b.fecha)) {
          // Si ya era nuestra, se conserva la estadía mínima original que se guardó la primera vez
          await sql`
            insert into bnb.huecos_ajustes (propiedad_id, fecha, min_original, min_nuevo, hueco_desde, hueco_noches, estado, detalle)
            values (${c.id}, ${b.fecha}, ${b.de}, ${b.min}, ${b.desde}, ${b.noches}, 'aplicado', null)
            on conflict (propiedad_id, fecha) do update set
              min_original = case when bnb.huecos_ajustes.estado = 'aplicado' then bnb.huecos_ajustes.min_original else excluded.min_original end,
              min_nuevo = excluded.min_nuevo, hueco_desde = excluded.hueco_desde, hueco_noches = excluded.hueco_noches,
              estado = 'aplicado', detalle = null, ajustado_en = now(), actualizado_en = now()`;
          resumen.ajustadas.push({ casa: c.nombre, fecha: b.fecha, de: b.de, a: b.min });
        } else if (b.nuevo) {
          await sql`
            insert into bnb.huecos_ajustes (propiedad_id, fecha, min_original, min_nuevo, hueco_desde, hueco_noches, estado, detalle)
            values (${c.id}, ${b.fecha}, ${b.de}, ${b.min}, ${b.desde}, ${b.noches}, 'no_aplicado', ${motivo})
            on conflict (propiedad_id, fecha) do update set
              min_original = excluded.min_original, min_nuevo = excluded.min_nuevo, hueco_desde = excluded.hueco_desde,
              hueco_noches = excluded.hueco_noches, estado = 'no_aplicado', detalle = excluded.detalle, actualizado_en = now()`;
          resumen.no_aplicadas.push({ casa: c.nombre, fecha: b.fecha, motivo });
        } else {
          // Era nuestra y el hueco cambió de tamaño, pero Hospitable no tomó el nuevo valor: se deja como estaba
          await sql`update bnb.huecos_ajustes set detalle = ${motivo}, actualizado_en = now() where propiedad_id = ${c.id} and fecha = ${b.fecha}`;
          resumen.no_aplicadas.push({ casa: c.nombre, fecha: b.fecha, motivo });
        }
      }
      for (const r of restaurar) {
        if (fallo.has(r.fecha)) {
          await sql`update bnb.huecos_ajustes set detalle = 'No se pudo devolver la estadía mínima original; se reintenta', actualizado_en = now() where id = ${r.id}`;
          resumen.no_aplicadas.push({ casa: c.nombre, fecha: r.fecha, motivo: "No se pudo devolver la estadía mínima original" });
        } else {
          await sql`update bnb.huecos_ajustes set estado = 'restaurado', detalle = null, actualizado_en = now() where id = ${r.id}`;
          resumen.restauradas.push({ casa: c.nombre, fecha: r.fecha, a: r.min });
        }
      }

      const ahora = new Date().toISOString();
      const filas = [...despues.values()].map((d) => filaTarifa(c.id, d, ahora)).filter(Boolean) as Record<string, unknown>[];
      if (filas.length) await guardarTarifas(sql, filas);
      resumen.casas++;
    } catch (e) {
      resumen.errores.push(`${c.nombre}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  await guardar(sql, "huecos_ultima_revision", { fecha: new Date().toISOString(), ...resumen });
  return resumen;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return respuesta({ error: "Usa POST" }, 405);

  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 });
  try {
    const cuerpo = await req.json().catch(() => ({}));
    const secreto = req.headers.get("x-cron-secreto");
    if (secreto) {
      const cfg = await leer(sql, "integraciones", "cron_mensajes");
      if (!cfg?.secreto || cfg.secreto !== secreto || cuerpo.accion !== "cron") return respuesta({ error: "No autorizado" }, 401);
      return respuesta(await ajustarHuecos(sql, "cron"));
    }
    const auth = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: quien, error } = await auth.auth.getUser(jwt);
    if (error || !quien?.user) return respuesta({ error: "Sesión no válida" }, 401);
    const [m] = await sql`select rol from bnb.miembros where user_id = ${quien.user.id} and activo`;
    if (!m) return respuesta({ error: "No eres miembro de Propertia" }, 403);
    if (cuerpo.accion !== "revisar") return respuesta({ error: "Acción no válida" }, 400);
    if (m.rol !== "admin") return respuesta({ error: "Solo un admin puede ajustar las noches sueltas" }, 403);
    return respuesta(await ajustarHuecos(sql, "manual"));
  } catch (e) {
    return respuesta({ error: e instanceof Error ? e.message : String(e) }, 500);
  } finally {
    await sql.end({ timeout: 2 });
  }
});
