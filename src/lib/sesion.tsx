import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { mensajeError, supabase } from "./supabase";
import type { CentroCosto, Cuenta, CuentaDinero, Miembro, Propiedad, Rol, Tercero } from "./tipos";

interface Catalogos {
  cuentas: Cuenta[];
  centros: CentroCosto[];
  propiedades: Propiedad[];
  cuentasDinero: CuentaDinero[];
  terceros: Tercero[];
  inicioContabilidad: string; // llegada desde la cual se contabilizan reservas
}

interface ContextoSesion {
  sesion: Session | null;
  miembro: Miembro | null;
  cargando: boolean;
  error: string | null;
  catalogos: Catalogos;
  recargarCatalogos: () => Promise<void>;
  puede: (...roles: Rol[]) => boolean;
  salir: () => Promise<void>;
}

const vacios: Catalogos = { cuentas: [], centros: [], propiedades: [], cuentasDinero: [], terceros: [], inicioContabilidad: "1900-01-01" };

const Contexto = createContext<ContextoSesion | null>(null);

export function ProveedorSesion({ children }: { children: ReactNode }) {
  const [sesion, setSesion] = useState<Session | null>(null);
  const [miembro, setMiembro] = useState<Miembro | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [catalogos, setCatalogos] = useState<Catalogos>(vacios);

  const recargarCatalogos = useCallback(async () => {
    const [cuentas, centros, propiedades, cuentasDinero, terceros, parametros] = await Promise.all([
      supabase.from("cuentas").select("*").order("codigo"),
      supabase.from("centros_costo").select("*").order("tipo").order("nombre"),
      supabase.from("propiedades").select("*").order("nombre"),
      supabase.from("cuentas_dinero").select("*").order("tipo").order("nombre"),
      supabase.from("terceros").select("*").order("nombre"),
      supabase.from("parametros").select("clave, valor"),
    ]);
    const fallo = [cuentas, centros, propiedades, cuentasDinero, terceros, parametros].find((r) => r.error);
    if (fallo?.error) throw fallo.error;
    setCatalogos({
      cuentas: cuentas.data as Cuenta[],
      centros: centros.data as CentroCosto[],
      propiedades: propiedades.data as Propiedad[],
      cuentasDinero: cuentasDinero.data as CuentaDinero[],
      terceros: terceros.data as Tercero[],
      inicioContabilidad:
        String((parametros.data as { clave: string; valor: unknown }[]).find((p) => p.clave === "inicio_contabilidad")?.valor ?? "") ||
        "1900-01-01",
    });
  }, []);

  // Usuario que ya está cargado: Supabase vuelve a avisar SIGNED_IN cada vez que la pestaña recupera el foco,
  // y recargar en ese momento desmontaba toda la app (se cerraban los formularios y se perdía lo escrito).
  const usuarioCargado = useRef<string | null>(null);

  const cargarMiembro = useCallback(
    async (s: Session | null) => {
      setError(null);
      if (!s) {
        usuarioCargado.current = null;
        setMiembro(null);
        setCatalogos(vacios);
        setCargando(false);
        return;
      }
      if (usuarioCargado.current === s.user.id) return;
      usuarioCargado.current = s.user.id;
      setCargando(true);
      try {
        const { data, error: e } = await supabase
          .from("miembros")
          .select("*")
          .eq("user_id", s.user.id)
          .maybeSingle();
        if (e) throw e;
        setMiembro((data as Miembro) ?? null);
        if (data?.activo) await recargarCatalogos();
      } catch (e) {
        usuarioCargado.current = null;
        setError(mensajeError(e));
        setMiembro(null);
      } finally {
        setCargando(false);
      }
    },
    [recargarCatalogos]
  );

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSesion(data.session);
      cargarMiembro(data.session);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((evento, s) => {
      setSesion(s);
      if (evento === "SIGNED_IN" || evento === "SIGNED_OUT") cargarMiembro(s);
    });
    return () => sub.subscription.unsubscribe();
  }, [cargarMiembro]);

  const valor = useMemo<ContextoSesion>(
    () => ({
      sesion,
      miembro,
      cargando,
      error,
      catalogos,
      recargarCatalogos,
      puede: (...roles) => Boolean(miembro?.activo && roles.includes(miembro.rol)),
      salir: async () => {
        await supabase.auth.signOut();
      },
    }),
    [sesion, miembro, cargando, error, catalogos, recargarCatalogos]
  );

  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useSesion() {
  const c = useContext(Contexto);
  if (!c) throw new Error("useSesion fuera del proveedor");
  return c;
}

// Consulta simple con estado de carga y error
export function useConsulta<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [datos, setDatos] = useState<T | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let vivo = true;
    setCargando(true);
    setError(null);
    fn()
      .then((d) => vivo && setDatos(d))
      .catch((e) => vivo && setError(mensajeError(e)))
      .finally(() => vivo && setCargando(false));
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);

  return { datos, cargando, error, recargar: () => setVersion((v) => v + 1) };
}

// Lanza el error de una respuesta de Supabase o devuelve sus datos
export function datosDe<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}
