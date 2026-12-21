import { TEXTO_POLITICA_DATOS } from '@interoffice/shared';
import { describe, expect, it } from 'vitest';
import { seccionesDe } from './politica';

describe('secciones de la política', () => {
  it('parte el texto del sistema en sus 10 puntos', () => {
    const secciones = seccionesDe(TEXTO_POLITICA_DATOS);
    expect(secciones).toHaveLength(10);
    expect(secciones[0]).toMatchObject({ titulo: '1. Quién es el responsable' });
    expect(secciones.every((s) => s.cuerpo.length > 20)).toBe(true);
  });

  it('un texto sin títulos o con algo antes del primero también se ve', () => {
    expect(seccionesDe('Solo un párrafo.')).toEqual([{ titulo: null, cuerpo: 'Solo un párrafo.' }]);
    expect(seccionesDe('Antes.\n\n## Uno\nTexto.\n## Dos')).toEqual([
      { titulo: null, cuerpo: 'Antes.' },
      { titulo: 'Uno', cuerpo: 'Texto.' },
      { titulo: 'Dos', cuerpo: '' },
    ]);
  });
});
