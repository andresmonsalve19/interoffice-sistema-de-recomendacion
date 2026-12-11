import { describe, expect, it } from 'vitest';
import { COLUMNAS_SECRETAS } from './cliente.js';
import { Prisma } from './generated/prisma/client.js';

/** Campos cuyo nombre delata un secreto: si aparece uno nuevo, debe quedar omitido. */
const PATRON_SECRETO = /(Hash|Enc)$|secret|password/i;
/** Hash seudonimizado de la IP: no es un secreto de autenticación. */
const PERMITIDOS = new Set(['ClientSession.ipHash']);

describe('COLUMNAS_SECRETAS', () => {
  it('omite toda columna del esquema que guarda un secreto', () => {
    const espacio = Prisma as unknown as Record<string, Record<string, string> | undefined>;
    const faltantes: string[] = [];

    for (const modelo of Object.values(Prisma.ModelName)) {
      const campos = espacio[`${modelo}ScalarFieldEnum`];
      expect(campos, `sin enum de campos para ${modelo}`).toBeDefined();
      const clave = (modelo.charAt(0).toLowerCase() +
        modelo.slice(1)) as keyof typeof COLUMNAS_SECRETAS;
      const omitidas: Readonly<Record<string, boolean>> = COLUMNAS_SECRETAS[clave] ?? {};

      for (const campo of Object.values(campos ?? {})) {
        const nombre = `${modelo}.${campo}`;
        if (PATRON_SECRETO.test(campo) && !omitidas[campo] && !PERMITIDOS.has(nombre)) {
          faltantes.push(nombre);
        }
      }
    }

    expect(faltantes).toEqual([]);
  });
});
