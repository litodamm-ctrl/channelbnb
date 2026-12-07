import { useEffect, useState, type FormEvent } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { ProveedorSesion, useSesion } from "./lib/sesion";
import { supabase, mensajeError } from "./lib/supabase";
import { Aviso, Campo, ProveedorToast } from "./components/ui";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Tablero from "./pages/Tablero";
import Movimientos from "./pages/Movimientos";
import Caja from "./pages/Caja";
import Reportes from "./pages/Reportes";
import Configuracion from "./pages/Configuracion";
import Administracion from "./pages/Administracion";
import Inbox from "./pages/Inbox";
import Experiencia from "./pages/Experiencia";
import Calendario from "./pages/Calendario";
import CalendarioCasa from "./pages/CalendarioCasa";
import Metricas from "./pages/Metricas";

function NuevaClave({ onListo }: { onListo: () => void }) {
  const [clave, setClave] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (clave.length < 8) {
      setError("Usa al menos 8 caracteres.");
      return;
    }
    const { error: err } = await supabase.auth.updateUser({ password: clave });
    if (err) setError(mensajeError(err));
    else onListo();
  }
  return (
    <div className="flex min-h-screen items-center justify-center px-6">
      <form onSubmit={guardar} className="w-full max-w-sm space-y-4">
        <h1 className="font-display text-2xl font-bold">Crea tu contraseña nueva</h1>
        {error && <Aviso tipo="error">{error}</Aviso>}
        <Campo etiqueta="Contraseña nueva" ayuda="Mínimo 8 caracteres.">
          <input className="campo" type="password" autoComplete="new-password" value={clave} onChange={(e) => setClave(e.target.value)} />
        </Campo>
        <button className="btn btn-primario w-full justify-center">Guardar contraseña</button>
      </form>
    </div>
  );
}

// Enlace de activación: /activar?token=... (lo genera la función bnb-usuarios)
function Activar() {
  const [estado, setEstado] = useState<"verificando" | "clave" | "error">("verificando");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) {
      setEstado("error");
      setError("El enlace está incompleto.");
      return;
    }
    supabase.auth.verifyOtp({ token_hash: token, type: "recovery" }).then(({ error: err }) => {
      if (err) {
        setEstado("error");
        setError("El enlace venció o ya se usó. Pídele a un administrador uno nuevo.");
      } else {
        setEstado("clave");
      }
    });
  }, []);

  if (estado === "clave") return <NuevaClave onListo={() => window.location.replace("/")} />;
  return (
    <div className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-sm space-y-4">
        <h1 className="font-display text-2xl font-bold">Activar tu cuenta</h1>
        {estado === "verificando" ? <p className="text-sm text-gris">Verificando el enlace…</p> : <Aviso tipo="error">{error}</Aviso>}
        {estado === "error" && (
          <a className="btn btn-secundario" href="/">
            Ir a la entrada
          </a>
        )}
      </div>
    </div>
  );
}

function Puerta() {
  const { sesion, miembro, cargando, error, salir } = useSesion();
  const [recuperando, setRecuperando] = useState(false);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((evento) => {
      if (evento === "PASSWORD_RECOVERY") setRecuperando(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (window.location.pathname === "/activar") return <Activar />;
  if (recuperando) return <NuevaClave onListo={() => setRecuperando(false)} />;
  if (cargando) {
    return <p className="p-10 text-sm text-gris">Cargando Propertia…</p>;
  }
  if (!sesion) return <Login />;
  if (error || !miembro?.activo) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="max-w-md space-y-4">
          <h1 className="font-display text-2xl font-bold">Tu usuario no tiene acceso todavía</h1>
          {error ? (
            <Aviso tipo="error">{error}</Aviso>
          ) : (
            <p className="text-sm text-gris">
              Entraste como <strong>{sesion.user.email}</strong>, pero ese usuario no está autorizado en Propertia.
              Pídele a un administrador que te agregue.
            </p>
          )}
          <button className="btn btn-secundario" onClick={salir}>
            Cerrar sesión
          </button>
        </div>
      </div>
    );
  }

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Tablero />} />
        <Route path="reservas" element={<Navigate to="/calendario?vista=lista" replace />} />
        <Route path="inbox" element={<Inbox />} />
        <Route path="experiencia" element={<Experiencia />} />
        <Route path="calendario" element={<Calendario />} />
        <Route path="calendario/:id" element={<CalendarioCasa />} />
        <Route path="metricas" element={<Metricas />} />
        <Route path="movimientos" element={<Movimientos />} />
        <Route path="caja" element={<Caja />} />
        <Route path="administracion" element={<Administracion />} />
        <Route path="reportes" element={<Reportes />} />
        <Route path="configuracion" element={<Configuracion />} />
        <Route path="*" element={<Tablero />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ProveedorSesion>
        <ProveedorToast>
          <Puerta />
        </ProveedorToast>
      </ProveedorSesion>
    </BrowserRouter>
  );
}
