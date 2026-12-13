import { describe, expect, it } from 'vitest';
import { buzonDe, esCorreoValido, normalizarCorreo } from './correo.js';

describe('normalizarCorreo', () => {
  it('recorta, quita mailto: y pasa a minúsculas solo ASCII', () => {
    expect(normalizarCorreo('  MAILTO:Ana.Perez@Example.COM ')).toBe('ana.perez@example.com');
    // La K de Kelvin (U+212A) pasaría a "k" con toLowerCase; aquí se conserva y se rechaza.
    expect(esCorreoValido(normalizarCorreo('Karen@example.com'))).toBe(false);
  });
});

describe('esCorreoValido', () => {
  it('acepta correos usuales', () => {
    for (const bueno of [
      'a@b.co',
      'compras@example.com',
      'juan.perez+cotizaciones@sub.example.com.co',
      "o'neil@example.com",
      `${'a'.repeat(64)}@example.com`,
    ]) {
      expect(esCorreoValido(bueno), bueno).toBe(true);
    }
  });

  it('rechaza puntos mal puestos, espacios, no ASCII, mayúsculas y largos', () => {
    for (const malo of [
      '',
      'compras',
      'compras@example',
      '@example.com',
      '.juan@example.com',
      'juan.@example.com',
      'juan..perez@example.com',
      'compras @example.com',
      'cómpras@example.com',
      'Compras@example.com',
      'a@-example.com',
      'a@example-.com',
      'a@example..com',
      'a@b@example.com',
      `${'a'.repeat(65)}@example.com`,
      `a@${'b'.repeat(64)}.com`,
      `a@${'b.'.repeat(130)}com`,
    ]) {
      expect(esCorreoValido(malo), malo).toBe(false);
    }
  });

  it('no se demora con entradas hostiles (sin retroceso exponencial)', () => {
    const inicio = performance.now();
    esCorreoValido(`${'a.'.repeat(30)}@${'a-'.repeat(60)}`);
    esCorreoValido(`a@${'a'.repeat(61)}.${'a-'.repeat(90)}!`);
    // Holgado para un runner de CI cargado; un retroceso exponencial tardaría segundos.
    expect(performance.now() - inicio).toBeLessThan(500);
  });
});

describe('buzonDe', () => {
  it('quita la etiqueta +algo y, en Gmail, los puntos y el alias googlemail', () => {
    expect(buzonDe('ana+cotiza1@ejemplo.co')).toBe('ana@ejemplo.co');
    expect(buzonDe('a.na+x@gmail.com')).toBe('ana@gmail.com');
    expect(buzonDe('a.n.a@googlemail.com')).toBe('ana@gmail.com');
  });

  it('en otros dominios deja los puntos: pueden ser buzones distintos', () => {
    expect(buzonDe('a.na@ejemplo.co')).toBe('a.na@ejemplo.co');
  });

  it('no deja vacía la parte local si empieza con +', () => {
    expect(buzonDe('+ana@ejemplo.co')).toBe('+ana@ejemplo.co');
  });
});
