/** Lista priorizada de inmuebles con filtros (localidad, barrio, zona, tipo, nivel), mapa y ficha. */
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { PuntoAyuda, RutaAyuda } from "../api_ayuda";
import { api, num } from "../api";
import Mapa, { COLOR_NIVEL, CreditosMapa, type Vista } from "../componentes/Mapa";
import type { GeoJSONAmenazas, Nivel, PuntoInmueble, Reporte, TipoAmenaza } from "../tipos";
import { NIVELES, NOMBRE_NIVEL, NOMBRE_TIPO, TIPOS } from "../tipos";
import { Leyenda, LeyendaAmenazas, LeyendaMapa } from "./comunes";
import Ficha, { IconoNivel, InsigniaNivel } from "./Ficha";
import Desplegable from "../componentes/Desplegable";
import Info from "../componentes/Info";
import "./priorizacion.css";

type Filtros = { localidad: string; barrio: string; zona: string; tipo: string; nivel: string; especial: string };
const VACIOS: Filtros = { localidad: "", barrio: "", zona: "", tipo: "", nivel: "", especial: "" };
const PASO = 60;
/** «Sin nomenclatura cercana (11.03624, -74.82039)» ocupa tres líneas en la lista: ahí basta con decir que no hay dirección. */
const direccionCorta = (d: string) => (/^Sin nomenclatura cercana/i.test(d) ? "Sin dirección (ver mapa)" : d);
const ESPECIALES: Record<string, string> = {
  vulnerables: "Población vulnerable", nuevas: "Construcciones nuevas", sin_visita: "Nunca visitados", faltantes: "Con datos vacíos",
};
const NOMBRE_FILTRO: Record<keyof Filtros, string> = {
  localidad: "Localidad", barrio: "Barrio", zona: "Zona", tipo: "Amenaza", nivel: "Nivel", especial: "Otros",
};
/** Del más grave al menos grave, para la barra de reparto y sus botones. */
const NIVELES_DESC = [...NIVELES].reverse() as Nivel[];

const unicos = (xs: string[]) => [...new Set(xs)].sort((a, b) => a.localeCompare(b, "es"));
const plural = (n: number, uno: string, varios: string) => `${num(n)} ${n === 1 ? uno : varios}`;

