/** Zona activa de «Plan por zona», pensada para comparar y decidir sin desplazarse: cabecera compacta con una fila de
 * indicadores de la zona hoy, los planes en tarjetas comparables (la recomendada destacada; si hay menos de tres
 * admisibles, se completan con las descartadas más cercanas, marcadas con su regla) y una barra de decisión. El resto
 * se abre a pedido: «Ver plan completo» (medidas y costos, actividades y responsables, requisitos, efecto y
 * procedencia), «Fundamento», «Comunidad» y «Ver todas las opciones». Las cifras vienen del plan del servidor.
 *
 * Qué hace cada acción (verificado en el servidor):
 * - «Enviar plan a campo» / «Actualizar versión en campo»: POST /enviar-campo. Copia la propuesta actual a campo; lo
 *   enviado no cambia hasta que se vuelva a enviar (las tareas con el mismo texto conservan su estado).
 * - El avance lo registra solo el equipo de campo (PATCH /api/campo/tareas exige el rol campo); aquí se consulta.
 * - «Proponer opciones con QVAC»: POST /decidir. Cambia la propuesta (no lo enviado a campo).
 * - «Redactar mensaje» y «Resumir la zona» solo redactan borradores. «Enviar alerta…» abre la vista previa y no envía
 *   nada hasta confirmar: entonces sale 1 SMS real al número de prueba (si Vonage está configurado) y los hogares del
 *   dataset con autorización quedan como envíos simulados; todo queda en Auditoría.
 * - Los textos redactados se muestran tal cual; si una cifra contradice los datos, el servidor la marca («revisar»)
 *   y aquí se señala en el detalle. Los resúmenes (medida, meta, avance) salen de los campos estructurados. */
import { type ReactNode, useEffect, useState } from "react";
import { api, fechaHora, num } from "../api";
import { MensajesComunidad, Narracion } from "../componentes/Narrador";
import { FotosTarea, Historial, NOMBRE_ESTADO_TAREA } from "../componentes/SeguimientoCampo";
import type { CifraPorRevisar, Componente, EstadoTarea, Nivel, Plan, PlanCampo, PlanDetallado, ResultadoDespacho, ZonaPlan } from "../tipos";
import { DespachoAlerta } from "./DespachoAlerta";
import { cifra, millones, Modal, nombreCorto, Pestanas, plural } from "./planComunes";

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

// --- Cabecera: la zona hoy (una sola fila; lo que logra cada plan va en su tarjeta) ------------------------------

function Diagnostico({ z, onCampo }: { z: ZonaPlan; onCampo: () => void }) {
  const c0 = z.conteo_antes.critico, alto = z.conteo_antes.alto;
  const rc = z.campo;
  return (
    <dl className="pz-diag">
      <div><dt>Personas en la zona</dt><dd><b>{num(z.personas)}</b><small>{inm(z.inmuebles)} · {hog(z.hogares)}</small></dd></div>
      <div><dt>En riesgo crítico hoy</dt><dd><b>{cifra(c0)}</b><small>{c0 === 0 ? "inmuebles: ninguno" : `inmuebles · ${per(z.meta.personas_en_criticos_antes).toLowerCase()}`}</small></dd></div>
      <div><dt>En riesgo alto hoy</dt><dd><b>{cifra(alto)}</b><small>inmuebles</small></dd></div>
      <div><dt>Vulnerabilidad en críticos</dt><dd><b>{num(z.vulnerables_en_criticos ?? 0)}</b>
        <small title="Menores de 5, adultos mayores y personas con discapacidad: una persona puede sumar más de una">condiciones (pueden solaparse)</small></dd></div>
      <div><dt>Plan en campo</dt>
        {rc ? (
          <dd><b><button type="button" className="pz-diag-enlace" onClick={onCampo}
            title="Abrir las actividades y su estado en campo">{num(rc.conteo.hecha ?? 0)} de {num(rc.total)}</button></b>
            <small>tareas hechas · versión {rc.version}</small></dd>
        ) : <dd><b>Sin enviar</b><small>las tareas empiezan al enviar</small></dd>}
      </div>
    </dl>
  );
}

// --- Planes comparables ----------------------------------------------------------------------------------------

type Opcion = NonNullable<ZonaPlan["opciones"]>[number];

const OBRA_CORTA: Record<string, string> = {
  inundacion: "Limpieza del cauce", deslizamiento: "Muros y drenaje", incendio_forestal: "Franja cortafuego",
};
const PIEZA_CORTA: Record<string, string> = {
  CANAL: "Canalización", MEJORAR: "Mejoramiento de viviendas", REUBICAR_NM: "Reasentar lo no mitigable",
  REUBICAR_ALTA: "Reasentar críticos en amenaza alta", VIGILAR: "Vigilancia y control urbano",
};
const PIEZA_TITULO: Record<string, string> = {
  CANAL: "Canalizar", MEJORAR: "Mejorar viviendas", REUBICAR_NM: "Reasentar no mitigables", REUBICAR_ALTA: "Reasentar críticos",
  VIGILAR: "Vigilar",
};
const piezaCorta = (p: string, tipo: string) => (p === "OBRA" ? OBRA_CORTA[tipo] ?? "Obra de mitigación" : PIEZA_CORTA[p] ?? p);
const piezaTitulo = (p: string, tipo: string) => (p === "OBRA" ? OBRA_CORTA[tipo] ?? "Obra" : PIEZA_TITULO[p] ?? p);
const porPiezas = (o: Opcion) => o.nombre.includes(" + ");

/** Nombre corto del plan: el que le dio QVAC o la regla; si el nombre es la lista de piezas («A + B + C»), las piezas
 *  en corto sin la vigilancia (que casi todas llevan). */
