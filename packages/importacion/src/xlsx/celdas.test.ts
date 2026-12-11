import { describe, expect, it } from 'vitest';
import {
  formatoDePrecioValido,
  formatoDeTexto,
  formatoMuestraElValor,
  largoCelda,
  numeroCelda,
} from './celdas.js';

describe('formatos que muestran otro valor (auditoría, ronda 3)', () => {
  it('código y referencia de las listas: solo General y Texto (ronda 5)', () => {
    for (const bien of [undefined, '', 'General', '@']) {
      expect(formatoDeTexto(bien), String(bien)).toBe(true);
    }
    for (const malo of ['0', '#,##0', ';;;']) expect(formatoDeTexto(malo), malo).toBe(false);
  });

  it('documentos y correos: solo General, Texto, 0 y #,##0', () => {
    for (const bien of [undefined, '', 'General', '@', '0', '#,##0']) {
      expect(formatoMuestraElValor(bien), String(bien)).toBe(true);
    }
    const malos = [';;;', '0;-0;;@', '0;0;0;"ana@cliente.test"', '"55667788"', '[White]General'];
    for (const malo of [...malos, '#,##0,', '0%', '0.00']) {
      expect(formatoMuestraElValor(malo), malo).toBe(false);
    }
  });

  it('precios: solo la lista cerrada de los Excel actuales y de número (ronda 6)', () => {
    const buenos = [
      undefined,
      'General',
      '[$$-240A]#,##0',
      '"$"#,##0',
      '#,##0',
      '0',
      '#,##0_);(#,##0)',
      '[$$]#,##0.00',
      '"$"#,##0.00',
      // Contabilidad, como la entrega exceljs (sin las \ de los Excel de Interoffice).
      '_-"$" * #,##0_-;-"$" * #,##0_-;_-"$" * "-"_-;_-@_-',
    ];
    for (const bien of buenos) expect(formatoDePrecioValido(bien), String(bien)).toBe(true);
    const malos = ['"250.000"', '#,##0,', '#,##0,,"M"', '0%', '0.00E+00', '[Red]#,##0', '[>100]0'];
    // Escala con la coma antes del punto (cuarta ronda), fracciones y textos sin dígitos.
    const escala = ['#,##0,.00', '0,.0', '0.,', '#,##0.,', '0 ?/1000', '# ??/100', '0 "mil"'];
    const otros = ['[$mil-240A]0', '0*0', '0.0.0', '"$', '0 COP'];
    // Quinta ronda: signos visibles (un precio que se ve negativo) e idiomas raros.
    const signos = ['-0', '(0)', '0-0', '"-"0', '\\-0', '*-0', '[$-F800]0', '[$$-1240A0A]0'];
    for (const malo of signos) expect(formatoDePrecioValido(malo), malo).toBe(false);
    // Sexta ronda: en Excel en inglés, 250 con #,##0.000 se ve "250.000"; y otros que la lista
    // cerrada ya no acepta aunque se vean bien.
    for (const malo of ['#,##0.000', '000000000', '0.0', '"$" #,##0']) {
      expect(formatoDePrecioValido(malo), malo).toBe(false);
    }
    for (const malo of [...malos, ...escala, ...otros, '\\2#', ';;;', '"$"', '@']) {
      expect(formatoDePrecioValido(malo), malo).toBe(false);
    }
  });
});

describe('numeroCelda', () => {
  it('lee el número de una fórmula y de una celda con hipervínculo (ronda 6)', () => {
    expect(numeroCelda(12)).toBe(12);
    expect(numeroCelda({ formula: 'A1', result: 3 })).toBe(3);
    // Con hipervínculo exceljs entrega { text, hyperlink }; el texto puede ser un número.
    const vinculo = { text: 1234567.6 as unknown as string, hyperlink: 'https://x.test' };
    expect(numeroCelda(vinculo)).toBe(1234567.6);
    expect(numeroCelda('12')).toBeNull();
  });
});

describe('largoCelda', () => {
  it('mide sin armar el texto y tolera tramos sin texto', () => {
    expect(largoCelda(null)).toBe(0);
    expect(largoCelda('abc')).toBe(3);
    expect(largoCelda(new Date(Date.UTC(2026, 0, 1)))).toBe(10);
    const tramos = { richText: [{ text: 'ab' }, {} as { text: string }] };
    expect(largoCelda(tramos)).toBe(4); // 2 tramos + 2 caracteres
    expect(largoCelda({ text: 'abc', hyperlink: 'mailto:x' })).toBe(3);
  });
});
