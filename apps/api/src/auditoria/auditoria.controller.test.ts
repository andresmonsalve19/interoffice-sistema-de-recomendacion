import { describe, expect, it } from 'vitest';
import {
  codificarCursor,
  esquemaFiltroAuditoria,
  LIMITE_AUDITORIA,
} from './auditoria.controller.js';

const ID = '0193a1b2-0000-7000-8000-000000000001';

describe('filtros del listado de auditoría', () => {
  it('sin parámetros usa el límite por defecto', () => {
    expect(esquemaFiltroAuditoria.parse({})).toEqual({ limite: LIMITE_AUDITORIA.defecto });
  });

  it('lee fechas, límite y un cursor emitido por la API', () => {
    const cursor = { fecha: new Date('2026-12-11T15:00:00.123Z'), id: ID };
    expect(
      esquemaFiltroAuditoria.parse({
        accion: 'admin.login_fallido',
        entidad: 'AdminUser',
        desde: '2026-12-01T00:00:00-05:00',
        limite: '10',
        cursor: codificarCursor(cursor),
      }),
    ).toEqual({
      accion: 'admin.login_fallido',
      entidad: 'AdminUser',
      desde: new Date('2026-12-01T05:00:00.000Z'),
      limite: 10,
      cursor,
    });
  });

  it.each([
    ['un parámetro desconocido', { orden: 'asc' }],
    ['un parámetro repetido', { accion: ['admin.login', 'admin.logout'] }],
    ['un límite mayor al máximo', { limite: String(LIMITE_AUDITORIA.maximo + 1) }],
    ['un límite de cero', { limite: '0' }],
    ['una fecha sin zona', { desde: '2026-12-01T00:00:00' }],
    ['un actor que no es UUID', { actorId: '1' }],
    ['una acción con mayúsculas o símbolos', { accion: 'Admin.login;' }],
    ['un cursor inventado', { cursor: Buffer.from('ayer|1').toString('base64url') }],
    ['un cursor que no es base64url', { cursor: 'a+b/c=' }],
  ])('rechaza %s', (_caso, entrada) => {
    expect(esquemaFiltroAuditoria.safeParse(entrada).success).toBe(false);
  });
});
