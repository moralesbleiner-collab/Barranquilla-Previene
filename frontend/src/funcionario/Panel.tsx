/** Panel de la oficina de gestión del riesgo (rol funcionario): ingreso con clave y seis pestañas. */
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { alExpirarSesion, api, sesion } from "../api";
import Mapa from "../componentes/Mapa";
import { EstadoQVAC } from "../componentes/Narrador";
import { BandejaReportes, CapaReportes } from "../componentes/Reportes";
import type { Bandeja, EstadoDatos, GeoJSONAmenazas, Plan, PuntoInmueble } from "../tipos";
import Calidad from "./Calidad";
import Lluvia from "./Lluvia";
import PlanZonas from "./PlanZonas";
import Priorizacion from "./Priorizacion";
import Privacidad from "./Privacidad";
import "./panel.css";

type Pestana = "mapa" | "plan" | "lluvia" | "calidad" | "reportes" | "privacidad";
const PESTANAS: { id: Pestana; nombre: string }[] = [
  { id: "mapa", nombre: "Mapa y priorización" },
  { id: "plan", nombre: "Plan por zona" },
  { id: "lluvia", nombre: "Alertas por lluvia" },
  { id: "calidad", nombre: "Calidad de datos" },
  { id: "reportes", nombre: "Reportes ciudadanos" },
  { id: "privacidad", nombre: "Privacidad y bitácora" },
];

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

function Reportes({ amenazas }: { amenazas: GeoJSONAmenazas | null }) {
  const [bandeja, setBandeja] = useState<Bandeja | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cargar = useCallback(() => api.bandeja().then(setBandeja).catch((e) => setError(String(e.message ?? e))), []);
  useEffect(() => {
    cargar();
  }, [cargar]);
  return (
    <div className="cuerpo">
      <aside className="panel">
        {error && <p className="error-suave">{error}</p>}
        {!bandeja ? <p className="cargando">Cargando reportes…</p> : (
          <BandejaReportes bandeja={bandeja} sel={sel} onSel={setSel} onCambio={() => cargar()}
            onCerrar={() => setSel(null)} />
        )}
      </aside>
      <div className="zona-mapa">
        <Mapa amenazas={amenazas}>
          {bandeja && <CapaReportes reportes={bandeja.reportes} sel={sel} onSel={setSel} />}
        </Mapa>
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
    <div className="app">
      <header className="cabecera">
        <div>
          <h1>Barranquilla <span>Previene</span></h1>
          <p>Panel de gestión del riesgo · priorización, plan por zona y alertas</p>
        </div>
        {estado?.sintetico && (
          <div className="aviso-demo" title={estado.nota}>
            <b>DATOS SINTÉTICOS DEL RETO</b>
            <span>{estado.inmuebles} inmuebles · {estado.personas} personas · corte {estado.fecha_corte}</span>
          </div>
        )}
        <EstadoQVAC />
        <a className="btn-claro" href="/">Vista ciudadana</a>
        <button className="btn-claro" onClick={salir}>Salir</button>
      </header>
      <nav className="pestanas-panel" role="tablist" aria-label="Secciones del panel">
        {PESTANAS.map((p) => (
          <button key={p.id} role="tab" aria-selected={pestana === p.id} className={pestana === p.id ? "activo" : ""}
            onClick={() => setPestana(p.id)}>{p.nombre}</button>
        ))}
      </nav>
      {error && <p className="error">{error}</p>}
      <main className="contenido-panel">
        {pestana === "mapa" && (
          <Priorizacion puntos={puntos} amenazas={amenazas} sel={sel} onSel={setSel} onCambio={cargar} />
        )}
        {pestana === "plan" && (plan ? <PlanZonas plan={plan} /> : <p className="cargando pagina">Calculando el plan…</p>)}
        {pestana === "lluvia" && <Lluvia amenazas={amenazas} />}
        {pestana === "calidad" && <Calidad onAbrir={(id) => { setSel(id); setPestana("mapa"); }} />}
        {pestana === "reportes" && <Reportes amenazas={amenazas} />}
        {pestana === "privacidad" && <Privacidad />}
      </main>
    </div>
  );
}
