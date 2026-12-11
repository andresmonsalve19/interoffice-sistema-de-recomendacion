import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REGLAS_COMPATIBILIDAD } from './compatibilidades.js';
import { leerCsv } from './csv.js';
import {
  brazoDeReferencia,
  clavePaquete,
  construirSemilla,
  mecanismoDeReferencia,
  slug,
} from './transformar.js';

const CONTEXT = new URL('../../../context/', import.meta.url);
const csv = (archivo: string) => leerCsv(readFileSync(new URL(`data/${archivo}`, CONTEXT), 'utf8'));

const fuentes = {
  listas: csv('listas-precios.csv'),
  stock: csv('stock-ficticio.csv'),
  catalogo: csv('catalogo.csv'),
  clientes: csv('clientes-ficticios.csv'),
  reglas: REGLAS_COMPATIBILIDAD,
};
const semilla = construirSemilla(fuentes);
const porReferencia = (ref: string) => semilla.productos.filter((p) => p.referencia === ref);

describe('construirSemilla con los datos de context/data (criterios de la tarea 2.2)', () => {
  it('156 ítems de la lista, 23 secciones y 7 paquetes (context/07)', () => {
    expect(semilla.productos).toHaveLength(156);
    expect(semilla.categorias).toHaveLength(23);
    expect(semilla.paquetes).toHaveLength(7);
  });

  it('usa las 87 imágenes del catálogo y todas existen en context/catalogo', () => {
    const imagenes = new Set(semilla.productos.flatMap((p) => p.imagenes.map((i) => i.path)));
    expect(imagenes.size).toBe(87);
    for (const ruta of imagenes) {
      expect(existsSync(new URL(ruta, CONTEXT)), ruta).toBe(true);
      // Misma lista blanca que el CHECK ProductImage_ruta_relativa.
      expect(ruta).toMatch(/^[A-Za-z0-9_-][A-Za-z0-9/_.-]*$/);
      expect(ruta).not.toContain('..');
    }
  });

  it('TANDEM, tapizados y adicionales no tienen imagen (no están en el catálogo)', () => {
    const sinImagen = semilla.productos.filter((p) => p.imagenes.length === 0);
    expect(sinImagen.map((p) => p.categoriaSlug)).toEqual(
      expect.arrayContaining([
        'tandem',
        'tapizados-de-espaldas-y-asientos',
        'adicionales-en-tapiceria',
      ]),
    );
  });

  it('65 clientes (42 en lista 1 y 23 en lista 2, context/08) con correo en minúsculas', () => {
    expect(semilla.clientes).toHaveLength(65);
    expect(semilla.clientes.filter((c) => c.lista === 1)).toHaveLength(42);
    expect(semilla.clientes.filter((c) => c.lista === 2)).toHaveLength(23);
    for (const c of semilla.clientes) {
      expect(c.email).toBe(c.email.toLowerCase());
      expect(c.documento).toMatch(/^\d{1,15}$/);
      expect(c.dv === null).toBe(c.tipoDoc !== 'NIT');
    }
  });

  it('cada producto tiene precio en ambas listas, propio o de su paquete, siempre > 0', () => {
    const enPaquete = new Set(semilla.paquetes.flatMap((p) => p.filas));
    for (const p of semilla.productos) {
      const propios = semilla.precios.filter((x) => x.fila === p.fila);
      expect(propios.length, p.referencia).toBe(enPaquete.has(p.fila) ? 0 : 2);
    }
    for (const paquete of semilla.paquetes) {
      expect(semilla.precios.filter((x) => x.paquete === paquete.clave)).toHaveLength(2);
    }
    expect(semilla.precios.every((x) => x.precio > 0)).toBe(true);
    // 156 filas − 17 en paquetes (3+3+3+2+2+2+2) = 139 productos × 2 listas + 7 paquetes × 2.
    expect(semilla.paquetes.flatMap((p) => p.filas)).toHaveLength(17);
    expect(semilla.precios).toHaveLength(139 * 2 + 7 * 2);
  });

  it('el paquete del kit de espaldar EVO cuesta $40.000 / $30.000 (context/07)', () => {
    const kit = semilla.paquetes.find((p) => p.filas.join() === '110,111,112')!;
    expect(kit.clave).toBe('PAQ:008-0104-000006+008-0104-000025+008-0108-000021');
    const precio = (lista: number) =>
      semilla.precios.find((x) => x.paquete === kit.clave && x.lista === lista)?.precio;
    expect([precio(1), precio(2)]).toEqual([40000, 30000]);
  });

  it('estado y stock cumplen los CHECK de la BD (context/09)', () => {
    for (const p of semilla.productos) {
      expect(p.estado === 'NO_APLICA', p.referencia).toBe(p.stock === null);
      if (p.estado === 'AGOTADO') expect(p.stock, p.referencia).toBe(0);
      if (p.estado === 'DISPONIBLE') expect(p.stock, p.referencia).toBeGreaterThan(0);
    }
  });

  it('conserva las anomalías de la fuente sin inventar datos (context/12 A1–A3)', () => {
    expect(semilla.productos.filter((p) => p.codigo === '600-0104-000020')).toHaveLength(2);
    expect(semilla.productos.filter((p) => p.codigo === '600-0110-000010')).toHaveLength(2);
    for (const ref of ['PRANNA', 'MURANO', 'SILVERTEX']) {
      const [p] = porReferencia(ref);
      expect(p?.codigo).toBeNull();
      expect(p?.tipo).toBe('ADICIONAL');
      expect(p?.estado).toBe('NO_APLICA');
    }
    // La clave natural (código, referencia) no se repite.
    const claves = semilla.productos.map((p) => `${p.codigo}|${p.referencia}`);
    expect(new Set(claves).size).toBe(claves.length);
  });

  it('las 15 variantes de EVO EJ-260 comparten familia y se distinguen por mecanismo × brazo', () => {
    const evo = semilla.productos.filter((p) => p.familia === 'EVO EJ-260');
    expect(evo).toHaveLength(15);
    const combinaciones = new Set(evo.map((p) => `${p.atributos.mecanismo}/${p.atributos.brazo}`));
    expect(combinaciones.size).toBe(15);
    expect(evo[0]?.atributos.caracteristicas).toContain('Columna secretarial');
  });

  it('clasifica los tipos por sección', () => {
    const cuenta = (tipo: string) => semilla.productos.filter((p) => p.tipo === tipo).length;
    expect(cuenta('SILLA')).toBe(6 + 3 + 11 + 3 + 36 + 9 + 5 + 9);
    expect(cuenta('KIT')).toBe(9);
    expect(cuenta('TAPIZADO')).toBe(7);
    expect(cuenta('ADICIONAL')).toBe(3);
  });

  it('compatibilidades: solo las de context/13; las inferidas quedan sin verificar', () => {
    expect(semilla.compatibilidades.length).toBeGreaterThan(0);
    const refDeFila = new Map(semilla.productos.map((p) => [p.fila, p]));
    const de = (parte: string, familia: string) =>
      semilla.compatibilidades.filter(
        (c) =>
          refDeFila.get(c.parteFila)?.referencia === parte &&
          refDeFila.get(c.productoFila)?.familia === familia,
      );
    expect(de('EXT-A-5', 'EVO EJ-260')).toHaveLength(15);
    expect(de('EXT-A-5', 'EVO EJ-260').every((c) => c.verificado)).toBe(true);
    expect(de('TAP-A-5', 'EVO EJ-260').every((c) => !c.verificado)).toBe(true);
    expect(de('EXT-A-6', 'AMARI').every((c) => !c.verificado)).toBe(true);
    // Los tornillos no tienen compatibilidad en las fuentes (context/12 A15).
    expect(de('TR-100', 'EVO EJ-260')).toHaveLength(0);
  });
});

