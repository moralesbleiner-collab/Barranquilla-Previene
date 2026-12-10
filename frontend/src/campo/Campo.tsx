/** Vista del equipo de campo (/campo): los planes que la alcaldía envió, el estado de cada acción y las visitas.
 * Pensada para el celular: una columna, áreas táctiles grandes, fotos desde la cámara. Tema «Ciudad clara»
 * (frontend/public/guia_tema_claro_ciudad_clara.md): una acción principal por pantalla («Lo siguiente»), estados con
 * icono + palabra en cápsulas neutras, sin barras ni bordes de color. Explicaciones detrás de «?». */
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { alExpirarSesion, api, fechaHora, num, sesion } from "../api";
import FormVisita, { SENALES } from "../componentes/FormVisita";
import Info from "../componentes/Info";
import { FotosTarea, Historial, NOMBRE_ESTADO_TAREA, ORDEN_ESTADOS } from "../componentes/SeguimientoCampo";
import { type FotoLista, MAX_FOTOS, prepararFoto } from "../ciudadano/fotos";
import type {
  GeoJSONAmenazas,
  EstadoDatos, EstadoPlanCampo, EstadoTarea, InmuebleCampo, InmuebleVisita, PlanCampo, ResumenCampo, TareaCampo,
} from "../tipos";
import { Chip } from "../funcionario/comunes";
import "../funcionario/panel.css";
import "./campo.css";
import Asistente from "./Asistente";
import { MapaZonaCampo, MapaZonasCampo } from "./MapaCampo";

const tituloSeccion = (t: string) => t[0] + t.slice(1).toLowerCase();
const plural = (n: number, uno: string, varios: string) => `${num(n)} ${n === 1 ? uno : varios}`;
const movimientoReducido = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

const NOMBRE_PLAN: Record<EstadoPlanCampo, string> = {
  por_iniciar: "Por iniciar", en_ejecucion: "En ejecución", con_bloqueos: "Con bloqueos", terminado: "Terminado",
};
/** El estado del plan se dibuja con la misma forma que el de una acción. */
const FORMA_PLAN: Record<EstadoPlanCampo, EstadoTarea> = {
  por_iniciar: "pendiente", en_ejecucion: "en_curso", con_bloqueos: "bloqueada", terminado: "hecha",
};
/** El paso natural de cada estado (el botón grande de cada acción). */
const SIGUIENTE: Record<EstadoTarea, EstadoTarea | null> = {
  pendiente: "en_curso", en_curso: "hecha", bloqueada: "en_curso", hecha: null,
};
const VERBO: Partial<Record<EstadoTarea, string>> = { en_curso: "Marcar en curso", hecha: "Marcar hecha" };

// --- Iconos (SVG, sin emoji) --------------------------------------------------------------------------------------

const SVG = {
  width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2,
  strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true, focusable: false,
};

/** Forma además del color: círculo vacío, a medias, con chulo y octágono de pare. */
function IconoTarea({ estado }: { estado: EstadoTarea }) {
  if (estado === "pendiente") return <svg {...SVG}><circle cx="12" cy="12" r="8.5" /></svg>;
  if (estado === "en_curso") {
    return <svg {...SVG}><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" /></svg>;
  }
  if (estado === "hecha") return <svg {...SVG}><circle cx="12" cy="12" r="8.5" /><path d="M8 12.3l2.8 2.8L16.2 9.5" /></svg>;
  return <svg {...SVG}><path d="M8.3 3h7.4L21 8.3v7.4L15.7 21H8.3L3 15.7V8.3Z" /><path d="M8 12h8" /></svg>;
}

type NombreIcono = "atras" | "adelante" | "salir" | "camara" | "quitar" | "mapa" | "personas" | "calendario" | "casa"
  | "reloj" | "candado" | "alerta" | "recargar" | "usuario" | "lista" | "bandera" | "vacio";
