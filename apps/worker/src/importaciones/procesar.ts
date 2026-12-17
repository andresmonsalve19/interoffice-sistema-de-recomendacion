/**
 * Los pasos de una importación en el worker (ADR-009): analizar (lee, cruza con la BD y guarda
 * la vista previa), aplicar (rearma el plan con las filas bloqueadas y lo escribe si es el que se
 * vio) y limpiar (vence las vistas previas viejas y los jobs atascados).
 *
 * Cada paso cambia el estado con una condición sobre el anterior: si el admin canceló mientras
 * tanto, el paso no pisa la cancelación. Quedan en la auditoría la aprobación (la escribe la API),
 * la aplicación y los finales que decide el sistema (fallida, vencida, interrumpida; sin actor);
 * los pasos intermedios del análisis (`VALIDANDO`, `VISTA_PREVIA`) solo cambian el estado. Los mensajes guardados son textos fijos o los de los lectores (sin datos
 * del archivo); de un error inesperado solo va al log su tipo.
 */
import { leerAjustes } from '../ajustes.js';
import {
  AnalisisOcupadoError,
  ArchivoInvalidoError,
  FormatoExcelError,
  leerClientesAislado,
  leerListaPreciosAislado,
  leerStockAislado,
  type OpcionesAislamiento,
} from '@interoffice/importacion';
import { Prisma, type ClientePrisma, type EstadoImportacion } from '@interoffice/db';
import {
  MAX_CAMBIOS_VISTA_PREVIA,
  type ProblemaImportacion,
  type VistaPreviaImportacion,
} from '@interoffice/shared';
import {
  ArchivoNoDisponibleError,
  borrarArchivo,
  borrarHuerfanos,
  leerArchivo,
} from './almacen.js';
import {
  clientesDe,
  datosDeLista,
  listasPorNumero,
  productosConStock,
  type Consultas,
} from './bd.js';
import {
  auditar,
  ejecutarClientes,
  ejecutarLista,
  ejecutarStock,
  type Autor,
  type AutorSistema,
} from './ejecutar.js';
import { planClientes } from './planes/clientes.js';
import { planLista } from './planes/lista.js';
import { huellaDe, type Plan } from './planes/plan.js';
import { planStock } from './planes/stock.js';

export interface OpcionesProceso {
  /** Carpeta de los archivos subidos (`IMPORTACIONES_DIR`). */
  dir: string;
  aislamiento?: OpcionesAislamiento;
  /** Fecha de hoy para los avisos del stock (AAAA-MM-DD); por defecto, hoy en Colombia. */
  hoy?: string;
  /** Log interno: nunca recibe filas del archivo. */
  log?: (mensaje: string) => void;
}

/** Tope de errores y avisos guardados; del resto solo se dice cuántos son. */
export const MAX_PROBLEMAS = 1_000;
/** Tiempo máximo de la lectura aislada de un archivo (el hilo se termina al vencer). */
export const TIEMPO_LECTURA_MS = 60_000;
/** Tiempo máximo de la transacción que aplica (con 5.000 filas tarda segundos). */
export const TIEMPO_APLICACION_MS = 10 * 60_000;
/** Lo que la aplicación espera por una conexión para abrir su transacción. */
export const ESPERA_TRANSACCION_MS = 30_000;
/**
 * Lo más que puede tardar un job desde que pg-boss lo entrega, contando la fila (colas.ts): un
 * análisis que esperaba delante, su propia lectura, la espera y la transacción, y un margen para
 * las consultas y la limpieza. pg-boss no debe vencerlo antes.
 */
export const TIEMPO_MAXIMO_JOB_MS =
  2 * TIEMPO_LECTURA_MS + ESPERA_TRANSACCION_MS + TIEMPO_APLICACION_MS + 5 * 60_000;
/** Un job sin terminar más de esto se da por interrumpido. */
export const TIEMPO_MAXIMO_EN_CURSO_MS = 30 * 60_000;

