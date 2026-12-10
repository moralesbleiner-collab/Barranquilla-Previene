/** Vista del equipo de campo (/campo): los planes que la alcaldía envió, el estado de cada acción y las visitas.
 * Pensada para el celular: una columna, botones grandes, fotos desde la cámara. */
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { alExpirarSesion, api, fechaHora, sesion } from "../api";
import FormVisita, { SENALES } from "../componentes/FormVisita";
import {
  Avance, ChipPlanCampo, ChipTarea, FotosTarea, Historial, NOMBRE_ESTADO_TAREA, ORDEN_ESTADOS,
} from "../componentes/SeguimientoCampo";
import { type FotoLista, MAX_FOTOS, prepararFoto } from "../ciudadano/fotos";
import type { EstadoDatos, EstadoTarea, InmuebleCampo, InmuebleVisita, PlanCampo, ResumenCampo, TareaCampo } from "../tipos";
import { Chip } from "../funcionario/comunes";
import "../funcionario/panel.css";
import "./campo.css";
import Asistente from "./Asistente";

const tituloSeccion = (t: string) => t[0] + t.slice(1).toLowerCase();

function Ingreso({ estado, onListo }: { estado: EstadoDatos | null; onListo: (nombre: string) => void }) {
  const [clave, setClave] = useState("");
  const [nombre, setNombre] = useState(() => localStorage.getItem("previene.campo.nombre") ?? "");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const entrar = (e: FormEvent) => {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    api.ingresar(clave, nombre).then((s) => {
      if (s.rol !== "campo") {
        sesion.guardar(s.token);  // para cerrar esa sesión en el servidor
        api.salir().catch(() => undefined).finally(() => sesion.borrar());
        throw new Error("Esa es la clave de la alcaldía. Para la vista de campo usa la clave del equipo de campo.");
      }
      sesion.guardar(s.token);
      localStorage.setItem("previene.campo.nombre", s.nombre);
      onListo(s.nombre);
    }).catch((x) => setError(String(x.message ?? x))).finally(() => setEnviando(false));
  };
  return (
    <div className="ingreso">
      <form className="caja-ingreso" onSubmit={entrar}>
        <h1>Barranquilla <span>Previene</span></h1>
        <p>Equipo de campo: los planes que envió la alcaldía, el avance de cada acción y las visitas a inmuebles.</p>
        <label htmlFor="nombre">Tu nombre o código</label>
        <input id="nombre" autoComplete="name" value={nombre} maxLength={60} onChange={(e) => setNombre(e.target.value)} />
        <label htmlFor="clave">Clave de campo</label>
        <input id="clave" type="password" autoComplete="current-password" value={clave}
          onChange={(e) => setClave(e.target.value)} />
        {estado?.clave_demo && (
          <p className="pista">Demostración: la clave es <code>campo-demo-2026</code>. En producción se define con la
            variable <code>PREVIENE_CLAVE_CAMPO</code>.</p>
        )}
        <p className="nota">Tu nombre queda junto a cada cambio que hagas, para que la alcaldía sepa a quién preguntar.</p>
        {error && <p className="error-suave">{error}</p>}
        <button className="btn-principal" disabled={!clave || nombre.trim().length < 2 || enviando}>
          {enviando ? "Entrando…" : "Entrar"}</button>
        <a className="enlace-publico" href="/">← Volver a la consulta pública</a>
      </form>
    </div>
  );
}

