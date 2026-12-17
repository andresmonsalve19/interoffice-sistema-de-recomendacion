import { describe, expect, it } from 'vitest';
import { hayConTodasLasPalabras } from './catalogo-asesor.service.js';
import { compactar, palabras } from './texto.js';

/** Un producto del índice de búsqueda: sus palabras y sus códigos, como `indice()`. */
function producto(texto: string, codigos: string[]) {
  return {
    fila: { id: texto },
    indice: { palabras: palabras(texto), codigos: codigos.map(compactar) },
  };
}

const CATALOGO = [
  producto('DC-680 Silla alta cajero espaldar alto', ['DC-680']),
  producto('BR006PP Brazos ajustables', ['BR006PP']),
];

describe('búsquedas sin resultado (ADR-043)', () => {
  it('hay resultado si un producto tiene todas las palabras, sin importar tildes ni plural', () => {
    expect(hayConTodasLasPalabras('sillas altas', CATALOGO)).toBe(true);
    expect(hayConTodasLasPalabras('brazos ajustables', CATALOGO)).toBe(true);
  });

  it('hay resultado con el código exacto o dentro de lo buscado', () => {
    expect(hayConTodasLasPalabras('dc 680', CATALOGO)).toBe(true);
    expect(hayConTodasLasPalabras('necesito la DC-680 negra', CATALOGO)).toBe(true);
  });

  it('no hay resultado si ningún producto tiene todas las palabras, aunque tenga algunas', () => {
    expect(hayConTodasLasPalabras('silla rosada', CATALOGO)).toBe(false);
    expect(hayConTodasLasPalabras('escritorio en L', CATALOGO)).toBe(false);
  });
});
