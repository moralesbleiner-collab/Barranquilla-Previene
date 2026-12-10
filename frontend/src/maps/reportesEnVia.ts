/** Reportes ciudadanos que afectan una ruta (`reportes_en_via` del motor de rutas seguras).
 *
 *  El mismo marcador (ícono de la categoría con halo de advertencia) se dibuja en Google, Mapbox y Leaflet sobre la ruta
 *  elegida, aunque la capa general de reportes esté apagada: nunca se cobra una demora que no se vea en el mapa.
 *  Al tocarlo se abre una etiqueta con la categoría, hace cuánto se reportó y la demora estimada. */
import type { ReporteEnVia } from "../api_ayuda";
import { CATEGORIAS, type Categoria } from "../componentes/categoriasReporte";

export type { ReporteEnVia };

function categoria(r: ReporteEnVia): Categoria {
  if (r.tipo === "encharcamiento") return r.categoria.startsWith("Calle") ? CATEGORIAS.calle : CATEGORIAS.arroyo;
  return Object.values(CATEGORIAS).find((c) => c.tipo === r.tipo) ?? CATEGORIAS.otro;
}

/** «hace 5 min», «hace 3 h», «hace 2 días» (null si no se sabe). */
export function haceCuanto(iso: string | null, ahora = Date.now()): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const min = Math.max(0, Math.round((ahora - t) / 60000));
  if (min < 1) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return `hace ${d} día${d > 1 ? "s" : ""}`;
}

/** «Árbol o poste caído · hace 3 h · +2 min». */
export function textoReporteEnVia(r: ReporteEnVia): string {
  return [r.categoria, haceCuanto(r.creado_en), r.minutos_extra ? `+${r.minutos_extra} min` : null].filter(Boolean).join(" · ");
}

/** Debajo de la tarjeta: «1 reporte activo a menos de 45 m: Árbol o poste caído (+2 min)». */
export function resumenReportesEnVia(lista: ReporteEnVia[] | undefined): string | null {
  if (!lista?.length) return null;
  const n = lista.length;
  const cuales = lista.map((r) => `${r.categoria}${r.minutos_extra ? ` (+${r.minutos_extra} min)` : ""}`).join(", ");
  return `${n} reporte${n > 1 ? "s" : ""} activo${n > 1 ? "s" : ""} a menos de 45 m: ${cuales}`;
}

const escapar = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** HTML del marcador (para Leaflet, que recibe una cadena). */
export function htmlReporteEnVia(r: ReporteEnVia): string {
  const c = categoria(r);
  const texto = escapar(textoReporteEnVia(r));
  return `<div class="rv-marca ${r.gravedad === "critico" ? "critico" : "medio"}" role="button" tabindex="0"`
    + ` aria-label="Reporte en la vía: ${texto}" title="${texto}">`
    + '<span class="rv-halo" aria-hidden="true"></span>'
    + `<span class="rv-icono" style="--g1:${c.gota[0]};--g2:${c.gota[1]}" aria-hidden="true">`
    + `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"`
    + ` stroke-linecap="round" stroke-linejoin="round">${c.icono}</svg></span>`
    + '<span class="rv-alerta" aria-hidden="true">!</span>'
    + `<span class="rv-etiqueta" role="tooltip">${texto}</span>`
    + "</div>";
}

/** Alterna la etiqueta del marcador y cierra las demás. */
export function alternarEtiqueta(marca: Element | null | undefined) {
  if (!marca) return;
  const abierta = marca.classList.contains("abierta");
  document.querySelectorAll(".rv-marca.abierta").forEach((x) => x.classList.remove("abierta"));
  if (!abierta) marca.classList.add("abierta");
}

/** Elemento del marcador (Google y Mapbox), con el toque ya conectado. */
export function elementoReporteEnVia(r: ReporteEnVia): HTMLElement {
  const el = document.createElement("div");
  el.className = "rv-contenedor";
  el.innerHTML = htmlReporteEnVia(r);
  const marca = el.firstElementChild as HTMLElement;
  const tocar = (ev: Event) => {
    ev.stopPropagation();
    alternarEtiqueta(marca);
  };
  marca.addEventListener("click", tocar);
  marca.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      tocar(ev);
    }
  });
  return el;
}
