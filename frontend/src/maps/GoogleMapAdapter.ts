/* eslint-disable @typescript-eslint/no-explicit-any -- el SDK de Google se carga en tiempo de ejecución (sin tipos) */
/** GoogleMapAdapter: el mismo mapa del atlas con Google Maps JavaScript API.
 *
 *  Mismas capas que el motor Mapbox: zonas de amenaza y cauces (capa Data), arroyos de OpenStreetMap, inmuebles con
 *  clústeres (solo Alcaldía, por privacidad), gotas de reportes, estaciones, lugares guardados, puntos de ayuda, ruta
 *  de evacuación y rutas seguras (la elegida resaltada, alternativas tocables). Estilo claro y desaturado (tema «Ciudad clara»).
 *  Los marcadores son HTML (OverlayView) con las mismas clases CSS que en Mapbox. */
import { COLOR_AMENAZA, COLOR_NIVEL } from "../componentes/Mapa";
import { htmlGota } from "../componentes/Reportes";
import { CATEGORIA_AYUDA, COLOR_BORDE_RUTA, colorRuta, distancia } from "../componentes/PuntosAyuda";
import type { PuntoAyuda, RutaAyuda } from "../api_ayuda";
import type { GeoJSONAmenazas, GeoJSONArroyos, Nivel, PuntoInmueble, Reporte } from "../tipos";
import { NOMBRE_NIVEL } from "../tipos";
import { areaTapadaDe } from "../atlas/encuadre";
import { marcarFalloGoogle } from "../atlas/config";
import { elementoReporteEnVia, type ReporteEnVia } from "./reportesEnVia";
import type { Estacion, LugarMapa, Manejadores, Rol, RutaMapa, VistaRiesgo } from "../atlas/AtlasController";
import type { Caja, DestinoMapa, MapAdapter, Margen, Punto } from "./MapProvider";

type G = any;
declare global {
  interface Window { google?: G; gm_authFailure?: () => void; __previeneGoogleListo?: () => void }
}

const CENTRO = { lat: 10.975, lng: -74.805 };
// Tonos del mapa claro: tierra = --tp-atlas-bg, cauce = --tp-stream; la selección es interacción (--tp-primary).
const TINTA = { agua: "#D3E4F0", tierra: "#EEF3F7", edificios: "#DCE4EC", cauce: "#4BA3CC", sel: "#0064CB" };
const ZOOM_CLUSTER = 15;
const CELDA_PX = 56;
const escapar = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

/** Estilo claro y desaturado (tema «Ciudad clara»): tierra --tp-atlas-bg, agua celeste pálido, vías blancas y
 *  etiquetas en los tonos de texto de la guía. El mapa base queda en segundo plano para que resalten las marcas. */
