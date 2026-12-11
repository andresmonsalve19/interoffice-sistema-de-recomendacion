import { describe, expect, it } from 'vitest';
import { validarEntornoSemilla } from './guardas.js';

const LOCAL = 'postgresql://app:clave@localhost:5432/interoffice';

describe('validarEntornoSemilla', () => {
  it.each(['development', 'test'])('permite NODE_ENV=%s con base local', (nodeEnv) => {
    expect(validarEntornoSemilla({ NODE_ENV: nodeEnv, DATABASE_URL: LOCAL })).toBe(LOCAL);
  });

  it.each(['postgres', '127.0.0.1', '[::1]'])('permite el host %s', (host) => {
    const url = `postgresql://app:clave@${host}:5432/interoffice`;
    expect(validarEntornoSemilla({ NODE_ENV: 'test', DATABASE_URL: url })).toBe(url);
  });

  it.each([undefined, '', 'production', 'staging', 'piloto', 'Development'])(
    'rechaza NODE_ENV=%s',
    (nodeEnv) => {
      expect(() => validarEntornoSemilla({ NODE_ENV: nodeEnv, DATABASE_URL: LOCAL })).toThrow(
        /NODE_ENV/,
      );
    },
  );

  it.each(['db.interoffice.com.co', '10.0.0.5', 'localhost.evil.com'])(
    'rechaza el host remoto %s',
    (host) => {
      const url = `postgresql://app:clave@${host}:5432/interoffice`;
      expect(() => validarEntornoSemilla({ NODE_ENV: 'development', DATABASE_URL: url })).toThrow(
        /base local/,
      );
    },
  );

  it.each(['?host=db.remoto.com', '?hostaddr=10.0.0.5', '?sslmode=disable&host=/var/run/x'])(
    'rechaza el host por parámetros %s',
    (consulta) => {
      const url = `${LOCAL}${consulta}`;
      expect(() => validarEntornoSemilla({ NODE_ENV: 'test', DATABASE_URL: url })).toThrow(
        /parámetros/,
      );
    },
  );

  it('rechaza si falta DATABASE_URL o no es una URL', () => {
    expect(() => validarEntornoSemilla({ NODE_ENV: 'test' })).toThrow(/Falta/);
    expect(() => validarEntornoSemilla({ NODE_ENV: 'test', DATABASE_URL: 'x' })).toThrow(/válida/);
  });

  it('no incluye la contraseña en los mensajes de error', () => {
    const url = 'postgresql://app:SECRETO@remoto:5432/db';
    expect(() => validarEntornoSemilla({ NODE_ENV: 'test', DATABASE_URL: url })).not.toThrow(
      /SECRETO/,
    );
  });
});
