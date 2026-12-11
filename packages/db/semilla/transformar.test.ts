import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REGLAS_COMPATIBILIDAD } from './compatibilidades.js';
import { leerCsv } from './csv.js';
import {
  brazoDeReferencia,
  construirSemilla,
  mecanismoDeReferencia,
  type Fuentes,
} from './transformar.js';

const CONTEXT = new URL('../../../context/', import.meta.url);
const csv = (archivo: string) => leerCsv(readFileSync(new URL(`data/${archivo}`, CONTEXT), 'utf8'));

const fuentes: Fuentes = {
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

  it('solo 20 ítems no tienen imagen: los que no están en el catálogo (context/13)', () => {
    const sinImagen = semilla.productos.filter((p) => p.imagenes.length === 0);
    const cuenta = (slugCategoria: string) =>
      sinImagen.filter((p) => p.categoriaSlug === slugCategoria).length;
    expect(sinImagen).toHaveLength(20);
    expect(cuenta('tandem')).toBe(9);
    expect(cuenta('tapizados-de-espaldas-y-asientos')).toBe(7);
    expect(cuenta('adicionales-en-tapiceria')).toBe(3);
    expect(sinImagen.filter((p) => p.referencia === 'PL-REDONDO')).toHaveLength(1);
  });

  it('no carga notas editoriales de context/03 como características', () => {
    for (const p of semilla.productos) {
      for (const c of p.atributos.caracteristicas ?? []) {
        expect(c, p.referencia).not.toMatch(/\[sic\]|\*|"|catálogo repite|Disponible a partir/);
      }
    }
    expect(semilla.productos.find((p) => p.familia === 'VANA')?.atributos.caracteristicas).toBe(
      undefined,
    );
    expect(semilla.productos.find((p) => p.familia === 'A-NOVA')?.atributos.caracteristicas).toBe(
      undefined,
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

  it('compatibilidades: exactamente las de context/13, por parte y con su verificación', () => {
    const refDeFila = new Map(semilla.productos.map((p) => [p.fila, p]));
    // parte → [verificadas, sin verificar]
    const porParte: Record<string, [number, number]> = {};
    for (const c of semilla.compatibilidades) {
      expect(refDeFila.get(c.productoFila)?.tipo).toBe('SILLA');
      const parte = refDeFila.get(c.parteFila)!.referencia;
      const cuenta = (porParte[parte] ??= [0, 0]);
      cuenta[c.verificado ? 0 : 1]++;
    }
    const kit = (n: number): [number, number] => [n, 0];
    expect(porParte).toEqual({
      // Kits de espaldar y piezas de EVO (15 variantes), TREK (15) y AMARI (7).
      'INT-E-EVO': kit(15),
      'PL-E-EVO EJ-260/261': kit(15),
      'EXT-E-EVO': kit(15),
      'INT-E-TREK': kit(15),
      'PL-E-TREK EJ-280-281': kit(15),
      'EXT-E-TREK': kit(15),
      'INT-E-AMARI': kit(7),
      'PL-E-AMARI': kit(7),
      'EXT-E-AMARI': kit(7),
      'EXT-A-5': kit(15),
      'MO-A-5': kit(15),
      'TAP-E-EVO 260/261': kit(15),
      'TAP-E-TREK 280-281': kit(15),
      'TAP-E-AMARI': kit(7),
      'MO-A-6': kit(21), // TREK (15) + AMARI (6); context/13 no incluye DC-AMARI
      'EXT-A-6': [15, 6], // TREK verificado; AMARI ⚠️ en context/13
      'TAP-A-5': [0, 15], // ⚠️ inferido
      // Línea ISOSCELES: 4 modelos, ninguno con ese nombre exacto → sin verificar.
      'EXT-E-ISO': [0, 4],
      'EXT-A-ISO': [0, 4],
      'MO-E-ISO': [0, 4],
      'MO-A-ISO': [0, 4],
      'TAP-E-ISO': [0, 4],
      'TAP-A-ISO': [0, 4],
      'KIT ISOSCELES': [0, 4],
      'PL-E-ISO-AZ': [1, 4],
      'PL-E-ISO-NG': [1, 4],
      'PL-A-ISO-AZ': [1, 4],
      'PL-A-ISO-NG': [1, 4],
      'ESP-ISOMALLA': kit(1),
      // Carcasas NOVA: NOVAISO verificado; el resto de la "línea NOVAISO" no.
      'E-NOVA': [1, 4],
      'A-NOVA': [1, 4],
      'E-NOVA/ZIBRA (N)': kit(1),
      'ASI.SKIN-SEAT': kit(1),
      'PL-REDONDO': kit(1),
      'ESP.PIEL INT.': [0, 2],
      'ASI.PIEL INT.': [0, 2],
      // Columnas por el texto literal del catálogo ("Columna secretarial" / "Columna cajero").
      'CN-50(120)': [0, 42],
      'CN-50(260)': [0, 11],
      // Adicionales: EVO (15), TREK (15) y AMARI (6) verificados; línea ISOSCELES (4) no.
      PRANNA: [36, 4],
      MURANO: [36, 4],
      SILVERTEX: [36, 4],
    });
    expect(semilla.compatibilidades).toHaveLength(474);
    // Los tornillos no tienen compatibilidad en las fuentes (context/12 A15).
    expect(porParte['TR-100']).toBeUndefined();
  });
});

describe('construirSemilla falla con datos inconsistentes', () => {
  const con = (cambio: (f: Fuentes) => Fuentes) => () =>
    construirSemilla(cambio(structuredClone(fuentes)));
  const fila0 = (f: Fuentes) => f.listas[0]!;

  it('estado de stock inválido', () => {
    expect(con((f) => ((f.stock[0]!.estado = 'VENDIDO'), f))).toThrow(/Estado inválido/);
  });

  it('stock duplicado', () => {
    expect(con((f) => (f.stock.push({ ...f.stock[0]! }), f))).toThrow(/Stock duplicado/);
  });

  it('(código, referencia) repetido en la lista', () => {
    expect(con((f) => (f.listas.push({ ...fila0(f), fila_excel: '999' }), f))).toThrow(/repetido/);
  });

  it('precio en cero o en una sola lista', () => {
    expect(con((f) => ((fila0(f).precio_lista_1 = '0'), f))).toThrow(/en cero/);
    expect(con((f) => ((fila0(f).precio_lista_2 = ''), f))).toThrow(/una sola lista/);
  });

  it('paquete sin precio', () => {
    const sinPrecio = (f: Fuentes) => {
      for (const l of f.listas.filter(
        (x) => x.paquete_precio === f.listas.find((y) => y.paquete_precio)!.paquete_precio,
      )) {
        l.precio_lista_1 = '';
        l.precio_lista_2 = '';
      }
      return f;
    };
    expect(con(sinPrecio)).toThrow(/no tiene precio/);
  });

  it('fila del catálogo inexistente en la lista', () => {
    expect(con((f) => ((f.catalogo[0]!.filas = '9999'), f))).toThrow(/no existe en la lista/);
  });

  it('compatibilidad con modelo desconocido o parte inexistente', () => {
    expect(
      con((f) => ({
        ...f,
        reglas: [{ partes: ['EXT-A-5'], modelos: ['NO EXISTE'], fuente: 'x', verificado: true }],
      })),
    ).toThrow(/modelo desconocido/);
    expect(
      con((f) => ({
        ...f,
        reglas: [{ partes: ['NO-EXISTE'], modelos: ['EVO EJ-260'], fuente: 'x', verificado: true }],
      })),
    ).toThrow(/no es única o no existe/);
  });

  it('cliente no marcado como prueba', () => {
    expect(con((f) => ((f.clientes[0]!.es_dato_prueba = 'NO'), f))).toThrow(/prueba/);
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
    expect(brazoDeReferencia('BRUNA S/B')).toBe('SIN BRAZO');
    expect(brazoDeReferencia('KAN (GR)')).toBeUndefined();
  });
});
