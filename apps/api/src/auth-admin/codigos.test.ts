import { describe, expect, it } from 'vitest';
import {
  CANTIDAD_CODIGOS,
  CARACTERES_CODIGO,
  hashCodigoRecuperacion,
  normalizarCodigoRecuperacion,
  nuevosCodigosRecuperacion,
  nuevoToken,
} from './codigos.js';
import { galletaBorrada, galletaDeSesion, leerToken, NOMBRE_GALLETA } from './galleta.js';

describe('códigos de recuperación', () => {
  it('genera 10 códigos distintos de 120 bits en grupos de cuatro (ASVS 6.5.2)', () => {
    const codigos = nuevosCodigosRecuperacion();
    expect(codigos).toHaveLength(CANTIDAD_CODIGOS);
    expect(new Set(codigos).size).toBe(CANTIDAD_CODIGOS);
    for (const codigo of codigos) expect(codigo).toMatch(/^([A-Z2-7]{4}-){5}[A-Z2-7]{4}$/);
    // 24 caracteres de 5 bits: 120 bits, por encima de los 112 que permiten un hash simple.
    expect(CARACTERES_CODIGO * 5).toBeGreaterThanOrEqual(112);
  });

  it('normaliza lo que escribe la persona: minúsculas, sin guiones o con espacios', () => {
    expect(normalizarCodigoRecuperacion('abcd-efgh-ijkl-mnop-qrst-uvwx')).toBe(
      'ABCDEFGHIJKLMNOPQRSTUVWX',
    );
    expect(normalizarCodigoRecuperacion(' ABCD EFGH IJKL MNOP QRST UVWX ')).toBe(
      'ABCDEFGHIJKLMNOPQRSTUVWX',
    );
    expect(normalizarCodigoRecuperacion('ABCD-EFGH-IJKL-MNOP-QRST-UVW')).toBeNull();
    expect(normalizarCodigoRecuperacion('ABCD-EFGH-IJKL-MNOP-QRST-UV01')).toBeNull();
    // Los de 80 bits de antes ya no sirven.
    expect(normalizarCodigoRecuperacion('ABCD-EFGH-IJKL-MNOP')).toBeNull();
  });

  it('el hash no depende de los guiones', () => {
    expect(hashCodigoRecuperacion('ABCD-EFGH-IJKL-MNOP-QRST-UVWX')).toBe(
      hashCodigoRecuperacion('ABCDEFGHIJKLMNOPQRSTUVWX'),
    );
    expect(hashCodigoRecuperacion('ABCDEFGHIJKLMNOPQRSTUVWX')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('cookie de sesión', () => {
  const token = nuevoToken();

  it('el token tiene 256 bits en base64url', () => {
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('lee el token entre otras cookies', () => {
    expect(leerToken(`otra=1; ${NOMBRE_GALLETA}=${token}; tema=oscuro`)).toBe(token);
    expect(leerToken(`${NOMBRE_GALLETA}=${token}`)).toBe(token);
  });

  it.each([
    ['sin cabecera', undefined],
    ['sin la cookie', 'otra=1'],
    ['con un valor que no es un token', `${NOMBRE_GALLETA}=abc`],
    ['con otra cookie de nombre parecido', `x${NOMBRE_GALLETA}=${'a'.repeat(43)}`],
  ])('da null %s', (_caso, cabecera) => {
    expect(leerToken(cabecera)).toBeNull();
  });

  it('se envía con __Host-, HttpOnly, Secure y SameSite=Strict', () => {
    expect(galletaDeSesion(token, 600)).toBe(
      `${NOMBRE_GALLETA}=${token}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Strict`,
    );
    expect(galletaBorrada()).toMatch(/^__Host-interoffice-admin=; Path=\/; Max-Age=0;/);
  });
});
