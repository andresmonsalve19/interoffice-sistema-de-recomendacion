import { Inject, Injectable } from '@nestjs/common';
import type { ClientePrisma, Prisma } from '@interoffice/db';
import { PRISMA } from '../configuracion.js';
import { cambiosAuditables, type EntidadAuditable } from '@interoffice/db/auditoria';

/** El cliente o la transacción del cambio que se audita. */
export type ConsultasAuditoria = Pick<ClientePrisma, 'auditLog'>;

export interface CambioAuditado {
  /** Nulo si lo hace el sistema (jobs). */
  actorId: string | null;
  /** `entidad.verbo` en minúsculas, p. ej. `producto.editado`. */
  accion: string;
  entidad: EntidadAuditable;
  entidadId: string | null;
  /** La fila antes del cambio (nulo al crear). Se filtra con la lista permitida. */
  antes: Readonly<Record<string, unknown>> | null;
  /** La fila después del cambio, o solo lo editado (nulo al borrar). */
  despues: Readonly<Record<string, unknown>> | null;
  ip: string | null;
}

/** Posición en el listado: la fecha y el id de la última fila vista. */
export interface CursorAuditoria {
  fecha: Date;
  id: string;
}

export interface FiltroAuditoria {
  accion?: string | undefined;
  entidad?: string | undefined;
  entidadId?: string | undefined;
  actorId?: string | undefined;
  desde?: Date | undefined;
  hasta?: Date | undefined;
  despuesDe?: CursorAuditoria | undefined;
  limite: number;
}

export interface FilaAuditoria {
  id: string;
  fecha: Date;
  accion: string;
  entidad: string;
  entidadId: string | null;
  actor: { id: string; nombre: string } | null;
  antes: Prisma.JsonValue;
  despues: Prisma.JsonValue;
  ip: string | null;
}

/** Filas por inserción en `registrarCambios`. */
export const LOTE_AUDITORIA = 1000;

/** La fila de `AuditLog` de un cambio, con solo los campos permitidos (`@interoffice/db/auditoria`). */
function filaDe(cambio: CambioAuditado): Prisma.AuditLogCreateManyInput {
  const { antes, despues } = cambiosAuditables(cambio.entidad, cambio.antes, cambio.despues);
  return {
    actorId: cambio.actorId,
    accion: cambio.accion,
    entidad: cambio.entidad,
    entidadId: cambio.entidadId,
    ip: cambio.ip,
    ...(antes ? { antes } : {}),
    ...(despues ? { despues } : {}),
  };
}

/**
 * Auditoría de los cambios del admin (docs/03 §5). `AuditLog` es de solo inserción en la BD
 * (triggers y permisos, ADR-003). Los eventos de la autenticación los escribe su repositorio.
 */
@Injectable()
export class AuditoriaService {
  constructor(@Inject(PRISMA) private readonly bd: ConsultasAuditoria) {}

  /**
   * Registra un cambio con su antes y después (solo los campos permitidos, `@interoffice/db/auditoria`). Pase
   * la transacción del cambio (`tx`) para que queden los dos o ninguno.
   */
  async registrarCambio(cambio: CambioAuditado, bd: ConsultasAuditoria = this.bd): Promise<void> {
    await bd.auditLog.create({ data: filaDe(cambio) });
  }

  /**
   * Como `registrarCambio`, pero varios en una sola inserción: para los cambios en cascada
   * (p. ej. los precios de una lista grande), que uno por uno alargarían la transacción.
   */
  async registrarCambios(
    cambios: readonly CambioAuditado[],
    bd: ConsultasAuditoria = this.bd,
  ): Promise<void> {
    // En lotes: PostgreSQL acepta hasta 65 535 parámetros por sentencia (~8 por fila).
    for (let desde = 0; desde < cambios.length; desde += LOTE_AUDITORIA) {
      await bd.auditLog.createMany({
        data: cambios.slice(desde, desde + LOTE_AUDITORIA).map(filaDe),
      });
    }
  }

  /**
   * Del más reciente al más viejo, por páginas: `siguiente` es el cursor de la página que
   * sigue (nulo si no hay más). El orden (fecha, id) es total: no se repiten ni saltan filas.
   */
  async listar(
    filtro: FiltroAuditoria,
  ): Promise<{ filas: FilaAuditoria[]; siguiente: CursorAuditoria | null }> {
    const fecha: Prisma.DateTimeFilter = {};
    if (filtro.desde) fecha.gte = filtro.desde;
    if (filtro.hasta) fecha.lt = filtro.hasta;
    const { despuesDe } = filtro;
    const filas = await this.bd.auditLog.findMany({
      where: {
        ...(filtro.accion ? { accion: filtro.accion } : {}),
        ...(filtro.entidad ? { entidad: filtro.entidad } : {}),
        ...(filtro.entidadId ? { entidadId: filtro.entidadId } : {}),
        ...(filtro.actorId ? { actorId: filtro.actorId } : {}),
        ...(filtro.desde || filtro.hasta ? { createdAt: fecha } : {}),
        ...(despuesDe
          ? {
              OR: [
                { createdAt: { lt: despuesDe.fecha } },
                { createdAt: despuesDe.fecha, id: { lt: despuesDe.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filtro.limite + 1,
      select: {
        id: true,
        createdAt: true,
        accion: true,
        entidad: true,
        entidadId: true,
        antes: true,
        despues: true,
        ip: true,
        actor: { select: { id: true, nombre: true } },
      },
    });
    const pagina = filas.slice(0, filtro.limite).map(({ createdAt, ...fila }) => ({
      ...fila,
      fecha: createdAt,
    }));
    const ultima = pagina.at(-1);
    return {
      filas: pagina,
      siguiente:
        filas.length > filtro.limite && ultima ? { fecha: ultima.fecha, id: ultima.id } : null,
    };
  }
}
