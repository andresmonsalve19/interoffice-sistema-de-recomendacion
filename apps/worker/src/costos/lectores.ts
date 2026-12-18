/**
 * Lectores del gasto real de la IA en las cuentas de los proveedores (ADR-046). Cada uno devuelve
 * lo que cobró el proveedor por día UTC, en su moneda, sin convertir: lo que dice su cuenta, no lo
 * que calcula el sistema con `ModelPricing`.
 *
 * - **OpenAI:** `GET /v1/organization/costs` con una clave de administrador; montos en la moneda
 *   (`usd`), un balde por día.
 * - **Anthropic:** `GET /v1/organizations/cost_report` con una clave de administrador
 *   (`sk-ant-admin…`); montos en centavos como texto decimal, un balde por día.
 * - **Google:** la exportación de la facturación de Google Cloud a BigQuery, con una cuenta de
 *   servicio de solo lectura; costo más créditos por día y por servicio.
 *
 * Todas las llamadas son GET o una consulta de solo lectura, a direcciones fijas, sin seguir
 * redirecciones (docs/03 §41) y con tope de tiempo. Un error lleva solo el estado HTTP: el cuerpo
 * puede repetir datos de la cuenta.
 */
import { createSign } from 'node:crypto';
import { Prisma } from '@interoffice/db';
import { z } from 'zod';

/** Lo que cobró un proveedor un día (UTC), por servicio ('' si no los separa). */
export interface FilaCosto {
  /** `AAAA-MM-DD`, día UTC. */
  dia: string;
  servicio: string;
  /** Decimal en la moneda, con hasta 6 decimales. */
  monto: string;
  /** ISO 4217 en mayúsculas. */
  moneda: string;
}

export interface Rango {
  /** Inicio, a medianoche UTC (incluido). */
  desde: Date;
  /** Fin (excluido): el instante de la lectura. */
  hasta: Date;
}

export type LeerCostos = (rango: Rango) => Promise<FilaCosto[]>;

const TOPE_MS = 20_000;
/** Páginas como máximo por lectura: 35 días caben en dos; más es una respuesta rara. */
const MAX_PAGINAS = 10;
const DIA_MS = 24 * 60 * 60_000;

export const URL_COSTOS_OPENAI = 'https://api.openai.com/v1/organization/costs';
export const URL_COSTOS_ANTHROPIC = 'https://api.anthropic.com/v1/organizations/cost_report';
export const URL_TOKEN_GOOGLE = 'https://oauth2.googleapis.com/token';
export const URL_BIGQUERY = 'https://bigquery.googleapis.com/bigquery/v2/projects';

const diaUtc = (instante: Date) => instante.toISOString().slice(0, 10);

/** Un decimal como texto con 6 decimales, sin pasar por números de coma flotante. */
function decimal(valor: string | number, divisor = 1): string {
  const d = new Prisma.Decimal(valor).dividedBy(divisor);
  if (!d.isFinite()) throw new Error('El proveedor devolvió un monto que no es un número.');
  return d.toFixed(6);
}

const moneda = z
  .string()
  .regex(/^[A-Za-z]{3}$/)
  .transform((m) => m.toUpperCase());

/** Suma las filas del mismo día, servicio y moneda (un balde puede traer varias). */
export function agrupar(filas: FilaCosto[]): FilaCosto[] {
  const suma = new Map<string, FilaCosto & { total: Prisma.Decimal }>();
  for (const f of filas) {
    const llave = `${f.dia}|${f.servicio}|${f.moneda}`;
    const previa = suma.get(llave);
    if (previa) previa.total = previa.total.plus(f.monto);
    else suma.set(llave, { ...f, total: new Prisma.Decimal(f.monto) });
  }
  return [...suma.values()].map(({ total, ...f }) => ({ ...f, monto: total.toFixed(6) }));
}

/**
 * Un error de un proveedor con un nombre que sirve para diagnosticar sin datos de la cuenta:
 * `HTTP_401` (clave revocada), `HTTP_503` (caída), `LecturaIncompleta`… Es lo que se guarda en
 * `LecturaCosto.error` y lo que ve el panel.
 */
export class ErrorProveedor extends Error {
  constructor(nombre: string, mensaje: string) {
    super(mensaje);
    this.name = nombre;
  }
}

