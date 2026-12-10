import { useEffect, useMemo, useState } from "react";

/** Motor del mapa: Google Maps (MAP_PROVIDER=google con clave), Mapbox GL (token público) o Leaflet + OpenStreetMap. */
export type MotorMapa = "google" | "mapbox" | "leaflet";

export interface ConfigMapa {
  motor: MotorMapa;
  /** MAP_PROVIDER efectivo del servidor: elige el adaptador de búsqueda (maps/RoutingProvider). Las rutas siempre las
   *  pide el servidor, que también pasa a Mapbox solo si Google falla. */
  proveedor: "google" | "mapbox";
  mapbox_token: string | null;
  google_maps_key: string | null;
  estilo: string | null;
}

const VACIA: ConfigMapa = { motor: "leaflet", proveedor: "mapbox", mapbox_token: null, google_maps_key: null, estilo: null };
let promesa: Promise<ConfigMapa> | null = null;
// Si un motor falló una vez (clave inválida, sin cuota, API no habilitada, sin WebGL, sin red), el resto de la sesión
// se usa el siguiente: Google → Mapbox → Leaflet. Los mapas montados se enteran y se vuelven a montar.
let falloGoogle = false;
let falloMapbox = false;
const oyentes = new Set<() => void>();

export function configMapa(): Promise<ConfigMapa> {
  promesa ??= fetch("/api/config")
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j?.mapa ? { ...VACIA, ...(j.mapa as Partial<ConfigMapa>) } : VACIA))
    .catch(() => VACIA);
  return promesa;
}

/** La configuración con los motores que ya fallaron descartados. */
export function efectiva(c: ConfigMapa): ConfigMapa {
  let motor = c.motor;
  if (motor === "google" && (falloGoogle || !c.google_maps_key)) motor = "mapbox";
  if (motor === "mapbox" && (falloMapbox || !c.mapbox_token || !c.estilo)) motor = "leaflet";
  return { ...c, motor };
}

function avisar() {
  for (const f of oyentes) f();
}

export function marcarFalloGoogle(motivo: unknown) {
  if (falloGoogle) return;
  console.warn("Google Maps no está disponible; se usa Mapbox.", motivo);
  falloGoogle = true;
  avisar();
}

export function marcarFalloMapbox(motivo: unknown) {
  if (falloMapbox) return;
  console.warn("Mapbox no está disponible; se usa Leaflet + OpenStreetMap.", motivo);
  falloMapbox = true;
  avisar();
}

/** null mientras se consulta; después, la configuración efectiva. `caer` descarta el motor actual (falló al montar). */
export function useConfigMapa(): [ConfigMapa | null, () => void] {
  const [base, setBase] = useState<ConfigMapa | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let vivo = true;
    configMapa().then((x) => vivo && setBase(x));
    const oyente = () => setVersion((v) => v + 1);
    oyentes.add(oyente);
    return () => {
      vivo = false;
      oyentes.delete(oyente);
    };
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- version cambia cuando un motor falla
  const c = useMemo(() => (base ? efectiva(base) : null), [base, version]);
  const caer = () => {
    if (c?.motor === "google") marcarFalloGoogle("no se pudo montar el mapa");
    else marcarFalloMapbox("no se pudo montar el mapa");
  };
  return [c, caer];
}
