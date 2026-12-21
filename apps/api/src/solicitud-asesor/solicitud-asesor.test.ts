import { describe, expect, it } from 'vitest';
import { productosSinCotizar } from './solicitud-asesor.service.js';

const linea = (id: string, cantidad: number) => ({
  id,
  referencia: `REF-${id}`,
  nombre: `Silla ${id}`,
  codigo: null,
  cantidad,
});

describe('los productos que no van en la cotización', () => {
  it('ninguno si el carrito es el mismo que se cotizó', () => {
    expect(
      productosSinCotizar(
        [linea('a', 2), linea('b', 1)],
        [
          { productId: null, bundleId: 'b', cantidad: 1 },
          { productId: 'a', bundleId: null, cantidad: 2 },
        ],
      ),
    ).toEqual([]);
    expect(productosSinCotizar([], [])).toEqual([]);
  });

  it('todo el carrito si no hay cotización o si cambió algo después', () => {
    const carrito = [linea('a', 3)];
    const todo = [{ referencia: 'REF-a', codigo: null, cantidad: 3 }];
    expect(productosSinCotizar(carrito, [])).toEqual(todo);
    expect(productosSinCotizar(carrito, [{ productId: 'a', bundleId: null, cantidad: 2 }])).toEqual(
      todo,
    );
  });

  it('nada si vació el carrito después de cotizar', () => {
    expect(productosSinCotizar([], [{ productId: 'a', bundleId: null, cantidad: 2 }])).toEqual([]);
  });
});
