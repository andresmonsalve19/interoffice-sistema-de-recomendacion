import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const RAIZ = new URL('../../../', import.meta.url);

describe('context/data/catalogo.csv', () => {
  it('está sincronizado con context/03 y context/13 (se regenera idéntico)', () => {
    const generado = execFileSync(
      process.execPath,
      [fileURLToPath(new URL('scripts/datos/generar-catalogo.mjs', RAIZ)), fileURLToPath(RAIZ)],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const guardado = readFileSync(new URL('context/data/catalogo.csv', RAIZ), 'utf8');
    expect(generado.replace(/\r\n/g, '\n')).toBe(guardado.replace(/\r\n/g, '\n'));
  });
});
