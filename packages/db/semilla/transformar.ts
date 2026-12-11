/**
 * Convierte los datos normalizados de context/data en el conjunto que carga el seed.
 * Funciones puras (sin BD): se prueban en transformar.test.ts contra los CSV reales.
 *
 * Reglas (todas salen de context/, nada se inventa):
 * - Producto = una fila de la lista de precios (context/07). Nombre = referencia de la lista.
 * - El catálogo (context/data/catalogo.csv, de context/03 + 13) aporta familia, alias,
 *   características textuales e imagen a las filas que le corresponden.
 * - Mecanismo y brazo de cada variante salen de su referencia (.MS/.N1, .B2, .B3; SIN BRAZO,
 *   BR-T, BR00xPP), como explican context/03 §5–6 y context/13.
 * - Paquetes = celdas de precio combinadas (`paquete_precio`); el precio va en su primera fila.
 * - Stock y estado: context/data/stock-ficticio.csv, unido por (código, referencia).
 * - Compatibilidades: solo las de context/13 (compatibilidades.ts).
 */
import type { ReglaCompatibilidad } from './compatibilidades.js';

export type Tipo = 'SILLA' | 'PARTE' | 'KIT' | 'TAPIZADO' | 'ADICIONAL';
export type Estado = 'DISPONIBLE' | 'AGOTADO' | 'PROXIMAMENTE' | 'NO_APLICA';
type Fila = Record<string, string>;

export interface CategoriaSemilla {
  slug: string;
  nombre: string;
  orden: number;
}

export interface ProductoSemilla {
  fila: number;
  codigo: string | null;
  referencia: string;
  nombre: string;
  familia: string | null;
  alias: string[];
  tipo: Tipo;
  categoriaSlug: string;
  descripcion: string;
  atributos: {
    caracteristicas?: string[];
    mecanismo?: 'MS' | 'MB2' | 'MB3';
    brazo?: string;
    mecanismosDelModelo?: string[];
    brazosDelModelo?: string[];
    catalogo?: { seccion: string; pagina: string };
  };
  estado: Estado;
  stock: number | null;
  disponibleDesde: string | null;
  notaStock: string | null;
  imagenes: { path: string; alt: string; orden: number }[];
}

export interface PaqueteSemilla {
  clave: string;
  nombre: string;
  filas: number[];
}

export interface PrecioSemilla {
  lista: 1 | 2;
  /** Fila del producto, o clave del paquete (exactamente uno). */
  fila: number | null;
  paquete: string | null;
  precio: number;
}

export interface ClienteSemilla {
  tipo: 'PERSONA_NATURAL' | 'EMPRESA';
  tipoDoc: 'CC' | 'NIT';
  documento: string;
  dv: number | null;
  nombre: string;
  email: string;
  lista: 1 | 2;
}

export interface CompatibilidadSemilla {
  parteFila: number;
  productoFila: number;
  fuente: string;
  verificado: boolean;
}

export interface Semilla {
  categorias: CategoriaSemilla[];
  productos: ProductoSemilla[];
  paquetes: PaqueteSemilla[];
  precios: PrecioSemilla[];
  clientes: ClienteSemilla[];
  compatibilidades: CompatibilidadSemilla[];
}

export interface Fuentes {
  listas: Fila[];
  stock: Fila[];
  catalogo: Fila[];
  clientes: Fila[];
  reglas: readonly ReglaCompatibilidad[];
}

/** Secciones de la lista que son sillas, kits, tapizados o adicionales; el resto son partes. */
const TIPO_POR_SECCION: Record<string, Tipo> = {
  'SILLAS GERENTES': 'SILLA',
  'SILLAS PRESIDENTES': 'SILLA',
  'SILLAS INTERLOCUTORAS': 'SILLA',
  'SILLA POLIURETANO PIEL INTEGRAL': 'SILLA',
  'SILLA EJECUTIVAS': 'SILLA',
  'SILLAS CAJERO': 'SILLA',
  'SILLA ISO GIRATORIAS': 'SILLA',
  TANDEM: 'SILLA',
  'KIT SILLAS EJECUTIVAS': 'KIT',
  'TAPIZADOS DE ESPALDAS Y ASIENTOS': 'TAPIZADO',
  'ADICIONALES EN TAPICERIA': 'ADICIONAL',
};

const ESTADOS: readonly Estado[] = ['DISPONIBLE', 'AGOTADO', 'PROXIMAMENTE', 'NO_APLICA'];

const espacios = (s: string) => s.replace(/\s+/g, ' ').trim();
const vacioANulo = (s: string | undefined) =>
  s === undefined || s.trim() === '' ? null : s.trim();
const lista = (s: string | undefined) =>
  (s ?? '')
    .split('·')
    .map(espacios)
    .filter((x) => x !== '');

