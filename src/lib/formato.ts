const cop = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
});

export function pesos(valor: number | string | null | undefined): string {
  const n = Number(valor ?? 0);
  return cop.format(Number.isFinite(n) ? n : 0);
}

const formatosMoneda = new Map<string, Intl.NumberFormat>();

// Monto en su moneda: pesos sin decimales, otras monedas con dos (US$ 502,55)
export function dinero(valor: number | string | null | undefined, moneda: string | null | undefined = "COP"): string {
  const m = (moneda || "COP").toUpperCase();
  if (m === "COP") return pesos(valor);
  if (!formatosMoneda.has(m)) {
    try {
      formatosMoneda.set(m, new Intl.NumberFormat("es-CO", { style: "currency", currency: m, minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    } catch {
      return `${m} ${Number(valor ?? 0).toFixed(2)}`;
    }
  }
  const n = Number(valor ?? 0);
  return formatosMoneda.get(m)!.format(Number.isFinite(n) ? n : 0);
}

// TRM con dos decimales: 3.523,12
export function tasa(valor: number | string | null | undefined): string {
  return new Intl.NumberFormat("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(valor ?? 0));
}

// Fecha local en formato ISO (YYYY-MM-DD), sin saltos por zona horaria
export function hoyISO(): string {
  const d = new Date();
  return isoLocal(d);
}

export function isoLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dia}`;
}

export function deISO(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function sumarDias(iso: string, dias: number): string {
  const d = deISO(iso);
  d.setDate(d.getDate() + dias);
  return isoLocal(d);
}

export function inicioMes(iso: string): string {
  return iso.slice(0, 7) + "-01";
}

export function finMes(iso: string): string {
  const d = deISO(inicioMes(iso));
  d.setMonth(d.getMonth() + 1);
  d.setDate(0);
  return isoLocal(d);
}

export function sumarMeses(iso: string, meses: number): string {
  const d = deISO(inicioMes(iso));
  d.setMonth(d.getMonth() + meses);
  return isoLocal(d);
}

// Mismo día del mes, n meses después; si el mes es más corto, el último día
export function mismoDiaMeses(iso: string, n: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const ultimo = new Date(y, m - 1 + n + 1, 0).getDate();
  return isoLocal(new Date(y, m - 1 + n, Math.min(d, ultimo)));
}

const fechaCorta = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short" });
const fechaLarga = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short", year: "numeric" });
const mesAnio = new Intl.DateTimeFormat("es-CO", { month: "long", year: "numeric" });

export function fecha(iso: string | null | undefined, conAnio = false): string {
  if (!iso) return "";
  return (conAnio ? fechaLarga : fechaCorta).format(deISO(iso));
}

export function nombreMes(iso: string): string {
  const t = mesAnio.format(deISO(inicioMes(iso)));
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function fechaHora(ts: string | null | undefined): string {
  if (!ts) return "";
  return new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeStyle: "short" }).format(new Date(ts));
}

// Descarga filas como CSV (separador ; para que Excel en español lo abra bien)
export function descargarCSV(nombre: string, filas: Record<string, unknown>[]) {
  if (filas.length === 0) return;
  const columnas = Object.keys(filas[0]);
  const escapar = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const texto = [columnas.join(";"), ...filas.map((f) => columnas.map((c) => escapar(f[c])).join(";"))].join("\n");
  const blob = new Blob(["﻿" + texto], { type: "text/csv;charset=utf-8" });
  const enlace = document.createElement("a");
  enlace.href = URL.createObjectURL(blob);
  enlace.download = nombre;
  enlace.click();
  URL.revokeObjectURL(enlace.href);
}

// Color de fachada para cada casa: se asigna por orden y se mantiene estable
export const FACHADAS = [
  "#d9952b", // ocre
  "#b8326e", // buganvilla
  "#2f6fa3", // añil
  "#3f9a83", // menta colonial
  "#d4644a", // coral
  "#7a5aa6", // lila
  "#c9b037", // amarillo patio
  "#2e8a9b", // turquesa
  "#a5492d", // ladrillo
  "#5d8a3a", // verde balcón
];

export function colorFachada(indice: number): string {
  return FACHADAS[((indice % FACHADAS.length) + FACHADAS.length) % FACHADAS.length];
}

export const NOMBRE_CANAL: Record<string, string> = {
  airbnb: "Airbnb",
  booking: "Booking.com",
  expedia: "Expedia",
  vrbo: "Vrbo",
  directo: "Directa",
  manual: "Manual",
};

export function nombreCanal(canal: string): string {
  return NOMBRE_CANAL[canal] ?? canal;
}

export const NOMBRE_ESTADO: Record<string, string> = {
  confirmada: "Confirmada",
  nueva: "Nueva",
  solicitud: "Solicitud",
  consulta: "Consulta",
  cancelada: "Cancelada",
  bloqueo: "Bloqueo",
};
