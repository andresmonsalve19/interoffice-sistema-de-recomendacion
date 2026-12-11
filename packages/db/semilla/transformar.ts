/**
 * Convierte los datos normalizados de context/data en el conjunto que carga el seed.
 * Funciones puras (sin BD): se prueban en transformar.test.ts contra los CSV reales.
 *
 * Reglas (todas salen de context/, nada se inventa):
 * - Producto = una fila de la lista de precios (context/07). Nombre = referencia de la lista.
 * - El catálogo (context/data/catalogo.csv, de context/03 + 13) aporta familia, alias,
 *   características textuales e imagen. Sus notas editoriales (`nota_fuente`) NO se cargan.
 * - Mecanismo y brazo de cada variante salen de su referencia (.MS/.N1, .B2, .B3; SIN BRAZO,
 *   S/B, BR-T, BR00xPP), como explican context/03 §5–6, context/11 y context/13.
 * - Paquetes = celdas de precio combinadas (`paquete_precio`); el precio va en su primera fila.
 * - Stock y estado: context/data/stock-ficticio.csv, unido por (código, referencia).
 * - Compatibilidades: solo las de context/13 (compatibilidades.ts).
 */
import {
  claveProducto,
  clavePaquete,
  normalizarCodigo,
  normalizarEspacios,
  slug,
} from '../src/normalizacion.js';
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

const vacioANulo = (s: string | undefined) =>
  s === undefined || s.trim() === '' ? null : s.trim();
const lista = (s: string | undefined) =>
  (s ?? '')
    .split('·')
    .map(normalizarEspacios)
    .filter((x) => x !== '');

function entero(valor: string | undefined, campo: string, fila: number | string): number | null {
  const v = vacioANulo(valor);
  if (v === null) return null;
  if (!/^\d+$/.test(v)) throw new Error(`${campo} inválido en la fila ${fila}: "${v}"`);
  return Number(v);
}

/** Precio en COP sin IVA: entero > 0 (tarea 2.5) o vacío. */
function precio(valor: string | undefined, campo: string, fila: number): number | null {
  const n = entero(valor, campo, fila);
  if (n === 0) throw new Error(`${campo} en cero en la fila ${fila}.`);
  return n;
}

/** Mecanismo de una variante según su referencia (.MS/.N1 = MS, .B2 = MB2, .B3 = MB3). */
export function mecanismoDeReferencia(referencia: string): 'MS' | 'MB2' | 'MB3' | undefined {
  if (/\.(MS|N1)\b/.test(referencia)) return 'MS';
  if (/\.B2\b/.test(referencia)) return 'MB2';
  if (/\.B3\b/.test(referencia)) return 'MB3';
  return undefined;
}

/** Brazo de una silla según el final de su referencia. S/B = sin brazos (context/11). */
export function brazoDeReferencia(referencia: string): string | undefined {
  if (/\bS\/B$/.test(referencia)) return 'SIN BRAZO';
  return /(SIN BRAZO|BR-T|BR\d{3}PP)$/.exec(referencia)?.[1];
}

