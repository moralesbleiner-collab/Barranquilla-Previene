import { useEffect, useRef, useState } from "react";
import type { PropsMapaLugares } from "../ciudadano/MapaLugares";
import { AtlasController } from "./AtlasController";
import { marcarFalloMapbox } from "./config";

/** Mapa ciudadano con Mapbox GL. Rol «ciudadano»: el controlador no crea la fuente de inmuebles (Ley 1581);
 *  solo zonas, cauces, los lugares guardados en este celular y las gotas de los reportes propios. */
export default function MapaLugaresVectorial({
  token, estilo, onFallo, amenazas, arroyos, lugares, avisos, punto, centro, onPunto, onLugar, reportes, onReporte,
}: PropsMapaLugares & { token: string; estilo: string; onFallo: () => void }) {
  const caja = useRef<HTMLDivElement>(null);
  const [atlas, setAtlas] = useState<AtlasController | null>(null);
  const fallo = useRef(onFallo);
  fallo.current = onFallo;

  useEffect(() => {
    let vivo = true;
    let creado: AtlasController | null = null;
    AtlasController.mount(caja.current!, { token, estilo, rol: "ciudadano" })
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

  const manejadores = useRef({ onPunto, onLugar, onReporte });
  manejadores.current = { onPunto, onLugar, onReporte };
  useEffect(() => {
    atlas?.setHandlers({
      onClickMapa: (p) => manejadores.current.onPunto(p),
      onLugar: (id) => manejadores.current.onLugar(id),
      onReporte: (c) => manejadores.current.onReporte?.(c),
    });
  }, [atlas]);

  useEffect(() => {
    if (atlas && amenazas) atlas.setAmenazas(amenazas);
  }, [atlas, amenazas]);
  useEffect(() => {
    atlas?.setArroyos(arroyos);
  }, [atlas, arroyos]);
  useEffect(() => {
    atlas?.setLugares(lugares.map((l) => ({ ...l, estado: avisos.find((a) => a.id === l.id)?.estado })));
  }, [atlas, lugares, avisos]);
  useEffect(() => {
    atlas?.setPunto(punto);
  }, [atlas, punto]);
  useEffect(() => {
    if (centro) atlas?.centrar(centro);
  }, [atlas, centro]);
  useEffect(() => {
    atlas?.setReportes(reportes ?? [], null);
  }, [atlas, reportes]);

  return <div ref={caja} className="mapa mapa-vectorial" data-motor="mapbox" />;
}