describe('reglas de derivación', () => {
  it('mecanismo desde la referencia', () => {
    expect(mecanismoDeReferencia('EVO EJ-260.MS SIN BRAZO')).toBe('MS');
    expect(mecanismoDeReferencia('DC-660.N1 SIN BRAZO')).toBe('MS');
    expect(mecanismoDeReferencia('KIT-EVO-EJ-260.B2')).toBe('MB2');
    expect(mecanismoDeReferencia('EJ-AMARI.B3 BR006PP')).toBe('MB3');
    expect(mecanismoDeReferencia('MB2')).toBeUndefined();
  });

  it('brazo desde la referencia', () => {
    expect(brazoDeReferencia('EVO EJ-261.MS BR-T')).toBe('BR-T');
    expect(brazoDeReferencia('TREK EJ-281.B2 BR002PP')).toBe('BR002PP');
    expect(brazoDeReferencia('DC-680.B2 SIN BRAZO')).toBe('SIN BRAZO');
    expect(brazoDeReferencia('KAN (GR)')).toBeUndefined();
  });

  it('clave de paquete estable e independiente del orden', () => {
    expect(clavePaquete(['B', 'A'])).toBe(clavePaquete(['A', 'B']));
    expect(() => clavePaquete(['A', null])).toThrow();
  });

  it('slug sin tildes ni espacios dobles', () => {
    expect(slug('SILLA  ISO GIRATORIAS')).toBe('silla-iso-giratorias');
    expect(slug('Kits de espaldar y piezas')).toBe('kits-de-espaldar-y-piezas');
  });
});
