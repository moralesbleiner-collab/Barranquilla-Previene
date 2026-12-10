/** Panel de la alcaldía (oficina de gestión del riesgo, rol funcionario): ingreso con clave, barra flotante y tres
 * secciones. Planea y envía los planes a campo; la ejecución y las visitas están en la vista de campo (/campo).
 * Los reportes ciudadanos se abren desde el botón de bandeja de la barra. */
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { alExpirarSesion, api, sesion } from "../api";
import Mapa from "../componentes/Mapa";
import { CANAL_REPORTES } from "../componentes/categoriasReporte";
import { BandejaReportes, FichaReporte } from "../componentes/Reportes";
import type { Bandeja, EstadoDatos, GeoJSONAmenazas, Plan, PuntoInmueble } from "../tipos";
import Auditoria from "./Auditoria";
import Lluvia from "./Lluvia";
import PlanZonas from "./PlanZonas";
import type { FiltroMapa } from "./FichaZona";
import Priorizacion from "./Priorizacion";
import "./panel.css";

type Pestana = "mapa" | "plan" | "lluvia" | "auditoria" | "reportes";
const PESTANAS: { id: Pestana; nombre: string; corto: string }[] = [
  { id: "mapa", nombre: "Mapa y priorización", corto: "Mapa" },
  { id: "plan", nombre: "Plan por zona", corto: "Plan" },
  { id: "lluvia", nombre: "Alertas por lluvia", corto: "Alertas" },
  { id: "auditoria", nombre: "Auditoría", corto: "Auditoría" },
];

const ICONO = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8,
  strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

function Ingreso({ estado, onListo }: { estado: EstadoDatos | null; onListo: () => void }) {
  const [clave, setClave] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const entrar = (e: FormEvent) => {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    api.ingresar(clave).then((s) => {
      sesion.guardar(s.token);
      onListo();
    }).catch((x) => setError(String(x.message ?? x))).finally(() => setEnviando(false));
  };
  return (
    <div className="ingreso">
      <form className="caja-ingreso" onSubmit={entrar}>
        <h1>Barranquilla <span>Previene</span></h1>
        <p>Panel de la oficina de gestión del riesgo. Muestra inmuebles y hogares (sin nombres), por eso exige clave.</p>
        <label htmlFor="clave">Clave de funcionario</label>
        <input id="clave" type="password" autoComplete="current-password" value={clave}
          onChange={(e) => setClave(e.target.value)} autoFocus />
        {estado?.clave_demo && (
          <p className="pista">Demostración: la clave es <code>previene-demo-2026</code>. En producción se define con la
            variable <code>PREVIENE_CLAVE_FUNCIONARIO</code>.</p>
        )}
        {error && <p className="error-suave">{error}</p>}
        <button className="btn-principal" disabled={!clave || enviando}>{enviando ? "Entrando…" : "Entrar"}</button>
        <a className="enlace-publico" href="/">← Volver a la consulta pública (sin clave)</a>
        {estado && <p className="sello-datos">{estado.nota}</p>}
      </form>
    </div>
  );
}

/** Bandeja de reportes compartida por el panel: se consulta cada pocos segundos y al instante cuando la vista
 *  ciudadana de este mismo navegador avisa de un reporte nuevo. Solo se actualiza si algo cambió. */
function useBandeja(activa: boolean) {
  const [bandeja, setBandeja] = useState<Bandeja | null>(null);
  const [error, setError] = useState<string | null>(null);
  const firma = useRef("");
  const cargar = useCallback(() => api.bandeja().then((b) => {
    setError(null);
    const f = JSON.stringify(b);
    if (f !== firma.current) {
      firma.current = f;
      setBandeja(b);
    }
  }).catch((e) => setError(String(e.message ?? e))), []);
  useEffect(() => {
    if (!activa) return;
    cargar();
    const id = window.setInterval(() => {
      if (!document.hidden) cargar();
    }, 8000);
    let canal: BroadcastChannel | null = null;
    try {
      canal = new BroadcastChannel(CANAL_REPORTES);
      canal.onmessage = () => cargar();
    } catch {
      canal = null;
    }
    return () => {
      window.clearInterval(id);
      canal?.close();
    };
  }, [activa, cargar]);
  return { bandeja, error, cargar };
}

