import { describe, expect, it } from 'vitest';
import { quitarInvisibles, tieneInvisibles } from './texto.js';

const de = (...puntos: number[]) => String.fromCodePoint(...puntos);

describe('tieneInvisibles', () => {
  it.each([
    ['texto normal', 'Silla KAN (GR) — 2 años de garantía, ñandú'],
    ['un emoji sin selector de variación', 'Llega pronto 🚚'],
  ])('acepta %s', (_, texto) => {
    expect(tieneInvisibles(texto)).toBe(false);
  });

  it.each([
    ['control (ESC)', de(0x1b)],
    ['ancho cero', de(0x200b)],
    ['cambio de dirección', de(0x202e)],
    ['etiqueta', de(0xe0049)],
    ['selector de variación', de(0xfe0f)],
    ['selector de variación suplementario', de(0xe0100)],
    ['separador de grafemas', de(0x034f)],
    ['relleno Hangul', de(0x3164)],
    ['relleno Hangul de media anchura', de(0xffa0)],
    ['braille en blanco', de(0x2800)],
    ['uso privado', de(0xe000)],
    ['sin asignar', de(0x0378)],
    ['sustituto suelto', '\uD800'],
  ])('rechaza %s', (_, caracter) => {
    expect(tieneInvisibles(`Llega pronto.${caracter}`)).toBe(true);
  });

  it('rechaza un emoji con selector de variación (context/12 B31)', () => {
    expect(tieneInvisibles(`Con cariño ${de(0x2764, 0xfe0f)}`)).toBe(true);
  });

  it('acepta saltos y tabulaciones solo si se piden', () => {
    expect(tieneInvisibles('una\nlínea\tmás')).toBe(true);
    expect(tieneInvisibles('una\nlínea\tmás', { saltos: true })).toBe(false);
    expect(tieneInvisibles(`una\n${de(0x200b)}`, { saltos: true })).toBe(true);
  });
});

describe('quitarInvisibles', () => {
  it('quita los invisibles y deja los saltos y las tildes', () => {
    expect(quitarInvisibles('Sil​la‮ ergonómica\n\tcon\u{E0041} malla')).toBe(
      'Silla ergonómica\n\tcon malla',
    );
  });
});
