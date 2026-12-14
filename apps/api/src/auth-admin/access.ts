import { createPublicKey, type KeyObject, verify } from 'node:crypto';
import { z } from 'zod';
import { ErrorApi, ErrorNoDisponible } from '../comun/error-api.js';

/**
 * Validación del JWT de Cloudflare Access (tarea 8.2, ADR-032, docs/03 §38). Cloudflare manda
 * el token en la cabecera `Cf-Access-Jwt-Assertion` a cada solicitud que pasó por Access; la
 * API lo exige en todo `/admin-api/*`. Así el panel no queda abierto si alguien llega al origen
 * sin pasar por Access (una regla mal puesta, un DNS sin proxy o un túnel olvidado).
 *
 * Solo `node:crypto`: RS256 con las claves públicas del equipo (`/cdn-cgi/access/certs`), y la
 * firma, la audiencia (`aud`), el emisor (`iss`) y la vigencia (`exp`, `nbf`, `iat`).
 */

/** Cabecera en la que Cloudflare entrega el token al origen. */
export const CABECERA_ACCESS = 'cf-access-jwt-assertion';

export interface ConfiguracionAccess {
  /** Dominio del equipo de Zero Trust, p. ej. `nombre.cloudflareaccess.com`. */
  equipo: string;
  /** Etiquetas AUD de las aplicaciones de Access que pueden llamar al admin. */
  auds: readonly string[];
}

export interface DependenciasAccess {
  /** Descarga el documento de claves (`{ keys: [...] }`). Por defecto, `fetch` al equipo. */
  descargar?: (url: string) => Promise<unknown>;
  /** Reloj en milisegundos. */
  ahora?: () => number;
  /** Aviso para el log (nunca lleva el token). */
  avisar?: (mensaje: string) => void;
}

/** Quién pasó por Access, según el token ya validado (para la auditoría del ingreso). */
export interface IdentidadAccess {
  correo?: string;
  sub?: string;
}

/** Tolerancia con el reloj de Cloudflare al revisar `exp`, `nbf` e `iat`. */
export const HOLGURA_RELOJ_S = 60;
/**
 * Las claves se vuelven a pedir cada hora (Cloudflare las rota cada 6 semanas y la anterior
 * sigue valiendo 7 días). Mientras tanto, una clave retirada sigue valiendo hasta 1 h.
 */
export const VIGENCIA_CLAVES_MS = 60 * 60 * 1000;
/** Un `kid` desconocido no dispara más de una descarga cada 30 s. */
export const ESPERA_RECARGA_MS = 30 * 1000;
/** Si Cloudflare no responde, las claves ya descargadas siguen valiendo hasta 24 h. */
export const MAXIMO_RANCIAS_MS = 24 * 60 * 60 * 1000;
/** Tope del token: los de Access pesan alrededor de 1 KB. */
export const TOPE_TOKEN = 8 * 1024;
const TIEMPO_DESCARGA_MS = 5000;
const TOPE_DOCUMENTO = 64 * 1024;
const BITS_MINIMOS = 2048;

const B64URL = /^[A-Za-z0-9_-]+$/;

const rechazo = () => new ErrorApi(403, 'acceso_denegado', 'Solicitud rechazada.');
const sinClaves = () =>
  new ErrorNoDisponible(
    'servicio_no_disponible',
    'El servicio no está disponible. Intente de nuevo.',
  );

// `crit` pide entender extensiones que este verificador no conoce (RFC 7515 §4.1.11).
const esquemaCabecera = z.object({
  alg: z.literal('RS256'),
  kid: z.string().min(1).max(200),
  crit: z.never().optional(),
});

const fechaNumerica = z.number().int().nonnegative();
const esquemaCarga = z.object({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string()).max(32)]),
  exp: fechaNumerica,
  nbf: fechaNumerica.optional(),
  iat: fechaNumerica.optional(),
  email: z.string().max(254).optional(),
  sub: z.string().max(200).optional(),
});

const esquemaClaves = z.object({
  keys: z
    .array(
      z.looseObject({
        kty: z.string(),
        kid: z.string().min(1).max(200).optional(),
        alg: z.string().optional(),
        use: z.string().optional(),
        n: z.string().optional(),
        e: z.string().optional(),
      }),
    )
    .max(20),
});

