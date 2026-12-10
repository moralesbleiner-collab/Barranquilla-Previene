/** Lista priorizada de inmuebles con filtros (localidad, barrio, zona, tipo, nivel), mapa y ficha. */
import { useEffect, useMemo, useState } from "react";
import { CapaAyuda } from "../componentes/PuntosAyuda";
import type { PuntoAyuda, RutaAyuda } from "../api_ayuda";
import { api, num } from "../api";
import Mapa, { CreditosMapa, type Vista } from "../componentes/Mapa";
import type { GeoJSONAmenazas, Nivel, PuntoInmueble, Reporte, TipoAmenaza } from "../tipos";
import { NIVELES, NOMBRE_NIVEL, NOMBRE_TIPO, TIPOS } from "../tipos";
import { Chip, Leyenda, LeyendaAmenazas, LeyendaMapa } from "./comunes";
import Ficha from "./Ficha";
import Desplegable from "../componentes/Desplegable";

type Filtros = { localidad: string; barrio: string; zona: string; tipo: string; nivel: string; especial: string };
const VACIOS: Filtros = { localidad: "", barrio: "", zona: "", tipo: "", nivel: "", especial: "" };
const PASO = 60;

const unicos = (xs: string[]) => [...new Set(xs)].sort((a, b) => a.localeCompare(b, "es"));

export default function Priorizacion({ puntos, amenazas, sel, onSel, onCambio, reportes, verReportes, onVerReportes,
  onReporte }: {
  puntos: PuntoInmueble[];
  amenazas: GeoJSONAmenazas | null;
  sel: string | null;
  onSel: (id: string | null) => void;
  onCambio: () => void;
  reportes: Reporte[];
  verReportes: boolean;
  onVerReportes: (v: boolean) => void;
  onReporte: (codigo: string) => void;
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
    return t ? filtrados.filter((p) => p.id.toLocaleLowerCase("es").includes(t) || p.b.toLocaleLowerCase("es").includes(t)
      || p.d.toLocaleLowerCase("es").includes(t))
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
        <div className="panel-desliza">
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
                  placeholder="Buscar dirección, código o barrio" aria-label="Buscar inmueble por dirección, código o barrio" />
              </label>
              <button className={`btn-filtros${verFiltros ? " activo" : ""}`} aria-expanded={verFiltros}
                onClick={() => setVerFiltros(!verFiltros)}>
                Filtros{nFiltros > 0 && <span className="contador-filtros">{nFiltros}</span>}
              </button>
            </div>
            {verFiltros && (
            <div className="filtros-grid">
              <Desplegable value={f.localidad} onChange={(v) => poner("localidad", v)} ariaLabel="Localidad"
                options={[{ value: "", label: "Todas las localidades" }, ...localidades.map((x) => ({ value: x, label: x }))]} />
              <Desplegable value={f.barrio} onChange={(v) => poner("barrio", v)} ariaLabel="Barrio"
                options={[{ value: "", label: "Todos los barrios" }, ...barrios.map((x) => ({ value: x, label: x }))]} />
              <Desplegable value={f.zona} onChange={(v) => poner("zona", v)} ariaLabel="Zona"
                options={[{ value: "", label: "Todas las zonas" }, ...zonas.map((x) => ({ value: x, label: x }))]} />
              <Desplegable value={f.tipo} onChange={(v) => poner("tipo", v)} ariaLabel="Tipo de amenaza"
                options={[{ value: "", label: "Todas las amenazas" }, ...TIPOS.map((t) => ({ value: t, label: NOMBRE_TIPO[t] }))]} />
              <Desplegable value={f.nivel} onChange={(v) => poner("nivel", v)} ariaLabel="Nivel de riesgo"
                options={[{ value: "", label: "Todos los niveles" },
                  ...[...NIVELES].reverse().map((n) => ({ value: n, label: NOMBRE_NIVEL[n] }))]} />
              <Desplegable value={f.especial} onChange={(v) => poner("especial", v)} ariaLabel="Otros filtros"
                options={[{ value: "", label: "Sin filtro adicional" },
                  { value: "vulnerables", label: "Población vulnerable", sub: "Menores de 5, mayores o discapacidad" },
                  { value: "nuevas", label: "Construcciones nuevas", sub: "Registradas en 2026" },
                  { value: "sin_visita", label: "Nunca visitados" },
                  { value: "faltantes", label: "Con datos vacíos" }]} />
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
                      <b>{p.d.replace("nomenclatura", "nomen­clatura")}</b>
                      <span className="lp-detalle">{p.b} · {p.id} · {NOMBRE_TIPO[p.t as TipoAmenaza]} · {p.per} pers.</span>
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
        </div>
      </aside>
      <div className="zona-mapa">
        <div className="controles">
          <div className="segmentado" role="group" aria-label="Qué riesgo mostrar">
            <button className={vista === "hoy" ? "activo" : ""} onClick={() => setVista("hoy")}>Riesgo hoy</button>
            <button className={vista === "plan" ? "activo" : ""} onClick={() => setVista("plan")}>Con el plan</button>
          </div>
          <button className={`pildora-mapa${verReportes ? " activo" : ""}`} aria-pressed={verReportes}
            onClick={() => onVerReportes(!verReportes)}>
            Reportes{reportes.length > 0 && ` (${reportes.length})`}
          </button>
        </div>
        <Mapa amenazas={amenazas} puntos={visibles} vista={vista} zonaSel={f.zona || null} inmuebleSel={sel}
          onInmueble={(id) => onSel(id)} reportes={verReportes ? reportes : undefined} onReporte={onReporte}
          capas={sel ? <CapaAyuda puntos={ayuda.puntos} ruta={ayuda.ruta} /> : null} />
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
