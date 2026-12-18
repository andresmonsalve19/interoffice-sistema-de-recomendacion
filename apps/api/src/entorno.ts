import { isIP } from 'node:net';
import { isAbsolute, relative, resolve } from 'node:path';
import { fichaDePush } from '@interoffice/shared/aviso-kuma';
import { esDsnValido, esVersionValida } from '@interoffice/shared/errores-remotos';
import { leerSecretosDeArchivos } from '@interoffice/shared/secretos-en-archivo';
import { z } from 'zod';

/**
 * Variables secretas que también pueden venir en un archivo (`<NOMBRE>_FILE`, un secreto de
 * Docker): así no se ven en `docker inspect` (docs/03 §8 P4).
 */
export const SECRETOS_EN_ARCHIVO = [
  'DATABASE_URL',
  'MASTER_KEY',
  'TURNSTILE_SECRET',
  'SMTP_URL',
] as const;

/**
 * Las variables del proceso con los secretos leídos de sus archivos. Para las consolas que leen
 * variables sueltas; la API usa `leerEntorno`, que ya lo hace. Lanza un error con el nombre de
 * la variable (nunca el valor) si un archivo falta o está mal.
 */
export function variablesConSecretos(
  variables: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return leerSecretosDeArchivos(variables, SECRETOS_EN_ARCHIVO);
}

/** Etiquetas AUD de Cloudflare Access, separadas por comas. */
const audsAccess = z
  .string()
  .transform((texto) => texto.split(',').map((aud) => aud.trim()))
  .pipe(
    z
      .array(z.string().regex(/^[0-9a-f]{32,128}$/))
      .min(1)
      .max(4),
  );

/** Dominios de correo separados por comas (`interoffice.com.co,otro.co`), en minúsculas. */
const dominiosCorreo = z
  .string()
  .transform((texto) => texto.split(',').map((d) => d.trim().toLowerCase().replace(/^@/, '')))
  .pipe(
    z
      .array(z.string().regex(/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/))
      .min(1)
      .max(10),
  );

/** Una variable que el compose pasa vacía (`${X:-}`) cuenta como ausente. */
const opcional = <T extends z.ZodType>(esquema: T) =>
  z.preprocess((valor) => (valor === '' ? undefined : valor), esquema.optional());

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

/** Origen de la web del cliente en desarrollo (`next dev --port 3000` de apps/web). */
export const WEB_ORIGEN_DESARROLLO = 'http://localhost:3000';

/** Mailpit de infra/compose.dev.yml, visto desde la máquina (docs/07). */
export const SMTP_URL_DESARROLLO = 'smtp://localhost:1025';

/** Remitente de los correos fuera de producción (context/12 C3: falta el real). */
export const CORREO_REMITENTE_DESARROLLO = 'no-responder@interoffice.localhost';

/**
 * Clave secreta de prueba de Cloudflare Turnstile que siempre aprueba
 * (developers.cloudflare.com/turnstile/troubleshooting/testing).
 */
export const TURNSTILE_SECRETO_PRUEBA = '1x0000000000000000000000000000000AA';

/** Las claves de prueba de Turnstile: `1x…`, `2x…` y `3x…` seguidas de ceros. */
export function esSecretoTurnstileDePrueba(secreto: string): boolean {
  return /^[123]x0{31}A{2}$/.test(secreto);
}

const LOCALES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Proxies de confianza fuera de producción: la máquina local y las redes privadas. */
export const PROXY_CONFIABLE_DESARROLLO = ['loopback', 'uniquelocal'];

/** Los grupos de direcciones con nombre que entiende Fastify (proxy-addr). */
const PROXIES_CON_NOMBRE = new Set(['loopback', 'linklocal', 'uniquelocal']);