/**
 * La URL tal como llegó, llevada a la forma en que la vería un proxy: sin esquema ni host
 * (forma absoluta), sin la consulta, decodificada, en minúsculas, sin barras repetidas y sin
 * parámetros `;`. Así una ruta inexistente bajo `/admin-api` responde 403 se escriba como se
 * escriba, y no deja saber qué rutas existen.
 */
export function normalizarRuta(url: string): string {
  let ruta = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '').split('?', 1)[0] ?? '';
  try {
    ruta = decodeURIComponent(ruta);
  } catch {
    // Una secuencia % inválida se deja como llegó.
  }
  return (
    ruta
      .toLowerCase()
      .replace(/\/{2,}/g, '/')
      .split(';', 1)[0] ?? ''
  ).replace(/^(?!\/)/, '/');
}

/** Lee una parte del JWT (base64url) como JSON; `undefined` si no lo es. */
function leerParte(parte: string): unknown {
  try {
    return JSON.parse(Buffer.from(parte, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
}

const demasiadoGrande = () => new Error('El documento de claves es demasiado grande');

/** Lee el cuerpo sin pasar de `tope` bytes: corta la descarga en cuanto lo supera. */
async function leerConTope(respuesta: Response, tope: number): Promise<string> {
  if (Number(respuesta.headers.get('content-length') ?? 0) > tope) {
    await respuesta.body?.cancel();
    throw demasiadoGrande();
  }
  if (!respuesta.body) return '';
  const lector: ReadableStreamDefaultReader<Uint8Array> = respuesta.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > tope) {
      await lector.cancel();
      throw demasiadoGrande();
    }
    partes.push(value);
  }
  return Buffer.concat(partes).toString('utf8');
}

/** Descarga con tiempo y tamaño acotados, sin seguir redirecciones. */
export async function descargarClaves(url: string): Promise<unknown> {
  const respuesta = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(TIEMPO_DESCARGA_MS),
    headers: { accept: 'application/json' },
  });
  if (!respuesta.ok) {
    await respuesta.body?.cancel();
    throw new Error(`Las claves de Access respondieron ${respuesta.status}`);
  }
  return JSON.parse(await leerConTope(respuesta, TOPE_DOCUMENTO)) as unknown;
}

/** Solo claves RSA para firmar con RS256 y de al menos 2048 bits; las demás se saltan. */
function importarClaves(documento: unknown): Map<string, KeyObject> {
  const claves = new Map<string, KeyObject>();
  for (const jwk of esquemaClaves.parse(documento).keys) {
    if (jwk.kty !== 'RSA' || !jwk.kid || !jwk.n || !jwk.e) continue;
    if (jwk.alg !== undefined && jwk.alg !== 'RS256') continue;
    if (jwk.use !== undefined && jwk.use !== 'sig') continue;
    let clave: KeyObject;
    try {
      clave = createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' });
    } catch {
      continue;
    }
    if ((clave.asymmetricKeyDetails?.modulusLength ?? 0) < BITS_MINIMOS) continue;
    claves.set(jwk.kid, clave);
  }
  if (claves.size === 0) throw new Error('El documento no trae claves RS256 utilizables');
  return claves;
}

export class VerificadorCloudflareAccess {
  private readonly urlClaves: string;
  private readonly emisor: string;
  private readonly auds: ReadonlySet<string>;
  private readonly descargar: (url: string) => Promise<unknown>;
  private readonly ahora: () => number;
  private readonly avisar: (mensaje: string) => void;
  private claves = new Map<string, KeyObject>();
  private cargadasEn = Number.NEGATIVE_INFINITY;
  private ultimoIntento = Number.NEGATIVE_INFINITY;
  private enCurso: Promise<void> | undefined;

  constructor(configuracion: ConfiguracionAccess, dependencias: DependenciasAccess = {}) {
    this.emisor = `https://${configuracion.equipo}`;
    this.urlClaves = `${this.emisor}/cdn-cgi/access/certs`;
    this.auds = new Set(configuracion.auds);
    this.descargar = dependencias.descargar ?? descargarClaves;
    this.ahora = dependencias.ahora ?? Date.now;
    this.avisar = dependencias.avisar ?? (() => undefined);
  }

