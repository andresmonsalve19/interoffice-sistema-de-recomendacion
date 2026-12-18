/**
 * Precios de referencia de los modelos (ADR-048). Ningún proveedor tiene una API oficial con sus
 * precios: los publican en su página. Una vez al día el worker lee la lista pública de LiteLLM
 * (proyecto de código abierto que copia esas páginas) y guarda en `PrecioReferencia` los modelos
 * de conversación y de embeddings de OpenAI, Anthropic y Google. El panel los muestra como
 * «Precio sugerido»: el gasto solo cambia cuando el admin registra un precio (ADR-020).
 *
 * La lista es de terceros, así que se lee con desconfianza: sin redirecciones (docs/03 §41), con
 * tope de tiempo y de tamaño, cada entrada validada y sin borrar lo guardado si de pronto llegan
 * muchos menos modelos (un cambio de formato no deja al panel sin referencias).
 */
import { esModeloValido } from '@interoffice/ai';
import { type ClientePrisma, Prisma, type ProveedorIA } from '@interoffice/db';
import { COLA_PRECIOS_REFERENCIA, DIAS_VIGENCIA_REFERENCIA } from '@interoffice/shared';
import { reportarError } from '@interoffice/shared/errores-remotos';
import type { PgBoss } from 'pg-boss';
import { z } from 'zod';

/** La lista pública de LiteLLM, rama principal (ADR-048). */
export const URL_PRECIOS_REFERENCIA =
  'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';

const TOPE_MS = 30_000;
/**
 * Hoy pesa unos 5,8 MB. El tope deja margen sin arriesgar la memoria del worker (512 MB), que
 * también envía las cotizaciones: entre los pedazos, el texto y el JSON, se usa varias veces esto.
 */
export const TOPE_BYTES = 12 * 1024 * 1024;
/** Más modelos que esto de un proveedor no es la lista que se espera. */
const MAX_POR_PROVEEDOR = 2_000;
/**
 * Dólares por token más altos que se aceptan (1.000 USD por millón): un valor mayor es un error
 * de la lista, no un precio.
 */
const MAX_USD_POR_TOKEN = 0.001;
/** Si llegan menos de esta fracción de los modelos guardados, no se borra nada. */
const FRACCION_MINIMA = 0.5;

const DIA_MS = 24 * 60 * 60_000;

/** Todos los días a las 5:00 de Colombia. */
const CRON_PRECIOS = '0 5 * * *';
/** Al arrancar, se lee si la última lectura tiene más de esto. */
const VIGENCIA_MS = 20 * 60 * 60_000;

export interface FilaReferencia {
  proveedor: ProveedorIA;
  modelo: string;
  tipo: 'CHAT' | 'EMBEDDINGS';
  usdPorMTokIn: Prisma.Decimal;
  usdPorMTokOut: Prisma.Decimal;
  usdPorMTokCacheLectura: Prisma.Decimal | null;
  usdPorMTokCacheEscritura: Prisma.Decimal | null;
}

/** El proveedor de LiteLLM de cada uno de los nuestros, y cómo se le quita el prefijo al nombre. */
const PROVEEDORES: Record<string, { proveedor: ProveedorIA; prefijo: string }> = {
  openai: { proveedor: 'OPENAI', prefijo: '' },
  anthropic: { proveedor: 'ANTHROPIC', prefijo: '' },
  gemini: { proveedor: 'GOOGLE', prefijo: 'gemini/' },
};

/** `chat` y `responses` son de conversación; `embedding`, de embeddings. Lo demás no se usa. */
const TIPOS: Record<string, FilaReferencia['tipo']> = {
  chat: 'CHAT',
  responses: 'CHAT',
  embedding: 'EMBEDDINGS',
};

const costo = z.number().finite().nonnegative().max(MAX_USD_POR_TOKEN);

/** Lo que se lee de cada entrada; el resto de los campos se ignora. */
const esquemaEntrada = z.object({
  litellm_provider: z.string().max(60),
  mode: z.string().max(40).optional(),
  input_cost_per_token: costo,
  output_cost_per_token: costo.optional(),
  cache_read_input_token_cost: costo.nullish(),
  cache_creation_input_token_cost: costo.nullish(),
});

/** Dólares por token a dólares por millón, exactos y con 6 decimales (como `ModelPricing`). */
function porMillon(valor: number): Prisma.Decimal {
  return new Prisma.Decimal(valor).mul(1_000_000).toDecimalPlaces(6);
}

/**
 * Las filas de referencia de la lista. Las entradas que no son de los tres proveedores, de otro
 * tipo, con un nombre que el gateway no aceptaría o con precios fuera de rango se saltan.
 */
