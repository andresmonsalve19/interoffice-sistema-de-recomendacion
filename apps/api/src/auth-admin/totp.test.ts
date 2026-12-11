import { describe, expect, it } from 'vitest';
import { base32, hotp, nuevoSecretoTotp, totp, uriOtpauth, verificarTotp } from './totp.js';

/** Secreto de los vectores de prueba del RFC 4226 (apéndice D) y RFC 6238 (apéndice B). */
const SECRETO_RFC = Buffer.from('12345678901234567890', 'ascii');

describe('base32 (RFC 4648 §10, sin relleno)', () => {
  it.each([
    ['', ''],
    ['f', 'MY'],
    ['fo', 'MZXQ'],
    ['foo', 'MZXW6'],
    ['foob', 'MZXW6YQ'],
    ['fooba', 'MZXW6YTB'],
    ['foobar', 'MZXW6YTBOI'],
  ])('%j → %s', (texto, esperado) => {
    expect(base32(Buffer.from(texto, 'ascii'))).toBe(esperado);
  });
});

describe('hotp (RFC 4226, apéndice D)', () => {
  const esperados = [
    '755224',
    '287082',
    '359152',
    '969429',
    '338314',
    '254676',
    '287922',
    '162583',
    '399871',
    '520489',
  ];
  it.each(esperados.map((codigo, contador) => [contador, codigo]))(
    'contador %i → %s',
    (contador, codigo) => {
      expect(hotp(SECRETO_RFC, contador)).toBe(codigo);
    },
  );
});

describe('totp (RFC 6238, apéndice B, SHA-1 y 8 dígitos)', () => {
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('t = %i s → %s', (segundos, codigo) => {
    expect(totp(SECRETO_RFC, segundos * 1000, 8)).toBe(codigo);
  });
});

describe('verificarTotp', () => {
  const ahora = 1_765_000_000_000;
  const paso = Math.floor(ahora / 30_000);

  it('acepta el código actual y devuelve su paso', () => {
    expect(verificarTotp(SECRETO_RFC, hotp(SECRETO_RFC, paso), ahora)).toBe(paso);
  });

  it('acepta un paso antes y uno después (desfase del reloj), no dos', () => {
    expect(verificarTotp(SECRETO_RFC, hotp(SECRETO_RFC, paso - 1), ahora)).toBe(paso - 1);
    expect(verificarTotp(SECRETO_RFC, hotp(SECRETO_RFC, paso + 1), ahora)).toBe(paso + 1);
    expect(verificarTotp(SECRETO_RFC, hotp(SECRETO_RFC, paso - 2), ahora)).toBeNull();
    expect(verificarTotp(SECRETO_RFC, hotp(SECRETO_RFC, paso + 2), ahora)).toBeNull();
  });

  it.each(['', '12345', '1234567', '12345a', ' 123456', '１２３４５６'])(
    'rechaza un formato inválido: %j',
    (codigo) => {
      expect(verificarTotp(SECRETO_RFC, codigo, ahora)).toBeNull();
    },
  );

  it('no acepta el código de otro secreto', () => {
    expect(verificarTotp(nuevoSecretoTotp(), hotp(SECRETO_RFC, paso), ahora)).toBeNull();
  });
});

describe('uriOtpauth', () => {
  it('arma la URI con emisor, cuenta y parámetros', () => {
    const uri = uriOtpauth(Buffer.from('foobar'), 'Interoffice Admin', 'ana@ejemplo.co');
    expect(uri).toBe(
      'otpauth://totp/Interoffice%20Admin:ana%40ejemplo.co?secret=MZXW6YTBOI&issuer=Interoffice+Admin&algorithm=SHA1&digits=6&period=30',
    );
  });

  it('el secreto nuevo tiene 160 bits (32 caracteres en base32)', () => {
    expect(base32(nuevoSecretoTotp())).toMatch(/^[A-Z2-7]{32}$/);
  });
});
