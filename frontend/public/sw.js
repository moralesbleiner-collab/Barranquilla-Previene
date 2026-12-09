// Service worker mínimo: permite mostrar notificaciones (Android exige mostrarlas desde aquí).
// Avisos con la app cerrada necesitan Web Push con un servidor publicado en HTTPS: pendiente.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ventanas) => {
      const abierta = ventanas.find((v) => new URL(v.url).pathname === "/");
      return abierta ? abierta.focus() : self.clients.openWindow("/");
    }),
  );
});
