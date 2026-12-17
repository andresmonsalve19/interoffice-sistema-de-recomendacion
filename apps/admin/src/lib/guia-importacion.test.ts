import { describe, expect, it } from 'vitest';
import { GUIAS, letraColumna, nombreRecomendado } from './guia-importacion';

describe('guía de importación', () => {
  it('cada fila de ejemplo tiene una celda por columna', () => {
    for (const guia of Object.values(GUIAS)) {
      for (const fila of guia.filas) expect(fila.celdas).toHaveLength(guia.columnas.length);
    }
  });

  it('no habla del código al correo de la lista 2 (ADR-036)', () => {
    const texto = JSON.stringify(GUIAS);
    expect(texto).not.toMatch(/código al correo|código de verificación|pide un código/i);
  });

  it('nombra las columnas con letras de Excel', () => {
    expect(letraColumna(0)).toBe('A');
    expect(letraColumna(6)).toBe('G');
  });

  it('recomienda el nombre con la fecha de Colombia', () => {
    // 2026-12-16 02:00 UTC es todavía el 15 en Bogotá (UTC−5).
    const hoy = new Date('2026-12-16T02:00:00Z');
    expect(nombreRecomendado('LISTA', hoy, 2)).toBe('lista-2-2026-12-15.xlsx');
    expect(nombreRecomendado('LISTA', hoy)).toBe('lista-1-2026-12-15.xlsx');
    expect(nombreRecomendado('STOCK', hoy)).toBe('stock-2026-12-15.xlsx');
    expect(nombreRecomendado('CLIENTES', hoy)).toBe('clientes-2026-12-15.xlsx');
  });
});
