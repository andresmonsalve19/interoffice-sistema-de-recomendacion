import { describe, expect, it } from 'vitest';
import { hashContrasena, MAX_CONTRASENA, verificarContrasena } from './contrasenas.js';

/**
 * Vector de la implementación de referencia (phc-winner-argon2, src/test.c): Argon2id v1.3,
 * t = 2, m = 64 MiB, p = 1, "password" con la sal "somesalt". Prueba que el formato PHC que se
 * guarda es el estándar.
 */
const VECTOR_REFERENCIA =
  '$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc';

describe('contraseñas con Argon2id', () => {
  it('verifica el vector de la implementación de referencia', async () => {
    expect(await verificarContrasena(VECTOR_REFERENCIA, 'password')).toBe(true);
    expect(await verificarContrasena(VECTOR_REFERENCIA, 'Password')).toBe(false);
  });

  it('guarda el hash en formato PHC con m = 64 MiB y t = 3, con sal aleatoria', async () => {
    const hash = await hashContrasena('una contraseña larga con tildes y ñ');
    expect(hash).toMatch(
      /^\$argon2id\$v=19\$m=65536,t=3,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/,
    );
    expect(await verificarContrasena(hash, 'una contraseña larga con tildes y ñ')).toBe(true);
    expect(await verificarContrasena(hash, 'una contrasena larga con tildes y n')).toBe(false);
    expect(await hashContrasena('una contraseña larga con tildes y ñ')).not.toBe(hash);
  });

  it.each([
    ['vacío', ''],
    ['otro algoritmo', VECTOR_REFERENCIA.replace('argon2id', 'argon2i')],
    ['memoria exagerada', VECTOR_REFERENCIA.replace('m=65536', 'm=4194304')],
    ['pasadas exageradas', VECTOR_REFERENCIA.replace('t=2', 't=99')],
    ['sin paralelismo', VECTOR_REFERENCIA.replace('p=1', 'p=0')],
  ])('un hash guardado inválido (%s) da false sin lanzar', async (_caso, hash) => {
    expect(await verificarContrasena(hash, 'password')).toBe(false);
  });

  it('rechaza una contraseña demasiado larga sin calcular', async () => {
    const larga = 'a'.repeat(MAX_CONTRASENA + 1);
    expect(await verificarContrasena(VECTOR_REFERENCIA, larga)).toBe(false);
    await expect(hashContrasena(larga)).rejects.toThrow('Contraseña demasiado larga');
  });

  it('atiende muchas verificaciones simultáneas (con turnos) sin errores', async () => {
    const resultados = await Promise.all(
      Array.from({ length: 10 }, () => verificarContrasena(VECTOR_REFERENCIA, 'password')),
    );
    expect(resultados.every(Boolean)).toBe(true);
  });
});
