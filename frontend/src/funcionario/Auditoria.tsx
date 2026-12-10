/** Auditoría: limpieza de datos (qué se encontró y qué se hizo), bitácora de accesos (quién hizo qué) y cómo se
 * protegen los datos (Ley 1581 de 2012). Solo lectura. */
import { useEffect, useMemo, useState } from "react";
import { api, fechaHora, num } from "../api";
import type {
  ConstruccionNueva, EntradaBitacora, Limpieza, Modelo, Nivel, RegistroNotificacion, TipoAmenaza, Visita,
} from "../tipos";
import { NOMBRE_TIPO } from "../tipos";
import { Chip, Cifra } from "./comunes";

type Seccion = "limpieza" | "bitacora" | "privacidad";
const pct = (x: number) => `${num(x * 100)} %`;

const ACCIONES: Record<string, string> = {
  ingreso: "Ingresó", ingreso_fallido: "Clave incorrecta", salida: "Salió", ver_inmueble: "Abrió la ficha de un inmueble",
  exportar_priorizacion: "Descargó la priorización", exportar_plan: "Descargó el plan", registrar_visita: "Registró una visita",
  simular_notificacion: "Simuló una notificación", cambiar_reporte: "Cambió el estado de un reporte",
  ver_foto_reporte: "Vio una foto de un reporte", decidir_zona: "Pidió a QVAC crear el plan de una zona",
  preguntar_plan: "Preguntó al plan", enviar_plan_campo: "Envió un plan a campo", ver_plan_campo: "Abrió un plan en campo",
  avance_plan_campo: "Cambió el estado de una acción", ver_foto_campo: "Vio una foto de evidencia",
};
const ROLES: Record<string, string> = { funcionario: "Alcaldía", campo: "Campo", publico: "Público" };

const ACCESO: { dato: string; publico: string; alcaldia: string; campo: string }[] = [
  { dato: "Mapa de amenazas y cauces", publico: "Sí", alcaldia: "Sí", campo: "—" },
  { dato: "Plan por zona (medida, orden, costo, meta)", publico: "Sí, agregado", alcaldia: "Sí, con inmuebles", campo: "Solo los planes enviados" },
  { dato: "Conteos por nivel en zona o barrio", publico: "Sí; de 1 a 4 se muestra «<5»", alcaldia: "Exactos", campo: "—" },
  { dato: "Inmueble: puntaje, nivel y posición", publico: "No", alcaldia: "Sí, con factores", campo: "Solo los de sus zonas" },
  { dato: "Dirección aproximada y ubicación", publico: "No", alcaldia: "Sí", campo: "Sí, para llegar" },
  { dato: "Hogares: personas, menores, mayores, discapacidad", publico: "No", alcaldia: "Sí, sin nombres", campo: "Solo cuántas personas" },
  { dato: "SISBÉN y tenencia", publico: "No", alcaldia: "Sí (solo para el puntaje)", campo: "No" },
  { dato: "Teléfono", publico: "No", alcaldia: "Enmascarado (300***1234)", campo: "No" },
  { dato: "Fotos de reportes ciudadanos", publico: "No", alcaldia: "Sí, sin metadatos", campo: "No" },
  { dato: "Nombre, cédula o edad exacta del jefe de hogar", publico: "No", alcaldia: "No: no se cargan", campo: "No" },
];

const MEDIDAS = [
  ["Minimización", "Los campos del jefe de hogar no se cargan en memoria. Los teléfonos se muestran enmascarados. Campo no recibe datos de hogares."],
  ["Finalidad", "Los datos se usan solo para priorizar, planear y ejecutar el plan; el modelo no decide solo: la oficina revisa la ficha."],
  ["Consentimiento", "Los mensajes directos solo van a hogares con acepta_notificaciones = sí. Los demás reciben la alerta general de su zona."],
  ["Acceso restringido", "Tres roles. Alcaldía y campo exigen cada uno su clave y una sesión de 8 horas; el token va en la cabecera, nunca en la URL."],
  ["Supresión de conteos pequeños", "La vista pública no muestra conteos de 1 a 4 para que nadie identifique a una familia."],
  ["Trazabilidad", "Cada consulta de ficha, descarga, visita, envío a campo, cambio de estado y notificación queda en la bitácora con fecha, rol y, en campo, el nombre de la persona."],
  ["Reportes y notas", "Se piden sin nombre ni teléfono; si alguien escribe un número, correo o cédula, se retira antes de guardar. Igual con las notas de campo."],
  ["Fotos", "Se redibujan en el celular y el servidor les vuelve a quitar la ubicación GPS, el modelo del celular y la fecha."],
  ["Lugares del ciudadano", "«Mis lugares» se guardan solo en el celular. Al pronóstico solo viaja una celda de ~2 km."],
  ["Simulación", "Ninguna notificación se envía de verdad: no hay teléfonos reales y los datos son sintéticos."],
];

