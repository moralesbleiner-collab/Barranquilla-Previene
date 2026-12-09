import { useEffect, useRef, useState } from "react";
import type { PropsMapa } from "../componentes/Mapa";
import { AtlasController } from "./AtlasController";
import { marcarFalloMapbox } from "./config";

/** Mapa de la oficina con Mapbox GL (rol Alcaldía): zonas, cauces, inmuebles en clústeres GPU y gotas de reportes. */
export default function MapaVectorial({
  token, estilo, onFallo, amenazas, puntos = [], vista = "hoy", zonaSel = null, inmuebleSel = null, onInmueble, onZona,
  colorZona, reportes, reporteSel = null, onReporte, estaciones,
}: PropsMapa & { token: string; estilo: string; onFallo: () => void }) {
  const caja = useRef<HTMLDivElement>(null);
  const [atlas, setAtlas] = useState<AtlasController | null>(null);
  const fallo = useRef(onFallo);
  fallo.current = onFallo;

  useEffect(() => {
    let vivo = true;
    let creado: AtlasController | null = null;
    AtlasController.mount(caja.current!, { token, estilo, rol: "alcaldia" })
      .then((a) => {
        if (!vivo) return a.destroy();
        creado = a;
        setAtlas(a);
      })
      .catch((e) => {
        if (!vivo) return;
        marcarFalloMapbox(e);
        fallo.current();
      });
    return () => {
      vivo = false;
      creado?.destroy();
    };
  }, [token, estilo]);

  // Los manejadores cambian en cada render; el controlador siempre llama a la versión más reciente.
  const manejadores = useRef({ onInmueble, onZona, onReporte });
  manejadores.current = { onInmueble, onZona, onReporte };
  useEffect(() => {
    atlas?.setHandlers({
      onInmueble: (id) => manejadores.current.onInmueble?.(id),
      onZona: (id) => manejadores.current.onZona?.(id),
      onReporte: (c) => manejadores.current.onReporte?.(c),
    });
  }, [atlas]);

  useEffect(() => {
    if (atlas && amenazas) atlas.setAmenazas(amenazas, colorZona, zonaSel);
  }, [atlas, amenazas, colorZona, zonaSel]);
  useEffect(() => {
    if (atlas && amenazas) atlas.enfocarZona(zonaSel);
  }, [atlas, amenazas, zonaSel]);
  const conInmuebles = !!onInmueble;
  useEffect(() => {
    atlas?.setInmuebles(conInmuebles ? puntos : [], vista, zonaSel);
  }, [atlas, puntos, vista, zonaSel, conInmuebles]);
  useEffect(() => {
    atlas?.seleccionarInmueble(inmuebleSel);
  }, [atlas, inmuebleSel]);
  const conReportes = !!(reportes && onReporte);
  useEffect(() => {
    atlas?.setReportes(conReportes ? reportes! : [], reporteSel);
  }, [atlas, reportes, reporteSel, conReportes]);
  useEffect(() => {
    atlas?.setEstaciones(estaciones ?? []);
  }, [atlas, estaciones]);

  return <div ref={caja} className="mapa mapa-vectorial" data-motor="mapbox" />;
}
