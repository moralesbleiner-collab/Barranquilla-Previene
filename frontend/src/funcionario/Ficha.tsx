/** Ficha de un inmueble para el funcionario: por qué tiene ese puntaje, qué propone el plan, hogares (minimizados),
 * visitas de campo y la ficha imprimible para la familia. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, fechaHora, num } from "../api";
import { Narracion } from "../componentes/Narrador";
import type { Consulta, DetalleInmueble, Factor } from "../tipos";
import { NOMBRE_NIVEL } from "../tipos";
import { Chip, ChipMedida, siNo } from "./comunes";

const f2 = (x: number) => num(x, 2);

/** Barras de un grupo de vulnerabilidad: cuánto suma cada factor al puntaje. */
function Aportes({ factores, max }: { factores: Factor[]; max: number }) {
  return (
    <div className="aportes">
      {[...factores].sort((a, b) => b.aporte - a.aporte).map((f) => (
        <div key={f.clave} className="aporte-fila" title={`Valor ${f2(f.puntaje)} × peso ${f2(f.peso)}`}>
          <span className="aporte-nombre">{f.nombre}<small>{f.valor}{f.faltante && " · sin dato (0,5)"}</small></span>
          <span className="aporte-pista">
            <span className={`aporte-barra${f.faltante ? " faltante" : ""}`} style={{ width: `${(f.aporte / max) * 100}%` }} />
          </span>
          <span className="aporte-valor">+{num(f.aporte, 1)}</span>
        </div>
      ))}
    </div>
  );
}

/** Tarjeta desplegable estilo iOS: título, resumen corto y flecha; cerrada por defecto. */
function Acordeon({ titulo, resumen, children }: { titulo: string; resumen?: React.ReactNode; children: React.ReactNode }) {
  return (
    <details className="acordeon">
      <summary>
        <span className="ac-titulo">{titulo}</span>
        {resumen !== undefined && <span className="ac-resumen">{resumen}</span>}
        <svg className="ac-flecha" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
      </summary>
      <div className="ac-cuerpo">{children}</div>
    </details>
  );
}

const SENALES: Record<string, string> = {
  grietas: "Grietas", humedad: "Humedad", inclinacion: "Inclinación", socavacion: "Socavación",
  construccion_nueva: "Construcción nueva",
};

function FormVisita({ d, onHecho }: { d: DetalleInmueble; onHecho: () => void }) {
  const [estado, setEstado] = useState(d.estado_estructural ?? "");
  const [material, setMaterial] = useState(d.material ?? "");
  const [muro, setMuro] = useState<string>(d.muro_contencion === null ? "" : d.muro_contencion ? "si" : "no");
  const [senales, setSenales] = useState<string[]>([]);
  const [notas, setNotas] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [res, setRes] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const enviar = () => {
    setEnviando(true);
    setError(null);
    api.registrarVisita({
      id_inmueble: d.id, estado_estructural: estado || null, material: material || null,
      muro_contencion: muro === "" ? null : muro === "si", senales, notas,
    }).then((r) => {
      setRes(`Visita guardada. Riesgo: ${num(r.antes.puntaje, 1)} → ${num(r.despues.puntaje, 1)} (puesto ${r.antes.posicion} → ${r.despues.posicion}).`
        + (r.datos_retirados ? " Se borraron datos personales de las notas." : ""));
      onHecho();
    }).catch((e) => setError(String(e.message ?? e))).finally(() => setEnviando(false));
  };
  return (
    <div className="form-visita">
      <label>Estado estructural
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="">Sin cambio</option>
          {["Bueno", "Regular", "Malo"].map((x) => <option key={x}>{x}</option>)}
        </select>
      </label>
      <label>Material predominante
        <select value={material} onChange={(e) => setMaterial(e.target.value)}>
          <option value="">Sin cambio</option>
          {["Bloque/concreto", "Mixto", "Bahareque", "Madera", "Materiales recuperados"].map((x) => <option key={x}>{x}</option>)}
        </select>
      </label>
      {d.tipo === "deslizamiento" && (
        <label>Muro de contención
          <select value={muro} onChange={(e) => setMuro(e.target.value)}>
            <option value="">Sin cambio</option><option value="si">Sí</option><option value="no">No</option>
          </select>
        </label>
      )}
      <fieldset>
        <legend>Señales observadas</legend>
        {Object.entries(SENALES).map(([k, v]) => (
          <label key={k} className="check">
            <input type="checkbox" checked={senales.includes(k)}
              onChange={() => setSenales((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))} /> {v}
          </label>
        ))}
      </fieldset>
      <label>Notas (sin nombres ni teléfonos: se borran solos)
        <textarea value={notas} maxLength={600} rows={2} onChange={(e) => setNotas(e.target.value)} />
      </label>
      <button className="btn-principal" disabled={enviando} onClick={enviar}>
        {enviando ? "Guardando…" : "Guardar visita y recalcular"}
      </button>
      {res && <p className="ok">{res}</p>}
      {error && <p className="error-suave">{error}</p>}
    </div>
  );
}

