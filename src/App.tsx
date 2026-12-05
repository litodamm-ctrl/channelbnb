import { useEffect, useState, type FormEvent } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { ProveedorSesion, useSesion } from "./lib/sesion";
import { supabase, mensajeError } from "./lib/supabase";
import { Aviso, Campo, ProveedorToast } from "./components/ui";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Tablero from "./pages/Tablero";
import Reservas from "./pages/Reservas";
import Movimientos from "./pages/Movimientos";
import Caja from "./pages/Caja";
import Reportes from "./pages/Reportes";
import Configuracion from "./pages/Configuracion";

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
        <Campo etiqueta="Contraseña nueva">
          <input className="campo" type="password" autoComplete="new-password" value={clave} onChange={(e) => setClave(e.target.value)} />
        </Campo>
        <button className="btn btn-primario w-full justify-center">Guardar contraseña</button>
      </form>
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

  if (recuperando) return <NuevaClave onListo={() => setRecuperando(false)} />;
  if (cargando) {
    return <p className="p-10 text-sm text-gris">Cargando BNB Admin…</p>;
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
              Entraste como <strong>{sesion.user.email}</strong>, pero ese usuario no está autorizado en BNB Admin.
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
        <Route path="reservas" element={<Reservas />} />
        <Route path="movimientos" element={<Movimientos />} />
        <Route path="caja" element={<Caja />} />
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
