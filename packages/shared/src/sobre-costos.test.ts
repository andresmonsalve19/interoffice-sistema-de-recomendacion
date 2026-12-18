import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { abrirSobre, cerrarSobre } from './sobre-costos.js';

const par = () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
  return {
    publica: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privada: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
};

describe('sobre de las credenciales del gasto real', () => {
  const a = par();
  const b = par();

  it('se abre con la llave privada y el mismo proveedor, también si es largo', () => {
    const largo = JSON.stringify({ type: 'service_account', private_key: 'x'.repeat(3000) });
    expect(
      abrirSobre(a.privada, 'OPENAI', cerrarSobre(a.publica, 'OPENAI', 'clave-de-prueba')),
    ).toBe('clave-de-prueba');
    expect(abrirSobre(a.privada, 'GOOGLE', cerrarSobre(a.publica, 'GOOGLE', largo))).toBe(largo);
  });

  it('el sobre no lleva la clave a la vista, y cada vez es distinto', () => {
    const uno = cerrarSobre(a.publica, 'OPENAI', 'clave-de-prueba');
    expect(uno).not.toContain('clave-de-prueba');
    expect(cerrarSobre(a.publica, 'OPENAI', 'clave-de-prueba')).not.toBe(uno);
  });

  it('no se abre con otra llave, para otro proveedor ni alterado; el error no dice el contenido', () => {
    const sobre = cerrarSobre(a.publica, 'OPENAI', 'clave-de-prueba');
    expect(() => abrirSobre(b.privada, 'OPENAI', sobre)).toThrow(/^No se pudo abrir/);
    expect(() => abrirSobre(a.privada, 'ANTHROPIC', sobre)).toThrow(/^No se pudo abrir/);
    const datos = JSON.parse(sobre) as Record<string, string>;
    const alterado = JSON.stringify({ ...datos, c: Buffer.from('otra-cosa').toString('base64') });
    expect(() => abrirSobre(a.privada, 'OPENAI', alterado)).toThrow(/^No se pudo abrir/);
    expect(() => abrirSobre(a.privada, 'OPENAI', '{"v":2}')).toThrow(/no es válido/);
    // Una etiqueta corta no se acepta.
    const corta = JSON.stringify({
      ...datos,
      tag: Buffer.from(datos['tag'] ?? '', 'base64')
        .subarray(0, 4)
        .toString('base64'),
    });
    expect(() => abrirSobre(a.privada, 'OPENAI', corta)).toThrow(/^No se pudo abrir/);
  });

  it('rechaza un texto vacío o demasiado largo', () => {
    expect(() => cerrarSobre(a.publica, 'OPENAI', '')).toThrow();
    expect(() => cerrarSobre(a.publica, 'OPENAI', 'x'.repeat(16_001))).toThrow();
  });
});