/** Ficha para entregar a la familia: solo la vivienda, su riesgo, lo que propone el plan y qué hacer. */
function FichaFamilia({ d, consejos, onCerrar }: { d: DetalleInmueble; consejos: Consulta | null; onCerrar: () => void }) {
  const cerrar = useRef(onCerrar);
  cerrar.current = onCerrar;
  useEffect(() => {
    const t = setTimeout(() => window.print(), 300);
    const despues = () => cerrar.current();
    window.addEventListener("afterprint", despues);
    return () => {
      clearTimeout(t);
      window.removeEventListener("afterprint", despues);
    };
  }, []);
  const c = consejos?.consejos.find((x) => x.tipo === d.tipo);
  const acciones = d.acciones_plan.filter((a) => a.medida !== "comunicar");
  return createPortal(
    <div className="imprimible">
      <header>
        <div>
          <h1>Barranquilla Previene</h1>
          <p>Ficha de riesgo de la vivienda · {fechaHora(new Date().toISOString())}</p>
        </div>
        <span className="sello">DATOS SINTÉTICOS · DEMOSTRACIÓN</span>
      </header>
      <section className="imp-fila">
        <div><small>Vivienda</small><b>{d.direccion_aprox}</b><span>{d.barrio} · {d.localidad}</span></div>
        <div><small>Zona</small><b>{d.id_zona}</b><span>{d.nombre_zona}</span></div>
        <div><small>Amenaza</small><b>{d.nombre_tipo} · {d.nivel_amenaza}</b><span>{d.fuente_amenaza}</span></div>
      </section>
      <section className={`imp-nivel n-${d.antes.nivel}`}>
        <div className="imp-puntaje">{num(d.antes.puntaje)}<small>/100</small></div>
        <div>
          <b>Riesgo {NOMBRE_NIVEL[d.antes.nivel].toLowerCase()}</b>
          <p>El puntaje combina la amenaza del lugar, el estado de la construcción, la situación de las familias y cuántas
            personas viven aquí. Es una estimación para priorizar, no un dictamen técnico.</p>
        </div>
      </section>
      <h2>Qué propone el plan para su vivienda</h2>
      <ul>
        {acciones.length ? acciones.map((a) => <li key={a.accion}><b>{a.medida_nombre}:</b> {a.accion}.</li>)
          : <li>Información y preparación de las familias de la zona.</li>}
        {d.despues.reubicado ? <li>Con el plan, su hogar sería acompañado en un proceso de reasentamiento.</li>
          : d.despues.puntaje < d.antes.puntaje
            ? <li>Con estas medidas el riesgo bajaría a {num(d.despues.puntaje)}/100 ({NOMBRE_NIVEL[d.despues.nivel].toLowerCase()}).</li>
            : null}
      </ul>
      <p className="imp-aviso">Es una propuesta de análisis, no una decisión de la alcaldía. Cualquier obra o traslado se define
        con estudios detallados y se le informará directamente.</p>
      {c && (
        <div className="imp-cols">
          <div><h2>Señales de alerta</h2><ul>{c.senales.map((x) => <li key={x}>{x}</li>)}</ul></div>
          <div><h2>Antes</h2><ul>{c.antes.map((x) => <li key={x}>{x}</li>)}</ul></div>
          <div><h2>Durante</h2><ul>{c.durante.map((x) => <li key={x}>{x}</li>)}</ul></div>
        </div>
      )}
      <section className="imp-fila imp-llenar">
        <div><small>Punto de encuentro</small><b>______________________</b></div>
        <div><small>Ruta de evacuación</small><b>______________________</b></div>
        <div><small>Emergencias</small><b>Línea 123</b></div>
      </section>
      <footer>Ficha {d.id} · Esta hoja no contiene datos personales del hogar.</footer>
    </div>,
    document.body,
  );
}

