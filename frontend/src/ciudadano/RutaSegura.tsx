import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { apiRutaSegura } from "../api_ayuda";
import type { LugaresSeguros, PerfilRuta, RespuestaRutaSegura } from "../api_ayuda";
import { CATEGORIA_AYUDA, distancia } from "../componentes/PuntosAyuda";
import { useConfigMapa } from "../atlas/config";
import { enBarranquilla, routingAdapter, type LugarBuscado } from "../maps/RoutingProvider";
import type { DestinoMapa } from "../maps/MapProvider";
import type { Aviso, LugarGuardado } from "../tipos";
import type { Punto } from "./Comunidad";
import { BotonCerrar, useDeslizarParaCerrar, useEscape } from "../componentes/cierre";
import { resumenReportesEnVia } from "../maps/reportesEnVia";
import "./ruta_segura.css";

/** Lo que el mapa dibuja: las rutas (la elegida resaltada), el origen exacto y el destino. */
export interface DibujoRuta {
  rutas: RespuestaRutaSegura["rutas"];
  origen: Punto | null;
  destino: DestinoMapa | null;
}

type TipoOrigen = "gps" | "lugar" | "mapa" | "busqueda";
export interface Origen { p: Punto; nombre: string; detalle?: string | null; tipo: TipoOrigen; lugarId?: string }
/** refugio: elegido de «Refugios seguros» (o propuesto en una evacuación). */
export interface Destino { p: Punto; nombre: string; detalle?: string; sigla?: string; color?: string; refugio?: boolean }
/** Ruta pedida desde otra pantalla (p. ej. «¿A dónde ir?» en Inicio): se calcula en cuanto se abre el panel. */
export interface RutaInicial { n: number; origen: Origen; destino: Destino; perfil?: PerfilRuta }
const claveViaje = (o: Origen, d: Destino) => `${o.p.lat},${o.p.lon}>${d.p.lat},${d.p.lon}`;
type Campo = "de" | "a";

const CLAVE_RECIENTES = "previene.rutas.recientes";
/** Hasta esta distancia, un refugio se propone a pie; cualquier otro destino, en carro con el tráfico actual. */
const MAX_A_PIE_M = 1200;

function metrosEntre(a: Punto, b: Punto): number {
  const r = Math.PI / 180;
  const x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  const y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6371000;
}

/** A pie solo para un refugio de evacuación cercano (≤ 1,2 km); lugares guardados, direcciones y destinos lejanos,
 *  en carro, para ver el tiempo real de traslado a esta hora. */
function perfilPorDefecto(origen: Origen | null, destino: Destino | null): PerfilRuta {
  if (!origen || !destino) return "walking";
  return destino.refugio && metrosEntre(origen.p, destino.p) <= MAX_A_PIE_M ? "walking" : "driving";
}
const MAX_RECIENTES = 5;

function leerRecientes(): Destino[] {
  try {
    const x = JSON.parse(localStorage.getItem(CLAVE_RECIENTES) ?? "[]");
    return Array.isArray(x) ? x.filter((d) => d?.p && typeof d.p.lat === "number").slice(0, MAX_RECIENTES) : [];
  } catch {
    return [];
  }
}

/** Los destinos recientes se guardan solo en este celular. */
function guardarReciente(d: Destino) {
  const otros = leerRecientes().filter((x) => Math.abs(x.p.lat - d.p.lat) > 1e-5 || Math.abs(x.p.lon - d.p.lon) > 1e-5);
  try {
    localStorage.setItem(CLAVE_RECIENTES, JSON.stringify([d, ...otros].slice(0, MAX_RECIENTES)));
  } catch {
    /* almacenamiento lleno o bloqueado: no pasa nada */
  }
}

function ubicacionActual(): Promise<Punto> {
  return new Promise((ok, falla) => {
    if (!navigator.geolocation) return falla(new Error("Este navegador no permite usar tu ubicación."));
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => falla(new Error("No se pudo obtener tu ubicación.")),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  });
}

