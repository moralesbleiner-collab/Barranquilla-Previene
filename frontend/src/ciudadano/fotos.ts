/** Fotos de un reporte, preparadas en el celular antes de enviarlas.
 *
 * Se redibujan en un lienzo y se guardan como JPEG nuevo de hasta 1.600 px: así pesan poco (unos 200-400 KB, bien
 * para datos móviles) y no llevan los metadatos de la cámara (ubicación GPS, modelo del celular, fecha). El servidor
 * los vuelve a quitar por si acaso. La orientación de la foto se respeta (se aplica antes de redibujar). */

export const MAX_FOTOS = 3;
const LADO_MAX = 1600;
const BYTES_MAX = 1_300_000;

export type FotoLista = { b64: string; url: string; bytes: number };

function cargarImagen(archivo: Blob): Promise<HTMLImageElement> {
  return new Promise((ok, mal) => {
    const url = URL.createObjectURL(archivo);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); ok(img); };
    img.onerror = () => { URL.revokeObjectURL(url); mal(new Error("no se pudo abrir")); };
    img.src = url;
  });
}

const aBlob = (lienzo: HTMLCanvasElement, calidad: number) =>
  new Promise<Blob | null>((ok) => lienzo.toBlob(ok, "image/jpeg", calidad));

function aBase64(blob: Blob): Promise<string> {
  return new Promise((ok, mal) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",", 2)[1] ?? "");
    r.onerror = () => mal(r.error);
    r.readAsDataURL(blob);
  });
}

export async function prepararFoto(archivo: File): Promise<FotoLista> {
  if (archivo.type && !archivo.type.startsWith("image/")) throw new Error("Ese archivo no es una foto.");
  let fuente: ImageBitmap | HTMLImageElement;
  try {
    fuente = await createImageBitmap(archivo, { imageOrientation: "from-image" });
  } catch {
    try {
      fuente = await cargarImagen(archivo);
    } catch {
      throw new Error("No se pudo abrir esa foto (formato no compatible). Tómala con la cámara desde aquí o elige otra.");
    }
  }
  const escala = Math.min(1, LADO_MAX / Math.max(fuente.width, fuente.height));
  const lienzo = document.createElement("canvas");
  lienzo.width = Math.max(1, Math.round(fuente.width * escala));
  lienzo.height = Math.max(1, Math.round(fuente.height * escala));
  const ctx = lienzo.getContext("2d");
  if (!ctx) throw new Error("Este navegador no puede preparar la foto.");
  ctx.drawImage(fuente, 0, 0, lienzo.width, lienzo.height);
  if ("close" in fuente) fuente.close();
  let blob = await aBlob(lienzo, 0.82);
  if (blob && blob.size > BYTES_MAX) blob = await aBlob(lienzo, 0.6);
  if (!blob || blob.size > BYTES_MAX) throw new Error("La foto quedó muy pesada. Intenta con otra.");
  return { b64: await aBase64(blob), url: URL.createObjectURL(blob), bytes: blob.size };
}
