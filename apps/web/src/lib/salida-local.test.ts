import { describe, expect, it } from 'vitest';
import { POST } from '../app/salir/route';
import { COOKIE_BORRADA, vieneDeLaWeb } from './salida-local';

describe('vieneDeLaWeb', () => {
  it('acepta solo same-origin según Sec-Fetch-Site', () => {
    expect(vieneDeLaWeb(new Headers({ 'sec-fetch-site': 'same-origin' }))).toBe(true);
    expect(vieneDeLaWeb(new Headers({ 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(vieneDeLaWeb(new Headers({ 'sec-fetch-site': 'same-site' }))).toBe(false);
  });

  it('sin Sec-Fetch-Site compara Origin con Host', () => {
    const propio = new Headers({ origin: 'https://www.ejemplo.co', host: 'www.ejemplo.co' });
    const ajeno = new Headers({ origin: 'https://otro.co', host: 'www.ejemplo.co' });
    expect(vieneDeLaWeb(propio)).toBe(true);
    expect(vieneDeLaWeb(ajeno)).toBe(false);
    expect(vieneDeLaWeb(new Headers({ host: 'www.ejemplo.co' }))).toBe(false);
    expect(vieneDeLaWeb(new Headers({ origin: 'null', host: 'www.ejemplo.co' }))).toBe(false);
  });
});

describe('POST /salir', () => {
  it('borra la cookie con los mismos atributos que la API', () => {
    const respuesta = POST(
      new Request('http://web.invalid/salir', {
        method: 'POST',
        headers: { 'sec-fetch-site': 'same-origin' },
      }),
    );
    expect(respuesta.status).toBe(204);
    expect(respuesta.headers.get('set-cookie')).toBe(COOKIE_BORRADA);
    expect(COOKIE_BORRADA).toBe(
      '__Host-interoffice-cliente=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict',
    );
  });

  it('rechaza una solicitud de otro sitio', () => {
    const respuesta = POST(
      new Request('http://web.invalid/salir', {
        method: 'POST',
        headers: { 'sec-fetch-site': 'cross-site' },
      }),
    );
    expect(respuesta.status).toBe(403);
    expect(respuesta.headers.get('set-cookie')).toBeNull();
  });
});