export function slug(texto: string): string {
  return espacios(texto)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function entero(valor: string | undefined, campo: string, fila: number | string): number | null {
  const v = vacioANulo(valor);
  if (v === null) return null;
  if (!/^\d+$/.test(v)) throw new Error(`${campo} inválido en la fila ${fila}: "${v}"`);
  return Number(v);
}

/** Mecanismo de una variante según su referencia (.MS/.N1 = MS, .B2 = MB2, .B3 = MB3). */
export function mecanismoDeReferencia(referencia: string): 'MS' | 'MB2' | 'MB3' | undefined {
  if (/\.(MS|N1)\b/.test(referencia)) return 'MS';
  if (/\.B2\b/.test(referencia)) return 'MB2';
  if (/\.B3\b/.test(referencia)) return 'MB3';
  return undefined;
}

/** Brazo de una silla según el final de su referencia (SIN BRAZO, BR-T, BR00xPP). */
export function brazoDeReferencia(referencia: string): string | undefined {
  return /(SIN BRAZO|BR-T|BR\d{3}PP)$/.exec(referencia)?.[1];
}

/** Clave estable de un paquete: los códigos que lo forman, ordenados (ADR-003). */
export function clavePaquete(codigos: (string | null)[]): string {
  if (codigos.some((c) => c === null))
    throw new Error('Un paquete no puede tener ítems sin código.');
  return `PAQ:${[...(codigos as string[])].sort().join('+')}`;
}

const claveProducto = (codigo: string | null, referencia: string) =>
  `${codigo ?? ''}|${referencia}`;

export function construirSemilla(f: Fuentes): Semilla {
  // ── Catálogo: fila de la lista → entrada del catálogo ──
  const catalogoPorFila = new Map<number, Fila>();
  for (const c of f.catalogo) {
    for (const n of (c.filas ?? '').split(';').filter(Boolean)) {
      const fila = Number(n);
      if (catalogoPorFila.has(fila))
        throw new Error(`La fila ${fila} está en dos entradas del catálogo.`);
      catalogoPorFila.set(fila, c);
    }
  }

  // ── Stock por (código, referencia) ──
  const stockPorClave = new Map<string, Fila>();
  for (const s of f.stock) {
    const clave = claveProducto(vacioANulo(s.codigo), espacios(s.referencia ?? ''));
    if (stockPorClave.has(clave)) throw new Error(`Stock duplicado para ${clave}.`);
    stockPorClave.set(clave, s);
  }

  const categorias: CategoriaSemilla[] = [];
  const productos: ProductoSemilla[] = [];
  const precios: PrecioSemilla[] = [];
  const filasPorPaquete = new Map<string, number[]>();

  for (const l of f.listas) {
    const fila = entero(l.fila_excel, 'fila_excel', '?');
    if (fila === null) throw new Error('Fila de la lista sin número.');
    const seccion = espacios(l.seccion ?? '');
    const categoriaSlug = slug(seccion);
    if (!categorias.some((c) => c.slug === categoriaSlug)) {
      categorias.push({ slug: categoriaSlug, nombre: seccion, orden: categorias.length + 1 });
    }

    const codigo = vacioANulo(l.codigo);
    const referencia = espacios(l.referencia ?? '');
    const tipo = TIPO_POR_SECCION[seccion] ?? 'PARTE';

    const s = stockPorClave.get(claveProducto(codigo, referencia));
    if (!s) throw new Error(`Sin stock para la fila ${fila} (${referencia}).`);
    const estado = s.estado as Estado;
    if (!ESTADOS.includes(estado))
      throw new Error(`Estado inválido en la fila ${fila}: ${s.estado}`);

    const c = catalogoPorFila.get(fila);
    const atributos: ProductoSemilla['atributos'] = {};
    if (c) {
      atributos.caracteristicas = lista(c.caracteristicas);
      atributos.catalogo = { seccion: c.seccion ?? '', pagina: c.pagina ?? '' };
      const mecs = lista(c.mecanismos);
      const brazos = lista(c.brazos);
      if (mecs.length > 0) atributos.mecanismosDelModelo = mecs;
      if (brazos.length > 0) atributos.brazosDelModelo = brazos;
    }
    if (tipo === 'SILLA' || tipo === 'KIT') {
      const mecanismo = mecanismoDeReferencia(referencia);
      if (mecanismo) atributos.mecanismo = mecanismo;
    }
    if (tipo === 'SILLA') {
      const brazo = brazoDeReferencia(referencia);
      if (brazo) atributos.brazo = brazo;
    }

    const familia = c ? espacios(c.catalogo ?? '') : null;
    productos.push({
      fila,
      codigo,
      referencia,
      nombre: referencia,
      familia,
      alias: familia && familia !== referencia ? [familia] : [],
      tipo,
      categoriaSlug,
      descripcion: espacios(l.descripcion ?? ''),
      atributos,
      estado,
      stock: entero(s.stock, 'stock', fila),
      disponibleDesde: vacioANulo(s.disponible_desde),
      notaStock: vacioANulo(s.nota),
      imagenes: c ? [{ path: c.imagen ?? '', alt: familia ?? referencia, orden: 0 }] : [],
    });

    const p1 = entero(l.precio_lista_1, 'precio_lista_1', fila);
    const p2 = entero(l.precio_lista_2, 'precio_lista_2', fila);
    const paquete = vacioANulo(l.paquete_precio);
    if (paquete) {
      filasPorPaquete.set(paquete, [...(filasPorPaquete.get(paquete) ?? []), fila]);
    } else if (p1 === null || p2 === null) {
      throw new Error(`La fila ${fila} no tiene precio en las dos listas y no es de un paquete.`);
    }
    if ((p1 === null) !== (p2 === null)) {
      throw new Error(`La fila ${fila} tiene precio en una sola lista.`);
    }
    if (p1 !== null && p2 !== null && !paquete) {
      precios.push({ lista: 1, fila, paquete: null, precio: p1 });
      precios.push({ lista: 2, fila, paquete: null, precio: p2 });
    }
  }

  // ── Paquetes: precio en su primera fila; clave por códigos ──
  const porFila = new Map(productos.map((p) => [p.fila, p]));
  const paquetes: PaqueteSemilla[] = [];
  for (const [etiqueta, filas] of filasPorPaquete) {
    const items = filas.map((n) => porFila.get(n)!);
    const conPrecio = f.listas.filter(
      (l) => vacioANulo(l.paquete_precio) === etiqueta && vacioANulo(l.precio_lista_1) !== null,
    );
    if (conPrecio.length !== 1 || items.length < 2) {
      throw new Error(`El paquete ${etiqueta} debe tener 2+ ítems y precio en una sola fila.`);
    }
    const clave = clavePaquete(items.map((p) => p.codigo));
    paquetes.push({ clave, nombre: items.map((p) => p.referencia).join(' + '), filas });
    const filaPrecio = conPrecio[0]!;
    precios.push({
      lista: 1,
      fila: null,
      paquete: clave,
      precio: Number(filaPrecio.precio_lista_1),
    });
    precios.push({
      lista: 2,
      fila: null,
      paquete: clave,
      precio: Number(filaPrecio.precio_lista_2),
    });
  }

  // ── Clientes ──
  const clientes: ClienteSemilla[] = f.clientes.map((c, i) => {
    const tipoDoc = c.tipo_documento as ClienteSemilla['tipoDoc'];
    const tipo = c.tipo as ClienteSemilla['tipo'];
    const listaCliente = Number(c.lista_precios);
    if (!['CC', 'NIT'].includes(tipoDoc) || !['PERSONA_NATURAL', 'EMPRESA'].includes(tipo)) {
      throw new Error(`Cliente ${i + 2}: tipo o documento inválido.`);
    }
    if (listaCliente !== 1 && listaCliente !== 2)
      throw new Error(`Cliente ${i + 2}: lista inválida.`);
    if (c.es_dato_prueba !== 'SI')
      throw new Error(`Cliente ${i + 2}: no está marcado como prueba.`);
    return {
      tipo,
      tipoDoc,
      documento: (c.numero_documento ?? '').trim(),
      dv: tipoDoc === 'NIT' ? entero(c.dv, 'dv', i + 2) : null,
      nombre: espacios(c.nombre_razon_social ?? ''),
      email: (c.correo ?? '').trim().toLowerCase(),
      lista: listaCliente,
    };
  });

  // ── Compatibilidades: parte (referencia) × todas las variantes de cada modelo ──
  const porReferencia = new Map<string, ProductoSemilla[]>();
  for (const p of productos)
    porReferencia.set(p.referencia, [...(porReferencia.get(p.referencia) ?? []), p]);
  const familias = new Set(productos.map((p) => p.familia).filter((x): x is string => x !== null));
  const compatibilidades = new Map<string, CompatibilidadSemilla>();
  for (const regla of f.reglas) {
    for (const modelo of regla.modelos) {
      if (!familias.has(modelo)) throw new Error(`Compatibilidad: modelo desconocido "${modelo}".`);
    }
    for (const ref of regla.partes) {
      const partes = porReferencia.get(ref);
      if (partes?.length !== 1)
        throw new Error(`Compatibilidad: referencia "${ref}" no es única o no existe.`);
      const parte = partes[0]!;
      for (const producto of productos.filter(
        (p) => p.familia && regla.modelos.includes(p.familia),
      )) {
        const clave = `${parte.fila}>${producto.fila}`;
        // Si dos reglas cubren el mismo par, gana la verificada.
        const previa = compatibilidades.get(clave);
        if (!previa || (!previa.verificado && regla.verificado)) {
          compatibilidades.set(clave, {
            parteFila: parte.fila,
            productoFila: producto.fila,
            fuente: regla.fuente,
            verificado: regla.verificado,
          });
        }
      }
    }
  }

  return {
    categorias,
    productos,
    paquetes,
    precios,
    clientes,
    compatibilidades: [...compatibilidades.values()],
  };
}
