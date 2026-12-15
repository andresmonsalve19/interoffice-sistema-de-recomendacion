import type { FilaCliente, FilaLista, FilaStock } from '@interoffice/importacion';
import { describe, expect, it } from 'vitest';
import { planClientes, type ClienteBd } from './clientes.js';
import { planLista, type PaqueteBd, type PrecioBd, type ProductoListaBd } from './lista.js';
import { huellaDe } from './plan.js';
import { planStock, type ProductoStockBd } from './stock.js';

const L1 = 'lista-1';
const L2 = 'lista-2';
const LISTAS = new Map([
  [1, L1],
  [2, L2],
]);

const fila = (n: number, cambios: Partial<FilaCliente> = {}): FilaCliente => ({
  fila: n,
  tipo: 'EMPRESA',
  tipoDoc: 'NIT',
  documento: `90000000${n}`,
  dv: 1,
  nombre: `Empresa ${n}`,
  correo: `compras${n}@ejemplo.co`,
  lista: 2,
  ...cambios,
});

const cliente = (n: number, cambios: Partial<ClienteBd> = {}): ClienteBd => ({
  id: `c${n}`,
  tipo: 'EMPRESA',
  tipoDoc: 'NIT',
  documento: `90000000${n}`,
  dv: 1,
  nombre: `Empresa ${n}`,
  email: `compras${n}@ejemplo.co`,
  priceListId: L2,
  activo: true,
  ...cambios,
});

describe('planClientes', () => {
  it('crea los nuevos, actualiza los que cambian y cuenta los iguales', () => {
    const plan = planClientes(
      [fila(2), fila(3, { correo: 'nuevo@ejemplo.co' }), fila(4)],
      [cliente(3), cliente(4)],
      LISTAS,
      'UPSERT',
    );
    expect(plan.resumen).toEqual({
      filas: 3,
      nuevos: 1,
      modificados: 1,
      sinCambios: 1,
      quitados: 0,
      correosCambiados: 1,
    });
    expect(plan.operaciones.map((o) => o.op)).toEqual(['crear', 'actualizar']);
    expect(plan.operaciones[1]).toMatchObject({
      id: 'c3',
      correoCambiado: true,
      cierraSesiones: true,
    });
    expect(plan.errores).toEqual([]);
  });

  it('la vista previa no lleva nombre, documento ni correo en claro, pero sí qué correo cambia', () => {
    const plan = planClientes(
      [fila(2), fila(3, { nombre: 'Otro nombre', correo: 'nuevo@ejemplo.co', lista: 1 })],
      [cliente(3)],
      LISTAS,
      'UPSERT',
    );
    const texto = JSON.stringify(plan.cambios);
    for (const dato of [
      '900000002',
      '900000003',
      'Empresa 2',
      'Otro nombre',
      'compras2',
      'compras3',
      'nuevo@',
    ]) {
      expect(texto).not.toContain(dato);
    }
    expect(plan.cambios[0]!.etiqueta).toBe('NIT ***002 · c***@ejemplo.co');
    expect(plan.cambios[1]!.campos).toEqual({
      nombre: null,
      correo: { antes: 'c***@ejemplo.co', despues: 'n***@ejemplo.co' },
      lista: { antes: 2, despues: 1 },
    });
  });

  it('reactiva al que estaba desactivado, sin cerrar sesiones si la lista y el correo siguen', () => {
    const plan = planClientes([fila(3)], [cliente(3, { activo: false })], LISTAS, 'UPSERT');
    expect(plan.operaciones).toEqual([
      expect.objectContaining({ op: 'actualizar', id: 'c3', cierraSesiones: false }),
    ]);
    expect(plan.cambios[0]!.campos).toEqual({ activo: { antes: false, despues: true } });
  });

  it('en reemplazo desactiva los activos que no vienen (en orden de id)', () => {
    const existentes = [cliente(9), cliente(3), cliente(5), cliente(7, { activo: false })];
    const plan = planClientes([fila(3)], existentes, LISTAS, 'REEMPLAZO');
    expect(plan.operaciones).toEqual([
      { op: 'desactivar', id: 'c5', antes: { tipo: 'EMPRESA', priceListId: L2 } },
      { op: 'desactivar', id: 'c9', antes: { tipo: 'EMPRESA', priceListId: L2 } },
    ]);
    expect(plan.resumen.quitados).toBe(2);
    expect(planClientes([fila(3)], existentes, LISTAS, 'UPSERT').operaciones).toEqual([]);
  });

  it('una lista que ya no existe es error', () => {
    const plan = planClientes([fila(2, { lista: 3 })], [], LISTAS, 'UPSERT');
    expect(plan.errores).toEqual([{ fila: 2, mensaje: 'No existe la lista 3.' }]);
    expect(plan.operaciones).toEqual([]);
  });

  it('la huella cambia si cambia la BD', () => {
    const filas = [fila(3)];
    const a = planClientes(filas, [cliente(3)], LISTAS, 'UPSERT');
    const b = planClientes(filas, [cliente(3)], LISTAS, 'UPSERT');
    const c = planClientes(filas, [cliente(3, { nombre: 'Cambiado' })], LISTAS, 'UPSERT');
    expect(huellaDe(a.operaciones)).toBe(huellaDe(b.operaciones));
    expect(huellaDe(a.operaciones)).not.toBe(huellaDe(c.operaciones));
  });
});