function tituloOpcion(o: Opcion, tipo: string) {
  if (porPiezas(o)) {
    const ps = o.piezas.map((p) => p.codigo).filter((p) => p !== "VIGILAR");
    return (ps.length ? ps : ["VIGILAR"]).map((p) => piezaTitulo(p, tipo)).join(" + ");
  }
  const i = o.nombre.indexOf(":");
  return i > 0 ? o.nombre.slice(0, i) : o.nombre;
}

/** Enfoque: el que escribió QVAC; si no hay, la medida y todas sus piezas. */
function enfoqueOpcion(o: Opcion, tipo: string) {
  if (o.enfoque) return o.enfoque;
  const ps = o.piezas.map((p) => p.codigo);
  if (!ps.length) return `${o.medida_nombre}, sin otras medidas.`;
  return `${o.medida_nombre}: ${ps.map((p) => piezaCorta(p, tipo).toLowerCase()).join(", ").replace(/, ([^,]*)$/, " y $1")}.`;
}

/** Plazo de ejecución con los horizontes de la plantilla del plan (planificador.plan_plantilla): visitas, limpieza y
 *  arranque del reasentamiento en los primeros 3 meses; mejoramiento y muros o cortafuego (si se aprueban) de 3 a 12
 *  meses; canalización de 1 a 3 años, si el estudio la aprueba. No es una garantía: es el horizonte de la guía. El
 *  traslado de hogares no tiene plazo de cierre en los datos: esas opciones no compiten por «la más corta». */
const HORIZONTE = ["Primeros 3 meses", "De 3 a 12 meses", "De 1 a 3 años"];
function plazoOpcion(o: Opcion, tipo: string): { h: number; texto: string; cond: string; comparable: boolean } {
  const ps = o.piezas.map((p) => p.codigo);
  const traslado = o.hogares_reubicados > 0;
  let h = 0, cond = "";
  if (ps.includes("MEJORAR")) h = 1;
  if (ps.includes("OBRA")) {
    if (tipo === "inundacion") cond = "limpieza antes de las lluvias y cada año";
    else { h = Math.max(h, 1); cond = tipo === "incendio_forestal" ? "si hay permisos ambientales" : "si se aprueba el estudio geotécnico"; }
  }
  if (ps.includes("CANAL")) { h = 2; cond = "si se aprueba el estudio hidráulico; con cofinanciación"; }
  if (traslado) return { h, texto: h ? HORIZONTE[h] : "Inicia en 3 meses", cond: "el traslado de hogares no tiene plazo en los datos", comparable: false };
  if (!cond) cond = "sin obra que aprobar";
  return { h, texto: HORIZONTE[h], cond, comparable: true };
}

/** La regla que descarta una opción y el hecho que la dispara («Traslada 24 hogares», «Deja 12 inmuebles…»). */
function descarte(t: string) {
  const m = t.match(/Regla (\d)([^:]*):\s*(.+?)\.?$/);
  return { n: m?.[1] ?? null, ley: m?.[2]?.trim() ?? "", regla: m?.[3] ?? null, hecho: t.split(/, |; |\. /)[0].replace(/\.$/, "") };
}

type Mejor = Partial<Record<"impacto" | "personas" | "inversion" | "mant" | "plazo", boolean>>;
/** La mejor cifra de cada fila entre las opciones admisibles (solo si hay con qué comparar y no empatan todas). */
function mejores(ops: Opcion[], tipo: string): Map<string, Mejor> {
  const r = new Map<string, Mejor>(ops.map((o) => [o.codigo, {}]));
  if (ops.length < 2) return r;
  const marcar = (k: keyof Mejor, v: (o: Opcion) => number) => {
    const vs = ops.map(v);
    const mejor = Math.max(...vs);
    if (vs.every((x) => x === mejor)) return;
    ops.forEach((o, i) => { if (vs[i] === mejor) r.get(o.codigo)![k] = true; });
  };
  marcar("impacto", (o) => -o.criticos_quedan * 1e6 + o.bajan_de_nivel);
  marcar("personas", (o) => o.personas_que_salen);
  marcar("inversion", (o) => -o.costo_cop);
  marcar("mant", (o) => -o.costo_10_anos_cop);
  marcar("plazo", (o) => { const p = plazoOpcion(o, tipo); return p.comparable ? -p.h : -9; });
  return r;
}

const mas = (d: number) => (d > 0 ? "más" : "menos");
/** Qué cambia frente a la recomendada, solo con cifras de las dos opciones. */
function frente(o: Opcion, r: Opcion): string {
  const p: string[] = [];
  const dp = o.personas_que_salen - r.personas_que_salen;
  p.push(dp === 0 ? "mismas personas fuera de riesgo crítico" : `${plural(Math.abs(dp), "persona", "personas")} ${mas(dp)} fuera de riesgo crítico`);
  const db = o.bajan_de_nivel - r.bajan_de_nivel;
  if (db) p.push(`${plural(Math.abs(db), "inmueble", "inmuebles")} ${mas(db)} ${Math.abs(db) === 1 ? "baja" : "bajan"} de nivel`);
  const dh = o.hogares_reubicados - r.hogares_reubicados;
  if (dh) p.push(`traslada ${plural(Math.abs(dh), "hogar", "hogares")} ${mas(dh)}`);
  const dc = o.costo_10_anos_cop - r.costo_10_anos_cop;
  p.push(dc === 0 ? "mismo costo en 10 años" : `${millones(Math.abs(dc))} millones ${mas(dc)} en 10 años`);
  return `Frente a la ${r.letra}: ${p.join(", ")}.`;
}

