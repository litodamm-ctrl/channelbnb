// Propertia · service worker
// Hace que Chrome pueda instalar la app y que abra aunque la conexión falle un momento.
// Los datos (Supabase, Hospitable) nunca se guardan aquí: siempre se piden a la red.
const VERSION = "propertia-v1";
const PAGINA = "/index.html";

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(VERSION)
      .then((c) => c.addAll([PAGINA, "/favicon.svg", "/iconos/icono-192.png"]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase, fuentes y demás van directo a la red

  // Páginas: primero la red (así cada publicación nueva se ve al instante); sin conexión, la última copia
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((r) => {
          if (r.ok) {
            const copia = r.clone();
            caches.open(VERSION).then((c) => c.put(PAGINA, copia));
          }
          return r;
        })
        .catch(async () => (await caches.match(PAGINA)) ?? new Response(SIN_CONEXION, { headers: { "Content-Type": "text/html; charset=utf-8" } }))
    );
    return;
  }

  // Archivos de la app con nombre versionado (/assets/index-XXXX.js): no cambian nunca, se guardan al usarlos
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/iconos/")) {
    e.respondWith(
      caches.match(req).then(
        (guardado) =>
          guardado ??
          fetch(req).then((r) => {
            if (r.ok) {
              const copia = r.clone();
              caches.open(VERSION).then((c) => c.put(req, copia));
            }
            return r;
          })
      )
    );
  }
});

const SIN_CONEXION = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Propertia</title><body style="font-family:system-ui,sans-serif;background:#f6f8f9;color:#1b2430;display:grid;place-items:center;min-height:100vh;margin:0">
<div style="max-width:22rem;padding:1.5rem;text-align:center"><p style="font-size:1.25rem;font-weight:600;margin:0 0 .5rem">Sin conexión</p>
<p style="margin:0 0 1rem;color:#5b6675">Propertia necesita internet para mostrar reservas y mensajes. Revisa la conexión y vuelve a intentarlo.</p>
<button onclick="location.reload()" style="background:#1d3557;color:#fff;border:0;border-radius:6px;padding:.6rem 1rem;font-size:1rem">Reintentar</button></div></body></html>`;
