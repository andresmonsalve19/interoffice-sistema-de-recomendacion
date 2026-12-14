import { describe, expect, it } from 'vitest';
import { textoCodigos } from '../componentes/codigos-recuperacion';
import { ariaActual, esSeccionActual } from '../componentes/marco-panel';
import {
  esCodigoRecuperacionValido,
  esTotpValido,
  largoContrasena,
  normalizarTotp,
} from './contrato';

describe('códigos', () => {
  it('TOTP: 6 dígitos, con o sin espacio', () => {
    expect(esTotpValido('123456')).toBe(true);
    expect(esTotpValido('123 456')).toBe(true);
    expect(normalizarTotp(' 123 456 ')).toBe('123456');
    expect(esTotpValido('12345')).toBe(false);
    expect(esTotpValido('12345a')).toBe(false);
  });

  it('recuperación: como la normaliza la API', () => {
    expect(esCodigoRecuperacionValido('ABCD-EFGH-IJKL-MNOP-QRST-UVWX')).toBe(true);
    expect(esCodigoRecuperacionValido('abcd efgh ijkl mnop qrst uvwx')).toBe(true);
    expect(esCodigoRecuperacionValido('ABCD-EFGH-IJKL-MNOP-QRST-UVW0')).toBe(false);
    expect(esCodigoRecuperacionValido('ABCD-EFGH-IJKL-MNOP')).toBe(false);
    expect(esCodigoRecuperacionValido('ABCD')).toBe(false);
  });

  it('la contraseña se cuenta por caracteres, como la API', () => {
    expect(largoContrasena('ñandú')).toBe(5);
    expect(largoContrasena('🔒🔒')).toBe(2);
  });
});

describe('textoCodigos', () => {
  it('lleva los códigos y la fecha, sin datos de la cuenta', () => {
    const texto = textoCodigos(['AAAA-BBBB-CCCC-DDDD'], new Date('2026-12-11T15:00:00Z'));
    expect(texto).toContain('AAAA-BBBB-CCCC-DDDD');
    expect(texto).toContain('2026-12-11');
    expect(texto).not.toContain('@');
  });
});

describe('esSeccionActual', () => {
  it('Inicio solo en la raíz; las demás también en sus subrutas', () => {
    expect(esSeccionActual('/', '/')).toBe(true);
    expect(esSeccionActual('/cuenta', '/')).toBe(false);
    expect(esSeccionActual('/cuenta', '/cuenta')).toBe(true);
    expect(esSeccionActual('/cuenta/x', '/cuenta')).toBe(true);
    expect(esSeccionActual('/cuentas', '/cuenta')).toBe(false);
  });

  it('marca la página exacta con «page» y sus subpáginas con «true»', () => {
    expect(ariaActual('/conversaciones', '/conversaciones')).toBe('page');
    expect(ariaActual('/conversaciones/x', '/conversaciones')).toBe('true');
    expect(ariaActual('/cotizaciones', '/conversaciones')).toBeUndefined();
  });
});
