import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { pesos } from "../lib/formato";

export function EncabezadoPagina({
  titulo,
  descripcion,
  acciones,
}: {
  titulo: string;
  descripcion?: ReactNode;
  acciones?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-3xl font-bold tracking-tight text-tinta">{titulo}</h1>
        {descripcion && <p className="mt-1 max-w-2xl text-sm text-gris">{descripcion}</p>}
      </div>
      {acciones && <div className="flex flex-wrap gap-2">{acciones}</div>}
    </header>
  );
}

export function Seccion({
  titulo,
  acciones,
  children,
  className = "",
}: {
  titulo?: ReactNode;
  acciones?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-lg border border-linea bg-white ${className}`}>
      {(titulo || acciones) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-linea px-4 py-3">
          {titulo && <h2 className="font-display text-lg font-semibold">{titulo}</h2>}
          {acciones}
        </div>
      )}
      {children}
    </section>
  );
}

export function Campo({
  etiqueta,
  ayuda,
  children,
  className = "",
}: {
  etiqueta: string;
  ayuda?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block text-sm ${className}`}>
      <span className="mb-1 block font-medium text-tinta">{etiqueta}</span>
      {children}
      {ayuda && <span className="mt-1 block text-xs text-gris">{ayuda}</span>}
    </label>
  );
}

export function Aviso({
  tipo = "info",
  children,
}: {
  tipo?: "info" | "error" | "ok" | "alerta";
  children: ReactNode;
}) {
  const estilos = {
    info: "border-[#c9d6e6] bg-[#eef3f9] text-puerta",
    error: "border-[#e9c3c3] bg-[#fbefef] text-salida",
    ok: "border-[#bfe0d1] bg-[#edf7f2] text-entrada",
    alerta: "border-[#f0d9a8] bg-[#fdf6e7] text-[#7a5410]",
  }[tipo];
  return (
    <div role={tipo === "error" ? "alert" : "status"} className={`rounded-md border px-3 py-2 text-sm ${estilos}`}>
      {children}
    </div>
  );
}

export function Cargando({ texto = "Cargando…" }: { texto?: string }) {
  return <p className="px-4 py-6 text-sm text-gris">{texto}</p>;
}

export function Vacio({ children }: { children: ReactNode }) {
  return <div className="px-4 py-8 text-center text-sm text-gris">{children}</div>;
}

// Monto con signo y color: positivo entra, negativo sale
export function Monto({ valor, signo = false, fuerte = false }: { valor: number; signo?: boolean; fuerte?: boolean }) {
  const n = Number(valor);
  const color = !signo || n === 0 ? "" : n > 0 ? "text-entrada" : "text-salida";
  const texto = signo && n > 0 ? "+" + pesos(n) : pesos(n);
  return <span className={`num ${color} ${fuerte ? "font-semibold" : ""}`}>{texto}</span>;
}

export function Pestanas<T extends string>({
  opciones,
  valor,
  onCambio,
}: {
  opciones: { valor: T; etiqueta: string }[];
  valor: T;
  onCambio: (v: T) => void;
}) {
  return (
    <div role="tablist" className="mb-5 flex flex-wrap gap-1 border-b border-linea">
      {opciones.map((o) => (
        <button
          key={o.valor}
          role="tab"
          aria-selected={valor === o.valor}
          onClick={() => onCambio(o.valor)}
          className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
            valor === o.valor ? "border-puerta text-puerta" : "border-transparent text-gris hover:text-tinta"
          }`}
        >
          {o.etiqueta}
        </button>
      ))}
    </div>
  );
}

export function Modal({
  titulo,
  abierto,
  onCerrar,
  children,
  ancho = "max-w-lg",
}: {
  titulo: string;
  abierto: boolean;
  onCerrar: () => void;
  children: ReactNode;
  ancho?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (abierto && !d.open) d.showModal();
    if (!abierto && d.open) d.close();
  }, [abierto]);
  return (
    <dialog
      ref={ref}
      onClose={onCerrar}
      className={`m-auto w-[calc(100%-2rem)] ${ancho} rounded-lg border border-linea bg-white p-0 text-tinta shadow-xl backdrop:bg-[#1b2430]/40`}
    >
      {abierto && (
        <div>
          <div className="flex items-center justify-between border-b border-linea px-5 py-3">
            <h2 className="font-display text-lg font-semibold">{titulo}</h2>
            <button onClick={onCerrar} className="rounded p-1 text-gris hover:text-tinta" aria-label="Cerrar">
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                <path d="M4 4l10 10M14 4L4 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <div className="max-h-[75vh] overflow-y-auto px-5 py-4">{children}</div>
        </div>
      )}
    </dialog>
  );
}

// Avisos breves después de una acción
type Toast = { id: number; texto: string; tipo: "ok" | "error" };
const ContextoToast = createContext<(texto: string, tipo?: "ok" | "error") => void>(() => {});

export function ProveedorToast({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const avisar = useCallback((texto: string, tipo: "ok" | "error" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, texto, tipo }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tipo === "error" ? 7000 : 3500);
  }, []);
  return (
    <ContextoToast.Provider value={avisar}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-md px-4 py-3 text-sm text-white shadow-lg ${
              t.tipo === "ok" ? "bg-puerta" : "bg-salida"
            }`}
          >
            {t.texto}
          </div>
        ))}
      </div>
    </ContextoToast.Provider>
  );
}

export function useAvisar() {
  return useContext(ContextoToast);
}

// Selector de mes: anterior / siguiente
export function SelectorMes({ mes, onCambio, etiqueta }: { mes: string; onCambio: (m: string) => void; etiqueta: string }) {
  return (
    <div className="flex items-center gap-1">
      <button className="btn btn-secundario px-2.5" onClick={() => onCambio(sumarMesesLocal(mes, -1))} aria-label="Mes anterior">
        <Flecha dir="izq" />
      </button>
      <span className="min-w-36 text-center font-display text-lg font-semibold">{etiqueta}</span>
      <button className="btn btn-secundario px-2.5" onClick={() => onCambio(sumarMesesLocal(mes, 1))} aria-label="Mes siguiente">
        <Flecha dir="der" />
      </button>
    </div>
  );
}

function sumarMesesLocal(iso: string, n: number) {
  const [y, m] = iso.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

function Flecha({ dir }: { dir: "izq" | "der" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d={dir === "izq" ? "M10 3L5 8l5 5" : "M6 3l5 5-5 5"}
        stroke="currentColor"
        strokeWidth="1.8"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// Selector de cuenta del plan de cuentas, filtrado por clases
export function opcionesCuenta(cuentas: { id: string; codigo: string; nombre: string; clase: number; acepta_movimientos: boolean; activa: boolean }[], clases: number[]) {
  return cuentas
    .filter((c) => c.acepta_movimientos && c.activa && clases.includes(c.clase))
    .map((c) => (
      <option key={c.id} value={c.id}>
        {c.codigo} {c.nombre}
      </option>
    ));
}