export function filasDeLaLista(cuerpo: unknown): FilaReferencia[] {
  if (typeof cuerpo !== 'object' || cuerpo === null || Array.isArray(cuerpo)) {
    throw new Error('La lista de precios no es un objeto JSON.');
  }
  const filas: FilaReferencia[] = [];
  const cuenta = new Map<ProveedorIA, number>();
  for (const [clave, valor] of Object.entries(cuerpo)) {
    const entrada = esquemaEntrada.safeParse(valor);
    if (!entrada.success) continue;
    const e = entrada.data;
    const origen = PROVEEDORES[e.litellm_provider];
    const tipo = e.mode ? TIPOS[e.mode] : undefined;
    if (!origen || !tipo || !clave.startsWith(origen.prefijo)) continue;
    const modelo = clave.slice(origen.prefijo.length);
    if (modelo.length === 0 || modelo.length > 100 || !esModeloValido(origen.proveedor, modelo)) {
      continue;
    }
    // Un modelo de conversación sin precio de salida no sirve para medir el gasto.
    if (tipo === 'CHAT' && e.output_cost_per_token === undefined) continue;
    const n = (cuenta.get(origen.proveedor) ?? 0) + 1;
    if (n > MAX_POR_PROVEEDOR) {
      throw new Error(`La lista trae más de ${MAX_POR_PROVEEDOR} modelos de un proveedor.`);
    }
    cuenta.set(origen.proveedor, n);
    filas.push({
      proveedor: origen.proveedor,
      modelo,
      tipo,
      usdPorMTokIn: porMillon(e.input_cost_per_token),
      usdPorMTokOut: porMillon(e.output_cost_per_token ?? 0),
      usdPorMTokCacheLectura:
        e.cache_read_input_token_cost === undefined || e.cache_read_input_token_cost === null
          ? null
          : porMillon(e.cache_read_input_token_cost),
      usdPorMTokCacheEscritura:
        e.cache_creation_input_token_cost === undefined ||
        e.cache_creation_input_token_cost === null
          ? null
          : porMillon(e.cache_creation_input_token_cost),
    });
  }
  return filas;
}

export type LeerLista = () => Promise<unknown>;

/** Lee la lista con tope de tiempo y de tamaño, sin seguir redirecciones. */
export function lectorLista(
  pedir: typeof fetch = fetch,
  url = URL_PRECIOS_REFERENCIA,
  tope = TOPE_BYTES,
): LeerLista {
  return async () => {
    const respuesta = await pedir(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(TOPE_MS),
    });
    if (!respuesta.ok) throw new Error(`La lista de precios respondió ${respuesta.status}.`);
    if (!respuesta.body) throw new Error('La lista de precios llegó vacía.');
    const partes: Uint8Array[] = [];
    let total = 0;
    const lector: ReadableStreamDefaultReader<Uint8Array> = respuesta.body.getReader();
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      total += value.byteLength;
      if (total > tope) {
        await lector.cancel();
        throw new Error('La lista de precios pasa del tamaño permitido.');
      }
      partes.push(value);
    }
    return JSON.parse(Buffer.concat(partes).toString('utf8')) as unknown;
  };
}

export type ResultadoReferencia = {
  proveedor: ProveedorIA;
  guardados: number;
  /** No se reemplazó lo guardado: llegaron muchos menos modelos que antes. */
  sospechoso: boolean;
}[];

/**
 * Guarda la referencia de cada proveedor. Si llegan al menos la mitad de los modelos vigentes
 * (leídos en los últimos `DIAS_VIGENCIA_REFERENCIA` días), se reemplaza todo lo del proveedor (un
 * modelo que salió de la lista se borra); si no, solo se actualizan los que llegaron y nada se
 * borra. Lo que no llega deja de estar vigente: la API no lo sugiere, y en unos días la cuenta
 * vuelve a ser la de la lista y se reemplaza todo.
 */
export async function guardarReferencia(
  bd: Pick<ClientePrisma, 'precioReferencia' | '$transaction'>,
  filas: FilaReferencia[],
  ahora: Date = new Date(),
): Promise<ResultadoReferencia> {
  const resultado: ResultadoReferencia = [];
  for (const proveedor of ['OPENAI', 'ANTHROPIC', 'GOOGLE'] as const) {
    const nuevas = filas
      .filter((f) => f.proveedor === proveedor)
      .map((f) => ({ ...f, leidoAt: ahora }));
    const antes = await bd.precioReferencia.count({
      where: {
        proveedor,
        leidoAt: { gte: new Date(ahora.getTime() - DIAS_VIGENCIA_REFERENCIA * DIA_MS) },
      },
    });
    const sospechoso = nuevas.length < antes * FRACCION_MINIMA;
    if (nuevas.length === 0) {
      resultado.push({ proveedor, guardados: 0, sospechoso: antes > 0 });
      continue;
    }
    await bd.$transaction(async (tx) => {
      if (!sospechoso) {
        await tx.precioReferencia.deleteMany({ where: { proveedor } });
        await tx.precioReferencia.createMany({ data: nuevas });
        return;
      }
      for (const fila of nuevas) {
        const { proveedor: p, modelo, ...valores } = fila;
        await tx.precioReferencia.upsert({
          where: { proveedor_modelo: { proveedor: p, modelo } },
          create: fila,
          update: valores,
        });
      }
    });
    resultado.push({ proveedor, guardados: nuevas.length, sospechoso });
  }
  return resultado;
}