  /**
   * Revisa el token de la cabecera y devuelve quién pasó por Access. Lanza 403 si falta o no
   * vale, y 503 si no hay claves con qué revisarlo. Nunca dice por qué se rechazó (el log
   * tampoco lleva el token).
   */
  async verificar(cabecera: string | string[] | undefined): Promise<IdentidadAccess> {
    if (typeof cabecera !== 'string' || cabecera.length > TOPE_TOKEN) throw rechazo();
    const partes = cabecera.split('.');
    if (partes.length !== 3 || !partes.every((parte) => B64URL.test(parte))) throw rechazo();
    const [crudaCabecera, crudaCarga, crudaFirma] = partes as [string, string, string];

    const cabeceraJwt = esquemaCabecera.safeParse(leerParte(crudaCabecera));
    if (!cabeceraJwt.success) throw rechazo();

    const clave = await this.clave(cabeceraJwt.data.kid);
    if (!clave) throw rechazo();
    const firmado = Buffer.from(`${crudaCabecera}.${crudaCarga}`, 'ascii');
    if (!verify('sha256', firmado, clave, Buffer.from(crudaFirma, 'base64url'))) throw rechazo();

    const carga = esquemaCarga.safeParse(leerParte(crudaCarga));
    if (!carga.success) throw rechazo();
    const { iss, aud, exp, nbf, iat, email, sub } = carga.data;
    if (iss !== this.emisor) throw rechazo();
    const audiencias = typeof aud === 'string' ? [aud] : aud;
    if (!audiencias.some((valor) => this.auds.has(valor))) throw rechazo();
    const segundos = this.ahora() / 1000;
    if (exp + HOLGURA_RELOJ_S <= segundos) throw rechazo();
    if (nbf !== undefined && nbf - HOLGURA_RELOJ_S > segundos) throw rechazo();
    if (iat !== undefined && iat - HOLGURA_RELOJ_S > segundos) throw rechazo();
    return {
      ...(email === undefined ? {} : { correo: email }),
      ...(sub === undefined ? {} : { sub }),
    };
  }

  /**
   * La clave del `kid`. Las claves se vuelven a pedir cada hora o ante un `kid` desconocido
   * (puede ser una rotación), pero nunca más de una vez cada 30 s: un token inventado con kids
   * al azar, o Cloudflare caído, no convierten cada solicitud en una descarga. Con un `kid`
   * conocido no se espera a Cloudflare: la recarga horaria va por detrás.
   */
  private async clave(kid: string): Promise<KeyObject | undefined> {
    const ahora = this.ahora();
    const puedeIntentar = ahora - this.ultimoIntento >= ESPERA_RECARGA_MS;
    const vencidas = ahora - this.cargadasEn >= VIGENCIA_CLAVES_MS;
    const conocida = this.claves.get(kid);
    if (conocida && ahora - this.cargadasEn < MAXIMO_RANCIAS_MS) {
      if (vencidas && puedeIntentar) void this.recargar();
      return conocida;
    }
    if (this.enCurso) await this.enCurso;
    else if (puedeIntentar) await this.recargar();
    // Si Cloudflare no responde, las claves ya descargadas siguen valiendo hasta 24 h.
    if (this.ahora() - this.cargadasEn >= MAXIMO_RANCIAS_MS) this.claves = new Map();
    if (this.claves.size === 0) throw sinClaves();
    return this.claves.get(kid);
  }

  /** Una descarga a la vez. Si falla, quedan las claves que había y un aviso en el log. */
  private recargar(): Promise<void> {
    this.enCurso ??= (async () => {
      this.ultimoIntento = this.ahora();
      try {
        this.claves = importarClaves(await this.descargar(this.urlClaves));
        this.cargadasEn = this.ahora();
      } catch (error) {
        const detalle = error instanceof Error ? error.message : 'error desconocido';
        this.avisar(`No se pudieron descargar las claves de Cloudflare Access: ${detalle}`);
      }
    })().finally(() => {
      this.enCurso = undefined;
    });
    return this.enCurso;
  }
}
