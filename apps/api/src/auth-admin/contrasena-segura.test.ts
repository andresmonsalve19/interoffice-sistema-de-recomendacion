import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorApi } from '../comun/error-api.js';
import {
  normalizarParaComparar,
  palabrasDelContexto,
  PwnedPasswords,
  quedaCortaSinContexto,
} from './contrasena-segura.js';

const PALABRAS = palabrasDelContexto('ana.maria+panel@ejemplo.co', 'Ana María Pérez');

describe('palabras del contexto (ASVS 6.2.11)', () => {
  it('normaliza tildes, mayúsculas y sustituciones típicas', () => {
    expect(normalizarParaComparar('1nter0ff1cé B@rranquilla')).toBe('interoffice barranquilla');
  });

  it('suma el nombre y las partes del correo; del dominio, solo desde 4 letras', () => {
    expect(PALABRAS).toEqual(
      expect.arrayContaining(['interoffice', 'ana', 'maria', 'perez', 'ejemplo']),
    );
    expect(PALABRAS).not.toContain('co');
  });

  it.each([
    ['la empresa con un año', 'Interoffice2026!'],
    ['con sustituciones', '1nter0ff1ce-2026'],
    ['dos palabras', 'Barranquilla Interoffice'],
    ['el nombre y el correo', 'AnaMaria.Perez.2026'],
    ['la ciudad sin tilde ni mayúscula', 'barranquilla12345'],
  ])('rechaza %s', (_caso, contrasena) => {
    expect(quedaCortaSinContexto(contrasena, PALABRAS)).toBe(true);
  });

  it.each([
    ['una frase larga que nombra la empresa', 'compramos sillas en interoffice cada año'],
    ['una frase sin el contexto', 'otra frase larga para el equipo'],
    ['al azar', 'k7Qp-x9Lm-2vRt'],
  ])('acepta %s', (_caso, contrasena) => {
    expect(quedaCortaSinContexto(contrasena, PALABRAS)).toBe(false);
  });
});

describe('Pwned Passwords (ASVS 6.2.12)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const CONTRASENA = 'una contraseña cualquiera';
  const sha1 = createHash('sha1').update(CONTRASENA, 'utf8').digest('hex').toUpperCase();
  const responder = (cuerpo: string, status = 200) => {
    const falso = vi.fn((_url: string, _init?: RequestInit) =>
      Promise.resolve(new Response(cuerpo, { status })),
    );
    vi.stubGlobal('fetch', falso);
    return falso;
  };

  it('solo manda el prefijo del SHA-1, con relleno, sin redirecciones y con tiempo acotado', async () => {
    const falso = responder(`${'0'.repeat(35)}:3\r\n`);
    expect(await new PwnedPasswords().filtrada(CONTRASENA)).toBe(false);
    const [url, init] = falso.mock.calls[0] ?? [];
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`);
    expect(url).not.toContain(sha1.slice(5));
    expect(new Headers(init?.headers).get('Add-Padding')).toBe('true');
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('la encuentra si su sufijo aparece con 1 o más', async () => {
    responder(`${'0'.repeat(35)}:3\r\n${sha1.slice(5)}:12\r\n`);
    expect(await new PwnedPasswords().filtrada(CONTRASENA)).toBe(true);
  });

  it('no cuenta el relleno (0 apariciones)', async () => {
    responder(`${sha1.slice(5)}:0\r\n`);
    expect(await new PwnedPasswords().filtrada(CONTRASENA)).toBe(false);
  });

  it.each([
    ['un error HTTP', () => responder('no', 503)],
    ['una falla de red', () => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError()))],
    ['una respuesta enorme', () => responder('x'.repeat(300 * 1024))],
  ])('falla cerrado con %s (503)', async (_caso, preparar) => {
    preparar();
    const error = await new PwnedPasswords().filtrada(CONTRASENA).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorApi);
    expect((error as ErrorApi).codigo).toBe('revision_no_disponible');
    expect((error as ErrorApi).getStatus()).toBe(503);
  });

  it('corta una respuesta sin fin en el tope, sin leerla entera', async () => {
    let leidas = 0;
    let cancelada = false;
    const sinFin = new ReadableStream<Uint8Array>({
      pull(control) {
        leidas++;
        control.enqueue(new Uint8Array(64 * 1024));
      },
      cancel() {
        cancelada = true;
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(sinFin)));
    const error = await new PwnedPasswords().filtrada(CONTRASENA).catch((e: unknown) => e);
    expect((error as ErrorApi).codigo).toBe('revision_no_disponible');
    expect(cancelada).toBe(true);
    expect(leidas).toBeLessThan(10); // 256 KiB de tope: 5 partes de 64 KiB y algo de búfer
  });
});
