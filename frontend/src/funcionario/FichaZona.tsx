/** Zona activa de «Plan por zona»: cabecera, una franja con la medida recomendada y su meta simulada, el fundamento a
 * pedido y tres pestañas (plan de trabajo, alternativas, comunidad). Las cifras vienen del plan del servidor.
 *
 * Qué hace cada acción (verificado en el servidor):
 * - «Enviar plan a campo» / «Actualizar versión en campo»: POST /enviar-campo. Copia la propuesta actual a campo; lo
 *   enviado no cambia hasta que se vuelva a enviar (las tareas con el mismo texto conservan su estado).
 * - El avance lo registra solo el equipo de campo (PATCH /api/campo/tareas exige el rol campo); aquí se consulta.
 * - «Proponer opciones con QVAC»: POST /decidir. Cambia la propuesta (no lo enviado a campo).
 * - «Redactar mensaje» y «Resumir la zona» solo redactan borradores. «Simular alerta» no envía nada (queda en el
 *   registro de simulaciones). Nada de esto manda mensajes reales.
 * - Los textos redactados se muestran tal cual; si una cifra contradice los datos, el servidor la marca («revisar»)
 *   y aquí se señala en el detalle. Los resúmenes (medida, meta, avance) salen de los campos estructurados. */
import { type ReactNode, useEffect, useState } from "react";
import { api, fechaHora, num } from "../api";
import { MensajesComunidad, Narracion } from "../componentes/Narrador";
import { FotosTarea, Historial, NOMBRE_ESTADO_TAREA } from "../componentes/SeguimientoCampo";
import type { CifraPorRevisar, Componente, EstadoTarea, Nivel, Notificacion, Plan, PlanCampo, PlanDetallado, ZonaPlan } from "../tipos";
import { cifra, millones, nombreCorto, Pestanas, plural, usePanel } from "./planComunes";

export type FiltroMapa = { zona: string; nivel?: Nivel };

const NOMBRE_MODELO: Record<string, string> = { QWEN3_1_7B_INST_Q4: "Qwen3 1.7B" };
const nombreModelo = (m: string | null | undefined) => (m ? NOMBRE_MODELO[m] ?? m : "QVAC");

const HORIZONTES = ["PRIMEROS 3 MESES", "DE 3 A 12 MESES", "DE 1 A 3 AÑOS"] as const;
const COMUNIDAD = "CON LA COMUNIDAD";
const titulo = (s: string) => s[0] + s.slice(1).toLowerCase();
const inm = (n: number | null | undefined) => (n === null || n === undefined ? "inmuebles sin dato" : plural(n, "inmueble", "inmuebles"));
const viv = (n: number | null | undefined) => (n === null || n === undefined ? "viviendas sin dato" : plural(n, "vivienda", "viviendas"));
const hog = (n: number | null | undefined) => (n === null || n === undefined ? "hogares sin dato" : plural(n, "hogar", "hogares"));
const per = (n: number | null | undefined) => (n === null || n === undefined ? "Sin dato de personas" : plural(n, "persona", "personas"));

// --- Medida en lenguaje operativo: etiquetas fijas por acción del catálogo; las cantidades, de los campos -------

const alcance = (c: Componente, z: ZonaPlan) => (c.inmuebles === z.inmuebles ? " en toda la zona" : ` · ${inm(c.inmuebles)}`);
const VERBO: Record<string, (c: Componente, z: ZonaPlan) => string> = {
  "Limpieza y mantenimiento del cauce y sus desagües": (c, z) => `Limpiar y mantener el cauce y sus desagües${alcance(c, z)}`,
  "Canalización del tramo crítico del cauce": (c, z) => `Canalizar el tramo crítico del cauce${alcance(c, z)}`,
  "Muros de contención y drenaje de la ladera": (c, z) => `Construir muros de contención y drenar la ladera${alcance(c, z)}`,
  "Franja cortafuego y limpieza de vegetación": (c, z) => `Abrir la franja cortafuego y limpiar la vegetación${alcance(c, z)}`,
  "Mejoramiento estructural de vivienda": (c) => `Reforzar la estructura de ${viv(c.inmuebles)}`,
  "Visita técnica y control urbano de la ocupación": (c) => `Visitar ${inm(c.inmuebles)} y controlar la ocupación`,
  "Reasentar a los hogares en vivienda VIP/VIS y recuperar el predio": (c) =>
    `Reasentar ${hog(c.hogares)} de ${inm(c.inmuebles)} en vivienda VIP/VIS y recuperar ${c.inmuebles === 1 ? "el predio" : "los predios"}`,
  "Plan familiar de emergencia, rutas de evacuación y alertas por lluvia": (c) =>
    `Preparar con ${hog(c.hogares)} de ${inm(c.inmuebles)} el plan familiar, las rutas de evacuación y las alertas por lluvia`,
  "Plan familiar de emergencia, rutas de evacuación y avisos de prevención de quemas": (c) =>
    `Preparar con ${hog(c.hogares)} de ${inm(c.inmuebles)} el plan familiar, las rutas de evacuación y los avisos de prevención de quemas`,
};
const accionOperativa = (c: Componente, z: ZonaPlan) => VERBO[c.accion]?.(c, z) ?? `${c.accion} · ${inm(c.inmuebles)}`;

// --- Orden: el mismo criterio que plan.planificar (llave_orden), reconstruido con los campos de la zona -----------

const CRITERIOS: [keyof Llave, string][] = [
  ["vul", "condiciones de vulnerabilidad en inmuebles críticos"],
  ["crit", "inmuebles críticos"],
  ["pcrit", "personas en inmuebles críticos"],
  ["alto", "inmuebles en riesgo alto"],
  ["rm", "riesgo medio de la zona"],
];
type Llave = { vul: number; crit: number; pcrit: number; alto: number; rm: number };
export const llave = (z: ZonaPlan): Llave => ({
  vul: z.vulnerables_en_criticos ?? 0, crit: z.conteo_antes.critico ?? 0, pcrit: z.meta.personas_en_criticos_antes ?? 0,
  alto: z.conteo_antes.alto ?? 0, rm: z.meta.riesgo_medio_antes ?? 0,
});
const valorLlave = (k: keyof Llave, v: number) => (k === "rm" ? `${num(v, 1)} pts` : num(v));

