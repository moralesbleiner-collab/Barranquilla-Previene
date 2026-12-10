/** AtlasController: motor vectorial del mapa con Mapbox GL JS v3 (mapa claro y desaturado, tema «Ciudad clara»).
 *  Desacoplado de React: los componentes lo montan y le pasan datos; él maneja fuentes, capas y marcadores.
 *  Privacidad (Ley 1581): con rol "ciudadano" la fuente de inmuebles no existe ni se registra. */
import mapboxgl from "mapbox-gl";
import type { GeoJSONSource, LngLatBoundsLike, Map as MapaGL, MapLayerMouseEvent, Marker } from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { COLOR_AMENAZA, COLOR_NIVEL } from "../componentes/Mapa";
import { htmlGota } from "../componentes/Reportes";
import { CATEGORIA_AYUDA, COLOR_BORDE_RUTA, colorRuta, distancia } from "../componentes/PuntosAyuda";
import type { PuntoAyuda, RutaAyuda } from "../api_ayuda";
import type { Aviso, GeoJSONAmenazas, GeoJSONArroyos, Nivel, PuntoInmueble, Reporte } from "../tipos";
import { NOMBRE_NIVEL } from "../tipos";
import { areaTapadaDe } from "./encuadre";
import { elementoReporteEnVia, type ReporteEnVia } from "../maps/reportesEnVia";
import type { Caja, DestinoMapa, MapAdapter, Margen, Punto } from "../maps/MapProvider";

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
  onRuta?: (id: string) => void;
}

/** Ruta de la vista ciudadana («Ruta segura»): una de hasta tres alternativas. */
export interface RutaMapa {
  id: string; minutos: number; geometria: { type: "LineString"; coordinates: [number, number][] };
  /** Reportes vigentes sobre la ruta: se dibujan mientras esté elegida, aunque la capa de reportes esté apagada. */
  reportes_en_via?: ReporteEnVia[];
}

export interface Estacion { id: string; lat: number; lon: number; etiqueta: string }
export interface LugarMapa { id: string; nombre: string; lat: number; lon: number; estado?: Aviso["estado"] }

const CENTRO: [number, number] = [-74.805, 10.975];
// Tonos del mapa claro (tema «Ciudad clara»): tierra = --tp-atlas-bg, cauce = --tp-stream, selección = --tp-primary.
const TINTA = { agua: "#D3E4F0", tierra: "#EEF3F7", edificios: "#DCE4EC", niebla: "#F8FAFC", cauce: "#4BA3CC", sel: "#0064CB",
  etiqueta: "#566A80", via: "#FFFFFF" };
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