async function pedirJson(
  pedir: typeof fetch,
  url: string,
  init: RequestInit,
  quien: string,
): Promise<unknown> {
  const respuesta = await pedir(url, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(TOPE_MS),
  });
  if (!respuesta.ok) {
    // El cuerpo de un error puede repetir datos de la cuenta: no se lee.
    await respuesta.body?.cancel().catch(() => undefined);
    throw new ErrorProveedor(`HTTP_${respuesta.status}`, `${quien} respondió ${respuesta.status}.`);
  }
  return respuesta.json();
}

// ── OpenAI ──────────────────────────────────────────────────────────────────────────────────

const esquemaOpenAI = z.object({
  data: z
    .array(
      z.object({
        start_time: z.number().int().nonnegative(),
        results: z
          .array(
            z.object({
              amount: z.object({ value: z.number().finite(), currency: moneda }),
            }),
          )
          .max(1000),
      }),
    )
    .max(400),
  has_more: z.boolean().optional(),
  next_page: z.string().max(500).nullable().optional(),
});

/** Las filas de una página de la API de costos de OpenAI. Un balde sin resultados es un 0. */
export function filasOpenAI(cuerpo: unknown): { filas: FilaCosto[]; siguiente: string | null } {
  const pagina = esquemaOpenAI.parse(cuerpo);
  const filas: FilaCosto[] = [];
  for (const balde of pagina.data) {
    const dia = diaUtc(new Date(balde.start_time * 1000));
    if (balde.results.length === 0)
      filas.push({ dia, servicio: '', monto: decimal(0), moneda: 'USD' });
    for (const r of balde.results) {
      filas.push({ dia, servicio: '', monto: decimal(r.amount.value), moneda: r.amount.currency });
    }
  }
  return { filas, siguiente: siguientePagina(pagina.has_more ?? false, pagina.next_page ?? null) };
}

/** La página siguiente; «hay más» sin cómo pedirla es una respuesta incompleta, no el final. */
function siguientePagina(hayMas: boolean, siguiente: string | null): string | null {
  if (hayMas && !siguiente) {
    throw new ErrorProveedor(
      'LecturaIncompleta',
      'El proveedor dijo que hay más páginas sin dar la siguiente.',
    );
  }
  return hayMas ? siguiente : null;
}

/**
 * Anthropic da un balde por día terminado, aunque esté vacío (lo dice su documentación): si falta
 * un día del rango, la respuesta está incompleta y no se guarda. De OpenAI no está confirmado:
 * ahí solo se reemplazan los días que llegan (`guardar`).
 */
export function exigirTodosLosDias(filas: FilaCosto[], { desde, hasta }: Rango): FilaCosto[] {
  const dias = new Set(filas.map((f) => f.dia));
  for (let t = desde.getTime(); t + DIA_MS <= hasta.getTime(); t += DIA_MS) {
    if (!dias.has(diaUtc(new Date(t)))) {
      throw new ErrorProveedor('LecturaIncompleta', 'Faltan días en la respuesta del proveedor.');
    }
  }
  return filas;
}

export function lectorOpenAI(clave: string, pedir: typeof fetch = fetch): LeerCostos {
  return async ({ desde, hasta }) => {
    const filas: FilaCosto[] = [];
    let pagina: string | null = null;
    for (let i = 0; i < MAX_PAGINAS; i++) {
      const url = new URL(URL_COSTOS_OPENAI);
      url.searchParams.set('start_time', String(Math.floor(desde.getTime() / 1000)));
      url.searchParams.set('end_time', String(Math.floor(hasta.getTime() / 1000)));
      url.searchParams.set('bucket_width', '1d');
      url.searchParams.set('limit', '31');
      if (pagina) url.searchParams.set('page', pagina);
      const cuerpo = await pedirJson(
        pedir,
        url.toString(),
        {
          method: 'GET',
          headers: { authorization: `Bearer ${clave}`, accept: 'application/json' },
        },
        'OpenAI',
      );
      const r = filasOpenAI(cuerpo);
      filas.push(...r.filas);
      pagina = r.siguiente;
      if (!pagina) return agrupar(filas);
    }
    throw new ErrorProveedor('DemasiadasPaginas', 'OpenAI devolvió demasiadas páginas.');
  };
}

// ── Anthropic ───────────────────────────────────────────────────────────────────────────────

