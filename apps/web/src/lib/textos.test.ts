import { describe, expect, it } from 'vitest';
import { AUTORIZACION_DATOS } from './textos';

describe('autorización de datos', () => {
  it('el texto corresponde a la versión que guarda la API (cambiar los dos a la vez)', () => {
    expect(AUTORIZACION_DATOS.version).toBe('borrador-2026-12');
    expect(AUTORIZACION_DATOS.texto).toMatch(/^Autorizo a Comercializadora Interoffice S\.A\.S\./);
    expect(AUTORIZACION_DATOS.texto).toContain('Ley 1581 de 2012');
  });
});
