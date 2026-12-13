import { describe, expect, it } from 'vitest';
import { estadoDePaquete, leerAtributos } from './catalogo-asesor.service.js';
import {
  compactar,
  contieneFrase,
  contieneTermino,
  fechaVisible,
  normalizar,
  palabras,
  terminosDeConsulta,
  tramosDeConsulta,
} from './texto.js';

describe('texto de la búsqueda del asesor', () => {
  it('quita tildes, mayúsculas y signos', () => {
    expect(normalizar('Silla Ergonómica — ÑANDÚ, 3D')).toBe('silla ergonomica nandu 3d');
    expect(compactar('BR-T (PAR)')).toBe('brtpar');
  });

  it('quita el plural simple y las palabras vacías', () => {
    expect(palabras('Sillas gerentes con brazos')).toEqual(['silla', 'gerente', 'con', 'brazo']);
    expect(terminosDeConsulta('quiero una silla para el gerente sin brazos')).toEqual([
      'silla',
      'gerente',
      'sin',
      'brazo',
    ]);
    // Los números y los códigos no se tocan.
    expect(palabras('EJ-260s 3s')).toEqual(['ej', '260s', '3s']);
  });

  it('busca por prefijo desde tres letras y entero con menos', () => {
    const delProducto = palabras('Silla ergonómica MS');
    expect(contieneTermino(delProducto, 'ergo')).toBe(true);
    expect(contieneTermino(delProducto, 'ms')).toBe(true);
    expect(contieneTermino(delProducto, 'm')).toBe(false);
    expect(contieneTermino(delProducto, 'mb')).toBe(false);
  });

  it('la frase de característica va seguida y en singular', () => {
    const caracteristicas = ['Brazos fijos en polipropileno', 'Espaldar en malla'];
    expect(contieneFrase(caracteristicas, 'brazo fijo')).toBe(true);
    expect(contieneFrase(caracteristicas, 'MALLA')).toBe(true);
    expect(contieneFrase(caracteristicas, 'fijos brazos')).toBe(false);
    expect(contieneFrase(caracteristicas, '¿?')).toBe(false);
  });

  it('una frase con palabras repetidas en el producto se encuentra', () => {
    // MILO PR del catálogo: "ajustable" y "en" se repiten entre características.
    const milo = [
      'Cabecero ajustable',
      'Brazos ajustables 3D',
      'Base en nylon',
      'Rodachinas en nylon',
    ];
    expect(contieneFrase(milo, 'brazos ajustables 3D')).toBe(true);
    expect(contieneFrase(milo, 'rodachinas en nylon')).toBe(true);
  });

  it('una frase no se arma entre dos características', () => {
    expect(contieneFrase(['Rodachinas en nylon', 'Mecanismo MS'], 'nylon mecanismo')).toBe(false);
  });

  it('el código se compara con palabras seguidas de la consulta, no con la consulta pegada', () => {
    const tramos = tramosDeConsulta('silla amarilla BR-T');
    expect(tramos.has('brt')).toBe(true);
    expect(tramos.has('sillaamarilla')).toBe(true);
    // "amari" (familia AMARI) está dentro de "amarilla", pero no es un tramo.
    expect([...tramos].some((t) => t === 'amari')).toBe(false);
    expect(tramosDeConsulta('necesito renovar las sillas').has('enova')).toBe(false);
  });
});

describe('fecha que se puede decir (context/12 B18, B19)', () => {
  // 13 de diciembre de 2026, 20:00 en Bogotá (01:00 del 14 en UTC).
  const ahora = new Date('2026-12-14T01:00:00Z');

  it('solo con PROXIMAMENTE y desde hoy en Colombia', () => {
    expect(fechaVisible('PROXIMAMENTE', new Date('2026-12-13'), ahora)).toBe('2026-12-13');
    expect(fechaVisible('PROXIMAMENTE', new Date('2027-01-10'), ahora)).toBe('2027-01-10');
    expect(fechaVisible('PROXIMAMENTE', new Date('2026-12-12'), ahora)).toBeNull();
    expect(fechaVisible('PROXIMAMENTE', null, ahora)).toBeNull();
    expect(fechaVisible('DISPONIBLE', new Date('2027-01-10'), ahora)).toBeNull();
  });

  it('el estado del paquete sale de sus productos', () => {
    const d = (estado: 'DISPONIBLE' | 'AGOTADO' | 'PROXIMAMENTE' | 'NO_APLICA', f?: string) => ({
      estado,
      disponibleDesde: f ? new Date(f) : null,
    });
    expect(estadoDePaquete([d('DISPONIBLE'), d('NO_APLICA')], ahora)).toEqual({
      estado: 'DISPONIBLE',
      disponibleDesde: null,
    });
    expect(estadoDePaquete([d('PROXIMAMENTE', '2027-01-10'), d('AGOTADO')], ahora)).toEqual({
      estado: 'AGOTADO',
      disponibleDesde: null,
    });
    expect(
      estadoDePaquete(
        [d('PROXIMAMENTE', '2027-01-10'), d('PROXIMAMENTE', '2027-02-01'), d('DISPONIBLE')],
        ahora,
      ),
    ).toEqual({ estado: 'PROXIMAMENTE', disponibleDesde: '2027-02-01' });
    // Si una fecha no se puede decir, ninguna.
    expect(estadoDePaquete([d('PROXIMAMENTE', '2027-01-10'), d('PROXIMAMENTE')], ahora)).toEqual({
      estado: 'PROXIMAMENTE',
      disponibleDesde: null,
    });
  });
});

describe('atributos curados', () => {
  it('solo características, mecanismo y brazo', () => {
    expect(
      leerAtributos({
        catalogo: { pagina: '10' },
        caracteristicas: ['Base nylon', '', 3],
        mecanismo: 'MS',
        brazo: ' ',
        mecanismosDelModelo: ['MS', 'MB2'],
      }),
    ).toEqual({ caracteristicas: ['Base nylon'], mecanismo: 'MS', brazo: null });
    expect(leerAtributos(null)).toEqual({ caracteristicas: [], mecanismo: null, brazo: null });
    expect(leerAtributos(['x'])).toEqual({ caracteristicas: [], mecanismo: null, brazo: null });
  });
});