/** Por qué la zona está en su puesto: el criterio y el dato que la separa de la anterior y de la siguiente. */
function razonPuesto(zonas: ZonaPlan[], z: ZonaPlan): { criterio: string; desempates: string[] } {
  const i = zonas.indexOf(z);
  const k = llave(z);
  const criterio = k.crit > 0
    ? `${plural(k.vul, "condición de vulnerabilidad", "condiciones de vulnerabilidad")} en ${plural(k.crit, "inmueble crítico", "inmuebles críticos")}. Cuenta condiciones, no personas: una persona puede sumar más de una.`
    : `Sin inmuebles críticos: se ordena por los desempates (${plural(k.alto, "inmueble", "inmuebles")} en riesgo alto, riesgo medio ${num(k.rm, 1)} pts).`;
  const comparar = (otra: ZonaPlan, antes: boolean) => {
    const o = llave(otra);
    const c = CRITERIOS.find(([kk]) => k[kk] !== o[kk]);
    if (!c) return `Empata en todos los criterios con ${otra.id}.`;
    const [kk, nombre] = c;
    const iguales = CRITERIOS.slice(0, CRITERIOS.indexOf(c)).map(([, n]) => n);
    const empate = iguales.length ? `empatan en ${iguales.join(", ")}; decide ${nombre}` : `por ${nombre}`;
    return antes
      ? `Antes de ${otra.id} ${empate} (${valorLlave(kk, k[kk])} frente a ${valorLlave(kk, o[kk])}).`
      : `Después de ${otra.id} ${empate} (${valorLlave(kk, o[kk])} frente a ${valorLlave(kk, k[kk])}).`;
  };
  const desempates = [];
  if (i > 0) desempates.push(comparar(zonas[i - 1], false));
  if (i < zonas.length - 1) desempates.push(comparar(zonas[i + 1], true));
  return { criterio, desempates };
}

// --- Franja: medida recomendada y meta simulada --------------------------------------------------------------

function Meta({ z }: { z: ZonaPlan }) {
  const c0 = z.conteo_antes.critico, c1 = z.conteo_despues.critico;
  const m = z.meta;
  if (c0 === null || c0 === undefined || c1 === null || c1 === undefined) return <p className="pz-meta-cifra">Sin dato de inmuebles críticos</p>;
  if (c0 === 0) {
    return (
      <>
        <p className="pz-meta-cifra"><b>0</b> inmuebles en riesgo crítico</p>
        <p className="pz-meta-pie">{m.inmuebles_que_bajan_de_nivel
          ? `${plural(m.inmuebles_que_bajan_de_nivel, "inmueble baja", "inmuebles bajan")} al menos un nivel (${per(m.personas_que_bajan_de_nivel)})`
          : `${inm(z.conteo_antes.alto)} en riesgo alto; ninguno cambia de nivel`}</p>
      </>
    );
  }
  return (
    <>
      <p className="pz-meta-cifra"><b>{num(c0)} <span aria-hidden="true">→</span><span className="solo-lectores"> a </span> {num(c1)}</b> inmuebles en riesgo crítico</p>
      <p className="pz-meta-pie">{c1 === 0
        ? `Salen de crítico las ${per(m.personas_en_criticos_antes)} que viven en ellos`
        : `Salen de crítico ${cifra(m.personas_que_salen_de_critico)} de las ${per(m.personas_en_criticos_antes)} que viven en ellos`}</p>
    </>
  );
}

// --- Fundamento y cobertura ------------------------------------------------------------------------------------

