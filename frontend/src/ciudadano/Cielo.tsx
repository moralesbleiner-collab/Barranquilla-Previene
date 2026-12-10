/** Fondo del inicio ciudadano: un cielo que sigue el tiempo del lugar elegido (despejado, nublado, lluvia, tormenta)
 * y la hora en Barranquilla (amanecer, día, atardecer, noche). Es decoración: no da información que no esté ya en
 * el bloque de estado, va con aria-hidden y respeta «reducir movimiento». Los datos salen del mismo pronóstico de
 * Open-Meteo que usa el aviso (lluvia, nubosidad y luz del día de la hora actual). Sin pronóstico, no hay cielo. */
import type { Aviso } from "../tipos";

export type TipoCielo = "despejado" | "parcial" | "nublado" | "lluvia" | "tormenta";
export type Momento = "amanecer" | "dia" | "atardecer" | "noche";
export type Cielo = { cielo: TipoCielo; momento: Momento; oscuro: boolean };

const horaBogota = (d: Date) =>
  Number(new Intl.DateTimeFormat("es-CO", { hour: "numeric", hourCycle: "h23", timeZone: "America/Bogota" }).format(d));

const TIPOS: TipoCielo[] = ["despejado", "parcial", "nublado", "lluvia", "tormenta"];
const MOMENTOS: Momento[] = ["amanecer", "dia", "atardecer", "noche"];

/** Para la demo: ?cielo=lluvia-noche fuerza un cielo (solo el fondo; el aviso no cambia). */
function cieloForzado(): Cielo | null {
  const [t, m] = (new URLSearchParams(window.location.search).get("cielo") ?? "").split("-") as [TipoCielo, Momento?];
  if (!TIPOS.includes(t)) return null;
  const momento = m && MOMENTOS.includes(m) ? m : "dia";
  return { cielo: t, momento, oscuro: momento === "noche" || t === "tormenta" };
}

export function leerCielo(a: Aviso | null, ahora = new Date()): Cielo | null {
  const serie = a?.lluvia?.lugar;
  if (!serie || !serie.length) return null;
  const forzado = cieloForzado();
  if (forzado) return forzado;
  const h0 = serie[0];
  const lluviaYa = Math.max(...serie.slice(0, 2).map((h) => h.mm));
  let cielo: TipoCielo;
  if (lluviaYa >= 8) cielo = "tormenta";
  else if (lluviaYa >= 0.2) cielo = "lluvia";
  else if (h0.nubes != null) cielo = h0.nubes >= 75 ? "nublado" : h0.nubes >= 30 ? "parcial" : "despejado";
  else cielo = (h0.prob ?? 0) >= 60 ? "nublado" : "despejado";

  const hora = horaBogota(ahora);
  const hayLuz = h0.dia ?? (hora >= 6 && hora < 18);
  const momento: Momento = !hayLuz ? "noche" : hora <= 6 ? "amanecer" : hora >= 17 ? "atardecer" : "dia";
  return { cielo, momento, oscuro: momento === "noche" || cielo === "tormenta" };
}

/** Cantidad de bancos de bruma (nubes desenfocadas) según el tipo de cielo. */
const BRUMA: Record<TipoCielo, number> = { despejado: 1, parcial: 3, nublado: 6, lluvia: 6, tormenta: 6 };

export function FondoCielo({ c }: { c: Cielo }) {
  const lluvia = c.cielo === "lluvia" || c.cielo === "tormenta";
  return (
    <div className={`cielo cielo--${c.cielo} cielo--${c.momento}`} aria-hidden>
      {/* Luz difusa del sol o de la luna: sin disco, solo el resplandor que tiñe el cielo. */}
      <span className="cielo-luz" />
      {c.momento === "noche" && !lluvia && c.cielo !== "nublado" && <span className="cielo-estrellas" />}
      {Array.from({ length: BRUMA[c.cielo] }, (_, i) => <span key={i} className={`cielo-bruma cielo-bruma--${i + 1}`} />)}
      {lluvia && <><span className="cielo-lluvia cielo-lluvia--lejos" /><span className="cielo-lluvia" /></>}
      {c.cielo === "tormenta" && <span className="cielo-relampago" />}
    </div>
  );
}
