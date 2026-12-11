import { describe, expect, it } from 'vitest';
import { Prisma } from '@interoffice/db';
import { cambiosAuditables, MAX_TEXTO_AUDITADO, valorAuditable } from './cambios.js';

const FILA = {
  id: '0193a1b2-0000-7000-8000-000000000001',
  email: 'ana@ejemplo.co',
  nombre: 'Ana',
  activo: true,
  passwordHash: '$argon2id$secreto',
  totpSecretEnc: new Uint8Array([1, 2, 3]),
  recoveryCodesHash: ['a', 'b'],
  totpActivadoAt: new Date('2026-12-11T15:00:00.000Z'),
  enrolarAntesDe: null,
};

describe('cambiosAuditables', () => {
  it('al crear guarda solo los campos permitidos (nunca correo, hashes ni secretos)', () => {
    expect(cambiosAuditables('AdminUser', null, FILA)).toEqual({
      antes: null,
      despues: {
        nombre: 'Ana',
        activo: true,
        totpActivadoAt: '2026-12-11T15:00:00.000Z',
        enrolarAntesDe: null,
      },
    });
  });

  it('al borrar guarda la foto permitida en `antes`', () => {
    const { antes, despues } = cambiosAuditables('AdminUser', FILA, null);
    expect(despues).toBeNull();
    expect(Object.keys(antes ?? {})).toEqual([
      'nombre',
      'activo',
      'totpActivadoAt',
      'enrolarAntesDe',
    ]);
  });

  it('al editar guarda solo lo que cambió', () => {
    expect(
      cambiosAuditables('AdminUser', FILA, {
        ...FILA,
        nombre: 'Ana María',
        passwordHash: '$argon2id$otro',
        email: 'otra@ejemplo.co',
      }),
    ).toEqual({ antes: { nombre: 'Ana' }, despues: { nombre: 'Ana María' } });
  });

  it('acepta un después parcial: lo que no trae no cambió', () => {
    expect(cambiosAuditables('AdminUser', FILA, { activo: false })).toEqual({
      antes: { activo: true },
      despues: { activo: false },
    });
  });

  it('sin cambios permitidos devuelve objetos vacíos', () => {
    expect(cambiosAuditables('AdminUser', FILA, { passwordHash: 'x', nombre: 'Ana' })).toEqual({
      antes: {},
      despues: {},
    });
  });

  it('compara fechas por su valor, no por la instancia', () => {
    const misma = new Date(FILA.totpActivadoAt.getTime());
    expect(cambiosAuditables('AdminUser', FILA, { totpActivadoAt: misma })).toEqual({
      antes: {},
      despues: {},
    });
  });

  it('un cambio después del carácter 500 se audita (se compara antes de recortar)', () => {
    const base = 'x'.repeat(MAX_TEXTO_AUDITADO);
    const { antes, despues } = cambiosAuditables(
      'AdminUser',
      { nombre: `${base}a` },
      { nombre: `${base}b` },
    );
    expect(antes).toEqual({ nombre: `${base}…` });
    expect(despues).toEqual({ nombre: `${base}…` });
    // Al crear también se recorta.
    expect(cambiosAuditables('AdminUser', null, { nombre: `${base}a` }).despues).toEqual({
      nombre: `${base}…`,
    });
  });

  it('no toma campos heredados del prototipo', () => {
    const conPrototipo = Object.create({ nombre: 'heredado' }) as Record<string, unknown>;
    expect(cambiosAuditables('AdminUser', null, conPrototipo)).toEqual({
      antes: null,
      despues: {},
    });
  });
});

describe('valorAuditable', () => {
  it('convierte fechas, decimales y bigint en texto sin perder precisión', () => {
    expect(valorAuditable(new Date('2026-01-02T03:04:05.006Z'))).toBe('2026-01-02T03:04:05.006Z');
    expect(valorAuditable(new Prisma.Decimal('1234567890.12'))).toBe('1234567890.12');
    expect(valorAuditable(12345678901234567890n)).toBe('12345678901234567890');
    expect(valorAuditable(undefined)).toBeNull();
    expect(valorAuditable(Number.NaN)).toBe('NaN');
  });

  it('recorta los textos largos', () => {
    const largo = 'x'.repeat(MAX_TEXTO_AUDITADO + 10);
    expect(valorAuditable(largo)).toBe(`${'x'.repeat(MAX_TEXTO_AUDITADO)}…`);
  });

  it.each([
    ['un objeto', { a: 1 }],
    ['una lista', ['a']],
    ['bytes', new Uint8Array([1])],
  ])('falla con %s (error de programación, no se guarda a ciegas)', (_caso, valor) => {
    expect(() => valorAuditable(valor)).toThrow(TypeError);
  });
});
