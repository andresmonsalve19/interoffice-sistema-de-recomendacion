import { isAbsolute } from 'node:path';
import { esDsnValido, esVersionValida } from '@interoffice/shared/errores-remotos';
import { CORREO_COMERCIAL } from '@interoffice/shared';
import { leerSecretosDeArchivos } from '@interoffice/shared/secretos-en-archivo';
import { z } from 'zod';
import { fichaDePush } from './aviso-kuma.js';

/**
 * Variables secretas que también pueden venir en un archivo (`<NOMBRE>_FILE`, un secreto de
 * Docker): así no se ven en `docker inspect` (docs/03 §8 P4).
 */
export const SECRETOS_EN_ARCHIVO = [
  'DATABASE_URL',
  'SMTP_URL',
  'OPENAI_API_KEY',
  'BREVO_API_KEY',
] as const;

/** Los secretos del contenedor del gasto real (ADR-046): opcionales, uno malo no lo detiene. */
export const SECRETOS_COSTOS = [
  'OPENAI_COSTOS_KEY',
  'ANTHROPIC_COSTOS_KEY',
  'GOOGLE_COSTOS_CUENTA',
] as const;

/**
 * Un secreto que cumple `formato`, la marca `ninguna` del despliegue, o `false` si está mal formado
 * (se avisa en el log).
 */
const secretoCon = (formato: RegExp) =>
  z.string().transform((texto) => {
    const valor = texto.trim();
    if (valor === 'ninguna') return valor;
    return formato.test(valor) ? valor : false;
  });

const claveDeUnaLinea = secretoCon(/^\S{20,500}$/);

/** Vacía, la marca `ninguna` del despliegue o mal formada: no hay clave. */
const sinMarca = (valor: string | false | undefined): string | undefined =>
  valor === 'ninguna' || valor === false ? undefined : valor;

const esquemaEntorno = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
});

export type Entorno = z.infer<typeof esquemaEntorno>;

/**
 * El comando de embeddings (tarea 2.6) necesita además la clave de OpenAI. Solo en el entorno del
 * worker; desde la fase 5 la clave vive cifrada en la BD y se elige desde el admin (docs/04).
 */
const esquemaEntornoEmbeddings = esquemaEntorno.extend({
  OPENAI_API_KEY: z.string().trim().min(1),
});

export type EntornoEmbeddings = z.infer<typeof esquemaEntornoEmbeddings>;

/**
 * El proceso de importaciones (tarea 3.5) lee los Excel subidos de la carpeta que comparte con la
 * API (ADR-009). Ruta absoluta: la API y el worker deben ver la misma.
 */
const esquemaEntornoImportaciones = esquemaEntorno.extend({
  IMPORTACIONES_DIR: z
    .string()
    .trim()
    .refine((ruta) => isAbsolute(ruta), 'Debe ser una ruta absoluta.'),
});

export type EntornoImportaciones = z.infer<typeof esquemaEntornoImportaciones>;

/** Mailpit de infra/compose.dev.yml, visto desde la máquina (como en la API). */
export const SMTP_URL_DESARROLLO = 'smtp://localhost:1025';

/** Remitente fuera de producción (context/12 C3: falta el real). */
export const CORREO_REMITENTE_DESARROLLO = 'no-responder@interoffice.localhost';

/**
 * El proceso principal envía las cotizaciones por correo (tarea 6.3). Mismas reglas que la API:
 * en producción el servidor y el remitente son obligatorios, y fuera de una máquina local
 * (Mailpit) se exige TLS.
 */
/** Una variable que el compose pasa vacía (`${X:-}`) cuenta como ausente. */
const opcional = <T extends z.ZodType>(esquema: T) =>
  z.preprocess((valor) => (valor === '' ? undefined : valor), esquema.optional());