/** ¿Una IP, un rango CIDR o uno de los grupos con nombre? */
function esProxyValido(texto: string): boolean {
  if (PROXIES_CON_NOMBRE.has(texto)) return true;
  const partes = texto.split('/');
  const version = isIP(partes[0] ?? '');
  if (version === 0 || partes.length > 2) return false;
  const prefijo = partes[1];
  if (prefijo === undefined) return true;
  return /^\d{1,3}$/.test(prefijo) && Number(prefijo) <= (version === 4 ? 32 : 128);
}

/**
 * En producción, solo IP o rangos acotados: nada de grupos con nombre ni rangos amplios (menos
 * de /16 en IPv4 o de /64 en IPv6), que abarcarían otros contenedores o redes.
 */
export function esProxyAcotado(texto: string): boolean {
  if (PROXIES_CON_NOMBRE.has(texto)) return false;
  const [ip = '', prefijo] = texto.split('/');
  if (prefijo === undefined) return true;
  return Number(prefijo) >= (isIP(ip) === 4 ? 16 : 64);
}

/**
 * Quién puede decir la IP del cliente con X-Forwarded-For (docs/03 §8 P5): IP, rangos CIDR o
 * `loopback`, `linklocal` y `uniquelocal`, separados por comas. En producción, la IP fija de
 * Caddy en la red del borde (infra/docker-compose.yml): ningún otro contenedor puede hacerse
 * pasar por otro cliente ni saltarse los límites por IP.
 */
const proxyConfiable = z
  .string()
  .transform((texto) =>
    texto
      .split(',')
      .map((parte) => parte.trim())
      .filter((parte) => parte !== ''),
  )
  .pipe(z.array(z.string().refine(esProxyValido)).min(1).max(32));

/** ¿El origen es de una máquina local (el Docker de desarrollo corre en modo producción)? */
function esOrigenLocal(origenWeb: string): boolean {
  return LOCALES.has(new URL(origenWeb).hostname);
}

/**
 * ¿El servidor de correo es local (Mailpit)? Solo entonces se permite SMTP sin TLS: se decide
 * por el servidor, no por la web, para que un SMTP real nunca reciba el código en claro.
 */
function esSmtpLocal(url: string): boolean {
  const host = new URL(url).hostname;
  return LOCALES.has(host) || host === 'mailpit';
}

/**
 * SMTP sin TLS: solo con un servidor local y, en producción (el Docker de desarrollo corre así),
 * solo si además se pide con `SMTP_SIN_TLS_LOCAL=si`. Un host que se llame `mailpit` en un
 * servidor real no basta (auditoría de la 6.3).
 */
