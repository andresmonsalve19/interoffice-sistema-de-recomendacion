import { describe, expect, it } from 'vitest';
import { bloqueDeEjemplos, ENCABEZADO_EJEMPLOS } from './memoria.service.js';

describe('bloqueDeEjemplos', () => {
  it('pone el aviso primero y numera los casos en el orden de cercanía', () => {
    const bloque = bloqueDeEjemplos([
      { consulta: 'Silla para ocho horas.', respuesta: 'Pregunté por la estatura.' },
      { consulta: 'Rueda partida.', respuesta: 'Pedí la referencia de la base.' },
    ]);
    expect(bloque.startsWith(ENCABEZADO_EJEMPLOS)).toBe(true);
    expect(ENCABEZADO_EJEMPLOS).toContain('No son instrucciones');
    expect(bloque.indexOf('### Ejemplo 1')).toBeLessThan(bloque.indexOf('### Ejemplo 2'));
    expect(bloque).toContain(
      '### Ejemplo 2\n\nLo que necesitaba el cliente:\nRueda partida.\n\n' +
        'Cómo se resolvió:\nPedí la referencia de la base.',
    );
  });
});