function Fundamento({ z, plan, onVerMapa, qvacListo }: { z: ZonaPlan; plan: Plan; onVerMapa: (f: FiltroMapa) => void; qvacListo: boolean }) {
  const [resumen, setResumen] = useState(false);
  const d = z.decision;
  const ops = z.opciones ?? [];
  const elegida = ops.find((o) => o.elegida);
  const pd = z.plan_detallado;
  const m = z.meta;
  const { criterio, desempates } = razonPuesto(plan.zonas, z);
  const objetivo = pd?.secciones.find((s) => s.titulo === "OBJETIVO")?.puntos ?? [];
  const c0 = z.conteo_antes.critico ?? 0;
  return (
    <div className="pz-fund-cuerpo">
      <section>
        <h4>Cobertura</h4>
        <p><b>{inm(z.inmuebles)}, {hog(z.hogares)}, {per(z.personas)}</b> en {z.barrios.join(", ")}.</p>
        <p className="pz-enlaces">
          <button type="button" className="enlace" onClick={() => onVerMapa({ zona: z.id })}>Ver los {num(z.inmuebles)} inmuebles en el mapa</button>
          {c0 > 0 && <button type="button" className="enlace" onClick={() => onVerMapa({ zona: z.id, nivel: "critico" })}>Ver los {num(c0)} críticos en el mapa</button>}
        </p>
      </section>
      <section>
        <h4>Regla de la medida</h4>
        <p>{z.por_que.replace(/^Simulado: /, "Efecto simulado: ")} Cumple las reglas de seguridad 1 a 5
          ({plural(ops.filter((o) => !o.descartada_por).length, "opción admisible", "opciones admisibles")},
          {" "}{plural(ops.filter((o) => o.descartada_por).length, "descartada", "descartadas")}).</p>
        <ul>{z.componentes.map((c) => <li key={c.accion}><b>{accionOperativa(c, z)}:</b> {c.regla}</li>)}</ul>
      </section>
      <section>
        <h4>Quién propuso y quién eligió</h4>
        <ul>
          {elegida && <li>La opción {elegida.letra} «{elegida.nombre}» {elegida.origen === "qvac"
            ? "la diseñó QVAC combinando acciones posibles en la zona" : "es una plantilla de la regla del programa"}; el programa la simuló y la admitió.</li>}
          {d && <li>{d.por === "qvac" ? `Entre las admisibles la eligió QVAC (${nombreModelo(d.modelo)}${d.latencia_s ? `, ${num(d.latencia_s, 1)} s en este equipo` : ""})`
            : "Entre las admisibles la eligió la regla del programa"}: «{d.razon}»{d.razon_de === "plantilla" ? " (razón de plantilla)" : ""}.</li>}
          {d?.motivo && <li>{d.motivo}</li>}
          {pd && <li>Plan de trabajo {pd.por === "qvac" ? `redactado por QVAC (${nombreModelo(pd.modelo)}) y verificado frase a frase` : "de plantilla"}.
            {pd.guia && ` Responsables, evidencias y condiciones previas salen de la guía (${pd.guia.fuente.split("/").slice(-2).join("/")}).`}</li>}
        </ul>
      </section>
      <section>
        <h4>Puesto {z.orden} de {plan.zonas.length}</h4>
        <p>{criterio}</p>
        {desempates.length > 0 && <ul>{desempates.map((t) => <li key={t}>{t}</li>)}</ul>}
      </section>
      {c0 > 0 && (
        <section>
          <h4>Grupos que salen de riesgo crítico</h4>
          <p>{cifra(m.menores_5_que_salen_de_critico)} menores de 5 · {cifra(m.adultos_mayores_que_salen_de_critico)} adultos mayores ·
            {" "}{cifra(m.discapacidad_que_salen_de_critico)} con discapacidad. Una persona puede estar en más de un grupo: no se suman.</p>
          {m.inmuebles_que_bajan_de_nivel ? <p>Además, {plural(m.inmuebles_que_bajan_de_nivel, "inmueble baja", "inmuebles bajan")} al menos un
            nivel ({per(m.personas_que_bajan_de_nivel)}){m.reubicados ? `; ${plural(m.reubicados, "inmueble se reubica", "inmuebles se reubican")}` : ""}.</p> : null}
        </section>
      )}
      {objetivo.length > 0 && (
        <section>
          <h4>Objetivo redactado {pd?.por === "qvac" ? "por QVAC" : "(plantilla)"}</h4>
          {objetivo.map((x) => (
            <div key={x.texto}>
              <p>«{x.texto}»</p>
              <PorRevisar r={x.revisar} origen="Este texto de la propuesta" />
            </div>
          ))}
        </section>
      )}
      <details className="pz-mas">
        <summary>Costos de referencia{pd && pd.quitadas.length > 0 ? " y frases que no pasaron la verificación" : ""}</summary>
        <ul className="pz-costos-ref">{Object.values(plan.resumen.costos_referencia).map((c) => (
          <li key={c.nombre}>{c.nombre}: {num(c.valor_cop)} COP por {c.unidad}</li>))}</ul>
        <p className="nota">Fuente: costos_referencia.csv. Las cantidades (metros, hectáreas) son supuestos declarados.</p>
        {pd && pd.quitadas.length > 0 && <ul>{pd.quitadas.map((q) => <li key={q.frase}>«{q.frase}» — {q.motivo}</li>)}</ul>}
      </details>
      <div className="pz-fund-asistente">
        {resumen
          ? <Narracion auto clave={`zona:${z.id}`} pedir={() => api.narrarZona(z.id)} etiqueta="Resumir la zona" titulo="Resumen de la zona" />
          : <button type="button" className="pildora" onClick={() => setResumen(true)}>
            Resumir la zona {qvacListo ? "con el asistente" : "(sin QVAC: con los datos)"}</button>}
      </div>
    </div>
  );
}

/** Cifras del texto que contradicen los datos: se conserva el texto y se dice qué dato es el verificable. */
function PorRevisar({ r, origen }: { r?: CifraPorRevisar[]; origen: string }) {
  if (!r?.length) return null;
  return (
    <div className="pz-revisar" role="note">
      <p><b>Cifra por revisar.</b> {origen} se conserva tal cual; los resúmenes de esta pantalla usan los datos.</p>
      <ul>{r.map((x) => <li key={x.cita}>{x.nota}</li>)}</ul>
    </div>
  );
}

// --- Plan de trabajo -------------------------------------------------------------------------------------------

type Tarea = { clave: string; seccion: string; texto: string; estado: EstadoTarea | null; responsable?: string | null;
  evidencia?: string | null; nota?: string; fotos?: number; actualizado?: string; por?: string; id?: number; revisar?: CifraPorRevisar[] };

const tareasPropuesta = (p: PlanDetallado): Tarea[] => p.secciones
  .filter((s) => [...HORIZONTES, COMUNIDAD].includes(s.titulo as never))
  .flatMap((s) => s.puntos.map((x, i) => ({ clave: `${s.titulo}-${i}`, seccion: s.titulo, texto: x.texto, estado: null,
    responsable: x.responsable, evidencia: x.evidencia, revisar: x.revisar })));

const tareasCampo = (p: PlanCampo): Tarea[] => p.tareas.map((t) => ({
  clave: String(t.id), id: t.id, seccion: t.seccion, texto: t.texto, estado: t.estado, responsable: t.responsable,
  evidencia: t.evidencia, nota: t.nota, fotos: t.fotos, actualizado: t.actualizado_en, por: t.actualizado_por, revisar: t.revisar,
}));

/** Próxima tarea: la primera en curso o, si no hay, la primera pendiente, en el orden de los plazos. */
const ORDEN_SECCION = [...HORIZONTES, COMUNIDAD] as string[];
function proxima(tareas: Tarea[]): Tarea | undefined {
  const ordenadas = [...tareas].sort((a, b) => ORDEN_SECCION.indexOf(a.seccion) - ORDEN_SECCION.indexOf(b.seccion));
  return ordenadas.find((t) => t.estado === "en_curso") ?? ordenadas.find((t) => t.estado === "pendiente" || t.estado === null);
}

