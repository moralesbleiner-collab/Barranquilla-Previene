/** Ficha de un inmueble para el funcionario: por qué tiene ese puntaje, qué propone el plan, hogares (minimizados),
 * visitas de campo (las registra el equipo de campo, en /campo) y la ficha imprimible para la familia. */
import { BotonCerrar, useEscape } from "../componentes/cierre";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import PuntosAyuda from "../componentes/PuntosAyuda";
import type { PuntoAyuda, RutaAyuda } from "../api_ayuda";
import { createPortal } from "react-dom";
import { api, fechaHora, num } from "../api";
import { Narracion } from "../componentes/Narrador";
import Info from "../componentes/Info";
import { COLOR_NIVEL } from "../componentes/Mapa";
import type { Consulta, DetalleInmueble, EstadoVivo, Factor, Nivel, UmbralFicha } from "../tipos";
import { NOMBRE_NIVEL, NOMBRE_TIPO, TIPOS } from "../tipos";
import { SENALES } from "../componentes/FormVisita";
import { ChipMedida, siNo } from "./comunes";

const f2 = (x: number) => num(x, 2);
const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const plural = (n: number, uno: string, varios: string) => `${num(n)} ${n === 1 ? uno : varios}`;

/** Forma además del color: triángulo = crítico, círculo con «!» = alto, círculo a medias = medio, visto = bajo. */
export function IconoNivel({ nivel }: { nivel: Nivel }) {
  const p = { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.4,
    strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (nivel === "critico") return <svg {...p}><path d="M12 3 2.5 20h19L12 3Z" /><path d="M12 10v4M12 17.2h.01" /></svg>;
  if (nivel === "alto") return <svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v5.5M12 16.5h.01" /></svg>;
  if (nivel === "medio") return <svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" /></svg>;
  return <svg {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
}

/** Nivel de riesgo con color, forma y texto (nunca solo color). */
export function InsigniaNivel({ nivel, prefijo = "" }: { nivel: Nivel; prefijo?: string }) {
  return (
    <span className="pz-insignia" style={{ "--c": COLOR_NIVEL[nivel] } as CSSProperties}>
      <IconoNivel nivel={nivel} />{prefijo}{prefijo ? NOMBRE_NIVEL[nivel].toLowerCase() : NOMBRE_NIVEL[nivel]}
    </span>
  );
}

/** Estado de la lluvia frente al umbral de la casa: forma además del color. */
function IconoEstado({ estado }: { estado: EstadoVivo }) {
  const p = { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.4,
    strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (estado === "alerta") return <svg {...p}><path d="M12 3 2.5 20h19L12 3Z" /><path d="M12 10v4M12 17.2h.01" /></svg>;
  if (estado === "preaviso") return <svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" /></svg>;
  return <svg {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
}

/** Acciones del plan en una línea: etiqueta corta y qué incluye (el texto completo queda en el título). */
const ACCION_CORTA: Record<string, [string, string]> = {
  "Limpieza y mantenimiento del cauce y sus desagües": ["Limpieza de cauce", "Mantenimiento y desagües"],
  "Mejoramiento estructural de vivienda": ["Mejoramiento", "Refuerzo estructural de vivienda"],
  "Visita técnica y control urbano de la ocupación": ["Visita técnica", "Control urbano de la ocupación"],
  "Plan familiar de emergencia, rutas de evacuación y alertas por lluvia": ["Comunicación", "Plan familiar y alertas por lluvia"],
  "Plan familiar de emergencia, rutas de evacuación y avisos de prevención de quemas": ["Comunicación", "Plan familiar y avisos de quemas"],
  "Muros de contención y drenaje de la ladera": ["Muros de contención", "Drenaje de la ladera"],
  "Reasentar a los hogares en vivienda VIP/VIS y recuperar el predio": ["Reubicación", "Vivienda VIP/VIS y recuperar el predio"],
  "Franja cortafuego y limpieza de vegetación": ["Cortafuego", "Franja y limpieza de vegetación"],
};

/** Barras de un grupo de vulnerabilidad: cuánto suma cada factor al puntaje. */
function Aportes({ factores, max }: { factores: Factor[]; max: number }) {
  return (
    <div className="aportes">
      {[...factores].sort((a, b) => b.aporte - a.aporte).map((f) => (
        <div key={f.clave} className="aporte-fila" title={`Valor ${f2(f.puntaje)} × peso ${f2(f.peso)}`}>
          <span className="aporte-nombre">{f.nombre}
            <small>{f.valor}{f.faltante && ` · dato vacío: se usa ${f2(f.puntaje)}`}</small></span>
          <span className="aporte-pista" aria-hidden>
            <span className={`aporte-barra${f.faltante ? " faltante" : ""}`} style={{ width: `${(f.aporte / max) * 100}%` }} />
          </span>
          <span className="aporte-valor" aria-label={`suma ${num(f.aporte, 1)} puntos`}>+{num(f.aporte, 1)}</span>
        </div>
      ))}
      <p className="pz-leyenda-barras">
        <span><i className="pz-ley-llena" aria-hidden />Puntos que suma</span>
        {factores.some((f) => f.faltante) && <span><i className="pz-ley-rayada" aria-hidden />Dato vacío (valor supuesto)</span>}
      </p>
    </div>
  );
}

/** Umbral de lluvia propio de la casa: la cifra, la lluvia de ahora frente a ella y el estado; el cálculo, plegado. */
function UmbralPropio({ u }: { u: UmbralFicha }) {
  const vivo = u.en_vivo;
  const activo = vivo && vivo.estado !== "normal";
  const estado: EstadoVivo = activo ? vivo.estado : "normal";
  const estadoTexto = activo
    ? `${vivo.estado === "alerta" ? "Alerta" : "Preaviso"}: ${vivo.motivo}`
    : u.umbral_mm_h !== null ? "Sin alerta por lluvia" : "Sin señales de fuego cerca";
  const mm = u.lluvia_mm_h ?? null;
  const pct = u.umbral_mm_h && mm !== null ? (mm / u.umbral_mm_h) * 100 : null;
  const tono: EstadoVivo = pct === null ? "normal" : pct >= 100 ? "alerta" : pct >= 75 ? "preaviso" : "normal";
  return (
    <section className="umbral-propio pz-umbral">
      <h3>Umbral de lluvia
        {u.umbral_mm_h !== null && (
          <Info etiqueta="¿Qué es el umbral de lluvia?">Lluvia en una hora que pone la casa en alerta. Desde el 75 %: preaviso.</Info>
        )}
      </h3>
      {u.umbral_mm_h !== null ? (
        <>
          <div className="up-cifra">
            <b>{num(u.umbral_mm_h, 1)} <small>mm/h</small></b>
            {u.umbral_zona_mm_h !== null && <span className="up-insignia">Zona: {num(u.umbral_zona_mm_h, 0)} mm/h</span>}
          </div>
          {pct !== null && mm !== null ? (
            <div className="pz-medidor" role="img"
              aria-label={`Lluvia actual ${num(mm, 1)} de ${num(u.umbral_mm_h, 1)} milímetros por hora, ${num(pct)} % del umbral`}>
              <span className="pz-medidor-rotulo">Lluvia ahora</span>
              <span className="pz-barra"><i className={`e-${tono}`} style={{ width: `${Math.min(100, pct)}%` }} />
                <b className="pz-marca" title="75 %: preaviso" /></span>
              <span className="pz-medidor-texto"><b>{num(mm, 1)}</b> de {num(u.umbral_mm_h, 1)} mm/h · {num(pct)} %</span>
            </div>
          ) : <p className="pz-texto">Lluvia ahora: <b>sin dato</b></p>}
        </>
      ) : <p className="up-sin">No aplica en zona de incendio forestal.</p>}
      <p className={`pz-estado e-${estado}`}>
        <span className="pz-estado-icono"><IconoEstado estado={estado} /></span>
        <span>{estadoTexto}
          {activo && vivo.nivel_en_vivo !== vivo.nivel && <> · sube a <b>{NOMBRE_NIVEL[vivo.nivel_en_vivo].toLowerCase()}</b></>}
        </span>
      </p>
      {u.umbral_mm_h !== null && (
        <details className="up-detalle">
          <summary>Cálculo del umbral
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
          </summary>
          <p className="pz-texto pz-fila-info">Parte del umbral de la zona
            <Info etiqueta="¿Cómo se ajusta?">Baja si la casa está más cerca del arroyo, en más pendiente, es más frágil o
              ya tuvo eventos. Sube si es más firme.</Info>
          </p>
          {u.umbral_acumulado_mm !== null && (
            <p className="pz-texto">Ladera, lluvia de {u.horas_acumulado} h: <b>{num(u.umbral_acumulado_mm, 0)} mm</b></p>
          )}
          <ul className="up-componentes">
            {u.componentes.map((c) => {
              const v = c.mm_h ?? 0;
              return (
                <li key={c.clave}>
                  <span>{c.nombre}<small>{c.dato || "No registrado"}</small></span>
                  <b className={v > 0 ? "baja" : v < 0 ? "sube" : ""}>
                    {v > 0 ? `baja ${num(v, 1)}` : v < 0 ? `sube ${num(-v, 1)}` : "no cambia"}{v !== 0 && " mm/h"}</b>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </section>
  );
}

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
      <span className="hogar-contacto sin" title="El hogar no acepta mensajes">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
          strokeLinejoin="round" aria-hidden><path d="M18 8a6 6 0 0 0-9.3-5M6 8c0 7-3 9-3 9h13M13.7 21a2 2 0 0 1-3.4 0M3 3l18 18" /></svg>
        No acepta mensajes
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

/** Hoy → con el plan: dos puntajes con su nivel y una flecha; el número que baja se resalta. */
function AntesDespues({ antes, despues }: { antes: DetalleInmueble["antes"]; despues: DetalleInmueble["despues"] }) {
  const baja = !despues.reubicado && despues.puntaje < antes.puntaje;
  return (
    <div className="pz-ad" role="group"
      aria-label={despues.reubicado ? `Hoy ${num(antes.puntaje)} de 100; con el plan, reubicado`
        : `Hoy ${num(antes.puntaje)} de 100; con el plan, ${num(despues.puntaje)} de 100`}>
      <div className="pz-ad-caja">
        <span className="pz-ad-rotulo">Hoy</span>
        <b className="pz-ad-num">{num(antes.puntaje)}</b>
        <InsigniaNivel nivel={antes.nivel} />
      </div>
      <svg className="pz-ad-flecha" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 12h15M13 6l6 6-6 6" /></svg>
      <div className={`pz-ad-caja${baja ? " pz-ad-baja" : ""}`}>
        <span className="pz-ad-rotulo">Con el plan</span>
        {despues.reubicado ? <span className="pz-insignia pz-reubicado">Reubicado</span> : (
          <><b className="pz-ad-num">{num(despues.puntaje)}</b><InsigniaNivel nivel={despues.nivel} /></>
        )}
      </div>
    </div>
  );
}

const CONFIANZA: Record<string, string> = {
  alta: "El nivel se mantiene aunque se ajusten los pesos del cálculo.",
  media: "El nivel podría cambiar si se ajustan los pesos del cálculo.",
  baja: "El nivel cambia con facilidad si se ajustan los pesos del cálculo.",
};

export default function Ficha({ id, onCerrar, onAyuda }: {
  id: string; onCerrar: () => void; onCambio?: () => void;
  /** Para dibujar en el mapa los puntos de ayuda y la ruta a pie. */
  onAyuda?: (puntos: PuntoAyuda[], ruta: RutaAyuda | null) => void;
}) {
  useEscape(true, onCerrar);
  const [d, setD] = useState<DetalleInmueble | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [imprimir, setImprimir] = useState(false);
  const [consejos, setConsejos] = useState<Consulta | null>(null);

  useEffect(() => {
    let vivo = true;
    setError(null);
    api.inmueble(id).then((x) => vivo && setD(x)).catch((e) => vivo && setError(String(e.message ?? e)));
    return () => {
      vivo = false;
    };
  }, [id]);

  if (error) {
    return (
      <div className="ficha pz-ficha">
        <div className="ficha-cab"><h2>Ficha del inmueble</h2><BotonCerrar onClick={onCerrar} etiqueta="Cerrar ficha y volver a la lista" /></div>
        <p className="error-suave" role="alert">No se pudo cargar la ficha del inmueble {id}. {error}</p>
        <button className="btn-secundario" onClick={onCerrar}>Volver a la lista</button>
      </div>
    );
  }
  if (!d) return <div className="ficha pz-ficha"><p className="cargando" role="status">Cargando la ficha del inmueble…</p></div>;
  const a = d.antes;
  const fisica = a.factores.filter((f) => f.grupo === "fisica");
  const social = a.factores.filter((f) => f.grupo === "social");
  const suma = (fs: Factor[]) => fs.reduce((t, f) => t + f.aporte, 0);
  const maxAporte = Math.max(1, ...a.factores.map((f) => f.aporte));
  const nivelAmenaza = a.amenaza.find((f) => f.clave === "nivel");
  const cercania = a.amenaza.find((f) => f.clave === "fisica" || f.clave === "cercania");
  const otrasAmenaza = a.amenaza.filter((f) => f !== nivelAmenaza && f !== cercania);
  const vulnerables = d.menores_5 + d.adultos_mayores + d.personas_discapacidad;
  const vivo = d.umbral?.en_vivo;
  const enVivo = vivo && vivo.estado !== "normal" ? vivo : null;
  const abrirImpresion = () => {
    api.consulta(d.lat, d.lon).then(setConsejos).catch(() => setConsejos(null)).finally(() => setImprimir(true));
  };
  return (
    <div className="ficha pz-ficha">
      <div className="ficha-cab">
        <div>
          <p className="pz-rotulo">Ficha del inmueble</p>
          <h2>{d.direccion_aprox}</h2>
          <p>{d.barrio} · {d.localidad}</p>
          <p className="pz-codigos">Código {d.id} · Zona {d.id_zona}{d.nombre_zona && d.nombre_zona !== d.id_zona ? ` (${d.nombre_zona})` : ""}</p>
        </div>
        <BotonCerrar onClick={onCerrar} etiqueta="Cerrar ficha y volver a la lista" />
      </div>

      {/* Lo primero que se lee: qué tan grave es, en qué puesto está y qué cambia con el plan. */}
      <section className="pz-ahora" style={{ "--c": COLOR_NIVEL[a.nivel] } as CSSProperties} aria-label="Resumen del riesgo">
        <div className={`gran-puntaje n-${a.nivel}`} style={{ "--p": Math.min(100, Math.max(0, a.puntaje)) } as CSSProperties}
          role="img" aria-label={`Puntaje de riesgo ${num(a.puntaje)} de 100`}>
          <span>{num(a.puntaje)}<small>de 100</small></span>
        </div>
        <div className="pz-ahora-texto">
          <p className="pz-rotulo">Riesgo hoy
            <Info etiqueta="¿Qué es el puntaje?">De 0 a 100. Suma amenaza, construcción, hogares y personas. Estima, no dictamina.</Info>
          </p>
          <h3><InsigniaNivel nivel={a.nivel} prefijo="Riesgo " /></h3>
          {a.posicion !== null && (
            <p className="pz-fila-info">Puesto <b>{num(a.posicion)}</b> de {num(d.total)}
              <Info etiqueta="¿Qué es el puesto?">Lugar en la lista de prioridad. 1 = el más urgente.</Info>
            </p>
          )}
          {a.confianza && (
            <p className="pz-fila-info">Confianza: <b>{a.confianza}</b>
              <Info etiqueta="¿Qué es la confianza?">{CONFIANZA[a.confianza] ?? "Qué tan estable es el nivel si se ajustan los pesos."}</Info>
            </p>
          )}
        </div>
        {enVivo && (
          <p className={`pz-estado pz-ahora-ancho e-${enVivo.estado}`} role="status">
            <span className="pz-estado-icono"><IconoEstado estado={enVivo.estado} /></span>
            <span><b>{enVivo.estado === "alerta" ? "Alerta ahora" : "Preaviso ahora"}:</b> {enVivo.motivo}
              {enVivo.nivel_en_vivo !== enVivo.nivel && <> · sube a <b>{NOMBRE_NIVEL[enVivo.nivel_en_vivo].toLowerCase()}</b></>}</span>
          </p>
        )}
        <div className="pz-ahora-ancho">
          <AntesDespues antes={a} despues={d.despues} />
        </div>
      </section>

      <h3 className="pz-subtitulo">Por qué este puntaje
        <Info etiqueta="¿Qué más suma?">También suman la construcción y los hogares. Ver «Detalle», abajo.</Info>
      </h3>
      <div className="multiplicadores">
        <div>
          <h4>Amenaza</h4>
          <p><span>{NOMBRE_TIPO[d.tipo]}</span><b>{mayuscula(nivelAmenaza?.valor ?? "sin dato")}</b></p>
          <p><span>{cercania?.nombre ?? "Cercanía"}</span>
            <b>{!cercania || cercania.faltante ? "No registrado" : cercania.valor}</b></p>
        </div>
        <div>
          <h4>Personas</h4>
          <p><span>Viven aquí</span><b>{a.exposicion.valor}</b></p>
          <p><span className="pz-fila-info">Vulnerables
            <Info etiqueta="¿Quién cuenta como vulnerable?">Menores de 5 años, adultos mayores o personas con discapacidad.</Info>
          </span><b>{vulnerables}</b></p>
        </div>
      </div>

      {d.umbral && <UmbralPropio u={d.umbral} />}
      <PuntosAyuda origen={{ inmuebleId: d.id }} onCambio={onAyuda} titulo="A dónde evacuar a pie" />
      <section className="tarjeta-plan">
        <div className="tp-cab">
          <h3>Qué propone el plan</h3>
          <ChipMedida medida={d.zona.medida} />
        </div>
        <p className="tp-zona pz-fila-info">Zona {d.zona.id} · prioridad {num(d.zona.orden)}
          <Info etiqueta="¿Qué es la prioridad de la zona?">Orden en que el plan atiende las zonas. 1 = primera.</Info>
        </p>
        <ul className="plan-filas">
          {d.acciones_plan.map((x) => {
            const [etiqueta, texto] = ACCION_CORTA[x.accion] ?? [x.medida_nombre, x.accion];
            return <li key={x.accion} title={x.accion}><b>{etiqueta}:</b> <span>{texto}</span></li>;
          })}
        </ul>
        {d.despues.reubicado && <p className="pz-texto">Con el plan: hogares acompañados a reasentarse.</p>}
        <div className="fila-botones pz-fila-info">
          <button className="btn-principal pz-btn-icono" onClick={abrirImpresion}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
              strokeLinejoin="round" aria-hidden><path d="M6 9V3h12v6M6 18H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2" /><path d="M6 14h12v7H6z" /></svg>
            Imprimir ficha para la familia
          </button>
          <Info etiqueta="¿Qué trae la ficha impresa?" lado="arriba">Riesgo de la vivienda, lo que propone el plan y qué hacer.
            Sin datos personales.</Info>
        </div>
        <Narracion clave={`inm:${d.id}:${a.puntaje}`} pedir={() => api.narrarInmueble(d.id)}
          etiqueta="Explicar para la familia (QVAC)" titulo="Explicación para la familia" />
      </section>

      <h3 className="pz-subtitulo">Detalle</h3>
      <div className="acordeones">
        <Acordeon titulo="Amenaza del lugar"
          resumen={a.secundaria_dominante ? `domina ${NOMBRE_TIPO[a.amenaza_dominante].toLowerCase()}` : NOMBRE_TIPO[d.tipo]}>
          <dl className="datos">
            {otrasAmenaza.flatMap((f) => [<dt key={`t-${f.clave}`}>{f.nombre}</dt>, <dd key={`d-${f.clave}`}>{f.valor}</dd>])}
          </dl>
        </Acordeon>
        <Acordeon titulo="Construcción (vulnerabilidad física)" resumen={`+${num(suma(fisica), 1)} puntos`}>
          <Aportes factores={fisica} max={maxAporte} />
        </Acordeon>
        <Acordeon titulo="Hogares (vulnerabilidad social)" resumen={`+${num(suma(social), 1)} puntos`}>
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
            <dt>Pisos · año de construcción</dt><dd>{d.num_pisos ?? "sin dato"} · {d.anio_construccion ?? "sin dato"}</dd>
            <dt>Alcantarillado</dt><dd>{siNo(d.alcantarillado)}</dd>
            {d.tipo === "deslizamiento" && <><dt>Muro de contención</dt><dd>{siNo(d.muro_contencion)}</dd></>}
            <dt>Eventos previos</dt><dd>{d.eventos_previos}{d.fecha_ultimo_evento && ` (último ${d.fecha_ultimo_evento})`}</dd>
            <dt>Última visita técnica</dt><dd>{d.fecha_ultima_visita ?? <em>nunca</em>}</dd>
          </dl>
          {d.marcas.length > 0 && (
            <p className="marcas">{d.marcas.map((m) => <span key={m} className="marca-dato">{m.replace(/_/g, " ")}</span>)}</p>
          )}
        </Acordeon>
        <Acordeon titulo="Hogares registrados" resumen={plural(d.hogares.length, "hogar", "hogares")}>
          <p className="nota pz-fila-info">Datos minimizados
            <Info etiqueta="¿Qué son datos minimizados?">Solo lo necesario. El teléfono se ve en parte.</Info>
          </p>
          {d.hogares.length === 0 ? <p className="nota">Sin hogares (uso sin residentes).</p> : (
            <ul className="hogares">
              {d.hogares.map((h, i) => {
                const vul = h.menores_5 + h.adultos_mayores + h.personas_discapacidad;
                const sisben = !h.grupo_sisben ? "Sin SISBÉN" : /^[A-D]$/.test(h.grupo_sisben) ? `SISBÉN ${h.grupo_sisben}` : h.grupo_sisben;
                const detalleVul = [h.menores_5 && `${h.menores_5} menores de 5`, h.adultos_mayores && `${h.adultos_mayores} mayores`,
                  h.personas_discapacidad && `${h.personas_discapacidad} con discapacidad`].filter(Boolean).join(", ");
                return (
                  <li key={h.id} className="hogar">
                    <div className="hogar-l1">
                      <b>Hogar {i + 1} · {plural(h.num_personas, "persona", "personas")}</b>
                      {h.tenencia && <span className="hogar-tenencia">{h.tenencia}</span>}
                    </div>
                    <div className="hogar-l2">
                      <span>
                        {sisben} · {vul > 0 ? `${plural(vul, "vulnerable", "vulnerables")} (${detalleVul})` : "sin personas vulnerables"}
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
          <Acordeon titulo="Visitas registradas" resumen={plural(d.visitas.length, "visita", "visitas")}>
            <ul className="lista-visitas">
              {d.visitas.map((v) => (
                <li key={v.id}><b>{v.fecha}</b>{v.por ? ` (${v.por})` : ""}: estado {v.estado_estructural ?? "sin dato"} · material{" "}
                  {v.material ?? "sin dato"}
                  {v.senales.length > 0 && ` · señales: ${v.senales.map((s) => SENALES[s] ?? s).join(", ")}`}
                  {v.notas && <em> «{v.notas}»</em>}{" "}
                  <span className="pz-gris">(puntaje antes de la visita: {num(v.puntaje_antes, 1)})</span></li>
              ))}
            </ul>
          </Acordeon>
        )}
        <Acordeon titulo="Cálculo del puntaje" resumen={`${num(a.puntaje)} de 100`}>
          <p className="explicacion">{a.explicacion}</p>
          <p className="formula-inm pz-fila-info">100 × A {f2(a.a)} × (0,45·VF {f2(a.vf)} + 0,55·VS {f2(a.vs)}) × E {f2(a.e)} ÷ 45,5 × 100
            {a.sin_tope > 100 && ` = ${num(a.sin_tope, 1)} → tope 100`}
            <Info etiqueta="¿Qué significan las letras?">A = amenaza · VF = vulnerabilidad física (construcción) ·
              VS = vulnerabilidad social (hogares) · E = exposición (personas).</Info>
          </p>
          <ul className="lista-calculo">
            {a.amenaza.map((f) => <li key={f.clave}>{f.nombre}: {f2(f.puntaje)} × peso {f2(f.peso)}</li>)}
            <li>Exposición: {a.exposicion.valor} personas → E {f2(a.e)}</li>
            {Object.keys(a.riesgos).length > 1 && (
              <li>Riesgo por amenaza: {TIPOS.filter((t) => a.riesgos[t] !== undefined)
                .map((t) => `${NOMBRE_TIPO[t].toLowerCase()} ${num(a.riesgos[t] ?? 0, 1)}${t === d.tipo ? " (la de su zona)" : ""}`)
                .join(" · ")}. Cuenta la mayor.</li>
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
