import { useState, type FormEvent } from "react";
import { supabase, mensajeError } from "../lib/supabase";
import { Aviso, Campo } from "../components/ui";

export default function Login() {
  const [email, setEmail] = useState("");
  const [clave, setClave] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nota, setNota] = useState<string | null>(null);

  async function entrar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    setNota(null);
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password: clave });
    if (err) setError(err.message === "Invalid login credentials" ? "Correo o contraseña incorrectos." : mensajeError(err));
    setEnviando(false);
  }

  async function recuperar() {
    setError(null);
    setNota(null);
    if (!email.trim()) {
      setError("Escribe tu correo para enviarte el enlace.");
      return;
    }
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: window.location.origin,
    });
    if (err) setError(mensajeError(err));
    else setNota("Te enviamos un enlace para crear una contraseña nueva.");
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden bg-puerta lg:block">
        {/* Fachadas de la calle: una franja por casa */}
        <div className="absolute inset-x-0 bottom-0 flex h-2/3 items-end gap-1.5 px-10">
          {["#d9952b", "#b8326e", "#2f6fa3", "#3f9a83", "#d4644a", "#7a5aa6", "#c9b037", "#2e8a9b", "#a5492d", "#5d8a3a"].map((c, i) => (
            <div
              key={c}
              className="flex-1 rounded-t-[999px]"
              style={{ background: c, height: `${58 + ((i * 37) % 30)}%`, opacity: 0.92 }}
            />
          ))}
        </div>
        <div className="relative px-12 pt-14">
          <p className="font-display text-5xl font-bold leading-[1.05] text-white">
            Diez casas,
            <br />
            una sola caja.
          </p>
          <p className="mt-4 max-w-sm text-white/75">
            Reservas, ingresos, gastos y estados financieros de BNB Rentals en un solo lugar.
          </p>
        </div>
      </div>

      <div className="flex items-center justify-center px-6 py-12">
        <form onSubmit={entrar} className="w-full max-w-sm space-y-4">
          <div className="mb-8">
            <h1 className="font-display text-3xl font-bold">Entrar a BNB Admin</h1>
            <p className="mt-1 text-sm text-gris">Usa el correo y la contraseña de tu usuario.</p>
          </div>
          {error && <Aviso tipo="error">{error}</Aviso>}
          {nota && <Aviso tipo="ok">{nota}</Aviso>}
          <Campo etiqueta="Correo">
            <input
              className="campo"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Campo>
          <Campo etiqueta="Contraseña">
            <input
              className="campo"
              type="password"
              autoComplete="current-password"
              required
              value={clave}
              onChange={(e) => setClave(e.target.value)}
            />
          </Campo>
          <button className="btn btn-primario w-full justify-center py-2.5" disabled={enviando}>
            {enviando ? "Entrando…" : "Entrar"}
          </button>
          <button type="button" onClick={recuperar} className="w-full text-center text-sm text-gris hover:text-tinta">
            Olvidé mi contraseña
          </button>
        </form>
      </div>
    </div>
  );
}