export class AtlasController implements MapAdapter {
  readonly proveedor = "mapbox" as const;
  readonly rol: Rol;
  readonly mapa: MapaGL;
  private h: Manejadores = {};
  private popup: mapboxgl.Popup;
  private gotas = new Map<string, { m: Marker; firma: string }>();
  private reporteSel: string | null = null;
  private estaciones: Marker[] = [];
  private lugares: Marker[] = [];
  private punto: Marker | null = null;
  private ayuda: Marker[] = [];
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
    for (const m of [...this.estaciones, ...this.lugares, ...this.marcasRuta]) m.remove();
    this.punto?.remove();
    this.halo?.remove();
    this.popup.remove();
    this.mapa.remove();
  }

  setHandlers(h: Manejadores) {
    this.h = h;
  }

  // --- Estilo: agua y tierra claras, vías blancas, etiquetas legibles, edificios 3D y bruma clara -------------------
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
        // Vías blancas y etiquetas en tonos de texto de la guía con halo blanco: el estilo base puede ser oscuro.
        else if (capa.type === "line" && /^(road|bridge|tunnel)/.test(capa.id) && !/(rail|path|steps|pedestrian)/.test(capa.id))
          m.setPaintProperty(capa.id, "line-color", TINTA.via);
        else if (capa.type === "symbol" && (capa.layout as { "text-field"?: unknown })?.["text-field"]) {
          m.setPaintProperty(capa.id, "text-color", TINTA.etiqueta);
          m.setPaintProperty(capa.id, "text-halo-color", "#FFFFFF");
        }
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
    m.setFog({ color: TINTA.niebla, "high-color": "#EAF3FB", "horizon-blend": 0.08, "space-color": "#EAF3FB", "star-intensity": 0 });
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
        "circle-color": "#FFFFFF", "circle-opacity": 0.94,
        "circle-radius": ["step", ["get", "point_count"], 15, 20, 19, 80, 24, 200, 29],
        "circle-stroke-width": 2,
        "circle-stroke-color": ["case", [">", ["get", "crit"], 0], COLOR_NIVEL.critico, [">", ["get", "alto"], 0], COLOR_NIVEL.alto, TINTA.sel],
      } });
    m.addLayer({ id: "inmuebles-conteo", type: "symbol", source: "inmuebles-source", filter: ["has", "point_count"],
      layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 12, "text-allow-overlap": true,
        "text-font": ["DIN Pro Medium", "Arial Unicode MS Regular"] },
      paint: { "text-color": "#0C2545" } });
    m.addLayer({ id: "inmuebles-puntos", type: "circle", source: "inmuebles-source", filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-color": ["get", "_color"],
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, ["get", "_rad"], 17, ["*", ["get", "_rad"], 1.7]],
        "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.5,
        "circle-opacity": ["get", "_op"], "circle-stroke-opacity": ["get", "_op"],
      } });
    m.addLayer({ id: "inmueble-sel", type: "circle", source: "inmuebles-source", filter: ["==", ["get", "id"], ""],
      paint: { "circle-color": "rgba(0,0,0,0)", "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 9, 17, 15],
        "circle-stroke-color": "#0C2545", "circle-stroke-width": 3 } });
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
      // Un toque sobre una ruta alternativa la elige (no fija un punto en el mapa).
      if (m.getLayer("rs-toque")) {
        const f = m.queryRenderedFeatures(e.point, { layers: ["rs-toque"] })[0];
        if (f?.properties?.id) {
          this.h.onRuta?.(String(f.properties.id));
          return;
        }
      }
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
          _color: reubicado ? "#8C9AAA" : COLOR_NIVEL[n], _rad: reubicado ? 3 : radio[n],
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

  // --- Puntos seguros y ruta de evacuación a pie (ficha del inmueble) ------------------------------------------------
  private firmaAyuda = "";
  /** Reportes vigentes sobre una ruta: ícono con halo de advertencia y etiqueta al tocarlo. */
  private marcasEnVia(lista: ReporteEnVia[] | undefined): Marker[] {
    return (lista ?? []).map((r) => new mapboxgl.Marker({ element: elementoReporteEnVia(r), anchor: "center" })
      .setLngLat([r.lng, r.lat]).addTo(this.mapa));
  }

  setAyuda(puntos: PuntoAyuda[], ruta: RutaAyuda | null) {
    const firma = JSON.stringify([puntos.map((p) => p.id), ruta?.destino?.id ?? null, ruta?.geometria?.coordinates.length ?? 0,
      (ruta?.reportes_en_via ?? []).map((r) => r.id)]);
    if (firma === this.firmaAyuda) return;
    this.firmaAyuda = firma;
    const m = this.mapa;
    const linea: GeoJSON.FeatureCollection = ruta?.disponible && ruta.geometria
      ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: ruta.geometria, properties: { _color: colorRuta(ruta) } }] }
      : VACIO;
    const fuente = m.getSource("ayuda-ruta-source") as GeoJSONSource | undefined;
    if (fuente) fuente.setData(linea);
    else {
      m.addSource("ayuda-ruta-source", { type: "geojson", data: linea });
      m.addLayer({ id: "ayuda-ruta-contorno", type: "line", source: "ayuda-ruta-source",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": COLOR_BORDE_RUTA, "line-width": 8, "line-opacity": 0.9 } });
      m.addLayer({ id: "ayuda-ruta-linea", type: "line", source: "ayuda-ruta-source",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "_color"], "line-width": 4.5 } });
    }
    for (const x of this.ayuda) x.remove();
    this.ayuda = puntos.map((p) => {
      const c = CATEGORIA_AYUDA[p.categoria] ?? { sigla: "?", color: "#b4e5ff" };
      // Mapbox mueve el contenedor con transform; la marca va dentro para conservar su escala de destino.
      const el = document.createElement("div");
      const marca = document.createElement("span");
      marca.className = `marca-ayuda${ruta?.destino?.id === p.id ? " destino" : ""}`;
      marca.style.setProperty("--color-ayuda", c.color);
      marca.textContent = c.sigla;
      el.appendChild(marca);
      el.title = `${p.nombre ?? p.rotulo} · ${p.rotulo}${p.distancia_m !== undefined ? ` · ${distancia(p.distancia_m)}` : ""}`;
      return new mapboxgl.Marker({ element: el, anchor: "center" }).setLngLat([p.lon, p.lat]).addTo(m);
    });
    if (linea.features.length) this.ayuda.push(...this.marcasEnVia(ruta!.reportes_en_via));
    if (linea.features.length) {
      const caja = limites(linea.features);
      // Vista cenital: con la cámara inclinada (al elegir un inmueble) el encuadre no alcanza a mostrar la ruta entera.
      if (caja) {
        // Al menos 80 px por lado y 380 a la izquierda (panel lateral); más si la barra, el panel o la leyenda tapan más.
        const t = this.padding(40);
        const fijo = { top: Math.max(80, t.top), bottom: Math.max(80, t.bottom), left: Math.max(380, t.left), right: Math.max(80, t.right) };
        const { clientWidth: w, clientHeight: h } = m.getContainer();
        const cabe = w - fijo.left - fijo.right >= 160 && h - fijo.top - fijo.bottom >= 160;
        const padding = cabe ? fijo : t; // en pantallas angostas (celular) el margen fijo no deja lugar
        encuadrar(m, caja, padding, 17);
      }
    }
  }

  // --- Vista ciudadana: ruta segura (hasta 3 rutas; la elegida resaltada) -------------------------------------------
  private marcasRuta: Marker[] = [];
  private firmaRutas = "";

  setRutas(rutas: RutaMapa[], sel: string | null, origen: Punto | null, destino: DestinoMapa | null) {
    const m = this.mapa;
    const datos: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      // La elegida va al final para quedar encima de las alternativas.
      features: [...rutas].sort((a, b) => Number(a.id === sel) - Number(b.id === sel))
        .map((r) => ({ type: "Feature", geometry: r.geometria, properties: { id: r.id, sel: r.id === sel } })),
    };
    const fuente = m.getSource("rs-source") as GeoJSONSource | undefined;
    if (fuente) fuente.setData(datos);
    else {
      m.addSource("rs-source", { type: "geojson", data: datos });
      const redondo = { "line-cap": "round", "line-join": "round" } as const;
      m.addLayer({ id: "rs-alternativas", type: "line", source: "rs-source", filter: ["!", ["get", "sel"]], layout: redondo,
        paint: { "line-color": "#8C9AAA", "line-opacity": 0.75, "line-width": 4 } });
      m.addLayer({ id: "rs-borde", type: "line", source: "rs-source", filter: ["get", "sel"], layout: redondo,
        paint: { "line-color": "#FFFFFF", "line-width": 8 } });
      m.addLayer({ id: "rs-linea", type: "line", source: "rs-source", filter: ["get", "sel"], layout: redondo,
        paint: { "line-color": "#2FA98C", "line-width": 4.5 } });
      // Franja invisible y ancha para tocar las alternativas con el dedo.
      m.addLayer({ id: "rs-toque", type: "line", source: "rs-source", filter: ["!", ["get", "sel"]], layout: redondo,
        paint: { "line-color": "#000", "line-width": 22, "line-opacity": 0 } });
      m.on("mouseenter", "rs-toque", () => { m.getCanvas().style.cursor = "pointer"; });
      m.on("mouseleave", "rs-toque", () => { m.getCanvas().style.cursor = ""; });
    }

    for (const x of this.marcasRuta) x.remove();
    this.marcasRuta = [];
    const marca = (el: HTMLElement, p: Punto, anchor: "center" | "bottom") => {
      this.marcasRuta.push(new mapboxgl.Marker({ element: el, anchor }).setLngLat([p.lon, p.lat]).addTo(m));
    };
    // Burbujas de tiempo en puntos distintos de cada ruta, para que no se tapen entre sí.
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
      this.marcasRuta.push(new mapboxgl.Marker({ element: el, anchor: "center" }).setLngLat(c).addTo(m));
    });
    // Los reportes que le suman minutos a la ruta elegida se ven siempre sobre ella, aunque la capa de reportes esté apagada.
    this.marcasRuta.push(...this.marcasEnVia(rutas.find((r) => r.id === sel)?.reportes_en_via));
    if (origen) {
      // Punto blanco con centro verde y halo, exactamente sobre el origen (la ruta sale de aquí).
      const el = document.createElement("div");
      el.className = "marca-origen";
      el.title = "Origen";
      marca(el, origen, "center");
    }
    if (destino) {
      const el = document.createElement("div");
      if (destino.sigla) {
        // Destino que es un punto de ayuda: la misma marca (H, E, P…) del mapa, resaltada.
        const s = document.createElement("span");
        s.className = "marca-ayuda destino";
        s.style.setProperty("--color-ayuda", destino.color ?? "#b4e5ff");
        s.textContent = destino.sigla;
        el.appendChild(s);
        marca(el, destino, "center");
      } else {
        el.className = "marca-destino";
        marca(el, destino, "bottom");
      }
    }

    // Encuadre: solo cuando cambian las rutas (elegir otra no mueve la cámara).
    const firma = JSON.stringify(rutas.map((r) => [r.id, r.geometria.coordinates.length, r.geometria.coordinates[1]]));
    if (firma === this.firmaRutas) return;
    this.firmaRutas = firma;
    const caja = limites(datos.features.length ? datos.features : [origen, destino].filter(Boolean).map((p) => ({
      type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [p!.lon, p!.lat] } }) as GeoJSON.Feature));
    if (!caja || !rutas.length) return;
    const t = this.padding(28);
    // La barra de secciones flota abajo (unos 90 px) y los controles del mapa a la derecha.
    const padding = { top: Math.max(70, t.top), bottom: Math.max(90, t.bottom), left: Math.max(40, t.left), right: Math.max(60, t.right) };
    encuadrar(m, caja, padding, 17);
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

  private gps: Marker | null = null;
  /** Punto azul (ubicación GPS) y, al reportar, el círculo de radioM metros que se puede reportar. */
  setUbicacion(p: Punto | null, radioM: number | null) {
    const m = this.mapa;
    if (p) {
      if (!this.gps) {
        const el = document.createElement("div");
        el.className = "atlas-gps";
        el.title = "Tu ubicación";
        this.gps = new mapboxgl.Marker({ element: el, anchor: "center" }).setLngLat([p.lon, p.lat]).addTo(m);
      } else this.gps.setLngLat([p.lon, p.lat]);
    } else {
      this.gps?.remove();
      this.gps = null;
    }
    const datos: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: p && radioM ? [circuloGeo(p, radioM)] : [] };
    const fuente = m.getSource("gps-radio-source") as GeoJSONSource | undefined;
    if (fuente) fuente.setData(datos);
    else {
      m.addSource("gps-radio-source", { type: "geojson", data: datos });
      m.addLayer({ id: "gps-radio-relleno", type: "fill", source: "gps-radio-source", paint: { "fill-color": "#0064CB", "fill-opacity": 0.1 } });
      m.addLayer({ id: "gps-radio-borde", type: "line", source: "gps-radio-source",
        paint: { "line-color": "#0064CB", "line-width": 1.5, "line-opacity": 0.6, "line-dasharray": [2, 2] } });
    }
  }

  flyTo(p: Punto, zoom = 15) {
    this.mapa.flyTo({ center: [p.lon, p.lat], zoom, duration: 700, padding: this.padding() });
  }

  fitBounds(c: Caja, margen: Partial<Margen> = {}) {
    const t = this.padding(28);
    const padding = { top: Math.max(margen.top ?? 0, t.top), bottom: Math.max(margen.bottom ?? 0, t.bottom),
      left: Math.max(margen.left ?? 0, t.left), right: Math.max(margen.right ?? 0, t.right) };
    encuadrar(this.mapa, [[c.oeste, c.sur], [c.este, c.norte]], padding, 17);
  }

  pickLocationOnMap(senal?: AbortSignal): Promise<Punto> {
    const m = this.mapa;
    return new Promise((ok, falla) => {
      const lienzo = m.getCanvas();
      const antes = lienzo.style.cursor;
      lienzo.style.cursor = "crosshair";
      const fin = () => {
        lienzo.style.cursor = antes;
        m.off("click", toque);
        senal?.removeEventListener("abort", cancelar);
      };
      const toque = (e: mapboxgl.MapMouseEvent) => {
        fin();
        ok({ lat: e.lngLat.lat, lon: e.lngLat.lng });
      };
      const cancelar = () => {
        fin();
        falla(new DOMException("Cancelado", "AbortError"));
      };
      senal?.addEventListener("abort", cancelar);
      m.once("click", toque);
    });
  }

  centrar(p: { lat: number; lon: number }) {
    this.mapa.flyTo({ center: [p.lon, p.lat], zoom: Math.max(this.mapa.getZoom(), 15), duration: 700, padding: this.padding() });
  }
}

