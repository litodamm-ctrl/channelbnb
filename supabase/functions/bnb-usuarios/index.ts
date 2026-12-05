// BNB Admin · Usuarios
//
// Crea la cuenta (si no existe), la autoriza en bnb.miembros y devuelve un enlace de activación
// de un solo uso para que la persona cree su propia contraseña. No envía correos: el enlace se
// comparte por WhatsApp o como se prefiera.
//
// Acciones (POST JSON):
//   { "accion": "invitar", "email", "nombre", "rol", "origen" }     -> requiere el JWT de un admin de BNB
//   { "accion": "inicial", "secreto", "email", "nombre", "origen" } -> crea el primer admin; solo funciona
//        si no hay ningún admin activo y el secreto coincide con bnb.integraciones 'bootstrap_secreto'.
//
// Usa conexión directa a Postgres (SUPABASE_DB_URL), así que no depende de que el esquema bnb
// esté expuesto en la API.

import { createClient } from "npm:@supabase/supabase-js@2";
import postgres from "npm:postgres@3";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respuesta(cuerpo: unknown, status = 200) {
  return new Response(JSON.stringify(cuerpo), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

const ROLES = ["admin", "contador", "operador"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return respuesta({ error: "Usa POST" }, 405);

  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1 });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const cuerpo = await req.json().catch(() => ({}));
    const email = String(cuerpo.email ?? "").trim().toLowerCase();
    const nombre = String(cuerpo.nombre ?? "").trim();
    const origen = String(cuerpo.origen ?? "").replace(/\/+$/, "");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return respuesta({ error: "Escribe un correo válido" }, 400);
    if (!nombre) return respuesta({ error: "Escribe el nombre" }, 400);
    if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origen) && !/^http:\/\/localhost(:\d+)?$/.test(origen)) {
      return respuesta({ error: "Origen de la app no válido" }, 400);
    }

    let rol: string;
    if (cuerpo.accion === "invitar") {
      const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data: quien, error } = await admin.auth.getUser(jwt);
      if (error || !quien?.user) return respuesta({ error: "Sesión no válida" }, 401);
      const [m] = await sql`select rol from bnb.miembros where user_id = ${quien.user.id} and activo`;
      if (m?.rol !== "admin") return respuesta({ error: "Solo un administrador puede invitar usuarios" }, 403);
      rol = String(cuerpo.rol ?? "operador");
      if (!ROLES.includes(rol)) return respuesta({ error: "Rol no válido" }, 400);
    } else if (cuerpo.accion === "inicial") {
      const [hayAdmin] = await sql`select 1 from bnb.miembros where rol = 'admin' and activo limit 1`;
      if (hayAdmin) return respuesta({ error: "Ya existe un administrador" }, 403);
      const [s] = await sql`select valor->>'secreto' as secreto from bnb.integraciones where clave = 'bootstrap_secreto'`;
      if (!s?.secreto || s.secreto !== cuerpo.secreto) return respuesta({ error: "Secreto no válido" }, 403);
      rol = "admin";
    } else {
      return respuesta({ error: "Acción no válida" }, 400);
    }

    // Busca la cuenta o la crea, con el correo ya confirmado
    const [existente] = await sql`select id from auth.users where lower(email) = ${email}`;
    let userId: string = existente?.id;
    if (!userId) {
      const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
      if (error || !data.user) throw new Error(`No pude crear la cuenta: ${error?.message}`);
      userId = data.user.id;
    }

    await sql`
      insert into bnb.miembros (user_id, nombre, rol)
      values (${userId}, ${nombre}, ${rol})
      on conflict (user_id) do update set nombre = excluded.nombre, rol = excluded.rol, activo = true`;

    // Enlace de un solo uso para crear la contraseña
    const { data: enlace, error: errEnlace } = await admin.auth.admin.generateLink({ type: "recovery", email });
    if (errEnlace || !enlace?.properties?.hashed_token) {
      throw new Error(`No pude generar el enlace: ${errEnlace?.message}`);
    }

    if (cuerpo.accion === "inicial") {
      await sql`delete from bnb.integraciones where clave = 'bootstrap_secreto'`;
    }

    return respuesta({
      email,
      rol,
      enlace: `${origen}/activar?token=${encodeURIComponent(enlace.properties.hashed_token)}`,
    });
  } catch (e) {
    return respuesta({ error: e instanceof Error ? e.message : String(e) }, 500);
  } finally {
    await sql.end({ timeout: 2 });
  }
});
