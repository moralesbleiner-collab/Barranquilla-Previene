import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import Mapa, { TRAZO_TIPO, type Vista } from "./componentes/Mapa";
import { DetalleZona, LeyendaNiveles, ListaZonas, Resumen } from "./componentes/Paneles";
import FichaInmueble from "./componentes/FichaInmueble";
import Supuestos from "./componentes/Supuestos";
import { EstadoQVAC } from "./componentes/Narrador";
import { BandejaReportes } from "./componentes/Reportes";
import type {
  Bandeja, DetalleInmueble, EstadoDatos, GeoJSONAmenazas, Plan, PuntoInmueble, Supuestos as TSupuestos, TipoAmenaza,
} from "./tipos";
import { NOMBRE_TIPO } from "./tipos";

const TIPOS: TipoAmenaza[] = ["inundacion", "deslizamiento", "incendio"];

export default function App() {
  const [estado, setEstado] = useState<EstadoDatos | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [puntos, setPuntos] = useState<PuntoInmueble[]>([]);
  const [amenazas, setAmenazas] = useState<GeoJSONAmenazas | null>(null);
  const [supuestos, setSupuestos] = useState<TSupuestos | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [vista, setVista] = useState<Vista>("hoy");
  const [tipos, setTipos] = useState<Set<TipoAmenaza>>(new Set(TIPOS));
  const [zonaSel, setZonaSel] = useState<string | null>(null);
  const [inmuebleSel, setInmuebleSel] = useState<string | null>(null);
  const [detalle, setDetalle] = useState<DetalleInmueble | null>(null);
  const [verSupuestos, setVerSupuestos] = useState(false);
  const [bandeja, setBandeja] = useState<Bandeja | null>(null);
  const [verReportes, setVerReportes] = useState(false);
  const [reporteSel, setReporteSel] = useState<string | null>(null);
  const [errorBandeja, setErrorBandeja] = useState<string | null>(null);

  // La bandeja se refresca cada 20 s para ver los reportes que llegan durante la demo.
  useEffect(() => {
    const cargar = () => api.bandeja().then((b) => {
      setBandeja(b);
      setErrorBandeja(null);
    }).catch((e) => setErrorBandeja(String(e.message ?? e)));
    cargar();
    const t = setInterval(cargar, 20000);
    return () => clearInterval(t);
  }, []);

  const reporteCambiado = (r: NonNullable<Bandeja>["reportes"][number]) =>
    setBandeja((b) => {
      if (!b) return b;
      const reportes = b.reportes.map((x) => (x.codigo === r.codigo ? r : x));
      const por_estado = { recibido: 0, en_revision: 0, atendido: 0, descartado: 0 };
      reportes.forEach((x) => (por_estado[x.estado] += 1));
      return { ...b, reportes, por_estado };
    });
  const nuevos = bandeja?.por_estado.recibido ?? 0;

  useEffect(() => {
    Promise.all([api.estado(), api.plan(), api.inmuebles(), api.amenazas(), api.supuestos()])
      .then(([e, p, i, a, s]) => {
        setEstado(e);
        setPlan(p);
        setPuntos(i);
        setAmenazas(a);
        setSupuestos(s);
      })
      .catch((err) => setError(String(err)));
  }, []);

  useEffect(() => {
    if (!inmuebleSel) {
      setDetalle(null);
      return;
    }
    let vigente = true;
    api.inmueble(inmuebleSel).then((d) => vigente && setDetalle(d)).catch((err) => setError(String(err)));
    return () => {
      vigente = false;
    };
  }, [inmuebleSel]);

  const zona = useMemo(() => plan?.zonas.find((z) => z.zona === zonaSel) ?? null, [plan, zonaSel]);

  const alternarTipo = (t: TipoAmenaza) =>
    setTipos((prev) => {
      const s = new Set(prev);
      if (s.has(t)) {
        if (s.size > 1) s.delete(t);
      } else s.add(t);
      return s;
    });

  const elegirInmueble = (id: string) => {
    setInmuebleSel(id);
    const p = puntos.find((x) => x.id === id);
    if (p && zonaSel && p.zona !== zonaSel) setZonaSel(p.zona);
  };

  return (
    <div className="app">
      <header className="cabecera">
        <div>
          <h1>Barranquilla <span>Previene</span></h1>
          <p>Dónde intervenir, con qué medida y en qué orden</p>
        </div>
        {estado?.es_demo && (
          <div className="aviso-demo" title={estado.nota ?? ""}>
            <b>DATOS DE DEMOSTRACIÓN</b>
            <span>Sintéticos: no son inmuebles ni hogares reales</span>
          </div>
        )}
        {estado && !estado.es_demo && estado.parcial && (
          <div className="aviso-demo aviso-real" title={estado.nota ?? ""}>
            <b>DATOS OFICIALES PARCIALES</b>
            <span>Faltan material, estado y hogares: se usa 0,5</span>
          </div>
        )}
        <EstadoQVAC />
        <button className={`btn-claro${verReportes ? " activo" : ""}`} onClick={() => setVerReportes(!verReportes)}
          title={errorBandeja ?? undefined}>
          Reportes ciudadanos{nuevos > 0 && <span className="contador-nuevos">{nuevos}</span>}
        </button>
        <a className="btn-claro" href="/">Vista ciudadana</a>
        <button className="btn-claro" onClick={() => setVerSupuestos(true)} disabled={!supuestos}>
          Supuestos del modelo
        </button>
      </header>

      {error && <div className="error">No se pudieron cargar los datos: {error}. ¿Está corriendo el backend?</div>}

      <main className="cuerpo">
        <aside className="panel">
          {!plan && !error && <p className="cargando">Calculando riesgo y plan…</p>}
          {verReportes ? (
            bandeja ? (
              <BandejaReportes bandeja={bandeja} sel={reporteSel} onSel={setReporteSel} onCambio={reporteCambiado}
                onCerrar={() => setVerReportes(false)} />
            ) : (
              <p className="nota error-suave">No se pudo abrir la bandeja: {errorBandeja ?? "cargando…"}</p>
            )
          ) : detalle ? (
            <FichaInmueble d={detalle} onCerrar={() => setInmuebleSel(null)} />
          ) : zona ? (
            <DetalleZona z={zona} onCerrar={() => setZonaSel(null)} />
          ) : (
            plan && (
              <>
                <Resumen plan={plan} />
                <ListaZonas zonas={plan.zonas} zonaSel={zonaSel} onZona={setZonaSel} />
              </>
            )
          )}
          {estado && estado.avisos.length > 0 && !detalle && !zona && !verReportes && (
            <details className="avisos">
              <summary>Calidad de los datos ({estado.avisos.length} avisos)</summary>
              <ul>{estado.avisos.map((a) => <li key={a}>{a}</li>)}</ul>
            </details>
          )}
        </aside>

        <div className="zona-mapa">
          <div className="controles">
            <div className="segmentado" role="group" aria-label="Qué riesgo mostrar">
              <button className={vista === "hoy" ? "activo" : ""} onClick={() => setVista("hoy")}>Riesgo hoy</button>
              <button className={vista === "plan" ? "activo" : ""} onClick={() => setVista("plan")}>Con el plan</button>
            </div>
            <div className="filtros" role="group" aria-label="Amenazas visibles">
              {TIPOS.map((t) => (
                <label key={t} className="filtro">
                  <input type="checkbox" checked={tipos.has(t)} onChange={() => alternarTipo(t)} />
                  <svg width="22" height="10" aria-hidden>
                    <line x1="1" y1="5" x2="21" y2="5" stroke="#1d3349" strokeWidth="2.4"
                      strokeDasharray={TRAZO_TIPO[t]?.replace(" ", ",") ?? undefined} />
                  </svg>
                  {NOMBRE_TIPO[t]}
                </label>
              ))}
            </div>
          </div>
          <Mapa amenazas={amenazas} puntos={puntos} vista={vista} tipos={tipos} zonaSel={zonaSel}
            inmuebleSel={inmuebleSel} onInmueble={elegirInmueble}
            reportes={verReportes ? bandeja?.reportes : undefined} reporteSel={reporteSel} onReporte={(c) => {
              setReporteSel(c);
              setVerReportes(true);
            }} />
          <div className="leyenda-mapa">
            <strong>{vista === "hoy" ? "Riesgo hoy" : "Riesgo con el plan"}</strong>
            <LeyendaNiveles conPlan={vista === "plan"} />
            <small>Tamaño y color indican el nivel. Zona sombreada: amenaza (más oscura, más alta).</small>
          </div>
        </div>
      </main>

      {verSupuestos && supuestos && <Supuestos s={supuestos} onCerrar={() => setVerSupuestos(false)} />}
    </div>
  );
}