/** Las tarjetas: todas las admisibles (la recomendada primero) y, si son menos de tres, las descartadas más cercanas
 *  para comparar, sin repetir una opción con el mismo efecto y costo que otra ya a la vista. */
function opcionesVisibles(ops: Opcion[]): Opcion[] {
  const adm = ops.filter((o) => !o.descartada_por); // en el orden del servidor (A, B, C): elegir no reordena las tarjetas
  const firma = (o: Opcion) => [o.costo_10_anos_cop, o.personas_que_salen, o.bajan_de_nivel, o.hogares_reubicados, o.criticos_quedan].join("|");
  const vistas = [...adm];
  const firmas = new Set(vistas.map(firma));
  for (const o of ops) {
    if (vistas.length >= 3) break;
    if (!o.descartada_por || firmas.has(firma(o))) continue;
    vistas.push(o);
    firmas.add(firma(o));
  }
  return vistas;
}

/** Marca de la mejor cifra de la fila entre las opciones que cumplen las reglas. */
function MarcaMejor({ si, texto }: { si?: boolean; texto: string }) {
  return si ? <span className="pz-mejor" title={`La ${texto} entre las opciones que cumplen las reglas de seguridad`}>mejor</span> : null;
}

/** Lo que recomendaron QVAC o la regla (aunque la alcaldía haya elegido otra opción). */
type Recomendacion = NonNullable<NonNullable<ZonaPlan["decision"]>["recomendada"]>;
function recomendacion(z: ZonaPlan): Recomendacion | null {
  const d = z.decision;
  if (!d) return null;
  if (d.por === "alcaldia") return d.recomendada;
  const el = z.opciones?.find((o) => o.elegida);
  return el ? { codigo: el.codigo, letra: el.letra, por: d.por, razon: d.razon, razon_de: d.razon_de as Recomendacion["razon_de"], modelo: d.modelo,
    latencia_s: d.latencia_s, motivo: d.motivo } : null;
}
const quienRecomienda = (r: Recomendacion) => (r.por === "qvac" ? `QVAC (${nombreModelo(r.modelo)})` : "la regla del programa");

/** Etiqueta de estado de una opción: elegida (la que se envía a campo), recomendada, admisible o descartada. */
function EtiquetaOpcion({ o, esRec }: { o: Opcion; esRec: boolean }) {
  if (o.descartada_por) return <span className="pz-op-chip pz-op-chip-desc">No cumple las reglas</span>;
  if (o.elegida) return esRec ? <><span className="pz-op-chip">Recomendada</span> Opción {o.letra} · elegida</>
    : <><span className="pz-op-chip">Elegida por la alcaldía</span> Opción {o.letra}</>;
  if (esRec) return <><span className="pz-op-chip pz-op-chip-neutra">Recomendada</span> Opción {o.letra}</>;
  return <>Opción {o.letra} · cumple las reglas</>;
}

function TarjetaOpcion({ o, z, rec, info, mejor, onVer, onElegir, eligiendo }: {
  o: Opcion; z: ZonaPlan; rec: Opcion | undefined; info: Recomendacion | null; mejor: Mejor; onVer: () => void;
  onElegir: () => void; eligiendo: string | null;
}) {
  const desc = Boolean(o.descartada_por);
  const c0 = z.conteo_antes.critico ?? 0;
  const pl = plazoOpcion(o, z.tipo);
  const esRec = o.codigo === info?.codigo;
  const id = `op-${z.id}-${o.codigo}`;
  const regla = o.descartada_por ? descarte(o.descartada_por) : null;
  return (
    <article className={`pz-op${o.elegida ? " pz-op-rec" : ""}${desc ? " pz-op-desc" : ""}`} aria-labelledby={id}>
      <header className="pz-op-cab">
        <p className="pz-op-etq"><EtiquetaOpcion o={o} esRec={esRec} /></p>
        <h4 id={id} title={o.nombre}><span className="pz-clamp">{tituloOpcion(o, z.tipo)}</span></h4>
      </header>
      <p className="pz-op-enfoque" title={enfoqueOpcion(o, z.tipo)}><span className="pz-clamp">{enfoqueOpcion(o, z.tipo)}</span></p>
      <dl className="pz-op-datos">
        <div>
          <dt>Impacto esperado <MarcaMejor si={mejor.impacto} texto="de mayor impacto" /></dt>
          {c0 > 0
            ? <dd><b>{num(c0)} <span aria-hidden="true">→</span><span className="solo-lectores"> a </span> {num(o.criticos_quedan)}</b>
              <small>críticos · {plural(o.bajan_de_nivel, "inmueble baja", "inmuebles bajan")} de nivel</small></dd>
            : <dd><b>{num(o.bajan_de_nivel)}</b><small>{o.bajan_de_nivel === 1 ? "inmueble baja" : "inmuebles bajan"} al menos un nivel</small></dd>}
        </div>
        <div>
          <dt>Personas beneficiadas <MarcaMejor si={mejor.personas} texto="que más personas beneficia" /></dt>
          <dd><b>{c0 > 0 ? num(o.personas_que_salen) : "—"}</b>
            <small>{c0 > 0 ? "salen de riesgo crítico" : "nadie en riesgo crítico hoy"} · {o.hogares_reubicados
              ? `traslada ${hog(o.hogares_reubicados)}` : "sin trasladar hogares"}</small></dd>
        </div>
        <div>
          <dt>Inversión inicial <MarcaMejor si={mejor.inversion} texto="de menor inversión" /></dt>
          <dd><b>{millones(o.costo_cop)} <span className="pz-op-unidad">millones</span></b></dd>
        </div>
        <div>
          <dt>Mantenimiento <MarcaMejor si={mejor.mant} texto="de menor costo a 10 años" /></dt>
          <dd><b>{o.costo_anual_cop ? <>{millones(o.costo_anual_cop)} <span className="pz-op-unidad">millones/año</span></> : "Sin costo anual"}</b>
            <small>{millones(o.costo_10_anos_cop)} millones en 10 años</small></dd>
        </div>
        <div>
          <dt>Ejecución <MarcaMejor si={mejor.plazo} texto="de ejecución más corta" /></dt>
          <dd><b>{pl.texto}</b><small>{pl.cond}</small></dd>
        </div>
      </dl>
      <p className="pz-op-porque" title={esRec ? info?.razon : o.descartada_por ?? undefined}><span className="pz-clamp">
        {esRec && info
          ? <><b>Por qué se recomienda: </b>{info.razon || o.por_que.replace(/^Simulado: /, "")}
            <span className="pz-op-quien"> — {quienRecomienda(info)}</span></>
          : regla
            ? <><b>No cumple la regla {regla.n ?? ""}{regla.ley ? ` ${regla.ley}` : ""}. </b>{regla.hecho}.</>
            : <>{o.elegida && <b>Elegida por la alcaldía. </b>}{rec ? frente(o, rec) : o.por_que}</>}
      </span></p>
      <div className="pz-op-pie">
        <button type="button" className="pildora pz-op-ver" onClick={onVer} aria-haspopup="dialog">Ver plan completo</button>
        {!desc && !o.elegida && (
          <button type="button" className="pildora pz-op-elegir" onClick={onElegir} disabled={eligiendo !== null}>
            {eligiendo === o.codigo ? "Eligiendo…" : esRec ? "Volver a esta" : "Elegir esta"}</button>
        )}
      </div>
    </article>
  );
}