export function construirSemilla(f: Fuentes): Semilla {
  const filasLista = new Set(f.listas.map((l) => Number(l.fila_excel)));

  // ── Catálogo: fila de la lista → entrada del catálogo ──
  const catalogoPorFila = new Map<number, Fila>();
  for (const c of f.catalogo) {
    for (const n of (c.filas ?? '').split(';').filter(Boolean)) {
      if (!/^\d+$/.test(n)) throw new Error(`Catálogo "${c.catalogo}": fila inválida "${n}".`);
      const fila = Number(n);
      if (!filasLista.has(fila)) {
        throw new Error(`Catálogo "${c.catalogo}": la fila ${fila} no existe en la lista.`);
      }
      if (catalogoPorFila.has(fila))
        throw new Error(`La fila ${fila} está en dos entradas del catálogo.`);
      catalogoPorFila.set(fila, c);
    }
  }

  // ── Stock por (código, referencia) ──
  const stockPorClave = new Map<string, Fila>();
  for (const s of f.stock) {
    const clave = claveProducto(normalizarCodigo(s.codigo), s.referencia ?? '');
    if (stockPorClave.has(clave)) throw new Error(`Stock duplicado para ${clave}.`);
    stockPorClave.set(clave, s);
  }

  const categorias: CategoriaSemilla[] = [];
  const productos: ProductoSemilla[] = [];
  const precios: PrecioSemilla[] = [];
  const claves = new Set<string>();
  const paquetesPorEtiqueta = new Map<
    string,
    { filas: number[]; p1: number | null; p2: number | null }
  >();

  for (const l of f.listas) {
    const fila = entero(l.fila_excel, 'fila_excel', '?');
    if (fila === null) throw new Error('Fila de la lista sin número.');
    const seccion = normalizarEspacios(l.seccion ?? '');
    const categoriaSlug = slug(seccion);
    if (!categorias.some((c) => c.slug === categoriaSlug)) {
      categorias.push({ slug: categoriaSlug, nombre: seccion, orden: categorias.length + 1 });
    }

    const codigo = normalizarCodigo(l.codigo);
    const referencia = normalizarEspacios(l.referencia ?? '');
    const clave = claveProducto(codigo, referencia);
    if (claves.has(clave))
      throw new Error(`(código, referencia) repetido en la fila ${fila}: ${clave}`);
    claves.add(clave);
    const tipo = TIPO_POR_SECCION[seccion] ?? 'PARTE';

    const s = stockPorClave.get(clave);
    if (!s) throw new Error(`Sin stock para la fila ${fila} (${referencia}).`);
    const estado = s.estado as Estado;
    if (!ESTADOS.includes(estado))
      throw new Error(`Estado inválido en la fila ${fila}: ${s.estado}`);

    const c = catalogoPorFila.get(fila);
    const atributos: ProductoSemilla['atributos'] = {};
    if (c) {
      const caracteristicas = lista(c.caracteristicas);
      if (caracteristicas.length > 0) atributos.caracteristicas = caracteristicas;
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

    const familia = c ? normalizarEspacios(c.catalogo ?? '') : null;
    productos.push({
      fila,
      codigo,
      referencia,
      nombre: referencia,
      familia,
      alias: familia && familia !== referencia ? [familia] : [],
      tipo,
      categoriaSlug,
      descripcion: normalizarEspacios(l.descripcion ?? ''),
      atributos,
      estado,
      stock: entero(s.stock, 'stock', fila),
      disponibleDesde: vacioANulo(s.disponible_desde),
      notaStock: vacioANulo(s.nota),
      imagenes: c ? [{ path: c.imagen ?? '', alt: familia ?? referencia, orden: 0 }] : [],
    });

    const p1 = precio(l.precio_lista_1, 'precio_lista_1', fila);
    const p2 = precio(l.precio_lista_2, 'precio_lista_2', fila);
    if ((p1 === null) !== (p2 === null))
      throw new Error(`La fila ${fila} tiene precio en una sola lista.`);
    const etiqueta = vacioANulo(l.paquete_precio);
    if (etiqueta) {
      const paquete = paquetesPorEtiqueta.get(etiqueta) ?? { filas: [], p1: null, p2: null };
      paquete.filas.push(fila);
      if (p1 !== null) {
        if (paquete.p1 !== null)
          throw new Error(`El paquete ${etiqueta} tiene precio en dos filas.`);
        paquete.p1 = p1;
        paquete.p2 = p2;
      }
      paquetesPorEtiqueta.set(etiqueta, paquete);
    } else if (p1 === null || p2 === null) {
      throw new Error(`La fila ${fila} no tiene precio y no es de un paquete.`);
    } else {
      precios.push({ lista: 1, fila, paquete: null, precio: p1 });
      precios.push({ lista: 2, fila, paquete: null, precio: p2 });
    }
  }

  // ── Paquetes: clave por códigos (ADR-003) ──
  const porFila = new Map(productos.map((p) => [p.fila, p]));
  const paquetes: PaqueteSemilla[] = [];
  for (const [etiqueta, q] of paquetesPorEtiqueta) {
    if (q.p1 === null || q.p2 === null) throw new Error(`El paquete ${etiqueta} no tiene precio.`);
    const items = q.filas.map((n) => porFila.get(n)!);
    const clave = clavePaquete(items.map((p) => p.codigo));
    paquetes.push({ clave, nombre: items.map((p) => p.referencia).join(' + '), filas: q.filas });
    precios.push({ lista: 1, fila: null, paquete: clave, precio: q.p1 });
    precios.push({ lista: 2, fila: null, paquete: clave, precio: q.p2 });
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
      nombre: normalizarEspacios(c.nombre_razon_social ?? ''),
      email: (c.correo ?? '').trim().toLowerCase(),
      lista: listaCliente,
    };
  });

  return {
    categorias,
    productos,
    paquetes,
    precios,
    clientes,
    compatibilidades: construirCompatibilidades(productos, f.reglas),
  };
}

/** Parte (por referencia) × cada silla que cumple la regla (por modelo o por característica). */
function construirCompatibilidades(
  productos: ProductoSemilla[],
  reglas: readonly ReglaCompatibilidad[],
): CompatibilidadSemilla[] {
  const porReferencia = new Map<string, ProductoSemilla[]>();
  for (const p of productos)
    porReferencia.set(p.referencia, [...(porReferencia.get(p.referencia) ?? []), p]);
  const familias = new Set(productos.map((p) => p.familia).filter((x): x is string => x !== null));

  const resultado = new Map<string, CompatibilidadSemilla>();
  for (const regla of reglas) {
    let destinos: ProductoSemilla[];
    if (regla.modelos) {
      for (const modelo of regla.modelos) {
        if (!familias.has(modelo))
          throw new Error(`Compatibilidad: modelo desconocido "${modelo}".`);
      }
      destinos = productos.filter((p) => p.familia !== null && regla.modelos.includes(p.familia));
    } else {
      const buscada = regla.caracteristica.toLowerCase();
      destinos = productos.filter((p) =>
        p.atributos.caracteristicas?.some((c) => c.toLowerCase() === buscada),
      );
      if (destinos.length === 0) {
        throw new Error(`Compatibilidad: ninguna silla dice "${regla.caracteristica}".`);
      }
    }
    for (const destino of destinos) {
      if (destino.tipo !== 'SILLA') {
        throw new Error(`Compatibilidad: "${destino.referencia}" no es una silla.`);
      }
    }

    for (const ref of regla.partes) {
      const partes = porReferencia.get(ref);
      if (partes?.length !== 1)
        throw new Error(`Compatibilidad: referencia "${ref}" no es única o no existe.`);
      const parte = partes[0]!;
      for (const destino of destinos) {
        const clave = `${parte.fila}>${destino.fila}`;
        // Si dos reglas cubren el mismo par, gana la verificada.
        const previa = resultado.get(clave);
        if (!previa || (!previa.verificado && regla.verificado)) {
          resultado.set(clave, {
            parteFila: parte.fila,
            productoFila: destino.fila,
            fuente: regla.fuente,
            verificado: regla.verificado,
          });
        }
      }
    }
  }
  return [...resultado.values()];
}
