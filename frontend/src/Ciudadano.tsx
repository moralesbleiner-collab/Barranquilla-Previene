import { useEffect, useState } from "react";
import { CircleMarker, GeoJSON, MapContainer, TileLayer, ZoomControl, useMap, useMapEvents } from "react-leaflet";
import { api, fechaHora } from "./api";
import { COLOR_NIVEL, TRAZO_TIPO } from "./componentes/Mapa";
import { EstadoQVAC, Narracion } from "./componentes/Narrador";
import type {
  Consulta, EstadoDatos, GeoJSONAmenazas, PreguntaFrecuente, ReporteCreado, Respuesta, Sector, Seguimiento,
} from "./tipos";
import { NOMBRE_NIVEL, NOMBRE_TIPO, TIPOS_REPORTE } from "./tipos";

type Pestana = "riesgo" | "preguntas" | "reportar" | "seguimiento";
type Punto = { lat: number; lon: number };

const RELLENO = { baja: 0.05, media: 0.11, alta: 0.18 };
const GROSOR = { baja: 1.2, media: 1.8, alta: 2.6 };

// --- Mapa ------------------------------------------------------------------------------------------------------

function AlTocar({ onPunto }: { onPunto: (p: Punto) => void }) {
  useMapEvents({ click: (e) => onPunto({ lat: e.latlng.lat, lon: e.latlng.lng }) });
  return null;
}

function Centrar({ punto }: { punto: Punto | null }) {
  const mapa = useMap();
  useEffect(() => {
    if (punto) mapa.flyTo([punto.lat, punto.lon], Math.max(mapa.getZoom(), 16), { duration: 0.6 });
  }, [mapa, punto]);
  return null;
}

function MapaCiudadano({ amenazas, punto, onPunto }: {
  amenazas: GeoJSONAmenazas | null;
  punto: Punto | null;
  onPunto: (p: Punto) => void;
}) {
  return (
    <MapContainer center={[10.96, -74.81]} zoom={13} className="mapa" zoomControl={false}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <ZoomControl position="topright" />
      {amenazas && (
        <GeoJSON
          data={amenazas}
          style={(f) => {
            const p = f!.properties as GeoJSONAmenazas["features"][number]["properties"];
            return {
              color: "#1d3349", weight: GROSOR[p.nivel], dashArray: TRAZO_TIPO[p.tipo],
              fillColor: "#1d3349", fillOpacity: RELLENO[p.nivel],
            };
          }}
          onEachFeature={(f, capa) => {
            const p = f.properties as GeoJSONAmenazas["features"][number]["properties"];
            capa.bindTooltip(`${p.nombre_tipo} · amenaza ${p.nivel}`, { sticky: true });
          }}
        />
      )}
      <AlTocar onPunto={onPunto} />
      <Centrar punto={punto} />
      {punto && (
        <>
          <CircleMarker center={[punto.lat, punto.lon]} radius={16} pathOptions={{
            color: "#0b0b0b", weight: 1, fillColor: "#0b0b0b", fillOpacity: 0.08,
          }} interactive={false} />
          <CircleMarker center={[punto.lat, punto.lon]} radius={7} pathOptions={{
            color: "#ffffff", weight: 3, fillColor: "#0b0b0b", fillOpacity: 1,
          }} interactive={false} />
        </>
      )}
    </MapContainer>
  );
}

// --- Mi riesgo -------------------------------------------------------------------------------------------------

function NivelChip({ nivel, puntaje }: { nivel: keyof typeof COLOR_NIVEL; puntaje?: number }) {
  return (
    <span className="nivel-chip">
      <span className="punto" style={{ background: COLOR_NIVEL[nivel] }} />
      Riesgo {NOMBRE_NIVEL[nivel].toLowerCase()}{puntaje !== undefined && <b> · {puntaje} de 100</b>}
    </span>
  );
}

