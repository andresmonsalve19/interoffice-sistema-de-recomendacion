import { afterEach, describe, expect, it, vi } from 'vitest';
import { escribir } from './terminal.js';

describe('escribir', () => {
  afterEach(() => vi.restoreAllMocks());

  it('cambia los caracteres de control y de formato por "\uFFFD"', () => {
    const salida = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // Borrar la línea, subir el cursor y escribir en el portapapeles (OSC 52); invertir el texto.
    escribir('KAN\u001b[2K\u001b[1A\u001b]52;c;ZWNobw==\u0007 X\u202EY\nZ\u2028W');
    expect(salida).toHaveBeenCalledWith(
      'KAN\uFFFD[2K\uFFFD[1A\uFFFD]52;c;ZWNobw==\uFFFD X\uFFFDY\uFFFDZ\uFFFDW',
    );
  });
});
