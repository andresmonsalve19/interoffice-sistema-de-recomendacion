import { Prisma } from '@interoffice/db';
import { describe, expect, it } from 'vitest';
import { traducirErrorBd } from './bd.js';

const errorPrisma = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('falla', {
    code,
    clientVersion: 'prueba',
    ...(meta ? { meta } : {}),
  });

/** Como lo da Prisma 7 con el adaptador de pg (comprobado con un bloqueo mutuo real). */
const crudo = (originalCode: string) =>
  errorPrisma('P2010', {
    driverAdapterError: {
      name: 'DriverAdapterError',
      cause: { originalCode, originalMessage: 'deadlock detected' },
    },
  });

const respuesta = (error: unknown) => {
  try {
    traducirErrorBd(error, { duplicado: 'Repetido.' });
  } catch (lanzado) {
    return lanzado;
  }
};

describe('traducirErrorBd', () => {
  it('un cruce entre transacciones es 409 conflicto', () => {
    expect(respuesta(errorPrisma('P2034'))).toMatchObject({ codigo: 'conflicto' });
    // Revisión de la 3.4: en una consulta cruda (FOR UPDATE) llega como P2010.
    expect(respuesta(crudo('40P01'))).toMatchObject({ codigo: 'conflicto' });
    expect(respuesta(crudo('40001'))).toMatchObject({ codigo: 'conflicto' });
  });

  it('otra falla de una consulta cruda sigue siendo un error interno', () => {
    const error = crudo('22012');
    expect(respuesta(error)).toBe(error);
    const sinMeta = errorPrisma('P2010');
    expect(respuesta(sinMeta)).toBe(sinMeta);
  });

  it('un duplicado con mensaje es 409 duplicado', () => {
    expect(respuesta(errorPrisma('P2002'))).toMatchObject({ codigo: 'duplicado' });
  });
});