// --- Plan completo (a pedido) ------------------------------------------------------------------------------------

type PestanaPlan = "medidas" | "actividades" | "requisitos" | "efecto";

/** Totales de la opción: lo que cuesta empezar, mantener y sostener 10 años, y cuánto por persona que sale de crítico. */
function CostosOpcion({ o }: { o: Opcion }) {
  const porPersona = o.personas_que_salen ? `${millones(o.costo_cop / o.personas_que_salen)} millones` : "No aplica";
  return (
    <dl className="pz-totales">
      <div><dt>Inversión inicial</dt><dd>{millones(o.costo_cop)} millones</dd></div>
      <div><dt>Mantenimiento al año</dt><dd>{millones(o.costo_anual_cop)} millones</dd></div>
      <div><dt>Costo a 10 años</dt><dd>{millones(o.costo_10_anos_cop)} millones</dd></div>
      <div><dt>Inversión por persona que sale de crítico</dt><dd>{porPersona}</dd></div>
    </dl>
  );
}

function Requisitos({ z, o }: { z: ZonaPlan; o: Opcion }) {
  const pd = z.plan_detallado;
  const ops = z.opciones ?? [];
  const pl = plazoOpcion(o, z.tipo);
  return (
    <div className="pz-bloques">
      <section>
        <h4>Antes de ejecutar {pd?.guia?.por_confirmar.length ? <span className="pz-sub">· {pd.guia.por_confirmar.length} por confirmar</span> : null}</h4>
        {pd?.guia?.por_confirmar.length
          ? <><ul>{pd.guia.por_confirmar.map((t) => <li key={t}>{t}</li>)}</ul>
            <p className="nota">Fuente: guía de conocimiento ({pd.guia.fuente.split("/").slice(-2).join("/")}).</p></>
          : <p>La guía de conocimiento no trae condiciones previas para estas medidas.</p>}
      </section>
      <section>
        <h4>Regla que justifica cada medida</h4>
        <ul>{z.componentes.map((c) => <li key={c.accion}><b>{accionOperativa(c, z)}:</b> {c.regla}</li>)}</ul>
      </section>
      <section>
        <h4>Reglas de seguridad y plazo</h4>
        <p>Cumple las reglas de seguridad 1 a 5 ({plural(ops.filter((x) => !x.descartada_por).length, "opción admisible", "opciones admisibles")},
          {" "}{plural(ops.filter((x) => x.descartada_por).length, "descartada", "descartadas")}).</p>
        <p>Ejecución: {pl.texto.toLowerCase()} ({pl.cond}). El plazo sigue los horizontes de la guía del plan; no es una garantía:
          una obra puede necesitar estudios, licencias, presupuesto y contratación.</p>
      </section>
    </div>
  );
}

