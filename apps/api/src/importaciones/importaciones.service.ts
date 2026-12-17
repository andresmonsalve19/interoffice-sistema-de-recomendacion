import { AjustesService } from '../ajustes/ajustes.service.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type ClientePrisma,
  type EstadoImportacion,
  Prisma,
  type ModoImportacion,
  type TipoImportacion,
} from '@interoffice/db';
import {
  crearPlantilla,
  type Plantilla,
  PLANTILLAS,
  plantillaClientes,
} from '@interoffice/importacion';
import {
  COLA_ANALIZAR,
  COLA_APLICAR,
  MAX_IMPORTACIONES_EN_CURSO,
  NOMBRE_ARCHIVO_IMPORTACION,
  type ResumenImportacion,
  type TrabajoAnalisis,
  type TrabajoAplicacion,
} from '@interoffice/shared';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado, sqlstateCrudo, traducirErrorBd } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { type Pagina, rango } from '../comun/paginacion.js';
import { ENTORNO, PRISMA, RELOJ, type Reloj } from '../configuracion.js';
import type { Entorno } from '../entorno.js';
import { ENCOLADOR, type Encolador } from '../cola/cola.js';
import type { FiltroImportaciones, Subida } from './importaciones.esquemas.js';

/** Un .xlsx es un ZIP: empieza con la firma de un archivo local (`PK\x03\x04`). */
const FIRMA_ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/**
 * Importaciones sin terminar: cuentan para el tope (context/12 B30). Una vista previa con
 * errores no cuenta: no se puede aplicar y el worker ya borró su archivo.
 */
const EN_CURSO: Prisma.ImportJobWhereInput = {
  OR: [
    { estado: { in: ['PENDIENTE', 'VALIDANDO', 'APLICANDO'] } },
    { estado: 'VISTA_PREVIA', errores: { equals: Prisma.DbNull } },
  ],
};
/** Estados desde los que se puede cancelar: antes de aplicar. */
const CANCELABLES: EstadoImportacion[] = ['PENDIENTE', 'VALIDANDO', 'VISTA_PREVIA'];

/** Llave del candado de las subidas (`pg_advisory_xact_lock`): los topes no se pasan a la vez. */
const CANDADO_SUBIDAS = 'importaciones.subida';
/** SQLSTATE de PostgreSQL: el bloqueo pedido con NOWAIT lo tiene otra transacción. */
const BLOQUEO_NO_DISPONIBLE = '55P03';

const SIN_IMPORTACION = 'La importación no existe.';
/** Un 5xx sale con el mensaje genérico (errores.ts): el admin vuelve a intentar. */
const COLA_CAIDA = () =>
  new ErrorApi(503, 'no_disponible', 'No pudimos procesar la importación en este momento.');

/** Campos de una importación en el listado (sin la vista previa ni los errores, que pesan). */
const CAMPOS_LISTADO = {
  id: true,
  tipo: true,
  modo: true,
  estado: true,
  nombreOriginal: true,
  resultado: true,
  createdAt: true,
  updatedAt: true,
  lista: { select: { id: true, numero: true, nombre: true } },
  actor: { select: { id: true, nombre: true } },
} as const;

const CAMPOS_DETALLE = { ...CAMPOS_LISTADO, preview: true, errores: true } as const;

/** Lo que la auditoría guarda de una importación (lista permitida de `ImportJob`). */
function fotoDe(job: {
  tipo: string;
  modo: string;
  estado: string;
  priceListId: string | null;
  archivoSha256: string;
}) {
  return {
    tipo: job.tipo,
    modo: job.modo,
    estado: job.estado,
    priceListId: job.priceListId,
    archivoSha256: job.archivoSha256,
  };
}

/**
 * Importación masiva por Excel (tarea 3.5, ADR-009). La API guarda el archivo y encola: nunca
 * lo lee. El worker de importaciones lo analiza, arma la vista previa y lo aplica.
 */
