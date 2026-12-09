/** Ficha de un inmueble para el funcionario: por qué tiene ese puntaje, qué propone el plan, hogares (minimizados),
 * visitas de campo y la ficha imprimible para la familia. */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, fechaHora, num } from "../api";
import { Narracion } from "../componentes/Narrador";
import type { Consulta, DetalleInmueble, Factor } from "../tipos";
import { NOMBRE_NIVEL, NOMBRE_TIPO, TIPOS } from "../tipos";
import { Chip, ChipMedida, siNo } from "./comunes";
import Desplegable from "../componentes/Desplegable";

const f2 = (x: number) => num(x, 2);

/** Barras de un grupo de vulnerabilidad: cuánto suma cada factor al puntaje. */
function Aportes({ factores, max }: { factores: Factor[]; max: number }) {
  return (
    <div className="aportes">
      {[...factores].sort((a, b) => b.aporte - a.aporte).map((f) => (
        <div key={f.clave} className="aporte-fila" title={`Valor ${f2(f.puntaje)} × peso ${f2(f.peso)}`}>
          <span className="aporte-nombre">{f.nombre}<small>{f.valor}{f.faltante && ` · se usa ${f2(f.puntaje)}`}</small></span>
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

/** Contacto del hogar: canal y teléfono (ya viene enmascarado en los datos: 314***6696 → 314 ••• 6696). */
function Contacto({ h }: { h: DetalleInmueble["hogares"][number] }) {
  if (!h.acepta_notificaciones) {
    return (
      <span className="hogar-contacto sin" title="El hogar no acepta mensajes" aria-label="No acepta mensajes">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
          strokeLinejoin="round" aria-hidden><path d="M18 8a6 6 0 0 0-9.3-5M6 8c0 7-3 9-3 9h13M13.7 21a2 2 0 0 1-3.4 0M3 3l18 18" /></svg>
        No acepta
      </span>
    );
  }
  if (!h.telefono && !h.canal) return <span className="hogar-contacto sin">Sin contacto</span>;
  const tel = h.telefono?.replace(/\*+/g, " ••• ").replace(/\s+/g, " ").trim();
  return (
    <span className="hogar-contacto" title={h.canal ? `Canal preferido: ${h.canal}` : undefined}
      aria-label={`${h.canal ? `${h.canal}: ` : ""}${tel ?? ""}`}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
        strokeLinejoin="round" aria-hidden><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" /></svg>
      {tel ?? h.canal}
    </span>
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
  const [res, setRes] = useState<{ puntaje: number; posicion: number; retirados: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const enviar = () => {
    setEnviando(true);
    setError(null);
    api.registrarVisita({
      id_inmueble: d.id, estado_estructural: estado || null, material: material || null,
      muro_contencion: muro === "" ? null : muro === "si", senales, notas,
    }).then((r) => {
      setRes({ puntaje: r.despues.puntaje, posicion: r.despues.posicion, retirados: r.datos_retirados });
      setSenales([]);
      setNotas("");
      onHecho();
    }).catch((e) => setError(String(e.message ?? e))).finally(() => setEnviando(false));
  };
  return (
    <div className="form-visita">
      <div className="campo-form"><span>Estado estructural</span>
        <Desplegable value={estado} onChange={setEstado} ariaLabel="Estado estructural"
          options={[{ value: "", label: "Sin cambio" }, ...["Bueno", "Regular", "Malo"].map((x) => ({ value: x, label: x }))]} />
      </div>
      <div className="campo-form"><span>Material predominante</span>
        <Desplegable value={material} onChange={setMaterial} ariaLabel="Material predominante"
          options={[{ value: "", label: "Sin cambio" },
            ...["Bloque/concreto", "Mixto", "Bahareque", "Madera", "Materiales recuperados"].map((x) => ({ value: x, label: x }))]} />
      </div>
      {d.tipo === "deslizamiento" && (
        <div className="campo-form"><span>Muro de contención</span>
          <Desplegable value={muro} onChange={setMuro} ariaLabel="Muro de contención"
            options={[{ value: "", label: "Sin cambio" }, { value: "si", label: "Sí" }, { value: "no", label: "No" }]} />
        </div>
      )}
      <div className="campo-form">
        <span id={`senales-${d.id}`}>Señales observadas</span>
        <div className="chips-senales" role="group" aria-labelledby={`senales-${d.id}`}>
          {Object.entries(SENALES).map(([k, v]) => {
            const on = senales.includes(k);
            return (
              <button key={k} type="button" className={`chip-senal${on ? " activo" : ""}`} aria-pressed={on}
                onClick={() => setSenales((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))}>
                {on && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"
                  strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
                {v}
              </button>
            );
          })}
        </div>
      </div>
      <label className="campo-form"><span>Notas</span>
        <textarea value={notas} maxLength={600} rows={3} placeholder="Observaciones de la visita…"
          onChange={(e) => setNotas(e.target.value)} />
        <small className="nota">Sin nombres ni teléfonos: si aparecen, se borran solos.</small>
      </label>
      <button className="btn-principal" disabled={enviando} onClick={enviar}>
        {enviando ? "Guardando…" : "Guardar visita y recalcular"}
      </button>
      {res && (
        <div className="aviso-ok" role="status">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"
            strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          <div>
            <b>Visita guardada · Nuevo puntaje: {num(res.puntaje, 1)} (Puesto {res.posicion})</b>
            {res.retirados > 0 && <small>Se borraron datos personales de las notas.</small>}
          </div>
        </div>
      )}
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
          <h2>{d.direccion_aprox}</h2>
          <p>{d.barrio} · {d.localidad} · {d.id} · {d.id_zona}</p>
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
          {a.confianza && (
            <p className="posicion" title="Qué tan estable es el nivel si cambian los pesos del modelo (análisis de sensibilidad del equipo de datos)">
              Confianza del nivel: <b>{a.confianza}</b>
            </p>
          )}
        </div>
      </div>
      <div className="multiplicadores">
        <div>
          <h4>Amenaza{a.secundaria_dominante && ` · domina ${NOMBRE_TIPO[a.amenaza_dominante].toLowerCase()}`}</h4>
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
            <dt>Dirección</dt><dd>{d.direccion_aprox}</dd>
            <dt>Punto en el mapa</dt>
            <dd>{d.ubicacion_direccion === "cruce" || d.ubicacion_direccion === "cruce_aproximado"
              ? "Por la dirección (cruce de la calle y la carrera)"
              : d.ubicacion_direccion === "calles_sin_cruce"
                ? "Por la dirección, aproximado: la calle y la carrera no se cruzan en el mapa"
                : "Por la coordenada (no hay calle y carrera numeradas cerca)"}</dd>
            {d.direccion_original && d.direccion_original !== d.direccion_aprox && (
              <><dt>Dirección del registro original</dt><dd>{d.direccion_original}</dd></>
            )}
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
            <ul className="hogares">
              {d.hogares.map((h, i) => {
                const vulnerables = h.menores_5 + h.adultos_mayores + h.personas_discapacidad;
                const sisben = !h.grupo_sisben ? "Sin SISBÉN" : /^[A-D]$/.test(h.grupo_sisben) ? `SISBÉN ${h.grupo_sisben}` : h.grupo_sisben;
                const detalleVul = [h.menores_5 && `${h.menores_5} menores de 5`, h.adultos_mayores && `${h.adultos_mayores} mayores`,
                  h.personas_discapacidad && `${h.personas_discapacidad} con discapacidad`].filter(Boolean).join(", ");
                return (
                  <li key={h.id} className="hogar">
                    <div className="hogar-l1">
                      <b>Hogar {i + 1} · {h.num_personas} {h.num_personas === 1 ? "persona" : "personas"}</b>
                      {h.tenencia && <span className="hogar-tenencia">{h.tenencia}</span>}
                    </div>
                    <div className="hogar-l2">
                      <span title={detalleVul || undefined}>
                        {sisben} · {vulnerables > 0 ? `${vulnerables} ${vulnerables === 1 ? "vulnerable" : "vulnerables"}` : "sin vulnerables"}
                      </span>
                      <Contacto h={h} />
                    </div>
                  </li>
                );
              })}
            </ul>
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
          <p className="formula-inm">100 × A {f2(a.a)} × (0,45·VF {f2(a.vf)} + 0,55·VS {f2(a.vs)}) × E {f2(a.e)} ÷ 45,5 × 100
            {a.sin_tope > 100 && ` = ${num(a.sin_tope, 1)} → tope 100`}</p>
          <ul className="lista-calculo">
            {a.amenaza.map((f) => <li key={f.clave}>{f.nombre}: {f2(f.puntaje)} × peso {f2(f.peso)}</li>)}
            <li>Exposición: {a.exposicion.valor} personas → E {f2(a.e)}</li>
            {Object.keys(a.riesgos).length > 1 && (
              <li>Riesgo por amenaza: {TIPOS.filter((t) => a.riesgos[t] !== undefined)
                .map((t) => `${NOMBRE_TIPO[t].toLowerCase()} ${num(a.riesgos[t] ?? 0, 1)}${t === d.tipo ? " (la de su zona)" : ""}`)
                .join(" · ")}. Manda la mayor.</li>
            )}
            <li>{d.menores_5} menores de 5 · {d.adultos_mayores} adultos mayores · {d.personas_discapacidad} con discapacidad</li>
          </ul>
          <p className="nota">Código predial: {d.codigo_predial}</p>
        </Acordeon>
      </div>
      {imprimir && <FichaFamilia d={d} consejos={consejos} onCerrar={() => setImprimir(false)} />}
    </div>
  );
}
