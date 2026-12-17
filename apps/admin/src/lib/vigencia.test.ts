import { describe, expect, it } from 'vitest';
import { revisarVigencia } from './vigencia';

const MIN = 60_000;
const base = { ultimaRespuesta: 0, venceAt: 8 * 60 * MIN, topeAvisado: false };

describe('revisarVigencia', () => {
  it('vigente mientras falten más de 2 min para el cierre por inactividad', () => {
    expect(revisarVigencia({ ...base, ahora: 26 * MIN })).toEqual({ tipo: 'vigente' });
  });

  it('avisa 2 min antes de los 29 min sin respuestas de la API', () => {
    expect(revisarVigencia({ ...base, ahora: 27 * MIN })).toEqual({
      tipo: 'aviso_inactividad',
      hasta: 29 * MIN,
    });
  });

  it('a los 29 min sale: la API pudo renovar hasta 1 min antes de la última respuesta', () => {
    expect(revisarVigencia({ ...base, ahora: 29 * MIN })).toEqual({ tipo: 'inactiva' });
  });

  it('una respuesta nueva (de esta pestaña o de otra) quita el aviso', () => {
    expect(revisarVigencia({ ...base, ultimaRespuesta: 20 * MIN, ahora: 28 * MIN })).toEqual({
      tipo: 'vigente',
    });
  });

  it('avisa 5 min antes del tope de 8 h, una sola vez', () => {
    const cerca = {
      ...base,
      ultimaRespuesta: 8 * 60 * MIN - 6 * MIN,
      ahora: 8 * 60 * MIN - 5 * MIN,
    };
    expect(revisarVigencia(cerca)).toEqual({ tipo: 'aviso_tope', hasta: 8 * 60 * MIN });
    expect(revisarVigencia({ ...cerca, topeAvisado: true })).toEqual({ tipo: 'vigente' });
  });

  it('si el tope llega antes que la inactividad, no ofrece seguir', () => {
    const vigencia = revisarVigencia({
      ...base,
      ultimaRespuesta: 8 * 60 * MIN - 25 * MIN, // cierre por inactividad: 4 min después del tope
      ahora: 8 * 60 * MIN - 3 * MIN,
    });
    expect(vigencia.tipo).toBe('aviso_tope');
  });

  it('al llegar al tope, vencida', () => {
    expect(
      revisarVigencia({ ...base, ultimaRespuesta: 8 * 60 * MIN, ahora: 8 * 60 * MIN }),
    ).toEqual({
      tipo: 'vencida',
    });
  });

  it('con 15 minutos en Configuración, cierra a los 14 desde la última respuesta', () => {
    const base = { ultimaRespuesta: 0, venceAt: 8 * 3_600_000, topeAvisado: false };
    const quince = 15 * 60_000;
    expect(revisarVigencia({ ...base, ahora: 12 * 60_000 + 1, inactividadMs: quince })).toEqual({
      tipo: 'aviso_inactividad',
      hasta: 14 * 60_000,
    });
    expect(revisarVigencia({ ...base, ahora: 14 * 60_000, inactividadMs: quince })).toEqual({
      tipo: 'inactiva',
    });
  });
});