const producto = (
  id: string,
  codigo: string | null,
  referencia: string,
  cambios: Partial<ProductoStockBd & ProductoListaBd> = {},
) => ({
  id,
  codigo,
  referencia,
  estado: 'DISPONIBLE' as const,
  stock: 5,
  disponibleDesde: null,
  notaStock: null,
  activo: true,
  ...cambios,
});

const filaStock = (
  n: number,
  codigo: string | null,
  referencia: string,
  cambios: Partial<FilaStock> = {},
): FilaStock => ({
  fila: n,
  codigo,
  referencia,
  stock: 5,
  estado: 'DISPONIBLE',
  disponibleDesde: null,
  nota: null,
  ...cambios,
});

describe('planStock', () => {
  const productos = [
    producto('p1', 'A1', 'SILLA UNO'),
    producto('p2', null, 'TORNILLO'),
    producto('p3', 'B2', 'BASE'),
  ];

  it('actualiza lo que cambia con la diferencia de cantidad y avisa lo que no viene', () => {
    const plan = planStock(
      [
        filaStock(2, 'A1', 'SILLA  UNO', { stock: 0, estado: 'AGOTADO' }),
        filaStock(3, null, 'TORNILLO'),
      ],
      productos,
    );
    expect(plan.operaciones).toEqual([
      expect.objectContaining({
        op: 'actualizar',
        id: 'p1',
        stock: 0,
        estado: 'AGOTADO',
        delta: -5,
      }),
    ]);
    expect(plan.resumen).toMatchObject({ modificados: 1, sinCambios: 1 });
    expect(plan.cambios[0]!.campos).toEqual({
      estado: { antes: 'DISPONIBLE', despues: 'AGOTADO' },
      stock: { antes: 5, despues: 0 },
    });
    expect(plan.avisos).toEqual([
      { fila: null, mensaje: 'El producto "B2 · BASE" no está en el archivo: su stock no cambia.' },
    ]);
  });

  it('una fila sin producto, o con dos productos de la misma clave, es error', () => {
    const plan = planStock(
      [filaStock(2, 'Z9', 'NADA'), filaStock(3, 'A1', 'SILLA UNO')],
      [...productos, producto('p4', 'A1', 'SILLA  UNO')],
    );
    expect(plan.errores).toEqual([
      {
        fila: 2,
        mensaje:
          'No hay ningún producto con el código "Z9" y la referencia "NADA": créelo en el admin antes de importar.',
      },
      {
        fila: 3,
        mensaje: 'Hay más de un producto con el código "A1" y la referencia "SILLA UNO".',
      },
    ]);
  });

  it('sin inventario cuenta como 0 en la diferencia', () => {
    const plan = planStock(
      [filaStock(2, 'A1', 'SILLA UNO', { stock: null, estado: 'NO_APLICA' })],
      productos,
    );
    expect(plan.operaciones[0]).toMatchObject({ stock: null, delta: -5 });
  });
});