/** Una vuelta: lee la lista y la guarda. */
export async function actualizarReferencia(
  bd: Pick<ClientePrisma, 'precioReferencia' | '$transaction'>,
  leer: LeerLista,
  ahora: Date = new Date(),
): Promise<ResultadoReferencia> {
  return guardarReferencia(bd, filasDeLaLista(await leer()), ahora);
}

const OPCIONES_COLA = {
  retryLimit: 2,
  retryDelay: 15 * 60,
  expireInSeconds: 5 * 60,
  retentionSeconds: 24 * 60 * 60,
  deleteAfterSeconds: 24 * 60 * 60,
};

/** Como en cupo-brevo.ts: dos workers que arrancan a la vez no fallan al crear la cola. */
async function asegurarCola(boss: PgBoss) {
  if (!(await boss.getQueue(COLA_PRECIOS_REFERENCIA))) {
    const creada = await boss
      .createQueue(COLA_PRECIOS_REFERENCIA, OPCIONES_COLA)
      .then(() => true)
      .catch(async (error: unknown) => {
        if (!(await boss.getQueue(COLA_PRECIOS_REFERENCIA))) throw error;
        return false;
      });
    if (creada) return;
  }
  await boss.updateQueue(COLA_PRECIOS_REFERENCIA, OPCIONES_COLA);
}

/**
 * La cola, su horario diario y, si la última lectura es vieja (o no hay), una lectura al
 * arrancar: así, tras desplegar, el panel tiene referencias sin esperar a las 5:00.
 */
export async function iniciarPreciosReferencia(
  boss: PgBoss,
  bd: ClientePrisma,
  log: (texto: string) => void,
  leer: LeerLista = lectorLista(),
): Promise<void> {
  await asegurarCola(boss);
  await boss.work(COLA_PRECIOS_REFERENCIA, { localConcurrency: 1 }, async () => {
    try {
      const resultado = await actualizarReferencia(bd, leer);
      log(
        `[precios] referencia leída: ${resultado
          .map((r) => `${r.proveedor} ${r.guardados}${r.sospechoso ? ' (sin borrar)' : ''}`)
          .join(', ')}.`,
      );
      // Llegaron muchos menos modelos que antes: quizá cambió el formato de la lista. No se
      // reintenta (traería lo mismo), pero se avisa para revisarlo (ADR-048).
      const raros = resultado.filter((r) => r.sospechoso).map((r) => r.proveedor);
      if (raros.length > 0) {
        const aviso = new Error(
          `La lista de precios trajo muy pocos modelos de ${raros.join(', ')}.`,
        );
        aviso.name = 'ReferenciaSospechosa';
        reportarError(aviso, { cola: COLA_PRECIOS_REFERENCIA });
      }
    } catch (error) {
      log(`[precios] no se pudo leer la lista de precios: ${nombreError(error)}`);
      reportarError(error, { cola: COLA_PRECIOS_REFERENCIA });
      // pg-boss la reintenta más tarde (OPCIONES_COLA).
      throw error;
    }
  });
  await boss.schedule(COLA_PRECIOS_REFERENCIA, CRON_PRECIOS, null, { tz: 'America/Bogota' });
  const ultima = await bd.precioReferencia.aggregate({ _max: { leidoAt: true } });
  const leidoAt = ultima._max.leidoAt;
  if (!leidoAt || Date.now() - leidoAt.getTime() > VIGENCIA_MS) {
    // Una sola por hora aunque arranquen varios workers o se reinicie seguido.
    await boss.send(COLA_PRECIOS_REFERENCIA, null, {
      singletonKey: 'arranque',
      singletonSeconds: 60 * 60,
    });
  }
}

/** Solo el tipo y el código: un mensaje de red puede traer la URL o cabeceras. */
function nombreError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const codigo = (error as { code?: unknown }).code;
  return typeof codigo === 'string' ? `${error.name} ${codigo}` : error.name;
}
