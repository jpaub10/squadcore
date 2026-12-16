// 🖼️ Prepara una imagen antes de cifrarla y enviarla P2P:
// - GIF: intacto (conserva la animación).
// - Resto (JPG, PNG, WEBP, HEIC/AVIF si el navegador los decodifica…): se gira según EXIF, se limita
//   a 2560 px de lado y se recodifica a WEBP (o JPEG). Así pesa mucho menos (envío más rápido) y se
//   borran los metadatos (ubicación GPS, modelo del teléfono…).
// - Si recodificar no ahorra nada (p. ej. una captura PNG ya pequeña), se envía el original.
import { perfPrefs } from "./perf";
const MAX_SIDE = 2560;
const MAX_INPUT = 60 * 1024 * 1024;

export async function prepareImage(f: File, maxSide = Math.min(MAX_SIDE, perfPrefs().imgMax || MAX_SIDE), maxGif = 25 * 1024 * 1024): Promise<Blob> {
  if (f.size > MAX_INPUT) throw new Error("La imagen pesa demasiado (máx. 60 MB)");
  const head = new Uint8Array(await f.slice(0, 12).arrayBuffer());
  const isGif = head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46;
  if (isGif) {
    if (f.size > maxGif) throw new Error(`El GIF pesa demasiado (máx. ${Math.round(maxGif / 1048576)} MB)`);
    return f;
  }
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
  } catch {
    throw new Error(/heic|heif/i.test(f.type || f.name) ? "Este dispositivo no puede abrir fotos HEIC: compártela como JPG (Ajustes › Cámara › Formatos › Más compatible)" : "No se pudo leer la imagen (formato no soportado)");
  }
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * s));
  const h = Math.max(1, Math.round(bmp.height * s));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const enc = (type: string, q: number) => new Promise<Blob | null>((r) => c.toBlob(r, type, q));
  let out = await enc("image/webp", 0.86);
  if (!out || out.type !== "image/webp") out = await enc("image/jpeg", 0.88);
  if (!out) throw new Error("No se pudo procesar la imagen");
  const known = /^image\/(png|jpeg|webp)$/.test(f.type);
  // original ya óptimo y sin redimensionar: mejor mandarlo tal cual (sin pérdida)… salvo JPEG, que
  // puede llevar GPS en EXIF: ese se recodifica siempre.
  if (known && s === 1 && f.type !== "image/jpeg" && out.size >= f.size) return f;
  return out;
}