/**
 * Vista cenital que muestra la caja completa dentro del área libre (sin los márgenes tapados por paneles).
 * cameraForBounds da el zoom correcto con márgenes desiguales, pero deja el centro en el medio de la caja; aquí se
 * corre el centro hacia el lado libre. El margen no se pasa a flyTo para no aplicarlo dos veces.
 */
function encuadrar(m: MapaGL, caja: LngLatBoundsLike, padding: { top: number; bottom: number; left: number; right: number },
  maxZoom: number) {
  const camara = m.cameraForBounds(caja, { padding, maxZoom, pitch: 0, bearing: 0 });
  if (!camara || camara.zoom === undefined) return;
  const [[o, s], [e, n]] = caja as [[number, number], [number, number]];
  const mundo = 512 * 2 ** camara.zoom;
  const c = mapboxgl.MercatorCoordinate.fromLngLat([(o + e) / 2, (s + n) / 2]);
  const dx = (padding.left - padding.right) / 2;
  const dy = (padding.top - padding.bottom) / 2;
  const centro = new mapboxgl.MercatorCoordinate(c.x - dx / mundo, c.y - dy / mundo).toLngLat();
  m.flyTo({ center: centro, zoom: camara.zoom, pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 },
    duration: 900, essential: true });
}

/** Punto a la fracción `t` del largo de la línea (en grados; basta para ubicar una etiqueta). */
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

/** Polígono de un círculo de `radioM` metros alrededor de `p` (64 lados). */
export function circuloGeo(p: Punto, radioM: number): GeoJSON.Feature<GeoJSON.Polygon> {
  const dLat = radioM / 111_320;
  const dLon = radioM / (111_320 * Math.cos((p.lat * Math.PI) / 180));
  const anillo = Array.from({ length: 65 }, (_, k) => {
    const a = (k / 64) * 2 * Math.PI;
    return [p.lon + dLon * Math.cos(a), p.lat + dLat * Math.sin(a)];
  });
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [anillo] } };
}
