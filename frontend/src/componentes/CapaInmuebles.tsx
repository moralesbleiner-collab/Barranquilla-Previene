import { useEffect, useRef } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";
import type { Nivel, PuntoInmueble } from "../tipos";
import { NIVELES, NOMBRE_NIVEL } from "../tipos";
import { num } from "../api";
import { COLOR_NIVEL, RADIO_NIVEL, type Vista } from "./Mapa";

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
        // Sobre el atlas oscuro: contorno oscuro; el inmueble activo lleva halo claro.
        color: sel ? "#eaf5fd" : reubicado ? "#8fa5b6" : "#0b1f30",
        weight: sel ? 3 : 1.5,
        fillColor: reubicado ? "#1a3348" : COLOR_NIVEL[n],
        fillOpacity: atenuado ? 0.18 : reubicado ? 0.6 : 0.95,
        opacity: atenuado ? 0.25 : 1,
      });
      m.on("click", () => alTocar.current(p.id));
      m.on("mouseover", () => {
        m.bindTooltip(
          `<b>${p.id}</b> · ${p.b} · ${p.z}<br>${reubicado ? "Reubicado con el plan"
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
