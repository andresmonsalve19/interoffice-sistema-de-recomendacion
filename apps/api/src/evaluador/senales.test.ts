import { describe, expect, it } from 'vitest';
import { senalesDe } from './evaluador.service.js';

const sinNada = { herramientas: [], delegaciones: [], guardian: [], interrumpido: false };

describe('senalesDe', () => {
  it('cuenta los turnos, los «no encontré», las interrupciones y el primer precio', () => {
    const mensajes = [
      { rol: 'USUARIO' as const, contenido: 'Busco un pistón' },
      { rol: 'ASISTENTE' as const, contenido: 'No lo encontré en el catálogo.' },
      { rol: 'USUARIO' as const, contenido: 'Y una silla' },
      { rol: 'ASISTENTE' as const, contenido: 'No encontramos esa, pero…' },
      { rol: 'USUARIO' as const, contenido: 'Otra' },
      { rol: 'ASISTENTE' as const, contenido: 'Le recomiendo la Atlas.' },
      { rol: 'ASISTENTE' as const, contenido: 'Le muestro otra' },
    ];
    const registros = new Map([
      [1, sinNada],
      [3, { ...sinNada, guardian: ['PRECIO' as const, 'PLAZO' as const] }],
      [5, { ...sinNada, herramientas: ['precio_para_cliente'] }],
      [6, { ...sinNada, interrumpido: true, guardian: ['PRECIO' as const] }],
    ]);
    expect(
      senalesDe(mensajes, registros, [{ valor: 'UP' }, { valor: 'DOWN' }, { valor: 'UP' }], true),
    ).toEqual({
      votosPositivos: 2,
      votosNegativos: 1,
      cotizacion: true,
      turnosCliente: 3,
      turnosHastaRecomendar: 3,
      noEncontre: 2,
      interrumpidas: 1,
      guardian: { PRECIO: 2, PLAZO: 1 },
    });
  });

  it('sin tarjetas con precio, los turnos hasta recomendar quedan en null', () => {
    const senales = senalesDe(
      [
        { rol: 'USUARIO', contenido: 'Hola' },
        { rol: 'ASISTENTE', contenido: 'Encontré varias opciones.' },
      ],
      new Map([[1, sinNada]]),
      [],
      false,
    );
    expect(senales.turnosHastaRecomendar).toBeNull();
    expect(senales.noEncontre).toBe(0);
  });
});
