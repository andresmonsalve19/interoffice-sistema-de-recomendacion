import type { CarritoCliente, LineaCarritoCliente } from '@interoffice/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bloquea,
  cantidadesDe,
  fijarLinea,
  pedirCotizacion,
  rutaPdf,
  textoLinea,
  unidades,
} from './carrito';

const linea = (cambios: Partial<LineaCarritoCliente> = {}): LineaCarritoCliente => ({
  id: '01900000-0000-7000-8000-000000000001',
  tipo: 'producto',
  referencia: 'REF-1',
  nombre: 'Silla',
  codigo: 'S-1',
  cantidad: 2,
  precioSinIva: 100_000,
  sujetaAConfirmacion: false,
  motivo: null,
  ...cambios,
});

const carrito = (lineas: LineaCarritoCliente[]): CarritoCliente => ({
  lineas,
  totales: { subtotal: 0, iva: 0, total: 0 },
  cotizable: true,
  destino: { tipo: 'escribir' },
});

function respuestaJson(cuerpo: unknown, estado = 200) {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('carrito de la web', () => {
  it('fija la cantidad con PUT y el id según el tipo, dentro de los topes', async () => {
    const fetch = vi.fn(() => Promise.resolve(respuestaJson(carrito([]))));
    vi.stubGlobal('fetch', fetch);
    await fijarLinea({ tipo: 'paquete', id: 'p1' }, 3.7);
    await fijarLinea({ tipo: 'producto', id: 'x1' }, -2);
    await fijarLinea({ tipo: 'producto', id: 'x1' }, 50_000);
    const cuerpos = fetch.mock.calls.map((c) => {
      const [url, init] = c as unknown as [string, RequestInit];
      expect(url).toBe('/api/cliente/carrito');
      expect(init.method).toBe('PUT');
      return JSON.parse(init.body as string) as unknown;
    });
    expect(cuerpos).toEqual([
      { paqueteId: 'p1', cantidad: 3 },
      { productoId: 'x1', cantidad: 0 },
      { productoId: 'x1', cantidad: 9999 },
    ]);
  });

  it('pide la cotización solo con lo que hay: sin correo vacío ni conversación nula', async () => {
    const fetch = vi.fn(() => Promise.resolve(respuestaJson({ id: 'c' }, 201)));
    vi.stubGlobal('fetch', fetch);
    await pedirCotizacion({ conversacionId: null });
    await pedirCotizacion({ correo: '  a@b.co ', conversacionId: 'conv' });
    const cuerpos = fetch.mock.calls.map(
      (c) => JSON.parse((c as unknown as [string, RequestInit])[1].body as string) as unknown,
    );
    expect(cuerpos).toEqual([{}, { correo: 'a@b.co', conversacionId: 'conv' }]);
  });

  it('arma la ruta del PDF solo con un id válido', () => {
    const id = '01900000-0000-7000-8000-0000000000ab';
    expect(rutaPdf(id)).toBe(`/api/cliente/cotizaciones/${id}/pdf`);
    expect(() => rutaPdf('../admin')).toThrow();
  });

  it('cuenta unidades y cantidades por id', () => {
    const c = carrito([linea(), linea({ id: 'b', tipo: 'paquete', cantidad: 1 })]);
    expect(unidades(c)).toBe(3);
    expect(unidades(null)).toBe(0);
    expect(cantidadesDe(c)).toEqual({ [linea().id]: 2, b: 1 });
  });

  it('marca las líneas que bloquean el envío y las que confirma comercial', () => {
    expect(bloquea(linea())).toBe(false);
    expect(textoLinea(linea())).toBeNull();
    expect(bloquea(linea({ motivo: 'SOBRE_STOCK', sujetaAConfirmacion: true }))).toBe(false);
    expect(textoLinea(linea({ motivo: 'SOBRE_STOCK' }))).toMatch(/Comercial confirma/);
    expect(bloquea(linea({ motivo: 'AGOTADO' }))).toBe(true);
    expect(bloquea(linea({ motivo: 'PROXIMAMENTE' }))).toBe(true);
    expect(bloquea(linea({ precioSinIva: null }))).toBe(true);
    expect(textoLinea(linea({ precioSinIva: null }))).toMatch(/Sin precio/);
  });
});
