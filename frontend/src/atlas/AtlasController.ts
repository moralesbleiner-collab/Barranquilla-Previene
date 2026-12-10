/** AtlasController: motor vectorial del mapa con Mapbox GL JS v3 (estética Apple Maps oscuro).
 *  Desacoplado de React: los componentes lo montan y le pasan datos; él maneja fuentes, capas y marcadores.
 *  Privacidad (Ley 1581): con rol "ciudadano" la fuente de inmuebles no existe ni se registra. */
import mapboxgl from "mapbox-gl";
import type { GeoJSONSource, LngLatBoundsLike, Map as MapaGL, MapLayerMouseEvent, Marker } from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { COLOR_AMENAZA, COLOR_NIVEL } from "../componentes/Mapa";
import { htmlGota } from "../componentes/Reportes";
import type { Aviso, GeoJSONAmenazas, GeoJSONArroyos, Nivel, PuntoInmueble, Reporte } from "../tipos";
import { NOMBRE_NIVEL } from "../tipos";
import { areaTapadaDe } from "./encuadre";

export type Rol = "alcaldia" | "ciudadano";
export type VistaRiesgo = "hoy" | "plan";

export interface OpcionesAtlas {
  token: string;
  estilo: string;
  rol: Rol;
}

export interface Manejadores {
  onInmueble?: (id: string) => void;
  onZona?: (id: string) => void;
  onReporte?: (codigo: string) => void;
  onLugar?: (id: string) => void;
  onClickMapa?: (p: { lat: number; lon: number }) => void;
}

export interface Estacion { id: string; lat: number; lon: number; etiqueta: string }
export interface LugarMapa { id: string; nombre: string; lat: number; lon: number; estado?: Aviso["estado"] }

const CENTRO: [number, number] = [-74.805, 10.975];
const TINTA = { agua: "#0E2D44", tierra: "#132638", edificios: "#1E374D", niebla: "#10263B", cauce: "#72D5F2", sel: "#96DFFF" };
const VACIO: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const escapar = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

/** Indicador discreto de que el renderizado vectorial está activo. */
class IndicadorVectorial implements mapboxgl.IControl {
  private el?: HTMLElement;
  onAdd() {
    this.el = document.createElement("div");
    this.el.className = "mapboxgl-ctrl atlas-indicador";
    this.el.innerHTML = '<i aria-hidden="true"></i>Vectorial · Mapbox GL';
    this.el.title = "Mapa vectorial con Mapbox GL JS (aceleración por GPU)";
    return this.el;
  }
  onRemove() {
    this.el?.remove();
  }
}

export class AtlasController {
  readonly rol: Rol;
  readonly mapa: MapaGL;
  private h: Manejadores = {};
  private popup: mapboxgl.Popup;
  private gotas = new Map<string, { m: Marker; firma: string }>();
  private reporteSel: string | null = null;
  private estaciones: Marker[] = [];
  private lugares: Marker[] = [];
  private punto: Marker | null = null;
  private halo: Marker | null = null;
  private esperaHalo: (() => void) | null = null;
  private zonas: GeoJSONAmenazas | null = null;
  private puntos: PuntoInmueble[] = [];

  /** Crea el mapa; resuelve cuando el estilo terminó de cargar o rechaza (token inválido, sin WebGL, sin red). */
  static mount(contenedor: HTMLElement, op: OpcionesAtlas): Promise<AtlasController> {
    return new Promise((resolve, reject) => {
      let mapa: MapaGL;
      try {
        mapa = new mapboxgl.Map({
          container: contenedor, accessToken: op.token, style: op.estilo, center: CENTRO, zoom: 12.2, pitch: 32,
          bearing: -12, antialias: true, attributionControl: false, projection: "mercator",
        });
      } catch (e) {
        reject(e);
        return;
      }
      let resuelto = false;
      const fallar = (e: unknown) => {
        if (resuelto) return;
        resuelto = true;
        window.clearTimeout(limite);
        mapa.remove();
        reject(e);
      };
      const limite = window.setTimeout(() => fallar(new Error("Mapbox no cargó a tiempo")), 12000);
      mapa.on("error", (ev) => {
        if (!resuelto) fallar(ev.error ?? new Error("Error de Mapbox"));
        else console.warn("Mapbox:", ev.error?.message ?? ev);
      });
      mapa.once("load", () => {
        if (resuelto) return;
        resuelto = true;
        window.clearTimeout(limite);
        try {
          resolve(new AtlasController(mapa, op.rol));
        } catch (e) {
          mapa.remove();
          reject(e);
        }
      });
    });
  }