function Reportes({ amenazas, bandeja, error, cargar, sel, setSel }: {
  amenazas: GeoJSONAmenazas | null;
  bandeja: Bandeja | null;
  error: string | null;
  cargar: () => void;
  sel: string | null;
  setSel: (c: string | null) => void;
}) {
  const r = bandeja?.reportes.find((x) => x.codigo === sel);
  return (
    <div className="cuerpo">
      <aside className="panel">
        <div className="panel-desliza">
        {error && <p className="error-suave">{error}</p>}
        {!bandeja ? <p className="cargando">Cargando reportes…</p> : r ? (
          <FichaReporte r={r} bandeja={bandeja} onCambio={cargar} onVolver={() => setSel(null)} />
        ) : (
          <BandejaReportes bandeja={bandeja} sel={sel} onSel={setSel} onCambio={() => cargar()}
            onCerrar={() => setSel(null)} />
        )}
        </div>
      </aside>
      <div className="zona-mapa">
        <Mapa amenazas={amenazas} reportes={bandeja?.reportes ?? []} reporteSel={sel} onReporte={setSel} />
      </div>
    </div>
  );
}

export default function Panel() {
  const [estado, setEstado] = useState<EstadoDatos | null>(null);
  const [dentro, setDentro] = useState(() => Boolean(sesion.token()));
  const [pestana, setPestana] = useState<Pestana>("mapa");
  const [puntos, setPuntos] = useState<PuntoInmueble[]>([]);
  const [amenazas, setAmenazas] = useState<GeoJSONAmenazas | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verReportes, setVerReportes] = useState(false);
  // Plan por zona: la zona elegida y el filtro con que se abre el mapa desde una zona (se conservan al ir y volver).
  const [zonaPlan, setZonaPlan] = useState<string | null>(null);
  const [filtroMapa, setFiltroMapa] = useState<(FiltroMapa & { n: number }) | null>(null);
  const [selReporte, setSelReporte] = useState<string | null>(null);
  const rep = useBandeja(dentro);
  const nuevos = rep.bandeja?.por_estado.recibido ?? 0;

  useEffect(() => {
    api.estado().then(setEstado).catch((e) => setError(String(e.message ?? e)));
    api.amenazas().then(setAmenazas).catch(() => undefined);
    alExpirarSesion(() => {
      sesion.borrar();
      setDentro(false);
    });
  }, []);

  const cargar = useCallback(() => {
    setError(null);
    api.inmuebles().then(setPuntos).catch((e) => setError(String(e.message ?? e)));
    api.plan().then(setPlan).catch((e) => setError(String(e.message ?? e)));
  }, []);

  useEffect(() => {
    if (dentro) cargar();
  }, [dentro, cargar]);

  // Mientras QVAC crea el plan (zona por zona, en el servidor), se vuelve a pedir cada 4 s; al terminar se
  // recargan también los inmuebles, porque la medida de cada zona y el «después» pueden haber cambiado.
  const creando = plan ? ["creando", "esperando_qvac"].includes(plan.resumen.creacion.estado) : false;
  useEffect(() => {
    if (!dentro || !creando) return;
    const t = setInterval(() => {
      api.plan().then((p) => {
        setPlan(p);
        if (!["creando", "esperando_qvac"].includes(p.resumen.creacion.estado)) api.inmuebles().then(setPuntos).catch(() => undefined);
      }).catch(() => undefined);
    }, 4000);
    return () => clearInterval(t);
  }, [dentro, creando]);

  const salir = () => {
    api.salir().catch(() => undefined).finally(() => {
      sesion.borrar();
      setDentro(false);
      setPuntos([]);
      setPlan(null);
      setSel(null);
    });
  };

  if (!dentro) return <Ingreso estado={estado} onListo={() => setDentro(true)} />;

  return (
    <div className={`app app-${pestana}`}>
      <header className="cabecera">
        <div className="cab-titulo">
          <h1>Barranquilla <span>Previene</span></h1>
          {estado?.sintetico && <p title={estado.nota}>Datos sintéticos del reto</p>}
        </div>
        <nav className="pestanas-panel" role="tablist" aria-label="Secciones del panel">
          {PESTANAS.map((p) => (
            <button key={p.id} role="tab" aria-selected={pestana === p.id} className={pestana === p.id ? "activo" : ""}
              onClick={() => setPestana(p.id)} aria-label={p.nombre}>
              <span className="pt-largo">{p.nombre}</span><span className="pt-corto" aria-hidden>{p.corto}</span>
            </button>
          ))}
        </nav>
        <div className="cab-acciones">
          <button className={`btn-icono${pestana === "reportes" ? " activo" : ""}`} aria-pressed={pestana === "reportes"}
            onClick={() => setPestana(pestana === "reportes" ? "mapa" : "reportes")} aria-label="Reportes ciudadanos"
            title="Reportes ciudadanos">
            {nuevos > 0 && <span className="insignia" aria-label={`${nuevos} reportes nuevos`}>{nuevos > 99 ? "99+" : nuevos}</span>}
            <svg {...ICONO}><path d="M4 13h4l1.5 3h5L16 13h4" /><path d="M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z" /></svg>
          </button>
          <a className="btn-claro btn-vista" href="/campo" aria-label="Vista de campo" title="Vista del equipo de campo (otra clave)">
            <svg {...ICONO}><path d="M12 21s-6-5.3-6-10a6 6 0 0 1 12 0c0 4.7-6 10-6 10z" /><circle cx="12" cy="11" r="2.2" /></svg>
            <span>Vista de campo</span>
          </a>
          <a className="btn-claro btn-vista" href="/" aria-label="Vista ciudadana" title="Vista ciudadana">
            <svg {...ICONO}><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></svg>
            <span>Vista ciudadana</span>
          </a>
          <button className="btn-icono" onClick={salir} aria-label="Salir" title="Salir">
            <svg {...ICONO}><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" /><path d="M10 16l-4-4 4-4M6 12h10" /></svg>
          </button>
        </div>
      </header>
      {error && <p className="error">{error}</p>}
      <main className={`contenido-panel vista-${pestana}`}>
        {pestana === "mapa" && (
          <Priorizacion key={filtroMapa?.n ?? 0} inicial={filtroMapa ?? undefined} puntos={puntos} amenazas={amenazas} sel={sel} onSel={setSel} onCambio={cargar}
            reportes={rep.bandeja?.reportes ?? []} verReportes={verReportes} onVerReportes={setVerReportes}
            onReporte={(c) => {
              setSelReporte(c);
              setPestana("reportes");
            }} />
        )}
        {pestana === "plan" && (plan
          ? <PlanZonas plan={plan} onPlan={setPlan} amenazas={amenazas} sintetico={estado?.sintetico ?? true}
            sel={zonaPlan} onSel={setZonaPlan}
            onVerMapa={(f) => { setSel(null); setFiltroMapa({ ...f, n: (filtroMapa?.n ?? 0) + 1 }); setPestana("mapa"); }} />
          : <p className="cargando pagina">Calculando el plan…</p>)}
        {pestana === "lluvia" && <Lluvia amenazas={amenazas} />}
        {pestana === "auditoria" && <Auditoria onAbrir={(id) => { setSel(id); setPestana("mapa"); }} />}
        {pestana === "reportes" && <Reportes amenazas={amenazas} bandeja={rep.bandeja} error={rep.error} cargar={rep.cargar}
          sel={selReporte} setSel={setSelReporte} />}
      </main>
    </div>
  );
}
