/** Lista priorizada de inmuebles con filtros (localidad, barrio, zona, tipo, nivel), mapa y ficha. */
import { useMemo, useState } from "react";
import { api, num } from "../api";
import Mapa, { type Vista } from "../componentes/Mapa";
import type { GeoJSONAmenazas, Nivel, PuntoInmueble, TipoAmenaza } from "../tipos";
import { NIVELES, NOMBRE_NIVEL, NOMBRE_TIPO, TIPOS } from "../tipos";
import { Chip, Leyenda } from "./comunes";
import Ficha from "./Ficha";

type Filtros = { localidad: string; barrio: string; zona: string; tipo: string; nivel: string; especial: string };
const VACIOS: Filtros = { localidad: "", barrio: "", zona: "", tipo: "", nivel: "", especial: "" };
const PASO = 60;

const unicos = (xs: string[]) => [...new Set(xs)].sort((a, b) => a.localeCompare(b, "es"));

export default function Priorizacion({ puntos, amenazas, sel, onSel, onCambio }: {
  puntos: PuntoInmueble[];
  amenazas: GeoJSONAmenazas | null;
  sel: string | null;
  onSel: (id: string | null) => void;
  onCambio: () => void;
}) {
  const [f, setF] = useState<Filtros>(VACIOS);
  const [vista, setVista] = useState<Vista>("hoy");
  const [mostrar, setMostrar] = useState(PASO);
  const [error, setError] = useState<string | null>(null);

  const localidades = useMemo(() => unicos(puntos.map((p) => p.l)), [puntos]);
  const barrios = useMemo(() => unicos(puntos.filter((p) => !f.localidad || p.l === f.localidad).map((p) => p.b)),
    [puntos, f.localidad]);
  const zonas = useMemo(() => unicos(puntos.filter((p) => !f.localidad || p.l === f.localidad).map((p) => p.z)),
    [puntos, f.localidad]);

  const filtrados = useMemo(() => puntos.filter((p) =>
    (!f.localidad || p.l === f.localidad) && (!f.barrio || p.b === f.barrio) && (!f.zona || p.z === f.zona)
    && (!f.tipo || p.t === f.tipo) && (!f.nivel || p.n === f.nivel)
    && (f.especial === "" || (f.especial === "nuevas" && p.nueva) || (f.especial === "faltantes" && p.f)
      || (f.especial === "sin_visita" && p.sv) || (f.especial === "vulnerables" && p.vul > 0))), [puntos, f]);

  const totales = useMemo(() => ({
    personas: filtrados.reduce((s, p) => s + p.per, 0),
    vulnerables: filtrados.reduce((s, p) => s + p.vul, 0),
    criticos: filtrados.filter((p) => p.n === "critico").length,
  }), [filtrados]);

  const poner = (k: keyof Filtros, v: string) => {
    setMostrar(PASO);
    setF((x) => ({ ...x, [k]: v, ...(k === "localidad" ? { barrio: "", zona: "" } : {}) }));
  };
  const descargar = () => {
    setError(null);
    const { especial: _e, ...resto } = f;
    api.descargarPriorizacion(Object.fromEntries(Object.entries(resto).filter(([, v]) => v)))
      .catch((e) => setError(String(e.message ?? e)));
  };
  const hayFiltro = Object.values(f).some(Boolean);

  return (
    <div className="cuerpo">
      <aside className="panel">
        {sel ? (
          <Ficha id={sel} onCerrar={() => onSel(null)} onCambio={onCambio} />
        ) : (
          <>
            <h2>Lista priorizada de inmuebles</h2>
            <div className="filtros-grid">
              <select value={f.localidad} onChange={(e) => poner("localidad", e.target.value)} aria-label="Localidad">
                <option value="">Todas las localidades</option>
                {localidades.map((x) => <option key={x}>{x}</option>)}
              </select>
              <select value={f.barrio} onChange={(e) => poner("barrio", e.target.value)} aria-label="Barrio">
                <option value="">Todos los barrios</option>
                {barrios.map((x) => <option key={x}>{x}</option>)}
              </select>
              <select value={f.zona} onChange={(e) => poner("zona", e.target.value)} aria-label="Zona">
                <option value="">Todas las zonas</option>
                {zonas.map((x) => <option key={x}>{x}</option>)}
              </select>
              <select value={f.tipo} onChange={(e) => poner("tipo", e.target.value)} aria-label="Tipo de amenaza">
                <option value="">Todas las amenazas</option>
                {TIPOS.map((t) => <option key={t} value={t}>{NOMBRE_TIPO[t]}</option>)}
              </select>
              <select value={f.nivel} onChange={(e) => poner("nivel", e.target.value)} aria-label="Nivel de riesgo">
                <option value="">Todos los niveles</option>
                {[...NIVELES].reverse().map((n) => <option key={n} value={n}>{NOMBRE_NIVEL[n]}</option>)}
              </select>
              <select value={f.especial} onChange={(e) => poner("especial", e.target.value)} aria-label="Otros filtros">
                <option value="">Sin filtro adicional</option>
                <option value="vulnerables">Con menores de 5, mayores o discapacidad</option>
                <option value="nuevas">Construcciones nuevas (2026)</option>
                <option value="sin_visita">Nunca visitados</option>
                <option value="faltantes">Con datos vacíos</option>
              </select>
            </div>
            <div className="resumen-filtro">
              <span><b>{num(filtrados.length)}</b> inmuebles</span>
              <span><b>{num(totales.criticos)}</b> críticos</span>
              <span><b>{num(totales.personas)}</b> personas</span>
              <span><b>{num(totales.vulnerables)}</b> vulnerables</span>
            </div>
            <div className="fila-botones">
              <button className="btn-principal" onClick={descargar}>Descargar CSV de resultados</button>
              {hayFiltro && <button className="btn-secundario" onClick={() => setF(VACIOS)}>Quitar filtros</button>}
            </div>
            {error && <p className="error-suave">{error}</p>}
            <p className="nota">Orden: mayor puntaje; a igualdad, más personas vulnerables. El CSV trae id_inmueble, puntaje,
              nivel y posición, con los filtros aplicados (el filtro adicional no se exporta).</p>
            <ol className="lista-prioridad">
              {filtrados.slice(0, mostrar).map((p) => (
                <li key={p.id}>
                  <button onClick={() => onSel(p.id)}>
                    <span className="pos">{p.pos}</span>
                    <span className="lp-cuerpo">
                      <b>{p.id}</b> <span className="lp-donde">{p.b} · {p.z}</span>
                      <span className="lp-detalle">{NOMBRE_TIPO[p.t as TipoAmenaza]} · amenaza {p.na} · {p.per} pers.
                        {p.vul > 0 && ` · ${p.vul} vulnerables`}{p.nueva && " · nueva"}{p.f && " · datos vacíos"}</span>
                    </span>
                    <Chip nivel={p.n as Nivel} puntaje={p.p} />
                  </button>
                </li>
              ))}
            </ol>
            {filtrados.length > mostrar && (
              <button className="btn-secundario ancho" onClick={() => setMostrar((m) => m + PASO * 3)}>
                Mostrar más ({num(filtrados.length - mostrar)} restantes)
              </button>
            )}
          </>
        )}
      </aside>
      <div className="zona-mapa">
        <div className="controles">
          <div className="segmentado" role="group" aria-label="Qué riesgo mostrar">
            <button className={vista === "hoy" ? "activo" : ""} onClick={() => setVista("hoy")}>Riesgo hoy</button>
            <button className={vista === "plan" ? "activo" : ""} onClick={() => setVista("plan")}>Con el plan</button>
          </div>
        </div>
        <Mapa amenazas={amenazas} puntos={filtrados} vista={vista} zonaSel={f.zona || null} inmuebleSel={sel}
          onInmueble={(id) => onSel(id)} />
        <div className="leyenda-mapa">
          <strong>{vista === "hoy" ? "Riesgo hoy" : "Riesgo con el plan"}</strong>
          <Leyenda />
          <small>Polígono oscuro: amenaza alta; claro: media. Línea azul: cauce. Trazo continuo: inundación; rayas:
            deslizamiento; puntos: incendio forestal.</small>
        </div>
      </div>
    </div>
  );
}
