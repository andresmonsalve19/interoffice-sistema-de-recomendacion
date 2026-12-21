import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  autorizacionAceptada,
  MARCA_VIGENCIA,
  normalizarTextoLegal,
  TEXTOS_LEGALES,
  TIPOS_TEXTO_LEGAL,
  versionNueva,
} from './textos-legales.js';

/** SHA-256 de la política de cada versión del código: cambiar los dos a la vez. */
const HUELLAS_POLITICA: Record<string, string> = {
  '2026-12-21': '4443ba0ccb09d65677559b86c136c98b40b59808a21840ea1898267a6a05f3d4',
};

describe('textos legales', () => {
  it('los originales caben en sus topes y ya están normalizados', () => {
    for (const tipo of TIPOS_TEXTO_LEGAL) {
      const { original, min, max } = TEXTOS_LEGALES[tipo];
      expect(original.texto.length, tipo).toBeGreaterThanOrEqual(min);
      expect(original.texto.length, tipo).toBeLessThanOrEqual(max);
      expect(normalizarTextoLegal(original.texto), tipo).toBe(original.texto);
    }
  });

  it('la política corresponde a su versión y dice desde cuándo rige', () => {
    const { version, texto } = TEXTOS_LEGALES.POLITICA.original;
    expect(createHash('sha256').update(texto, 'utf8').digest('hex')).toBe(
      HUELLAS_POLITICA[version],
    );
    expect(texto).toContain(MARCA_VIGENCIA);
    expect(texto.match(/^## /gm)).toHaveLength(10);
  });

  it('numera las versiones del mismo día', () => {
    expect(versionNueva('2027-01-05', ['2026-12-17'])).toBe('2027-01-05');
    expect(versionNueva('2027-01-05', ['2027-01-05'])).toBe('2027-01-05.2');
    expect(versionNueva('2027-01-05', ['2027-01-05', '2027-01-05.2'])).toBe('2027-01-05.3');
  });

  it('quien aceptó una versión publicada conserva la suya; el borrador y nada, no', () => {
    expect(autorizacionAceptada('2026-12-17')).toBe(true);
    expect(autorizacionAceptada('2027-03-01.2')).toBe(true);
    expect(autorizacionAceptada('borrador-2026-12')).toBe(false);
    expect(autorizacionAceptada(null)).toBe(false);
  });
});