@Injectable()
export class ImportacionesService {
  private readonly registro = new Logger(ImportacionesService.name);

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
    @Inject(ENTORNO) private readonly entorno: Entorno,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(ENCOLADOR) private readonly cola: Encolador,
    @Inject(AjustesService) private readonly ajustes: AjustesService,
  ) {}

  /** Los límites de Configuración (ADR-042): el panel los muestra al subir. */
  async limites() {
    const { megasArchivo, horasVistaPrevia } = await this.ajustes.leer('importaciones');
    return { megasArchivo, horasVistaPrevia };
  }

  /** Guarda el archivo, crea la importación (`PENDIENTE`) y encola el análisis. */
  async subir(subida: Subida, datos: Buffer, actor: Actor) {
    if (datos.length < FIRMA_ZIP.length || !datos.subarray(0, 4).equals(FIRMA_ZIP)) {
      throw new ErrorApi(400, 'archivo_invalido', 'El archivo no es un Excel (.xlsx).');
    }
    // El servidor recibe hasta el tope del sistema; Configuración puede bajarlo.
    const { megasArchivo } = await this.ajustes.leer('importaciones');
    if (datos.length > megasArchivo * 1024 * 1024) {
      throw new ErrorApi(
        413,
        'archivo_grande',
        `El archivo pasa de ${megasArchivo} MB. Quite hojas o filas que no se usan.`,
      );
    }
    if (subida.listaId !== undefined) {
      const lista = await this.bd.priceList.findUnique({
        where: { id: subida.listaId },
        select: { id: true },
      });
      if (!lista) throw noEncontrado('La lista no existe.');
    }
    // Antes de escribir en el disco; se revisa otra vez con el candado, al crear la fila.
    await this.revisarTopes(this.bd, actor.actorId);
    const archivoSha256 = createHash('sha256').update(datos).digest('hex');
    const archivoPath = `${randomUUID()}.xlsx`;
    await mkdir(this.entorno.IMPORTACIONES_DIR, { recursive: true, mode: 0o750 });
    await writeFile(join(this.entorno.IMPORTACIONES_DIR, archivoPath), datos, {
      flag: 'wx',
      mode: 0o640,
    });
    let job: { id: string; estado: EstadoImportacion };
    try {
      job = await this.bd.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${CANDADO_SUBIDAS}))`;
        await this.revisarTopes(tx, actor.actorId);
        // La lista no se borra mientras se crea la importación (y si ya se borró, se dice).
        // NOWAIT: si el worker la está aplicando, no se espera con el candado de todas las
        // subidas tomado.
        if (subida.listaId !== undefined) {
          const lista = await tx.$queryRaw<{ id: string }[]>`
            SELECT id::text FROM "PriceList" WHERE id = ${subida.listaId}::uuid FOR SHARE NOWAIT`;
          if (lista.length === 0) throw noEncontrado('La lista no existe.');
        }
        const creado = await tx.importJob.create({
          data: {
            tipo: subida.tipo,
            modo: subida.modo,
            priceListId: subida.listaId ?? null,
            archivoPath,
            nombreOriginal: subida.nombre,
            archivoSha256,
            actorId: actor.actorId,
          },
          select: { id: true, estado: true, tipo: true, modo: true, priceListId: true },
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'importacion.subida',
            entidad: 'ImportJob',
            entidadId: creado.id,
            antes: null,
            despues: fotoDe({ ...creado, archivoSha256 }),
          },
          tx,
        );
        return creado;
      });
    } catch (error) {
      await this.borrarArchivo(archivoPath);
      if (sqlstateCrudo(error) === BLOQUEO_NO_DISPONIBLE) {
        throw new ErrorApi(
          409,
          'conflicto',
          'La lista se está actualizando. Intente en un momento.',
        );
      }
      traducirErrorBd(error, {});
    }
    try {
      await this.cola.enviar(COLA_ANALIZAR, { importacionId: job.id } satisfies TrabajoAnalisis);
    } catch (error) {
      this.registro.error(`No se pudo encolar el análisis (${nombreDe(error)}).`);
      await this.bd.importJob.updateMany({
        where: { id: job.id, estado: 'PENDIENTE' },
        data: {
          estado: 'FALLIDA',
          errores: [{ fila: null, mensaje: 'No se pudo encolar el análisis: súbalo otra vez.' }],
        },
      });
      await this.borrarArchivo(archivoPath);
      throw COLA_CAIDA();
    }
    return { id: job.id, estado: job.estado };
  }

  async listar(filtro: FiltroImportaciones): Promise<Pagina<unknown>> {
    const where: Prisma.ImportJobWhereInput = {
      ...(filtro.tipo && { tipo: filtro.tipo }),
      ...(filtro.estado && { estado: filtro.estado }),
    };
    const [filas, total] = await Promise.all([
      this.bd.importJob.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...rango(filtro),
        select: CAMPOS_LISTADO,
      }),
      this.bd.importJob.count({ where }),
    ]);
    // El resumen y la cantidad de errores salen de la BD sin traer la vista previa entera
    // (hasta 5.000 cambios por importación).
    const ids = filas.map((fila) => fila.id);
    const extras =
      ids.length === 0
        ? []
        : await this.bd.$queryRaw<
            { id: string; resumen: ResumenImportacion | null; errores: number }[]
          >`
            SELECT id::text AS id, preview -> 'resumen' AS resumen,
                   CASE WHEN jsonb_typeof(errores) = 'array'
                        THEN jsonb_array_length(errores) ELSE 0 END AS errores
            FROM "ImportJob" WHERE id = ANY(${ids}::uuid[])`;
    const porId = new Map(extras.map((extra) => [extra.id, extra]));
    return {
      filas: filas.map((fila) => ({
        ...fila,
        resumen: porId.get(fila.id)?.resumen ?? null,
        cantidadErrores: Number(porId.get(fila.id)?.errores ?? 0),
      })),
      total,
      pagina: filtro.pagina,
      porPagina: filtro.porPagina,
    };
  }

  /** La importación con su vista previa, sus errores y su resultado. */
  async detalle(id: string) {
    const job = await this.bd.importJob.findUnique({ where: { id }, select: CAMPOS_DETALLE });
    if (!job) throw noEncontrado(SIN_IMPORTACION);
    const { horasVistaPrevia } = await this.ajustes.leer('importaciones');
    return { ...job, venceAt: new Date(job.updatedAt.getTime() + horasVistaPrevia * 3_600_000) };
  }

  /**
   * Aprueba la vista previa: la pasa a `APLICANDO`, lo deja en la auditoría (el worker toma de
   * ahí quién aplica) y encola la aplicación. `exigirReautenticacion` lanza si la sesión no tiene
   * una vigente: se pide salvo para el stock, que no toca precios ni datos personales (docs/03
   * §14, context/12 B31).
   */
  async aplicar(id: string, actor: Actor, exigirReautenticacion: () => void) {
    const job = await this.bd.importJob.findUnique({
      where: { id },
      select: {
        estado: true,
        tipo: true,
        modo: true,
        priceListId: true,
        archivoSha256: true,
        errores: true,
        updatedAt: true,
      },
    });
    if (!job) throw noEncontrado(SIN_IMPORTACION);
    if (job.estado !== 'VISTA_PREVIA') {
      throw new ErrorApi(409, 'estado_invalido', 'Esta importación no está lista para aplicar.');
    }
    if (job.errores !== null) {
      throw new ErrorApi(
        409,
        'importacion_con_errores',
        'El archivo tiene errores: corríjalos y súbalo otra vez.',
      );
    }
    const { horasVistaPrevia } = await this.ajustes.leer('importaciones');
    if (job.updatedAt.getTime() < this.reloj() - horasVistaPrevia * 3_600_000) {
      throw new ErrorApi(
        409,
        'vista_previa_vencida',
        'La vista previa venció: suba el archivo otra vez.',
      );
    }
    if (pideReautenticacion(job.tipo, job.modo)) exigirReautenticacion();
    // Solo una solicitud gana: la condición sobre la fila leída lo garantiza.
    await this.bd.$transaction(async (tx) => {
      const tomado = await tx.importJob.updateMany({
        where: { id, estado: 'VISTA_PREVIA', updatedAt: job.updatedAt },
        data: { estado: 'APLICANDO' },
      });
      if (tomado.count === 0) {
        throw new ErrorApi(409, 'estado_invalido', 'Esta importación no está lista para aplicar.');
      }
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'importacion.aprobada',
          entidad: 'ImportJob',
          entidadId: id,
          antes: fotoDe(job),
          despues: fotoDe({ ...job, estado: 'APLICANDO' }),
        },
        tx,
      );
    });
    try {
      await this.cola.enviar(COLA_APLICAR, { importacionId: id } satisfies TrabajoAplicacion);
    } catch (error) {
      this.registro.error(`No se pudo encolar la aplicación (${nombreDe(error)}).`);
      // Vuelve a la vista previa con su fecha: la vigencia no se alarga. El admin puede
      // intentar de nuevo. Si tampoco se puede volver (la BD también falla), el job queda en
      // APLICANDO sin trabajo en la cola y la limpieza lo da por interrumpido; la respuesta
      // sigue siendo 503.
      await this.revertirAprobacion(id, job, actor).catch((falla: unknown) => {
        this.registro.error(`No se pudo revertir la aprobación (${nombreDe(falla)}).`);
      });
      throw COLA_CAIDA();
    }
    return { id, estado: 'APLICANDO' as const };
  }

  /** Devuelve a la vista previa una aprobación que no se pudo encolar, y lo audita. */
  private async revertirAprobacion(
    id: string,
    job: Parameters<typeof fotoDe>[0] & { updatedAt: Date },
    actor: Actor,
  ) {
    await this.bd.$transaction(async (tx) => {
      const vuelto = await tx.importJob.updateMany({
        where: { id, estado: 'APLICANDO' },
        data: { estado: 'VISTA_PREVIA', updatedAt: job.updatedAt },
      });
      if (vuelto.count === 0) return;
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'importacion.aprobacion_revertida',
          entidad: 'ImportJob',
          entidadId: id,
          antes: fotoDe({ ...job, estado: 'APLICANDO' }),
          despues: fotoDe(job),
        },
        tx,
      );
    });
  }

  /** Cancela una importación que no se ha aplicado y borra su archivo. */
  async cancelar(id: string, actor: Actor) {
    const cancelado = await this.bd.$transaction(async (tx) => {
      const job = await tx.importJob.findUnique({
        where: { id },
        select: {
          estado: true,
          tipo: true,
          modo: true,
          priceListId: true,
          archivoSha256: true,
          archivoPath: true,
        },
      });
      if (!job) throw noEncontrado(SIN_IMPORTACION);
      const hecho = await tx.importJob.updateMany({
        where: { id, estado: { in: CANCELABLES } },
        data: { estado: 'CANCELADA' },
      });
      if (hecho.count === 0) {
        throw new ErrorApi(409, 'estado_invalido', 'Esta importación ya no se puede cancelar.');
      }
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'importacion.cancelada',
          entidad: 'ImportJob',
          entidadId: id,
          antes: fotoDe(job),
          despues: fotoDe({ ...job, estado: 'CANCELADA' }),
        },
        tx,
      );
      return job;
    });
    // Si el worker la estaba analizando, lo nota al guardar (el estado ya no es VALIDANDO).
    await this.borrarArchivo(cancelado.archivoPath);
  }

  /** La plantilla vacía de un tipo, como .xlsx. La de clientes trae las listas que existen. */
  async plantilla(tipo: 'clientes' | 'stock' | 'lista') {
    let plantilla: Plantilla = PLANTILLAS[tipo];
    if (tipo === 'clientes') {
      const listas = await this.bd.priceList.findMany({
        select: { numero: true },
        orderBy: { numero: 'asc' },
      });
      plantilla = plantillaClientes(listas.map((lista) => lista.numero));
    }
    return { nombre: plantilla.archivo, datos: Buffer.from(await crearPlantilla(plantilla)) };
  }

  /** Lanza un 429 si el admin o el sistema llegaron al tope de importaciones sin terminar. */
  private async revisarTopes(bd: Pick<ClientePrisma, 'importJob'>, actorId: string) {
    const haceUnaHora = new Date(this.reloj() - 60 * 60_000);
    const { subidasPorHora, abiertasPorAdmin } = await this.ajustes.leer('importaciones');
    const [propias, total, recientes] = await Promise.all([
      bd.importJob.count({ where: { AND: [EN_CURSO, { actorId }] } }),
      bd.importJob.count({ where: EN_CURSO }),
      bd.importJob.count({ where: { actorId, createdAt: { gte: haceUnaHora } } }),
    ]);
    if (recientes >= subidasPorHora) {
      throw new ErrorApi(
        429,
        'demasiadas_importaciones',
        `Subió ${recientes} archivos en la última hora. Espere un rato antes de subir otro.`,
      );
    }
    if (propias >= abiertasPorAdmin || total >= MAX_IMPORTACIONES_EN_CURSO) {
      throw new ErrorApi(
        429,
        'demasiadas_importaciones',
        propias >= abiertasPorAdmin
          ? `Tiene ${propias} importaciones sin terminar: aplique o cancele alguna primero.`
          : 'Hay muchas importaciones en curso. Intente de nuevo en unos minutos.',
      );
    }
  }

  /** Borra un archivo subido. Solo nombres que creó esta API: nunca otra ruta. */
  private async borrarArchivo(nombre: string) {
    if (!NOMBRE_ARCHIVO_IMPORTACION.test(nombre)) {
      this.registro.error('Nombre de archivo de importación inesperado: no se borra.');
      return;
    }
    await rm(join(this.entorno.IMPORTACIONES_DIR, nombre), { force: true }).catch(
      (error: unknown) => {
        this.registro.error(`No se pudo borrar un archivo de importación (${nombreDe(error)}).`);
      },
    );
  }
}

/**
 * ¿Aplicar pide una reautenticación reciente? Un reemplazo borra; una lista de precios puede
 * cambiar lo que ve un cliente (o subir la lista 2 a la pública), y una de clientes, sus listas
 * y correos. El stock solo cambia existencias (context/12 B31).
 */
export function pideReautenticacion(tipo: TipoImportacion, modo: ModoImportacion): boolean {
  return modo === 'REEMPLAZO' || tipo !== 'STOCK';
}

/** Solo el nombre del error: el mensaje podría traer la URL de la BD o datos. */
function nombreDe(error: unknown): string {
  return error instanceof Error ? error.name : 'desconocido';
}
