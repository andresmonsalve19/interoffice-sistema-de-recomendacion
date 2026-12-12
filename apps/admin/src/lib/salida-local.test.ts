import { describe, expect, it } from 'vitest';
import { POST } from '../app/salir/route';
import { COOKIE_BORRADA, vieneDelPanel } from './salida-local';

describe('vieneDelPanel', () => {
  it('acepta solo same-origin según Sec-Fetch-Site', () => {
    expect(vieneDelPanel(new Headers({ 'sec-fetch-site': 'same-origin' }))).toBe(true);
    expect(vieneDelPanel(new Headers({ 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(vieneDelPanel(new Headers({ 'sec-fetch-site': 'same-site' }))).toBe(false);
  });

  it('sin Sec-Fetch-Site compara Origin con Host', () => {
    const propio = new Headers({ origin: 'https://admin.ejemplo.co', host: 'admin.ejemplo.co' });
    const ajeno = new Headers({ origin: 'https://otro.co', host: 'admin.ejemplo.co' });
    expect(vieneDelPanel(propio)).toBe(true);
    expect(vieneDelPanel(ajeno)).toBe(false);
    expect(vieneDelPanel(new Headers({ host: 'admin.ejemplo.co' }))).toBe(false);
    expect(vieneDelPanel(new Headers({ origin: 'null', host: 'admin.ejemplo.co' }))).toBe(false);
  });
});

describe('POST /salir', () => {
  it('borra la cookie con los mismos atributos que la API', () => {
    const respuesta = POST(
      new Request('http://panel.invalid/salir', {
        method: 'POST',
        headers: { 'sec-fetch-site': 'same-origin' },
      }),
    );
    expect(respuesta.status).toBe(204);
    expect(respuesta.headers.get('set-cookie')).toBe(COOKIE_BORRADA);
    expect(COOKIE_BORRADA).toBe(
      '__Host-interoffice-admin=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict',
    );
  });

  it('rechaza una solicitud de otro sitio', () => {
    const respuesta = POST(
      new Request('http://panel.invalid/salir', {
        method: 'POST',
        headers: { 'sec-fetch-site': 'cross-site' },
      }),
    );
    expect(respuesta.status).toBe(403);
    expect(respuesta.headers.get('set-cookie')).toBeNull();
  });
});
