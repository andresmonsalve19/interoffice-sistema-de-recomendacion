import { describe, expect, it } from 'vitest';
import { texto, textoLargo, textoOpcional, textoPosiblementeVacio } from './esquemas.js';

describe('textos de la API', () => {
  const invisibles = [
    ['cambio de dirección', 'Silla\u202Eatnev'],
    ['aislamiento bidi', 'MS\u2066'],
    ['ancho cero', 'EV\u200BO'],
    ['unión de ancho cero', 'a\u200Db'],
    ['guion suave', 'si\u00ADlla'],
    ['carácter de control', 'Silla\u0007'],
  ] as const;

  it.each(invisibles)('rechaza un carácter invisible (%s)', (_caso, valor) => {
    for (const esquema of [texto(100), textoLargo(100), textoOpcional(100)]) {
      const resultado = esquema.safeParse(valor);
      expect(resultado.success).toBe(false);
      expect(resultado.error?.issues[0]?.message).toBe(
        'Tiene caracteres invisibles; escríbalo de nuevo.',
      );
    }
  });

  it('normaliza los espacios de una línea y conserva los saltos de un texto largo', () => {
    expect(texto(100).parse('  Silla \t  gerencial ')).toBe('Silla gerencial');
    expect(textoLargo(100).parse(' Línea 1\r\nLínea 2\n\tsangría ')).toBe(
      'Línea 1\nLínea 2\n\tsangría',
    );
    expect(textoOpcional(100).parse('   ')).toBeNull();
    expect(textoOpcional(100).parse(null)).toBeNull();
    // La marca de orden de bytes cuenta como espacio en JavaScript: se normaliza, no queda.
    expect(texto(100).parse('\uFEFFSilla\uFEFF')).toBe('Silla');
    expect(textoPosiblementeVacio(20).parse('  ')).toBe('');
    expect(textoPosiblementeVacio(20).safeParse('p\u200B1').success).toBe(false);
    // Tildes, eñes y símbolos comunes no son invisibles.
    expect(texto(100).parse('Señal ÁÉÍÓÚ ü ° ½ — “x”')).toBe('Señal ÁÉÍÓÚ ü ° ½ — “x”');
  });
});
