/** Márgenes (px) que tapan los paneles flotantes sobre un mapa: panel lateral, barra y controles de arriba, leyenda abajo.
 *  Solo cuentan los elementos con posición absoluta o fija que se superponen al mapa (en celular van en flujo).
 *  Lo usan los dos motores (Leaflet y Mapbox) para centrar lo elegido en el espacio libre. */
export function areaTapadaDe(contenedor: HTMLElement) {
  const caja = contenedor.getBoundingClientRect();
  const r = { izq: 0, der: 0, arr: 0, aba: 0 };
  const flotante = (el: Element) => {
    const pos = getComputedStyle(el).position;
    if (pos !== "absolute" && pos !== "fixed") return null;
    const b = el.getBoundingClientRect();
    const cruza = b.width > 0 && b.height > 0 && b.right > caja.left && b.left < caja.right && b.bottom > caja.top && b.top < caja.bottom;
    return cruza ? b : null;
  };
  for (const el of document.querySelectorAll(".panel, [data-encuadre='lateral']")) {
    const b = flotante(el);
    if (!b) continue;
    if (b.left - caja.left < caja.right - b.right) r.izq = Math.max(r.izq, b.right - caja.left + 16);
    else r.der = Math.max(r.der, caja.right - b.left + 16);
  }
  for (const el of document.querySelectorAll(".cabecera, .zona-mapa .controles, .ciu .cartel")) {
    const b = flotante(el);
    if (b) r.arr = Math.max(r.arr, b.bottom - caja.top + 12);
  }
  // Paneles que cambian de lugar según el ancho (hoja inferior en el celular, panel lateral en pantallas anchas).
  for (const el of document.querySelectorAll("[data-encuadre='auto']")) {
    const b = flotante(el);
    if (!b) continue;
    if (b.width >= caja.width * 0.6) r.aba = Math.max(r.aba, caja.bottom - b.top + 12);
    else if (b.left - caja.left < caja.right - b.right) r.izq = Math.max(r.izq, b.right - caja.left + 16);
    else r.der = Math.max(r.der, caja.right - b.left + 16);
  }
  for (const el of document.querySelectorAll(".leyenda-mapa")) {
    const b = flotante(el);
    if (b) r.aba = Math.max(r.aba, caja.bottom - b.top + 12);
  }
  if (caja.width - r.izq - r.der < 160) r.izq = r.der = 0;
  if (caja.height - r.arr - r.aba < 160) r.arr = r.aba = 0;
  return r;
}