/** Los datos cambiaron entre la vista previa y la aplicación. */
export class VistaPreviaDesactualizadaError extends Error {
  override readonly name = 'VistaPreviaDesactualizadaError';
  constructor() {
    super('Los datos cambiaron desde la vista previa: suba el archivo otra vez para revisarla.');
  }
}

/** Un rechazo con un mensaje fijo para el admin. */
class ImportacionRechazadaError extends Error {
  override readonly name = 'ImportacionRechazadaError';
}

/** Mensaje de un error inesperado: el detalle solo va al log, y solo su tipo. */
export const MENSAJE_GENERICO =
  'No se pudo procesar la importación: suba el archivo otra vez y, si se repite, revíselo.';
/** Mensaje de un job que quedó a medias (el worker se reinició o se atascó). */
export const MENSAJE_INTERRUMPIDA = 'La importación se interrumpió: suba el archivo otra vez.';

const CAMPOS_JOB = {
  id: true,
  tipo: true,
  modo: true,
  priceListId: true,
  archivoPath: true,
  archivoSha256: true,
  preview: true,
} as const;
/** Lo que la auditoría guarda de un cambio de estado del sistema (lista permitida). */
const sistema = (importacionId: string): AutorSistema => ({
  actorId: null,
  ip: null,
  importacionId,
});
type Job = Prisma.ImportJobGetPayload<{ select: typeof CAMPOS_JOB }>;

/** Lo leído del archivo, ya sin el tipo. */
interface Leido {
  filas: unknown[];
  errores: ProblemaImportacion[];
  avisos: ProblemaImportacion[];
  hoja?: string;
  titulo?: string;
}

async function leer(
  bd: Consultas,
  job: Job,
  contenido: Buffer,
  op: OpcionesProceso,
): Promise<Leido> {
  const aislamiento = { tiempoMaximoMs: TIEMPO_LECTURA_MS, ...op.aislamiento };
  switch (job.tipo) {
    case 'CLIENTES': {
      const listas = [...(await listasPorNumero(bd, false)).keys()];
      if (listas.length === 0) throw new ImportacionRechazadaError('No hay listas de precios.');
      return leerClientesAislado(contenido, { listas }, aislamiento);
    }
    case 'STOCK':
      return leerStockAislado(contenido, op.hoy === undefined ? {} : { hoy: op.hoy }, aislamiento);
    case 'LISTA': {
      const { hoja, titulo, filas, errores, avisos } = await leerListaPreciosAislado(
        contenido,
        {},
        aislamiento,
      );
      return { hoja, titulo, filas, errores, avisos };
    }
    default:
      throw new ImportacionRechazadaError('Este tipo de importación aún no está disponible.');
  }
}

/** Arma el plan del job; `ejecutar` lo escribe (solo dentro de la transacción que bloqueó). */
async function armar(
  bd: Consultas,
  job: Job,
  leido: Leido,
  bloquear: boolean,
): Promise<{ plan: Plan<unknown>; ejecutar: (autor: Autor) => Promise<Record<string, number>> }> {
  const modo = job.modo === 'REEMPLAZO' ? 'REEMPLAZO' : 'UPSERT';
  switch (job.tipo) {
    case 'CLIENTES': {
      const filas = leido.filas as Parameters<typeof planClientes>[0];
      // Primero los clientes y después las listas, siempre en ese orden.
      const existentes = await clientesDe(bd, filas, modo === 'REEMPLAZO', bloquear);
      const listas = await listasPorNumero(bd, bloquear);
      const plan = planClientes(filas, existentes, listas, modo);
      return { plan, ejecutar: (autor) => ejecutarClientes(bd, plan.operaciones, autor) };
    }
    case 'STOCK': {
      // Solo upsert (B20): la API no acepta otro modo.
      const plan = planStock(
        leido.filas as Parameters<typeof planStock>[0],
        await productosConStock(bd, bloquear),
      );
      return { plan, ejecutar: (autor) => ejecutarStock(bd, plan.operaciones, autor) };
    }
    case 'LISTA': {
      const listaId = job.priceListId;
      const datos = listaId === null ? null : await datosDeLista(bd, listaId, bloquear);
      if (listaId === null || datos === null) {
        throw new ImportacionRechazadaError('La lista de precios elegida ya no existe.');
      }
      const plan = planLista(
        leido.filas as Parameters<typeof planLista>[0],
        datos.productos,
        datos.paquetes,
        datos.precios,
        modo,
      );
      return { plan, ejecutar: (autor) => ejecutarLista(bd, listaId, plan.operaciones, autor) };
    }
    default:
      throw new ImportacionRechazadaError('Este tipo de importación aún no está disponible.');
  }
}