export default function Priorizacion({ puntos, amenazas, sel, onSel, onCambio, reportes, verReportes, onVerReportes,
  onReporte, inicial }: {
  puntos: PuntoInmueble[];
  amenazas: GeoJSONAmenazas | null;
  sel: string | null;
  onSel: (id: string | null) => void;
  onCambio: () => void;
  reportes: Reporte[];
  verReportes: boolean;
  onVerReportes: (v: boolean) => void;
  onReporte: (codigo: string) => void;
  /** Filtro con que se abre (p. ej., desde «Plan por zona»: los inmuebles de una zona o sus críticos). */
  inicial?: { zona?: string; nivel?: string };
}) {
  const [f, setF] = useState<Filtros>(() => ({ ...VACIOS, zona: inicial?.zona ?? "", nivel: inicial?.nivel ?? "" }));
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

  // Todos los filtros menos el de nivel: así la barra de reparto sigue mostrando los cuatro niveles al elegir uno.
  const sinNivel = useMemo(() => puntos.filter((p) =>
    (!f.localidad || p.l === f.localidad) && (!f.barrio || p.b === f.barrio) && (!f.zona || p.z === f.zona)
    && (!f.tipo || p.t === f.tipo)
    && (f.especial === "" || (f.especial === "nuevas" && p.nueva) || (f.especial === "faltantes" && p.f)
      || (f.especial === "sin_visita" && p.sv) || (f.especial === "vulnerables" && p.vul > 0))), [puntos, f]);
  const filtrados = useMemo(() => sinNivel.filter((p) => !f.nivel || p.n === f.nivel), [sinNivel, f.nivel]);

  const buscar = useMemo(() => {
    const t = q.trim().toLocaleLowerCase("es");
    return (xs: PuntoInmueble[]) => t ? xs.filter((p) => p.id.toLocaleLowerCase("es").includes(t)
      || p.b.toLocaleLowerCase("es").includes(t) || p.d.toLocaleLowerCase("es").includes(t)) : xs;
  }, [q]);
  const visibles = useMemo(() => buscar(filtrados), [buscar, filtrados]);

  const totales = useMemo(() => ({
    personas: visibles.reduce((s, p) => s + p.per, 0),
    criticos: visibles.filter((p) => p.n === "critico").length,
  }), [visibles]);
  const reparto = useMemo(() => {
    const base = buscar(sinNivel);
    const c: Record<Nivel, number> = { bajo: 0, medio: 0, alto: 0, critico: 0 };
    base.forEach((p) => { c[p.n as Nivel] += 1; });
    return { c, total: base.length };
  }, [buscar, sinNivel]);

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
  const textoFiltro = (k: keyof Filtros, v: string) =>
    k === "tipo" ? NOMBRE_TIPO[v as TipoAmenaza] : k === "nivel" ? NOMBRE_NIVEL[v as Nivel] : k === "especial" ? ESPECIALES[v] : v;
  const activos = (Object.keys(f) as (keyof Filtros)[]).filter((k) => f[k]);

  return (
    <div className="cuerpo">
      <aside className="panel">
        <div className="panel-desliza">
        {sel ? (
          <Ficha id={sel} onCerrar={() => onSel(null)} onCambio={onCambio}
            onAyuda={(puntos, ruta) => setAyuda({ puntos, ruta })} />
        ) : (
          <div className="pz-vista">
            <h2 className="pz-titulo">Priorización
              <Info etiqueta="¿Qué es esta lista?">Inmuebles del más urgente al menos urgente, según su puntaje de 0 a 100.</Info>
            </h2>

            {/* Resumen: cuántos críticos, cuánta gente y cómo se reparten los niveles (cada nivel filtra al tocarlo). */}
            <section className="pz-resumen" aria-label="Resumen de la lista">
              <div className="pz-cifras">
                <div className="pz-cifra pz-cifra-critico" style={{ "--c": COLOR_NIVEL.critico } as CSSProperties}>
                  <span className="pz-cifra-icono"><IconoNivel nivel="critico" /></span>
                  <b>{num(totales.criticos)}</b><span>Críticos</span>
                </div>
                <div className="pz-cifra"><b>{num(visibles.length)}</b><span>Inmuebles</span></div>
                <div className="pz-cifra"><b>{num(totales.personas)}</b><span>Personas</span></div>
              </div>
              {reparto.total > 0 && (
                <>
                  <p className="pz-rotulo pz-fila-info">Por nivel
                    <Info etiqueta="¿Qué significa cada nivel?">Puntaje de 0 a 100. Crítico: 75 o más. Alto: 50 a 74. Medio: 25 a 49.
                      Bajo: menos de 25.</Info>
                  </p>
                  <div className="pz-reparto" role="img"
                    aria-label={NIVELES_DESC.map((n) => `${NOMBRE_NIVEL[n]}: ${num(reparto.c[n])}`).join(", ")}>
                    {NIVELES_DESC.map((n) => reparto.c[n] > 0 && (
                      <i key={n} className={f.nivel && f.nivel !== n ? "pz-apagado" : ""}
                        style={{ flexGrow: reparto.c[n], background: COLOR_NIVEL[n] }} title={`${NOMBRE_NIVEL[n]}: ${num(reparto.c[n])}`} />
                    ))}
                  </div>
                  <div className="pz-niveles" role="group" aria-label="Filtrar por nivel">
                    {NIVELES_DESC.map((n) => (
                      <button key={n} type="button" className={`pz-nivel-btn${f.nivel === n ? " activo" : ""}`}
                        style={{ "--c": COLOR_NIVEL[n] } as CSSProperties} aria-pressed={f.nivel === n}
                        title={f.nivel === n ? "Quitar este filtro" : `Ver solo nivel ${NOMBRE_NIVEL[n].toLowerCase()}`}
                        onClick={() => poner("nivel", f.nivel === n ? "" : n)}>
                        <span className="pz-nivel-icono"><IconoNivel nivel={n} /></span>
                        <span>{NOMBRE_NIVEL[n]}</span>
                        <b>{num(reparto.c[n])}</b>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </section>

            <div className="barra-busqueda">
              <label className="buscador">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2"
                  strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
                <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setMostrar(PASO); }}
                  placeholder="Dirección, código o barrio" aria-label="Buscar inmueble por dirección, código o barrio" />
              </label>
              <button className={`btn-filtros pz-btn-filtros${verFiltros ? " activo" : ""}`} aria-expanded={verFiltros}
                onClick={() => setVerFiltros(!verFiltros)}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                  aria-hidden><path d="M4 6h16M7 12h10M10 18h4" /></svg>
                Filtros{nFiltros > 0 && <span className="contador-filtros" aria-label={`${nFiltros} activos`}>{nFiltros}</span>}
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
            {hayFiltro && (
              <ul className="pz-activos" aria-label="Filtros aplicados">
                {activos.map((k) => (
                  <li key={k}>
                    <span className="pz-activo-texto"><small>{NOMBRE_FILTRO[k]}:</small> {textoFiltro(k, f[k])}</span>
                    <button type="button" className="pz-quitar" onClick={() => poner(k, "")}
                      aria-label={`Quitar filtro ${NOMBRE_FILTRO[k]}: ${textoFiltro(k, f[k])}`}>
                      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.6"
                        strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="pz-barra-lista">
              <span className="pz-mostrando">
                {visibles.length > 0 ? <>Mostrando <b>{num(Math.min(mostrar, visibles.length))}</b> de {num(visibles.length)}</> : "Sin resultados"}
              </span>
              <span className="pz-fila-info">
                <button className="pz-btn-descarga" onClick={descargar}
                  title={"Descarga id_inmueble, puntaje, nivel y posición con los filtros aplicados (sin el filtro adicional "
                    + "ni la búsqueda). Orden: mayor puntaje; a igualdad, más personas vulnerables."}>
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                    strokeLinejoin="round" aria-hidden><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
                  Descargar CSV
                </button>
                <Info etiqueta="¿Qué trae la descarga?">Código, puntaje, nivel y puesto. Usa los filtros, no la búsqueda ni «Otros».</Info>
              </span>
            </div>
            {error && <p className="error-suave" role="alert">No se pudo descargar: {error}</p>}

            {puntos.length === 0 ? (
              <p className="pz-vacio" role="status">Cargando inmuebles…</p>
            ) : visibles.length === 0 ? (
              <div className="pz-vacio" role="status">
                <p>Ningún inmueble coincide.</p>
                <button className="btn-secundario" onClick={() => { setF(VACIOS); setQ(""); setMostrar(PASO); }}>
                  Quitar filtros y búsqueda
                </button>
              </div>
            ) : (
              <ol className="lista-prioridad pz-lista">
                {visibles.slice(0, mostrar).map((p) => (
                  <li key={p.id}>
                    <button onClick={() => onSel(p.id)} title={`${p.d} · ${p.id}`}>
                      <span className="pos"><span className="pz-oculto">Puesto </span>{num(p.pos)}</span>
                      <span className="lp-cuerpo">
                        <b className="pz-dir">{direccionCorta(p.d)}</b>
                        <span className="pz-linea">{p.b} · {NOMBRE_TIPO[p.t as TipoAmenaza]}</span>
                        <span className="pz-linea pz-gente">
                          {plural(p.per, "persona", "personas")}
                          {p.vul > 0 && <span className="pz-vul"> · {plural(p.vul, "vulnerable", "vulnerables")}</span>}
                          <span className="pz-codigo"> · {p.id}</span>
                        </span>
                      </span>
                      <span className="pz-fila-nivel">
                        <span className="pz-puntos" aria-label={`puntaje ${num(p.p)} de 100`}><b>{num(p.p)}</b><small>/100</small></span>
                        <InsigniaNivel nivel={p.n as Nivel} />
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {visibles.length > mostrar && (
              <button className="btn-secundario ancho" onClick={() => setMostrar((m) => m + PASO * 3)}>
                Ver más · quedan {num(visibles.length - mostrar)}
              </button>
            )}
          </div>
        )}
        </div>
      </aside>
      <div className="zona-mapa">
        <div className="controles">
          <div className="segmentado" role="group" aria-label="Qué riesgo mostrar">
            <button className={vista === "hoy" ? "activo" : ""} aria-pressed={vista === "hoy"} onClick={() => setVista("hoy")}
              title="Nivel de riesgo actual">Riesgo hoy</button>
            <button className={vista === "plan" ? "activo" : ""} aria-pressed={vista === "plan"} onClick={() => setVista("plan")}
              title="Nivel si se hacen las medidas del plan">Con el plan</button>
          </div>
          <button className={`pildora-mapa${verReportes ? " activo" : ""}`} aria-pressed={verReportes}
            title="Reportes de la ciudadanía en el mapa" onClick={() => onVerReportes(!verReportes)}>
            Reportes{reportes.length > 0 && ` (${reportes.length})`}
          </button>
        </div>
        <Mapa amenazas={amenazas} puntos={visibles} vista={vista} zonaSel={f.zona || null} inmuebleSel={sel}
          onInmueble={(id) => onSel(id)} reportes={verReportes ? reportes : undefined} onReporte={onReporte}
          ayuda={sel ? ayuda : null} />
        <LeyendaMapa>
          <strong>{vista === "hoy" ? "Riesgo hoy" : "Riesgo con el plan"}</strong>
          <small className="pz-ley-nota">{plural(visibles.length, "inmueble", "inmuebles")} de la lista</small>
          <Leyenda />
          <LeyendaAmenazas />
          <small className="pz-ley-nota">Punto: nivel del inmueble (más grande, más riesgo).</small>
          <small className="pz-ley-nota">Área: tipo de amenaza (más relleno, más alta).</small>
        </LeyendaMapa>
      </div>
      <CreditosMapa />
    </div>
  );
}
