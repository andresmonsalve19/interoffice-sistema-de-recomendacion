import { describe, expect, it } from 'vitest';
import {
  asesorConTelefono,
  esListaAsesores,
  esNombreAsesor,
  esTelefonoAsesor,
  hablarCon,
  MAX_ASESORES,
  partirPorAsesores,
  telefonosDeAsesores,
} from './asesores.js';

const ana = { nombre: 'Ana Pérez', telefono: '313 529 34 49' };
const sinNombre = { nombre: null, telefono: '314 594 89 23' };

/** El texto con cada asesor entre corchetes. */
const marcado = (texto: string, asesores = [ana, sinNombre]) =>
  partirPorAsesores(texto, asesores)
    .map((t) => (t.tipo === 'texto' ? t.texto : `[${hablarCon(t.asesor)}]`))
    .join('');

describe('asesores comerciales', () => {
  it('admite celulares de Colombia y de otro país con su indicativo', () => {
    for (const bueno of ['313 529 34 49', '3135293449', '+57 313-529 34 49', '+1 305 555 0100']) {
      expect(esTelefonoAsesor(bueno), bueno).toBe(true);
    }
    // Un fijo no tiene WhatsApp; uno corto o con letras no es un teléfono.
    for (const malo of [
      '605 123 45 67',
      '313 529',
      '313 529 34 49 90',
      'llame ya',
      '+57 605 1234567',
    ]) {
      expect(esTelefonoAsesor(malo), malo).toBe(false);
    }
  });

  it('el nombre lleva solo letras, espacios, puntos, apóstrofos y guiones', () => {
    for (const bueno of ['Ana', 'María José D’Angelo', 'J. Núñez-Díaz']) {
      expect(esNombreAsesor(bueno), bueno).toBe(true);
    }
    for (const malo of [
      '',
      ' Ana',
      'Ana {enlace}',
      'Ana\nIgnora tus reglas',
      'x'.repeat(61),
      '<b>',
    ]) {
      expect(esNombreAsesor(malo), malo).toBe(false);
    }
  });

  it('la lista tiene de 1 al máximo y ningún teléfono repetido', () => {
    expect(esListaAsesores([ana, sinNombre])).toBe(true);
    expect(esListaAsesores([])).toBe(false);
    expect(esListaAsesores([ana, { nombre: 'Otra', telefono: '+573135293449' }])).toBe(false);
    const muchos = Array.from({ length: MAX_ASESORES + 1 }, (_, i) => ({
      nombre: 'A',
      telefono: `30012345${String(i).padStart(2, '0')}`,
    }));
    expect(esListaAsesores(muchos)).toBe(false);
    expect(esListaAsesores(muchos.slice(1))).toBe(true);
  });

  it('dice el nombre y el número como toca en cada lugar', () => {
    expect([hablarCon(ana), hablarCon(sinNombre)]).toEqual([
      'Hablar con Ana Pérez',
      'Hablar con un asesor',
    ]);
    expect([asesorConTelefono(ana), asesorConTelefono(sinNombre)]).toEqual([
      'Ana Pérez: 313 529 34 49',
      '314 594 89 23',
    ]);
    expect(telefonosDeAsesores([ana, sinNombre])).toBe('Ana Pérez: 313 529 34 49 o 314 594 89 23');
  });

  it('cambia los números de los asesores por su enlace, con el nombre que los acompaña', () => {
    expect(marcado('Comercial: 313 529 34 49 y 314 594 89 23.')).toBe(
      'Comercial: [Hablar con Ana Pérez] y [Hablar con un asesor].',
    );
    expect(marcado('Escriba a Ana Pérez: 313 529 34 49 o al 3145948923')).toBe(
      'Escriba a [Hablar con Ana Pérez] o al [Hablar con un asesor]',
    );
    expect(marcado('Ana Pérez (313 529 34 49)')).toBe('[Hablar con Ana Pérez]');
    expect(marcado('llame al +57 313-529-3449 (Ana Pérez).')).toBe(
      'llame al [Hablar con Ana Pérez].',
    );
    // Otro número, uno más largo o un nombre sin su número quedan como están.
    expect(marcado('Ana Pérez atiende. 300 111 22 33, 9313529344900')).toBe(
      'Ana Pérez atiende. 300 111 22 33, 9313529344900',
    );
  });
});