function Efecto({ z, o, rec, info }: { z: ZonaPlan; o: Opcion; rec: Opcion | undefined; info: Recomendacion | null }) {
  const esRec = o.codigo === info?.codigo;
  const elegida = z.opciones?.find((x) => x.elegida);
  const m = z.meta;
  const pd = z.plan_detallado;
  const objetivo = o.elegida ? pd?.secciones.find((s) => s.titulo === "OBJETIVO")?.puntos ?? [] : [];
  const c0 = z.conteo_antes.critico ?? 0;
  return (
    <div className="pz-bloques">
      <section className="pz-bloque-ancho">
        <h4>Efecto simulado con el modelo de riesgo</h4>
        <dl className="pz-totales">
          <div><dt>Críticos que quedan</dt><dd>{num(o.criticos_quedan)} de {num(c0)}</dd></div>
          <div><dt>Personas que salen de crítico</dt><dd>{num(o.personas_que_salen)}</dd></div>
          <div><dt>Condiciones de vulnerabilidad que salen</dt><dd>{num(o.vulnerables_que_salen)}</dd></div>
          <div><dt>Inmuebles que bajan de nivel</dt><dd>{num(o.bajan_de_nivel)}</dd></div>
          <div><dt>Inmuebles que quedan en riesgo alto</dt><dd>{num(o.altos_quedan)}</dd></div>
          <div><dt>Hogares trasladados</dt><dd>{num(o.hogares_reubicados)}</dd></div>
        </dl>
        <p>{(o.enfoque ? o.por_que.replace(o.enfoque, "").trim() : o.por_que).replace(/^Simulado: /, "Efecto simulado: ")}</p>
        {o.elegida && c0 > 0 && (
          <p>Entre quienes salen de crítico: {cifra(m.menores_5_que_salen_de_critico)} menores de 5, {cifra(m.adultos_mayores_que_salen_de_critico)} adultos
            mayores y {cifra(m.discapacidad_que_salen_de_critico)} con discapacidad (una persona puede estar en más de un grupo: no se suman).</p>
        )}
      </section>
      {objetivo.length > 0 && (
        <section>
          <h4>Objetivo redactado {pd?.por === "qvac" ? "por QVAC" : "(plantilla)"}</h4>
          {objetivo.map((x) => <div key={x.texto}><p>«{x.texto}»</p><PorRevisar r={x.revisar} origen="Este texto de la propuesta" /></div>)}
        </section>
      )}
      <section>
        <h4>{esRec ? "Por qué es la recomendada" : o.elegida ? "Elegida por la alcaldía" : o.descartada_por ? "Por qué se descartó" : "Frente a la recomendada"}</h4>
        {esRec && info
          ? <ul>
            <li>{info.por === "qvac" ? `La recomendó QVAC (${nombreModelo(info.modelo)}${info.latencia_s ? `, ${num(info.latencia_s, 1)} s en este equipo` : ""})`
              : "La recomendó la regla del programa"} entre las admisibles: «{info.razon}»{info.razon_de === "plantilla" ? " (razón de plantilla)" : ""}.</li>
            {info.motivo && <li>{info.motivo}</li>}
            {!o.elegida && elegida && <li>La alcaldía eligió la opción {elegida.letra} «{tituloOpcion(elegida, z.tipo)}» en su lugar.</li>}
          </ul>
          : o.elegida ? <p>La alcaldía eligió esta opción en lugar de la recomendada{rec ? ` (${rec.letra})` : ""}. {rec ? frente(o, rec) : ""}</p>
          : <p>{o.descartada_por ?? (rec ? frente(o, rec) : "")}</p>}
        {o.descartada_por && rec && <p className="nota">{frente(o, rec)}</p>}
      </section>
      <section>
        <h4>Procedencia</h4>
        <ul>
          <li>{o.origen === "qvac" ? "La diseñó QVAC combinando acciones posibles en la zona" : "Es una plantilla de la regla del programa"};
            el programa la simuló y la costeó{o.descartada_por ? " y la descartó" : " y la admitió"}.</li>
          {o.elegida && pd && <li>Plan de trabajo {pd.por === "qvac" ? `redactado por QVAC (${nombreModelo(pd.modelo)}) y verificado frase a frase` : "de plantilla"}.
            {pd.guia && ` Responsables, evidencias y condiciones previas salen de la guía (${pd.guia.fuente.split("/").slice(-2).join("/")}).`}</li>}
        </ul>
      </section>
    </div>
  );
}

function PlanCompleto({ z, o, rec, info, campo, errorCampo, inicial, onElegir, eligiendo }: {
  z: ZonaPlan; o: Opcion; rec: Opcion | undefined; info: Recomendacion | null; campo: PlanCampo | null; errorCampo: string | null;
  inicial: PestanaPlan; onElegir: () => void; eligiendo: string | null;
}) {
  const elegida = z.opciones?.find((x) => x.elegida);
  const pestanas: [PestanaPlan, string][] = o.elegida
    ? [["medidas", "Medidas y costos"], ["actividades", "Actividades y responsables"], ["requisitos", "Requisitos"], ["efecto", "Efecto y procedencia"]]
    : [["medidas", "Medidas y costos"], ["efecto", "Efecto y procedencia"]];
  const [p, setP] = useState<PestanaPlan>(pestanas.some(([k]) => k === inicial) ? inicial : "medidas");
  const pre = `pc-${z.id}-${o.codigo}`;
  return (
    <div className="pz pz-completo">
      <p className="pz-completo-estado">
        <span className="pz-completo-etq"><EtiquetaOpcion o={o} esRec={o.codigo === info?.codigo} /></span>
        <span>{enfoqueOpcion(o, z.tipo)}{o.enfoque ? " (enfoque escrito por QVAC)" : ""}</span>
      </p>
      <Pestanas etiqueta="Partes del plan" prefijo={pre} valor={p} onCambio={setP} opciones={pestanas} />
      <div role="tabpanel" id={`${pre}-panel-${p}`} aria-labelledby={`${pre}-tab-${p}`} className="pz-panel" tabIndex={0}>
        {p === "medidas" && (
          <div className="pz-bloques">
            {o.elegida ? <Medida z={z} /> : (
              <section className="pz-bloque-ancho">
                <h4>Medidas que incluye</h4>
                <ul>{o.piezas.map((x) => <li key={x.codigo}>{x.nombre}{x.codigo === "OBRA" && OBRA_CORTA[z.tipo] ? `: ${OBRA_CORTA[z.tipo].toLowerCase()}` : ""}</li>)}
                  {!o.piezas.length && <li>Comunicación con las familias, sin otras medidas.</li>}</ul>
                <p className="nota">El programa costea esta opción en total; el desglose por medida se calcula para la opción elegida.</p>
              </section>
            )}
            <section className="pz-bloque-ancho">
              <h4>Costos de la opción</h4>
              <CostosOpcion o={o} />
            </section>
          </div>
        )}
        {p === "actividades" && <PlanDeTrabajo z={z} campo={campo} errorCampo={errorCampo} accion={null} />}
        {p === "requisitos" && <Requisitos z={z} o={o} />}
        {p === "efecto" && <Efecto z={z} o={o} rec={rec} info={info} />}
      </div>
      {!o.elegida && (
        <div className="pz-completo-pie">
          <p className="nota">Las actividades, sus responsables y los requisitos se preparan para la opción elegida
            {elegida ? ` (${elegida.letra})` : ""}. {o.descartada_por ? "Esta opción no cumple las reglas de seguridad: no se puede elegir."
              : "Si eliges esta, se preparan para ella; lo enviado a campo no cambia hasta que lo envíes."}</p>
          {!o.descartada_por && (
            <button type="button" className="btn-principal pz-primaria" onClick={onElegir} disabled={eligiendo !== null}>
              {eligiendo === o.codigo ? "Eligiendo…" : `Elegir la opción ${o.letra}`}</button>
          )}
        </div>
      )}
    </div>
  );
}

