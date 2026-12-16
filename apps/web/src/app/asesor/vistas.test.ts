import { describe, expect, it } from 'vitest';
import { HASH_VISTA, vistaDeHash } from './vistas';

describe('vistaDeHash', () => {
  it('lee las tres vistas y el chat sin hash', () => {
    expect(vistaDeHash('')).toBe('chat');
    expect(vistaDeHash('#')).toBe('chat');
    expect(vistaDeHash(HASH_VISTA.chat)).toBe('chat');
    expect(vistaDeHash('#conversaciones')).toBe('conversaciones');
    expect(vistaDeHash('#contacto')).toBe('contacto');
  });

  it('«Saltar al contenido» y otros hash no cambian la vista', () => {
    expect(vistaDeHash('#contenido')).toBeNull();
    expect(vistaDeHash('#CONTACTO')).toBeNull();
  });
});