function Pesos({ titulo, pesos }: { titulo: string; pesos: Record<string, number> }) {
  return (
    <div className="pesos">
      <h4>{titulo}</h4>
      <ul>{Object.entries(pesos).map(([k, v]) => <li key={k}><span>{k.replace(/_/g, " ")}</span><b>{pct(v)}</b></li>)}</ul>
    </div>
  );
}

function Supuestos({ m }: { m: Modelo }) {
  return (
    <details className="tarjeta-panel">
      <summary><b>Supuestos del modelo ({m.version})</b></summary>
      <p className="formula">{m.formula}</p>
      <p className="nota">A = amenaza, E = exposición (personas), Vf = vulnerabilidad física, Vs = vulnerabilidad social.
        Cada factor va de 0 a 1; un dato vacío vale {num(m.valor_faltante, 1)} y queda marcado en la ficha. Niveles:
        {" "}{Object.entries(m.umbrales).map(([k, v]) => `${k} desde ${v}`).join(", ")}.</p>
      <div className="rejilla-pesos">
        <Pesos titulo="Amenaza (A)" pesos={m.amenaza.pesos} />
        {(Object.keys(m.vulnerabilidad_fisica.pesos) as TipoAmenaza[]).map((t) => (
          <Pesos key={t} titulo={`Vulnerabilidad física · ${NOMBRE_TIPO[t]}`} pesos={m.vulnerabilidad_fisica.pesos[t]} />
        ))}
        <Pesos titulo="Vulnerabilidad social (Vs)" pesos={m.vulnerabilidad_social.pesos} />
      </div>
      <ul className="lista-supuestos">
        {Object.entries(m.amenaza.cercania).map(([t, c]) => (
          <li key={t}><b>{NOMBRE_TIPO[t as TipoAmenaza] ?? t}:</b> {c.nombre} ({c.variable}: 0 en {num(c.valor_0_en)}, 1 en
            {" "}{num(c.valor_1_en)}).</li>
        ))}
        <li><b>Historial:</b> {m.amenaza.historial}.</li>
        <li><b>Exposición:</b> {m.exposicion.formula}; una vivienda reubicada queda en 0.</li>
      </ul>
    </details>
  );
}