function EstadoTareaTexto({ e }: { e: EstadoTarea | null }) {
  return <span className={`pz-etq-estado e-${e ?? "sin-enviar"}`}>{e ? NOMBRE_ESTADO_TAREA[e] : "Sin enviar"}</span>;
}

function FilaTarea({ t, siguiente, origen }: { t: Tarea; siguiente: boolean; origen: string }) {
  return (
    <li className={siguiente ? "pz-tarea-siguiente" : undefined}>
      <details className="pz-tarea">
        <summary>
          <span className="pz-tarea-marcas">
            {siguiente && <span className="pz-siguiente-etq">Siguiente</span>}
            <EstadoTareaTexto e={t.estado} />
          </span>
          <span className="pz-tarea-texto">{t.texto}
            {t.estado === "bloqueada" && t.nota && <span className="pz-tarea-motivo">Motivo del bloqueo: «{t.nota}»</span>}
          </span>
          {t.revisar?.length ? <span className="pz-marca-revisar">Revisar cifra</span> : null}
        </summary>
        <div className="pz-tarea-cuerpo">
          <dl>
            <div><dt>Estado</dt><dd>{t.estado ? NOMBRE_ESTADO_TAREA[t.estado] : "Sin enviar: aún no está en campo"}
              {t.estado && t.estado !== "pendiente" && t.actualizado ? ` · ${fechaHora(t.actualizado)} · ${t.por}` : ""}</dd></div>
            <div><dt>Responsable</dt><dd>{t.responsable ?? "Sin dato en la guía"}</dd></div>
            <div><dt>Evidencia</dt><dd>{t.evidencia ?? "Sin dato en la guía"}</dd></div>
            {t.nota && t.estado !== "bloqueada" && <div><dt>Nota de campo</dt><dd>«{t.nota}»</dd></div>}
          </dl>
          {t.id !== undefined && t.fotos ? <FotosTarea id={t.id} n={t.fotos} /> : null}
          <PorRevisar r={t.revisar} origen={origen} />
        </div>
      </details>
    </li>
  );
}

function ListaTareas({ tareas, siguiente, origen }: { tareas: Tarea[]; siguiente?: Tarea; origen: string }) {
  const grupos: [string, string][] = [...HORIZONTES.map((h) => [h, titulo(h)] as [string, string]),
    [COMUNIDAD, "Con la comunidad · transversal"]];
  return (
    <div className="pz-horizontes">
      {grupos.map(([s, nombre]) => {
        const ts = tareas.filter((t) => t.seccion === s);
        if (!ts.length) return null;
        const hechas = ts.filter((t) => t.estado === "hecha").length;
        const bloqueadas = ts.filter((t) => t.estado === "bloqueada").length;
        const abierto = siguiente?.seccion === s || bloqueadas > 0;
        return (
          <details key={s} className="pz-horizonte" open={abierto}>
            <summary>
              <span className="pz-horizonte-nombre">{nombre}</span>
              <span className="pz-sub">{plural(ts.length, "tarea", "tareas")}{hechas ? ` · ${num(hechas)} hechas` : ""}
                {bloqueadas ? ` · ${plural(bloqueadas, "bloqueada", "bloqueadas")}` : ""}</span>
            </summary>
            <ul className="pz-tareas">{ts.map((t) => <FilaTarea key={t.clave} t={t} siguiente={t === siguiente} origen={origen} />)}</ul>
          </details>
        );
      })}
    </div>
  );
}