const TRAZOS: Record<NombreIcono, ReactNode> = {
  atras: <path d="M15 5l-7 7 7 7" />,
  adelante: <path d="M9 5l7 7-7 7" />,
  salir: <><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" /><path d="M10 8l-4 4 4 4M6 12h10" /></>,
  camara: <><path d="M4 8h3l2-3h6l2 3h3v11H4Z" /><circle cx="12" cy="13" r="3.5" /></>,
  quitar: <path d="M6 6l12 12M18 6L6 18" />,
  mapa: <><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  personas: <><circle cx="9" cy="8" r="3.2" /><path d="M3 20a6 6 0 0 1 12 0" /><path d="M16 4.6a3.2 3.2 0 0 1 0 6.3M21 20a6 6 0 0 0-3.5-5.4" /></>,
  calendario: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></>,
  casa: <><path d="M4 11l8-7 8 7" /><path d="M6 10v10h12V10" /></>,
  reloj: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  candado: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  alerta: <><path d="M12 3 2.5 20h19L12 3Z" /><path d="M12 10v4M12 17.2h.01" /></>,
  recargar: <><path d="M20 12a8 8 0 1 1-2.3-5.7" /><path d="M20 4v5h-5" /></>,
  usuario: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></>,
  lista: <><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6h.01M4 12h.01M4 18h.01" /></>,
  bandera: <><path d="M5 21V4" /><path d="M5 4h11l-2 4 2 4H5" /></>,
  vacio: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8 12h8" /></>,
};
function Icono({ n }: { n: NombreIcono }) {
  return <svg {...SVG}>{TRAZOS[n]}</svg>;
}

// --- Piezas visuales ----------------------------------------------------------------------------------------------

function Pastilla({ estado, texto }: { estado: EstadoTarea; texto?: string }) {
  return <span className={`cp-pastilla e-${estado}`}><IconoTarea estado={estado} />{texto ?? NOMBRE_ESTADO_TAREA[estado]}</span>;
}
const PastillaPlan = ({ estado }: { estado: EstadoPlanCampo }) =>
  <Pastilla estado={FORMA_PLAN[estado]} texto={NOMBRE_PLAN[estado]} />;

/** Avance: acciones hechas sobre el total, escrito y en una barra azul (sin colores de semáforo).
 * Solo spans: va dentro de botones. */
function BarraAvance({ r }: { r: ResumenCampo }) {
  const pct = r.total ? Math.round((100 * r.conteo.hecha) / r.total) : 0;
  return (
    <span className="cp-avance">
      <span className="cp-avance-texto"><b>{num(r.conteo.hecha)} de {num(r.total)}</b> hechas<span className="cp-pct">{pct} %</span></span>
      <span className="cp-barra" role="progressbar" aria-valuemin={0} aria-valuemax={r.total} aria-valuenow={r.conteo.hecha}
        aria-label={`${r.conteo.hecha} de ${r.total} acciones hechas`}>
        {pct > 0 && <i style={{ width: `${pct}%` }} />}
      </span>
    </span>
  );
}

function Cargando({ texto }: { texto: string }) {
  return <p className="cp-cargando" role="status"><span className="cp-giro" aria-hidden />{texto}</p>;
}

function Vacio({ icono, titulo, detalle }: { icono: NombreIcono; titulo: string; detalle?: string }) {
  return (
    <div className="cp-vacio">
      <span className="cp-vacio-icono"><Icono n={icono} /></span>
      <p className="cp-vacio-titulo">{titulo}</p>
      {detalle && <p className="cp-vacio-detalle">{detalle}</p>}
    </div>
  );
}

function Fallo({ titulo, detalle, onReintentar, children }: {
  titulo: string; detalle: string; onReintentar?: () => void; children?: ReactNode;
}) {
  return (
    <div className="cp-fallo" role="alert">
      <span className="cp-vacio-icono"><Icono n="alerta" /></span>
      <p className="cp-vacio-titulo">{titulo}</p>
      <p className="cp-vacio-detalle">{detalle}</p>
      <div className="cp-botones">
        {children}
        {onReintentar && <button type="button" className="cp-accion-principal" onClick={onReintentar}><Icono n="recargar" />Reintentar</button>}
      </div>
    </div>
  );
}

