import { isAbsolute, relative, resolve } from 'node:path';
import { z } from 'zod';

/** 32 bytes en base64 (`openssl rand -base64 32`): la clave de AES-256-GCM. */
const claveMaestra = z
  .string()
  .regex(/^[A-Za-z0-9+/]{43}=$/)
  .transform((texto) => Buffer.from(texto, 'base64'));

/** Origen del panel en desarrollo (`next dev --port 3002` de apps/admin). */
export const ADMIN_ORIGEN_DESARROLLO = 'http://localhost:3002';

/** Imágenes de los productos en desarrollo, relativas al directorio de trabajo (gitignore). */
export const IMAGENES_DIR_DESARROLLO = 'uploads/imagenes';

/** Excel subidos para importar, en desarrollo (gitignore). El worker debe ver la misma carpeta. */
export const IMPORTACIONES_DIR_DESARROLLO = 'uploads/importaciones';

const LOCALES = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Origen del panel admin (`https://admin.ejemplo.com`), sin ruta ni barra final: los cambios
 * del admin solo se aceptan con esa cabecera `Origin` (CSRF, docs/03 §12). HTTPS salvo en
 * una máquina local.
 */
const origen = z.url().refine(
  (texto) => {
    // Zod corre el refine aunque z.url() haya fallado: no se puede asumir una URL válida.
    if (!URL.canParse(texto)) return false;
    const url = new URL(texto);
    return (
      url.origin === texto &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && LOCALES.has(url.hostname)))
    );
  },
  { message: 'Debe ser un origen (esquema, host y puerto), con HTTPS fuera de localhost' },
);

/** Variables de entorno de la API, validadas al arrancar (falla rápido si falta algo). */
const esquemaEntorno = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PUERTO: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    /** Cifra los secretos TOTP del admin y, desde la fase 5, las claves de IA (docs/03 §2). */
    MASTER_KEY: claveMaestra,
    /** Versión de MASTER_KEY: se guarda junto a cada dato cifrado para poder rotarla. */
    MASTER_KEY_VERSION: z.coerce.number().int().min(1).max(32767).default(1),
    /** Obligatorio en producción; en desarrollo y pruebas, el de `next dev`. */
    ADMIN_ORIGEN: origen.optional(),
    /** Carpeta de las imágenes de los productos (volumen del VPS, docs/02). Ruta absoluta. */
    IMAGENES_DIR: z
      .string()
      .min(1)
      .refine(isAbsolute, { message: 'Debe ser una ruta absoluta' })
      .optional(),
    /**
     * Carpeta de los Excel subidos (tarea 3.5), compartida con el worker de importaciones, que
     * los lee y los borra (ADR-009). Ruta absoluta; fuera de las imágenes.
     */
    IMPORTACIONES_DIR: z
      .string()
      .min(1)
      .refine(isAbsolute, { message: 'Debe ser una ruta absoluta' })
      .optional(),
  })
  .refine(
    // La de las pruebas es de ceros: si se copia a producción, el cifrado no protege nada.
    (entorno) => entorno.NODE_ENV !== 'production' || new Set(entorno.MASTER_KEY).size >= 16,
    { path: ['MASTER_KEY'], message: 'Clave maestra débil' },
  )
  .refine(
    // Sin valor por defecto en producción: falla al arrancar y no con un 403 en cada cambio.
    // Se acepta http://localhost porque el Docker de desarrollo corre en modo producción.
    (entorno) => entorno.NODE_ENV !== 'production' || entorno.ADMIN_ORIGEN !== undefined,
    { path: ['ADMIN_ORIGEN'], message: 'Falta el origen del panel' },
  )
  .refine(
    // En producción, en el volumen: dentro del contenedor el código es de solo lectura.
    (entorno) => entorno.NODE_ENV !== 'production' || entorno.IMAGENES_DIR !== undefined,
    { path: ['IMAGENES_DIR'], message: 'Falta la carpeta de las imágenes' },
  )
  .refine(
    (entorno) => entorno.NODE_ENV !== 'production' || entorno.IMPORTACIONES_DIR !== undefined,
    { path: ['IMPORTACIONES_DIR'], message: 'Falta la carpeta de las importaciones' },
  )
  .transform((entorno) => ({
    ...entorno,
    ADMIN_ORIGEN: entorno.ADMIN_ORIGEN ?? ADMIN_ORIGEN_DESARROLLO,
    IMAGENES_DIR: entorno.IMAGENES_DIR ?? resolve(IMAGENES_DIR_DESARROLLO),
    IMPORTACIONES_DIR: entorno.IMPORTACIONES_DIR ?? resolve(IMPORTACIONES_DIR_DESARROLLO),
  }))
  // Las imágenes se sirven; los Excel (con datos personales) no: ninguna carpeta dentro de la
  // otra (auditoría de la 3.5).
  .refine(
    (entorno) =>
      !dentroDe(entorno.IMAGENES_DIR, entorno.IMPORTACIONES_DIR) &&
      !dentroDe(entorno.IMPORTACIONES_DIR, entorno.IMAGENES_DIR),
    { path: ['IMPORTACIONES_DIR'], message: 'No puede estar dentro de IMAGENES_DIR ni contenerla' },
  );

/** ¿`ruta` es `carpeta` o está dentro de ella? */
function dentroDe(carpeta: string, ruta: string): boolean {
  const camino = relative(resolve(carpeta), resolve(ruta));
  return camino === '' || (!camino.startsWith('..') && !isAbsolute(camino));
}

export type Entorno = z.output<typeof esquemaEntorno>;

export function leerEntorno(variables: NodeJS.ProcessEnv = process.env): Entorno {
  const resultado = esquemaEntorno.safeParse(variables);
  if (!resultado.success) {
    // Solo nombres de variables: nunca se imprimen valores (pueden ser secretos).
    const campos = [...new Set(resultado.error.issues.map((i) => i.path.join('.')))].join(', ');
    throw new Error(`Variables de entorno inválidas o faltantes: ${campos}`);
  }
  return resultado.data;
}