/** Encabezado de contexto. Pide evacuar con la misma regla del servidor (modo emergencia): lluvia sobre el umbral de
 *  la zona, lluvia fuerte en zona expuesta o alerta oficial. */
function contexto(a: Aviso | null, escenario: boolean): { urgente: boolean; texto: string } | null {
  if (!a) return null;
  const sim = escenario ? "Simulación · " : "";
  if (a.estado === "rojo") return { urgente: true, texto: `${sim}Evacuación recomendada · Alerta oficial en tu zona` };
  if (a.estado === "naranja")
    return { urgente: true, texto: `${sim}Evacuación recomendada · ${a.motivo.includes("umbral") ? "Lluvia sobre el umbral en tu zona" : "Lluvia fuerte en tu zona"}` };
  if (a.estado === "gris") return { urgente: false, texto: "Sin pronóstico vigente · Consulta rutas preventivas" };
  return { urgente: false, texto: `${sim}Sin alerta activa en tu ubicación · Consulta rutas preventivas` };
}

const Escudo = () => (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 3 5 5.8v5.4c0 4.4 2.9 8.3 7 9.8 4.1-1.5 7-5.4 7-9.8V5.8z" /><path d="m9 12 2.2 2.2L15.5 10" />
  </svg>
);
const Pin = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="9" r="2.5" />
  </svg>
);
const Gps = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <circle cx="12" cy="12" r="3.5" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" /><circle cx="12" cy="12" r="7" />
  </svg>
);
const Reloj = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" />
  </svg>
);

/** Barra de búsqueda sobre el dock inferior: abre «Introduce tu ruta». */
export function BarraRutaSegura({ onAbrir, oculta = false }: { onAbrir: () => void; oculta?: boolean }) {
  // Se oculta en su sitio (opacidad) al abrir el panel: nunca cambia de posición.
  return (
    <button type="button" className={`barra-ruta tp-glass${oculta ? " oculta" : ""}`} onClick={onAbrir} aria-haspopup="dialog"
      aria-hidden={oculta || undefined} tabIndex={oculta ? -1 : undefined}>
      <Escudo /><span>¿A dónde vas?</span>
    </button>
  );
}

function sigla(categoria?: string) {
  const c = categoria ? CATEGORIA_AYUDA[categoria as keyof typeof CATEGORIA_AYUDA] : undefined;
  return c ? { sigla: c.sigla, color: c.color } : {};
}