const filaLista = (
  n: number,
  codigo: string | null,
  referencia: string,
  precio: number | null,
  paquete: string | null = null,
): FilaLista => ({
  fila: n,
  seccion: 'S',
  grupo: 'G',
  codigo,
  referencia,
  descripcion: 'd',
  precio,
  paquete,
});

describe('planLista', () => {
  const productos = [
    producto('p1', 'A1', 'SILLA UNO'),
    producto('p2', 'A2', 'SILLA DOS', { activo: false }),
    producto('p3', 'B1', 'BRAZO'),
    producto('p4', 'B2', 'BASE'),
  ];
  const paquetes: PaqueteBd[] = [
    { id: 'k1', nombre: 'Kit brazo y base', productIds: ['p4', 'p3'] },
  ];
  const precios: PrecioBd[] = [
    { id: 'i1', productId: 'p1', bundleId: null, precio: 100 },
    { id: 'i2', productId: 'p2', bundleId: null, precio: 200 },
    { id: 'i3', productId: null, bundleId: 'k1', precio: 300 },
  ];

  it('crea, cambia y deja igual; el paquete se encuentra por sus productos', () => {
    const plan = planLista(
      [
        filaLista(2, 'A1', 'SILLA UNO', 110),
        filaLista(3, 'B1', 'BRAZO', 300, 'PAQ-E3-4'),
        filaLista(4, 'B2', 'BASE', null, 'PAQ-E3-4'),
        filaLista(5, 'A2', 'SILLA DOS', 200),
      ],
      productos,
      paquetes,
      precios.slice(0, 2),
      'UPSERT',
    );
    expect(plan.errores).toEqual([]);
    expect(plan.operaciones).toEqual([
      {
        op: 'actualizar',
        fila: 2,
        id: 'i1',
        productId: 'p1',
        bundleId: null,
        precio: 110,
        antes: 100,
      },
      { op: 'crear', fila: 3, productId: null, bundleId: 'k1', precio: 300 },
    ]);
    expect(plan.resumen).toEqual({
      filas: 4,
      nuevos: 1,
      modificados: 1,
      sinCambios: 1,
      quitados: 0,
    });
    expect(plan.avisos).toEqual([
      {
        fila: 5,
        mensaje:
          'El producto "A2 · SILLA DOS" está desactivado: su precio se guarda, pero no se muestra.',
      },
    ]);
  });

  it('un paquete que no existe con esos productos es error (no se crea)', () => {
    const plan = planLista(
      [
        filaLista(2, 'A1', 'SILLA UNO', 500, 'PAQ-E2-3'),
        filaLista(3, 'B1', 'BRAZO', null, 'PAQ-E2-3'),
      ],
      productos,
      paquetes,
      precios,
      'UPSERT',
    );
    expect(plan.errores).toEqual([
      {
        fila: 2,
        mensaje:
          'Las filas 2 a 3 forman un paquete que no existe en el catálogo con esos productos: créelo en el admin antes de importar.',
      },
    ]);
    expect(plan.operaciones).toEqual([]);
  });

  it('en reemplazo quita los precios que no vienen', () => {
    const plan = planLista(
      [filaLista(2, 'A1', 'SILLA UNO', 100)],
      productos,
      paquetes,
      precios,
      'REEMPLAZO',
    );
    expect(plan.operaciones).toEqual([
      { op: 'quitar', id: 'i2', productId: 'p2', bundleId: null, antes: 200 },
      { op: 'quitar', id: 'i3', productId: null, bundleId: 'k1', antes: 300 },
    ]);
    expect(plan.cambios.map((c) => c.etiqueta)).toEqual(['A2 · SILLA DOS', 'Kit brazo y base']);
    expect(plan.resumen).toMatchObject({ sinCambios: 1, quitados: 2 });
  });
});