  private constructor(mapa: MapaGL, rol: Rol) {
    this.mapa = mapa;
    this.rol = rol;
    this.popup = new mapboxgl.Popup({ closeButton: false, closeOnClick: false, className: "atlas-popup", offset: 10, maxWidth: "280px" });
    mapa.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }), "top-right");
    mapa.addControl(new mapboxgl.AttributionControl({ compact: true }), "bottom-right");
    mapa.addControl(new IndicadorVectorial(), "top-right"); // bajo el zoom: las leyendas ocupan las esquinas de abajo
    this.atmosfera();
    this.capasBase();
    this.eventos();
  }

  destroy() {
    for (const { m } of this.gotas.values()) m.remove();
    for (const m of [...this.estaciones, ...this.lugares]) m.remove();
    this.punto?.remove();
    this.halo?.remove();
    this.popup.remove();
    this.mapa.remove();
  }

  setHandlers(h: Manejadores) {
    this.h = h;
  }

  // --- Estilo: agua y tierra con los tokens del atlas, edificios 3D y niebla nocturna --------------------------------
  private primeraEtiqueta(): string | undefined {
    return this.mapa.getStyle().layers?.find((l) => l.type === "symbol" && (l.layout as { "text-field"?: unknown })?.["text-field"])?.id;
  }

  private atmosfera() {
    const m = this.mapa;
    for (const capa of m.getStyle().layers ?? []) {
      try {
        if (capa.type === "background") m.setPaintProperty(capa.id, "background-color", TINTA.tierra);
        else if (capa.type === "fill" && /^(water|water-shadow)$/.test(capa.id)) m.setPaintProperty(capa.id, "fill-color", TINTA.agua);
        else if (capa.type === "fill" && /^(land|landcover|landuse|national-park)/.test(capa.id)) m.setPaintProperty(capa.id, "fill-opacity", 0.35);
      } catch {
        /* capa sin esa propiedad en este estilo */
      }
    }
    if (m.getSource("composite") && !m.getLayer("edificios-3d")) {
      m.addLayer({
        id: "edificios-3d", type: "fill-extrusion", source: "composite", "source-layer": "building", minzoom: 14.5,
        filter: ["==", ["get", "extrude"], "true"],
        paint: {
          "fill-extrusion-color": TINTA.edificios,
          "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 14.5, 0, 15.4, ["get", "height"]],
          "fill-extrusion-base": ["interpolate", ["linear"], ["zoom"], 14.5, 0, 15.4, ["get", "min_height"]],
          "fill-extrusion-opacity": 0.65,
        },
      }, this.primeraEtiqueta());
    }
    m.setFog({ color: TINTA.niebla, "high-color": "#0b1d2e", "horizon-blend": 0.08, "space-color": "#07111c", "star-intensity": 0 });
  }

  // --- Fuentes y capas propias ---------------------------------------------------------------------------------------
  private capasBase() {
    const m = this.mapa;
    const antes = this.primeraEtiqueta();
    m.addSource("zonas-source", { type: "geojson", data: VACIO });
    m.addSource("cauces-source", { type: "geojson", data: VACIO });
    m.addLayer({ id: "zonas-relleno", type: "fill", source: "zonas-source",
      paint: { "fill-color": ["get", "_color"], "fill-opacity": ["get", "_op"] } }, antes);
    // El trazo también distingue el tipo (además del color): continuo, guiones o puntos.
    const bordes: [string, string, number[] | null][] = [["zonas-borde", "inundacion", null],
      ["zonas-borde-desl", "deslizamiento", [3, 2]], ["zonas-borde-inc", "incendio_forestal", [1, 2]]];
    for (const [id, tipo, guion] of bordes) {
      m.addLayer({ id, type: "line", source: "zonas-source", filter: ["all", ["==", ["get", "tipo"], tipo], ["!", ["get", "_sel"]]],
        paint: { "line-color": ["get", "_borde"], "line-width": 1.5, "line-opacity": ["get", "_lop"],
          ...(guion ? { "line-dasharray": guion } : {}) } }, antes);
    }
    m.addLayer({ id: "zonas-sel", type: "line", source: "zonas-source", filter: ["==", ["get", "_sel"], true],
      paint: { "line-color": TINTA.sel, "line-width": 2.5 } }, antes);
    m.addLayer({ id: "cauces-brillo", type: "line", source: "cauces-source",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": TINTA.cauce, "line-width": 7, "line-blur": 5, "line-opacity": 0.28 } }, antes);
    m.addLayer({ id: "cauces-linea", type: "line", source: "cauces-source", filter: ["!=", ["get", "canalizacion_osm"], "subterraneo"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": TINTA.cauce, "line-width": 2.5, "line-blur": 2, "line-opacity": 0.95 } }, antes);
    m.addLayer({ id: "cauces-sub", type: "line", source: "cauces-source", filter: ["==", ["get", "canalizacion_osm"], "subterraneo"],
      paint: { "line-color": TINTA.cauce, "line-width": 1.6, "line-dasharray": [1, 2.5], "line-opacity": 0.8 } }, antes);

    if (this.rol !== "alcaldia") return; // vista ciudadana: sin fuente de inmuebles (privacidad por diseño)
    m.addSource("inmuebles-source", {
      type: "geojson", data: VACIO, cluster: true, clusterMaxZoom: 14, clusterRadius: 42,
      clusterProperties: {
        crit: ["+", ["case", ["==", ["get", "n"], "critico"], 1, 0]],
        alto: ["+", ["case", ["==", ["get", "n"], "alto"], 1, 0]],
      },
    });
    m.addLayer({ id: "inmuebles-clusters", type: "circle", source: "inmuebles-source", filter: ["has", "point_count"],
      paint: {
        "circle-color": "#142C44", "circle-opacity": 0.88,
        "circle-radius": ["step", ["get", "point_count"], 15, 20, 19, 80, 24, 200, 29],
        "circle-stroke-width": 2,
        "circle-stroke-color": ["case", [">", ["get", "crit"], 0], COLOR_NIVEL.critico, [">", ["get", "alto"], 0], COLOR_NIVEL.alto, TINTA.sel],
      } });
    m.addLayer({ id: "inmuebles-conteo", type: "symbol", source: "inmuebles-source", filter: ["has", "point_count"],
      layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 12, "text-allow-overlap": true,
        "text-font": ["DIN Pro Medium", "Arial Unicode MS Regular"] },
      paint: { "text-color": "#ffffff" } });
    m.addLayer({ id: "inmuebles-puntos", type: "circle", source: "inmuebles-source", filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-color": ["get", "_color"],
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, ["get", "_rad"], 17, ["*", ["get", "_rad"], 1.7]],
        "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.5,
        "circle-opacity": ["get", "_op"], "circle-stroke-opacity": ["get", "_op"],
      } });
    m.addLayer({ id: "inmueble-sel", type: "circle", source: "inmuebles-source", filter: ["==", ["get", "id"], ""],
      paint: { "circle-color": "rgba(0,0,0,0)", "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 9, 17, 15],
        "circle-stroke-color": "#eaf5fd", "circle-stroke-width": 3 } });
  }

  private eventos() {
    const m = this.mapa;
    const cursor = (c: string) => () => { m.getCanvas().style.cursor = c; };
    const capasPunto = this.rol === "alcaldia" ? ["inmuebles-puntos", "inmuebles-clusters"] : [];
    for (const id of [...capasPunto, "zonas-relleno"]) {
      m.on("mouseenter", id, cursor("pointer"));
      m.on("mouseleave", id, cursor(""));
    }
    m.on("mouseleave", "zonas-relleno", () => this.popup.remove());

    if (this.rol === "alcaldia") {
      m.on("click", "inmuebles-clusters", (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const fuente = m.getSource("inmuebles-source") as GeoJSONSource;
        fuente.getClusterExpansionZoom(f.properties!.cluster_id, (err, zoom) => {
          if (!err && zoom != null) m.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as [number, number], zoom: zoom + 0.3 });
        });
      });
      m.on("click", "inmuebles-puntos", (e) => {
        const id = e.features?.[0]?.properties?.id;
        if (id) this.h.onInmueble?.(id);
      });
      m.on("mousemove", "inmuebles-puntos", (e) => this.tooltipInmueble(e));
      m.on("mouseleave", "inmuebles-puntos", () => this.popup.remove());
    }
    m.on("mousemove", "zonas-relleno", (e) => {
      if (capasPunto.length && m.queryRenderedFeatures(e.point, { layers: capasPunto }).length) return;
      const p = e.features?.[0]?.properties;
      if (!p) return;
      const umbral = p.umbral_mm_h ? `<br>Umbral de lluvia: ${p.umbral_mm_h} mm/h` : "";
      this.popup.setLngLat(e.lngLat)
        .setHTML(`<b>${escapar(p.id_zona)} · ${escapar(p.nombre)}</b><br>${escapar(p.nombre_tipo)} · amenaza ${escapar(p.nivel ?? "")}${umbral}`)
        .addTo(m);
    });
    m.on("click", "zonas-relleno", (e) => {
      if (capasPunto.length && m.queryRenderedFeatures(e.point, { layers: capasPunto }).length) return;
      const id = e.features?.[0]?.properties?.id_zona;
      if (id) this.h.onZona?.(id);
    });
    m.on("click", (e) => {
      if (capasPunto.length && m.queryRenderedFeatures(e.point, { layers: capasPunto }).length) return;
      this.h.onClickMapa?.({ lat: e.lngLat.lat, lon: e.lngLat.lng });
    });
  }

  private tooltipInmueble(e: MapLayerMouseEvent) {
    const p = e.features?.[0]?.properties;
    if (!p) return;
    const linea = p.r ? "Reubicado con el plan"
      : `Riesgo ${NOMBRE_NIVEL[p.n as Nivel].toLowerCase()} · ${p.punt}/100${p.pos ? ` · puesto ${p.pos}` : ""}`;
    this.popup.setLngLat((e.features![0].geometry as GeoJSON.Point).coordinates as [number, number])
      .setHTML(`<b>${escapar(p.d)}</b><br>${escapar(p.b)} · ${escapar(p.id)} · ${escapar(p.z)}<br>${linea}`).addTo(this.mapa);
  }

  // --- Zonas de amenaza y cauces --------------------------------------------------------------------------------------
  /** Zonas (polígonos) y cauces (líneas) del reto. colorZona: relleno por zona (vista de lluvia). */
  setAmenazas(g: GeoJSONAmenazas, colorZona?: Record<string, string>, zonaSel: string | null = null) {
    this.zonas = g;
    const zonas = g.features.filter((f) => f.properties.elemento !== "cauce").map((f) => {
      const p = f.properties;
      const sel = zonaSel !== null && p.id_zona === zonaSel;
      const aten = zonaSel !== null && !sel;
      const color = colorZona?.[p.id_zona] ?? COLOR_AMENAZA[p.tipo];
      const op = aten ? 0.06 : sel ? 0.32 : colorZona?.[p.id_zona] ? (p.nivel === "alta" ? 0.42 : 0.28) : 0.18;
      return { ...f, properties: { ...p, _color: color, _borde: color, _op: op, _lop: aten ? 0.3 : 0.9, _sel: sel } };
    });
    (this.mapa.getSource("zonas-source") as GeoJSONSource).setData({ type: "FeatureCollection", features: zonas });
    this.cauces = g.features.filter((f) => f.properties.elemento === "cauce");
    this.pintarCauces();
  }

  private cauces: GeoJSON.Feature[] = [];
  private arroyos: GeoJSON.Feature[] = [];
  /** Arroyos de OpenStreetMap (vista ciudadana). */
  setArroyos(g: GeoJSONArroyos | null) {
    this.arroyos = (g?.features ?? []) as GeoJSON.Feature[];
    this.pintarCauces();
  }
  private pintarCauces() {
    (this.mapa.getSource("cauces-source") as GeoJSONSource).setData({ type: "FeatureCollection", features: [...this.cauces, ...this.arroyos] });
  }

  private padding(extra = 0) {
    const t = areaTapadaDe(this.mapa.getContainer());
    return { top: t.arr + extra, left: t.izq + extra, right: t.der + extra, bottom: t.aba + extra };
  }

  /** Encuadra la zona elegida (o todas, si se quita la selección). */
  enfocarZona(id: string | null) {
    if (!this.zonas) return;
    const feats = this.zonas.features.filter((f) => f.properties.elemento !== "cauce" && (!id || f.properties.id_zona === id));
    const b = limites(feats);
    if (!b) return;
    this.mapa.fitBounds(b, { padding: this.padding(30), maxZoom: id ? 16 : 13.2, duration: 900, pitch: this.mapa.getPitch() });
  }

  // --- Inmuebles (solo Alcaldía) ----------------------------------------------------------------------------------------
  setInmuebles(puntos: PuntoInmueble[], vista: VistaRiesgo, zonaSel: string | null) {
    if (this.rol !== "alcaldia") return; // nunca en la vista ciudadana
    this.puntos = puntos;
    const radio: Record<Nivel, number> = { bajo: 3.5, medio: 4.5, alto: 5.5, critico: 7 };
    const features = puntos.map((p): GeoJSON.Feature => {
      const n = vista === "hoy" ? p.n : p.nd;
      const reubicado = vista === "plan" && p.r;
      return {
        type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] },
        properties: {
          id: p.id, n, d: p.d, b: p.b, z: p.z, r: reubicado, punt: Math.round(vista === "hoy" ? p.p : p.pd), pos: vista === "hoy" ? p.pos : 0,
          _color: reubicado ? "#1a3348" : COLOR_NIVEL[n], _rad: reubicado ? 3 : radio[n],
          _op: zonaSel !== null && p.z !== zonaSel ? 0.25 : 1,
        },
      };
    });
    (this.mapa.getSource("inmuebles-source") as GeoJSONSource).setData({ type: "FeatureCollection", features });
  }

  /** Vuela al inmueble (zoom 17,2, inclinación 45°) dejándolo en el espacio libre entre paneles; al llegar, anillo pulsante. */
  seleccionarInmueble(id: string | null) {
    if (this.rol !== "alcaldia") return;
    this.halo?.remove();
    this.halo = null;
    if (this.esperaHalo) this.mapa.off("moveend", this.esperaHalo); // un vuelo anterior que no terminó
    this.esperaHalo = null;
    this.mapa.setFilter("inmueble-sel", ["==", ["get", "id"], id ?? ""]);
    const p = id ? this.puntos.find((x) => x.id === id) : undefined;
    if (!p) return;
    const ponerHalo = () => {
      this.esperaHalo = null;
      if (this.halo) return;
      const el = document.createElement("div");
      el.innerHTML = '<span class="halo-inmueble"></span>';
      this.halo = new mapboxgl.Marker({ element: el, anchor: "center" }).setLngLat([p.lon, p.lat]).addTo(this.mapa);
    };
    this.esperaHalo = ponerHalo;
    this.mapa.once("moveend", ponerHalo);
    this.mapa.flyTo({ center: [p.lon, p.lat], zoom: 17.2, pitch: 45, duration: 1200, padding: this.padding(), essential: true });
  }

  // --- Reportes ciudadanos: gotas HTML que titilan -------------------------------------------------------------------
  setReportes(reportes: Reporte[], sel: string | null) {
    const vivos = new Set<string>();
    const primera = this.gotas.size === 0 && this.reporteSel === null;
    for (const r of reportes) {
      vivos.add(r.codigo);
      const firma = `${r.estado}|${r.urgente}|${r.descripcion}`;
      const previo = this.gotas.get(r.codigo);
      if (previo && previo.firma === firma) continue;
      previo?.m.remove();
      const el = document.createElement("div");
      el.className = "atlas-gota";
      el.innerHTML = htmlGota(r, !primera && !previo);
      el.title = `${r.codigo} · ${r.nombre_estado}`;
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.h.onReporte?.(r.codigo);
      });
      const m = new mapboxgl.Marker({ element: el, anchor: "bottom" }).setLngLat([r.lon, r.lat]).addTo(this.mapa);
      this.gotas.set(r.codigo, { m, firma });
    }
    for (const [codigo, { m }] of this.gotas) {
      if (!vivos.has(codigo)) {
        m.remove();
        this.gotas.delete(codigo);
      }
    }
    for (const [codigo, { m }] of this.gotas) {
      const el = m.getElement();
      el.querySelector(".gota")?.classList.toggle("sel", codigo === sel);
      el.style.zIndex = codigo === sel ? "3" : "";
    }
    if (sel && sel !== this.reporteSel) {
      const r = reportes.find((x) => x.codigo === sel);
      if (r) this.mapa.flyTo({ center: [r.lon, r.lat], zoom: Math.max(this.mapa.getZoom(), 16), duration: 700, padding: this.padding() });
    }
    this.reporteSel = sel;
  }

  // --- Estaciones de lluvia (vista de alertas) -----------------------------------------------------------------------
  private firmaEstaciones = "";
  setEstaciones(lista: Estacion[]) {
    const firma = JSON.stringify(lista);
    if (firma === this.firmaEstaciones) return;
    this.firmaEstaciones = firma;
    for (const m of this.estaciones) m.remove();
    this.estaciones = lista.map((e) => {
      const el = document.createElement("div");
      el.className = "atlas-estacion";
      el.innerHTML = `<span>${escapar(e.etiqueta)}</span><i aria-hidden="true"></i>`;
      return new mapboxgl.Marker({ element: el, anchor: "bottom", offset: [0, 9] }).setLngLat([e.lon, e.lat]).addTo(this.mapa);
    });
  }

  // --- Vista ciudadana: mis lugares y el punto elegido ---------------------------------------------------------------
  setLugares(lista: LugarMapa[]) {
    for (const m of this.lugares) m.remove();
    this.lugares = lista.map((l) => {
      const el = document.createElement("div");
      el.className = "atlas-lugar";
      el.innerHTML = `<div class="pin-lugar e-${l.estado ?? "sin"}"><span>${escapar(l.nombre)}</span></div>`;
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.h.onLugar?.(l.id);
      });
      return new mapboxgl.Marker({ element: el, anchor: "center" }).setLngLat([l.lon, l.lat]).addTo(this.mapa);
    });
  }

  setPunto(p: { lat: number; lon: number } | null) {
    this.punto?.remove();
    this.punto = null;
    if (!p) return;
    const el = document.createElement("div");
    el.className = "atlas-punto";
    this.punto = new mapboxgl.Marker({ element: el, anchor: "center" }).setLngLat([p.lon, p.lat]).addTo(this.mapa);
  }

  centrar(p: { lat: number; lon: number }) {
    this.mapa.flyTo({ center: [p.lon, p.lat], zoom: Math.max(this.mapa.getZoom(), 15), duration: 700, padding: this.padding() });
  }
}

/** Caja que envuelve las geometrías (polígonos o líneas). */
function limites(feats: GeoJSON.Feature[]): LngLatBoundsLike | null {
  let o = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const recorrer = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      const [x, y] = c as number[];
      o = Math.min(o, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
    } else if (Array.isArray(c)) c.forEach(recorrer);
  };
  for (const f of feats) if (f.geometry && "coordinates" in f.geometry) recorrer(f.geometry.coordinates);
  return o === Infinity ? null : [[o, s], [e, n]];
}
