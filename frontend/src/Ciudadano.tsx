/** Vista ciudadana (/): avisos preventivos por arroyos para mis lugares, al estilo de una app del tiempo. */
import { useEffect, useMemo, useRef, useState } from "react";
import "./ciudadano/clima.css";
import "./ciudadano/cz-ciudadano.css";
import { api, fechaHora } from "./api";
import { EstadoQVAC } from "./componentes/Narrador";
import Info from "./componentes/Info";
import { HojaReportar, MiRiesgo, Preguntas, useGotasPropias, type Punto } from "./ciudadano/Comunidad";
import { Bienvenida, horaMin, Icono, PantallaAviso, SelectorLugares } from "./ciudadano/Inicio";
import { MAX_LUGARES, notificacionesPosibles, notificar, pushPosible, registrarServiceWorker, useAvisos, useLugares, usePush } from "./ciudadano/lugares";
import MapaLugares from "./ciudadano/MapaLugares";
import RutaSegura, { BarraRutaSegura, type DibujoRuta, type RutaInicial } from "./ciudadano/RutaSegura";
import { CATEGORIA_AYUDA } from "./componentes/PuntosAyuda";
import { type AlertaConLugares, BannerAlerta, Campana, PanelAlertas, useAlertasCiudadanas } from "./ciudadano/AlertasCiudadanas";
import type { PuntoAyuda } from "./api_ayuda";
import { cercania, RADIO_REPORTE_M, useGps, type Cercania } from "./ciudadano/gps";
import { BotonCerrar, useDeslizarParaCerrar, useEscape } from "./componentes/cierre";
import Desplegable from "./componentes/Desplegable";
import type {
  Consulta, EscenarioInfo, EstadoDatos, GeoJSONAmenazas, GeoJSONArroyos, PreguntaFrecuente, Sector,
} from "./tipos";

type Pestana = "inicio" | "mapa" | "reportar";
type HojaInfo = "lugares" | "avisos" | "preguntas" | "fuentes";
type ModoMapa = "ver" | "agregar" | "reportar";
const SUGERENCIAS = ["Mi casa", "Mi trabajo", "Colegio", "Casa de mis padres"];

function miUbicacion(): Promise<Punto> {
  return new Promise((ok, falla) => {
    if (!navigator.geolocation) return falla(new Error("Este navegador no permite usar tu ubicación."));
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => falla(new Error("No se pudo obtener tu ubicación. Elige en el mapa o una zona.")),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  });
}

/** Línea bajo «Reportar aquí»: por qué no se puede reportar y el atajo para mover el pin a la ubicación real. */
function AvisoCercania({ c, onMover, onReintentar, id, tarjeta = false }: {
  c: Cercania; onMover: (() => void) | null; onReintentar: () => void; id?: string; tarjeta?: boolean;
}) {
  if (c.permitido || !c.motivo) return null;
  const sinGps = c.distancia === null && !c.motivo.startsWith("Verificando");
  return (
    <p className={`aviso-cercania${tarjeta ? " tarjeta" : ""}`} id={id} role="status">
      <span>{c.motivo}{c.distancia === null ? "" : "."}</span>
      {c.distancia !== null && onMover && <button type="button" onClick={onMover}>Mover pin a mi ubicación</button>}
      {sinGps && <button type="button" onClick={onReintentar}>Reintentar</button>}
    </p>
  );
}

function Hoja({ titulo, onCerrar, children }: { titulo: string; onCerrar: () => void; children: React.ReactNode }) {
  useEscape(true, onCerrar);
  const deslizar = useDeslizarParaCerrar(onCerrar);
  return (
    <div className="hoja-fondo" onClick={onCerrar}>
      <div className="hoja-modal" role="dialog" aria-label={titulo} onClick={(e) => e.stopPropagation()} {...deslizar}>
        <div className="hoja-cab"><h2>{titulo}</h2><BotonCerrar onClick={onCerrar} /></div>
        {children}
      </div>
    </div>
  );
}

