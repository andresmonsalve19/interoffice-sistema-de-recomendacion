import sharp from 'sharp';
import { ErrorApi } from '../comun/error-api.js';

/** Tope de una imagen subida (docs/03 §2). */
export const TOPE_IMAGEN = 5 * 1024 * 1024;

/** Tipos que se aceptan como cuerpo de la subida: solo fotos comunes, nada de SVG ni TIFF. */
export const TIPOS_IMAGEN = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Lado mayor de la imagen guardada: suficiente para la tarjeta y el detalle del producto. */
export const LADO_MAXIMO = 1600;

/** Tope de píxeles al decodificar (una "bomba" de 50.000 × 50.000 no llega a la memoria). */
const PIXELES_MAXIMOS = 40_000_000;

// libvips guarda en caché lo que procesa: la API no repite imágenes, así que no sirve.
sharp.cache(false);

type Formato = 'jpeg' | 'png' | 'webp';

/** El formato por los primeros bytes (*magic bytes*), sin creerle al `Content-Type`. */
export function formatoPorFirma(datos: Buffer): Formato | null {
  if (datos.length >= 3 && datos[0] === 0xff && datos[1] === 0xd8 && datos[2] === 0xff) {
    return 'jpeg';
  }
  if (datos.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'png';
  }
  if (
    datos.length >= 12 &&
    datos.toString('latin1', 0, 4) === 'RIFF' &&
    datos.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

const imagenInvalida = () =>
  new ErrorApi(400, 'imagen_invalida', 'El archivo no es una imagen JPG, PNG o WebP válida.');

/** Como mucho 2 imágenes a la vez y 4 en espera (sharp usa los hilos de libuv). */
const SIMULTANEAS = 2;
const EN_ESPERA = 4;
/** Respuesta cuando hay demasiadas imágenes en proceso (aquí o leyéndose en app.ts). */
export const MENSAJE_OCUPADO = 'Hay muchas imágenes en proceso. Intente de nuevo.';

let ocupadas = 0;
const cola: (() => void)[] = [];

async function turno<T>(trabajo: () => Promise<T>): Promise<T> {
  if (ocupadas >= SIMULTANEAS) {
    if (cola.length >= EN_ESPERA) {
      throw new ErrorApi(503, 'servicio_ocupado', MENSAJE_OCUPADO);
    }
    await new Promise<void>((listo) => cola.push(listo));
  } else {
    ocupadas++;
  }
  try {
    return await trabajo();
  } finally {
    const siguiente = cola.shift();
    if (siguiente) siguiente();
    else ocupadas--;
  }
}

/**
 * Recodifica la imagen a WebP (docs/03 §2): se decodifica y se vuelve a armar desde los
 * píxeles, así que no sobrevive nada del archivo original (EXIF con la ubicación, perfiles,
 * datos escondidos). Se gira según la orientación de la cámara y se achica a `LADO_MAXIMO`.
 */
export async function recodificarImagen(datos: Buffer): Promise<Buffer> {
  const formato = formatoPorFirma(datos);
  if (!formato || datos.length > TOPE_IMAGEN) throw imagenInvalida();
  return turno(async () => {
    try {
      // 'error' y no 'warning' (el valor por defecto): una foto real con una advertencia menor
      // pasa; lo que no sean píxeles se descarta al recodificar.
      const imagen = sharp(datos, { limitInputPixels: PIXELES_MAXIMOS, failOn: 'error' });
      const meta = await imagen.metadata();
      // libvips detecta el formato por su cuenta: debe coincidir con la firma.
      if (meta.format !== formato) throw imagenInvalida();
      return await imagen
        .rotate()
        .resize({
          width: LADO_MAXIMO,
          height: LADO_MAXIMO,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 82 })
        .toBuffer();
    } catch (error) {
      if (error instanceof ErrorApi) throw error;
      throw imagenInvalida();
    }
  });
}