function ListaPlanes({ planes, onAbrir }: { planes: ResumenCampo[]; onAbrir: (zona: string) => void }) {
  if (!planes.length) {
    return <p className="campo-vacio">La alcaldía todavía no ha enviado planes a campo. Cuando envíe el plan de una zona,
      aparecerá aquí.</p>;
  }
  const orden = (r: ResumenCampo) => ({ con_bloqueos: 0, en_ejecucion: 1, por_iniciar: 2, terminado: 3 })[r.estado];
  return (
    <ul className="lista-planes-campo">
      {[...planes].sort((a, b) => orden(a) - orden(b)).map((r) => (
        <li key={r.zona}>
          <button onClick={() => onAbrir(r.zona)}>
            <span className="lpc-cab"><b>{r.zona} · {r.nombre}</b><ChipPlanCampo estado={r.estado} /></span>
            <Avance r={r} />
            <span className="nota">Versión {r.version} · enviado {fechaHora(r.enviado_en)} · último cambio {fechaHora(r.ultimo_cambio)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Una acción del plan: su estado, quién la tocó por última vez y el formulario para actualizarla. */
function Tarea({ t, n, onCambio }: { t: TareaCampo; n: number; onCambio: () => void }) {
  const [abierta, setAbierta] = useState(false);
  const [estado, setEstado] = useState<EstadoTarea>(t.estado);
  const [nota, setNota] = useState("");
  const [fotos, setFotos] = useState<FotoLista[]>([]);
  const [preparando, setPreparando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const fotosVivas = useRef(fotos);
  fotosVivas.current = fotos;
  useEffect(() => () => fotosVivas.current.forEach((f) => URL.revokeObjectURL(f.url)), []);

  const agregar = async (lista: FileList | null) => {
    if (!lista?.length) return;
    setPreparando(true);
    setError(null);
    try {
      const nuevas: FotoLista[] = [];
      for (const a of Array.from(lista).slice(0, MAX_FOTOS - fotos.length)) nuevas.push(await prepararFoto(a));
      setFotos((l) => [...l, ...nuevas].slice(0, MAX_FOTOS));
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setPreparando(false);
    }
  };
  const guardar = () => {
    setEnviando(true);
    setError(null);
    api.cambiarTarea(t.id, { estado, nota, fotos: fotos.map((f) => f.b64) }).then((r) => {
      fotos.forEach((f) => URL.revokeObjectURL(f.url));
      setFotos([]);
      setNota("");
      setAbierta(false);
      setAviso(r.datos_retirados ? "Guardado. Se borraron datos personales de la nota." : null);
      onCambio();
    }).catch((e) => setError(String(e.message ?? e))).finally(() => setEnviando(false));
  };
  const pide = estado === "hecha" ? `Evidencia: ${t.evidencia ?? "una nota o una foto"}.`
    : estado === "bloqueada" ? "Escribe qué la está frenando." : "";

  return (
    <li className={`tarea-campo t-${t.estado}`}>
      <div className="tc-fila">
        <ChipTarea estado={t.estado} />
        <p className="tc-texto"><b className="tc-num">{n}.</b> {t.texto}</p>
      </div>
      {t.responsable && <p className="nota">Responsable sugerido: {t.responsable} · Evidencia: {t.evidencia}</p>}
      {t.nota && <p className="tc-nota">«{t.nota}»</p>}
      {t.fotos > 0 && <FotosTarea id={t.id} n={t.fotos} />}
      <p className="nota">Último cambio: {fechaHora(t.actualizado_en)} · {t.actualizado_por}</p>
      {aviso && <p className="ok">{aviso}</p>}
      {!abierta ? (
        <button className="btn-secundario" onClick={() => { setEstado(t.estado === "pendiente" ? "en_curso" : t.estado); setAbierta(true); }}>
          Actualizar</button>
      ) : (
        <div className="tc-form">
          <div className="tc-estados" role="radiogroup" aria-label="Nuevo estado">
            {ORDEN_ESTADOS.map((e) => (
              <button key={e} role="radio" aria-checked={estado === e} className={`t-${e}${estado === e ? " activo" : ""}`}
                onClick={() => setEstado(e)}>{NOMBRE_ESTADO_TAREA[e]}</button>
            ))}
          </div>
          {pide && <p className="nota">{pide}</p>}
          <label>Nota (sin nombres ni teléfonos de las familias: se borran solos)
            <textarea rows={3} maxLength={600} value={nota} onChange={(e) => setNota(e.target.value)} />
          </label>
          <div className="fotos-reporte">
            {fotos.map((f, i) => (
              <figure key={f.url}>
                <img src={f.url} alt={`Foto ${i + 1}`} />
                <button type="button" aria-label={`Quitar la foto ${i + 1}`}
                  onClick={() => { URL.revokeObjectURL(f.url); setFotos((l) => l.filter((x) => x.url !== f.url)); }}>×</button>
              </figure>
            ))}
            {fotos.length < MAX_FOTOS && (
              <label className={`agregar-foto${preparando ? " ocupado" : ""}`}>
                {preparando ? "Preparando…" : "Agregar foto"}
                <input type="file" accept="image/*" capture="environment" multiple disabled={preparando} className="input-foto"
                  onChange={(e) => { agregar(e.target.files); e.target.value = ""; }} />
              </label>
            )}
          </div>
          {error && <p className="error-suave">{error}</p>}
          <div className="fila-botones">
            <button className="btn-secundario" onClick={() => setAbierta(false)} disabled={enviando}>Cancelar</button>
            <button className="btn-principal" onClick={guardar} disabled={enviando || preparando}>
              {enviando ? "Guardando…" : "Guardar"}</button>
          </div>
        </div>
      )}
    </li>
  );
}

function Inmueble({ i, onCambio }: { i: InmuebleCampo; onCambio: () => void }) {
  const [d, setD] = useState<InmuebleVisita | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cargar = useCallback(() => {
    api.inmuebleCampo(i.id).then(setD).catch((e) => setError(String(e.message ?? e)));
  }, [i.id]);
  return (
    <li className="inmueble-campo">
      <div className="ic-cab">
        <b>{i.id}</b>
        <Chip nivel={i.nivel} puntaje={i.puntaje} />
      </div>
      <p>{i.direccion_aprox ?? "Sin dirección"} · {i.barrio} · {i.personas} personas</p>
      {i.acciones.length > 0 && <p className="nota">Plan: {i.acciones.join(" · ")}</p>}
      <p className="nota">{i.fecha_ultima_visita ? `Última visita: ${i.fecha_ultima_visita}` : "Nunca visitado"}
        {i.construccion_nueva && " · construcción nueva"}</p>
      <div className="fila-botones">
        <a className="btn-secundario" href={`geo:${i.lat},${i.lon}?q=${i.lat},${i.lon}`}>Abrir en mapas</a>
        <button className="btn-principal" onClick={() => { setAbierto(!abierto); if (!d) cargar(); }}>
          {abierto ? "Cerrar" : "Registrar visita"}</button>
      </div>
      {abierto && error && <p className="error-suave">{error}</p>}
      {abierto && d && (
        <>
          <FormVisita d={d} onHecho={() => { cargar(); onCambio(); }} />
          {d.visitas.length > 0 && (
            <ul className="lista-visitas">
              {d.visitas.map((v) => (
                <li key={v.id}>{v.fecha}{v.por ? ` (${v.por})` : ""}: {v.estado_estructural ?? "—"} · {v.material ?? "—"}
                  {v.senales.length > 0 && ` · ${v.senales.map((s) => SENALES[s] ?? s).join(", ")}`}
                  {v.notas && <em> «{v.notas}»</em>}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
}

function DetallePlan({ zona, rev, onVolver }: { zona: string; rev: number; onVolver: () => void }) {
  const [p, setP] = useState<PlanCampo | null>(null);
  const [vista, setVista] = useState<"acciones" | "inmuebles" | "plan">("acciones");
  const [error, setError] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<"todas" | "visitar">("visitar");
  const cargar = useCallback(() => {
    api.planCampo(zona).then(setP).catch((e) => setError(String(e.message ?? e)));
  }, [zona]);
  useEffect(() => { cargar(); }, [cargar, rev]);
  if (error) return <div className="campo-pagina"><button className="btn-claro" onClick={onVolver}>← Planes</button><p className="error-suave">{error}</p></div>;
  if (!p) return <p className="cargando campo-pagina">Cargando el plan…</p>;
  const secciones = [...new Set(p.tareas.map((t) => t.seccion))];
  const objetivo = p.plan.secciones.find((s) => s.titulo === "OBJETIVO");
  const medir = p.plan.secciones.find((s) => s.titulo === "CÓMO SE MIDE");
  const inmuebles = (p.inmuebles ?? []).filter((i) => filtro === "todas" || i.acciones.length > 0 || i.construccion_nueva || !i.fecha_ultima_visita);
  return (
    <div className="campo-pagina">
      <button className="btn-claro volver" onClick={onVolver}>← Planes</button>
      <header className="campo-zona-cab">
        <h2>{p.zona} · {p.plan.nombre_zona}</h2>
        <p>{p.plan.nombre_tipo} · {p.plan.localidad} · {p.plan.barrios.join(", ")}</p>
        <p><ChipPlanCampo estado={p.estado} /> <span className="nota">Opción: {p.plan.nombre_opcion} · versión {p.version}, enviada {fechaHora(p.enviado_en)}</span></p>
        <Avance r={p} />
      </header>
      <div className="segmentos" role="tablist" aria-label="Plan de la zona">
        {([["acciones", `Acciones (${p.total})`], ["inmuebles", `Inmuebles (${(p.inmuebles ?? []).length})`], ["plan", "Plan e historial"]] as const).map(([k, t]) => (
          <button key={k} role="tab" aria-selected={vista === k} className={vista === k ? "activo" : ""} onClick={() => setVista(k)}>{t}</button>
        ))}
      </div>

      {vista === "acciones" && secciones.map((s) => (
        <section key={s} className="seccion-campo">
          <h3>{tituloSeccion(s)}</h3>
          <ul>{p.tareas.filter((t) => t.seccion === s).map((t) => <Tarea key={`${t.id}-${t.actualizado_en}`} t={t} n={p.tareas.indexOf(t) + 1} onCambio={cargar} />)}</ul>
        </section>
      ))}

      {vista === "inmuebles" && (
        <section className="seccion-campo">
          <div className="segmentos" role="tablist" aria-label="Qué inmuebles mostrar">
            <button role="tab" aria-selected={filtro === "visitar"} className={filtro === "visitar" ? "activo" : ""} onClick={() => setFiltro("visitar")}>Para visitar</button>
            <button role="tab" aria-selected={filtro === "todas"} className={filtro === "todas" ? "activo" : ""} onClick={() => setFiltro("todas")}>Todos</button>
          </div>
          <p className="nota">En orden de prioridad. «Para visitar»: con acciones del plan, construcción nueva o sin visita. Sin datos de
            los hogares; solo cuántas personas viven.</p>
          <ul>{inmuebles.map((i) => <Inmueble key={i.id} i={i} onCambio={cargar} />)}</ul>
        </section>
      )}

      {vista === "plan" && (
        <section className="seccion-campo">
          {objetivo && <><h3>Objetivo</h3><ul className="lista-simple">{objetivo.puntos.map((x) => <li key={x.texto}>{x.texto}</li>)}</ul></>}
          {medir && <><h3>Cómo se mide</h3><ul className="lista-simple">{medir.puntos.map((x) => <li key={x.texto}>{x.texto}</li>)}</ul></>}
          {p.plan.guia && p.plan.guia.por_confirmar.length > 0 && (
            <><h3>Qué falta confirmar antes de ejecutar</h3>
              <ul className="lista-simple">{p.plan.guia.por_confirmar.map((t) => <li key={t}>{t}</li>)}</ul></>
          )}
          {p.plan.guia && p.plan.guia.familias.length > 0 && (
            <><h3>Para las familias</h3>
              <ul className="lista-simple">{p.plan.guia.familias.map((t) => <li key={t}>{t}</li>)}</ul></>
          )}
          <h3>Historial</h3>
          <Historial items={p.historial} />
          <p className="nota">Cifras simuladas con los datos del reto.</p>
        </section>
      )}
    </div>
  );
}

export default function Campo() {
  const [estado, setEstado] = useState<EstadoDatos | null>(null);
  const [dentro, setDentro] = useState(() => Boolean(sesion.token()));
  const [nombre, setNombre] = useState(() => localStorage.getItem("previene.campo.nombre") ?? "");
  const [planes, setPlanes] = useState<ResumenCampo[] | null>(null);
  const [zona, setZona] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.estado().then(setEstado).catch(() => undefined);
    alExpirarSesion(() => {
      sesion.borrar();
      setDentro(false);
    });
  }, []);
  const cargar = useCallback(() => {
    setError(null);
    api.planesCampo().then(setPlanes).catch((e) => setError(String(e.message ?? e)));
  }, []);
  useEffect(() => {
    if (dentro && !zona) cargar();
  }, [dentro, zona, cargar]);

  const salir = () => {
    api.salir().catch(() => undefined).finally(() => {
      sesion.borrar();
      setDentro(false);
      setPlanes(null);
      setZona(null);
    });
  };

  if (!dentro) return <Ingreso estado={estado} onListo={(n) => { setNombre(n); setDentro(true); }} />;
  return (
    <div className="app campo">
      <header className="cabecera campo-cab">
        <div className="cab-titulo">
          <h1>Barranquilla <span>Previene</span></h1>
          <p>Campo · {nombre}</p>
        </div>
        <div className="cab-acciones">
          <button className="btn-claro" onClick={salir}>Salir</button>
        </div>
      </header>
      {error && <p className="error">{error}</p>}
      <main className="campo-cuerpo">
        {zona ? <DetallePlan zona={zona} rev={rev} onVolver={() => setZona(null)} /> : (
          <div className="campo-pagina">
            <h2>Planes para ejecutar</h2>
            <p className="nota">Los envía la alcaldía. Marca el estado de cada acción a medida que avanzas: la alcaldía lo ve al
              momento.</p>
            {planes ? <ListaPlanes planes={planes} onAbrir={setZona} /> : <p className="cargando">Cargando planes…</p>}
          </div>
        )}
        <Asistente zona={zona ?? undefined} onCambio={() => { setRev((r) => r + 1); if (!zona) cargar(); }} />
      </main>
    </div>
  );
}
