/** Lista priorizada de inmuebles con filtros (localidad, barrio, zona, tipo, nivel), mapa y ficha. */
import { useEffect, useMemo, useState } from "react";
import { CapaAyuda } from "../componentes/PuntosAyuda";
import type { PuntoAyuda, RutaAyuda } from "../api_ayuda";
import { api, num } from "../api";
import Mapa, { CreditosMapa, type Vista } from "../componentes/Mapa";
import type { GeoJSONAmenazas, Nivel, PuntoInmueble, TipoAmenaza } from "../tipos";
import { NIVELES, NOMBRE_NIVEL, NOMBRE_TIPO, TIPOS } from "../tipos";
import { Chip, Leyenda, LeyendaAmenazas, LeyendaMapa } from "./comunes";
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
  const [q, setQ] = useState("");
  const [verFiltros, setVerFiltros] = useState(false);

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

  const visibles = useMemo(() => {
    const t = q.trim().toLocaleLowerCase("es");
    return t ? filtrados.filter((p) => p.id.toLocaleLowerCase("es").includes(t) || p.b.toLocaleLowerCase("es").includes(t))
      : filtrados;
  }, [filtrados, q]);

  const totales = useMemo(() => ({
    personas: visibles.reduce((s, p) => s + p.per, 0),
    criticos: visibles.filter((p) => p.n === "critico").length,
  }), [visibles]);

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
  const nFiltros = Object.values(f).filter(Boolean).length;
  const [ayuda, setAyuda] = useState<{ puntos: PuntoAyuda[]; ruta: RutaAyuda | null }>({ puntos: [], ruta: null });
  useEffect(() => setAyuda({ puntos: [], ruta: null }), [sel]);
  const hayFiltro = nFiltros > 0;

  return (
    <div className="cuerpo">
      <aside className="panel">
        {sel ? (
          <Ficha id={sel} onCerrar={() => onSel(null)} onCambio={onCambio}
            onAyuda={(puntos, ruta) => setAyuda({ puntos, ruta })} />
        ) : (
          <>
            <h2>Priorización</h2>
            <div className="barra-busqueda">
              <label className="buscador">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2"
                  strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
                <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setMostrar(PASO); }}
                  placeholder="Buscar código o barrio" aria-label="Buscar inmueble por código o barrio" />
              </label>
              <button className={`btn-filtros${verFiltros ? " activo" : ""}`} aria-expanded={verFiltros}
                onClick={() => setVerFiltros(!verFiltros)}>
                Filtros{nFiltros > 0 && <span className="contador-filtros">{nFiltros}</span>}
              </button>
            </div>
            {verFiltros && (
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
              {hayFiltro && <button className="btn-mini" onClick={() => setF(VACIOS)}>Quitar filtros</button>}
            </div>
            )}
            <div className="resumen-filtro">
              <span><b>{num(visibles.length)}</b> inmuebles</span>
              <span><b>{num(totales.criticos)}</b> críticos</span>
              <span><b>{num(totales.personas)}</b> personas</span>
              <button className="btn-csv" onClick={descargar} title={"Descarga id_inmueble, puntaje, nivel y posición con los "
                + "filtros aplicados (sin el filtro adicional ni la búsqueda). Orden: mayor puntaje; a igualdad, más personas vulnerables."}>
                CSV
              </button>
            </div>
            {error && <p className="error-suave">{error}</p>}
            <ol className="lista-prioridad">
              {visibles.slice(0, mostrar).map((p) => (
                <li key={p.id}>
                  <button onClick={() => onSel(p.id)}>
                    <span className="pos">{p.pos}</span>
                    <span className="lp-cuerpo">
                      <b>{p.id}</b>
                      <span className="lp-detalle">{p.b} · {NOMBRE_TIPO[p.t as TipoAmenaza]} · {p.per} pers.</span>
                    </span>
                    <Chip nivel={p.n as Nivel} puntaje={p.p} />
                  </button>
                </li>
              ))}
            </ol>
            {visibles.length > mostrar && (
              <button className="btn-secundario ancho" onClick={() => setMostrar((m) => m + PASO * 3)}>
                Mostrar más ({num(visibles.length - mostrar)} restantes)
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
        <Mapa amenazas={amenazas} puntos={visibles} vista={vista} zonaSel={f.zona || null} inmuebleSel={sel}
          onInmueble={(id) => onSel(id)}>
          {sel && <CapaAyuda puntos={ayuda.puntos} ruta={ayuda.ruta} />}
        </Mapa>
        <LeyendaMapa>
          <strong>{vista === "hoy" ? "Riesgo hoy" : "Riesgo con el plan"}</strong>
          <Leyenda />
          <LeyendaAmenazas />
          <small>Pin: nivel de riesgo del inmueble. Polígono: tipo de amenaza; más relleno, amenaza alta.</small>
        </LeyendaMapa>
      </div>
      <CreditosMapa />
    </div>
  );
}
