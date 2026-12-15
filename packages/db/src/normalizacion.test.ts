import { describe, expect, it } from 'vitest';
import {
  claveProducto,
  clavePaquete,
  normalizarCodigo,
  normalizarEspacios,
  slug,
} from './normalizacion.js';

describe('normalización de claves naturales', () => {
  it('colapsa espacios', () => {
    expect(normalizarEspacios('  SILLA  ISO\tGIRATORIAS ')).toBe('SILLA ISO GIRATORIAS');
  });

  it('slug sin tildes ni espacios dobles', () => {
    expect(slug('SILLA  ISO GIRATORIAS')).toBe('silla-iso-giratorias');
    expect(slug('Tapicería y Garantía')).toBe('tapiceria-y-garantia');
  });

  it('código vacío = sin código', () => {
    expect(normalizarCodigo('')).toBeNull();
    expect(normalizarCodigo('   ')).toBeNull();
    expect(normalizarCodigo(undefined)).toBeNull();
    expect(normalizarCodigo(' 001-0102-000273 ')).toBe('001-0102-000273');
  });

  it('clave de producto distingue códigos duplicados por la referencia', () => {
    expect(claveProducto('600-0104-000020', 'NOVAISO')).not.toBe(
      claveProducto('600-0104-000020', 'NOVAISO (PP IMPORTADO)'),
    );
    expect(claveProducto('X', 'DC-  NOVAISO')).toBe(claveProducto('X', 'DC- NOVAISO'));
  });

  it('clave de producto sin colisiones por el texto del código o la referencia (tarea 2.7)', () => {
    expect(claveProducto('A|B', 'C')).not.toBe(claveProducto('A', 'B|C'));
    expect(claveProducto('A", "B', 'C')).not.toBe(claveProducto('A', 'B", "C'));
    expect(claveProducto(null, 'PRANNA')).not.toBe(claveProducto('null', 'PRANNA'));
    expect(claveProducto(null, 'PRANNA')).toBe(claveProducto(null, ' PRANNA '));
  });

  it('clave de paquete estable e independiente del orden', () => {
    expect(clavePaquete(['B', 'A'])).toBe('PAQ:A+B');
    expect(clavePaquete(['A', 'B'])).toBe('PAQ:A+B');
    expect(() => clavePaquete(['A', null])).toThrow(/sin código/);
    expect(() => clavePaquete(['A'])).toThrow(/dos ítems/);
  });
});