// --- Ingreso ------------------------------------------------------------------------------------------------------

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
        throw new Error("Esa clave es de la alcaldía. Usa la clave del equipo de campo.");
      }
      sesion.guardar(s.token);
      localStorage.setItem("previene.campo.nombre", s.nombre);
      onListo(s.nombre);
    }).catch((x) => setError(String(x.message ?? x))).finally(() => setEnviando(false));
  };
  return (
    <div className="ingreso campo-ingreso">
      <form className="caja-ingreso" onSubmit={entrar}>
        <h1>Barranquilla <span>Previene</span></h1>
        <p className="ci-sub"><Icono n="bandera" />Equipo de campo
          <Info etiqueta="¿Qué hay aquí?">Los planes que envió la alcaldía, el avance de cada acción y las visitas a
            inmuebles.</Info>
        </p>
        <div className="ci-rotulo">
          <label htmlFor="nombre">Tu nombre o código</label>
          <Info etiqueta="¿Para qué mi nombre?">Tu nombre queda junto a cada cambio que hagas, para que la alcaldía sepa a
            quién preguntar.</Info>
        </div>
        <input id="nombre" autoComplete="name" value={nombre} maxLength={60} onChange={(e) => setNombre(e.target.value)} />
        <div className="ci-rotulo"><label htmlFor="clave">Clave de campo</label></div>
        <input id="clave" type="password" autoComplete="current-password" value={clave}
          onChange={(e) => setClave(e.target.value)} />
        {estado?.clave_demo && (
          <p className="pista">Clave de demostración: <code>campo-demo-2026</code>
            <Info etiqueta="¿Y en producción?">En producción la clave se define con la variable{" "}
              <code>PREVIENE_CLAVE_CAMPO</code>.</Info>
          </p>
        )}
        {error && <p className="error-suave" role="alert">{error}</p>}
        <button className="btn-principal" disabled={!clave || nombre.trim().length < 2 || enviando}>
          {enviando ? "Entrando…" : "Entrar"}</button>
        <a className="enlace-publico" href="/">← Volver a la consulta pública</a>
      </form>
    </div>
  );
}

// --- Lista de planes ----------------------------------------------------------------------------------------------

/** Una frase en lugar de tres cifras: cuánto queda por hacer y, si hay, cuántas acciones están bloqueadas. */
function ResumenPlanes({ planes }: { planes: ResumenCampo[] }) {
  const suma = (f: (r: ResumenCampo) => number) => planes.reduce((a, r) => a + f(r), 0);
  const porHacer = suma((r) => r.conteo.pendiente + r.conteo.en_curso);
  const bloqueadas = suma((r) => r.conteo.bloqueada);
  return (
    <p className="cp-resumen">
      <span><Icono n="lista" />{plural(porHacer, "acción por hacer", "acciones por hacer")} en {plural(planes.length, "plan", "planes")}</span>
      {bloqueadas > 0 && <span><IconoTarea estado="bloqueada" />{plural(bloqueadas, "bloqueada", "bloqueadas")}</span>}
    </p>
  );
}

function ListaPlanes({ planes, amenazas, onAbrir }: {
  planes: ResumenCampo[]; amenazas: GeoJSONAmenazas | null; onAbrir: (zona: string) => void;
}) {
  if (!planes.length) {
    return <Vacio icono="vacio" titulo="Aún no hay planes" detalle="Aparecen aquí cuando la alcaldía los envíe." />;
  }
  const orden = (r: ResumenCampo) => ({ con_bloqueos: 0, en_ejecucion: 1, por_iniciar: 2, terminado: 3 })[r.estado];
  return (
    <>
      <ResumenPlanes planes={planes} />
      <div className="cp-tablero">
      <div className="cp-col-mapa"><MapaZonasCampo amenazas={amenazas} planes={planes} onAbrir={onAbrir} /></div>
      <ul className="lista-planes-campo cp-col-lista">
        {[...planes].sort((a, b) => orden(a) - orden(b)).map((r) => (
          <li key={r.zona}>
            <button type="button" onClick={() => onAbrir(r.zona)}
              title={`Último cambio: ${fechaHora(r.ultimo_cambio)} · versión ${r.version}`}>
              <span className="lpc-cab">
                <span className="lpc-nombre">{r.nombre}</span>
                <span className="lpc-abrir"><span className="solo-lectores">Abrir</span><Icono n="adelante" /></span>
              </span>
              <span className="lpc-sub"><PastillaPlan estado={r.estado} /><span className="lpc-zona">{r.zona}</span></span>
              <BarraAvance r={r} />
            </button>
          </li>
        ))}
      </ul>
      </div>
    </>
  );
}