/** Los primeros `MAX_PROBLEMAS` y, si hay más, una línea con cuántos faltan. */
function recortar(problemas: ProblemaImportacion[]): ProblemaImportacion[] {
  if (problemas.length <= MAX_PROBLEMAS) return problemas;
  return [
    ...problemas.slice(0, MAX_PROBLEMAS),
    { fila: null, mensaje: `Y ${problemas.length - MAX_PROBLEMAS} más.` },
  ];
}

const json = (valor: unknown) => valor as Prisma.InputJsonValue;

/** El mensaje que se guarda: el de un error conocido (textos fijos), o uno genérico. */
function mensajeDe(error: unknown, op: OpcionesProceso, importacionId: string): string {
  if (
    error instanceof ArchivoInvalidoError ||
    error instanceof FormatoExcelError ||
    error instanceof ArchivoNoDisponibleError ||
    error instanceof AnalisisOcupadoError ||
    error instanceof VistaPreviaDesactualizadaError ||
    error instanceof ImportacionRechazadaError
  ) {
    return error.message;
  }
  // Solo el tipo y el código: el mensaje de la BD puede traer valores de las filas.
  const codigo = error instanceof Prisma.PrismaClientKnownRequestError ? ` ${error.code}` : '';
  op.log?.(
    `[importaciones] ${importacionId}: error inesperado (${error instanceof Error ? error.name : typeof error}${codigo}).`,
  );
  return MENSAJE_GENERICO;
}

/**
 * Pasa el job de `desde` a `hasta` y lo audita, todo o nada. Devuelve si cambió: si no (el admin
 * canceló, otro paso lo tomó), no se toca nada más, ni el archivo.
 */
async function cambiarEstado(
  bd: ClientePrisma,
  job: Pick<Job, 'id'>,
  accion: string,
  desde: EstadoImportacion,
  data: Prisma.ImportJobUpdateManyMutationInput & { estado: EstadoImportacion },
): Promise<boolean> {
  return bd.$transaction(async (tx) => {
    const { count } = await tx.importJob.updateMany({ where: { id: job.id, estado: desde }, data });
    if (count === 0) return false;
    await auditar(tx, sistema(job.id), [
      {
        accion,
        entidad: 'ImportJob',
        entidadId: job.id,
        antes: { estado: desde },
        despues: { estado: data.estado },
      },
    ]);
    return true;
  });
}

async function fallar(
  bd: ClientePrisma,
  op: OpcionesProceso,
  job: Pick<Job, 'id' | 'archivoPath'>,
  desde: EstadoImportacion,
  mensaje: string,
  accion = 'importacion.fallida',
) {
  const data = { estado: 'FALLIDA' as const, errores: json([{ fila: null, mensaje }]) };
  if (await cambiarEstado(bd, job, accion, desde, data)) {
    await borrarArchivo(op.dir, job.archivoPath).catch(() => undefined);
  }
}

/**
 * Quién aprobó: la API lo deja en la auditoría en la misma transacción que la aprobación. Cuenta
 * la última aprobación o reversión: si lo último es una reversión, no hay aprobación vigente.
 */
