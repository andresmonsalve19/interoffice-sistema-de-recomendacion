import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TEXTO_HABEAS_DATA, VERSION_HABEAS_DATA } from './identificacion.js';

/**
 * SHA-256 del texto de cada versión de la autorización de datos. Editar el texto sin cambiar la
 * versión rompe esta prueba: la versión que guarda la API debe nombrar el texto que se vio.
 */
const HUELLAS: Record<string, string> = {
  'borrador-2026-12': 'fc8078eee3e8a2ba098237524ac5a60bb8ae2bec77509bd6bf32127ba08ce383',
};

describe('autorización de datos', () => {
  it('el texto corresponde a su versión (cambiar los dos a la vez)', () => {
    const huella = createHash('sha256').update(TEXTO_HABEAS_DATA, 'utf8').digest('hex');
    expect(HUELLAS[VERSION_HABEAS_DATA]).toBe(huella);
  });

  it('nombra al responsable y la ley', () => {
    expect(TEXTO_HABEAS_DATA).toMatch(/^Autorizo a Comercializadora Interoffice S\.A\.S\./);
    expect(TEXTO_HABEAS_DATA).toContain('Ley 1581 de 2012');
  });
});