// --- Detalle del plan ---------------------------------------------------------------------------------------------

type Pedido = { id: number; estado: EstadoTarea };

/** Lo primero que se ve al abrir un plan: la acción que toca ahora y el botón para avanzarla. */
function Siguiente({ p, onIr }: { p: PlanCampo; onIr: (t: TareaCampo, estado: EstadoTarea) => void }) {
  const t = p.tareas.find((x) => x.estado === "en_curso") ?? p.tareas.find((x) => x.estado === "pendiente");
  const bloq = p.tareas.filter((x) => x.estado === "bloqueada");
  if (!p.tareas.length) return null;
  if (!t && !bloq.length) {
    return (
      <section className="cp-siguiente e-hecha" aria-label="Lo siguiente">
        <p className="cp-rotulo">Lo siguiente</p>
        <p className="cp-sig-titulo"><IconoTarea estado="hecha" />Todo hecho</p>
        <p className="cp-sig-detalle">{plural(p.total, "acción hecha", "acciones hechas")}.</p>
      </section>
    );
  }
  const cual = t ?? bloq[0];
  const meta = SIGUIENTE[cual.estado] ?? "en_curso";
  return (
    <section className={`cp-siguiente e-${cual.estado}`} aria-label="Lo siguiente">
      <div className="cp-sig-fila">
        <p className="cp-rotulo">{t ? "Lo siguiente" : "Solo quedan bloqueadas"} · Acción {p.tareas.indexOf(cual) + 1}</p>
        <Pastilla estado={cual.estado} />
      </div>
      <p className="cp-sig-texto">{cual.texto}</p>
      <button type="button" className={`cp-accion-principal a-${meta}`} onClick={() => onIr(cual, meta)}>
        <IconoTarea estado={meta} />{VERBO[meta]}</button>
      {t && bloq.length > 0 && (
        <p className="cp-sig-aviso"><IconoTarea estado="bloqueada" />{plural(bloq.length, "acción bloqueada", "acciones bloqueadas")}</p>
      )}
    </section>
  );
}