/** Medida recomendada: cada intervención es una fila desplegable con su costo a la vista; al abrirla, cobertura,
 *  mantenimiento, detalle del costo y la regla que la justifica. */
function Medida({ z }: { z: ZonaPlan }) {
  const elegida = (z.opciones ?? []).find((o) => o.elegida);
  return (
    <section className="pz-medida" aria-labelledby={`med-${z.id}`}>
      <h3 id={`med-${z.id}`} className="pz-seccion-t">{z.decision?.por === "alcaldia" ? "Medidas de la opción elegida" : "Medida recomendada"}
        <span>{z.medida_nombre}{elegida ? ` · opción ${elegida.letra} «${elegida.nombre}»` : ""}</span></h3>
      <ul className="pz-componentes">
        {z.componentes.map((c) => (
          <li key={c.accion}>
            <details className="pz-comp">
              <summary>
                <span className="pz-comp-texto">{accionOperativa(c, z)}</span>
                <span className="pz-comp-costo">
                  {c.costo_cop > 0 || !c.costo_anual_cop ? <span><b>{millones(c.costo_cop)}</b> millones</span>
                    : <span><b>{millones(c.costo_anual_cop)}</b> millones al año</span>}
                  {c.costo_cop > 0 && c.costo_anual_cop > 0 && <small>+ {millones(c.costo_anual_cop)} al año</small>}
                </span>
                <svg className="pz-comp-flecha" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
                  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </summary>
              <div className="pz-comp-cuerpo">
                <dl>
                  <div><dt>Inmuebles</dt><dd>{cifra(c.inmuebles)}</dd></div>
                  <div><dt>Hogares</dt><dd>{cifra(c.hogares)}</dd></div>
                  <div><dt>Personas</dt><dd>{cifra(c.personas)}</dd></div>
                  <div><dt>Inversión inicial</dt><dd>{millones(c.costo_cop)} millones</dd></div>
                  <div><dt>Mantenimiento al año</dt><dd>{millones(c.costo_anual_cop)} millones</dd></div>
                </dl>
                <p><b>Cómo se calcula:</b> {c.detalle_costo}</p>
                <p><b>Regla:</b> {c.regla}</p>
              </div>
            </details>
          </li>
        ))}
      </ul>
      <p className="nota">Un inmueble puede recibir varias intervenciones: las coberturas se solapan y no se suman.</p>
    </section>
  );
}

// --- Fundamento y cobertura ------------------------------------------------------------------------------------

