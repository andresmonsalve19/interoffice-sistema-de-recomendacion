import { describe, expect, it } from 'vitest';
import { enmascararCorreo, enmascararDocumento } from './mascaras.js';

describe('enmascararCorreo', () => {
  it('deja la primera letra y el dominio', () => {
    expect(enmascararCorreo('ana.perez@ejemplo.co')).toBe('a***@ejemplo.co');
  });
  it('sin arroba o sin parte local no muestra nada', () => {
    expect(enmascararCorreo('sin-arroba')).toBe('***');
    expect(enmascararCorreo('@ejemplo.co')).toBe('***');
  });
  it('usa la última arroba', () => {
    expect(enmascararCorreo('"a@b"@ejemplo.co')).toBe('"***@ejemplo.co');
  });
});

describe('enmascararDocumento', () => {
  it('deja los tres últimos dígitos', () => {
    expect(enmascararDocumento('900123456')).toBe('***456');
    expect(enmascararDocumento('1234567')).toBe('***567');
  });
  it('uno corto queda solo con asteriscos', () => {
    expect(enmascararDocumento('123456')).toBe('***');
    expect(enmascararDocumento('')).toBe('***');
  });
});
