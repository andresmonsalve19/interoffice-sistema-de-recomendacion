import { Controller, Get, Inject, Query } from '@nestjs/common';
import { z } from 'zod';
import { uuid } from '../comun/esquemas.js';
import { ValidacionZod } from '../comun/validacion.js';
import { AuditoriaService, type CursorAuditoria } from './auditoria.service.js';

export const LIMITE_AUDITORIA = { defecto: 50, maximo: 100 } as const;

/** El cursor viaja opaco: base64url de `fecha ISO|id`. */
export function codificarCursor(cursor: CursorAuditoria): string {
  return Buffer.from(`${cursor.fecha.toISOString()}|${cursor.id}`).toString('base64url');
}

const esquemaCursorDecodificado = z.tuple([z.iso.datetime(), uuid()]);

const fecha = z.iso.datetime({ offset: true }).transform((texto) => new Date(texto));

/** Filtros del listado. Estricto: un parámetro desconocido o repetido es un 400. */
export const esquemaFiltroAuditoria = z.strictObject({
  accion: z
    .string()
    .max(80)
    // Mayúsculas por la acción de la semilla (`SEED_FICTICIO`).
    .regex(/^[A-Za-z_]+(\.[A-Za-z_]+)*$/)
    .optional(),
  entidad: z
    .string()
    .max(60)
    .regex(/^[A-Za-z]+$/)
    .optional(),
  entidadId: z.string().min(1).max(100).optional(),
  actorId: uuid().optional(),
  desde: fecha.optional(),
  hasta: fecha.optional(),
  cursor: z
    .string()
    .max(200)
    .regex(/^[A-Za-z0-9_-]+$/)
    .transform((texto, ctx): CursorAuditoria => {
      const partes = Buffer.from(texto, 'base64url').toString('utf8').split('|');
      const leido = esquemaCursorDecodificado.safeParse(partes);
      if (!leido.success) {
        ctx.addIssue({ code: 'custom', message: 'Cursor inválido.' });
        return z.NEVER;
      }
      return { fecha: new Date(leido.data[0]), id: leido.data[1] };
    })
    .optional(),
  limite: z.coerce
    .number()
    .int()
    .min(1)
    .max(LIMITE_AUDITORIA.maximo)
    .default(LIMITE_AUDITORIA.defecto),
});

/** Consulta de la auditoría desde el panel (docs/03 §5). Exige la sesión completa (guardia). */
@Controller('admin-api/auditoria')
export class AuditoriaController {
  constructor(@Inject(AuditoriaService) private readonly auditoria: AuditoriaService) {}

  @Get()
  async listar(
    @Query(new ValidacionZod(esquemaFiltroAuditoria))
    filtro: z.output<typeof esquemaFiltroAuditoria>,
  ) {
    const { cursor, ...resto } = filtro;
    const { filas, siguiente } = await this.auditoria.listar({ ...resto, despuesDe: cursor });
    return { filas, siguiente: siguiente ? codificarCursor(siguiente) : null };
  }
}