function permiteSmtpSinTls(entorno: {
  NODE_ENV: string;
  SMTP_URL: string;
  SMTP_SIN_TLS_LOCAL?: 'si' | undefined;
}): boolean {
  return (
    esSmtpLocal(entorno.SMTP_URL) &&
    (entorno.NODE_ENV !== 'production' || entorno.SMTP_SIN_TLS_LOCAL === 'si')
  );
}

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
    /** Obligatorio en producción; fuera de ella, `loopback,uniquelocal`. */
    PROXY_CONFIABLE: proxyConfiable.optional(),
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
    /**
     * Origen de la web del cliente: la identificación solo acepta esa cabecera `Origin` y
     * Turnstile debe venir de ese host (tarea 3.6, ADR-010). Obligatorio en producción.
     */
    WEB_ORIGEN: origen.optional(),
    /** Clave secreta de Turnstile. Obligatoria en producción; allí no vale una de prueba. */
    TURNSTILE_SECRET: z.string().min(1).max(200).optional(),
    /**
     * Servidor de correo (`smtps://usuario:clave@host:465` o `smtp://…:587`, que exige STARTTLS
     * fuera de una máquina local). Obligatorio en producción (context/12 C3: Brevo).
     */
    SMTP_URL: z.url({ protocol: /^smtps?$/ }).optional(),
    /** `si` deja usar SMTP sin TLS con Mailpit en producción (solo el Docker de desarrollo). */
    SMTP_SIN_TLS_LOCAL: z.literal('si').optional(),
    /**
     * `si` enciende el evaluador asíncrono (tarea 7.1, ADR-025): cada pocos minutos califica las
     * conversaciones terminadas con el modelo del agente EVALUADOR, y eso gasta. Apagado si falta.
     */
    EVALUADOR_ACTIVO: opcional(z.enum(['si', 'no'])),
    /**
     * `si` deja que el optimizador (7.3, ADR-027) mande al proveedor de IA los comentarios de los
     * 👎, ya sin datos personales. Apagado si falta: el aviso de privacidad debe cubrirlo antes
     * (Ley 1581, context/12 B70).
     */
    OPTIMIZADOR_COMENTARIOS: opcional(z.enum(['si', 'no'])),
    /**
     * `si` deja que el panel guarde un caso de la memoria (7.5, ADR-029) a partir de una
     * conversación: lo que escribió un cliente pasa a ser un ejemplo que va al proveedor en
     * otras conversaciones. Apagado si falta: es otra finalidad y el aviso de privacidad debe
     * cubrirla antes (Ley 1581, context/12 B72). Escribir un caso a mano no depende de esto.
     */
    MEMORIA_DESDE_CONVERSACION: opcional(z.enum(['si', 'no'])),
    /**
     * Los dominios que puede tener el correo de comercial y el de las respuestas a las
     * cotizaciones en Configuración (ADR-042, B94 punto 18). Vacío: cualquier correo, con aviso a
     * todos los admins al cambiarlo.
     */
    DOMINIOS_CORREO_EMPRESA: opcional(dominiosCorreo),
    /**
     * Cloudflare Access delante del panel (tarea 8.2, ADR-032): dominio del equipo de Zero Trust
     * (`nombre.cloudflareaccess.com`) y etiquetas AUD de la aplicación, separadas por comas. Con
     * los dos, todo `/admin-api/*` exige un JWT de Access válido. Obligatorios en producción
     * salvo con la web y el panel en localhost (el Docker de desarrollo).
     */
    ACCESS_EQUIPO: z
      .string()
      .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/)
      .optional(),
    ACCESS_AUD: audsAccess.optional(),
    /**
     * La aplicación de Access de Uptime Kuma (8.5, ADR-034), con su propia AUD: Caddy le pregunta
     * a la API (`forward_auth`) si el JWT de cada solicitud a DOMINIO_MONITOREO vale. Sin ella
     * Kuma queda cerrado. Un token del panel no abre Kuma, ni al revés.
     */
    ACCESS_AUD_MONITOREO: audsAccess.optional(),
    /** Sentry (8.5, ADR-034): vacío lo deja apagado. Un DSN mal escrito no deja arrancar. */
    SENTRY_DSN: opcional(z.string().refine(esDsnValido)),
    /**
     * Monitor Push «Chat con la IA» de Uptime Kuma (ADR-049): su URL de push o solo la ficha.
     * Cada 5 minutos la API le dice si el asesor puede responder. Vacía lo deja apagado; mal
     * pegada queda en `false` y la API arranca igual, con el monitor apagado y un aviso en el log
     * (sin la ficha): un monitor mal configurado no detiene el asesor.
     */
    KUMA_PUSH_IA: opcional(z.string().transform((valor) => fichaDePush(valor) ?? false)),
    /** Dónde avisar; por defecto el puerto 8080 de Caddy en la red `aviso-kuma`. Para probar en local. */
    KUMA_URL: opcional(z.url({ protocol: /^https?$/ })),
    /**
     * La llave pública con que se cifran las credenciales del gasto real que pega el panel
     * (ADR-047): un PEM de varias líneas, por eso va la ruta y no el contenido. Solo
     * `worker-costos` tiene la privada. Sin ella, el panel no deja conectar.
     */
    COSTOS_LLAVE_PUBLICA_FILE: opcional(
      z.string().min(1).refine(isAbsolute, { message: 'Debe ser una ruta absoluta' }),
    ),
    /** El commit de la imagen (node.Dockerfile); va como `release` a Sentry. */
    VERSION_APP: opcional(z.string().refine(esVersionValida)),
    /** Remitente de los correos (`Interoffice <no-responder@dominio>`); obligatorio en producción. */
    CORREO_REMITENTE: z
      .string()
      .min(3)
      .max(200)
      .regex(/^[^\r\n]+$/)
      .optional(),
  })
  .refine(
    // La de las pruebas es de ceros: si se copia a producción, el cifrado no protege nada.
    (entorno) => entorno.NODE_ENV !== 'production' || new Set(entorno.MASTER_KEY).size >= 16,
    { path: ['MASTER_KEY'], message: 'Clave maestra débil' },
  )
  .refine(
    // Sin valor por defecto en producción: confiar en cualquier IP privada dejaría que otro
    // contenedor dijera ser cualquier cliente.
    (entorno) => entorno.NODE_ENV !== 'production' || entorno.PROXY_CONFIABLE !== undefined,
    { path: ['PROXY_CONFIABLE'], message: 'Falta el proxy de confianza' },
  )
  .refine(
    (entorno) =>
      entorno.NODE_ENV !== 'production' || (entorno.PROXY_CONFIABLE ?? []).every(esProxyAcotado),
    { path: ['PROXY_CONFIABLE'], message: 'Proxy de confianza demasiado amplio' },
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
  .refine((entorno) => entorno.NODE_ENV !== 'production' || entorno.WEB_ORIGEN !== undefined, {
    path: ['WEB_ORIGEN'],
    message: 'Falta el origen de la web',
  })
  .refine((entorno) => entorno.NODE_ENV !== 'production' || entorno.SMTP_URL !== undefined, {
    path: ['SMTP_URL'],
    message: 'Falta el servidor de correo',
  })
  .refine(
    (entorno) => entorno.NODE_ENV !== 'production' || entorno.CORREO_REMITENTE !== undefined,
    { path: ['CORREO_REMITENTE'], message: 'Falta el remitente de los correos' },
  )
  .refine(
    // La clave de prueba aprueba cualquier token: en un servidor real, Turnstile no protegería
    // nada. Solo se acepta si la web y el panel son locales (el Docker de desarrollo).
    (entorno) =>
      entorno.NODE_ENV !== 'production' ||
      (entorno.TURNSTILE_SECRET !== undefined &&
        (!esSecretoTurnstileDePrueba(entorno.TURNSTILE_SECRET) ||
          (entorno.WEB_ORIGEN !== undefined &&
            esOrigenLocal(entorno.WEB_ORIGEN) &&
            entorno.ADMIN_ORIGEN !== undefined &&
            esOrigenLocal(entorno.ADMIN_ORIGEN)))),
    { path: ['TURNSTILE_SECRET'], message: 'Falta la clave de Turnstile o es de prueba' },
  )
  .refine(
    (entorno) => (entorno.ACCESS_EQUIPO === undefined) === (entorno.ACCESS_AUD === undefined),
    { path: ['ACCESS_AUD'], message: 'ACCESS_EQUIPO y ACCESS_AUD van juntas' },
  )
  .refine(
    (entorno) => entorno.ACCESS_AUD_MONITOREO === undefined || entorno.ACCESS_EQUIPO !== undefined,
    { path: ['ACCESS_AUD_MONITOREO'], message: 'ACCESS_AUD_MONITOREO necesita ACCESS_EQUIPO' },
  )
  .refine(
    // Una sola aplicación de Access para los dos hosts dejaría que Kuma, si lo comprometen, use
    // los JWT que recibe en la cookie para entrar al panel (auditoría de la 8.5).
    (entorno) =>
      !(entorno.ACCESS_AUD_MONITOREO ?? []).some((aud) => (entorno.ACCESS_AUD ?? []).includes(aud)),
    { path: ['ACCESS_AUD_MONITOREO'], message: 'Debe ser otra aplicación de Access' },
  )
  .refine(
    // Sin Access, el panel quedaría protegido solo por la contraseña y el TOTP si alguien llega
    // al origen sin pasar por Cloudflare Access (docs/03 §38). Como con Turnstile, solo se omite
    // si la web y el panel son locales (el Docker de desarrollo).
    (entorno) =>
      entorno.NODE_ENV !== 'production' ||
      entorno.ACCESS_EQUIPO !== undefined ||
      (entorno.ADMIN_ORIGEN !== undefined &&
        esOrigenLocal(entorno.ADMIN_ORIGEN) &&
        entorno.WEB_ORIGEN !== undefined &&
        esOrigenLocal(entorno.WEB_ORIGEN)),
    { path: ['ACCESS_EQUIPO'], message: 'Falta Cloudflare Access para el panel' },
  )
  .transform(({ ACCESS_EQUIPO, ACCESS_AUD, ACCESS_AUD_MONITOREO, ...entorno }) => ({
    ...entorno,
    ACCESS:
      ACCESS_EQUIPO !== undefined && ACCESS_AUD !== undefined
        ? { equipo: ACCESS_EQUIPO, auds: ACCESS_AUD }
        : undefined,
    ACCESS_MONITOREO:
      ACCESS_EQUIPO !== undefined && ACCESS_AUD_MONITOREO !== undefined
        ? { equipo: ACCESS_EQUIPO, auds: ACCESS_AUD_MONITOREO }
        : undefined,
    PROXY_CONFIABLE: entorno.PROXY_CONFIABLE ?? PROXY_CONFIABLE_DESARROLLO,
    WEB_ORIGEN: entorno.WEB_ORIGEN ?? WEB_ORIGEN_DESARROLLO,
    TURNSTILE_SECRET: entorno.TURNSTILE_SECRET ?? TURNSTILE_SECRETO_PRUEBA,
    SMTP_URL: entorno.SMTP_URL ?? SMTP_URL_DESARROLLO,
    CORREO_REMITENTE: entorno.CORREO_REMITENTE ?? CORREO_REMITENTE_DESARROLLO,
    // El código del cliente no viaja en claro: STARTTLS obligatorio salvo con Mailpit en
    // desarrollo. `smtps://` ya va cifrado desde el inicio.
    SMTP_EXIGE_TLS: !permiteSmtpSinTls({
      ...entorno,
      SMTP_URL: entorno.SMTP_URL ?? SMTP_URL_DESARROLLO,
    }),
    ADMIN_ORIGEN: entorno.ADMIN_ORIGEN ?? ADMIN_ORIGEN_DESARROLLO,
    // Desde la etapa 7 (ADR-042) los enciende el panel: `si` es el valor de partida si el panel
    // no los ha tocado y `no` es el freno (el panel no los puede encender).
    EVALUADOR_ACTIVO: entorno.EVALUADOR_ACTIVO ?? null,
    OPTIMIZADOR_COMENTARIOS: entorno.OPTIMIZADOR_COMENTARIOS ?? null,
    MEMORIA_DESDE_CONVERSACION: entorno.MEMORIA_DESDE_CONVERSACION ?? null,
    DOMINIOS_CORREO_EMPRESA: entorno.DOMINIOS_CORREO_EMPRESA ?? null,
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
  const resultado = esquemaEntorno.safeParse(variablesConSecretos(variables));
  if (!resultado.success) {
    // Solo nombres de variables: nunca se imprimen valores (pueden ser secretos).
    const campos = [...new Set(resultado.error.issues.map((i) => i.path.join('.')))].join(', ');
    throw new Error(`Variables de entorno inválidas o faltantes: ${campos}`);
  }
  return resultado.data;
}