const ESTILO_CLARO = [
  { elementType: "geometry", stylers: [{ color: TINTA.tierra }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#566A80" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#FFFFFF" }] },
  { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: "#C9D4DF" }] },
  { featureType: "administrative.land_parcel", stylers: [{ visibility: "off" }] },
  { featureType: "administrative.locality", elementType: "labels.text.fill", stylers: [{ color: "#40546C" }] },
  { featureType: "landscape.man_made", elementType: "geometry", stylers: [{ color: "#E9EFF4" }] },
  { featureType: "landscape.natural", elementType: "geometry", stylers: [{ color: "#EAF0F3" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ visibility: "on" }, { color: "#E3ECEB" }] },
  { featureType: "road", elementType: "geometry.fill", stylers: [{ color: "#FFFFFF" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#DCE4EC" }] },
  { featureType: "road.highway", elementType: "geometry.fill", stylers: [{ color: "#FFFFFF" }] },
  { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#C9D4DF" }] },
  { featureType: "road.arterial", elementType: "geometry.fill", stylers: [{ color: "#FFFFFF" }] },
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#566A80" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: TINTA.agua }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#526C8A" }] },
];

// --- Carga del SDK (una vez) ------------------------------------------------------------------------------------
let carga: Promise<G> | null = null;
let rechazarCarga: ((e: Error) => void) | null = null;

function cargarGoogle(clave: string): Promise<G> {
  if (window.google?.maps?.importLibrary) return Promise.resolve(window.google);
  carga ??= new Promise<G>((ok, falla) => {
    rechazarCarga = falla;
    window.__previeneGoogleListo = () => ok(window.google);
    // Google llama a gm_authFailure si la clave es inválida, la API no está habilitada o no hay facturación.
    window.gm_authFailure = () => {
      const e = new Error("Google Maps rechazó la clave (gm_authFailure)");
      rechazarCarga?.(e);
      marcarFalloGoogle(e);
    };
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(clave)}&v=weekly&language=es&region=CO`
      + "&loading=async&callback=__previeneGoogleListo";
    s.async = true;
    s.onerror = () => falla(new Error("No se pudo descargar Google Maps"));
    document.head.appendChild(s);
  });
  return carga;
}

/** Marcador HTML sobre el mapa (OverlayView), con ancla al centro o abajo. */
function claseMarca(g: G) {
  return class Marca extends g.maps.OverlayView {
    el: HTMLElement;
    pos: G;
    ancla: "center" | "bottom";
    dy: number;
    interactivo: boolean;
    constructor(pos: Punto, el: HTMLElement, ancla: "center" | "bottom" = "center", interactivo = false, dy = 0) {
      super();
      this.el = el;
      this.pos = new g.maps.LatLng(pos.lat, pos.lon);
      this.ancla = ancla;
      this.dy = dy;
      this.interactivo = interactivo;
      el.style.position = "absolute";
      if (!interactivo) el.style.pointerEvents = "none";
      else g.maps.OverlayView.preventMapHitsAndGesturesFrom(el);
    }
    onAdd() {
      const panes = (this as G).getPanes();
      (this.interactivo ? panes.overlayMouseTarget : panes.overlayImage).appendChild(this.el);
    }
    draw() {
      const p = (this as G).getProjection()?.fromLatLngToDivPixel(this.pos);
      if (!p) return;
      this.el.style.left = `${p.x}px`;
      this.el.style.top = `${p.y + this.dy}px`;
      this.el.style.transform = this.ancla === "bottom" ? "translate(-50%, -100%)" : "translate(-50%, -50%)";
    }
    onRemove() {
      this.el.remove();
    }
    mover(p: Punto) {
      this.pos = new g.maps.LatLng(p.lat, p.lon);
      this.draw();
    }
  };
}

interface Inm { p: PuntoInmueble; n: Nivel; reubicado: boolean; op: number; rad: number; punt: number; pos: number; mundo: { x: number; y: number } | null }

export class GoogleMapAdapter implements MapAdapter {
  readonly proveedor = "google" as const;
  private g: G;
  private m: G;
  private rol: Rol;
  private Marca: ReturnType<typeof claseMarca>;
  private h: Manejadores = {};
  private escuchas: G[] = [];
  private zonasData: G;
  private brilloData: G;
  private caucesData: G;
  private zonas: GeoJSONAmenazas | null = null;
  private cauces: GeoJSON.Feature[] = [];
  private arroyos: GeoJSON.Feature[] = [];
  private popup: InstanceType<ReturnType<typeof claseMarca>> | null = null;
  private inmuebles: Inm[] = [];
  private marcasInm: G[] = [];
  private inmSel: string | null = null;
  private halo: G = null;
  private gotas = new Map<string, { m: G; firma: string }>();
  private reporteSel: string | null = null;
  private estaciones: G[] = [];
  private lugares: G[] = [];
  private punto: G = null;
  private marcasAyuda: G[] = [];
  private lineasAyuda: G[] = [];
  private firmaAyuda = "";
  private marcasRuta: G[] = [];
  private lineasRuta: G[] = [];
  private firmaRutas = "";
  private esperandoToque: ((p: Punto) => void)[] = [];
  private liberarZoom = 0;
  private escuchaZoom: G = null;

  /** Carga el SDK y crea el mapa; rechaza si la clave falla, si no carga o si tarda más de 12 s. */
  static async mount(contenedor: HTMLElement, clave: string, rol: Rol): Promise<GoogleMapAdapter> {
    const g = await cargarGoogle(clave);
    await g.maps.importLibrary("maps");
    const mapa = new g.maps.Map(contenedor, {
      center: CENTRO, zoom: 12.2, styles: ESTILO_CLARO, backgroundColor: TINTA.tierra, disableDefaultUI: true,
      zoomControl: true, zoomControlOptions: { position: g.maps.ControlPosition.RIGHT_TOP }, clickableIcons: false,
      gestureHandling: "greedy", isFractionalZoomEnabled: true, keyboardShortcuts: false,
    });
    await new Promise<void>((ok, falla) => {
      const limite = window.setTimeout(() => falla(new Error("Google Maps no cargó a tiempo")), 12000);
      const anterior = rechazarCarga;
      rechazarCarga = (e) => {
        window.clearTimeout(limite);
        falla(e);
        anterior?.(e);
      };
      g.maps.event.addListenerOnce(mapa, "tilesloaded", () => {
        window.clearTimeout(limite);
        ok();
      });
    });
    return new GoogleMapAdapter(g, mapa, rol);
  }

  private constructor(g: G, mapa: G, rol: Rol) {
    this.g = g;
    this.m = mapa;
    this.rol = rol;
    this.Marca = claseMarca(g);
    const indicador = document.createElement("div");
    indicador.className = "atlas-indicador atlas-indicador-g";
    indicador.innerHTML = '<i aria-hidden="true"></i>Vectorial · Google Maps';
    indicador.title = "Mapa con Google Maps JavaScript API";
    mapa.controls[g.maps.ControlPosition.RIGHT_TOP].push(indicador);

    this.brilloData = new g.maps.Data({ map: mapa });
    this.brilloData.setStyle({ strokeColor: TINTA.cauce, strokeWeight: 7, strokeOpacity: 0.18, clickable: false, zIndex: 2 });
    this.zonasData = new g.maps.Data({ map: mapa });
    this.zonasData.setStyle((f: G) => {
      const sel = !!f.getProperty("_sel");
      return { fillColor: f.getProperty("_color"), fillOpacity: f.getProperty("_op"), strokeColor: sel ? TINTA.sel : f.getProperty("_color"),
        strokeWeight: sel ? 2.5 : 1.5, strokeOpacity: f.getProperty("_lop"), clickable: true, zIndex: 1 };
    });
    this.caucesData = new g.maps.Data({ map: mapa });
    this.caucesData.setStyle((f: G) => {
      const sub = f.getProperty("canalizacion_osm") === "subterraneo";
      return { strokeColor: TINTA.cauce, strokeWeight: sub ? 1.6 : 2.5, strokeOpacity: sub ? 0.5 : 0.95, clickable: false, zIndex: 3 };
    });

    const popupEl = document.createElement("div");
    popupEl.className = "g-popup";
    this.popup = new this.Marca({ lat: 0, lon: 0 }, popupEl, "bottom", false, -12);
    this.popup.setMap(mapa);
    popupEl.hidden = true;

    const e = g.maps.event;
    this.escuchas.push(
      mapa.addListener("click", (ev: G) => this.alTocar({ lat: ev.latLng.lat(), lon: ev.latLng.lng() })),
      this.zonasData.addListener("click", (ev: G) => {
        const id = ev.feature.getProperty("id_zona");
        if (id) this.h.onZona?.(id);
        this.alTocar({ lat: ev.latLng.lat(), lon: ev.latLng.lng() });
      }),
      this.zonasData.addListener("mouseover", (ev: G) => {
        const f = ev.feature;
        const umbral = f.getProperty("umbral_mm_h") ? `<br>Umbral de lluvia: ${f.getProperty("umbral_mm_h")} mm/h` : "";
        this.mostrarPopup({ lat: ev.latLng.lat(), lon: ev.latLng.lng() },
          `<b>${escapar(String(f.getProperty("id_zona")))} · ${escapar(String(f.getProperty("nombre")))}</b><br>`
          + `${escapar(String(f.getProperty("nombre_tipo") ?? ""))} · amenaza ${escapar(String(f.getProperty("nivel") ?? ""))}${umbral}`);
      }),
      this.zonasData.addListener("mouseout", () => this.ocultarPopup()),
      mapa.addListener("idle", () => this.pintarInmuebles()),
    );
    void e;
  }

  destroy() {
    for (const l of this.escuchas) l.remove();
    this.g.maps.event.clearInstanceListeners(this.m);
    for (const x of [...this.marcasInm, ...this.estaciones, ...this.lugares, ...this.marcasAyuda, ...this.marcasRuta]) x.setMap(null);
    for (const x of [...this.lineasAyuda, ...this.lineasRuta]) x.setMap(null);
    for (const { m } of this.gotas.values()) m.setMap(null);
    this.halo?.setMap(null);
    this.punto?.setMap(null);
    this.gps?.setMap(null);
    this.radioGps?.setMap(null);
    this.popup?.setMap(null);
    for (const d of [this.zonasData, this.caucesData, this.brilloData]) d.setMap(null);
    const div = this.m.getDiv() as HTMLElement;
    div.innerHTML = "";
    div.removeAttribute("style");
  }

  setHandlers(h: Manejadores) {
    this.h = h;
  }

  private alTocar(p: Punto) {
    const esperando = this.esperandoToque.shift();
    if (esperando) {
      esperando(p);
      return;
    }
    this.h.onClickMapa?.(p);
  }

  private mostrarPopup(p: Punto, html: string) {
    if (!this.popup) return;
    this.popup.el.innerHTML = html;
    this.popup.el.hidden = false;
    this.popup.mover(p);
  }

  private ocultarPopup() {
    if (this.popup) this.popup.el.hidden = true;
  }

  private padding(extra = 0): Margen {
    const t = areaTapadaDe(this.m.getDiv());
    return { top: t.arr + extra, left: t.izq + extra, right: t.der + extra, bottom: t.aba + extra };
  }

  // --- Cámara -------------------------------------------------------------------------------------------------
  /** Centra el punto en el espacio libre entre paneles (no en el centro del contenedor). */
  private centrarEn(p: Punto, zoom: number) {
    const proj = this.m.getProjection();
    let centro = new this.g.maps.LatLng(p.lat, p.lon);
    if (proj) {
      const pad = this.padding();
      const w = proj.fromLatLngToPoint(centro);
      const escala = 2 ** zoom;
      centro = proj.fromPointToLatLng(new this.g.maps.Point(w.x - (pad.left - pad.right) / 2 / escala, w.y - (pad.top - pad.bottom) / 2 / escala));
    }
    this.m.setZoom(zoom);
    this.m.panTo(centro);
  }

  flyTo(p: Punto, zoom = 15) {
    this.centrarEn(p, zoom);
  }

  centrar(p: Punto) {
    this.centrarEn(p, Math.max(this.m.getZoom() ?? 15, 15));
  }

  private encuadrar(c: Caja, padding: Margen, maxZoom: number) {
    const b = new this.g.maps.LatLngBounds({ lat: c.sur, lng: c.oeste }, { lat: c.norte, lng: c.este });
    // El tope va antes del encuadre (fitBounds lo respeta); se quita cuando el mapa termina de moverse.
    this.m.setOptions({ maxZoom });
    this.m.fitBounds(b, padding);
    window.clearTimeout(this.liberarZoom);
    this.escuchaZoom?.remove();
    const inicio = performance.now();
    const escucha = this.m.addListener("idle", () => {
      if (performance.now() - inicio < 300) return; // el idle del movimiento anterior
      liberar();
    });
    this.escuchaZoom = escucha;
    const liberar = () => {
      escucha.remove();
      window.clearTimeout(this.liberarZoom);
      this.m.setOptions({ maxZoom: null });
    };
    this.liberarZoom = window.setTimeout(liberar, 1500);
  }

  fitBounds(c: Caja, margen: Partial<Margen> = {}) {
    const t = this.padding(28);
    this.encuadrar(c, { top: Math.max(margen.top ?? 0, t.top), bottom: Math.max(margen.bottom ?? 0, t.bottom),
      left: Math.max(margen.left ?? 0, t.left), right: Math.max(margen.right ?? 0, t.right) }, 17);
  }

  pickLocationOnMap(senal?: AbortSignal): Promise<Punto> {
    return new Promise((ok, falla) => {
      this.m.setOptions({ draggableCursor: "crosshair" });
      const fin = () => this.m.setOptions({ draggableCursor: null });
      const listo = (p: Punto) => {
        fin();
        ok(p);
      };
      this.esperandoToque.push(listo);
      senal?.addEventListener("abort", () => {
        this.esperandoToque = this.esperandoToque.filter((f) => f !== listo);
        fin();
        falla(new DOMException("Cancelado", "AbortError"));
      });
    });
  }

  // --- Zonas, cauces y arroyos ----------------------------------------------------------------------------------
  setAmenazas(g: GeoJSONAmenazas, colorZona?: Record<string, string>, zonaSel: string | null = null) {
    this.zonas = g;
    const zonas = g.features.filter((f) => f.properties.elemento !== "cauce").map((f) => {
      const p = f.properties;
      const sel = zonaSel !== null && p.id_zona === zonaSel;
      const aten = zonaSel !== null && !sel;
      const color = colorZona?.[p.id_zona] ?? COLOR_AMENAZA[p.tipo];
      const op = aten ? 0.06 : sel ? 0.32 : colorZona?.[p.id_zona] ? (p.nivel === "alta" ? 0.42 : 0.28) : 0.18;
      return { ...f, properties: { ...p, _color: color, _op: op, _lop: aten ? 0.3 : 0.9, _sel: sel } };
    });
    this.zonasData.forEach((f: G) => this.zonasData.remove(f));
    this.zonasData.addGeoJson({ type: "FeatureCollection", features: zonas });
    this.cauces = g.features.filter((f) => f.properties.elemento === "cauce") as GeoJSON.Feature[];
    this.pintarCauces();
  }

  setArroyos(g: GeoJSONArroyos | null) {
    this.arroyos = (g?.features ?? []) as GeoJSON.Feature[];
    this.pintarCauces();
  }

  private pintarCauces() {
    const fc = { type: "FeatureCollection", features: [...this.cauces, ...this.arroyos] };
    for (const d of [this.caucesData, this.brilloData]) {
      d.forEach((f: G) => d.remove(f));
      d.addGeoJson(fc);
    }
    this.brilloData.forEach((f: G) => {
      if (f.getProperty("canalizacion_osm") === "subterraneo") this.brilloData.remove(f);
    });
  }

  enfocarZona(id: string | null) {
    if (!this.zonas) return;
    const feats = this.zonas.features.filter((f) => f.properties.elemento !== "cauce" && (!id || f.properties.id_zona === id));
    const c = cajaDe(feats as GeoJSON.Feature[]);
    if (c) this.encuadrar(c, this.padding(30), id ? 16 : 13.2);
  }

  // --- Inmuebles con clústeres (solo Alcaldía) -------------------------------------------------------------------
  setInmuebles(puntos: PuntoInmueble[], vista: VistaRiesgo, zonaSel: string | null) {
    if (this.rol !== "alcaldia") return; // nunca en la vista ciudadana
    const radio: Record<Nivel, number> = { bajo: 3.5, medio: 4.5, alto: 5.5, critico: 7 };
    const proj = this.m.getProjection();
    this.inmuebles = puntos.map((p) => {
      const n = vista === "hoy" ? p.n : p.nd;
      const reubicado = vista === "plan" && !!p.r;
      return { p, n, reubicado, op: zonaSel !== null && p.z !== zonaSel ? 0.25 : 1, rad: reubicado ? 3 : radio[n],
        punt: Math.round(vista === "hoy" ? p.p : p.pd), pos: vista === "hoy" ? p.pos : 0,
        mundo: proj ? proj.fromLatLngToPoint(new this.g.maps.LatLng(p.lat, p.lon)) : null };
    });
    this.pintarInmuebles();
  }

  private pintarInmuebles() {
    for (const x of this.marcasInm) x.setMap(null);
    this.marcasInm = [];
    if (!this.inmuebles.length) return;
    const proj = this.m.getProjection();
    const limites = this.m.getBounds();
    const zoom = this.m.getZoom() ?? 12;
    if (!proj || !limites) return;
    const visibles = this.inmuebles.filter((x) => limites.contains({ lat: x.p.lat, lng: x.p.lon }));
    for (const x of visibles) x.mundo ??= proj.fromLatLngToPoint(new this.g.maps.LatLng(x.p.lat, x.p.lon));
    const escala = 2 ** zoom;
    const factor = Math.min(1.7, 1 + Math.max(0, zoom - 12) * 0.14);
    const individual = (x: Inm) => {
      const el = document.createElement("div");
      el.className = "g-inmueble";
      const d = Math.round(x.rad * 2 * factor);
      el.style.cssText = `width:${d}px;height:${d}px;background:${x.reubicado ? "#8C9AAA" : COLOR_NIVEL[x.n]};opacity:${x.op}`;
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.h.onInmueble?.(x.p.id);
      });
      el.addEventListener("mouseenter", () => {
        const linea = x.reubicado ? "Reubicado con el plan"
          : `Riesgo ${NOMBRE_NIVEL[x.n].toLowerCase()} · ${x.punt}/100${x.pos ? ` · puesto ${x.pos}` : ""}`;
        this.mostrarPopup({ lat: x.p.lat, lon: x.p.lon },
          `<b>${escapar(x.p.d)}</b><br>${escapar(x.p.b)} · ${escapar(x.p.id)} · ${escapar(x.p.z)}<br>${linea}`);
      });
      el.addEventListener("mouseleave", () => this.ocultarPopup());
      const m = new this.Marca({ lat: x.p.lat, lon: x.p.lon }, el, "center", true);
      m.setMap(this.m);
      this.marcasInm.push(m);
    };
    if (zoom >= ZOOM_CLUSTER) {
      visibles.slice(0, 2000).forEach(individual);
      return;
    }
    const celdas = new Map<string, Inm[]>();
    for (const x of visibles) {
      const k = `${Math.floor((x.mundo!.x * escala) / CELDA_PX)}:${Math.floor((x.mundo!.y * escala) / CELDA_PX)}`;
      const lista = celdas.get(k);
      if (lista) lista.push(x);
      else celdas.set(k, [x]);
    }
    for (const grupo of celdas.values()) {
      if (grupo.length === 1) {
        individual(grupo[0]);
        continue;
      }
      const lat = grupo.reduce((a, x) => a + x.p.lat, 0) / grupo.length;
      const lon = grupo.reduce((a, x) => a + x.p.lon, 0) / grupo.length;
      const crit = grupo.some((x) => x.n === "critico");
      const alto = grupo.some((x) => x.n === "alto");
      const el = document.createElement("div");
      el.className = "g-cluster";
      const d = grupo.length >= 200 ? 58 : grupo.length >= 80 ? 48 : grupo.length >= 20 ? 38 : 30;
      el.style.cssText = `width:${d}px;height:${d}px;border-color:${crit ? COLOR_NIVEL.critico : alto ? COLOR_NIVEL.alto : TINTA.sel}`;
      el.textContent = String(grupo.length);
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.m.setZoom(Math.min(zoom + 2, ZOOM_CLUSTER + 0.3));
        this.m.panTo({ lat, lng: lon });
      });
      const m = new this.Marca({ lat, lon }, el, "center", true);
      m.setMap(this.m);
      this.marcasInm.push(m);
    }
    void this.inmSel;
  }

  /** Centra el inmueble (zoom 17,2) en el espacio libre y le pone el anillo pulsante. */
  seleccionarInmueble(id: string | null) {
    if (this.rol !== "alcaldia") return;
    this.inmSel = id;
    this.halo?.setMap(null);
    this.halo = null;
    const x = id ? this.inmuebles.find((i) => i.p.id === id) : undefined;
    if (!x) return;
    const el = document.createElement("div");
    el.innerHTML = '<span class="halo-inmueble"></span>';
    this.halo = new this.Marca({ lat: x.p.lat, lon: x.p.lon }, el, "center");
    this.halo.setMap(this.m);
    this.centrarEn({ lat: x.p.lat, lon: x.p.lon }, 17.2);
  }

  // --- Reportes, estaciones, lugares y punto ----------------------------------------------------------------------
  setReportes(reportes: Reporte[], sel: string | null) {
    const vivos = new Set<string>();
    const primera = this.gotas.size === 0 && this.reporteSel === null;
    for (const r of reportes) {
      vivos.add(r.codigo);
      const firma = `${r.estado}|${r.urgente}|${r.descripcion}`;
      const previo = this.gotas.get(r.codigo);
      if (previo && previo.firma === firma) continue;
      previo?.m.setMap(null);
      const el = document.createElement("div");
      el.className = "atlas-gota";
      el.innerHTML = htmlGota(r, !primera && !previo);
      el.title = `${r.codigo} · ${r.nombre_estado}`;
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.h.onReporte?.(r.codigo);
      });
      const m = new this.Marca({ lat: r.lat, lon: r.lon }, el, "bottom", true);
      m.setMap(this.m);
      this.gotas.set(r.codigo, { m, firma });
    }
    for (const [codigo, { m }] of this.gotas) {
      if (!vivos.has(codigo)) {
        m.setMap(null);
        this.gotas.delete(codigo);
      }
    }
    for (const [codigo, { m }] of this.gotas) {
      m.el.querySelector(".gota")?.classList.toggle("sel", codigo === sel);
      m.el.style.zIndex = codigo === sel ? "3" : "";
    }
    if (sel && sel !== this.reporteSel) {
      const r = reportes.find((x) => x.codigo === sel);
      if (r) this.centrarEn({ lat: r.lat, lon: r.lon }, Math.max(this.m.getZoom() ?? 16, 16));
    }
    this.reporteSel = sel;
  }

  private firmaEstaciones = "";
  setEstaciones(lista: Estacion[]) {
    const firma = JSON.stringify(lista);
    if (firma === this.firmaEstaciones) return;
    this.firmaEstaciones = firma;
    for (const m of this.estaciones) m.setMap(null);
    this.estaciones = lista.map((e) => {
      const el = document.createElement("div");
      el.className = "atlas-estacion";
      el.innerHTML = `<span>${escapar(e.etiqueta)}</span><i aria-hidden="true"></i>`;
      const m = new this.Marca({ lat: e.lat, lon: e.lon }, el, "bottom", false, 9);
      m.setMap(this.m);
      return m;
    });
  }

  setLugares(lista: LugarMapa[]) {
    for (const m of this.lugares) m.setMap(null);
    this.lugares = lista.map((l) => {
      const el = document.createElement("div");
      el.className = "atlas-lugar";
      el.innerHTML = `<div class="pin-lugar e-${l.estado ?? "sin"}"><span>${escapar(l.nombre)}</span></div>`;
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.h.onLugar?.(l.id);
      });
      const m = new this.Marca({ lat: l.lat, lon: l.lon }, el, "center", true);
      m.setMap(this.m);
      return m;
    });
  }

  setPunto(p: Punto | null) {
    this.punto?.setMap(null);
    this.punto = null;
    if (!p) return;
    const el = document.createElement("div");
    el.className = "atlas-punto";
    this.punto = new this.Marca(p, el, "center");
    this.punto.setMap(this.m);
  }

  private gps: G = null;
  private radioGps: G = null;
  /** Punto azul (ubicación GPS) y, al reportar, el círculo de radioM metros que se puede reportar. */
  setUbicacion(p: Punto | null, radioM: number | null) {
    if (p) {
      if (!this.gps) {
        const el = document.createElement("div");
        el.className = "atlas-gps";
        el.title = "Tu ubicación";
        this.gps = new this.Marca(p, el, "center");
        this.gps.setMap(this.m);
      } else this.gps.mover(p);
    } else {
      this.gps?.setMap(null);
      this.gps = null;
    }
    if (p && radioM) {
      const centro = { lat: p.lat, lng: p.lon };
      if (!this.radioGps) {
        this.radioGps = new this.g.maps.Circle({ map: this.m, center: centro, radius: radioM, clickable: false, zIndex: 4,
          strokeColor: "#0064CB", strokeOpacity: 0.6, strokeWeight: 1.5, fillColor: "#0064CB", fillOpacity: 0.1 });
      } else {
        this.radioGps.setCenter(centro);
        this.radioGps.setRadius(radioM);
      }
    } else {
      this.radioGps?.setMap(null);
      this.radioGps = null;
    }
  }

  // --- Ruta de evacuación de la ficha (Alcaldía) ------------------------------------------------------------------
  /** Reportes vigentes sobre una ruta: ícono con halo de advertencia y etiqueta al tocarlo (por encima de la ruta). */
  private marcasEnVia(lista: ReporteEnVia[] | undefined): G[] {
    return (lista ?? []).map((r) => {
      const el = elementoReporteEnVia(r);
      el.style.zIndex = "6";
      const m = new this.Marca({ lat: r.lat, lon: r.lng }, el, "center", true);
      m.setMap(this.m);
      return m;
    });
  }

  setAyuda(puntos: PuntoAyuda[], ruta: RutaAyuda | null) {
    const firma = JSON.stringify([puntos.map((p) => p.id), ruta?.destino?.id ?? null, ruta?.geometria?.coordinates.length ?? 0,
      (ruta?.reportes_en_via ?? []).map((r) => r.id)]);
    if (firma === this.firmaAyuda) return;
    this.firmaAyuda = firma;
    for (const x of [...this.lineasAyuda, ...this.marcasAyuda]) x.setMap(null);
    this.lineasAyuda = [];
    this.marcasAyuda = [];
    const coords = ruta?.disponible && ruta.geometria ? ruta.geometria.coordinates : null;
    if (coords) {
      const path = coords.map(([lon, lat]) => ({ lat, lng: lon }));
      this.lineasAyuda = [
        new this.g.maps.Polyline({ path, map: this.m, strokeColor: COLOR_BORDE_RUTA, strokeWeight: 8, strokeOpacity: 0.9, clickable: false, zIndex: 10 }),
        new this.g.maps.Polyline({ path, map: this.m, strokeColor: colorRuta(ruta!), strokeWeight: 4.5, strokeOpacity: 1, clickable: false, zIndex: 11 }),
      ];
    }
    this.marcasAyuda = puntos.map((p) => {
      const c = CATEGORIA_AYUDA[p.categoria] ?? { sigla: "?", color: "#b4e5ff" };
      const el = document.createElement("div");
      const marca = document.createElement("span");
      marca.className = `marca-ayuda${ruta?.destino?.id === p.id ? " destino" : ""}`;
      marca.style.setProperty("--color-ayuda", c.color);
      marca.textContent = c.sigla;
      el.appendChild(marca);
      el.title = `${p.nombre ?? p.rotulo} · ${p.rotulo}${p.distancia_m !== undefined ? ` · ${distancia(p.distancia_m)}` : ""}`;
      const m = new this.Marca({ lat: p.lat, lon: p.lon }, el, "center");
      m.setMap(this.m);
      return m;
    });
    if (coords) this.marcasAyuda.push(...this.marcasEnVia(ruta!.reportes_en_via));
    const caja = coords ? cajaDe([{ type: "Feature", properties: {}, geometry: ruta!.geometria! } as GeoJSON.Feature]) : null;
    if (caja) {
      const t = this.padding(40);
      const fijo = { top: Math.max(80, t.top), bottom: Math.max(80, t.bottom), left: Math.max(380, t.left), right: Math.max(80, t.right) };
      const div = this.m.getDiv() as HTMLElement;
      const cabe = div.clientWidth - fijo.left - fijo.right >= 160 && div.clientHeight - fijo.top - fijo.bottom >= 160;
      this.encuadrar(caja, cabe ? fijo : t, 17);
    }
  }

  // --- Rutas seguras (vista ciudadana) ------------------------------------------------------------------------------
  setRutas(rutas: RutaMapa[], sel: string | null, origen: Punto | null, destino: DestinoMapa | null) {
    for (const x of [...this.lineasRuta, ...this.marcasRuta]) x.setMap(null);
    this.lineasRuta = [];
    this.marcasRuta = [];
    const ordenadas = [...rutas].sort((a, b) => Number(a.id === sel) - Number(b.id === sel));
    for (const r of ordenadas) {
      const path = r.geometria.coordinates.map(([lon, lat]) => ({ lat, lng: lon }));
      if (r.id === sel) {
        this.lineasRuta.push(
          new this.g.maps.Polyline({ path, map: this.m, strokeColor: "#FFFFFF", strokeWeight: 8, strokeOpacity: 1, clickable: false, zIndex: 21 }),
          new this.g.maps.Polyline({ path, map: this.m, strokeColor: "#2FA98C", strokeWeight: 4.5, strokeOpacity: 1, clickable: false, zIndex: 22 }),
        );
      } else {
        const linea = new this.g.maps.Polyline({ path, map: this.m, strokeColor: "#8C9AAA", strokeWeight: 4, strokeOpacity: 0.75,
          clickable: false, zIndex: 20 });
        // Franja invisible y ancha para tocar la alternativa con el dedo.
        const toque = new this.g.maps.Polyline({ path, map: this.m, strokeColor: "#000", strokeWeight: 22, strokeOpacity: 0.01,
          clickable: true, zIndex: 23 });
        toque.addListener("click", () => this.h.onRuta?.(r.id));
        this.lineasRuta.push(linea, toque);
      }
    }
    rutas.forEach((r, k) => {
      const c = puntoAlLargo(r.geometria.coordinates, [0.5, 0.32, 0.68][k] ?? 0.5);
      if (!c) return;
      const el = document.createElement("div");
      const b = document.createElement("span");
      b.className = `burbuja-ruta${r.id === sel ? " activa" : ""}`;
      b.textContent = `${r.minutos} min`;
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.h.onRuta?.(r.id);
      });
      el.appendChild(b);
      const m = new this.Marca({ lat: c[1], lon: c[0] }, el, "center", true);
      m.setMap(this.m);
      this.marcasRuta.push(m);
    });
    if (origen) {
      const el = document.createElement("div");
      el.className = "marca-origen";
      el.title = "Origen";
      const m = new this.Marca(origen, el, "center");
      m.setMap(this.m);
      this.marcasRuta.push(m);
    }
    if (destino) {
      const el = document.createElement("div");
      let ancla: "center" | "bottom" = "center";
      if (destino.sigla) {
        const s = document.createElement("span");
        s.className = "marca-ayuda destino";
        s.style.setProperty("--color-ayuda", destino.color ?? "#b4e5ff");
        s.textContent = destino.sigla;
        el.appendChild(s);
      } else {
        el.className = "marca-destino";
        ancla = "bottom";
      }
      const m = new this.Marca(destino, el, ancla);
      m.setMap(this.m);
      this.marcasRuta.push(m);
    }
    // Los reportes que le suman minutos a la ruta elegida se ven siempre sobre ella, aunque la capa de reportes esté apagada.
    this.marcasRuta.push(...this.marcasEnVia(rutas.find((r) => r.id === sel)?.reportes_en_via));
    const firma = JSON.stringify(rutas.map((r) => [r.id, r.geometria.coordinates.length, r.geometria.coordinates[1]]));
    if (firma === this.firmaRutas) return;
    this.firmaRutas = firma;
    if (!rutas.length) return;
    const caja = cajaDe(rutas.map((r) => ({ type: "Feature", properties: {}, geometry: r.geometria }) as GeoJSON.Feature));
    if (!caja) return;
    const t = this.padding(28);
    this.encuadrar(caja, { top: Math.max(70, t.top), bottom: Math.max(90, t.bottom), left: Math.max(40, t.left), right: Math.max(60, t.right) }, 17);
  }
}

function puntoAlLargo(c: [number, number][], t: number): [number, number] | null {
  if (c.length < 2) return c[0] ?? null;
  const tramos = c.slice(1).map((p, i) => Math.hypot(p[0] - c[i][0], p[1] - c[i][1]));
  let resto = tramos.reduce((a, b) => a + b, 0) * t;
  for (let i = 0; i < tramos.length; i++) {
    if (resto <= tramos[i]) {
      const f = tramos[i] ? resto / tramos[i] : 0;
      return [c[i][0] + (c[i + 1][0] - c[i][0]) * f, c[i][1] + (c[i + 1][1] - c[i][1]) * f];
    }
    resto -= tramos[i];
  }
  return c[c.length - 1];
}

function cajaDe(feats: GeoJSON.Feature[]): Caja | null {
  let o = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const recorrer = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      const [x, y] = c as number[];
      o = Math.min(o, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
    } else if (Array.isArray(c)) c.forEach(recorrer);
  };
  for (const f of feats) if (f.geometry && "coordinates" in f.geometry) recorrer(f.geometry.coordinates);
  return o === Infinity ? null : { oeste: o, sur: s, este: e, norte: n };
}
