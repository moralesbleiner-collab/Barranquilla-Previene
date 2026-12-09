import type { Conteo, Plan, ZonaPlan } from "../tipos";
import { NIVELES, NOMBRE_NIVEL } from "../tipos";
import { api, num } from "../api";
import { COLOR_NIVEL } from "./Mapa";
import { MensajesComunidad, Narracion } from "./Narrador";

const TEXTO_SOBRE: Record<string, string> = { bajo: "#ffffff", medio: "#0b0b0b", alto: "#0b0b0b", critico: "#ffffff" };

/** Barra segmentada alta: un total partido por nivel. Cifra dentro solo si cabe. */
export function BarraNiveles({ conteo, etiqueta }: { conteo: Conteo; etiqueta: string }) {
  const total = NIVELES.reduce((s, n) => s + conteo[n], 0) || 1;
  return (
    <div className="barra-fila">
      <span className="barra-etiqueta">{etiqueta}</span>
      <div className="barra-seg" role="img"
        aria-label={`${etiqueta}: ` + NIVELES.map((n) => `${NOMBRE_NIVEL[n]} ${conteo[n]}`).join(", ")}>
        {NIVELES.filter((n) => conteo[n] > 0).map((n) => {
          const pct = (100 * conteo[n]) / total;
          return (
            <div key={n} className="seg" style={{ flexGrow: conteo[n], background: COLOR_NIVEL[n], color: TEXTO_SOBRE[n] }}
              title={`${NOMBRE_NIVEL[n]}: ${num(conteo[n])} inmuebles (${num(pct)} %)`}>
              {pct >= 9 ? num(conteo[n]) : ""}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function LeyendaNiveles({ conPlan }: { conPlan?: boolean }) {
  return (
    <div className="leyenda-niveles">
      {NIVELES.map((n) => (
        <span key={n} className="leyenda-item">
          <i className="punto" style={{ background: COLOR_NIVEL[n] }} />
          {NOMBRE_NIVEL[n]}
          <small>{n === "bajo" ? "< 25" : n === "medio" ? "25–49" : n === "alto" ? "50–74" : "≥ 75"}</small>
        </span>
      ))}
      {conPlan && (
        <span className="leyenda-item">
          <i className="punto hueco" />
          Reubicado
        </span>
      )}
    </div>
  );
}

export function Resumen({ plan }: { plan: Plan }) {
  const r = plan.resumen;
  const bajan = r.criticos_que_bajan;
  return (
    <section className="resumen">
      <div className="pregunta">¿Cuántos inmuebles críticos bajarían de nivel si se ejecuta el plan?</div>
      <div className="cifras">
        <div className="cifra">
          <span className="valor">{num(bajan)}</span>
          <span className="rotulo">de {num(r.criticos_antes)} críticos bajan de nivel</span>
        </div>
        <div className="cifra">
          <span className="valor">{num(r.conteo_despues.critico)}</span>
          <span className="rotulo">críticos quedarían con el plan</span>
        </div>
        <div className="cifra">
          <span className="valor">{num(r.personas_en_criticos_antes - r.personas_en_criticos_despues)}</span>
          <span className="rotulo">personas dejan de vivir en riesgo crítico</span>
        </div>
      </div>
      <BarraNiveles conteo={r.conteo_antes} etiqueta="Hoy" />
      <BarraNiveles conteo={r.conteo_despues} etiqueta="Con el plan" />
      <LeyendaNiveles />
      <p className="nota">
        {num(r.inmuebles)} inmuebles en {num(r.zonas)} zonas. Riesgo medio: {num(r.riesgo_medio_antes, 1)} hoy,{" "}
        {num(r.riesgo_medio_despues, 1)} con el plan.
        {r.reubicados > 0 && ` Incluye ${num(r.reubicados)} hogares reubicados.`}
      </p>
      <Narracion clave="plan" pedir={api.narrarPlan} etiqueta="Resumen para la alcaldía (QVAC)"
        titulo="Resumen del plan en palabras sencillas" />
    </section>
  );
}

export function ListaZonas({ zonas, zonaSel, onZona }: {
  zonas: ZonaPlan[];
  zonaSel: string | null;
  onZona: (z: string | null) => void;
}) {
  return (
    <section>
      <h2>¿Qué zonas atiendo primero, con qué medida y por qué?</h2>
      <ol className="zonas">
        {zonas.map((z) => (
          <li key={z.zona}>
            <button className={`zona ${zonaSel === z.zona ? "activa" : ""}`}
              onClick={() => onZona(zonaSel === z.zona ? null : z.zona)} aria-expanded={zonaSel === z.zona}>
              <span className="orden">{z.orden}</span>
              <span className="zona-cuerpo">
                <span className="zona-nombre">{z.zona}</span>
                <span className="zona-meta">
                  <span className={`medida m-${z.medida}`}>{z.medida_nombre}</span>
                  {z.nombre_tipo} ·{" "}
                  {z.conteo_antes.critico > 0
                    ? `${z.conteo_antes.critico} críticos → ${z.conteo_despues.critico}`
                    : `${z.conteo_antes.alto} en riesgo alto`}
                </span>
                <span className="zona-porque">{z.por_que_orden}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function DetalleZona({ z, onCerrar }: { z: ZonaPlan; onCerrar: () => void }) {
  return (
    <section className="detalle-zona">
      <div className="detalle-cab">
        <span className="orden grande">{z.orden}</span>
        <div>
          <h2>{z.zona}</h2>
          <div className="zona-meta">
            Amenaza dominante: {z.nombre_tipo.toLowerCase()} · {num(z.inmuebles)} inmuebles · {num(z.personas)} personas
          </div>
        </div>
        <button className="cerrar" onClick={onCerrar} aria-label="Volver al plan">×</button>
      </div>
      <div className="recomendacion">
        <span className={`medida m-${z.medida}`}>{z.medida_nombre}</span>
        <strong>{z.accion}</strong>
        <p>{z.por_que}</p>
      </div>
      <Narracion clave={`zona:${z.zona}`} pedir={() => api.narrarZona(z.zona)} etiqueta="Explicar en palabras sencillas (QVAC)"
        titulo="Explicación de la zona" />
      <MensajesComunidad zona={z.zona} />
      <BarraNiveles conteo={z.conteo_antes} etiqueta="Hoy" />
      <BarraNiveles conteo={z.conteo_despues} etiqueta="Con el plan" />
      <h3>Las cuatro medidas, simuladas en esta zona</h3>
      <table className="comparacion">
        <thead>
          <tr>
            <th>Medida</th>
            <th>Críticos que bajan</th>
            <th title="Críticos que, después de la medida, siguen en riesgo alto o crítico">Críticos aún en alto o crítico</th>
            <th>Inmuebles que bajan</th>
            <th>Riesgo medio</th>
          </tr>
        </thead>
        <tbody>
          {z.comparacion.map((c) => (
            <tr key={c.medida} className={c.medida === z.medida ? "elegida" : ""}>
              <td>
                {c.nombre}
                {c.medida === z.medida && <span className="marca"> ✓ elegida</span>}
                {c.reubicados ? <small> ({c.reubicados} hogares)</small> : null}
              </td>
              {c.aplicable ? (
                <>
                  <td>{num(c.criticos_que_bajan ?? 0)} de {num(z.conteo_antes.critico)}</td>
                  <td>{num(c.criticos_siguen_altos ?? 0)}</td>
                  <td>{num(c.inmuebles_que_bajan ?? 0)}</td>
                  <td>{num(z.riesgo_medio_antes, 1)} → {num(c.riesgo_medio_despues ?? 0, 1)}</td>
                </>
              ) : (
                <td colSpan={4} className="no-aplica">{c.nota}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {z.conteo_antes.critico > 0 && (
        <p className="nota">
          Regla: si con mitigar más de la mitad de los críticos sigue en riesgo alto o crítico, el riesgo no es mitigable
          y se reubica (solo inundación y deslizamiento).
        </p>
      )}
      <p className="nota">Toca un inmueble en el mapa para ver por qué tiene ese puntaje.</p>
    </section>
  );
}