function Catalogo({ z }: { z: ZonaPlan }) {
  return (
    <>
      <div className="pz-tabla-desliza" role="region" aria-label="Intervenciones y costos" tabIndex={0}>
        <table className="tabla pz-tabla pz-tabla-bloques">
          <caption className="solo-lectores">Intervenciones de la opción elegida, cobertura y costos en millones de COP</caption>
          <thead>
            <tr><th>Intervención</th><th className="num">Inmuebles</th><th className="num">Hogares</th><th className="num">Personas</th>
              <th className="num">Inversión inicial (millones)</th><th className="num">Mantenimiento al año (millones)</th></tr>
          </thead>
          <tbody>
            {z.componentes.map((c) => (
              <tr key={c.accion}>
                <th scope="row">{c.accion}<small>{c.detalle_costo}</small></th>
                <td className="num" data-etq="Inmuebles">{cifra(c.inmuebles)}</td>
                <td className="num" data-etq="Hogares">{cifra(c.hogares)}</td>
                <td className="num" data-etq="Personas">{cifra(c.personas)}</td>
                <td className="num" data-etq="Inversión inicial (millones)">{millones(c.costo_cop)}</td>
                <td className="num" data-etq="Mantenimiento al año (millones)">{millones(c.costo_anual_cop)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th scope="row" colSpan={4}>Total de la zona</th>
              <td className="num" data-etq="Inversión inicial (millones)">{millones(z.costo_cop)}</td>
              <td className="num" data-etq="Mantenimiento al año (millones)">{millones(z.costo_anual_cop)}</td></tr>
          </tfoot>
        </table>
      </div>
      <p className="nota">Un inmueble puede recibir varias intervenciones: las coberturas se solapan y no se suman.</p>
    </>
  );
}

function PlanDeTrabajo({ z, campo, errorCampo, accion }: { z: ZonaPlan; campo: PlanCampo | null; errorCampo: string | null; accion: ReactNode }) {
  const [ver, setVer] = useState<"campo" | "propuesta">("campo");
  useEffect(() => setVer("campo"), [z.id]);
  const propuesta = z.plan_detallado;
  const rc = z.campo;
  const desfase = Boolean(rc) && rc?.al_dia === false;
  const mostrandoCampo = Boolean(rc) && (!desfase || ver === "campo");
  const tareas = mostrandoCampo ? (campo ? tareasCampo(campo) : []) : propuesta ? tareasPropuesta(propuesta) : [];
  const planVisto = mostrandoCampo ? campo?.plan : propuesta;
  const mide = planVisto?.secciones.find((s) => s.titulo === "CÓMO SE MIDE")?.puntos ?? [];
  const siguiente = proxima(tareas);
  const bloqueadas = tareas.filter((t) => t.estado === "bloqueada");
  const origen = mostrandoCampo && rc ? `El texto de la versión ${rc.version} enviada a campo` : "El texto de la propuesta";
  const hechas = rc?.conteo.hecha ?? 0;
  return (
    <div className="pz-plan">
      <div className="pz-avance">
        {rc ? (
          <p className="pz-avance-texto">
            <b>Versión {rc.version} en campo</b>
            <span className="pz-avance-cifra">{num(hechas)} de {num(rc.total)} hechas</span>
            <span className="pz-progreso" role="progressbar" aria-valuemin={0} aria-valuemax={rc.total} aria-valuenow={hechas}
              aria-label={`${hechas} de ${rc.total} tareas hechas`}>
              <span style={{ width: `${rc.total ? (100 * hechas) / rc.total : 0}%` }} /></span>
            <span className="pz-sub">{num(rc.conteo.en_curso)} en curso · {num(rc.conteo.bloqueada)} bloqueadas · enviada {fechaHora(rc.enviado_en)}</span>
          </p>
        ) : (
          <p className="pz-avance-texto"><b>Propuesta sin enviar a campo</b>
            <span className="pz-sub">{plural(tareas.length, "tarea", "tareas")}; empiezan cuando se envía el plan</span></p>
        )}
        {accion}
      </div>
      {desfase && rc && (
        <div className="pz-aviso" role="status">
          <p>Hay una propuesta más reciente sin enviar. Campo sigue con la versión {rc.version} hasta que se actualice.</p>
          <Pestanas etiqueta="Versión que se consulta" prefijo={`ver-${z.id}`} valor={ver} onCambio={setVer} className="pz-pestanas pz-pestanas-mini"
            opciones={[["campo", `Versión ${rc.version} en campo`], ["propuesta", "Propuesta sin enviar"]]} />
        </div>
      )}
      {bloqueadas.length > 0 && (
        <p className="pz-bloqueos" role="status"><b>{plural(bloqueadas.length, "tarea bloqueada exige", "tareas bloqueadas exigen")} atención</b>
          {" "}· {[...new Set(bloqueadas.map((t) => titulo(t.seccion)))].join(", ")} (abierto abajo, con su motivo)</p>
      )}
      {errorCampo && mostrandoCampo && <p className="error-suave">{errorCampo}</p>}
      {mostrandoCampo && !campo && !errorCampo && <p className="cargando">Cargando la versión en campo…</p>}
      {tareas.length > 0 ? <ListaTareas key={`${z.id}-${mostrandoCampo ? rc?.version : "p"}`} tareas={tareas} siguiente={siguiente} origen={origen} />
        : (!mostrandoCampo || campo) && <p className="nota">Esta versión no tiene tareas para campo.</p>}
      {siguiente === undefined && tareas.length > 0 && bloqueadas.length === 0 && <p className="nota">Todas las tareas de esta versión están hechas.</p>}
      <div className="pz-mas-lista">
        <details className="pz-mas">
          <summary>Intervenciones y costos <span className="pz-sub">· {millones(z.costo_cop)} millones de inversión inicial
            {z.costo_anual_cop ? ` + ${millones(z.costo_anual_cop)} millones al año` : ""}</span></summary>
          <Catalogo z={z} />
        </details>
        {planVisto?.guia && planVisto.guia.por_confirmar.length > 0 && (
          <details className="pz-mas">
            <summary>Condiciones previas <span className="pz-sub">· {planVisto.guia.por_confirmar.length} por confirmar antes de ejecutar</span></summary>
            <ul>{planVisto.guia.por_confirmar.map((t) => <li key={t}>{t}</li>)}</ul>
            <p className="nota">Fuente: guía de conocimiento ({planVisto.guia.fuente.split("/").slice(-2).join("/")}).</p>
          </details>
        )}
        {mide.length > 0 && (
          <details className="pz-mas">
            <summary>Indicadores <span className="pz-sub">· cómo se mide</span></summary>
            {mide.map((x) => <div key={x.texto}><p>{x.texto}</p><PorRevisar r={x.revisar} origen={origen} /></div>)}
          </details>
        )}
        {mostrandoCampo && campo && campo.historial.length > 0 && (
          <details className="pz-mas">
            <summary>Historial en campo <span className="pz-sub">· {plural(campo.historial.length, "registro", "registros")}</span></summary>
            <Historial items={campo.historial} />
          </details>
        )}
      </div>
      {planVisto && (
        <p className="pz-procedencia">{planVisto.por === "qvac" ? `Texto redactado por QVAC (${nombreModelo(planVisto.modelo)}) y verificado` : "Texto de plantilla"}
          {mostrandoCampo && rc ? ` · versión ${rc.version} enviada${rc.nombre_opcion ? `, «${rc.nombre_opcion}»` : ""}` : " · propuesta actual"}.</p>
      )}
    </div>
  );
}

// --- Alternativas ----------------------------------------------------------------------------------------------

type FilaAlt = {
  clave: string; nombre: string; etiqueta: string; bajan: number | null; personas: number | null; costo: number;
  detalle: [string, string][]; nota?: string; elegida?: boolean;
};

const porPersona = (costo: number, personas: number | null) =>
  personas === null ? "Sin dato" : personas === 0 ? "No aplica" : millones(costo / personas);

function FilaAlternativa({ f }: { f: FilaAlt }) {
  const [abierta, setAbierta] = useState(false);
  const id = `alt-${f.clave}`;
  return (
    <>
      <tr className={f.elegida ? "pz-fila-elegida" : undefined}>
        <th scope="row">
          <button type="button" className="pz-alt-nombre" aria-expanded={abierta} aria-controls={id} onClick={() => setAbierta((a) => !a)}
            onKeyDown={(e) => { if (e.key === "Escape" && abierta) { e.preventDefault(); setAbierta(false); } }}>
            <span>{nombreCorto(f.nombre)}</span>
          </button>
          <small>{f.etiqueta}</small>
        </th>
        <td className="num" data-etq="Inmuebles que bajan de nivel">{f.bajan === null ? "Sin dato" : num(f.bajan)}</td>
        <td className="num" data-etq="Inversión inicial por persona que sale de crítico (millones)">{porPersona(f.costo, f.personas)}</td>
      </tr>
      {abierta && (
        <tr className="pz-alt-detalle" id={id}>
          <td colSpan={3} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setAbierta(false);
            (document.querySelector(`[aria-controls="${id}"]`) as HTMLElement | null)?.focus(); } }}>
            <p className="pz-alt-completo">{f.nombre}</p>
            <dl>{f.detalle.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
            {f.nota && <p className="pz-sub">{f.nota}</p>}
          </td>
        </tr>
      )}
    </>
  );
}

function Alternativas({ z, qvacListo, onPlan }: { z: ZonaPlan; qvacListo: boolean; onPlan: (p: Plan) => void }) {
  const [proponiendo, setProponiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [z.id]);
  const ops = z.opciones ?? [];
  const quien = (o: { origen: string }) => (o.origen === "qvac" ? "QVAC" : "la regla del programa");
  const c0 = z.conteo_antes.critico ?? null;
  const filaOpcion = (o: (typeof ops)[number], etiqueta: string): FilaAlt => ({
    clave: `${z.id}-${o.codigo}`, nombre: `${o.letra ? `${o.letra}) ` : ""}${o.nombre}`, etiqueta, elegida: o.elegida,
    bajan: o.bajan_de_nivel, personas: o.personas_que_salen, costo: o.costo_cop,
    detalle: [
      ["Inversión inicial", `${millones(o.costo_cop)} millones`], ["Mantenimiento anual", `${millones(o.costo_anual_cop)} millones`],
      ["Costo a 10 años", `${millones(o.costo_10_anos_cop)} millones`], ["Críticos que quedan", num(o.criticos_quedan)],
      ["Personas que salen de crítico", num(o.personas_que_salen)], ["Hogares trasladados", num(o.hogares_reubicados)],
      ["Procedencia", `Propuesta por ${quien(o)}${o.elegida ? ` · elegida por ${z.decision?.por === "qvac" ? "QVAC" : "la regla del programa"}` : ""}`],
    ],
    nota: o.descartada_por ? `Descartada: ${o.descartada_por}` : o.por_que.replace(/^Simulado: /, "Efecto simulado: "),
  });
  const admisibles = ops.filter((o) => !o.descartada_por).map((o) => filaOpcion(o, o.elegida ? "Elegida" : "Admisible"));
  const descartadas = ops.filter((o) => o.descartada_por).map((o) => filaOpcion(o, "Descartada por la regla"));
  const referencias: FilaAlt[] = z.alternativas.filter((a) => a.clave !== "propuesta").map((a) => ({
    clave: `${z.id}-ref-${a.clave}`, nombre: a.nombre, etiqueta: "Referencia: no se puede elegir", bajan: null,
    personas: a.personas_que_salen_de_critico ?? null, costo: a.costo_cop,
    detalle: [
      ["Inversión inicial", `${millones(a.costo_cop)} millones`], ["Mantenimiento anual", "Sin dato"], ["Costo a 10 años", "Sin dato"],
      ["Críticos que quedan", c0 !== null && a.criticos_que_bajan !== undefined ? num(c0 - a.criticos_que_bajan) : "Sin dato"],
      ["Personas que salen de crítico", cifra(a.personas_que_salen_de_critico)],
      ["Hogares trasladados", a.reubicados ? `Sin dato (reubica ${inm(a.reubicados)})` : "0"],
      ["Procedencia", "Comparación del programa: no pasó por las reglas de admisión"],
    ],
  }));
  const grupo = (t: string, filas: FilaAlt[]) => filas.length > 0 && (
    <tbody key={t}>
      <tr className="pz-alt-grupo"><th colSpan={3} scope="rowgroup">{t}</th></tr>
      {filas.map((f) => <FilaAlternativa key={f.clave} f={f} />)}
    </tbody>
  );
  const proponer = () => {
    setProponiendo(true);
    setError(null);
    api.decidirZona(z.id).then(onPlan)
      .catch((e) => setError(`QVAC no cambió la propuesta: ${String(e.message ?? e)} El plan sigue igual.`))
      .finally(() => setProponiendo(false));
  };
  return (
    <div className="pz-alternativas">
      <div className="pz-tabla-desliza">
        <table className="tabla pz-tabla pz-tabla-alt pz-tabla-bloques">
          <caption className="solo-lectores">Alternativas de {z.id}. Abra una opción para ver sus costos y su procedencia.</caption>
          <thead>
            <tr><th>Opción</th><th className="num">Inmuebles que bajan de nivel</th>
              <th className="num">Inversión inicial por persona que sale de crítico (millones de COP)</th></tr>
          </thead>
          {grupo(`Cumplen las reglas de seguridad · ${admisibles.length}`, admisibles)}
          {grupo("Comparación de referencia", referencias)}
          {grupo("Descartadas por las reglas de seguridad", descartadas)}
        </table>
      </div>
      <p className="nota">Abra una opción para ver inversión, mantenimiento, costo a 10 años, críticos, personas, hogares trasladados y
        procedencia. «0» es cero; «Sin dato», que esa comparación no lo calcula; «No aplica», que nadie sale de riesgo crítico.</p>
      <div className="pz-alt-qvac">
        <button type="button" className="pildora" onClick={proponer} disabled={!qvacListo || proponiendo} aria-describedby={`qv-${z.id}`}>
          {proponiendo ? "QVAC está proponiendo…" : "Proponer opciones con QVAC"}</button>
        <span id={`qv-${z.id}`} className="pz-sub">{qvacListo ? "Cambia la propuesta, no lo enviado a campo."
          : "QVAC no está disponible en este equipo: las opciones siguen con la regla del programa."}</span>
      </div>
      {error && <p className="error-suave" role="alert">{error}</p>}
    </div>
  );
}

// --- Comunidad -------------------------------------------------------------------------------------------------

function Comunidad({ z, campo, onPlanDeTrabajo }: { z: ZonaPlan; campo: PlanCampo | null; onPlanDeTrabajo: () => void }) {
  const [borrador, setBorrador] = useState(false);
  const [sim, setSim] = useState<Notificacion | null>(null);
  const [simulando, setSimulando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setBorrador(false); setSim(null); setError(null); }, [z.id]);
  const com = z.comunicacion;
  const fuego = z.tipo === "incendio_forestal";
  const simular = () => {
    setSimulando(true);
    setError(null);
    api.notificar(z.id, fuego ? null : z.umbral_mm_h, fuego ? "Simulación: incendio forestal cerca de la zona" : "Simulación: lluvia sobre el umbral de la zona")
      .then(setSim).catch((e) => setError(String(e.message ?? e))).finally(() => setSimulando(false));
  };
  const plan = z.campo && campo ? campo.plan : z.plan_detallado;
  const sin = com ? com.hogares - com.autorizan : null;
  return (
    <div className="pz-comunidad">
      <section aria-labelledby={`aut-${z.id}`} className="pz-com-autoriza">
        <h4 id={`aut-${z.id}`} className="solo-lectores">Autorización de mensajes directos</h4>
        {com ? (
          <>
            <p className="pz-com-cifra"><b>{num(com.autorizan)} de {num(com.hogares)}</b> hogares cubiertos autorizaron mensajes directos</p>
            <p className="pz-sub">{com.autorizan > 0 && `Por canal: ${Object.entries(com.por_canal).map(([k, v]) => `${k} ${num(v)}`).join(" · ")}. `}
              {sin ? `Los otros ${num(sin)} reciben solo la alerta general de zona y, si su inmueble es crítico, visita.` : ""}</p>
          </>
        ) : <p>Sin dato de autorizaciones para esta zona.</p>}
      </section>

      <section aria-labelledby={`est-${z.id}`}>
        <h4 id={`est-${z.id}`}>Comunicación con la zona</h4>
        <div className="pz-botones">
          <button type="button" className="pildora" aria-pressed={borrador} onClick={() => setBorrador(true)}>Redactar mensaje</button>
          <button type="button" className="pildora" onClick={simular} disabled={simulando}>{simulando ? "Simulando…" : sim ? "Simular de nuevo" : "Simular alerta"}</button>
        </div>
        <ol className="pz-estados-com">
          <li><span>Autorización</span>{com ? `${num(com.autorizan)} de ${num(com.hogares)} hogares` : "Sin dato"}</li>
          <li><span>Borrador</span>{borrador ? "Redactado · revisar antes de usar" : "Sin redactar"}</li>
          <li><span>Simulación</span>{sim ? `Simulada: ${num(sim.directos.length)} mensajes directos, ${num(sim.hogares_sin_consentimiento)} hogares solo con alerta general` : "Sin simular"}</li>
          <li><span>Envío</span>No disponible: esta demostración no envía mensajes reales</li>
        </ol>
        {borrador && <MensajesComunidad auto zona={z.id} />}
        {error && <p className="error-suave">No se pudo simular: {error}</p>}
        {sim && (
          <div className="pz-sim" role="status">
            <p className="sello-sim">{sim.aviso}</p>
            <p><b>Alerta general:</b> {sim.alerta_general.texto} <span className="pz-sub">({sim.alerta_general.alcance})</span></p>
            <p><b>Mensajes directos simulados:</b> {num(sim.directos.length)} hogares que autorizaron
              {Object.keys(sim.por_canal).length > 0 && ` (${Object.entries(sim.por_canal).map(([k, v]) => `${k} ${num(v)}`).join(" · ")})`}.
              {sim.visitas_prioritarias.length > 0 && ` ${plural(sim.visitas_prioritarias.length, "inmueble crítico", "inmuebles críticos")} con hogares sin autorización: visita prioritaria.`}</p>
          </div>
        )}
        <p className="nota">El servidor filtra los mensajes directos por acepta_notificaciones = True. Una etiqueta de consentimiento no
          acredita por sí sola el cumplimiento legal. La tarea con la comunidad está en{" "}
          <button type="button" className="enlace" onClick={onPlanDeTrabajo}>Plan de trabajo</button>.</p>
      </section>

      <section aria-labelledby={`gen-${z.id}`}>
        <h4 id={`gen-${z.id}`}>Alerta general de zona</h4>
        <p>Llega a toda la zona sin seleccionar ni contactar a ningún hogar.{" "}
          {fuego ? "Se activa por incendio forestal o humo cerca de la zona (no depende de la lluvia)."
            : z.umbral_mm_h ? `Se activa con lluvia sobre ${num(z.umbral_mm_h, 0)} mm/h, el umbral de la zona.` : "Sin dato de umbral de lluvia para esta zona."}</p>
      </section>

      {plan?.guia && plan.guia.familias.length > 0 && (
        <section aria-labelledby={`fam-${z.id}`}>
          <h4 id={`fam-${z.id}`}>Guía para las familias · {z.nombre_tipo.toLowerCase()}</h4>
          <ul>{plan.guia.familias.map((t) => <li key={t}>{t}</li>)}</ul>
          <p className="nota">Fuente: guía de conocimiento ({plan.guia.fuente.split("/").slice(-2).join("/")}); texto fijo validado por el programa, no generado por el modelo.</p>
        </section>
      )}
    </div>
  );
}

