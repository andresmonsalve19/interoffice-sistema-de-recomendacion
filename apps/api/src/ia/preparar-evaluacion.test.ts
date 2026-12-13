import { describe, expect, it } from 'vitest';
import {
  type BdRevisable,
  CORREO_ADMIN_EVALUACION,
  exigirBdDesechable,
  PreparacionRechazada,
} from './preparar-evaluacion.js';

/**
 * La guarda de la BD desechable (tarea 7.2, ADR-026) sin una BD: las pruebas con BD corren en
 * la de desarrollo, que tiene admins, así que el caso que pasa se prueba con conteos simulados.
 */
function bdCon(adminsReales: number, clientesReales: number) {
  const consultas: unknown[] = [];
  const bd = {
    adminUser: {
      count: (args: unknown) => {
        consultas.push(args);
        return Promise.resolve(adminsReales);
      },
    },
    client: {
      count: (args: unknown) => {
        consultas.push(args);
        return Promise.resolve(clientesReales);
      },
    },
  } as unknown as BdRevisable;
  return { bd, consultas };
}

describe('exigirBdDesechable', () => {
  it('deja pasar una BD con solo la cuenta de la evaluación y clientes de prueba', async () => {
    const { bd, consultas } = bdCon(0, 0);
    await expect(exigirBdDesechable(bd)).resolves.toBeUndefined();
    // Cuenta los admins que no son la cuenta de la evaluación y los clientes que no son de prueba.
    expect(consultas).toEqual([
      { where: { email: { not: CORREO_ADMIN_EVALUACION } } },
      { where: { esPrueba: false } },
    ]);
  });

  it('se niega con otra cuenta de admin', async () => {
    await expect(exigirBdDesechable(bdCon(1, 0).bd)).rejects.toThrow(/cuentas de admin/);
  });

  it('se niega con clientes reales', async () => {
    const intento = exigirBdDesechable(bdCon(0, 3).bd);
    await expect(intento).rejects.toBeInstanceOf(PreparacionRechazada);
    await expect(exigirBdDesechable(bdCon(0, 3).bd)).rejects.toThrow(/clientes reales/);
  });
});
