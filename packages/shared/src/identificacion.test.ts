import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  TEXTO_HABEAS_DATA,
  TEXTO_SEGUIMIENTO,
  VERSION_HABEAS_DATA,
  VERSION_SEGUIMIENTO,
} from './identificacion.js';

/**
 * SHA-256 del texto de cada versión de la autorización de datos. Editar el texto sin cambiar la
 * versión rompe esta prueba: la versión que guarda la API debe nombrar el texto que se vio.
 */
const HUELLAS: Record<string, string> = {
  'borrador-2026-12': 'fc8078eee3e8a2ba098237524ac5a60bb8ae2bec77509bd6bf32127ba08ce383',
  '2026-12-18': '5bc72f9ed5413bcb94971e8dbe7202cec98ae5e18be34162a4b29068d4031d22',
};

/** Lo mismo para la casilla opcional del seguimiento comercial. */
const HUELLAS_SEGUIMIENTO: Record<string, string> = {
  '2026-12-18': 'bc5c4a180a023721017262bb67ed1381df292143171d18eb9a1278bcfa0eaa2d',
};

describe('autorización de datos', () => {
  it('el texto corresponde a su versión (cambiar los dos a la vez)', () => {
    const huella = createHash('sha256').update(TEXTO_HABEAS_DATA, 'utf8').digest('hex');
    expect(HUELLAS[VERSION_HABEAS_DATA]).toBe(huella);
    const seguimiento = createHash('sha256').update(TEXTO_SEGUIMIENTO, 'utf8').digest('hex');
    expect(HUELLAS_SEGUIMIENTO[VERSION_SEGUIMIENTO]).toBe(seguimiento);
  });

  it('nombra al responsable y la ley', () => {
    expect(TEXTO_HABEAS_DATA).toMatch(/^Autorizo a Comercializadora Interoffice S\.A\.S\./);
    expect(TEXTO_HABEAS_DATA).toContain('Ley 1581 de 2012');
    expect(TEXTO_HABEAS_DATA).toContain('NIT 901.735.027-1');
    // El seguimiento comercial va aparte y opcional: el texto principal no lo autoriza.
    expect(TEXTO_HABEAS_DATA).toContain('solo ocurre si lo acepto aparte');
  });
});
