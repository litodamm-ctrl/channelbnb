import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string;
const clave = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

if (!url || !clave) {
  throw new Error("Faltan VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY en el archivo .env");
}

// Toda la app trabaja en el esquema "bnb"
export const supabase = createClient(url, clave, {
  db: { schema: "bnb" },
});

// Convierte cualquier error de Supabase en un mensaje para la persona
export function mensajeError(e: unknown): string {
  if (!e) return "Ocurrió un error";
  if (typeof e === "string") return e;
  const err = e as { message?: string; details?: string; hint?: string; code?: string };
  if (err.code === "PGRST106" || /schema must be one of/i.test(err.message ?? "")) {
    return "La base de datos todavía no expone el esquema bnb. Agrégalo en Supabase > Project Settings > Data API > Exposed schemas.";
  }
  return err.message ?? "Ocurrió un error";
}

export function invocarBeds24<T = any>(cuerpo: Record<string, unknown>): Promise<T> {
  return invocar<T>("bnb-beds24-sync", cuerpo);
}

export function invocarHospitable<T = any>(cuerpo: Record<string, unknown>): Promise<T> {
  return invocar<T>("bnb-hospitable-sync", cuerpo);
}

export function invocarMensajes<T = any>(cuerpo: Record<string, unknown>): Promise<T> {
  return invocar<T>("bnb-mensajes", cuerpo);
}

export async function invocar<T = any>(funcion: string, cuerpo: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(funcion, { body: cuerpo });
  if (error) {
    // El cuerpo de la respuesta trae el mensaje real
    const ctx = (error as any).context;
    if (ctx && typeof ctx.json === "function") {
      const detalle = await ctx.json().catch(() => null);
      if (detalle?.error) throw new Error(detalle.error);
    }
    throw error;
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}
