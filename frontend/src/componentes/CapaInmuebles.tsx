import { useEffect, useRef } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";
import type { Nivel, PuntoInmueble } from "../tipos";
import { NIVELES, NOMBRE_NIVEL } from "../tipos";
import { num } from "../api";
import { COLOR_NIVEL, RADIO_NIVEL, type Vista, volarA } from "./Mapa";

const escaparHtml = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

interface Props {
  puntos: PuntoInmueble[];
  vista: Vista;
  zonaSel: string | null;
  inmuebleSel: string | null;
  onInmueble: (id: string) => void;
}

/**
 * Inmuebles como marcadores de Leaflet creados directamente (sin un componente React por punto),
 * todos en un mismo lienzo. Así el mapa aguanta decenas de miles de construcciones de datos reales.
 */
export default function CapaInmuebles({ puntos, vista, zonaSel, inmuebleSel, onInmueble }: Props) {
  const mapa = useMap();
  const lienzo = useRef(L.canvas({ padding: 0.3, tolerance: 4 }));
  const alTocar = useRef(onInmueble);
  alTocar.current = onInmueble;
  const ultimos = useRef(puntos);
  ultimos.current = puntos;

  // Al elegir un inmueble: acercamiento suave al área libre del mapa y, al llegar, un halo que pulsa sobre el pin.
  useEffect(() => {
    if (!inmuebleSel) return;
    const p = ultimos.current.find((x) => x.id === inmuebleSel);
    if (!p) return;
    let halo: L.Marker | null = null;
    const ponerHalo = () => {
      if (halo) return;
      halo = L.marker([p.lat, p.lon], {
        icon: L.divIcon({ className: "", html: '<span class="halo-inmueble"></span>', iconSize: [44, 44], iconAnchor: [22, 22] }),
        interactive: false, keyboard: false, zIndexOffset: -100,
      }).addTo(mapa);
    };
    mapa.once("moveend", ponerHalo);
    const respaldo = window.setTimeout(ponerHalo, 1500); // por si el mapa ya estaba ahí y no hubo movimiento
    volarA(mapa, [p.lat, p.lon], 17, 1.1);
    return () => {
      mapa.off("moveend", ponerHalo);
      window.clearTimeout(respaldo);
      halo?.remove();
    };
  }, [mapa, inmuebleSel]);

  useEffect(() => {
    const nivelDe = (p: PuntoInmueble): Nivel => (vista === "hoy" ? p.n : p.nd);
    const ordenados = [...puntos].sort((a, b) => NIVELES.indexOf(nivelDe(a)) - NIVELES.indexOf(nivelDe(b)));
    const grupo = L.layerGroup();
    for (const p of ordenados) {
      const n = nivelDe(p);
      const reubicado = vista === "plan" && p.r;
      const atenuado = zonaSel !== null && p.z !== zonaSel;
      const sel = p.id === inmuebleSel;
      const m = L.circleMarker([p.lat, p.lon], {
        renderer: lienzo.current,
        radius: reubicado ? 4 : RADIO_NIVEL[n] + (sel ? 3 : 0),
        // Sobre el mapa claro: canto blanco; el inmueble activo lleva un canto oscuro (--tp-text-primary) y el
        // reubicado queda en gris neutro (--tp-unknown).
        color: sel ? "#0C2545" : "#FFFFFF",
        weight: sel ? 3 : 1.5,
        fillColor: reubicado ? "#8C9AAA" : COLOR_NIVEL[n],
        fillOpacity: atenuado ? 0.18 : reubicado ? 0.6 : 0.95,
        opacity: atenuado ? 0.25 : 1,
      });
      m.on("click", () => alTocar.current(p.id));
      m.on("mouseover", () => {
        m.bindTooltip(
          `<b>${escaparHtml(p.d)}</b><br>${escaparHtml(p.b)} · ${p.id} · ${p.z}<br>${reubicado ? "Reubicado con el plan"
            : `Riesgo ${NOMBRE_NIVEL[n].toLowerCase()} · ${num(vista === "hoy" ? p.p : p.pd)}/100${vista === "hoy" ? ` · puesto ${p.pos}` : ""}`}`,
          { direction: "top", offset: [0, -6] },
        ).openTooltip();
      });
      m.on("mouseout", () => m.unbindTooltip());
      grupo.addLayer(m);
    }
    grupo.addTo(mapa);
    return () => {
      grupo.remove();
    };
  }, [mapa, puntos, vista, zonaSel, inmuebleSel]);

  return null;
}
