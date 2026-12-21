import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma, Prisma } from '@interoffice/db';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { Actor } from '../auth-admin/guardia.js';
import { noEncontrado, traducirErrorBd } from '../comun/bd.js';
import { ErrorApi } from '../comun/error-api.js';
import { definidos, type Edicion } from '../comun/esquemas.js';
import { PRISMA } from '../configuracion.js';
import { quitarPreciosAuditados } from './quitar-precios.js';

const CAMPOS = {
  id: true,
  numero: true,
  nombre: true,
  descripcion: true,
  vigencia: true,
  esDefault: true,
  requiereOtp: true,
  esPrueba: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.PriceListSelect;

const NO_EXISTE = 'La lista de precios no existe.';

/**
 * El mayor número de lista: el lector del Excel de clientes y su plantilla admiten hasta 999.
 */
export const MAX_NUMERO_LISTA = 999;

/** Hasta esta, las listas vienen con el sistema y no se borran (migración `listas_base`). */
export const NUMERO_LISTA_BASE = 2;

/** Llave del bloqueo de Postgres que da los números de dos listas creadas a la vez. */
const BLOQUEO_NUMERO_LISTA = 4_005_009;

export interface DatosLista {
  numero: number;
  nombre: string;
  descripcion: string | null;
  vigencia: string | null;
}

/**
 * Listas de precios (tarea 3.4, RF-A2). Una lista nueva nunca es la de defecto y siempre exige
 * el código al correo (CHECK de la BD: así no queda una lista abierta por error). Cuál es la
 * de defecto no se cambia desde aquí: cambiaría los precios de todos los visitantes. El
 * número no cambia: lo copian las cotizaciones y las conversaciones.
 */
@Injectable()
export class ListasService {
  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(AuditoriaService) private readonly auditoria: AuditoriaService,
  ) {}

  async listar() {
    const filas = await this.bd.priceList.findMany({
      orderBy: { numero: 'asc' },
      select: { ...CAMPOS, _count: { select: { items: true, clientes: true } } },
    });
    return filas.map(({ _count, ...fila }) => ({
      ...fila,
      precios: _count.items,
      clientes: _count.clientes,
    }));
  }

  async detalle(id: string) {
    const lista = await this.bd.priceList.findUnique({
      where: { id },
      select: { ...CAMPOS, _count: { select: { items: true, clientes: true } } },
    });
    if (!lista) throw noEncontrado(NO_EXISTE);
    const { _count, ...fila } = lista;
    return { ...fila, precios: _count.items, clientes: _count.clientes };
  }

  /** Nace vacía (decisión del usuario, 2026-12-21): los precios se ponen a mano o por Excel. */
  async crear(
    { numero: pedido, ...datos }: Omit<DatosLista, 'numero'> & { numero?: number | undefined },
    actor: Actor,
  ) {
    try {
      return await this.bd.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BLOQUEO_NUMERO_LISTA})`;
        const numero = pedido ?? (await this.siguienteNumero(tx));
        const creada = await tx.priceList.create({
          data: { ...datos, numero, esDefault: false, requiereOtp: true },
          select: CAMPOS,
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'lista.creada',
            entidad: 'PriceList',
            entidadId: creada.id,
            antes: null,
            despues: creada,
          },
          tx,
        );
        return creada;
      });
    } catch (error) {
      traducirErrorBd(error, { duplicado: 'Ya existe una lista con ese número.' });
    }
  }

  /** El siguiente al mayor; si ya no hay, el primero libre. */
  private async siguienteNumero(tx: Pick<Prisma.TransactionClient, 'priceList'>): Promise<number> {
    const usados = new Set(
      (await tx.priceList.findMany({ select: { numero: true } })).map((l) => l.numero),
    );
    const siguiente = Math.max(0, ...usados) + 1;
    if (siguiente <= MAX_NUMERO_LISTA) return siguiente;
    for (let n = 1; n <= MAX_NUMERO_LISTA; n += 1) if (!usados.has(n)) return n;
    throw new ErrorApi(409, 'sin_numeros', `No caben más de ${MAX_NUMERO_LISTA} listas.`);
  }

  async editar(id: string, datos: Edicion<Omit<DatosLista, 'numero'>>, actor: Actor) {
    try {
      return await this.bd.$transaction(async (tx) => {
        const antes = await tx.priceList.findUnique({ where: { id }, select: CAMPOS });
        if (!antes) throw noEncontrado(NO_EXISTE);
        const despues = await tx.priceList.update({
          where: { id },
          data: definidos(datos),
          select: CAMPOS,
        });
        await this.auditoria.registrarCambio(
          {
            ...actor,
            accion: 'lista.editada',
            entidad: 'PriceList',
            entidadId: id,
            antes,
            despues,
          },
          tx,
        );
        return despues;
      });
    } catch (error) {
      traducirErrorBd(error, { noEncontrado: NO_EXISTE });
    }
  }

  /**
   * Con reautenticación (docs/03 §2). No se borra la de defecto, ni una con clientes (se
   * reasignan antes) o con importaciones (su historial la necesita). Se van con ella sus
   * precios y las sesiones viejas que la usaban (de clientes ya reasignados, revocadas).
   */
  async borrar(id: string, actor: Actor) {
    await this.bd.$transaction(async (tx) => {
      const bloqueada = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "PriceList" WHERE id = ${id}::uuid FOR UPDATE`;
      if (bloqueada.length === 0) throw noEncontrado(NO_EXISTE);
      const antes = await tx.priceList.findUniqueOrThrow({ where: { id }, select: CAMPOS });
      const usos = await tx.priceList.findUniqueOrThrow({
        where: { id },
        select: { _count: { select: { clientes: true, importaciones: true } } },
      });
      if (antes.esDefault) {
        throw new ErrorApi(409, 'lista_por_defecto', 'La lista por defecto no se puede borrar.');
      }
      // Las listas 1 y 2 las crea la migración `listas_base` y el sistema cuenta con ellas.
      if (antes.numero <= NUMERO_LISTA_BASE) {
        throw new ErrorApi(409, 'lista_base', 'Las listas 1 y 2 vienen con el sistema.');
      }
      if (usos._count.clientes > 0) {
        throw new ErrorApi(
          409,
          'en_uso',
          'La lista tiene clientes: asígneles otra lista antes de borrarla.',
        );
      }
      if (usos._count.importaciones > 0) {
        throw new ErrorApi(
          409,
          'en_uso',
          'La lista tiene importaciones en el historial: no se puede borrar.',
        );
      }
      // Sesiones que quedaron atadas a la lista (Restrict en la BD). Ninguna está activa: no
      // hay clientes en la lista y la de defecto no se borra.
      await tx.clientSession.deleteMany({ where: { priceListId: id } });
      await quitarPreciosAuditados(tx, this.auditoria, actor, { priceListId: id });
      try {
        await tx.priceList.delete({ where: { id } });
      } catch (error) {
        traducirErrorBd(error, { enUso: 'La lista está en uso.' });
      }
      await this.auditoria.registrarCambio(
        {
          ...actor,
          accion: 'lista.borrada',
          entidad: 'PriceList',
          entidadId: id,
          antes,
          despues: null,
        },
        tx,
      );
    });
  }
}
