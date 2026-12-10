// Service worker de Barranquilla Previene.
// 1) Notificaciones push con la app cerrada: el servidor solo dice «revisa tus lugares»; aquí se leen los lugares que
//    viven en este celular (IndexedDB), se evalúan con /api/avisos/evaluar y solo se avisa si uno pasó a naranja o rojo.
// 2) Alertas tempranas de zona (preventiva, emergencia, normalizada): el servidor solo las manda a suscripciones con
//    lugares cerca de la zona; al tocarlas se abre el Mapa con la ruta segura al refugio (/mapa?alerta=ID).
// 3) Android exige mostrar las notificaciones desde aquí. No se guarda nada en caché.
const ORDEN = ["verde", "amarillo", "naranja", "rojo"];
const rango = (e) => ORDEN.indexOf(e);

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  // Borra la caché de versiones anteriores (antes la app se guardaba para abrirla sin señal).
  for (const k of await caches.keys()) await caches.delete(k);
  await self.clients.claim();
})()));

// --- IndexedDB (lo escribe la app: lugares y últimos estados) --------------------------------------------------
function abrirKV() {
  return new Promise((ok, mal) => {
    const r = indexedDB.open("previene", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  });
}
async function leerKV(clave) {
  const db = await abrirKV();
  return new Promise((ok, mal) => {
    const r = db.transaction("kv").objectStore("kv").get(clave);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  });
}
async function guardarKV(clave, valor) {
  const db = await abrirKV();
  return new Promise((ok, mal) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(valor, clave);
    tx.oncomplete = () => ok();
    tx.onerror = () => mal(tx.error);
  });
}

// --- Push --------------------------------------------------------------------------------------------------------
const OPCIONES = { icon: "/icono.svg", badge: "/icono.svg" };

async function alRecibirPush(datos) {
  if (datos.tipo === "prueba") {
    return self.registration.showNotification("Barranquilla Previene · prueba",
      { ...OPCIONES, tag: "prueba", body: "Las notificaciones con la app cerrada funcionan. Esto es solo una prueba." });
  }
  if (datos.tipo === "alerta_zona") {
    return self.registration.showNotification(datos.titulo || "Alerta Barranquilla Previene", {
      ...OPCIONES, tag: `alerta-${datos.id}`, body: datos.texto || "", requireInteraction: datos.nivel === 2,
      data: { url: datos.nivel === 3 ? "/" : `/mapa?alerta=${datos.id}`, id: datos.id },
    });
  }
  const sim = datos.simulacion ? "[SIMULACIÓN] " : "";
  let lugares = [];
  let ultimos = {};
  try {
    lugares = (await leerKV("lugares")) || [];
    ultimos = (await leerKV("ultimos")) || {};
  } catch { /* sin IndexedDB */ }
  if (!lugares.length) return;
  try {
    const r = await fetch("/api/avisos/evaluar", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lugares }),
    });
    if (!r.ok) throw new Error(String(r.status));
    const ev = await r.json();
    const avisos = [];
    for (const a of ev.avisos) {
      const antes = ultimos[a.id];
      if (rango(a.estado) >= 2 && rango(a.estado) > rango(antes || "verde")) avisos.push(a);
      if (a.id) ultimos[a.id] = a.estado;
    }
    await guardarKV("ultimos", ultimos);
    for (const a of avisos) {
      await self.registration.showNotification(`${sim}${a.color} — ${a.titulo} | ${a.nombre}`,
        { ...OPCIONES, tag: `aviso-${a.id}`, body: `${a.motivo} ${a.accion}` });
    }
  } catch {
    // Sin poder evaluar (sin señal, servidor caído): se avisa de forma general para que la persona abra la app.
    await self.registration.showNotification(`${sim}Lluvia fuerte prevista cerca de tus lugares`,
      { ...OPCIONES, tag: "revisar", body: "Abre Barranquilla Previene para ver el aviso de cada lugar." });
  }
}

self.addEventListener("push", (e) => {
  let datos = {};
  try {
    datos = e.data ? e.data.json() : {};
  } catch { /* carga vacía */ }
  e.waitUntil(alRecibirPush(datos));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const datos = e.notification.data || {};
  const destino = datos.url || "/";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ventanas) => {
      const ciudadana = (v) => !/^\/(alcaldia|campo)/.test(new URL(v.url).pathname);
      const abierta = ventanas.find(ciudadana);
      if (abierta && datos.id) {
        abierta.postMessage({ tipo: "abrir_alerta", id: datos.id });  // la app abierta traza la ruta sin recargar
        return abierta.focus();
      }
      return abierta ? abierta.focus() : self.clients.openWindow(destino);
    }),
  );
});