async function aprobador(bd: ClientePrisma, importacionId: string): Promise<Autor> {
  const aprobacion = await bd.auditLog.findFirst({
    where: {
      entidad: 'ImportJob',
      entidadId: importacionId,
      accion: { in: ['importacion.aprobada', 'importacion.aprobacion_revertida'] },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { accion: true, actorId: true, ip: true },
  });
  if (aprobacion?.accion !== 'importacion.aprobada' || !aprobacion.actorId) {
    throw new ImportacionRechazadaError('La importación no tiene una aprobación registrada.');
  }
  return { actorId: aprobacion.actorId, ip: aprobacion.ip, importacionId };
}

/** Analiza un job `PENDIENTE` y lo deja en `VISTA_PREVIA` (o `FALLIDA`). */
export async function analizar(bd: ClientePrisma, importacionId: string, op: OpcionesProceso) {
  const tomado = await bd.importJob.updateMany({
    where: { id: importacionId, estado: 'PENDIENTE' },
    data: { estado: 'VALIDANDO' },
  });
  if (tomado.count === 0) return;
  const job = await bd.importJob.findUniqueOrThrow({
    where: { id: importacionId },
    select: CAMPOS_JOB,
  });
  try {
    const contenido = await leerArchivo(op.dir, job.archivoPath, job.archivoSha256);
    const leido = await leer(bd, job, contenido, op);
    const { plan } = await armar(bd, job, leido, false);
    const errores = [...leido.errores, ...plan.errores];
    const vista: VistaPreviaImportacion = {
      resumen: plan.resumen,
      cambios: plan.cambios.slice(0, MAX_CAMBIOS_VISTA_PREVIA),
      cambiosOmitidos: Math.max(0, plan.cambios.length - MAX_CAMBIOS_VISTA_PREVIA),
      avisos: recortar([...leido.avisos, ...plan.avisos]),
      huella: huellaDe(plan.operaciones),
      ...(leido.hoja === undefined ? {} : { hoja: leido.hoja }),
      ...(leido.titulo === undefined ? {} : { titulo: leido.titulo }),
    };
    const guardada = await bd.importJob.updateMany({
      where: { id: job.id, estado: 'VALIDANDO' },
      data: {
        estado: 'VISTA_PREVIA',
        preview: json(vista),
        errores: errores.length > 0 ? json(recortar(errores)) : Prisma.DbNull,
      },
    });
    // Con errores no se puede aplicar: el archivo (con datos personales) ya no sirve.
    if (guardada.count > 0 && errores.length > 0) {
      await borrarArchivo(op.dir, job.archivoPath).catch(() => undefined);
    }
  } catch (error) {
    await fallar(bd, op, job, 'VALIDANDO', mensajeDe(error, op, job.id));
  }
}

/**
 * Aplica un job `APLICANDO` (la API lo pasó a ese estado al aprobarlo) y lo deja `COMPLETADA` o
 * `FALLIDA`. Los cambios quedan a nombre de quien aprobó.
 */
export async function aplicar(bd: ClientePrisma, importacionId: string, op: OpcionesProceso) {
  const job = await bd.importJob.findFirst({
    where: { id: importacionId, estado: 'APLICANDO' },
    select: CAMPOS_JOB,
  });
  if (!job) return;
  try {
    const autor = await aprobador(bd, job.id);
    const huella = (job.preview as Partial<VistaPreviaImportacion> | null)?.huella;
    const contenido = await leerArchivo(op.dir, job.archivoPath, job.archivoSha256);
    // El archivo es el mismo (SHA-256), pero las listas pudieron cambiar: si ahora tiene
    // errores, la vista previa ya no vale.
    const leido = await leer(bd, job, contenido, op);
    if (leido.errores.length > 0 || huella === undefined)
      throw new VistaPreviaDesactualizadaError();
    await bd.$transaction(
      async (tx) => {
        const { plan, ejecutar } = await armar(tx, job, leido, true);
        if (plan.errores.length > 0 || huellaDe(plan.operaciones) !== huella) {
          throw new VistaPreviaDesactualizadaError();
        }
        const extra = await ejecutar(autor);
        await auditar(tx, autor, [
          {
            accion: 'importacion.aplicada',
            entidad: 'ImportJob',
            entidadId: job.id,
            antes: { estado: 'APLICANDO' },
            despues: {
              tipo: job.tipo,
              modo: job.modo,
              estado: 'COMPLETADA',
              priceListId: job.priceListId,
              archivoSha256: job.archivoSha256,
              ...plan.resumen,
            },
          },
        ]);
        const fin = await tx.importJob.updateMany({
          where: { id: job.id, estado: 'APLICANDO' },
          data: { estado: 'COMPLETADA', resultado: json({ ...plan.resumen, ...extra }) },
        });
        // La limpieza lo dio por interrumpido mientras tanto: no se aplica nada.
        if (fin.count === 0) throw new VistaPreviaDesactualizadaError();
      },
      { timeout: TIEMPO_APLICACION_MS, maxWait: ESPERA_TRANSACCION_MS },
    );
    await borrarArchivo(op.dir, job.archivoPath).catch(() => undefined);
  } catch (error) {
    await fallar(bd, op, job, 'APLICANDO', mensajeDe(error, op, job.id));
  }
}

const EN_CURSO: EstadoImportacion[] = ['PENDIENTE', 'VALIDANDO', 'APLICANDO'];

/**
 * Al arrancar: un análisis que quedó en `VALIDANDO` se cortó (solo este proceso lo pone en ese
 * estado y corre una sola réplica). `APLICANDO` no: la API lo pone al aprobar, antes de que el
 * worker lo tome; si se cortó, su transacción se deshizo y la limpieza lo marca después.
 */
export async function recuperarInterrumpidas(bd: ClientePrisma, op: OpcionesProceso) {
  const cortadas = await bd.importJob.findMany({
    where: { estado: 'VALIDANDO' },
    select: { id: true, archivoPath: true },
  });
  for (const job of cortadas) {
    await fallar(bd, op, job, 'VALIDANDO', MENSAJE_INTERRUMPIDA, 'importacion.interrumpida');
  }
  return cortadas.length;
}

/** Vence las vistas previas viejas, da por interrumpidos los jobs atascados y borra huérfanos. */
export async function limpiar(bd: ClientePrisma, op: OpcionesProceso, ahora = new Date()) {
  // La vigencia de Configuración (ADR-042), nunca más de la del sistema.
  const { horasVistaPrevia } = await leerAjustes(bd, 'importaciones');
  const vencidas = await bd.importJob.findMany({
    where: {
      estado: 'VISTA_PREVIA',
      updatedAt: { lt: new Date(ahora.getTime() - horasVistaPrevia * 3_600_000) },
    },
    select: { id: true, archivoPath: true },
  });
  for (const job of vencidas) {
    const data = { estado: 'CANCELADA' as const, resultado: json({ vencida: true }) };
    if (await cambiarEstado(bd, job, 'importacion.vencida', 'VISTA_PREVIA', data)) {
      await borrarArchivo(op.dir, job.archivoPath).catch(() => undefined);
    }
  }
  const atascadas = await bd.importJob.findMany({
    where: {
      estado: { in: EN_CURSO },
      updatedAt: { lt: new Date(ahora.getTime() - TIEMPO_MAXIMO_EN_CURSO_MS) },
    },
    select: { id: true, archivoPath: true, estado: true },
  });
  for (const job of atascadas) {
    await fallar(bd, op, job, job.estado, MENSAJE_INTERRUMPIDA, 'importacion.interrumpida');
  }
  const activas = await bd.importJob.findMany({
    where: { estado: { in: [...EN_CURSO, 'VISTA_PREVIA'] } },
    select: { archivoPath: true },
  });
  const huerfanos = await borrarHuerfanos(
    op.dir,
    new Set(activas.map((j) => j.archivoPath)),
    new Date(ahora.getTime() - 60 * 60_000),
  );
  return { vencidas: vencidas.length, interrumpidas: atascadas.length, huerfanos };
}
