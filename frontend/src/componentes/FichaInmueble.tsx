import type { DetalleInmueble, Evaluacion, Factor } from "../tipos";
import { NOMBRE_NIVEL } from "../tipos";
import { api, num } from "../api";
import { Narracion } from "./Narrador";
import { COLOR_NIVEL } from "./Mapa";

function Insignia({ ev }: { ev: Evaluacion }) {
  if (ev.reubicado) return <span className="insignia reubicado">Reubicado</span>;
  return (
    <span className="insignia">
      <i className="punto" style={{ background: COLOR_NIVEL[ev.nivel] }} />
      {NOMBRE_NIVEL[ev.nivel]} · <b>{num(ev.puntaje)}</b>/100
    </span>
  );
}

function Barras({ factores, max }: { factores: Factor[]; max: number }) {
  return (
    <ul className="aportes">
      {factores.map((f) => (
        <li key={f.clave} title={`valor ${num(f.puntaje, 2)} × peso ${num(f.peso, 2)}`}>
          <span className="aporte-nombre">
            {f.nombre}
            <small>{f.faltante ? "sin dato (se usa 0,5)" : f.valor}</small>
          </span>
          <span className="aporte-pista">
            <span className={`aporte-barra ${f.faltante ? "faltante" : ""}`}
              style={{ width: `${max ? (100 * f.aporte) / max : 0}%` }} />
          </span>
          <span className="aporte-valor">+{num(f.aporte, 1)}</span>
        </li>
      ))}
    </ul>
  );
}

export default function FichaInmueble({ d, onCerrar }: { d: DetalleInmueble; onCerrar: () => void }) {
  const dom = d.antes.por_tipo[0];
  const fis = dom.factores.filter((f) => f.grupo === "fisica");
  const soc = dom.factores.filter((f) => f.grupo === "social");
  const max = Math.max(...dom.factores.map((f) => f.aporte));
  const personas = d.hogares.reduce((s, h) => s + (h.personas ?? 0), 0);
  const cambia = d.despues.puntaje !== d.antes.puntaje;
  return (
    <section className="ficha">
      <div className="detalle-cab">
        <div>
          <h2>Inmueble {d.id}</h2>
          <div className="zona-meta">{d.zona}</div>
        </div>
        <button className="cerrar" onClick={onCerrar} aria-label="Cerrar ficha">×</button>
      </div>
      <div className="ficha-antes-despues">
        <div>
          <small>Hoy</small>
          <Insignia ev={d.antes} />
        </div>
        <span aria-hidden>→</span>
        <div>
          <small>Con el plan ({d.medida_zona.nombre.toLowerCase()})</small>
          <Insignia ev={d.despues} />
        </div>
      </div>
      <p className="explicacion">{d.antes.explicacion}</p>
      {cambia && <p className="explicacion despues">{d.despues.explicacion}</p>}
      <Narracion clave={`inm:${d.id}`} pedir={() => api.narrarInmueble(d.id)} etiqueta="Explicar a la familia (QVAC)"
        titulo="Para la familia" />

      <h3>Cómo se calcula</h3>
      <p className="formula">
        100 × A {num(dom.a, 2)} × (0,5 × Vf {num(dom.vf, 2)} + 0,5 × Vs {num(dom.vs, 2)}) = <b>{num(dom.puntaje, 1)}</b>
      </p>
      <p className="nota">
        A: amenaza {dom.nivel_amenaza} de {dom.nombre_tipo.toLowerCase()}. Cada barra es lo que ese factor suma al
        puntaje; juntas dan el total.
      </p>
      <h4>Vulnerabilidad física</h4>
      <Barras factores={fis} max={max} />
      <h4>Vulnerabilidad social</h4>
      <Barras factores={soc} max={max} />

      {d.antes.por_tipo.length > 1 && (
        <p className="nota">
          También está en amenaza de{" "}
          {d.antes.por_tipo.slice(1).map((r) => `${r.nombre_tipo.toLowerCase()} (${r.nivel_amenaza}, riesgo ${num(r.puntaje)})`).join(" y ")}.
          Manda la amenaza con mayor riesgo.
        </p>
      )}
      <h3>Datos del inmueble</h3>
      <dl className="datos">
        <dt>Material</dt><dd>{d.material ?? "sin dato"}</dd>
        <dt>Estado</dt><dd>{d.estado ?? "sin dato"}</dd>
        <dt>Pisos</dt><dd>{d.pisos ?? "sin dato"}</dd>
        <dt>Ocupación informal</dt><dd>{d.ocupacion_informal === null ? "sin dato" : d.ocupacion_informal ? "sí" : "no"}</dd>
        <dt>Hogares</dt><dd>{d.hogares.length ? `${d.hogares.length} (${personas} personas)` : "sin registro"}</dd>
      </dl>
    </section>
  );
}
