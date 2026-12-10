/**
 * Grabación de voz para reportar: micrófono → WAV mono de 16 kHz en base64, el formato que espera Whisper.
 * El audio sale del celular solo para transcribirlo en el servidor de la app (QVAC); allí no se guarda.
 */
export const MAX_SEGUNDOS = 30;
const TASA = 16000;

export const vozPosible = () =>
  window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && "AudioContext" in window;

export class Grabadora {
  private ctx: AudioContext | null = null;
  private flujo: MediaStream | null = null;
  private nodo: ScriptProcessorNode | null = null;
  private trozos: Float32Array[] = [];
  private tasa = 48000;
  /** Tras detener: true si el micrófono entregó huecos de silencio absoluto en medio de la voz. */
  cortes = false;

  async iniciar() {
    this.trozos = [];
    this.flujo = await navigator.mediaDevices.getUserMedia({
      // Sin el procesado del navegador: la supresión de ruido y la cancelación de eco deforman la voz (más aún si el
      // equipo ya trae su propio filtro, como Acer Purified Voice) y Whisper entiende peor. El volumen se ajusta después.
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    this.ctx = new AudioContext();
    this.tasa = this.ctx.sampleRate;
    const fuente = this.ctx.createMediaStreamSource(this.flujo);
    // ScriptProcessor está en desuso pero funciona en todos los navegadores sin archivos extra.
    this.nodo = this.ctx.createScriptProcessor(4096, 1, 1);
    this.nodo.onaudioprocess = (e) => this.trozos.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    fuente.connect(this.nodo);
    this.nodo.connect(this.ctx.destination);
  }

  cancelar() {
    this.nodo?.disconnect();
    this.flujo?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => undefined);
    this.nodo = null;
    this.flujo = null;
    this.ctx = null;
  }

  /** Detiene y devuelve el WAV en base64 (o null si no se grabó voz). */
  async detener(): Promise<string | null> {
    this.cancelar();
    const total = this.trozos.reduce((n, t) => n + t.length, 0);
    if (total < this.tasa / 2) return null; // menos de medio segundo
    const todo = new Float32Array(total);
    let i = 0;
    for (const t of this.trozos) {
      todo.set(t, i);
      i += t.length;
    }
    this.trozos = [];
    this.cortes = huecosDeSilencio(todo, this.tasa) >= 0.15;
    const voz = recortarSilencio(await remuestrear(todo, this.tasa, TASA), TASA);
    return voz ? wavBase64(normalizar(voz), TASA) : null;
  }
}

/** Segundos de silencio digital (muestras exactamente en cero, en tramos de 50 ms o más) entre la primera y la
 * última voz. Un micrófono real nunca da cero exacto: lo producen filtros de ruido «con IA» del equipo o audífonos
 * que apagan el audio entre palabras, y se comen el inicio y el final de las palabras. */
function huecosDeSilencio(x: Float32Array, tasa: number): number {
  let ini = 0;
  while (ini < x.length && Math.abs(x[ini]) < 1e-3) ini++;
  let fin = x.length - 1;
  while (fin > ini && Math.abs(x[fin]) < 1e-3) fin--;
  const minimo = Math.round(tasa * 0.05);
  let total = 0;
  let racha = 0;
  for (let i = ini; i <= fin; i++) {
    if (x[i] === 0) {
      racha++;
    } else {
      if (racha >= minimo) total += racha;
      racha = 0;
    }
  }
  return total / tasa;
}

/** Cambia a 16 kHz con el remuestreador del navegador (con filtro antialias de calidad). Sin OfflineAudioContext,
 * promedia bloques. */
async function remuestrear(x: Float32Array, de: number, a: number): Promise<Float32Array> {
  if (de === a) return x;
  try {
    const n = Math.ceil((x.length * a) / de);
    const ctx = new OfflineAudioContext(1, n, a);
    const b = ctx.createBuffer(1, x.length, de);
    b.getChannelData(0).set(x);
    const f = ctx.createBufferSource();
    f.buffer = b;
    f.connect(ctx.destination);
    f.start();
    return (await ctx.startRendering()).getChannelData(0);
  } catch {
    return reducir(x, de, a);
  }
}

/** Quita el silencio del principio y del final (Whisper inventa frases con el silencio). null si no hay voz. */
function recortarSilencio(x: Float32Array, tasa: number): Float32Array | null {
  const ventana = Math.round(tasa * 0.03);
  const energias: number[] = [];
  for (let i = 0; i + ventana <= x.length; i += ventana) {
    let s = 0;
    for (let k = i; k < i + ventana; k++) s += x[k] * x[k];
    energias.push(Math.sqrt(s / ventana));
  }
  if (!energias.length) return null;
  const orden = [...energias].sort((p, q) => p - q);
  const ruido = orden[Math.floor(orden.length * 0.1)];
  const pico = orden[orden.length - 1];
  if (pico < 0.003) return null; // solo silencio
  const umbral = ruido + (pico - ruido) * 0.08;
  const primero = energias.findIndex((e) => e > umbral);
  let ultimo = energias.length - 1;
  while (ultimo > primero && energias[ultimo] <= umbral) ultimo--;
  const margen = Math.round(tasa * 0.25);
  const ini = Math.max(0, primero * ventana - margen);
  const fin = Math.min(x.length, (ultimo + 1) * ventana + margen);
  return fin - ini >= tasa * 0.4 ? x.subarray(ini, fin) : null;
}

/** Sube el volumen hasta un pico de 0,9 (sin pasar de ×20, ya sin el control de volumen del navegador). */
function normalizar(x: Float32Array): Float32Array {
  let pico = 0;
  for (let i = 0; i < x.length; i++) pico = Math.max(pico, Math.abs(x[i]));
  if (pico === 0) return x;
  const g = Math.min(20, 0.9 / pico);
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i] * g;
  return y;
}

/** Baja la tasa de muestreo promediando bloques (sirve de filtro sencillo contra el aliasing). */
function reducir(x: Float32Array, de: number, a: number): Float32Array {
  if (de === a) return x;
  const razon = de / a;
  const out = new Float32Array(Math.floor(x.length / razon));
  for (let j = 0; j < out.length; j++) {
    const ini = Math.floor(j * razon);
    const fin = Math.min(x.length, Math.floor((j + 1) * razon));
    let s = 0;
    for (let k = ini; k < fin; k++) s += x[k];
    out[j] = s / Math.max(1, fin - ini);
  }
  return out;
}

function wavBase64(x: Float32Array, tasa: number): string {
  const datos = x.length * 2;
  const b = new DataView(new ArrayBuffer(44 + datos));
  const txt = (o: number, s: string) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  txt(0, "RIFF");
  b.setUint32(4, 36 + datos, true);
  txt(8, "WAVE");
  txt(12, "fmt ");
  b.setUint32(16, 16, true);
  b.setUint16(20, 1, true); // PCM
  b.setUint16(22, 1, true); // mono
  b.setUint32(24, tasa, true);
  b.setUint32(28, tasa * 2, true);
  b.setUint16(32, 2, true);
  b.setUint16(34, 16, true);
  txt(36, "data");
  b.setUint32(40, datos, true);
  for (let i = 0; i < x.length; i++) {
    const v = Math.max(-1, Math.min(1, x[i]));
    b.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  const bytes = new Uint8Array(b.buffer);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
