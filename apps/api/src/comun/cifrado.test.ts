import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cifrar, descifrar } from './cifrado.js';

const CLAVE = randomBytes(32);
const CONTEXTO = 'AdminUser:totpSecretEnc:0190a1b2-0000-7000-8000-000000000001';

describe('cifrado AES-256-GCM', () => {
  it('descifra lo que cifra, con un nonce distinto cada vez', () => {
    const texto = Buffer.from('secreto de prueba');
    const a = cifrar(CLAVE, texto, CONTEXTO);
    const b = cifrar(CLAVE, texto, CONTEXTO);
    expect(a.equals(b)).toBe(false);
    expect(a.length).toBe(12 + 16 + texto.length);
    expect(descifrar(CLAVE, a, CONTEXTO)).toEqual(texto);
  });

  it('falla con otro contexto: el dato copiado a otra fila no sirve', () => {
    const dato = cifrar(CLAVE, Buffer.from('x'), CONTEXTO);
    expect(() => descifrar(CLAVE, dato, CONTEXTO.replace(/1$/, '2'))).toThrow();
  });

  it('falla con otra clave o con el dato alterado', () => {
    const dato = cifrar(CLAVE, Buffer.from('secreto'), CONTEXTO);
    expect(() => descifrar(randomBytes(32), dato, CONTEXTO)).toThrow();
    const alterado = Buffer.from(dato);
    alterado[alterado.length - 1]! ^= 1;
    expect(() => descifrar(CLAVE, alterado, CONTEXTO)).toThrow();
  });

  it('rechaza un dato demasiado corto sin mostrarlo', () => {
    expect(() => descifrar(CLAVE, Buffer.alloc(28), CONTEXTO)).toThrow(/^Dato cifrado inválido$/);
  });
});
