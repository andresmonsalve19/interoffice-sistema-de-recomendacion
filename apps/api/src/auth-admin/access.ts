import { createPublicKey, type KeyObject, verify } from 'node:crypto';
import { z } from 'zod';
import { ErrorApi } from '../comun/error-api.js';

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

/** Tolerancia con el reloj de Cloudflare al revisar `exp`, `nbf` e `iat`. */
export const HOLGURA_RELOJ_S = 60;
/** Las claves se vuelven a pedir cada hora (Cloudflare las rota con semanas de traslape). */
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
  new ErrorApi(503, 'servicio_no_disponible', 'El servicio no está disponible. Intente de nuevo.');

const esquemaCabecera = z.object({ alg: z.literal('RS256'), kid: z.string().min(1).max(200) });

const fechaNumerica = z.number().int().nonnegative();
const esquemaCarga = z.object({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string()).max(32)]),
  exp: fechaNumerica,
  nbf: fechaNumerica.optional(),
  iat: fechaNumerica.optional(),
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

/** Lee una parte del JWT (base64url) como JSON; `undefined` si no lo es. */
function leerParte(parte: string): unknown {
  try {
    return JSON.parse(Buffer.from(parte, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
}

/** Descarga con tiempo y tamaño acotados, sin seguir redirecciones. */
async function descargarClaves(url: string): Promise<unknown> {
  const respuesta = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(TIEMPO_DESCARGA_MS),
    headers: { accept: 'application/json' },
  });
  if (!respuesta.ok) throw new Error(`Las claves de Access respondieron ${respuesta.status}`);
  const texto = await respuesta.text();
  if (texto.length > TOPE_DOCUMENTO) throw new Error('El documento de claves es demasiado grande');
  return JSON.parse(texto) as unknown;
}

/** Solo claves RSA para firmar con RS256 y de al menos 2048 bits. */
function importarClaves(documento: unknown): Map<string, KeyObject> {
  const claves = new Map<string, KeyObject>();
  for (const jwk of esquemaClaves.parse(documento).keys) {
    if (jwk.kty !== 'RSA' || !jwk.kid || !jwk.n || !jwk.e) continue;
    if (jwk.alg !== undefined && jwk.alg !== 'RS256') continue;
    if (jwk.use !== undefined && jwk.use !== 'sig') continue;
    const clave = createPublicKey({
      key: { kty: 'RSA', n: jwk.n, e: jwk.e },
      format: 'jwk',
    });
    if ((clave.asymmetricKeyDetails?.modulusLength ?? 0) < BITS_MINIMOS) continue;
    claves.set(jwk.kid, clave);
  }
  if (claves.size === 0) throw new Error('El documento no trae claves RS256 utilizables');
  return claves;
}

export class VerificadorAccess {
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
   * Revisa el token de la cabecera. Lanza 403 si falta o no vale, y 503 si no hay claves con
   * qué revisarlo. Nunca dice por qué se rechazó (el log tampoco lleva el token).
   */
  async verificar(cabecera: string | string[] | undefined): Promise<void> {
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
    const { iss, aud, exp, nbf, iat } = carga.data;
    if (iss !== this.emisor) throw rechazo();
    const audiencias = typeof aud === 'string' ? [aud] : aud;
    if (!audiencias.some((valor) => this.auds.has(valor))) throw rechazo();
    const segundos = this.ahora() / 1000;
    if (exp + HOLGURA_RELOJ_S <= segundos) throw rechazo();
    if (nbf !== undefined && nbf - HOLGURA_RELOJ_S > segundos) throw rechazo();
    if (iat !== undefined && iat - HOLGURA_RELOJ_S > segundos) throw rechazo();
  }

  /**
   * La clave del `kid`. Las claves se vuelven a pedir cada hora o ante un `kid` desconocido
   * (puede ser una rotación), pero nunca más de una vez cada 30 s: un token inventado con kids
   * al azar, o Cloudflare caído, no convierten cada solicitud en una descarga.
   */
  private async clave(kid: string): Promise<KeyObject | undefined> {
    if (this.enCurso) await this.enCurso;
    const puedeIntentar = this.ahora() - this.ultimoIntento >= ESPERA_RECARGA_MS;
    const vencidas = this.ahora() - this.cargadasEn >= VIGENCIA_CLAVES_MS;
    if (puedeIntentar && (vencidas || !this.claves.has(kid))) await this.recargar();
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