export default function Ficha({ id, onCerrar, onCambio }: { id: string; onCerrar: () => void; onCambio: () => void }) {
  const [d, setD] = useState<DetalleInmueble | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verVisita, setVerVisita] = useState(false);
  const [imprimir, setImprimir] = useState(false);
  const [consejos, setConsejos] = useState<Consulta | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let vivo = true;
    setError(null);
    api.inmueble(id).then((x) => vivo && setD(x)).catch((e) => vivo && setError(String(e.message ?? e)));
    return () => {
      vivo = false;
    };
  }, [id, version]);

  if (error) return <div className="ficha"><p className="error-suave">{error}</p></div>;
  if (!d) return <div className="ficha"><p className="cargando">Cargando ficha…</p></div>;
  const a = d.antes;
  const fisica = a.factores.filter((f) => f.grupo === "fisica");
  const social = a.factores.filter((f) => f.grupo === "social");
  const suma = (fs: Factor[]) => fs.reduce((t, f) => t + f.aporte, 0);
  const maxAporte = Math.max(1, ...a.factores.map((f) => f.aporte));
  const abrirImpresion = () => {
    api.consulta(d.lat, d.lon).then(setConsejos).catch(() => setConsejos(null)).finally(() => setImprimir(true));
  };

  return (
    <div className="ficha">
      <div className="ficha-cab">
        <div>
          <h2>{d.id}</h2>
          <p>{d.direccion_aprox} · {d.barrio} · {d.id_zona}</p>
        </div>
        <button className="cerrar" onClick={onCerrar} aria-label="Cerrar ficha">×</button>
      </div>

      <div className="ficha-puntaje">
        <div className={`gran-puntaje n-${a.nivel}`} style={{ "--p": Math.min(100, Math.max(0, a.puntaje)) } as React.CSSProperties}
          role="img" aria-label={`Puntaje ${num(a.puntaje)} de 100`}>
          <span>{num(a.puntaje)}<small>/100</small></span>
        </div>
        <div>
          <Chip nivel={a.nivel} />
          <p className="posicion">Puesto <b>{a.posicion}</b> de {num(d.total)}</p>
        </div>
      </div>
      <div className="multiplicadores">
        <div>
          <h4>Amenaza</h4>
          {a.amenaza.map((f) => <p key={f.clave}><span>{f.nombre}</span><b>{f.valor}</b></p>)}
        </div>
        <div>
          <h4>Exposición</h4>
          <p className="mult-valor">{a.exposicion.valor} <small>personas</small></p>
          <p><span>{d.menores_5 + d.adultos_mayores + d.personas_discapacidad} vulnerables</span></p>
        </div>
      </div>
      <section className="tarjeta-plan">
        <div className="tp-cab">
          <h3>Qué propone el plan</h3>
          <ChipMedida medida={d.zona.medida} />
        </div>
        <p className="tp-zona">Zona {d.zona.id} · prioridad {d.zona.orden}</p>
        <ul className="lista-acciones">
          {d.acciones_plan.map((x) => <li key={x.accion}><b>{x.medida_nombre}:</b> {x.accion}</li>)}
        </ul>
        <p className="tp-despues">Con el plan: {d.despues.reubicado ? <Chip nivel="reubicado" /> : <Chip nivel={d.despues.nivel} puntaje={d.despues.puntaje} />}</p>
        <div className="fila-botones">
          <button className="btn-principal" onClick={abrirImpresion}>Imprimir ficha para la familia</button>
          <button className="btn-secundario" onClick={() => setVerVisita(!verVisita)}>
            {verVisita ? "Cancelar visita" : "Registrar visita"}
          </button>
        </div>
        {verVisita && <FormVisita d={d} onHecho={() => { setVersion((v) => v + 1); onCambio(); }} />}
        <Narracion clave={`inm:${d.id}:${a.puntaje}`} pedir={() => api.narrarInmueble(d.id)}
          etiqueta="Explicar para la familia (QVAC)" titulo="Explicación para la familia" />
      </section>

      <div className="acordeones">
        <Acordeon titulo="Vulnerabilidad física" resumen={`+${num(suma(fisica), 1)} pts`}>
          <Aportes factores={fisica} max={maxAporte} />
        </Acordeon>
        <Acordeon titulo="Vulnerabilidad social" resumen={`+${num(suma(social), 1)} pts`}>
          <Aportes factores={social} max={maxAporte} />
        </Acordeon>
        <Acordeon titulo="Datos del inmueble" resumen={`${d.uso}${d.estrato ? ` · estrato ${d.estrato}` : ""}`}>
          <dl className="datos">
            <dt>Uso · estrato</dt><dd>{d.uso} · {d.estrato ?? "sin dato"}</dd>
            <dt>Ocupación</dt><dd>{d.tipo_ocupacion ?? "sin dato"}</dd>
            <dt>Material</dt><dd>{d.material ?? <em>sin dato</em>}</dd>
            <dt>Estado estructural</dt><dd>{d.estado_estructural ?? <em>sin dato</em>}</dd>
            <dt>Pisos · año</dt><dd>{d.num_pisos ?? "?"} · {d.anio_construccion ?? "?"}</dd>
            <dt>Alcantarillado</dt><dd>{siNo(d.alcantarillado)}</dd>
            {d.tipo === "deslizamiento" && <><dt>Muro de contención</dt><dd>{siNo(d.muro_contencion)}</dd></>}
            <dt>Eventos previos</dt><dd>{d.eventos_previos}{d.fecha_ultimo_evento && ` (último ${d.fecha_ultimo_evento})`}</dd>
            <dt>Última visita técnica</dt><dd>{d.fecha_ultima_visita ?? <em>nunca</em>}</dd>
          </dl>
          {d.marcas.length > 0 && (
            <p className="marcas">{d.marcas.map((m) => <span key={m} className="marca-dato">{m.replace(/_/g, " ")}</span>)}</p>
          )}
        </Acordeon>
        <Acordeon titulo="Hogares registrados" resumen={`${d.hogares.length} ${d.hogares.length === 1 ? "hogar" : "hogares"}`}>
          <p className="nota">Datos minimizados.</p>
          {d.hogares.length === 0 ? <p className="nota">Sin hogares (uso sin residentes).</p> : (
            <table className="tabla">
              <thead><tr><th>Personas</th><th>Vulnerables</th><th>SISBÉN</th><th>Tenencia</th><th>Contacto</th></tr></thead>
              <tbody>
                {d.hogares.map((h) => (
                  <tr key={h.id}>
                    <td>{h.num_personas}</td>
                    <td>{h.menores_5 + h.adultos_mayores + h.personas_discapacidad}</td>
                    <td>{h.grupo_sisben ?? "—"}</td>
                    <td>{h.tenencia ?? "—"}</td>
                    <td>{h.acepta_notificaciones ? `${h.canal ?? ""}${h.telefono ? ` · ${h.telefono}` : ""}` : <em>no acepta mensajes</em>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Acordeon>
        {d.visitas.length > 0 && (
          <Acordeon titulo="Visitas registradas" resumen={`${d.visitas.length}`}>
            <ul className="lista-visitas">
              {d.visitas.map((v) => (
                <li key={v.id}>{v.fecha}: {v.estado_estructural ?? "—"} · {v.material ?? "—"}
                  {v.senales.length > 0 && ` · ${v.senales.map((s) => SENALES[s] ?? s).join(", ")}`}
                  {v.notas && <em> «{v.notas}»</em>} <small>(antes {num(v.puntaje_antes, 1)})</small></li>
              ))}
            </ul>
          </Acordeon>
        )}
        <Acordeon titulo="Cálculo del puntaje" resumen={`${num(a.puntaje)}/100`}>
          <p className="explicacion">{a.explicacion}</p>
          <p className="formula-inm">100 × A {f2(a.a)} × E {f2(a.e)} × (0,5·Vf {f2(a.vf)} + 0,5·Vs {f2(a.vs)})</p>
          <ul className="lista-calculo">
            {a.amenaza.map((f) => <li key={f.clave}>{f.nombre}: {f2(f.puntaje)} × peso {f2(f.peso)}</li>)}
            <li>Exposición: {a.exposicion.valor} personas → E {f2(a.e)}</li>
            <li>{d.menores_5} menores de 5 · {d.adultos_mayores} adultos mayores · {d.personas_discapacidad} con discapacidad</li>
          </ul>
          <p className="nota">Código predial: {d.codigo_predial}</p>
        </Acordeon>
      </div>
      {imprimir && <FichaFamilia d={d} consejos={consejos} onCerrar={() => setImprimir(false)} />}
    </div>
  );
}