const esquemaAnthropic = z.object({
  data: z
    .array(
      z.object({
        starting_at: z.string().max(40),
        results: z
          .array(
            z.object({
              amount: z.string().regex(/^-?\d{1,15}(\.\d{1,30})?$/),
              currency: moneda,
            }),
          )
          .max(1000),
      }),
    )
    .max(400),
  has_more: z.boolean(),
  next_page: z.string().max(500).nullable(),
});

/**
 * Las filas de una página del reporte de costos de Anthropic. Los montos vienen en centavos
 * («123.45» en USD es 1,2345 dólares): se pasan a dólares.
 */
export function filasAnthropic(cuerpo: unknown): { filas: FilaCosto[]; siguiente: string | null } {
  const pagina = esquemaAnthropic.parse(cuerpo);
  const filas: FilaCosto[] = [];
  for (const balde of pagina.data) {
    const inicio = new Date(balde.starting_at);
    if (Number.isNaN(inicio.getTime())) throw new Error('Anthropic devolvió una fecha inválida.');
    const dia = diaUtc(inicio);
    if (balde.results.length === 0)
      filas.push({ dia, servicio: '', monto: decimal(0), moneda: 'USD' });
    for (const r of balde.results) {
      filas.push({ dia, servicio: '', monto: decimal(r.amount, 100), moneda: r.currency });
    }
  }
  return { filas, siguiente: siguientePagina(pagina.has_more, pagina.next_page) };
}

/** Versión de la API de Anthropic de las cabeceras (la estable de la API). */
export const VERSION_ANTHROPIC = '2023-06-01';

export function lectorAnthropic(clave: string, pedir: typeof fetch = fetch): LeerCostos {
  return async ({ desde, hasta }) => {
    const filas: FilaCosto[] = [];
    let pagina: string | null = null;
    for (let i = 0; i < MAX_PAGINAS; i++) {
      const url = new URL(URL_COSTOS_ANTHROPIC);
      url.searchParams.set('starting_at', desde.toISOString());
      url.searchParams.set('ending_at', hasta.toISOString());
      url.searchParams.set('bucket_width', '1d');
      url.searchParams.set('limit', '31');
      if (pagina) url.searchParams.set('page', pagina);
      const cuerpo = await pedirJson(
        pedir,
        url.toString(),
        {
          method: 'GET',
          headers: {
            'x-api-key': clave,
            'anthropic-version': VERSION_ANTHROPIC,
            accept: 'application/json',
          },
        },
        'Anthropic',
      );
      const r = filasAnthropic(cuerpo);
      filas.push(...r.filas);
      pagina = r.siguiente;
      if (!pagina) return exigirTodosLosDias(agrupar(filas), { desde, hasta });
    }
    throw new ErrorProveedor('DemasiadasPaginas', 'Anthropic devolvió demasiadas páginas.');
  };
}

// ── Google Cloud (BigQuery) ─────────────────────────────────────────────────────────────────

/**
 * La tabla de la exportación estándar de la facturación: `proyecto.dataset.gcp_billing_export_v1_
 * <CUENTA>`. Se valida entera porque va dentro de la consulta (no puede ir como parámetro).
 */
export const TABLA_FACTURACION =
  /^([a-z][a-z0-9-]{4,61}[a-z0-9])\.([A-Za-z0-9_]{1,1024})\.(gcp_billing_export_v1_[A-Z0-9_]{1,64})$/;

const esquemaCuentaServicio = z.object({
  type: z.literal('service_account'),
  client_email: z.email().max(200),
  private_key: z.string().min(100).max(10_000),
});

export type CuentaServicio = z.infer<typeof esquemaCuentaServicio>;

/** La clave JSON de la cuenta de servicio (la que descarga Google Cloud). */
export function leerCuentaServicio(texto: string): CuentaServicio {
  return esquemaCuentaServicio.parse(JSON.parse(texto));
}

const base64url = (datos: string | Buffer) => Buffer.from(datos).toString('base64url');

