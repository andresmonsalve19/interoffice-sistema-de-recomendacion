import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  crearModeloDeProveedor,
  esProveedorIA,
  PROVEEDORES_IA,
  sinRedirecciones,
} from './proveedores.js';

describe('esProveedorIA', () => {
  it.each(PROVEEDORES_IA)('acepta %s', (proveedor) => {
    expect(esProveedorIA(proveedor)).toBe(true);
  });

  it.each(['openai', 'OpenAI', 'mistral', '', 1, null, undefined])('rechaza %j', (valor) => {
    expect(esProveedorIA(valor)).toBe(false);
  });
});

describe('sin redirecciones (ASVS 15.3.2)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('agrega redirect: error y conserva lo demás', async () => {
    const base = vi.fn((_url: string | URL | Request, _init?: RequestInit) =>
      Promise.resolve(new Response('ok')),
    );
    await sinRedirecciones(base)('https://x.test/', {
      method: 'POST',
      redirect: 'follow',
    });
    expect(base.mock.calls[0]?.[1]).toEqual({ method: 'POST', redirect: 'error' });
  });

  it.each(PROVEEDORES_IA)('el modelo de %s no sigue redirecciones', async (proveedor) => {
    const falso = vi.fn((_url: string | URL | Request, _init?: RequestInit) =>
      Promise.reject(new TypeError('sin red')),
    );
    vi.stubGlobal('fetch', falso);
    const modelo = crearModeloDeProveedor(proveedor, 'modelo-de-prueba', 'clave-de-prueba');
    await expect(
      modelo.doGenerate({ prompt: [{ role: 'user', content: [{ type: 'text', text: 'hola' }] }] }),
    ).rejects.toThrow();
    expect(falso).toHaveBeenCalled();
    expect(falso.mock.calls[0]?.[1]?.redirect).toBe('error');
  });
});
