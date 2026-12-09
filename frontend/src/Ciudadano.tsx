/** Vista ciudadana (/): avisos preventivos por arroyos para mis lugares, al estilo de una app del tiempo. */
import { useEffect, useMemo, useState } from "react";
import "./ciudadano/clima.css";
import { api, fechaHora } from "./api";
import { EstadoQVAC } from "./componentes/Narrador";
import { MiReporte, MiRiesgo, Preguntas, Reportar, type Punto } from "./ciudadano/Comunidad";
import { Bienvenida, Explicacion, Heroe, Icono, QueHacer, SelectorLugares, TarjetaLluvia, Widgets } from "./ciudadano/Inicio";
import { MAX_LUGARES, notificacionesPosibles, notificar, registrarServiceWorker, useAvisos, useLugares } from "./ciudadano/lugares";
import MapaLugares from "./ciudadano/MapaLugares";
import type {
  Consulta, EscenarioInfo, EstadoDatos, GeoJSONAmenazas, GeoJSONArroyos, PreguntaFrecuente, Sector,
} from "./tipos";

type Pestana = "inicio" | "mapa" | "reportar" | "mas";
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

function Hoja({ titulo, onCerrar, children }: { titulo: string; onCerrar: () => void; children: React.ReactNode }) {
  return (
    <div className="hoja-fondo" onClick={onCerrar}>
      <div className="hoja-modal" role="dialog" aria-label={titulo} onClick={(e) => e.stopPropagation()}>
        <div className="hoja-cab"><h2>{titulo}</h2><button className="cerrar" onClick={onCerrar} aria-label="Cerrar">×</button></div>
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
  return (
    <Hoja titulo="Agregar un lugar" onCerrar={onCerrar}>
      <label className="campo">Nombre
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={40} placeholder="Mi casa" />
      </label>
      <div className="sugerencias">
        {SUGERENCIAS.map((s) => <button key={s} className="chip" onClick={() => setNombre(s)}>{s}</button>)}
      </div>
      <div className="campo">Ubicación
        <div className="opciones-ubicacion">
          <button className="btn-secundario" disabled={buscando} onClick={() => {
            setBuscando(true);
            setError(null);
            miUbicacion().then((x) => {
              setP(x);
              setOrigen("Tu ubicación actual");
            }).catch((e) => setError(e.message)).finally(() => setBuscando(false));
          }}>{buscando ? "Buscando…" : "Usar mi ubicación"}</button>
          <button className="btn-secundario" onClick={onElegirEnMapa}>Elegir en el mapa</button>
          <select defaultValue="" onChange={(e) => {
            const s = sectores.find((x) => x.id === e.target.value);
            if (s) {
              setP({ lat: s.lat, lon: s.lon });
              setOrigen(`Centro de la zona ${s.nombre}`);
            }
          }} aria-label="Elegir zona">
            <option value="" disabled>…o elige una zona de riesgo</option>
            {sectores.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
          </select>
        </div>
      </div>
      {origen && <p className="nota">Ubicación: {origen}.</p>}
      {error && <p className="nota error-suave">{error}</p>}
      <p className="nota">Se guarda solo en este celular. Para revisar la lluvia, el servidor usa una cuadrícula de unos 2 km: tu ubicación exacta no sale hacia el servicio del pronóstico.</p>
      <button className="btn-principal ancho" disabled={!p || !nombre.trim()} onClick={() => p && onGuardar(nombre.trim(), p)}>
        Guardar lugar
      </button>
    </Hoja>
  );
}

function SeccionNotificaciones() {
  const posible = notificacionesPosibles();
  const [permiso, setPermiso] = useState(posible ? Notification.permission : "denied");
  const [prueba, setPrueba] = useState<string | null>(null);
  if (!posible) {
    return <p className="nota">Este navegador o esta conexión no permite notificaciones (necesitan HTTPS o localhost). Los avisos se muestran dentro de la app.</p>;
  }
  return (
    <>
      <p className="nota">
        {permiso === "granted" ? "Activadas. Te avisamos cuando un lugar suba de nivel, mientras la app esté abierta o en segundo plano."
          : permiso === "denied" ? "Bloqueadas en este navegador. Puedes activarlas en la configuración del sitio."
            : "Desactivadas."}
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
      <p className="nota">Con la app completamente cerrada, los avisos necesitan que el servicio esté publicado en HTTPS con notificaciones push: es el siguiente paso.</p>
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
      <p className="nota">
        Para mostrar cómo funcionan los avisos sin esperar a que llueva. Todo lo simulado se marca como «SIMULACIÓN».
        El escenario se aplica a todos los que usan este servidor.
      </p>
      <div className="lista-escenarios">
        <label className={activo === null ? "activo" : ""}>
          <input type="radio" name="esc" checked={activo === null} onChange={() => cambiar(null)} />
          <span><b>Pronóstico real</b><small>Open-Meteo, actualizado cada 15 minutos.</small></span>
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
  const { evaluacion, error, cartel, cerrarCartel, evaluar } = useAvisos(lugares);
  const [estadoDatos, setEstadoDatos] = useState<EstadoDatos | null>(null);
  const [amenazas, setAmenazas] = useState<GeoJSONAmenazas | null>(null);
  const [arroyos, setArroyos] = useState<GeoJSONArroyos | null>(null);
  const [sectores, setSectores] = useState<Sector[]>([]);
  const [preguntas, setPreguntas] = useState<PreguntaFrecuente[]>([]);

  const [pestana, setPestana] = useState<Pestana>("inicio");
  const [sel, setSel] = useState<string | null>(null);
  const [agregando, setAgregando] = useState<{ punto: Punto | null } | null>(null);
  const [modoMapa, setModoMapa] = useState<ModoMapa>("ver");
  const [puntoMapa, setPuntoMapa] = useState<Punto | null>(null);
  const [centro, setCentro] = useState<Punto | null>(null);
  const [puntoReporte, setPuntoReporte] = useState<{ p: Punto; texto: string } | null>(null);
  const [riesgo, setRiesgo] = useState<{ consulta: Consulta | null; cargando: boolean; error: string | null } | null>(null);
  const [codigo, setCodigo] = useState("");
  const [errorUbicacion, setErrorUbicacion] = useState<string | null>(null);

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

  useEffect(() => {
    const colores = { verde: "#0f5132", amarillo: "#5c4300", naranja: "#7a2e00", rojo: "#6b0f0f", gris: "#2b3440", vacio: "#0f1e2e" };
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", colores[tema]);
  }, [tema]);

  const verRiesgo = (p: Punto) => {
    setRiesgo({ consulta: null, cargando: true, error: null });
    api.consulta(p.lat, p.lon).then((c) => setRiesgo({ consulta: c, cargando: false, error: null }))
      .catch((e) => setRiesgo({ consulta: null, cargando: false, error: String(e.message ?? e) }));
  };

  const tocarMapa = (p: Punto) => {
    if (modoMapa === "agregar") {
      setModoMapa("ver");
      setAgregando({ punto: p });
    } else if (modoMapa === "reportar") {
      setModoMapa("ver");
      setPuntoReporte({ p, texto: "Punto elegido en el mapa" });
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

  const ubicacionReporte = useMemo(() => (
    <div className="ubicacion-reporte">
      <p className={puntoReporte ? "nota" : "nota error-suave"}>
        {puntoReporte ? `Ubicación del problema: ${puntoReporte.texto}.` : "¿Dónde está el problema?"}
      </p>
      <div className="fila-botones envolver">
        <button type="button" className="btn-secundario" onClick={() => miUbicacion()
          .then((p) => {
            setPuntoReporte({ p, texto: "tu ubicación actual" });
            setErrorUbicacion(null);
          })
          .catch((e) => setErrorUbicacion(e.message))}>Aquí donde estoy</button>
        {lugar && <button type="button" className="btn-secundario" onClick={() =>
          setPuntoReporte({ p: { lat: lugar.lat, lon: lugar.lon }, texto: lugar.nombre })}>En {lugar.nombre}</button>}
        <button type="button" className="btn-secundario" onClick={() => {
          setModoMapa("reportar");
          setPestana("mapa");
        }}>Elegir en el mapa</button>
      </div>
      {errorUbicacion && <p className="nota error-suave">{errorUbicacion}</p>}
    </div>
  ), [puntoReporte, lugar, errorUbicacion]);

  return (
    <div className={`ciu tema-${tema} pestana-${pestana}`}>
      <header className="ciu-cab">
        <div className="marca"><Icono estado="vacio" tam={26} /><span>Barranquilla <b>Previene</b></span></div>
        {estadoDatos?.sintetico && <span className="marca-demo pequeña" title={estadoDatos.nota}>Datos sintéticos del reto</span>}
      </header>

      {cartel && (
        <div className={`cartel e-${cartel.estado}`} role="alert">
          <Icono estado={cartel.estado} tam={28} />
          <div><b>{evaluacion?.escenario ? "[SIMULACIÓN] " : ""}{cartel.color} — {cartel.titulo} | {cartel.nombre}</b><span>{cartel.motivo}</span></div>
          <button onClick={() => {
            setSel(cartel.id);
            setPestana("inicio");
            cerrarCartel();
          }}>Ver</button>
          <button onClick={cerrarCartel} aria-label="Cerrar aviso">×</button>
        </div>
      )}

      <main className="ciu-cuerpo">
        {pestana === "inicio" && (
          <div className="columna">
            {lugares.length > 0 && (
              <SelectorLugares lugares={lugares} sel={sel} avisos={avisos} onSel={setSel}
                onAgregar={() => setAgregando({ punto: null })} />
            )}
            {lugares.length === 0 && <Bienvenida onAgregar={() => setAgregando({ punto: null })} />}
            {lugar && !aviso && <p className="cargando-clima">{error ? `No se pudo evaluar: ${error}` : "Revisando la lluvia y los arroyos…"}</p>}
            {lugar && aviso && evaluacion && (
              <>
                <Heroe a={aviso} evaluacion={evaluacion} />
                <QueHacer a={aviso} />
                <TarjetaLluvia key={aviso.id} a={aviso} />
                <Widgets a={aviso} />
                <Explicacion l={lugar} a={aviso} clave={`${lugar.id}:${evaluacion.escenario?.clave ?? "real"}`} />
                <section className="tarjeta-clima">
                  <h3>Riesgo permanente de la vivienda</h3>
                  <p className="tc-nota">Lo que no cambia con la lluvia: amenaza del terreno y estado de la construcción más cercana.</p>
                  <button className="btn-vidrio" onClick={() => verRiesgo(lugar)}>Ver riesgo de {lugar.nombre}</button>
                </section>
                <p className="pie-clima">
                  Avisos preventivos de esta app, no alertas oficiales. Reglas {evaluacion.reglas.version}: {evaluacion.reglas.nota} En una emergencia llama al 123.
                  {evaluacion.error_pronostico && ` Último error del pronóstico: ${evaluacion.error_pronostico}.`}
                </p>
              </>
            )}
          </div>
        )}

        {pestana === "mapa" && (
          <div className="mapa-completo">
            <MapaLugares amenazas={amenazas} arroyos={arroyos} lugares={lugares} avisos={avisos} punto={puntoMapa}
              centro={centro} onPunto={tocarMapa} onLugar={(id) => {
                setSel(id);
                setPestana("inicio");
              }} />
            <div className="mapa-indicacion">
              {modoMapa === "agregar" ? "Toca el mapa donde está el lugar que quieres guardar."
                : modoMapa === "reportar" ? "Toca el mapa donde está el problema."
                  : "Toca el mapa para guardar un lugar, ver su riesgo o reportar."}
              {modoMapa !== "ver" && <button onClick={() => setModoMapa("ver")}>Cancelar</button>}
            </div>
            <div className="mapa-leyenda">
              <span><i className="l-agua" />Arroyo</span><span><i className="l-agua punteada" />Subterráneo (OSM)</span>
              <span><i className="l-zona" />Zona de amenaza (datos del reto)</span>
            </div>
            {puntoMapa && modoMapa === "ver" && (
              <div className="acciones-punto">
                <button className="btn-principal" disabled={lugares.length >= MAX_LUGARES} onClick={() => setAgregando({ punto: puntoMapa })}>Guardar como lugar</button>
                <button className="btn-secundario" onClick={() => verRiesgo(puntoMapa)}>Ver riesgo aquí</button>
                <button className="btn-secundario" onClick={() => {
                  setPuntoReporte({ p: puntoMapa, texto: "punto elegido en el mapa" });
                  setPestana("reportar");
                }}>Reportar aquí</button>
              </div>
            )}
          </div>
        )}

        {pestana === "reportar" && (
          <div className="columna"><div className="hoja">
            <Reportar punto={puntoReporte?.p ?? null} ubicacion={ubicacionReporte} onCreado={(c) => {
              setCodigo(c);
              setPestana("mas");
            }} />
          </div></div>
        )}

        {pestana === "mas" && (
          <div className="columna">
            <div className="hoja secciones">
              <details open={!!codigo}><summary>Mi reporte</summary><MiReporte codigoInicial={codigo} /></details>
              <details><summary>Preguntas frecuentes</summary><Preguntas preguntas={preguntas} /></details>
              <details><summary>Mis lugares ({lugares.length}/{MAX_LUGARES})</summary>
                {lugares.length === 0 && <p className="nota">Todavía no tienes lugares.</p>}
                <ul className="lista-lugares">
                  {lugares.map((l) => (
                    <li key={l.id}>
                      <input defaultValue={l.nombre} maxLength={40} aria-label="Nombre del lugar"
                        onBlur={(e) => e.target.value.trim() && renombrar(l.id, e.target.value.trim())} />
                      <button className="btn-mini" onClick={() => {
                        setCentro({ lat: l.lat, lon: l.lon });
                        setPestana("mapa");
                      }}>Ver</button>
                      <button className="btn-mini" onClick={() => quitar(l.id)}>Borrar</button>
                    </li>
                  ))}
                </ul>
                <button className="btn-secundario" onClick={() => setAgregando({ punto: null })} disabled={lugares.length >= MAX_LUGARES}>Agregar lugar</button>
              </details>
              <details><summary>Notificaciones</summary><SeccionNotificaciones /></details>
              <details><summary>Modo demostración</summary><SeccionEscenarios onCambio={evaluar} /></details>
              <details><summary>Datos y fuentes</summary>
                <ul className="fuentes">
                  <li><b>Lluvia:</b> pronóstico de Open-Meteo (CC BY 4.0), consultado cada 15 min por celdas de ~2 km.</li>
                  <li><b>Arroyos:</b> {arroyos?.metadatos.atribucion ?? "OpenStreetMap"}, {arroyos?.metadatos.licencia ?? "ODbL"}
                    {arroyos?.metadatos.fecha_datos_osm && `, datos del ${fechaHora(arroyos.metadatos.fecha_datos_osm)}`}. {arroyos?.metadatos.nota}</li>
                  <li><b>Zonas de amenaza y viviendas:</b> {estadoDatos?.sintetico ? "datos sintéticos de muestra del reto Territorios Inteligentes (no son personas ni predios reales)." : "datos cargados por la alcaldía."}</li>
                  <li><b>Reglas de los avisos:</b> {evaluacion?.reglas.version ?? "—"}. {evaluacion?.reglas.nota ?? ""} El rojo solo se usa ante una alerta oficial.</li>
                  <li><b>QVAC:</b> IA que corre en el servidor de la app; solo redacta la explicación, nunca decide el color.</li>
                </ul>
                <div className="fila-botones"><EstadoQVAC /><a className="btn-secundario enlace-boton" href="/alcaldia">Vista de la alcaldía</a></div>
              </details>
            </div>
            <p className="pie-clima">¿Emergencia ahora? Llama al <b>123</b>. Esta app no reemplaza la línea de emergencias.</p>
          </div>
        )}
      </main>

      <nav className="barra-inferior" aria-label="Secciones">
        {([["inicio", "Inicio"], ["mapa", "Mapa"], ["reportar", "Reportar"], ["mas", "Más"]] as [Pestana, string][]).map(([k, v]) => (
          <button key={k} className={pestana === k ? "activo" : ""} aria-current={pestana === k} onClick={() => {
            setPestana(k);
            if (k !== "mapa") setModoMapa("ver");
          }}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {k === "inicio" && <path d="M3 11 12 4l9 7v9h-6v-6H9v6H3z" />}
              {k === "mapa" && <><path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="9" r="2.5" /></>}
              {k === "reportar" && <><path d="M12 3 2 20h20z" /><path d="M12 10v4M12 17v.5" /></>}
              {k === "mas" && <><circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" /></>}
            </svg>
            {v}
          </button>
        ))}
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
        <Hoja titulo="Riesgo permanente" onCerrar={() => setRiesgo(null)}>
          <MiRiesgo consulta={riesgo.consulta} cargando={riesgo.cargando} error={riesgo.error} onReportar={() => {
            if (riesgo.consulta) setPuntoReporte({ p: { lat: riesgo.consulta.lat, lon: riesgo.consulta.lon }, texto: "el lugar consultado" });
            setRiesgo(null);
            setPestana("reportar");
          }} />
        </Hoja>
      )}
    </div>
  );
}