/** La aserción JWT firmada con la clave de la cuenta de servicio (OAuth 2.0 de Google). */
export function asercionGoogle(cuenta: CuentaServicio, ahora: Date): string {
  const iat = Math.floor(ahora.getTime() / 1000);
  const cabecera = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const cuerpo = base64url(
    JSON.stringify({
      iss: cuenta.client_email,
      scope: 'https://www.googleapis.com/auth/bigquery.readonly',
      aud: URL_TOKEN_GOOGLE,
      iat,
      exp: iat + 600,
    }),
  );
  const firma = createSign('RSA-SHA256').update(`${cabecera}.${cuerpo}`).sign(cuenta.private_key);
  return `${cabecera}.${cuerpo}.${base64url(firma)}`;
}

const esquemaToken = z.object({ access_token: z.string().min(10).max(4000) });

const esquemaConsulta = z.object({
  jobComplete: z.boolean(),
  pageToken: z.string().optional(),
  rows: z
    .array(
      z.object({
        f: z.tuple([
          z.object({ v: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
          z.object({ v: z.string().max(200).nullable() }),
          z.object({ v: z.string() }),
          z.object({ v: z.string().regex(/^-?\d+(\.\d+)?(E-?\d+)?$/i) }),
        ]),
      }),
    )
    .max(20_000)
    .optional(),
});

/** Las filas de la respuesta de BigQuery: día, servicio, moneda y costo neto. */
export function filasGoogle(cuerpo: unknown): FilaCosto[] {
  const r = esquemaConsulta.parse(cuerpo);
  if (!r.jobComplete) {
    throw new ErrorProveedor('ConsultaSinTerminar', 'La consulta de BigQuery no terminó a tiempo.');
  }
  if (r.pageToken) {
    throw new ErrorProveedor('DemasiadasFilas', 'La consulta de BigQuery devolvió más filas.');
  }
  return (r.rows ?? []).map(({ f: [dia, servicio, mon, monto] }) => ({
    dia: dia.v,
    servicio: (servicio.v ?? '').slice(0, 200) || 'Sin servicio',
    monto: decimal(monto.v),
    moneda: moneda.parse(mon.v),
  }));
}

/** Bytes que puede leer la consulta como máximo (BigQuery cobra por lo leído). */
export const MAX_BYTES_BIGQUERY = '2000000000';

export function lectorGoogle(
  cuenta: CuentaServicio,
  tabla: string,
  pedir: typeof fetch = fetch,
  reloj: () => Date = () => new Date(),
): LeerCostos {
  const partes = TABLA_FACTURACION.exec(tabla);
  if (!partes) throw new Error('La tabla de la facturación no tiene el formato esperado.');
  const proyecto = partes[1] as string;
  return async ({ desde, hasta }) => {
    const token = esquemaToken.parse(
      await pedirJson(
        pedir,
        URL_TOKEN_GOOGLE,
        {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion: asercionGoogle(cuenta, reloj()),
          }).toString(),
        },
        'Google (token)',
      ),
    );
    const parametro = (name: string, valor: Date) => ({
      name,
      parameterType: { type: 'TIMESTAMP' },
      parameterValue: { value: valor.toISOString() },
    });
    const consulta = {
      query: `SELECT CAST(DATE(usage_start_time) AS STRING) AS dia, service.description AS servicio,
  currency AS moneda,
  CAST(ROUND(CAST(SUM(cost) + SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) c), 0))
    AS NUMERIC), 6) AS STRING) AS monto
FROM \`${tabla}\`
WHERE usage_start_time >= @desde AND usage_start_time < @hasta
GROUP BY dia, servicio, moneda
ORDER BY dia, servicio`,
      useLegacySql: false,
      parameterMode: 'NAMED',
      queryParameters: [parametro('desde', desde), parametro('hasta', hasta)],
      timeoutMs: TOPE_MS - 2_000,
      maxResults: 20_000,
      maximumBytesBilled: MAX_BYTES_BIGQUERY,
    };
    const cuerpo = await pedirJson(
      pedir,
      `${URL_BIGQUERY}/${encodeURIComponent(proyecto)}/queries`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token.access_token}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(consulta),
      },
      'BigQuery',
    );
    return agrupar(filasGoogle(cuerpo));
  };
}

/**
 * El rango de la lectura: desde la medianoche UTC de hace `dias` días hasta este instante (sin
 * pedir el futuro): hoy llega incompleto.
 */
export function rangoDeLectura(ahora: Date, dias: number): Rango {
  const hoy = Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate());
  return { desde: new Date(hoy - dias * DIA_MS), hasta: ahora };
}
