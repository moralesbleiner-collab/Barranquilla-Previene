import { useEffect, useRef, useState } from "react";
import type { PropsMapaLugares } from "../ciudadano/MapaLugares";
import type { ConfigMapa } from "./config";
import { CambioDeMotor, montarMapa, type MapAdapter } from "../maps/MapProvider";

/** Mapa ciudadano detrás de MapAdapter (hoy Mapbox GL). Rol «ciudadano»: el controlador no crea la fuente de inmuebles (Ley 1581);
 *  solo zonas, cauces, los lugares guardados en este celular y las gotas de los reportes propios. */
export default function MapaLugaresVectorial({
  cfg, onFallo, amenazas, arroyos, lugares, avisos, punto, centro, onPunto, onLugar, reportes, onReporte,
  rutaSegura, onRuta, ubicacion,
}: PropsMapaLugares & { cfg: ConfigMapa; onFallo: () => void }) {
  const caja = useRef<HTMLDivElement>(null);
  const [atlas, setAtlas] = useState<MapAdapter | null>(null);
  const fallo = useRef(onFallo);
  fallo.current = onFallo;

  useEffect(() => {
    let vivo = true;
    let creado: MapAdapter | null = null;
    montarMapa(cfg, caja.current!, "ciudadano")
      .then((a) => {
        if (!vivo) return a.destroy();
        creado = a;
        setAtlas(a);
      })
      .catch((e) => {
        if (!vivo || e instanceof CambioDeMotor) return;
        console.warn("No se pudo montar el mapa vectorial.", e);
        fallo.current();
      });
    return () => {
      vivo = false;
      creado?.destroy();
    };
  }, [cfg.motor]); // eslint-disable-line react-hooks/exhaustive-deps

  const manejadores = useRef({ onPunto, onLugar, onReporte, onRuta });
  manejadores.current = { onPunto, onLugar, onReporte, onRuta };
  useEffect(() => {
    atlas?.setHandlers({
      onClickMapa: (p) => manejadores.current.onPunto(p),
      onLugar: (id) => manejadores.current.onLugar(id),
      onReporte: (c) => manejadores.current.onReporte?.(c),
      onRuta: (id) => manejadores.current.onRuta?.(id),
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
    atlas?.setUbicacion(ubicacion?.p ?? null, ubicacion?.radio_m ?? null);
  }, [atlas, ubicacion?.p, ubicacion?.radio_m]);
  useEffect(() => {
    if (centro) atlas?.centrar(centro);
  }, [atlas, centro]);
  useEffect(() => {
    atlas?.setReportes(reportes ?? [], null);
  }, [atlas, reportes]);
  useEffect(() => {
    atlas?.setRutas(rutaSegura?.rutas ?? [], rutaSegura?.sel ?? null, rutaSegura?.origen ?? null, rutaSegura?.destino ?? null);
  }, [atlas, rutaSegura]);

  return <div ref={caja} className="mapa mapa-vectorial" data-motor={atlas?.proveedor ?? cfg.motor} />;
}