export default function RutaSegura({ lugares, avisos, escenario, toque, sel, onSel, onDibujo, onCerrar, inicial = null, alerta = null }: {
  lugares: LugarGuardado[];
  avisos: Aviso[];
  escenario: boolean;
  /** Último toque en el mapa mientras el panel está abierto (n cambia en cada toque). */
  toque: { p: Punto; n: number } | null;
  sel: string | null;
  onSel: (id: string | null) => void;
  onDibujo: (d: DibujoRuta | null) => void;
  onCerrar: () => void;
  inicial?: RutaInicial | null;
  /** Alerta de la alcaldía que abrió esta ruta (campana, banner o notificación): manda sobre el pronóstico. */
  alerta?: { titulo: string; nivel: number } | null;
}) {
  const [cfg] = useConfigMapa();
  const rutas = useMemo(() => routingAdapter(cfg), [cfg]);
  const [origen, setOrigen] = useState<Origen | null>(inicial?.origen ?? null);
  const [destino, setDestino] = useState<Destino | null>(inicial?.destino ?? null);
  const [buscandoGps, setBuscandoGps] = useState(false);
  const [errorOrigen, setErrorOrigen] = useState<string | null>(null);
  const [activo, setActivo] = useState<Campo | null>(inicial ? null : "a");
  const [texto, setTexto] = useState<Record<Campo, string>>({ de: "", a: "" });
  const [resultados, setResultados] = useState<LugarBuscado[] | null>(null);
  const [eligiendo, setEligiendo] = useState<Campo | null>(null);
  const [lista, setLista] = useState<"refugios" | "guardadas">("refugios");
  const [seguros, setSeguros] = useState<LugaresSeguros | null>(null);
  const [avisoOrigen, setAvisoOrigen] = useState<Aviso | null>(null);
  // El modo lo propone el tipo de viaje; si la persona lo cambia, se respeta hasta que cambie el origen o el destino.
  const [perfilElegido, setPerfilElegido] = useState<{ viaje: string; perfil: PerfilRuta } | null>(
    inicial?.perfil ? { viaje: claveViaje(inicial.origen, inicial.destino), perfil: inicial.perfil } : null);
  const [res, setRes] = useState<RespuestaRutaSegura | null>(null);
  const [calculando, setCalculando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recientes, setRecientes] = useState<Destino[]>(leerRecientes);
  const viaje = origen && destino ? claveViaje(origen, destino) : "";
  const perfil = perfilElegido?.viaje === viaje ? perfilElegido.perfil : perfilPorDefecto(origen, destino);
  const autoElegido = useRef(false);
  const entradaA = useRef<HTMLInputElement>(null);

  /** Fija el origen y busca su dirección (para mostrarla bajo «Mi ubicación» o el punto tocado). */
  const fijarOrigen = (o: Origen) => {
    setErrorOrigen(null);
    setOrigen(o);
    if (o.tipo === "gps" || o.tipo === "mapa") {
      rutas.reverseGeocode(o.p.lon, o.p.lat).then((d) => d && setOrigen((x) => (x && x.p === o.p ? { ...x, detalle: d } : x)));
    }
  };

  // Origen: la ubicación del celular, solo si está en Barranquilla. Nunca una coordenada por defecto.
  const usarGps = () => {
    setBuscandoGps(true);
    ubicacionActual()
      .then((p) => {
        if (!enBarranquilla(p)) throw new Error("Tu ubicación está fuera de Barranquilla.");
        fijarOrigen({ p, nombre: "Mi ubicación", detalle: null, tipo: "gps" });
      })
      .catch((e: Error) => setErrorOrigen(`${e.message} Elige un lugar guardado o marca el origen en el mapa.`))
      .finally(() => setBuscandoGps(false));
  };
  // Con una ruta pedida desde Inicio el origen ya es el lugar guardado: no se pide el GPS.
  useEffect(() => {
    if (!inicial) usarGps();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ¿Hay alerta en el origen? Los lugares guardados ya están evaluados; otro punto se evalúa sin guardarlo.
  useEffect(() => {
    setAvisoOrigen(null);
    if (!origen) return;
    if (origen.lugarId) {
      setAvisoOrigen(avisos.find((a) => a.id === origen.lugarId) ?? null);
      return;
    }
    let vivo = true;
    api.evaluar([{ id: "ruta-origen", nombre: origen.nombre, lat: origen.p.lat, lon: origen.p.lon }])
      .then((ev) => vivo && setAvisoOrigen(ev.avisos[0] ?? null))
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [origen?.p, origen?.lugarId, avisos]); // eslint-disable-line react-hooks/exhaustive-deps

  // Refugios seguros cerca del origen: hospitales, colegios y CAI fuera de toda zona de amenaza, del mismo lado de
  // las vías rápidas cuando hay alguno.
  useEffect(() => {
    setSeguros(null);
    if (!origen) return;
    let vivo = true;
    apiRutaSegura.lugares(origen.p).then((s) => vivo && setSeguros(s)).catch((e) => vivo && setError(e.message));
    return () => {
      vivo = false;
    };
  }, [origen?.p]); // eslint-disable-line react-hooks/exhaustive-deps

  const ctx = alerta && alerta.nivel !== 3
    ? { urgente: alerta.nivel === 2, texto: `${alerta.nivel === 2 ? "Evacuación recomendada" : "Alerta preventiva"} · ${alerta.titulo} (Alcaldía)` }
    : contexto(avisoOrigen, escenario);

  // Con evacuación recomendada se propone de una vez la ruta al refugio seguro más cercano.
  useEffect(() => {
    if (ctx?.urgente && seguros?.puntos[0] && !destino && !autoElegido.current) {
      autoElegido.current = true;
      const p = seguros.puntos[0];
      elegirDestino({ p: { lat: p.lat, lon: p.lon }, nombre: p.nombre ?? p.rotulo, detalle: p.rotulo, ...sigla(p.categoria), refugio: true });
    }
  }, [ctx?.urgente, seguros, destino]); // eslint-disable-line react-hooks/exhaustive-deps

  // Rutas: 1 principal (la más segura) y hasta 2 alternativas.
  useEffect(() => {
    setRes(null);
    onSel(null);
    if (!origen || !destino) return;
    let vivo = true;
    setCalculando(true);
    setError(null);
    rutas.fetchRoutes(origen.p, destino.p, perfil)
      .then((r) => {
        if (!vivo) return;
        setRes(r);
        onSel(r.rutas[0]?.id ?? null);
        if (r.origen_fuera_de_calle) setErrorOrigen(r.motivo ?? "El origen no está cerca de una calle.");
        else if (!r.disponible) setError(r.motivo ?? "No se encontró una ruta.");
      })
      .catch((e) => vivo && setError(e.message))
      .finally(() => vivo && setCalculando(false));
    return () => {
      vivo = false;
    };
  }, [origen?.p, destino?.p, perfil, rutas]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    onDibujo({ rutas: res?.rutas ?? [], origen: origen?.p ?? null,
      destino: destino ? { ...destino.p, sigla: destino.sigla, color: destino.color } : null });
  }, [res, origen?.p, destino]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDibujo(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Pin en el mapa: el siguiente toque fija el origen o el destino.
  useEffect(() => {
    if (!toque || !eligiendo) return;
    if (!enBarranquilla(toque.p)) {
      setError("Ese punto está fuera de Barranquilla.");
    } else if (eligiendo === "de") {
      fijarOrigen({ p: toque.p, nombre: "Punto en el mapa", tipo: "mapa" });
    } else {
      const d: Destino = { p: toque.p, nombre: "Punto en el mapa" };
      elegirDestino(d);
      rutas.reverseGeocode(toque.p.lon, toque.p.lat).then((x) => x && setDestino((y) => (y?.p === d.p ? { ...y, detalle: x } : y)));
    }
    setEligiendo(null);
  }, [toque?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  // Autocompletado del campo activo, con sesgo hacia el origen.
  const consulta = activo ? texto[activo].trim() : "";
  useEffect(() => {
    if (consulta.length < 3) {
      setResultados(null);
      return;
    }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      rutas.searchPlaces(consulta, origen?.p ?? null, ctl.signal).then((r) => !ctl.signal.aborted && setResultados(r));
    }, rutas.esperaMs);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [consulta, rutas]); // eslint-disable-line react-hooks/exhaustive-deps

  function elegirDestino(d: Destino) {
    setDestino(d);
    setActivo(null);
    setTexto((t) => ({ ...t, a: "" }));
    setError(null);
    if (d.nombre !== "Punto en el mapa") {
      guardarReciente(d);
      setRecientes(leerRecientes());
    }
  }

  const elegirResultado = async (x: LugarBuscado) => {
    const r = x.placeId && rutas.resolver ? await rutas.resolver(x) : x;
    if (!r || !Number.isFinite(r.lat) || !enBarranquilla({ lat: r.lat, lon: r.lon })) {
      setError("No se pudo ubicar ese lugar en Barranquilla. Prueba otro resultado o fíjalo en el mapa.");
      return;
    }
    if (activo === "de") {
      fijarOrigen({ p: { lat: r.lat, lon: r.lon }, nombre: r.nombre, detalle: r.detalle, tipo: "busqueda" });
      setTexto((t) => ({ ...t, de: "" }));
      setActivo(destino ? null : "a");
    } else {
      elegirDestino({ p: { lat: r.lat, lon: r.lon }, nombre: r.nombre, detalle: r.detalle, ...sigla(r.categoria) });
    }
  };

  const elegirLugarComoOrigen = (l: LugarGuardado) => {
    fijarOrigen({ p: { lat: l.lat, lon: l.lon }, nombre: l.nombre, detalle: "Lugar guardado", tipo: "lugar", lugarId: l.id });
    setActivo(destino ? null : "a");
  };

  const editar = (c: Campo) => {
    setActivo(c);
    setResultados(null);
    if (c === "a") setTimeout(() => entradaA.current?.focus(), 0);
  };

  // Escape: primero cancela «toca el mapa para fijar…»; después cierra el panel.
  useEscape(true, onCerrar);
  useEscape(!!eligiendo, () => setEligiendo(null));
  const deslizar = useDeslizarParaCerrar(onCerrar);

  const rutaSel = res?.rutas.find((r) => r.id === sel) ?? null;
  const viendoRutas = !!destino && activo === null;

  if (eligiendo) {
    return (
      <div className="rs-elegir tp-glass tp-glass--flota" role="status">
        <Pin /> Toca el mapa para fijar {eligiendo === "de" ? "el origen" : "el destino"}
        <button type="button" className="tp-button-text" onClick={() => setEligiendo(null)}>Cancelar</button>
      </div>
    );
  }

  const fila = (clave: string, icono: React.ReactNode, titulo: string, detalle: string | undefined | null, accion: () => void,
    extra?: React.ReactNode) => (
    <li key={clave}>
      <button type="button" className="rs-lugar" onClick={accion}>
        <span className="rs-icono">{icono}</span>
        <span className="rs-texto"><b>{titulo}</b>{detalle && <small>{detalle}</small>}</span>
        {extra}
      </button>
    </li>
  );

  const sugerenciasDe = (
    <ul className="rs-lista">
      {consulta.length >= 3 ? (
        resultados === null ? <li className="rs-vacio">Buscando…</li>
          : resultados.length === 0 ? <li className="rs-vacio">Sin resultados para «{consulta}».</li>
            : resultados.map((r) => fila(r.id, r.categoria ? <span className="rs-sigla" style={{ ["--color-ayuda" as string]: sigla(r.categoria).color }}>{sigla(r.categoria).sigla}</span> : <Pin />,
              r.nombre, r.detalle, () => elegirResultado(r)))
      ) : (
        <>
          {fila("gps", <Gps />, "Mi ubicación", buscandoGps ? "Buscando tu ubicación…" : "Usar el GPS del celular", () => {
            usarGps();
            setActivo(destino ? null : "a");
          })}
          {lugares.map((l) => fila(l.id, <Pin />, l.nombre, "Lugar guardado", () => elegirLugarComoOrigen(l)))}
          {fila("mapa", <Pin />, "Elegir en el mapa", "Toca el punto exacto de salida", () => setEligiendo("de"))}
        </>
      )}
    </ul>
  );

  const sugerenciasA = consulta.length >= 3 ? (
    <ul className="rs-lista">
      {resultados === null ? <li className="rs-vacio">Buscando…</li>
        : resultados.length === 0 ? <li className="rs-vacio">Sin resultados para «{consulta}». Prueba con el pin del mapa.</li>
          : resultados.map((r) => fila(r.id, r.categoria ? <span className="rs-sigla" style={{ ["--color-ayuda" as string]: sigla(r.categoria).color }}>{sigla(r.categoria).sigla}</span> : <Pin />,
            r.nombre, r.detalle, () => elegirResultado(r)))}
    </ul>
  ) : (
    <>
      <div className="cz-pestanas cz-pestanas--hoja" role="tablist" aria-label="Destinos sugeridos">
        {([["refugios", "Refugios seguros"], ["guardadas", "Guardadas"]] as const).map(([k, v]) => (
          <button key={k} type="button" role="tab" aria-selected={lista === k} className={lista === k ? "activo" : ""}
            onClick={() => setLista(k)}>{v}</button>
        ))}
      </div>
      {lista === "refugios" ? (
        <ul className="rs-lista">
          {!origen && <li className="rs-vacio">Elige el origen para ver los refugios seguros más cercanos.</li>}
          {origen && !seguros && <li className="rs-vacio">Buscando refugios seguros…</li>}
          {seguros?.puntos.map((p) => {
            const c = CATEGORIA_AYUDA[p.categoria] ?? { sigla: "?", color: "#526C8A" };
            return fila(p.id, <span className="rs-sigla" style={{ ["--color-ayuda" as string]: c.color }}>{c.sigla}</span>,
              p.nombre ?? p.rotulo, `${p.rotulo.replace(/\s*\(.*\)$/, "")} · ${distancia(p.distancia_m ?? 0)} en línea recta`,
              () => elegirDestino({ p: { lat: p.lat, lon: p.lon }, nombre: p.nombre ?? p.rotulo, detalle: p.rotulo, sigla: c.sigla, color: c.color,
                refugio: true }),
              <span className="rs-insignia">Fuera de zona de riesgo</span>);
          })}
          {seguros && !seguros.puntos.length && <li className="rs-vacio">No hay refugios registrados cerca.</li>}
        </ul>
      ) : (
        <ul className="rs-lista">
          {lugares.map((l) => fila(`l-${l.id}`, <Pin />, l.nombre, "Lugar guardado",
            () => elegirDestino({ p: { lat: l.lat, lon: l.lon }, nombre: l.nombre, detalle: "Lugar guardado" })))}
          {recientes.map((d, k) => fila(`r-${k}`, <Reloj />, d.nombre, d.detalle ?? "Destino reciente", () => elegirDestino(d)))}
          {!lugares.length && !recientes.length && <li className="rs-vacio">Aún no tienes lugares guardados ni destinos recientes.</li>}
        </ul>
      )}
    </>
  );

  return (
    <section className={`ruta-segura tp-glass tp-glass--flota${viendoRutas ? " con-rutas" : ""}`} role="dialog" aria-label="Introduce tu ruta"
      data-encuadre="auto" {...deslizar}>
      <header className="rs-cab">
        <h2>{viendoRutas ? "Ruta segura" : "Introduce tu ruta"}</h2>
        <BotonCerrar onClick={onCerrar} etiqueta="Cerrar la ruta" />
      </header>

      <div className="rs-campos">
        <div className={`rs-campo${activo === "de" ? " activo" : ""}`}>
          <span className="rs-punto origen" aria-hidden />
          {activo === "de" ? (
            <input autoFocus type="search" value={texto.de} placeholder="Escribe una dirección o un lugar" aria-label="Origen"
              onChange={(e) => setTexto((t) => ({ ...t, de: e.target.value }))} />
          ) : (
            <button type="button" className="rs-campo-valor" onClick={() => editar("de")} aria-label="Cambiar el origen">
              <span className="rs-etq">De</span>
              <b>{origen?.nombre ?? (buscandoGps ? "Buscando tu ubicación…" : "Elige el origen")}</b>
              {origen?.detalle && <small>{origen.detalle}</small>}
            </button>
          )}
          <button type="button" className="rs-pin" onClick={() => setEligiendo("de")} aria-label="Marcar el origen en el mapa"><Pin /></button>
        </div>
        <div className={`rs-campo${activo === "a" ? " activo" : ""}`}>
          <span className="rs-punto destino" aria-hidden />
          {activo === "a" || !destino ? (
            <input ref={entradaA} autoFocus={activo === "a"} type="search" value={texto.a} placeholder="¿A dónde vas?"
              aria-label="Destino" onFocus={() => setActivo("a")} onChange={(e) => setTexto((t) => ({ ...t, a: e.target.value }))} />
          ) : (
            <button type="button" className="rs-campo-valor" onClick={() => editar("a")} aria-label="Cambiar el destino">
              <span className="rs-etq">A</span>
              <b>{destino.nombre}</b>
              {destino.detalle && <small>{destino.detalle}</small>}
            </button>
          )}
          <button type="button" className="rs-pin" onClick={() => setEligiendo("a")} aria-label="Marcar el destino en el mapa"><Pin /></button>
        </div>
      </div>
      {errorOrigen && <p className="rs-nota error-suave">{errorOrigen}</p>}

      {activo === "de" && sugerenciasDe}
      {activo === "a" && sugerenciasA}

      {viendoRutas && (
        <>
          {ctx ? (
            <p className={`rs-contexto ${ctx.urgente ? "urgente" : "calma"}`} role={ctx.urgente ? "alert" : undefined}>{ctx.texto}</p>
          ) : origen && <p className="rs-contexto calma">Revisando la lluvia en el origen…</p>}
          {res?.destino_en_zona && (
            <p className="rs-advertencia" role="alert">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                strokeLinejoin="round" aria-hidden><path d="M12 3.5 2.5 20h19z" /><path d="M12 10v4.5M12 17.2v.3" /></svg>
              Este destino está dentro de una zona de amenaza
              <small>{res.destino_en_zona.nombre_tipo} · nivel {res.destino_en_zona.nivel}</small>
            </p>
          )}
          <div className="cz-pestanas cz-pestanas--hoja rs-perfil" role="tablist" aria-label="Cómo te mueves">
            {([["walking", "A pie"], ["driving", "En carro"]] as [PerfilRuta, string][]).map(([k, v]) => (
              <button key={k} type="button" role="tab" aria-selected={perfil === k} className={perfil === k ? "activo" : ""}
                onClick={() => setPerfilElegido({ viaje, perfil: k })}>{v}</button>
            ))}
          </div>
          {calculando && <p className="rs-vacio">Calculando la ruta más segura…</p>}
          {res?.aviso && <p className="rs-advertencia">{res.aviso}</p>}
          {res && res.rutas.length > 0 && (
            <ul className="rs-rutas">
              {res.rutas.map((r) => (
                <li key={r.id}>
                  <button type="button" className={`rs-ruta${r.id === sel ? " activa" : ""}`} aria-pressed={r.id === sel}
                    onClick={() => onSel(r.id)}>
                    <span className="rs-ruta-nombre">{r.etiqueta}</span>
                    <span className="rs-ruta-datos">{r.minutos} min<small>{distancia(r.distancia_m)}</small></span>
                    <span className="rs-insignia">{r.insignia.texto}</span>
                    {r.detalle && <span className="rs-ruta-detalle">{r.detalle}</span>}
                    {!!r.trafico_min && <span className="rs-ruta-demora">Tráfico actual +{r.trafico_min} min</span>}
                    {/* Qué incidente es y cuánto suma; el marcador está sobre la ruta elegida en el mapa. */}
                    {resumenReportesEnVia(r.reportes_en_via) ? (
                      <span className="rs-ruta-demora rs-reportes-via">{resumenReportesEnVia(r.reportes_en_via)}</span>
                    ) : !!r.retraso_reportes_min && (
                      <span className="rs-ruta-demora">Reportes en la vía +{r.retraso_reportes_min} min</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {res?.rutas.length === 1 && res.fuente !== "local" && (
            <p className="rs-nota">El proveedor de mapas solo encontró este camino directo.</p>
          )}
          {res?.disponible && res.fuente && res.fuente !== "local" && (
            <p className="rs-fuente">Trayectos © {res.fuente === "google" ? "Google" : "Mapbox"} · evaluados con zonas, arroyos y reportes</p>
          )}
          {res?.fuente === "local" && perfil === "driving" && (
            <p className="rs-nota">Sin conexión con el proveedor de mapas: se muestra la ruta a pie por las calles de OpenStreetMap.</p>
          )}
          {rutaSel && rutaSel.reportes_cercanos > 0 && (
            <p className="rs-nota">Hay {rutaSel.reportes_cercanos} reporte{rutaSel.reportes_cercanos > 1 ? "s" : ""} ciudadano{rutaSel.reportes_cercanos > 1 ? "s" : ""} activo{rutaSel.reportes_cercanos > 1 ? "s" : ""} a menos de 45 m de esta ruta.</p>
          )}
        </>
      )}

      {error && <p className="rs-nota error-suave">{error}</p>}
    </section>
  );
}