function AgregarLugar({ punto, sectores, onGuardar, onElegirEnMapa, onCerrar }: {
  punto: Punto | null;
  sectores: Sector[];
  onGuardar: (nombre: string, p: Punto) => void;
  onElegirEnMapa: () => void;
  onCerrar: () => void;
}) {
  const [nombre, setNombre] = useState("");
  const [p, setP] = useState<Punto | null>(punto);
  const [origen, setOrigen] = useState(punto ? "Punto elegido en el mapa" : "");
  const [error, setError] = useState<string | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [zonaElegida, setZonaElegida] = useState("");
  return (
    <Hoja titulo="Agregar un lugar" onCerrar={onCerrar}>
      <label className="campo"><span className="cz-paso-campo"><b aria-hidden>1</b>¿Qué lugar es?</span>
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={40} placeholder="Mi casa" />
      </label>
      <div className="sugerencias">
        {SUGERENCIAS.map((s) => <button key={s} className={`chip${nombre === s ? " activo" : ""}`} aria-pressed={nombre === s}
          onClick={() => setNombre(s)}>{s}</button>)}
      </div>
      <div className="campo"><span className="cz-paso-campo"><b aria-hidden>2</b>¿Dónde queda?</span>
        <div className="opciones-ubicacion">
          <button className="btn-secundario cz-con-icono" disabled={buscando} onClick={() => {
            setBuscando(true);
            setError(null);
            miUbicacion().then((x) => {
              setP(x);
              setOrigen("Tu ubicación actual");
            }).catch((e) => setError(e.message)).finally(() => setBuscando(false));
          }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <circle cx="12" cy="12" r="3.5" /><circle cx="12" cy="12" r="8" /><path d="M12 1.5V4M12 20v2.5M1.5 12H4M20 12h2.5" /></svg>
            {buscando ? "Buscando…" : "Usar mi ubicación"}</button>
          <button className="btn-secundario cz-con-icono" onClick={onElegirEnMapa}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z" /><path d="M9 4v13.5M15 6.5V20" /></svg>
            Elegir en el mapa</button>
          <Desplegable value={zonaElegida} placeholder="…o elige una zona de riesgo" ariaLabel="Elegir zona"
            onChange={(v) => {
              const s = sectores.find((x) => x.id === v);
              if (s) {
                setZonaElegida(v);
                setP({ lat: s.lat, lon: s.lon });
                setOrigen(`Centro de la zona ${s.nombre}`);
              }
            }}
            options={sectores.map((s) => ({ value: s.id, label: s.nombre }))} />
        </div>
      </div>
      {origen && <p className="nota cz-listo" role="status">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m5 12.5 4.5 4.5L19 7.5" /></svg>{origen}</p>}
      {error && <p className="nota error-suave" role="alert">{error}</p>}
      <p className="nota">Se guarda solo en este celular.
        <Info etiqueta="¿Y mi ubicación exacta?">
          Para revisar la lluvia, el servidor usa una cuadrícula de unos 2 km: tu ubicación exacta no sale hacia el servicio del pronóstico.
        </Info>
      </p>
      <button className="btn-principal ancho" disabled={!p || !nombre.trim()} onClick={() => p && onGuardar(nombre.trim(), p)}>
        Guardar lugar
      </button>
    </Hoja>
  );
}

function SeccionNotificaciones({ push }: { push: ReturnType<typeof usePush> }) {
  const posible = notificacionesPosibles();
  const [permiso, setPermiso] = useState(posible ? Notification.permission : "denied");
  const [prueba, setPrueba] = useState<string | null>(null);
  if (!posible) {
    return (
      <p className="nota">Aquí no se pueden activar notificaciones. Los avisos se ven dentro de la app.
        <Info etiqueta="¿Por qué?">Las notificaciones necesitan una conexión segura (HTTPS) o localhost.</Info>
      </p>
    );
  }
  return (
    <>
      <p className={`cz-interruptor ${permiso === "granted" ? "on" : "off"}`}>
        <span className="cz-int-punto" aria-hidden />
        {permiso === "granted" ? "Activadas: te avisamos si un lugar sube de nivel."
          : permiso === "denied" ? "Bloqueadas. Actívalas en la configuración del sitio."
            : "Desactivadas."}
        {permiso === "granted" && <Info etiqueta="¿Cuándo llegan?">Mientras la app esté abierta o en segundo plano.</Info>}
      </p>
      <div className="fila-botones">
        {permiso !== "granted" && permiso !== "denied" && (
          <button className="btn-principal" onClick={() => Notification.requestPermission().then(setPermiso)}>Activar notificaciones</button>
        )}
        {permiso === "granted" && (
          <button className="btn-secundario" onClick={() => notificar("Barranquilla Previene · prueba",
            "Así se verá un aviso. Esta es solo una prueba.", "prueba").then((ok) => setPrueba(ok ? "Enviada." : "No se pudo mostrar."))}>
            Probar notificación
          </button>
        )}
      </div>
      {prueba && <p className="nota">{prueba}</p>}
      <h3 className="sub-hoja">Con la app cerrada</h3>
      {!pushPosible() ? (
        <p className="nota">Este navegador no avisa con la app cerrada.
          <Info etiqueta="¿Cómo lo activo?">En iPhone, primero agrega la app a la pantalla de inicio.</Info>
        </p>
      ) : (
        <>
          <p className={`cz-interruptor ${push.activo ? "on" : "off"}`}>
            <span className="cz-int-punto" aria-hidden />
            {push.activo ? "Activadas: te avisamos si un lugar pasa a naranja o rojo."
              : "Te avisamos si un lugar pasa a naranja o rojo."}
          </p>
          <p className="nota">Tus lugares exactos siguen solo en este celular.
            <Info etiqueta="¿Qué se guarda?">
              No pedimos teléfono ni correo: el servidor guarda solo una dirección anónima del navegador y celdas de unos 2 km.
            </Info>
          </p>
          <div className="fila-botones">
            {push.activo ? (
              <>
                <button className="btn-secundario" disabled={push.ocupado} onClick={push.probar}>Probar desde el servidor</button>
                <button className="btn-secundario" disabled={push.ocupado} onClick={push.desactivar}>Desactivar</button>
              </>
            ) : (
              <button className="btn-principal" disabled={push.ocupado} onClick={push.activar}>
                {push.ocupado ? "Activando…" : "Avisarme con la app cerrada"}
              </button>
            )}
          </div>
          {push.mensaje && <p className="nota">{push.mensaje}</p>}
        </>
      )}
    </>
  );
}

function SeccionEscenarios({ onCambio }: { onCambio: () => void }) {
  const [lista, setLista] = useState<EscenarioInfo[]>([]);
  const [activo, setActivo] = useState<string | null>(null);
  useEffect(() => {
    api.escenarios().then((e) => {
      setLista(e.escenarios);
      setActivo(e.activo);
    }).catch(() => {});
  }, []);
  const cambiar = (clave: string | null) => api.cambiarEscenario(clave).then((e) => {
    setActivo(e.activo);
    onCambio();
  });
  return (
    <>
      <p className="nota">Mira cómo funcionan los avisos sin esperar la lluvia. Se marcan «SIMULACIÓN».
        <Info etiqueta="¿A quién afecta?">
          El escenario se aplica a todas las personas que usan este servidor. Vuelve a «Pronóstico real» al terminar.
        </Info>
      </p>
      <div className="lista-escenarios">
        <label className={activo === null ? "activo" : ""}>
          <input type="radio" name="esc" checked={activo === null} onChange={() => cambiar(null)} />
          <span><b>Pronóstico real</b><small>Open-Meteo, cada 15 minutos.</small></span>
        </label>
        {lista.map((e) => (
          <label key={e.clave} className={activo === e.clave ? "activo" : ""}>
            <input type="radio" name="esc" checked={activo === e.clave} onChange={() => cambiar(e.clave)} />
            <span><b>{e.nombre}</b><small>{e.descripcion}</small></span>
          </label>
        ))}
      </div>
    </>
  );
}

export default function Ciudadano() {
  const { lugares, agregar, quitar, renombrar } = useLugares();
  const { evaluacion, error, cargando, cartel, cerrarCartel, evaluar } = useAvisos(lugares);
  const push = usePush(lugares);
  const [estadoDatos, setEstadoDatos] = useState<EstadoDatos | null>(null);
  const [amenazas, setAmenazas] = useState<GeoJSONAmenazas | null>(null);
  const [arroyos, setArroyos] = useState<GeoJSONArroyos | null>(null);
  const [sectores, setSectores] = useState<Sector[]>([]);
  const [preguntas, setPreguntas] = useState<PreguntaFrecuente[]>([]);

  // «/mapa» abre directamente el mapa (y «/mapa?ruta» con el panel de ruta segura abierto).
  const [pestana, setPestana] = useState<Pestana>(window.location.pathname.replace(/\/+$/, "").endsWith("/mapa") ? "mapa" : "inicio");
  const [rutaAbierta, setRutaAbierta] = useState(() => new URLSearchParams(window.location.search).has("ruta"));
  const [rutaInicial, setRutaInicial] = useState<RutaInicial | null>(null);
  const [dibujoRuta, setDibujoRuta] = useState<DibujoRuta | null>(null);
  const [selRuta, setSelRuta] = useState<string | null>(null);
  const [toqueRuta, setToqueRuta] = useState<{ p: Punto; n: number } | null>(null);
  const gotasPropias = useGotasPropias();
  const [sel, setSel] = useState<string | null>(null);
  const [agregando, setAgregando] = useState<{ punto: Punto | null } | null>(null);
  const [modoMapa, setModoMapa] = useState<ModoMapa>("ver");
  const [puntoMapa, setPuntoMapa] = useState<Punto | null>(null);
  const [centro, setCentro] = useState<Punto | null>(null);
  const [puntoReporte, setPuntoReporte] = useState<{ p: Punto; texto: string } | null>(null);
  const [riesgo, setRiesgo] = useState<{ consulta: Consulta | null; cargando: boolean; error: string | null } | null>(null);
  const [hoja, setHoja] = useState<HojaInfo | null>(null);
  const [panelAlertas, setPanelAlertas] = useState(false);
  const [alertaRuta, setAlertaRuta] = useState<{ titulo: string; nivel: number } | null>(null);
  const abrirAlertaRef = useRef<(a: AlertaConLugares) => void>(() => undefined);
  const bandeja = useAlertasCiudadanas(lugares, amenazas, (a) => abrirAlertaRef.current(a));
  // GPS solo mientras se puede reportar: en la pestaña Reportar o con la hoja de un punto tocado en el mapa.
  const tarjetaAbierta = pestana === "mapa" && !!puntoMapa && modoMapa === "ver" && !rutaAbierta;
  const gpsActivo = pestana === "reportar" || tarjetaAbierta;
  const gps = useGps(gpsActivo);
  const cercaPunto = cercania(gps, puntoMapa);
  const cercaReporte = cercania(gps, puntoReporte?.p ?? null);

  useEffect(() => {
    registrarServiceWorker();
    api.estado().then(setEstadoDatos).catch(() => {});
    api.amenazas().then(setAmenazas).catch(() => {});
    api.arroyos().then(setArroyos).catch(() => {});
    api.sectores().then(setSectores).catch(() => {});
    api.preguntas().then(setPreguntas).catch(() => {});
  }, []);

  useEffect(() => {
    if (!sel || !lugares.some((l) => l.id === sel)) setSel(lugares[0]?.id ?? null);
  }, [lugares, sel]);

  const avisos = evaluacion?.avisos ?? [];
  const lugar = lugares.find((l) => l.id === sel) ?? null;
  const aviso = avisos.find((a) => a.id === sel) ?? null;
  const tema = pestana === "inicio" && aviso ? aviso.estado : "vacio";
  const actualizado = aviso?.fuentes.map((f) => f.actualizado_en).filter((x): x is string => !!x).sort().at(-1);

  useEffect(() => {
    // Color de la barra del navegador: tono superior de la atmósfera (día o tormenta).
    const colores = { verde: "#1d3f5f", amarillo: "#26384a", naranja: "#26384a", rojo: "#26384a", gris: "#152434", vacio: "#1d3f5f" };
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", colores[tema]);
  }, [tema]);

  const verRiesgo = (p: Punto) => {
    setRiesgo({ consulta: null, cargando: true, error: null });
    api.consulta(p.lat, p.lon).then((c) => setRiesgo({ consulta: c, cargando: false, error: null }))
      .catch((e) => setRiesgo({ consulta: null, cargando: false, error: String(e.message ?? e) }));
  };

  const tocarMapa = (p: Punto) => {
    if (rutaAbierta) {
      setToqueRuta((t) => ({ p, n: (t?.n ?? 0) + 1 }));
      return;
    }
    if (modoMapa === "agregar") {
      setModoMapa("ver");
      setAgregando({ punto: p });
    } else if (modoMapa === "reportar") {
      setModoMapa("ver");
      setPuntoReporte({ p, texto: "el punto elegido" });
      setPestana("reportar");
    } else setPuntoMapa(p);
  };

  const guardarLugar = (nombre: string, p: Punto) => {
    const nuevo = agregar({ nombre, ...p });
    setAgregando(null);
    setPuntoMapa(null);
    setSel(nuevo.id);
    setPestana("inicio");
  };

  const moverReporteAGps = () => {
    if (!gps.p) return gps.reintentar();
    setPuntoReporte({ p: gps.p, texto: "tu ubicación actual" });
    setCentro({ ...gps.p });
  };
  // Al abrir Reportar sin un punto elegido, el reporte empieza en la ubicación real de la persona.
  useEffect(() => {
    if (pestana === "reportar" && !puntoReporte && gps.p) setPuntoReporte({ p: gps.p, texto: "tu ubicación actual" });
  }, [pestana, gps.p]); // eslint-disable-line react-hooks/exhaustive-deps

  const ubicacionReporte = (
    <div className="ubicacion-reporte">
      <span className={`pin-ubicacion${puntoReporte ? "" : " falta"}`}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="9" r="2.5" /></svg>
        <span>{puntoReporte ? <>En <b>{puntoReporte.texto}</b>. Toca el mapa para moverlo.</>
          : "Toca el mapa para marcar el lugar"}
          <Info etiqueta="¿Dónde puedo reportar?">Solo a menos de {RADIO_REPORTE_M} m de donde estás ahora.</Info></span>
      </span>
      <button type="button" className="chip" onClick={moverReporteAGps}>Mi ubicación</button>
      <AvisoCercania c={cercaReporte} onMover={null} onReintentar={gps.reintentar} tarjeta />
    </div>
  );

  // Cierres: devuelven el mapa a su estado limpio (sin pin temporal, sin círculo de 100 m, sin tarjeta).
  const cerrarTarjeta = () => setPuntoMapa(null);
  const cerrarReporte = () => {
    setPuntoReporte(null);
    setPestana("mapa");
  };
  const limpiarMapa = () => {
    setPuntoMapa(null);
    setModoMapa("ver");
    setRutaAbierta(false);
    setRutaInicial(null);
    setAlertaRuta(null);
  };
  /** «¿A dónde ir?» → Mapa: Ruta segura a pie desde el lugar elegido en Inicio hasta el punto seguro tocado. */
  const irAPuntoSeguro = (l: { id: string; nombre: string; lat: number; lon: number }, p: PuntoAyuda) => {
    const c = CATEGORIA_AYUDA[p.categoria];
    setAlertaRuta(null);
    setRutaInicial({
      n: Date.now(),
      origen: { p: { lat: l.lat, lon: l.lon }, nombre: l.nombre, tipo: "lugar", lugarId: l.id },
      destino: { p: { lat: p.lat, lon: p.lon }, nombre: p.nombre ?? p.rotulo, detalle: p.rotulo, sigla: c?.sigla, color: c?.color, refugio: true },
      perfil: "walking",
    });
    setPuntoMapa(null);
    setPuntoReporte(null);
    setModoMapa("ver");
    setRutaAbierta(true);
    setPestana("mapa");
  };
  /** Alerta tocada (campana, banner o notificación nativa) → Mapa con la ruta segura: desde el lugar guardado afectado
   *  (o la ubicación GPS) hasta el refugio recomendado por el SafeRoutingEngine. */
  const abrirAlerta = async (a: AlertaConLugares) => {
    setPanelAlertas(false);
    bandeja.marcarLeidas([a.id]);
    const r = a.refugio;
    if (a.nivel === 3 || a.estado !== "activa" || !r) {
      setPestana("inicio");
      return;
    }
    let origen: RutaInicial["origen"] | null = null;
    const l = a.lugares[0];
    if (l) origen = { p: { lat: l.lat, lon: l.lon }, nombre: l.nombre, tipo: "lugar", lugarId: l.id };
    else {
      try {
        origen = { p: await miUbicacion(), nombre: "Tu ubicación", tipo: "gps" };
      } catch {
        const primero = lugares[0];
        if (primero) origen = { p: { lat: primero.lat, lon: primero.lon }, nombre: primero.nombre, tipo: "lugar", lugarId: primero.id };
      }
    }
    const c = r.categoria ? CATEGORIA_AYUDA[r.categoria as keyof typeof CATEGORIA_AYUDA] : undefined;
    const destino = { p: { lat: r.lat, lon: r.lon }, nombre: r.nombre ?? r.rotulo ?? "Refugio", detalle: r.rotulo,
      sigla: c?.sigla, color: c?.color, refugio: true };
    setPuntoMapa(null);
    setPuntoReporte(null);
    setModoMapa("ver");
    setRutaInicial(origen ? { n: Date.now(), origen, destino, perfil: "walking" } : null);
    setAlertaRuta({ titulo: a.titulo, nivel: a.nivel });
    setRutaAbierta(true);
    setPestana("mapa");
  };
  useEscape(modoMapa !== "ver" && pestana === "mapa", () => setModoMapa("ver"));
  useEscape(tarjetaAbierta, cerrarTarjeta);
  useEscape(pestana === "reportar", cerrarReporte);
  const deslizarTarjeta = useDeslizarParaCerrar(cerrarTarjeta);
  const deslizarReporte = useDeslizarParaCerrar(cerrarReporte);

  const abrirReportar = () => {
    // Sin punto previo, el reporte empieza en la ubicación GPS (un lugar guardado casi nunca está a 100 m).
    setModoMapa("ver");
    if (!puntoReporte && gps.p) setCentro({ ...gps.p });
    setPestana("reportar");
  };

  abrirAlertaRef.current = (a) => { void abrirAlerta(a); };
  // Notificación del sistema tocada con la app cerrada: el service worker abre /mapa?alerta=ID.
  const alertaUrl = useRef(new URLSearchParams(window.location.search).get("alerta"));
  useEffect(() => {
    const id = Number(alertaUrl.current);
    const a = id ? bandeja.alertas.find((x) => x.id === id) : undefined;
    if (!a) return;
    alertaUrl.current = null;
    window.history.replaceState(null, "", window.location.pathname);
    void abrirAlerta(a);
  }, [bandeja.alertas]); // eslint-disable-line react-hooks/exhaustive-deps
  // Mensaje del service worker con la app abierta (notificación tocada).
  useEffect(() => {
    const alMensaje = (e: MessageEvent) => {
      const id = e.data?.tipo === "abrir_alerta" ? Number(e.data.id) : 0;
      const a = bandeja.alertas.find((x) => x.id === id);
      if (a) void abrirAlerta(a);
    };
    navigator.serviceWorker?.addEventListener("message", alMensaje);
    return () => navigator.serviceWorker?.removeEventListener("message", alMensaje);
  }, [bandeja.alertas]); // eslint-disable-line react-hooks/exhaustive-deps
  const bannerAlerta = bandeja.alertas.find((a) => a.estado === "activa" && a.nivel !== 3 && (a.lugares.length > 0 || lugares.length === 0));

  const enMapa = pestana === "mapa" || pestana === "reportar";
  const conRuta = pestana === "mapa" && rutaAbierta;
  const rutaEnMapa = useMemo(() => (conRuta && dibujoRuta ? { ...dibujoRuta, sel: selRuta } : null), [conRuta, dibujoRuta, selRuta]);

  return (
    <div className={`ciu tema-${tema} pestana-${pestana}`}>
      <header className="ciu-cab">
        <div className="marca"><Icono estado="vacio" tam={24} /><span>Barranquilla <b>Previene</b></span></div>
        {pestana === "inicio" && (
          <div className="cab-lugares">
            {lugares.length > 0 && (
              <SelectorLugares lugares={lugares} sel={sel} avisos={avisos} onSel={setSel}
                onAgregar={() => setAgregando({ punto: null })} />
            )}
            <div className="cab-pildoras">
              {evaluacion?.escenario && <span className="badge-sim" title={`Simulación: ${evaluacion.escenario.nombre}`}>Simulación</span>}
            <button className="pildora-cab" onClick={() => setHoja("lugares")} aria-label="Mis lugares">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="9" r="2.5" /></svg>
              <span>Mis lugares</span>
            </button>
            <Campana noLeidas={bandeja.noLeidas} abierta={panelAlertas} onAbrir={() => setPanelAlertas(true)} />
            </div>
          </div>
        )}
        {pestana === "mapa" && !rutaAbierta && (
          <div className="cab-pildoras"><Campana noLeidas={bandeja.noLeidas} abierta={panelAlertas} onAbrir={() => setPanelAlertas(true)} /></div>
        )}
      </header>

      {cartel && (
        <div className={`cartel e-${cartel.estado}`} role="alert">
          <Icono estado={cartel.estado} tam={30} />
          <div>
            <b>{evaluacion?.escenario && <span className="cz-sim">Simulación</span>}{cartel.nombre}: {cartel.titulo}</b>
            <span>Nivel {cartel.color.toLowerCase()}. {cartel.motivo}</span>
          </div>
          <button className="cartel-ver" onClick={() => {
            setSel(cartel.id);
            setPestana("inicio");
            cerrarCartel();
          }} aria-label={`Ver el aviso de ${cartel.nombre}`}>Ver</button>
          <button className="cartel-cerrar" onClick={cerrarCartel} aria-label="Cerrar aviso">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
      )}

      <main className="ciu-cuerpo">
        {pestana === "inicio" && (
          <div className="columna">
            {bannerAlerta && <BannerAlerta a={bannerAlerta} onAbrir={(a) => void abrirAlerta(a)} />}
            {lugares.length === 0 && <Bienvenida onAgregar={() => setAgregando({ punto: null })} />}
            {lugar && !aviso && (error ? (
              <div className="cz-espera error" role="alert">
                <Icono estado="gris" tam={44} />
                <p><b>No pudimos revisar la lluvia.</b> Revisa tu conexión.
                  <Info etiqueta="Ver el error">{error}</Info></p>
                <button className="btn-blanco" disabled={cargando} onClick={() => evaluar()}>
                  {cargando ? "Intentando…" : "Reintentar"}</button>
              </div>
            ) : (
              <div className="cz-espera" role="status">
                <span className="cz-gira"><Icono estado="vacio" tam={44} /></span>
                <p>Revisando la lluvia y los arroyos…</p>
              </div>
            ))}
            {lugar && aviso && evaluacion && (
              <>
                <PantallaAviso a={aviso} l={lugar} clave={`${lugar.id}:${evaluacion.escenario?.clave ?? "real"}`}
                  simulacion={evaluacion.escenario?.nombre ?? null}
                  onIr={(p) => irAPuntoSeguro(lugar, p)} onRiesgo={() => verRiesgo(lugar)} />
                <p className="pie-clima">
                  Avisos preventivos, no oficiales · Emergencias <b>123</b>
                  {actualizado && <> · Actualizado {horaMin(actualizado)}</>}
                  {evaluacion.error_pronostico && <><br />Error del pronóstico: {evaluacion.error_pronostico}.</>}
                </p>
              </>
            )}
            {(lugares.length === 0 || (lugar && aviso)) && (
              <p className="pie-enlaces">
                {estadoDatos?.sintetico && (
                  <span className="cz-sintetico">Datos sintéticos del reto
                    {estadoDatos.nota && <Info etiqueta="¿Qué son datos sintéticos?" lado="arriba">{estadoDatos.nota}</Info>}</span>
                )}
                <button onClick={() => setHoja("preguntas")}>Preguntas frecuentes</button>
                <button onClick={() => setHoja("fuentes")}>Datos y fuentes</button>
              </p>
            )}
          </div>
        )}

        {enMapa && (
          <div className="mapa-completo">
            <MapaLugares amenazas={amenazas} arroyos={arroyos} lugares={lugares} avisos={avisos}
              punto={pestana === "reportar" ? puntoReporte?.p ?? null : conRuta ? null : puntoMapa} centro={centro}
              ubicacion={gps.p && gpsActivo ? { p: gps.p, radio_m: pestana === "reportar" ? RADIO_REPORTE_M : null } : null}
              rutaSegura={rutaEnMapa} onRuta={setSelRuta}
              onPunto={pestana === "reportar" ? (p) => setPuntoReporte({ p, texto: "el punto elegido" }) : tocarMapa}
              onLugar={(id) => {
                setSel(id);
                setPestana("inicio");
              }}
              reportes={gotasPropias} onReporte={() => setPestana("reportar")} />
            {conRuta && (
              <RutaSegura key={rutaInicial?.n ?? "manual"} inicial={rutaInicial} lugares={lugares} avisos={avisos}
                escenario={!!evaluacion?.escenario} toque={toqueRuta} sel={selRuta} onSel={setSelRuta} onDibujo={setDibujoRuta}
                alerta={alertaRuta}
                onCerrar={() => {
                  setRutaAbierta(false);
                  setRutaInicial(null);
                  setAlertaRuta(null);
                }} />
            )}
            {pestana === "mapa" && !puntoMapa && modoMapa === "ver" && (
              <BarraRutaSegura oculta={rutaAbierta} onAbrir={() => {
                setPuntoMapa(null);
                setRutaInicial(null);
                setAlertaRuta(null);
                setRutaAbierta(true);
              }} />
            )}
            {pestana === "mapa" && !rutaAbierta && (
              <>
                <div className="mapa-indicacion">
                  {modoMapa === "agregar" ? "Toca donde está tu lugar"
                    : modoMapa === "reportar" ? "Toca donde está el problema"
                      : "Toca el mapa para guardar, consultar o reportar"}
                  {modoMapa !== "ver" && <button onClick={() => setModoMapa("ver")}>Cancelar</button>}
                </div>
                <div className="mapa-leyenda">
                  <span><i className="l-agua" />Arroyo</span><span><i className="l-agua punteada" />Subterráneo</span>
                  <span><i className="l-zona" />Zona de peligro
                    <Info etiqueta="¿Qué es una zona de peligro?" lado="arriba">
                      Lo que los mapas de la ciudad llaman «zona de amenaza»: donde el agua u otro peligro puede afectar más.
                    </Info></span>
                </div>
                {puntoMapa && modoMapa === "ver" && (
                  <div className="acciones-punto" role="dialog" aria-label="Acciones del punto elegido" {...deslizarTarjeta}>
                    <div className="acciones-cab">
                      <span>Punto elegido en el mapa</span>
                      <BotonCerrar onClick={cerrarTarjeta} />
                    </div>
                    <button className="btn-principal" disabled={lugares.length >= MAX_LUGARES} onClick={() => setAgregando({ punto: puntoMapa })}>Guardar como lugar</button>
                    <div className="fila-botones">
                      <button className="btn-secundario" onClick={() => verRiesgo(puntoMapa)}>Ver riesgo</button>
                      <button className={`btn-secundario${cercaPunto.permitido ? "" : " bloqueado"}`} disabled={!cercaPunto.permitido}
                        aria-describedby="aviso-cercania" onClick={() => {
                          setPuntoReporte({ p: puntoMapa, texto: "el punto elegido" });
                          setPestana("reportar");
                        }}>Reportar aquí</button>
                    </div>
                    <AvisoCercania id="aviso-cercania" c={cercaPunto} onReintentar={gps.reintentar} onMover={gps.p ? () => {
                      setPuntoMapa({ ...gps.p! });
                      setCentro({ ...gps.p! });
                    } : null} />
                  </div>
                )}
              </>
            )}
            {pestana === "reportar" && (
              <section className="hoja-reporte" aria-label="Reportar un problema" {...deslizarReporte}>
                <HojaReportar punto={puntoReporte?.p ?? null} ubicacion={ubicacionReporte} gps={gps.p} onCerrar={cerrarReporte}
                  bloqueo={cercaReporte.permitido ? null : cercaReporte.motivo ?? "Toca el mapa para marcar el lugar"} />
              </section>
            )}
          </div>
        )}
      </main>

      <nav className="barra-pildora" aria-label="Secciones">
        {([["inicio", "Inicio"], ["mapa", "Mapa"]] as [Pestana, string][]).map(([k, v]) => (
          <button key={k} className={pestana === k ? "activo" : ""} aria-current={pestana === k} onClick={() => {
            // «Mapa» con el panel de reporte o una tarjeta abierta: los cierra y deja el mapa limpio.
            if (k === "mapa" && (pestana === "reportar" || pestana === "mapa")) {
              if (pestana === "reportar") setPuntoReporte(null);
              limpiarMapa();
            }
            setPestana(k);
            if (k !== "mapa") setModoMapa("ver");
          }}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {k === "inicio" && <path d="M3 11 12 4l9 7v9h-6v-6H9v6H3z" />}
              {k === "mapa" && <><path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z" /><path d="M9 4v13.5M15 6.5V20" /></>}
            </svg>
            {v}
          </button>
        ))}
        <button className={`btn-reportar${pestana === "reportar" ? " activo" : ""}`} aria-current={pestana === "reportar"}
          onClick={() => (pestana === "reportar" ? cerrarReporte() : abrirReportar())}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 3.5 2.5 20h19z" /><path d="M12 10v4.5M12 17.2v.3" /></svg>
          Reportar
        </button>
      </nav>

      {agregando && (
        <AgregarLugar punto={agregando.punto} sectores={sectores} onGuardar={guardarLugar} onCerrar={() => setAgregando(null)}
          onElegirEnMapa={() => {
            setAgregando(null);
            setModoMapa("agregar");
            setPestana("mapa");
          }} />
      )}
      {riesgo && (
        <Hoja titulo="Riesgo del lugar" onCerrar={() => setRiesgo(null)}>
          <MiRiesgo consulta={riesgo.consulta} cargando={riesgo.cargando} error={riesgo.error} onReportar={() => {
            if (riesgo.consulta) setPuntoReporte({ p: { lat: riesgo.consulta.lat, lon: riesgo.consulta.lon }, texto: "el lugar consultado" });
            setRiesgo(null);
            setPestana("reportar");
          }} />
        </Hoja>
      )}
      {hoja === "lugares" && (
        <Hoja titulo={`Mis lugares (${lugares.length}/${MAX_LUGARES})`} onCerrar={() => setHoja(null)}>
          {lugares.length === 0 && (
            <p className="cz-vacio">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                <path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="9" r="2.5" /></svg>
              Todavía no tienes lugares.
            </p>
          )}
          <ul className="lista-lugares">
            {lugares.map((l) => (
              <li key={l.id}>
                <input defaultValue={l.nombre} maxLength={40} aria-label="Nombre del lugar (toca para cambiarlo)"
                  onBlur={(e) => e.target.value.trim() && renombrar(l.id, e.target.value.trim())} />
                <button className="btn-mini" aria-label={`Ver ${l.nombre} en el mapa`} onClick={() => {
                  setHoja(null);
                  setCentro({ lat: l.lat, lon: l.lon });
                  setPestana("mapa");
                }}>Ver</button>
                <button className="btn-mini" aria-label={`Borrar ${l.nombre}`} onClick={() => quitar(l.id)}>Borrar</button>
              </li>
            ))}
          </ul>
          <p className="nota">Se guardan solo en este celular.</p>
          <button className="btn-principal ancho" disabled={lugares.length >= MAX_LUGARES} onClick={() => {
            setHoja(null);
            setAgregando({ punto: null });
          }}>Agregar lugar</button>
        </Hoja>
      )}
      {panelAlertas && (
        <PanelAlertas alertas={bandeja.alertas} hayLugares={lugares.length > 0} onCerrar={() => setPanelAlertas(false)}
          onAbrir={(a) => void abrirAlerta(a)} onVisto={bandeja.marcarLeidas}
          onAjustes={() => { setPanelAlertas(false); setHoja("avisos"); }} />
      )}
      {hoja === "avisos" && (
        <Hoja titulo="Notificaciones" onCerrar={() => setHoja(null)}>
          <SeccionNotificaciones push={push} />
          <h3 className="sub-hoja">Probar con lluvia simulada</h3>
          <SeccionEscenarios onCambio={evaluar} />
        </Hoja>
      )}
      {hoja === "preguntas" && (
        <Hoja titulo="Preguntas frecuentes" onCerrar={() => setHoja(null)}><Preguntas preguntas={preguntas} /></Hoja>
      )}
      {hoja === "fuentes" && (
        <Hoja titulo="Datos y fuentes" onCerrar={() => setHoja(null)}>
          <ul className="fuentes">
            <li><b>Lluvia:</b> pronóstico de Open-Meteo (CC BY 4.0), consultado cada 15 min por celdas de ~2 km.</li>
            <li><b>Arroyos:</b> {arroyos?.metadatos.atribucion ?? "OpenStreetMap"}, {arroyos?.metadatos.licencia ?? "ODbL"}
              {arroyos?.metadatos.fecha_datos_osm && `, datos del ${fechaHora(arroyos.metadatos.fecha_datos_osm)}`}. {arroyos?.metadatos.nota}</li>
            <li><b>Zonas de amenaza y viviendas:</b> {estadoDatos?.sintetico ? "datos sintéticos de muestra del reto Territorios Inteligentes (no son personas ni predios reales)." : "datos cargados por la alcaldía."}</li>
            <li><b>Reglas de los avisos:</b> {evaluacion?.reglas.version ?? "—"}. {evaluacion?.reglas.nota ?? ""} El rojo solo se usa ante una alerta oficial.</li>
            <li><b>QVAC:</b> IA que corre en el servidor de la app; solo redacta la explicación, nunca decide el color.</li>
          </ul>
          <div className="fila-botones"><EstadoQVAC /><a className="btn-secundario enlace-boton" href="/alcaldia">Vista de la alcaldía</a></div>
          <p className="nota">¿Emergencia ahora? Llama al <b>123</b>. Esta app no reemplaza la línea de emergencias.</p>
        </Hoja>
      )}
    </div>
  );
}