/** Una acción del plan: su estado, quién la tocó por última vez y el formulario para actualizarla. */
function Tarea({ t, n, pedido, onPedidoVisto, onCambio }: {
  t: TareaCampo; n: number; pedido: Pedido | null; onPedidoVisto: () => void; onCambio: () => void;
}) {
  const [abierta, setAbierta] = useState(false);
  const [estado, setEstado] = useState<EstadoTarea>(t.estado);
  const [nota, setNota] = useState("");
  const [fotos, setFotos] = useState<FotoLista[]>([]);
  const [preparando, setPreparando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const caja = useRef<HTMLLIElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const fotosVivas = useRef(fotos);
  fotosVivas.current = fotos;
  useEffect(() => () => fotosVivas.current.forEach((f) => URL.revokeObjectURL(f.url)), []);

  // El botón grande de «Lo siguiente» abre aquí el formulario con el estado ya elegido.
  useEffect(() => {
    if (!pedido) return;
    setEstado(pedido.estado);
    setAbierta(true);
    onPedidoVisto();
    requestAnimationFrame(() => {
      caja.current?.scrollIntoView({ behavior: movimientoReducido() ? "auto" : "smooth", block: "start" });
      form.current?.focus({ preventScroll: true });
    });
  }, [pedido, onPedidoVisto]);

  const abrir = (e: EstadoTarea) => {
    setEstado(e);
    setAbierta(true);
    requestAnimationFrame(() => form.current?.focus({ preventScroll: true }));
  };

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
  const paso = SIGUIENTE[t.estado];
  const idNota = `nota-${t.id}`;

  return (
    <li ref={caja} className={`tarea-campo t-${t.estado}`}>
      <div className="tc-fila">
        <span className="cp-num">Acción {n}</span>
        <Pastilla estado={t.estado} />
      </div>
      <p className="tc-texto">{t.texto}</p>
      {(t.responsable || t.evidencia) && (
        <dl className="cp-datos">
          {t.responsable && <div><dt><Icono n="usuario" />Responsable sugerido</dt><dd>{t.responsable}</dd></div>}
          {t.evidencia && <div><dt><Icono n="camara" />Evidencia</dt><dd>{t.evidencia}</dd></div>}
        </dl>
      )}
      {t.nota && <p className="tc-nota">«{t.nota}»</p>}
      {t.fotos > 0 && <FotosTarea id={t.id} n={t.fotos} />}
      <p className="cp-quien"><Icono n="reloj" />{fechaHora(t.actualizado_en)} · {t.actualizado_por}</p>
      {aviso && <p className="ok" role="status">{aviso}</p>}
      {!abierta ? (
        // Dentro de la lista solo botones de texto: la acción principal de la pantalla es «Lo siguiente».
        <div className="cp-botones cp-botones-texto">
          {paso && (
            <button type="button" className={`cp-accion-texto a-${paso}`} onClick={() => abrir(paso)}>
              <IconoTarea estado={paso} />{VERBO[paso]}</button>
          )}
          <button type="button" className="cp-accion-texto"
            onClick={() => abrir(t.estado === "pendiente" ? "en_curso" : t.estado)}>
            {paso ? "Otro estado o nota" : "Actualizar"}</button>
        </div>
      ) : (
        <div className="tc-form" ref={form} tabIndex={-1} role="group" aria-label={`Actualizar la acción ${n}`}>
          <p className="cp-rotulo" id={`estado-${t.id}`}>Nuevo estado</p>
          <div className="tc-estados" role="radiogroup" aria-labelledby={`estado-${t.id}`}>
            {ORDEN_ESTADOS.map((e) => (
              <button key={e} type="button" role="radio" aria-checked={estado === e}
                className={`e-${e}${estado === e ? " activo" : ""}`} onClick={() => setEstado(e)}>
                <IconoTarea estado={e} />{NOMBRE_ESTADO_TAREA[e]}</button>
            ))}
          </div>
          {pide && <p className="cp-pide"><Icono n="alerta" />{pide}</p>}
          <label className="cp-campo" htmlFor={idNota}>Nota</label>
          <textarea id={idNota} rows={3} maxLength={600} value={nota} aria-describedby={`${idNota}-priv`}
            onChange={(e) => setNota(e.target.value)} />
          <p className="cp-privacidad" id={`${idNota}-priv`}><Icono n="candado" />Sin nombres ni teléfonos de las familias:
            se borran solos.</p>
          <p className="cp-campo">Fotos <span className="cp-cuenta">{fotos.length} de {MAX_FOTOS}</span></p>
          <div className="fotos-reporte">
            {fotos.map((f, i) => (
              <figure key={f.url}>
                <img src={f.url} alt={`Foto ${i + 1}`} />
                <button type="button" aria-label={`Quitar la foto ${i + 1}`}
                  onClick={() => { URL.revokeObjectURL(f.url); setFotos((l) => l.filter((x) => x.url !== f.url)); }}>
                  <Icono n="quitar" /></button>
              </figure>
            ))}
            {fotos.length < MAX_FOTOS && (
              <label className={`agregar-foto${preparando ? " ocupado" : ""}`}>
                <Icono n="camara" />{preparando ? "Preparando…" : "Agregar foto"}
                <input type="file" accept="image/*" capture="environment" multiple disabled={preparando} className="input-foto"
                  onChange={(e) => { agregar(e.target.files); e.target.value = ""; }} />
              </label>
            )}
          </div>
          {error && <p className="error-suave" role="alert">{error}</p>}
          <div className="cp-botones cp-botones-fila">
            <button type="button" className="cp-accion-texto" onClick={() => setAbierta(false)} disabled={enviando}>Cancelar</button>
            <button type="button" className={`cp-accion-principal a-${estado}`} onClick={guardar} disabled={enviando || preparando}>
              {enviando ? "Guardando…" : `Guardar · ${NOMBRE_ESTADO_TAREA[estado]}`}</button>
          </div>
        </div>
      )}
    </li>
  );
}

function Inmueble({ i, onCambio, onVerMapa }: { i: InmuebleCampo; onCambio: () => void; onVerMapa: () => void }) {
  const [d, setD] = useState<InmuebleVisita | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cargar = useCallback(() => {
    api.inmuebleCampo(i.id).then(setD).catch((e) => setError(String(e.message ?? e)));
  }, [i.id]);
  return (
    <li className="inmueble-campo" data-inmueble={i.id}>
      <div className="ic-cab">
        <b>{i.id}</b>
        <Chip nivel={i.nivel} puntaje={i.puntaje} />
      </div>
      <p className="ic-dir"><Icono n="mapa" />{i.direccion_aprox ?? "Sin dirección"} · {i.barrio}</p>
      <ul className="ic-hechos">
        <li><Icono n="personas" /><b>{num(i.personas)}</b> {i.personas === 1 ? "persona" : "personas"}</li>
        <li className={i.fecha_ultima_visita ? "" : "ic-aviso"}><Icono n="calendario" />
          {i.fecha_ultima_visita ? `Última visita: ${i.fecha_ultima_visita}` : "Nunca visitado"}</li>
        {i.construccion_nueva && <li className="ic-aviso"><Icono n="casa" />Construcción nueva</li>}
      </ul>
      {i.acciones.length > 0 && <p className="ic-acciones"><Icono n="lista" />Plan: {i.acciones.join(" · ")}</p>}
      <div className="cp-botones cp-botones-texto">
        <button type="button" className="cp-accion-texto" aria-expanded={abierto}
          onClick={() => { setAbierto(!abierto); if (!d) cargar(); }}>
          {abierto ? "Cerrar" : "Registrar visita"}</button>
        {/* Abre el mapa de la zona dentro de la app, centrado en este inmueble. */}
        <button type="button" className="cp-accion-texto" onClick={onVerMapa}><Icono n="mapa" />Ver en el mapa</button>
      </div>
      {abierto && error && <p className="error-suave" role="alert">{error}</p>}
      {abierto && !d && !error && <Cargando texto="Cargando el inmueble…" />}
      {abierto && d && (
        <>
          <FormVisita d={d} onHecho={() => { cargar(); onCambio(); }} />
          {d.visitas.length > 0 && (
            <>
              <p className="cp-rotulo">Visitas anteriores</p>
              <ul className="lista-visitas">
                {d.visitas.map((v) => (
                  <li key={v.id}>{v.fecha}{v.por ? ` (${v.por})` : ""}: {v.estado_estructural ?? "—"} · {v.material ?? "—"}
                    {v.senales.length > 0 && ` · ${v.senales.map((s) => SENALES[s] ?? s).join(", ")}`}
                    {v.notas && <em> «{v.notas}»</em>}</li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </li>
  );
}

/** Un bloque del plan: etiqueta de sección y la lista en una tarjeta. El aviso se marca con icono, no con color. */
function Lista({ titulo, puntos, tono }: { titulo: string; puntos: string[]; tono?: "aviso" }) {
  return (
    <div className={`cp-bloque${tono ? ` cp-bloque-${tono}` : ""}`}>
      <h3>{tono && <Icono n="alerta" />}{titulo}</h3>
      <ul className="lista-simple">{puntos.map((x) => <li key={x}>{x}</li>)}</ul>
    </div>
  );
}

function DetallePlan({ zona, rev, amenazas, onVolver }: {
  zona: string; rev: number; amenazas: GeoJSONAmenazas | null; onVolver: () => void;
}) {
  const [p, setP] = useState<PlanCampo | null>(null);
  const [vista, setVista] = useState<"acciones" | "mapa" | "inmuebles" | "plan">("acciones");
  const [error, setError] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<"todas" | "visitar">("visitar");
  const [pedido, setPedido] = useState<Pedido | null>(null);
  // Inmueble resaltado en el mapa y, al volver, el que se debe mostrar en la lista.
  const [foco, setFoco] = useState<string | null>(null);
  const [volverA, setVolverA] = useState<string | null>(null);
  useEffect(() => {
    if (vista !== "inmuebles" || !volverA) return;
    document.querySelector(`[data-inmueble="${volverA}"]`)?.scrollIntoView({ block: "center" });
    setVolverA(null);
  }, [vista, volverA]);
  const cargar = useCallback(() => {
    api.planCampo(zona).then(setP).catch((e) => setError(String(e.message ?? e)));
  }, [zona]);
  useEffect(() => { cargar(); }, [cargar, rev]);
  const pedidoVisto = useCallback(() => setPedido(null), []);
  // Título de vista de la guía: flecha de volver (44 px) + título 20 px/700, sin barra ni fondo.
  const volver = (
    <button type="button" className="cp-volver" onClick={onVolver} aria-label="Volver a mis planes"><Icono n="atras" /></button>
  );
  if (error) {
    return (
      <div className="campo-pagina">
        <div className="cp-vista-cab">{volver}<h2>Plan {zona}</h2></div>
        <Fallo titulo="No se pudo abrir el plan" detalle={error} onReintentar={() => { setError(null); cargar(); }} />
      </div>
    );
  }
  if (!p) {
    return (
      <div className="campo-pagina">
        <div className="cp-vista-cab">{volver}<h2>Plan {zona}</h2></div>
        <Cargando texto="Cargando el plan…" />
      </div>
    );
  }
  const secciones = [...new Set(p.tareas.map((t) => t.seccion))];
  const objetivo = p.plan.secciones.find((s) => s.titulo === "OBJETIVO");
  const medir = p.plan.secciones.find((s) => s.titulo === "CÓMO SE MIDE");
  const todos = p.inmuebles ?? [];
  const paraVisitar = todos.filter((i) => i.acciones.length > 0 || i.construccion_nueva || !i.fecha_ultima_visita);
  const inmuebles = filtro === "todas" ? todos : paraVisitar;
  const barrios = p.plan.barrios;
  const ir = (t: TareaCampo, estado: EstadoTarea) => {
    setVista("acciones");
    setPedido({ id: t.id, estado });
  };
  const pestanas = [
    ["acciones", "Acciones", num(p.total)], ["mapa", "Mapa", null], ["inmuebles", "Inmuebles", num(todos.length)], ["plan", "Plan", null],
  ] as const;
  return (
    <div className="campo-pagina cp-ancha">
      <div className="cp-detalle">
      <div className="cp-det-lado">
      <header className="campo-zona-cab">
        <div className="cp-vista-cab">{volver}<h2>{p.plan.nombre_zona}</h2></div>
        <p className="czc-donde"><Icono n="mapa" />{p.zona} · {p.plan.nombre_tipo} · {p.plan.localidad}
          {barrios.length > 0 && barrios.length <= 2 && ` · ${barrios.join(", ")}`}
          {barrios.length > 2 && <> · {barrios.length} barrios<Info etiqueta="¿Qué barrios?">{barrios.join(", ")}.</Info></>}
        </p>
      </header>

      {/* Un solo bloque: cómo va el plan y lo que toca ahora (la acción principal de la pantalla). */}
      <section className="cp-estado-plan" aria-label="Cómo va el plan">
        <div className="czc-estado"><PastillaPlan estado={p.estado} /></div>
        <BarraAvance r={p} />
        <Siguiente p={p} onIr={ir} />
      </section>
      </div>

      <div className="cp-det-cuerpo">
      <div className="segmentos cp-pestanas" role="tablist" aria-label="Plan de la zona">
        {pestanas.map(([k, t, c]) => (
          <button key={k} type="button" role="tab" aria-selected={vista === k} className={vista === k ? "activo" : ""}
            onClick={() => { setVista(k); setFoco(null); }}>{t}{c !== null && <span className="cp-insignia">{c}</span>}</button>
        ))}
      </div>

      {vista === "acciones" && !p.tareas.length && <Vacio icono="lista" titulo="Este plan no tiene acciones" />}
      {vista === "acciones" && secciones.map((s) => {
        const de = p.tareas.filter((t) => t.seccion === s);
        return (
          <section key={s} className="seccion-campo">
            <h3>{tituloSeccion(s)}<span className="cp-sec-cuenta">{de.filter((t) => t.estado === "hecha").length} de {de.length} hechas</span></h3>
            <ul>{de.map((t) => (
              <Tarea key={`${t.id}-${t.actualizado_en}`} t={t} n={p.tareas.indexOf(t) + 1}
                pedido={pedido?.id === t.id ? pedido : null} onPedidoVisto={pedidoVisto} onCambio={cargar} />
            ))}</ul>
          </section>
        );
      })}

      {vista === "mapa" && <MapaZonaCampo amenazas={amenazas} zona={p.zona} inmuebles={todos} foco={foco} onFoco={setFoco}
        onVolver={foco ? () => { setVolverA(foco); setFoco(null); setVista("inmuebles"); } : undefined} />}

      {vista === "inmuebles" && (
        <section className="seccion-campo">
          <div className="segmentos cp-filtro" role="tablist" aria-label="Qué inmuebles mostrar">
            <button type="button" role="tab" aria-selected={filtro === "visitar"} className={filtro === "visitar" ? "activo" : ""}
              onClick={() => setFiltro("visitar")}>Para visitar<span className="cp-insignia">{num(paraVisitar.length)}</span></button>
            <button type="button" role="tab" aria-selected={filtro === "todas"} className={filtro === "todas" ? "activo" : ""}
              onClick={() => setFiltro("todas")}>Todos<span className="cp-insignia">{num(todos.length)}</span></button>
          </div>
          <p className="cp-guia">En orden de prioridad.
            <Info etiqueta="¿Qué inmuebles salen?">«Para visitar»: con acciones del plan, construcción nueva o sin visita. Sin
              datos de los hogares; solo cuántas personas viven.</Info>
          </p>
          {inmuebles.length ? <ul>{inmuebles.map((i) => <Inmueble key={i.id} i={i} onCambio={cargar} onVerMapa={() => { setFoco(i.id); setVista("mapa"); }} />)}</ul>
            : <Vacio icono="casa" titulo={filtro === "visitar" ? "Nada pendiente por visitar" : "Sin inmuebles en este plan"} />}
        </section>
      )}

      {vista === "plan" && (
        <section className="seccion-campo">
          <dl className="cp-envio">
            <div><dt>Opción</dt><dd>{p.plan.nombre_opcion}</dd></div>
            <div><dt>Versión</dt><dd>{p.version}</dd></div>
            <div><dt>Enviada</dt><dd>{fechaHora(p.enviado_en)}</dd></div>
          </dl>
          {objetivo && <Lista titulo="Objetivo" puntos={objetivo.puntos.map((x) => x.texto)} />}
          {medir && <Lista titulo="Cómo se mide" puntos={medir.puntos.map((x) => x.texto)} />}
          {p.plan.guia && p.plan.guia.por_confirmar.length > 0 && (
            <Lista titulo="Falta confirmar antes de ejecutar" puntos={p.plan.guia.por_confirmar} tono="aviso" />
          )}
          {p.plan.guia && p.plan.guia.familias.length > 0 && <Lista titulo="Para las familias" puntos={p.plan.guia.familias} />}
          <div className="cp-bloque">
            <h3>Historial</h3>
            <Historial items={p.historial} />
          </div>
          <p className="nota cp-simulacion">Simulación: cifras con los datos del reto.</p>
        </section>
      )}
      </div>
      </div>
    </div>
  );
}

// --- Vista ----------------------------------------------------------------------------------------------------------

export default function Campo() {
  // Zonas de amenaza (público): para los mapas de campo.
  const [amenazas, setAmenazas] = useState<GeoJSONAmenazas | null>(null);
  useEffect(() => { api.amenazas().then(setAmenazas).catch(() => undefined); }, []);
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
          <p><Icono n="usuario" />Campo · {nombre}</p>
        </div>
        <div className="cab-acciones">
          <button type="button" className="btn-claro cp-salir" onClick={salir}><Icono n="salir" />Salir</button>
        </div>
      </header>
      <main className="campo-cuerpo">
        {zona ? <DetallePlan zona={zona} rev={rev} amenazas={amenazas} onVolver={() => setZona(null)} /> : (
          <div className="campo-pagina cp-ancha">
            <h2>Mis planes
              <Info etiqueta="¿De dónde salen?">Los envía la alcaldía. Marca el estado de cada acción a medida que avanzas:
                la alcaldía lo ve al momento.</Info>
            </h2>
            {error && <Fallo titulo="No se pudieron cargar los planes" detalle={error} onReintentar={cargar} />}
            {planes ? <ListaPlanes planes={planes} amenazas={amenazas} onAbrir={setZona} /> : !error && <Cargando texto="Cargando planes…" />}
          </div>
        )}
        <Asistente zona={zona ?? undefined} onCambio={() => { setRev((r) => r + 1); if (!zona) cargar(); }} />
      </main>
    </div>
  );
}
