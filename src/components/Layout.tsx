import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { useSesion } from "../lib/sesion";
import { useInstalar } from "../lib/instalar";

// Primero la operación, en el orden de Hospitable; después la contabilidad
const NAV = [
  { a: "/", texto: "Tablero", icono: "M3 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H8v6H4a1 1 0 0 1-1-1z" },
  { a: "/inbox", texto: "Inbox", icono: "M4 5h14v10H9l-4 3v-3H4z" },
  { a: "/calendario", texto: "Calendarios", icono: "M4 6h14v13H4zM4 10h14M8 3v4M14 3v4M7 14h2M11 14h2M15 14h0" },
  { a: "/experiencia", texto: "Experiencia del huésped", icono: "M11 18s-6-3.6-6-8a3.5 3.5 0 0 1 6-2.4A3.5 3.5 0 0 1 17 10c0 4.4-6 8-6 8z" },
  { a: "/metricas", texto: "Métricas", icono: "M4 18l5-6 4 3 5-8" },
  { a: "/movimientos", texto: "Ingresos y gastos", icono: "M5 8h12l-3-3M17 14H5l3 3" },
  { a: "/administracion", texto: "Administración", icono: "M4 6h14v13H4zM4 10h14M8 3v4M14 3v4M8 14h6" },
  { a: "/caja", texto: "Caja", icono: "M3 7h16v11H3zM3 11h16M7 15h3" },
  { a: "/reportes", texto: "Estados financieros", icono: "M5 19V9M11 19V4M17 19v-7" },
  { a: "/configuracion", texto: "Configuración", icono: "M11 7a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM11 2v3M11 17v3M2 11h3M17 11h3" },
];

const ROL: Record<string, string> = { admin: "Administrador", contador: "Contador", operador: "Operador" };

function Icono({ d }: { d: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 22 22" aria-hidden="true" className="shrink-0">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function Layout() {
  const { miembro, sesion, salir } = useSesion();
  const [abierto, setAbierto] = useState(false);
  const { disponible: puedeInstalar, instalar } = useInstalar();

  const enlaces = (
    <nav className="flex flex-col gap-0.5" aria-label="Principal">
      {NAV.map((n) => (
        <NavLink
          key={n.a}
          to={n.a}
          end={n.a === "/"}
          onClick={() => setAbierto(false)}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-md px-3 py-2 text-[0.925rem] ${
              isActive ? "bg-white/12 font-semibold text-white" : "text-white/75 hover:bg-white/8 hover:text-white"
            }`
          }
        >
          <Icono d={n.icono} />
          {n.texto}
        </NavLink>
      ))}
    </nav>
  );

  const pie = (
    <div className="border-t border-white/15 pt-4 text-sm text-white/80">
      {puedeInstalar && (
        <button
          onClick={instalar}
          className="mb-4 flex w-full items-center gap-3 rounded-md bg-white/10 px-3 py-2 text-left font-medium text-white hover:bg-white/15"
        >
          <svg width="20" height="20" viewBox="0 0 22 22" aria-hidden="true" className="shrink-0">
            <path d="M11 3v10M7 9l4 4 4-4M4 15v3h14v-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Instalar Propertia en este equipo
        </button>
      )}
      <p className="font-medium text-white">{miembro?.nombre}</p>
      <p className="text-white/60">{ROL[miembro?.rol ?? ""] ?? ""}</p>
      <p className="truncate text-white/60" title={sesion?.user.email ?? ""}>{sesion?.user.email}</p>
      <button onClick={salir} className="mt-3 text-white/80 underline-offset-2 hover:text-white hover:underline">
        Cerrar sesión
      </button>
    </div>
  );

  const marca = (
    <div className="flex items-center gap-2.5">
      <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="7" fill="#ffffff" fillOpacity="0.1" />
        <path d="M9 25V13a7 7 0 0 1 14 0v12" fill="none" stroke="#E3A72F" strokeWidth="2.6" />
        <path d="M16 25v-8" stroke="#E3A72F" strokeWidth="1.8" />
      </svg>
      <div className="leading-tight">
        <p className="font-display text-lg font-bold text-white">Propertia</p>
        <p className="text-xs text-white/60">Cartagena de Indias</p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:flex">
      {/* Barra lateral en escritorio */}
      <aside className="hidden w-64 shrink-0 flex-col justify-between bg-puerta px-4 py-5 lg:sticky lg:top-0 lg:flex lg:h-screen">
        <div className="flex flex-col gap-7">
          {marca}
          {enlaces}
        </div>
        {pie}
      </aside>

      {/* Barra superior en móvil */}
      <div className="sticky top-0 z-30 flex items-center justify-between bg-puerta px-4 py-3 lg:hidden">
        {marca}
        <button
          onClick={() => setAbierto((v) => !v)}
          className="rounded-md p-2 text-white"
          aria-expanded={abierto}
          aria-label="Abrir menú"
        >
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
            <path d="M3 6h16M3 11h16M3 16h16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {abierto && (
        <div className="fixed inset-x-0 top-[60px] z-20 flex flex-col gap-6 bg-puerta px-4 pb-6 pt-2 lg:hidden">
          {enlaces}
          {pie}
        </div>
      )}

      <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
        <Outlet />
      </main>
    </div>
  );
}