function ElegirLugar({ sectores, onPunto, buscando, setBuscando }: {
  sectores: Sector[];
  onPunto: (p: Punto) => void;
  buscando: boolean;
  setBuscando: (b: boolean) => void;
}) {
  const [errorGps, setErrorGps] = useState<string | null>(null);
  const usarUbicacion = () => {
    if (!navigator.geolocation) {
      setErrorGps("Este navegador no permite usar tu ubicación. Elige tu sector o toca el mapa.");
      return;
    }
    setBuscando(true);
    setErrorGps(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setBuscando(false);
        onPunto({ lat: pos.coords.latitude, lon: pos.coords.longitude });
      },
      () => {
        setBuscando(false);
        setErrorGps("No se pudo obtener tu ubicación. Elige tu sector o toca el mapa.");
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };
  return (
    <div className="elegir-lugar">
      <button className="btn-principal" onClick={usarUbicacion} disabled={buscando}>
        {buscando ? "Buscando tu ubicación…" : "Usar mi ubicación"}
      </button>
      <select defaultValue="" onChange={(e) => {
        const s = sectores.find((x) => x.nombre === e.target.value);
        if (s) onPunto({ lat: s.lat, lon: s.lon });
      }} aria-label="Elegir mi sector">
        <option value="" disabled>…o elige tu sector</option>
        {sectores.map((s) => <option key={s.nombre} value={s.nombre}>{s.nombre}</option>)}
      </select>
      <p className="nota">También puedes tocar el mapa. Tu ubicación no se guarda.</p>
      {errorGps && <p className="nota error-suave">{errorGps}</p>}
    </div>
  );
}

function Consejos({ c }: { c: Consulta }) {
  return (
    <>
      {c.consejos.map((k, i) => (
        <details key={k.tipo} className="consejo" open={i === 0}>
          <summary>Qué hacer: {k.nombre_tipo.toLowerCase()}</summary>
          <h4>Señales de alerta</h4>
          <ul>{k.senales.map((s) => <li key={s}>{s}</li>)}</ul>
          <h4>Prepárate desde ya</h4>
          <ul>{k.antes.map((s) => <li key={s}>{s}</li>)}</ul>
          <h4>Si pasa</h4>
          <ul>{k.durante.map((s) => <li key={s}>{s}</li>)}</ul>
        </details>
      ))}
      <details className="consejo" open={c.consejos.length === 0}>
        <summary>Para cualquier emergencia</summary>
        <ul>{c.consejos_generales.map((s) => <li key={s}>{s}</li>)}</ul>
      </details>
    </>
  );
}

function MiRiesgo({ consulta, cargando, error, onReportar }: {
  consulta: Consulta | null;
  cargando: boolean;
  error: string | null;
  onReportar: () => void;
}) {
  if (cargando) return <p className="cargando">Consultando el lugar…</p>;
  if (error) return <p className="nota error-suave">{error}</p>;
  if (!consulta) return null;
  const { inmueble: inm, sector } = consulta;
  return (
    <div className="resultado">
      <h2>En el lugar que elegiste</h2>
      {consulta.amenazas.length ? (
        <ul className="amenazas-lugar">
          {consulta.amenazas.map((a) => (
            <li key={a.tipo}>
              <svg width="22" height="10" aria-hidden>
                <line x1="1" y1="5" x2="21" y2="5" stroke="#1d3349" strokeWidth="2.4"
                  strokeDasharray={TRAZO_TIPO[a.tipo]?.replace(" ", ",") ?? undefined} />
              </svg>
              Amenaza <b>{a.nivel}</b> de {a.nombre_tipo.toLowerCase()}
            </li>
          ))}
        </ul>
      ) : (
        <p className="nota">
          Este punto no está dentro de las zonas de amenaza cargadas. Eso no descarta todo riesgo: los estudios
          tienen límites y las lluvias fuertes pueden afectar otras calles.
        </p>
      )}

      {inm ? (
        <div className="tarjeta">
          <div className="tarjeta-cab">
            <span>Construcción más cercana{inm.distancia_m > 0 && ` (a ${inm.distancia_m} m)`}</span>
            <NivelChip nivel={inm.nivel} puntaje={inm.puntaje} />
          </div>
          <ul className="datos-construccion">
            {inm.factores_construccion.map((f) => (
              <li key={f.nombre}>
                <span>{f.nombre}</span>
                <b className={f.faltante ? "faltante" : ""}>{f.faltante ? "sin dato" : f.valor}</b>
              </li>
            ))}
          </ul>
          <p className="nota">
            El puntaje también tiene en cuenta las condiciones de los hogares, que no se muestran aquí por
            privacidad.
          </p>
        </div>
      ) : consulta.amenazas.length > 0 && (
        <p className="nota">No hay una construcción registrada a menos de 40 m de este punto.</p>
      )}

      {sector && (
        <div className="tarjeta propuesta">
          <div className="tarjeta-cab">
            <span>Tu sector: <b>{sector.nombre}</b></span>
            <span className={`medida m-${sector.medida}`}>{sector.medida_nombre}</span>
          </div>
          <p>
            {sector.medida === "reubicar"
              ? "La herramienta propone que la alcaldía estudie el reasentamiento de los hogares en mayor riesgo."
              : <>La herramienta propone: {sector.accion.charAt(0).toLowerCase() + sector.accion.slice(1)}</>}
          </p>
          <p className="nota">{sector.aviso}</p>
        </div>
      )}

      <Narracion clave={`${consulta.lat},${consulta.lon}`} pedir={() => api.explicar(consulta.lat, consulta.lon)}
        etiqueta="Explícamelo fácil (QVAC)" titulo="En palabras sencillas" />

      <Consejos c={consulta} />

      <button className="btn-secundario" onClick={onReportar}>¿Ves un problema aquí? Repórtalo</button>
    </div>
  );
}

// --- Preguntas -------------------------------------------------------------------------------------------------

function Preguntas({ preguntas }: { preguntas: PreguntaFrecuente[] }) {
  const [texto, setTexto] = useState("");
  const [r, setR] = useState<Respuesta | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preguntar = (e: React.FormEvent) => {
    e.preventDefault();
    if (texto.trim().length < 3) return;
    setCargando(true);
    setError(null);
    api.preguntar(texto).then(setR).catch((x) => setError(String(x.message ?? x))).finally(() => setCargando(false));
  };
  return (
    <div>
      <h2>Pregúntale a la app</h2>
      <form className="form-pregunta" onSubmit={preguntar}>
        <input value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={300}
          placeholder="Ej.: ¿qué hago si se me agrieta la pared?" aria-label="Tu pregunta" />
        <button className="btn-principal" disabled={cargando || texto.trim().length < 3}>
          {cargando ? "Buscando…" : "Preguntar"}
        </button>
      </form>
      <p className="nota">
        Las respuestas están escritas y revisadas de antemano: la app solo elige cuál corresponde, primero por
        palabras clave y, si no reconoce ninguna, con QVAC en este equipo. Tu pregunta no se guarda.
      </p>
      {error && <p className="nota error-suave">{error}</p>}
      {r && (
        <div className="tarjeta respuesta">
          {r.aviso_urgente && <p className="alerta-urgente">{r.aviso_urgente}</p>}
          {r.pregunta && <strong>{r.pregunta}</strong>}
          <p>{r.respuesta}</p>
          <div className="origen">
            {r.elegida_por === "qvac" && r.clave
              ? <><span className="chip-qvac">QVAC · local</span> reconoció el tema de tu pregunta{r.latencia_s ? ` en ${r.latencia_s.toLocaleString("es-CO")} s` : ""}.</>
              : r.clave
                ? <><span className="chip-base">Palabras clave</span> La respuesta se encontró por las palabras de tu pregunta.</>
                : <><span className="chip-base">Sin coincidencia</span> {r.motivo ?? "No se reconoció el tema."}</>}
          </div>
        </div>
      )}
      <h3>Preguntas frecuentes</h3>
      {preguntas.map((p) => (
        <details key={p.clave} className="consejo">
          <summary>{p.pregunta}</summary>
          <p>{p.respuesta}</p>
        </details>
      ))}
    </div>
  );
}

// --- Reportar --------------------------------------------------------------------------------------------------

function Reportar({ punto, onCreado }: { punto: Punto | null; onCreado: (codigo: string) => void }) {
  const [tipo, setTipo] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [creado, setCreado] = useState<ReporteCreado | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (creado) {
    return (
      <div className="tarjeta reporte-creado">
        {creado.aviso_urgente && <p className="alerta-urgente">{creado.aviso_urgente}</p>}
        <span className="nota">Tu código de reporte</span>
        <div className="codigo">{creado.codigo}</div>
        <p>Guárdalo para ver en qué va tu reporte en la pestaña «Mi reporte».</p>
        <ul className="datos-construccion">
          <li><span>Tipo</span><b>{creado.nombre_tipo}</b></li>
          <li><span>Clasificado por</span><b>{creado.tipo_elegido_por === "persona" ? "Ti"
            : creado.tipo_elegido_por === "qvac" ? "QVAC (local)" : "Palabras clave"}</b></li>
          {creado.sector && <li><span>Sector</span><b>{creado.sector}</b></li>}
          <li><span>Recibido</span><b>{fechaHora(creado.creado_en)}</b></li>
        </ul>
        {creado.datos_retirados > 0 && (
          <p className="nota">
            Se retiraron {creado.datos_retirados} dato(s) personal(es) de la descripción (teléfonos, correos o
            documentos) antes de guardarla.
          </p>
        )}
        <div className="fila-botones">
          <button className="btn-secundario" onClick={() => onCreado(creado.codigo)}>Ver estado</button>
          <button className="btn-secundario" onClick={() => {
            setCreado(null);
            setDescripcion("");
            setTipo("");
          }}>Hacer otro reporte</button>
        </div>
      </div>
    );
  }

  const enviar = (e: React.FormEvent) => {
    e.preventDefault();
    if (!punto) return;
    setEnviando(true);
    setError(null);
    api.reportar({ lat: punto.lat, lon: punto.lon, tipo: tipo || null, descripcion })
      .then(setCreado).catch((x) => setError(String(x.message ?? x))).finally(() => setEnviando(false));
  };

  return (
    <form className="form-reporte" onSubmit={enviar}>
      <h2>Reportar un problema</h2>
      <p className={punto ? "nota" : "nota error-suave"}>
        {punto ? "Ubicación: el punto negro del mapa. Toca el mapa para moverlo."
          : "Primero toca el mapa donde está el problema, o usa tu ubicación en «Mi riesgo»."}
      </p>
      <label>
        ¿Qué pasa?
        <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
          <option value="">No sé: que la app lo clasifique (QVAC)</option>
          {Object.entries(TIPOS_REPORTE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <label>
        Cuéntalo con tus palabras
        <textarea value={descripcion} onChange={(e) => setDescripcion(e.target.value)} maxLength={600} rows={4}
          placeholder="Ej.: el caño de la esquina está lleno de basura y cuando llueve se rebosa." />
        <span className="contador">{descripcion.length}/600</span>
      </label>
      <p className="nota">
        No pedimos tu nombre ni tu teléfono. Si escribes alguno, se borra antes de guardar. Esto no es una línea de
        emergencias: si hay personas en peligro, llama al 123.
      </p>
      {error && <p className="nota error-suave">{error}</p>}
      <button className="btn-principal" disabled={!punto || enviando || descripcion.trim().length < 5}>
        {enviando ? "Enviando…" : "Enviar reporte"}
      </button>
    </form>
  );
}

// --- Seguimiento -----------------------------------------------------------------------------------------------

const PASOS = ["recibido", "en_revision", "atendido"] as const;

function MiReporte({ codigoInicial }: { codigoInicial: string }) {
  const [codigo, setCodigo] = useState(codigoInicial);
  const [s, setS] = useState<Seguimiento | null>(null);
  const [error, setError] = useState<string | null>(null);
  const buscar = (c: string) => {
    setError(null);
    setS(null);
    api.seguimiento(c).then(setS).catch((x) => setError(String(x.message ?? x)));
  };
  useEffect(() => {
    if (codigoInicial) buscar(codigoInicial);
  }, [codigoInicial]);
  const paso = s ? PASOS.indexOf(s.estado as (typeof PASOS)[number]) : -1;
  return (
    <div>
      <h2>¿En qué va mi reporte?</h2>
      <form className="form-pregunta" onSubmit={(e) => {
        e.preventDefault();
        buscar(codigo);
      }}>
        <input value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase())} placeholder="R-XXXXXX"
          aria-label="Código del reporte" maxLength={10} />
        <button className="btn-principal" disabled={codigo.trim().length < 4}>Buscar</button>
      </form>
      {error && <p className="nota error-suave">{error}</p>}
      {s && (
        <div className="tarjeta">
          <div className="tarjeta-cab"><b>{s.codigo}</b><span>{s.nombre_tipo}</span></div>
          {s.estado === "descartado" ? (
            <p>La oficina revisó el reporte y lo marcó como descartado.</p>
          ) : (
            <ol className="pasos">
              {PASOS.map((p, i) => (
                <li key={p} className={i <= paso ? "hecho" : ""}>
                  {p === "recibido" ? "Recibido" : p === "en_revision" ? "En revisión" : "Atendido"}
                </li>
              ))}
            </ol>
          )}
          <p className="nota">Enviado: {fechaHora(s.creado_en)} · Última actualización: {fechaHora(s.actualizado_en)}</p>
        </div>
      )}
    </div>
  );
}

// --- Vista -----------------------------------------------------------------------------------------------------

export default function Ciudadano() {
  const [estado, setEstado] = useState<EstadoDatos | null>(null);
  const [amenazas, setAmenazas] = useState<GeoJSONAmenazas | null>(null);
  const [sectores, setSectores] = useState<Sector[]>([]);
  const [preguntas, setPreguntas] = useState<PreguntaFrecuente[]>([]);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);

  const [pestana, setPestana] = useState<Pestana>("riesgo");
  const [punto, setPunto] = useState<Punto | null>(null);
  const [consulta, setConsulta] = useState<Consulta | null>(null);
  const [consultando, setConsultando] = useState(false);
  const [errorConsulta, setErrorConsulta] = useState<string | null>(null);
  const [buscandoGps, setBuscandoGps] = useState(false);
  const [codigo, setCodigo] = useState("");

  useEffect(() => {
    Promise.all([api.estado(), api.amenazas(), api.sectores(), api.preguntas()])
      .then(([e, a, s, p]) => {
        setEstado(e);
        setAmenazas(a);
        setSectores(s);
        setPreguntas(p);
      })
      .catch((x) => setErrorCarga(String(x.message ?? x)));
  }, []);

  useEffect(() => {
    if (!punto) return;
    let vigente = true;
    setConsultando(true);
    setErrorConsulta(null);
    api.consulta(punto.lat, punto.lon)
      .then((c) => vigente && setConsulta(c))
      .catch((x) => {
        if (!vigente) return;
        setConsulta(null);
        setErrorConsulta(String(x.message ?? x));
      })
      .finally(() => vigente && setConsultando(false));
    return () => {
      vigente = false;
    };
  }, [punto]);

  const elegirPunto = (p: Punto) => {
    setPunto(p);
    if (pestana === "preguntas" || pestana === "seguimiento") setPestana("riesgo");
  };

  const PESTANAS: [Pestana, string][] = [
    ["riesgo", "Mi riesgo"], ["preguntas", "Preguntas"], ["reportar", "Reportar"], ["seguimiento", "Mi reporte"],
  ];

  return (
    <div className="app ciudadano">
      <header className="cabecera">
        <div>
          <h1>Barranquilla <span>Previene</span></h1>
          <p>Conoce el riesgo donde vives y avisa de los problemas de tu barrio</p>
        </div>
        {estado?.es_demo && (
          <div className="aviso-demo" title={estado.nota ?? ""}>
            <b>DEMOSTRACIÓN</b>
            <span>Zonas y casas inventadas</span>
          </div>
        )}
        <EstadoQVAC />
        <a className="btn-claro" href="/alcaldia">Vista alcaldía</a>
      </header>

      <div className="franja-emergencia" role="note">
        ¿Emergencia ahora? Llama al <b>123</b>. Esta app no reemplaza la línea de emergencias.
      </div>

      {errorCarga && <div className="error">No se pudieron cargar los datos: {errorCarga}.</div>}

      <main className="cuerpo">
        <aside className="panel">
          <nav className="pestanas" role="tablist">
            {PESTANAS.map(([k, v]) => (
              <button key={k} role="tab" aria-selected={pestana === k} className={pestana === k ? "activo" : ""}
                onClick={() => setPestana(k)}>{v}</button>
            ))}
          </nav>

          {pestana === "riesgo" && (
            <>
              <ElegirLugar sectores={sectores} onPunto={elegirPunto} buscando={buscandoGps}
                setBuscando={setBuscandoGps} />
              <MiRiesgo consulta={consulta} cargando={consultando} error={errorConsulta}
                onReportar={() => setPestana("reportar")} />
            </>
          )}
          {pestana === "preguntas" && <Preguntas preguntas={preguntas} />}
          {pestana === "reportar" && (
            <Reportar punto={punto} onCreado={(c) => {
              setCodigo(c);
              setPestana("seguimiento");
            }} />
          )}
          {pestana === "seguimiento" && <MiReporte codigoInicial={codigo} />}
        </aside>

        <div className="zona-mapa">
          <MapaCiudadano amenazas={amenazas} punto={punto} onPunto={elegirPunto} />
          <div className="leyenda-mapa">
            <strong>Zonas de amenaza</strong>
            <div className="leyenda-niveles">
              {(["inundacion", "deslizamiento", "incendio"] as const).map((t) => (
                <span key={t} className="leyenda-item">
                  <svg width="22" height="10" aria-hidden>
                    <line x1="1" y1="5" x2="21" y2="5" stroke="#1d3349" strokeWidth="2.4"
                      strokeDasharray={TRAZO_TIPO[t]?.replace(" ", ",") ?? undefined} />
                  </svg>
                  {NOMBRE_TIPO[t]}
                </span>
              ))}
            </div>
            <small>Más oscuro, amenaza más alta. Toca el mapa para consultar un lugar.</small>
          </div>
        </div>
      </main>
    </div>
  );
}
