// Instalar Propertia como app (Chrome, Edge, Android).
// Chrome avisa con "beforeinstallprompt" cuando la app se puede instalar; se guarda ese aviso
// para mostrar nuestro propio botón. Este módulo se importa al arrancar, antes de React, para no perderlo.
import { useSyncExternalStore } from "react";

interface AvisoInstalar extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let aviso: AvisoInstalar | null = null;
const oyentes = new Set<() => void>();
const avisar = () => oyentes.forEach((f) => f());

const instalada = () =>
  window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    aviso = e as AvisoInstalar;
    avisar();
  });
  window.addEventListener("appinstalled", () => {
    aviso = null;
    avisar();
  });

  // El service worker solo en la versión publicada (en desarrollo estorbaría a Vite)
  if ("serviceWorker" in navigator && import.meta.env.PROD) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
  }
}

export function useInstalar() {
  const disponible = useSyncExternalStore(
    (f) => {
      oyentes.add(f);
      return () => oyentes.delete(f);
    },
    () => aviso !== null && !instalada()
  );
  async function instalar() {
    if (!aviso) return;
    const a = aviso;
    await a.prompt();
    await a.userChoice.catch(() => null);
    aviso = null;
    avisar();
  }
  return { disponible, instalar };
}