/** Lo que es de la zona y no de un plan: a quién cubre, por qué va en su puesto y con qué costos de referencia. */
function Fundamento({ z, plan, onVerMapa, qvacListo }: { z: ZonaPlan; plan: Plan; onVerMapa: (f: FiltroMapa) => void; qvacListo: boolean }) {
  const [resumen, setResumen] = useState(false);
  const pd = z.plan_detallado;
  const { criterio, desempates } = razonPuesto(plan.zonas, z);
  const c0 = z.conteo_antes.critico ?? 0;
  return (
    <div className="pz pz-fund-cuerpo">
      <section>
        <h4>Cobertura</h4>
        <p><b>{inm(z.inmuebles)}, {hog(z.hogares)}, {per(z.personas)}</b> en {z.barrios.join(", ")}.</p>
        <p className="pz-enlaces">
          <button type="button" className="enlace" onClick={() => onVerMapa({ zona: z.id })}>Ver los {num(z.inmuebles)} inmuebles en el mapa</button>
          {c0 > 0 && <button type="button" className="enlace" onClick={() => onVerMapa({ zona: z.id, nivel: "critico" })}>Ver los {num(c0)} críticos en el mapa</button>}
        </p>
      </section>
      <section>
        <h4>Puesto {z.orden} de {plan.zonas.length}</h4>
        <p>{criterio}</p>
        {desempates.length > 0 && <ul>{desempates.map((t) => <li key={t}>{t}</li>)}</ul>}
      </section>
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

/** Todas las opciones de la zona en una tabla: admisibles, de referencia y descartadas, con su detalle a pedido. */
function TodasLasOpciones({ z }: { z: ZonaPlan }) {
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
      ["Procedencia", `Propuesta por ${quien(o)}${o.elegida ? ` · elegida por ${z.decision?.por === "qvac" ? "QVAC" : z.decision?.por === "alcaldia" ? "la alcaldía" : "la regla del programa"}` : ""}`],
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
    </div>
  );
}

// --- Comunidad -------------------------------------------------------------------------------------------------

function Comunidad({ z, campo, onPlanDeTrabajo }: { z: ZonaPlan; campo: PlanCampo | null; onPlanDeTrabajo: () => void }) {
  const [borrador, setBorrador] = useState(false);
  const [despacho, setDespacho] = useState(false);
  const [ultimo, setUltimo] = useState<ResultadoDespacho | null>(null);
  useEffect(() => { setBorrador(false); setUltimo(null); setDespacho(false); }, [z.id]);
  const com = z.comunicacion;
  const fuego = z.tipo === "incendio_forestal";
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
          <button type="button" className="pildora" aria-haspopup="dialog" onClick={() => setDespacho(true)}>
            {ultimo ? "Enviar otra alerta…" : "Enviar alerta…"}</button>
        </div>
        <ol className="pz-estados-com">
          <li><span>Autorización</span>{com ? `${num(com.autorizan)} de ${num(com.hogares)} hogares` : "Sin dato"}</li>
          <li><span>Borrador</span>{borrador ? "Redactado · revisar antes de usar" : "Sin redactar"}</li>
          <li><span>Envío</span>{ultimo
            ? `${ultimo.enviados_reales_vonage.length ? `SMS real a ${ultimo.enviados_reales_vonage.map((r) => r.destino).join(", ")} · ` : ""}${num(ultimo.enviados_simulados_dataset)} hogares en modo simulado · ${fechaHora(ultimo.fecha)}`
            : "Sin enviar · 1 SMS real al número de prueba (si Vonage está configurado) y el resto simulado"}</li>
        </ol>
        {borrador && <MensajesComunidad auto zona={z.id} />}
        {despacho && <DespachoAlerta zona={z.id} mm={z.tipo === "incendio_forestal" ? null : z.umbral_mm_h}
          onCerrar={() => setDespacho(false)} onEnviado={setUltimo} />}
        <p className="nota">El servidor filtra los mensajes directos por acepta_notificaciones = True y enmascara los teléfonos. Una etiqueta de consentimiento no
          acredita por sí sola el cumplimiento legal. La tarea con la comunidad está en{" "}
          <button type="button" className="enlace" onClick={onPlanDeTrabajo}>las actividades del plan</button>.</p>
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

type Ventana = { tipo: "plan"; codigo: string; pestana: PestanaPlan } | { tipo: "fundamento" | "comunidad" | "todas" } | null;

export default function FichaZona({ z, plan, onPlan, onVerMapa, cambiarZona }: {
  z: ZonaPlan; plan: Plan; onPlan: (p: Plan) => void; onVerMapa: (f: FiltroMapa) => void;
  /** Botón «Cambiar zona» (lo pone la página, que guarda la zona elegida). */
  cambiarZona: ReactNode;
}) {
  const [ventana, setVentana] = useState<Ventana>(null);
  const [enviando, setEnviando] = useState(false);
  const [proponiendo, setProponiendo] = useState(false);
  const [eligiendo, setEligiendo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [campo, setCampo] = useState<PlanCampo | null>(null);
  const [errorCampo, setErrorCampo] = useState<string | null>(null);
  useEffect(() => { setVentana(null); setError(null); }, [z.id]);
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
  const ops = z.opciones ?? [];
  const elegida = ops.find((o) => o.elegida);
  const info = recomendacion(z);
  const rec = ops.find((o) => o.codigo === info?.codigo);
  const porAlcaldia = z.decision?.por === "alcaldia";
  const admisibles = ops.filter((o) => !o.descartada_por);
  const vistas = opcionesVisibles(ops);
  const mejor = mejores(admisibles, z.tipo);
  const descartadasVistas = vistas.filter((o) => o.descartada_por).length;
  const totalOpciones = ops.length + z.alternativas.filter((a) => a.clave !== "propuesta").length;
  const nTareas = z.plan_detallado ? tareasPropuesta(z.plan_detallado).length : 0;
  const nombreRec = elegida ? `la opción ${elegida.letra} «${tituloOpcion(elegida, z.tipo)}»` : "el plan propuesto";

  const enviar = () => {
    let pregunta: string;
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
      pregunta = `¿Actualizar la versión ${z.campo.version} en campo con ${nombreRec}?${detalle}`;
    } else {
      pregunta = `¿Enviar a campo ${nombreRec} de ${z.id}? El equipo de campo recibirá ${plural(nTareas, "tarea pendiente", "tareas pendientes")}.`
        + " Después, cualquier cambio se envía como una nueva versión.";
    }
    if (!window.confirm(pregunta)) return;
    setEnviando(true);
    setError(null);
    api.enviarCampo(z.id).then(() => api.plan()).then((p) => { onPlan(p); setVentana(null); })
      .catch((e) => setError(`No se pudo enviar a campo: ${String(e.message ?? e)}`)).finally(() => setEnviando(false));
  };
  const elegir = (o: Opcion) => {
    setEligiendo(o.codigo);
    setError(null);
    api.elegirOpcion(z.id, o.codigo).then((p) => { onPlan(p); setVentana(null); })
      .catch((e) => setError(`No se pudo elegir la opción ${o.letra}: ${String(e.message ?? e)}`))
      .finally(() => setEligiendo(null));
  };
  const proponer = () => {
    setProponiendo(true);
    setError(null);
    api.decidirZona(z.id).then(onPlan)
      .catch((e) => setError(`QVAC no cambió la propuesta: ${String(e.message ?? e)} El plan sigue igual.`))
      .finally(() => setProponiendo(false));
  };

  const rc = z.campo;
  const accion = !rc
    ? <button type="button" className="btn-principal pz-primaria" onClick={enviar} disabled={enviando || !elegida}>
      {enviando ? "Enviando…" : `Enviar ${elegida ? `opción ${elegida.letra}` : "plan"} a campo`}</button>
    : rc.al_dia === false
      ? <button type="button" className="btn-principal pz-primaria" onClick={enviar} disabled={enviando}>{enviando ? "Actualizando…" : "Actualizar versión en campo"}</button>
      : <a className="btn-principal pz-primaria" href="/campo" title="El avance lo registra el equipo de campo con su propia clave">Abrir vista de campo</a>;
  const quienEligio = porAlcaldia ? "elegida por la alcaldía" : "la recomendada";
  const estadoDecision = !rc
    ? <><b>{nombreRec[0].toUpperCase() + nombreRec.slice(1)}</b>, {quienEligio} · {plural(nTareas, "tarea", "tareas")} para campo.</>
    : rc.al_dia === false
      ? <>Campo sigue con la versión {rc.version}{rc.nombre_opcion ? ` («${rc.nombre_opcion}»)` : ""}; la propuesta es {nombreRec}, {quienEligio}.</>
      : <>{nombreRec[0].toUpperCase() + nombreRec.slice(1)} está en campo: versión {rc.version}, {num(rc.conteo.hecha ?? 0)} de {num(rc.total)} tareas hechas.</>;

  const opVentana = ventana?.tipo === "plan" ? ops.find((o) => o.codigo === ventana.codigo) : undefined;
  const verPlan = (o: Opcion, pestana: PestanaPlan = "medidas") => setVentana({ tipo: "plan", codigo: o.codigo, pestana });
  const verActividades = () => elegida && verPlan(elegida, "actividades");
  return (
    <section className="pz-zona" aria-labelledby="pz-zona-titulo">
      <header className="pz-zona-cab">
        <div className="pz-zona-fila">
          <div className="pz-zona-titulo">
            <p className="pz-puesto">Puesto {z.orden} de {plan.zonas.length} · {z.id} · {z.nombre_tipo} · {z.localidad}</p>
            <h2 id="pz-zona-titulo" tabIndex={-1}>{z.nombre}</h2>
          </div>
          <div className="pz-zona-botones">
            <button type="button" className="pildora" aria-haspopup="dialog" onClick={() => setVentana({ tipo: "fundamento" })}>Fundamento</button>
            <button type="button" className="pildora" aria-haspopup="dialog" onClick={() => setVentana({ tipo: "comunidad" })}>Comunidad</button>
            {cambiarZona}
          </div>
        </div>
        <Diagnostico z={z} onCampo={verActividades} />
      </header>

      <div className="pz-elegir">
        <div className="pz-elegir-cab">
          <h3>Planes para esta zona</h3>
          <span className="pz-sub">{plural(admisibles.length, "cumple", "cumplen")} las reglas de seguridad
            {descartadasVistas ? ` · ${plural(descartadasVistas, "descartada", "descartadas")} a la vista para comparar` : ""}</span>
          <button type="button" className="enlace" aria-haspopup="dialog" onClick={() => setVentana({ tipo: "todas" })}>
            Ver todas las opciones ({totalOpciones})</button>
        </div>
        {vistas.length > 0 ? (
          <div className="pz-opciones" style={{ "--n": vistas.length } as React.CSSProperties}>
            {vistas.map((o) => <TarjetaOpcion key={o.codigo} o={o} z={z} rec={rec} info={info} mejor={mejor.get(o.codigo) ?? {}}
              onVer={() => verPlan(o)} onElegir={() => elegir(o)} eligiendo={eligiendo} />)}
          </div>
        ) : <p className="nota">Esta zona no tiene opciones simuladas.</p>}
      </div>

      <div className="pz-decision">
        <p className="pz-decision-texto">{estadoDecision}</p>
        <div className="pz-decision-botones">
          <button type="button" className="pildora" onClick={proponer} disabled={!qvacListo || proponiendo} aria-describedby={`qv-${z.id}`}>
            {proponiendo ? "QVAC está proponiendo…" : "Proponer opciones con QVAC"}</button>
          <span id={`qv-${z.id}`} className="solo-lectores">{qvacListo ? "Cambia la propuesta y deja sin efecto la elección de la alcaldía; no cambia lo enviado a campo."
            : "QVAC no está disponible en este equipo: las opciones siguen con la regla del programa."}</span>
          {accion}
        </div>
      </div>
      {error && <p className="error-suave" role="alert">{error}</p>}

      {ventana?.tipo === "plan" && opVentana && (
        <Modal ancho onCerrar={() => setVentana(null)} titulo={`Plan completo · ${opVentana.letra ? `Opción ${opVentana.letra} · ` : ""}${tituloOpcion(opVentana, z.tipo)}`}>
          <PlanCompleto z={z} o={opVentana} rec={rec} info={info} campo={campo} errorCampo={errorCampo} inicial={ventana.pestana}
            onElegir={() => elegir(opVentana)} eligiendo={eligiendo} />
        </Modal>
      )}
      {ventana?.tipo === "fundamento" && (
        <Modal ancho onCerrar={() => setVentana(null)} titulo={`Fundamento · ${z.id}`}>
          <Fundamento z={z} plan={plan} onVerMapa={onVerMapa} qvacListo={qvacListo} />
        </Modal>
      )}
      {ventana?.tipo === "comunidad" && (
        <Modal ancho onCerrar={() => setVentana(null)} titulo={`Comunidad · ${z.id}`}>
          <div className="pz"><Comunidad z={z} campo={campo} onPlanDeTrabajo={verActividades} /></div>
        </Modal>
      )}
      {ventana?.tipo === "todas" && (
        <Modal ancho onCerrar={() => setVentana(null)} titulo={`Todas las opciones · ${z.id}`}>
          <div className="pz"><TodasLasOpciones z={z} /></div>
        </Modal>
      )}
    </section>
  );
}