const esquemaEntornoCorreo = esquemaEntorno
  .extend({
    /** Sentry (8.5, ADR-034): vacío lo deja apagado. Un DSN mal escrito no deja arrancar. */
    SENTRY_DSN: opcional(z.string().refine(esDsnValido)),
    /** El commit de la imagen (node.Dockerfile); va como `release` a Sentry. */
    VERSION_APP: opcional(z.string().refine(esVersionValida)),
    SMTP_URL: z.url({ protocol: /^smtps?$/ }).optional(),
    /** Como en la API: `si` deja usar Mailpit sin TLS en producción (el Docker de desarrollo). */
    SMTP_SIN_TLS_LOCAL: z.literal('si').optional(),
    CORREO_REMITENTE: z
      .string()
      .min(3)
      .max(200)
      .regex(/^[^\r\n]+$/)
      .optional(),
    /**
     * Adónde llegan las respuestas a las cotizaciones (context/12 C3). Opcional: vacía, van al
     * correo comercial de context/01. Sirve para probar el piloto sin escribirle a Interoffice.
     */
    CORREO_RESPUESTAS: opcional(z.email().max(200)),
    /**
     * Monitor Push de Uptime Kuma del borrado de cada noche (ADR-037): su URL de push o solo la
     * ficha. Vacía lo deja apagado; una mal pegada también, con `KUMA_PUSH_RETENCION_MALA` para
     * avisarlo en el log: un monitor mal configurado no detiene las cotizaciones (y Kuma, sin
     * latidos, igual avisa).
     */
    KUMA_PUSH_RETENCION: opcional(z.string().transform((valor) => fichaDePush(valor) ?? false)),
    /**
     * Clave de la API de Brevo (etapa 8, ADR-043): el worker lee con ella el cupo de correos del
     * día. Vacía o `ninguna` (la marca del despliegue): no se lee. Mal formada (espacios, menos de
     * 4 o más de 500 caracteres): tampoco, con `BREVO_API_KEY_MALA` para avisarlo en el log, sin
     * detener el worker (las cotizaciones siguen saliendo).
     */
    BREVO_API_KEY: opcional(
      z.string().transform((valor) => (/^\S{4,500}$/.test(valor.trim()) ? valor.trim() : false)),
    ),
    /** Dónde avisar; por defecto el puerto 8080 de Caddy en la red `aviso-kuma`. Para probar en local. */
    KUMA_URL: opcional(z.url({ protocol: /^https?$/ })),
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.SMTP_URL !== undefined, {
    path: ['SMTP_URL'],
    message: 'Falta el servidor de correo',
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.CORREO_REMITENTE !== undefined, {
    path: ['CORREO_REMITENTE'],
    message: 'Falta el remitente de los correos',
  })
  .transform((e) => {
    const SMTP_URL = e.SMTP_URL ?? SMTP_URL_DESARROLLO;
    return {
      ...e,
      SMTP_URL,
      CORREO_REMITENTE: e.CORREO_REMITENTE ?? CORREO_REMITENTE_DESARROLLO,
      CORREO_RESPUESTAS: e.CORREO_RESPUESTAS ?? CORREO_COMERCIAL,
      KUMA_PUSH_RETENCION: e.KUMA_PUSH_RETENCION === false ? undefined : e.KUMA_PUSH_RETENCION,
      KUMA_PUSH_RETENCION_MALA: e.KUMA_PUSH_RETENCION === false,
      BREVO_API_KEY: e.BREVO_API_KEY === false ? undefined : e.BREVO_API_KEY,
      BREVO_API_KEY_MALA: e.BREVO_API_KEY === false,
      SMTP_EXIGE_TLS: !(
        esSmtpLocal(SMTP_URL) &&
        (e.NODE_ENV !== 'production' || e.SMTP_SIN_TLS_LOCAL === 'si')
      ),
    };
  });

export type EntornoCorreo = z.infer<typeof esquemaEntornoCorreo>;

/** ¿Mailpit o una máquina local? Solo entonces se permite SMTP sin TLS. */
export function esSmtpLocal(url: string): boolean {
  const host = new URL(url).hostname;
  return ['localhost', '127.0.0.1', '[::1]', 'mailpit'].includes(host);
}

export function leerEntornoCorreo(variables: NodeJS.ProcessEnv = process.env): EntornoCorreo {
  return validar(esquemaEntornoCorreo, variables);
}

export function leerEntorno(variables: NodeJS.ProcessEnv = process.env): Entorno {
  return validar(esquemaEntorno, variables);
}

export function leerEntornoEmbeddings(
  variables: NodeJS.ProcessEnv = process.env,
): EntornoEmbeddings {
  return validar(esquemaEntornoEmbeddings, variables);
}

export function leerEntornoImportaciones(
  variables: NodeJS.ProcessEnv = process.env,
): EntornoImportaciones {
  return validar(esquemaEntornoImportaciones, variables);
}

/**
 * El contenedor del gasto real de la IA (ADR-046): la BD, Sentry y las claves de los proveedores.
 * Las claves de administrador de OpenAI y Anthropic, la cuenta de servicio de Google en base64 y la
 * tabla de la exportación de la facturación. Vacías o `ninguna`: ese proveedor no se lee. Mal
 * formadas (o un archivo que no se puede leer): tampoco, con su nombre en `COSTOS_MALAS` para
 * avisarlo en el log, sin detener el contenedor.
 */
const esquemaEntornoCostos = esquemaEntorno
  .extend({
    SENTRY_DSN: opcional(z.string().refine(esDsnValido)),
    VERSION_APP: opcional(z.string().refine(esVersionValida)),
    OPENAI_COSTOS_KEY: opcional(claveDeUnaLinea),
    ANTHROPIC_COSTOS_KEY: opcional(claveDeUnaLinea),
    GOOGLE_COSTOS_CUENTA: opcional(secretoCon(/^[A-Za-z0-9+/=]{100,8000}$/)),
    GOOGLE_COSTOS_TABLA: opcional(secretoCon(/^[\w.-]{1,1200}$/)),
  })
  .transform((e) => ({
    ...e,
    OPENAI_COSTOS_KEY: sinMarca(e.OPENAI_COSTOS_KEY),
    ANTHROPIC_COSTOS_KEY: sinMarca(e.ANTHROPIC_COSTOS_KEY),
    GOOGLE_COSTOS_CUENTA: sinMarca(e.GOOGLE_COSTOS_CUENTA),
    GOOGLE_COSTOS_TABLA: sinMarca(e.GOOGLE_COSTOS_TABLA),
    COSTOS_MALAS: (['OPENAI_COSTOS_KEY', 'ANTHROPIC_COSTOS_KEY', 'GOOGLE_COSTOS_CUENTA'] as const)
      .filter((nombre) => e[nombre] === false)
      .map(String),
  }));

export type EntornoCostos = z.infer<typeof esquemaEntornoCostos>;

export function leerEntornoCostos(variables: NodeJS.ProcessEnv = process.env): EntornoCostos {
  // Cada secreto aparte: uno que no se puede leer (varias líneas, muy grande) se trata como mal
  // formado y no tumba el contenedor.
  const ilegibles: string[] = [];
  let resueltas: NodeJS.ProcessEnv = { ...variables };
  for (const nombre of SECRETOS_COSTOS) {
    try {
      resueltas = leerSecretosDeArchivos(resueltas, [nombre]);
    } catch {
      ilegibles.push(nombre);
      delete resueltas[nombre];
      delete resueltas[`${nombre}_FILE`];
    }
  }
  const entorno = validar(esquemaEntornoCostos, resueltas);
  return { ...entorno, COSTOS_MALAS: [...new Set([...entorno.COSTOS_MALAS, ...ilegibles])] };
}

function validar<T extends z.ZodType>(esquema: T, variables: NodeJS.ProcessEnv): z.infer<T> {
  const resultado = esquema.safeParse(leerSecretosDeArchivos(variables, SECRETOS_EN_ARCHIVO));
  if (!resultado.success) {
    // Solo nombres de variables: nunca se imprimen valores (pueden ser secretos).
    const campos = resultado.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Variables de entorno inválidas o faltantes: ${campos}`);
  }
  return resultado.data;
}
