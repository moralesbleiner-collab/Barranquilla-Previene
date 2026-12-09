import { useEffect, useState } from "react";

/** Motor del mapa que decide el servidor: Mapbox GL (si hay token público) o Leaflet + OpenStreetMap. */
export interface ConfigMapa {
  motor: "mapbox" | "leaflet";
  mapbox_token: string | null;
  estilo: string | null;
}

const LEAFLET: ConfigMapa = { motor: "leaflet", mapbox_token: null, estilo: null };
let promesa: Promise<ConfigMapa> | null = null;
/** Si Mapbox falló una vez (token inválido, sin WebGL, sin red), el resto de la sesión usa Leaflet directamente. */
let falloMapbox = false;

export function configMapa(): Promise<ConfigMapa> {
  promesa ??= fetch("/api/config")
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j?.mapa?.motor === "mapbox" && j.mapa.mapbox_token ? (j.mapa as ConfigMapa) : LEAFLET))
    .catch(() => LEAFLET);
  return promesa;
}

export function marcarFalloMapbox(motivo: unknown) {
  if (!falloMapbox) console.warn("Mapbox no está disponible; se usa Leaflet + OpenStreetMap.", motivo);
  falloMapbox = true;
}

/** null mientras se consulta; después, la configuración efectiva (Leaflet si Mapbox ya falló). */
export function useConfigMapa(): [ConfigMapa | null, () => void] {
  const [c, setC] = useState<ConfigMapa | null>(null);
  useEffect(() => {
    let vivo = true;
    configMapa().then((x) => vivo && setC(falloMapbox ? LEAFLET : x));
    return () => {
      vivo = false;
    };
  }, []);
  const caer = () => setC(LEAFLET);
  return [c, caer];
}