function LimpiezaDatos({ onAbrir }: { onAbrir: (id: string) => void }) {
  const [limpieza, setLimpieza] = useState<Limpieza | null>(null);
  const [nuevas, setNuevas] = useState<ConstruccionNueva[]>([]);
  const [visitas, setVisitas] = useState<Visita[]>([]);
  const [modelo, setModelo] = useState<Modelo | null>(null);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const fallo = (e: Error) => setError(String(e.message ?? e));
    api.limpieza().then(setLimpieza).catch(fallo);
    api.nuevas().then(setNuevas).catch(fallo);
    api.visitas().then(setVisitas).catch(fallo);
    api.modelo().then(setModelo).catch(fallo);
  }, []);
  const descargar = () => {
    if (!limpieza?.markdown) return;
    const url = URL.createObjectURL(new Blob([limpieza.markdown], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "reporte_limpieza.md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  if (error) return <p className="error-suave">{error}</p>;
  if (!limpieza) return <p className="cargando">Cargando el reporte de limpieza…</p>;
  const r = limpieza.resumen;
  const sinVisita = nuevas.filter((n) => !n.fecha_ultima_visita);
  const enAlta = sinVisita.filter((n) => n.nivel_amenaza === "alta");
  return (
    <>
      <div className="fila-botones">
        <button className="btn-secundario" onClick={descargar} disabled={!limpieza.markdown}>Descargar reporte de limpieza (.md)</button>
      </div>
      <div className="kpis">
        <Cifra valor={num(r.filas_leidas)} rotulo="Filas leídas" />
        <Cifra valor={num(r.inmuebles_validos)} rotulo="Inmuebles válidos" detalle={`${num(r.excluidos)} excluidos`} />
        <Cifra valor={num(r.correcciones)} rotulo="Correcciones aplicadas" />
        <Cifra valor={num(r.vacios_marcados)} rotulo="Datos vacíos marcados" detalle="valen 0,5 y se señalan" />
        <Cifra valor={num(r.hogares)} rotulo="Hogares" detalle={`${num(r.personas)} personas`} />
      </div>
      <div className="dos-columnas">
        <section className="tarjeta-panel">
          <h3>Problemas encontrados y qué se hizo</h3>
          <p className="nota">Nada se borra en silencio: cada corrección queda listada con los registros afectados.</p>
          <table className="tabla">
            <thead><tr><th>Problema</th><th>Cantidad</th><th>Acción</th></tr></thead>
            <tbody>
              {limpieza.correcciones.map((c) => (
                <tr key={c.clave}>
                  <td>
                    <button className="enlace" onClick={() => setAbierta(abierta === c.clave ? null : c.clave)}
                      aria-expanded={abierta === c.clave}>{c.titulo}</button>
                    {abierta === c.clave && (
                      <ul className="detalle-correccion">
                        {c.detalle.slice(0, 12).map((d) => <li key={d}>{d}</li>)}
                        {c.detalle.length > 12 && <li>… y {num(c.detalle.length - 12)} más (ver el reporte .md).</li>}
                      </ul>
                    )}
                  </td>
                  <td className="num">{num(c.cantidad)}</td>
                  <td>{c.accion}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="tarjeta-panel">
          <h3>Construcciones nuevas (2026) sin visita</h3>
          <p className="nota"><b>{num(sinVisita.length)}</b> de {num(nuevas.length)} construcciones de 2026 nunca han sido
            visitadas; <b>{num(enAlta.length)}</b> están en amenaza alta. El plan las pone en «Vigilar y controlar la ocupación».
            Toca una para abrir su ficha.</p>
          <table className="tabla">
            <thead><tr><th>Inmueble</th><th>Zona</th><th>Amenaza</th><th>Personas</th><th>Riesgo</th></tr></thead>
            <tbody>
              {sinVisita.slice(0, 40).map((n) => (
                <tr key={n.id} className={n.nivel_amenaza === "alta" ? "fila-critica" : ""}>
                  <td><button className="enlace" onClick={() => onAbrir(n.id)}>{n.id}</button>
                    <small className="regla">{n.barrio} · {n.tipo_ocupacion ?? "ocupación sin dato"}</small></td>
                  <td>{n.zona}<small className="regla">{NOMBRE_TIPO[n.tipo]}</small></td>
                  <td>{n.nivel_amenaza}</td>
                  <td className="num">{num(n.personas)}</td>
                  <td><Chip nivel={n.nivel as Nivel} puntaje={n.puntaje} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>Visitas de campo registradas ({num(visitas.length)})</h3>
          {visitas.length === 0 ? (
            <p className="nota">Todavía no hay visitas. Las registra el equipo de campo desde su vista (/campo); al guardar,
              el puntaje se recalcula con lo observado.</p>
          ) : (
            <table className="tabla">
              <thead><tr><th>Fecha</th><th>Inmueble</th><th>Quién</th><th>Observado</th><th>Antes</th></tr></thead>
              <tbody>
                {[...visitas].reverse().map((v) => (
                  <tr key={v.id}>
                    <td>{fechaHora(v.creada_en)}</td>
                    <td><button className="enlace" onClick={() => onAbrir(v.id_inmueble)}>{v.id_inmueble}</button></td>
                    <td>{v.por ?? "—"}</td>
                    <td>{[v.estado_estructural, v.material, v.muro_contencion === null ? null : v.muro_contencion
                      ? "con muro" : "sin muro", ...v.senales].filter(Boolean).join(" · ") || "—"}</td>
                    <td><Chip nivel={v.nivel_antes} puntaje={v.puntaje_antes} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
      {modelo && <Supuestos m={modelo} />}
    </>
  );
}

function Bitacora() {
  const [bitacora, setBitacora] = useState<EntradaBitacora[]>([]);
  const [notifs, setNotifs] = useState<RegistroNotificacion[]>([]);
  const [rol, setRol] = useState("todos");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const fallo = (e: Error) => setError(String(e.message ?? e));
    api.bitacora().then(setBitacora).catch(fallo);
    api.notificaciones().then(setNotifs).catch(fallo);
  }, []);
  const filas = useMemo(() => bitacora.filter((b) => rol === "todos" || b.rol === rol), [bitacora, rol]);
  return (
    <>
      {error && <p className="error-suave">{error}</p>}
      <section className="tarjeta-panel">
        <div className="tc-cab">
          <h3>Bitácora de accesos</h3>
          <label className="filtro-rol">Rol{" "}
            <select value={rol} onChange={(e) => setRol(e.target.value)}>
              <option value="todos">Todos</option><option value="funcionario">Alcaldía</option>
              <option value="campo">Campo</option><option value="publico">Público</option>
            </select>
          </label>
        </div>
        <p className="nota">Las {num(bitacora.length)} entradas más recientes, guardadas en SQLite en el servidor; primero las
          últimas. En campo se anota el nombre de la persona; la alcaldía usa una clave compartida.</p>
        <table className="tabla">
          <thead><tr><th>Fecha</th><th>Rol</th><th>Quién</th><th>Acción</th><th>Recurso</th></tr></thead>
          <tbody>
            {filas.slice(0, 120).map((b) => (
              <tr key={b.id}>
                <td>{fechaHora(b.fecha)}</td><td>{ROLES[b.rol] ?? b.rol}</td><td>{b.persona ?? "—"}</td>
                <td>{ACCIONES[b.accion] ?? b.accion}</td><td>{b.recurso}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="tarjeta-panel">
        <h3>Notificaciones simuladas ({num(notifs.length)})</h3>
        {notifs.length === 0 ? (
          <p className="nota">Todavía no hay. Se simulan desde «Alertas por lluvia» o desde una zona en «Plan por zona».</p>
        ) : (
          <table className="tabla">
            <thead><tr><th>Fecha</th><th>Zona</th><th>Motivo</th><th>Directos</th><th>Sin consentimiento</th></tr></thead>
            <tbody>
              {notifs.map((n) => (
                <tr key={n.id}>
                  <td>{fechaHora(n.fecha)}</td><td>{n.zona}</td><td>{n.motivo}</td>
                  <td className="num">{num(n.directos)}<small className="regla">{n.por_canal}</small></td>
                  <td className="num">{num(n.sin_consentimiento)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

function Privacidad() {
  return (
    <div className="dos-columnas">
      <section className="tarjeta-panel">
        <h3>Qué ve cada rol</h3>
        <table className="tabla">
          <thead><tr><th>Dato</th><th>Consulta pública</th><th>Alcaldía</th><th>Campo</th></tr></thead>
          <tbody>
            {ACCESO.map((a) => <tr key={a.dato}><td>{a.dato}</td><td>{a.publico}</td><td>{a.alcaldia}</td><td>{a.campo}</td></tr>)}
          </tbody>
        </table>
      </section>
      <section className="tarjeta-panel">
        <h3>Medidas aplicadas (Ley 1581 de 2012)</h3>
        <dl className="medidas-privacidad">
          {MEDIDAS.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}
        </dl>
      </section>
    </div>
  );
}

export default function Auditoria({ onAbrir }: { onAbrir: (id: string) => void }) {
  const [seccion, setSeccion] = useState<Seccion>("limpieza");
  return (
    <div className="pagina">
      <div className="pagina-cab">
        <div>
          <h2>Auditoría</h2>
          <p className="nota">Qué se encontró en los datos y qué se hizo con cada problema, quién hizo qué en el sistema y cómo
            se protegen los datos personales. Solo lectura.</p>
        </div>
      </div>
      <div className="segmentos" role="tablist" aria-label="Secciones de la auditoría">
        {([["limpieza", "Limpieza de datos"], ["bitacora", "Bitácora"], ["privacidad", "Privacidad"]] as const).map(([k, t]) => (
          <button key={k} role="tab" aria-selected={seccion === k} className={seccion === k ? "activo" : ""}
            onClick={() => setSeccion(k)}>{t}</button>
        ))}
      </div>
      <div className="auditoria-cuerpo">
        {seccion === "limpieza" && <LimpiezaDatos onAbrir={onAbrir} />}
        {seccion === "bitacora" && <Bitacora />}
        {seccion === "privacidad" && <Privacidad />}
      </div>
    </div>
  );
}