// --- Zona activa -----------------------------------------------------------------------------------------------

type Vista = "plan" | "alternativas" | "comunidad";

export default function FichaZona({ z, plan, onPlan, onVerMapa, cambiarZona }: {
  z: ZonaPlan; plan: Plan; onPlan: (p: Plan) => void; onVerMapa: (f: FiltroMapa) => void;
  /** Botón «Cambiar zona» (lo pone la página, que guarda la zona elegida). */
  cambiarZona: ReactNode;
}) {
  const [vista, setVista] = useState<Vista>("plan");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [campo, setCampo] = useState<PlanCampo | null>(null);
  const [errorCampo, setErrorCampo] = useState<string | null>(null);
  const fund = usePanel();
  useEffect(() => { setVista("plan"); setError(null); fund.setAbierto(false); }, [z.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const marca = z.campo ? `${z.campo.version}-${z.campo.ultimo_cambio}` : null;
  useEffect(() => {
    setCampo(null);
    setErrorCampo(null);
    if (!marca) return;
    let vivo = true;
    api.campoZona(z.id).then((p) => vivo && setCampo(p)).catch((e) => vivo && setErrorCampo(String(e.message ?? e)));
    return () => { vivo = false; };
  }, [z.id, marca]);

  const qvacListo = plan.resumen.creacion.qvac === "listo";
  const enviar = () => {
    if (z.campo) {
      // Mismo criterio que seguimiento.enviar: una tarea conserva su estado solo si su texto sigue en la propuesta.
      const nuevos = new Set(z.plan_detallado ? tareasPropuesta(z.plan_detallado).map((t) => t.texto) : []);
      const actuales = campo?.tareas ?? [];
      const siguen = actuales.filter((t) => nuevos.has(t.texto)).length;
      const conAvance = actuales.filter((t) => t.estado !== "pendiente" && !nuevos.has(t.texto)).length;
      const detalle = campo
        ? ` ${siguen} de ${actuales.length} tareas siguen igual y conservan su estado.`
          + (conAvance ? ` ${plural(conAvance, "tarea con avance registrado sale", "tareas con avance registrado salen")} de la versión vigente (su historial se conserva).` : "")
          + ` La nueva versión tendrá ${nuevos.size} tareas.`
        : " Las tareas con el mismo texto conservan su estado; las nuevas empiezan pendientes.";
      if (!window.confirm(`¿Actualizar la versión ${z.campo.version} en campo con la propuesta actual?${detalle}`)) return;
    }
    setEnviando(true);
    setError(null);
    api.enviarCampo(z.id).then(() => api.plan()).then((p) => { onPlan(p); setVista("plan"); })
      .catch((e) => setError(`No se pudo enviar a campo: ${String(e.message ?? e)}`)).finally(() => setEnviando(false));
  };
  const total = plan.zonas.length;
  const accion = !z.campo
    ? <button type="button" className="btn-principal pz-primaria" onClick={enviar} disabled={enviando}>{enviando ? "Enviando…" : "Enviar plan a campo"}</button>
    : z.campo.al_dia === false
      ? <button type="button" className="btn-principal pz-primaria" onClick={enviar} disabled={enviando}>{enviando ? "Actualizando…" : "Actualizar versión en campo"}</button>
      : <a className="btn-principal pz-primaria" href="/campo" title="El avance lo registra el equipo de campo con su propia clave">Abrir vista de campo</a>;
  const elegida = (z.opciones ?? []).find((o) => o.elegida);
  const admisibles = (z.opciones ?? []).filter((o) => !o.descartada_por).length;
  return (
    <section className="pz-zona" aria-labelledby="pz-zona-titulo">
      <header className="pz-zona-cab">
        <div className="pz-zona-titulo">
          <p className="pz-puesto">Puesto {z.orden} de {total}</p>
          <h2 id="pz-zona-titulo" tabIndex={-1}>{z.nombre}</h2>
          <p className="pzz-codigo">{z.id} · {z.nombre_tipo} · {z.localidad}</p>
        </div>
        {cambiarZona}
      </header>

      <div className="pz-franja">
        <div className="pz-franja-medida">
          <p className="pzz-rotulo">Medida recomendada · <span>{z.medida_nombre}{elegida ? `, opción ${elegida.letra} «${elegida.nombre}»` : ""}</span></p>
          <ul className="pz-acciones">{z.componentes.map((c) => <li key={c.accion}>{accionOperativa(c, z)}</li>)}</ul>
        </div>
        <div className="pz-franja-meta">
          <p className="pzz-rotulo">Meta simulada</p>
          <Meta z={z} />
        </div>
        <button {...fund.boton} className="pz-ver-fund">{fund.abierto ? "Ocultar fundamento y cobertura" : "Ver fundamento y cobertura"}</button>
      </div>
      {fund.abierto && (
        <div {...fund.panel} className="pz-fundamento" role="region" aria-label="Fundamento y cobertura">
          <Fundamento z={z} plan={plan} onVerMapa={onVerMapa} qvacListo={qvacListo} />
          <button type="button" className="enlace pz-fund-cerrar" onClick={fund.cerrar}>Cerrar fundamento</button>
        </div>
      )}
      {error && <p className="error-suave" role="alert">{error}</p>}

      <Pestanas etiqueta={`Detalle de ${z.id}`} prefijo={`z-${z.id}`} valor={vista} onCambio={setVista} opciones={[
        ["plan", "Plan de trabajo"],
        ["alternativas", `Alternativas · ${admisibles}`],
        ["comunidad", "Comunidad"],
      ]} />
      <div role="tabpanel" id={`z-${z.id}-panel-${vista}`} aria-labelledby={`z-${z.id}-tab-${vista}`} className="pz-panel" tabIndex={0}>
        {vista === "plan" && <PlanDeTrabajo z={z} campo={campo} errorCampo={errorCampo} accion={accion} />}
        {vista === "alternativas" && <Alternativas z={z} qvacListo={qvacListo} onPlan={onPlan} />}
        {vista === "comunidad" && <Comunidad z={z} campo={campo} onPlanDeTrabajo={() => setVista("plan")} />}
      </div>
    </section>
  );
}
