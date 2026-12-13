import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type Disponibilidad,
  type EntradaBuscarProductos,
  type EntradaCompatibilidadPartes,
  type EstadoProducto,
  type FichaProducto,
  type GeneradorDeEmbeddings,
  type Imagen,
  LIMITES_HERRAMIENTAS,
  type PaqueteDeProducto,
  type ProductoBreve,
  type ProductoResumen,
  type ResultadoBusqueda,
  type ResultadoCompatibilidad,
  ErrorDeHerramienta,
} from '@interoffice/ai';
import { buscarProductosCercanos, type ClientePrisma, type Prisma } from '@interoffice/db';
import { PRISMA, RELOJ, type Reloj } from '../../configuracion.js';
import { ClavesService } from '../../ia/claves.service.js';
import {
  compactar,
  contieneFrase,
  contieneTermino,
  fechaVisible,
  palabras,
  terminosDeConsulta,
} from './texto.js';

/** Crea el generador de embeddings con la clave de OpenAI del panel (las pruebas lo simulan). */
export type FabricaEmbeddings = (clave: string) => GeneradorDeEmbeddings;
export const FABRICA_EMBEDDINGS = Symbol('FABRICA_EMBEDDINGS');

/** Topes propios del catálogo del asesor (ADR-017). */
export const LIMITES_CATALOGO_ASESOR = {
  /** Vecinos que se piden a pgvector antes de cruzarlos con los filtros. */
  vecinos: 50,
  caracteristicasEnResumen: 3,
  caracteristicasEnFicha: 15,
  imagenesEnFicha: 5,
  variantes: 20,
  paquetesEnFicha: 10,
  compatibles: 30,
} as const;

/** Constante de la fusión por rangos (RRF): suaviza la diferencia entre los primeros puestos. */
const RRF = 60;

/** Estados que se pueden cotizar (context/09). */
export const COTIZABLES: readonly EstadoProducto[] = ['DISPONIBLE', 'NO_APLICA'];

const SELECCION_RESUMEN = {
  id: true,
  codigo: true,
  referencia: true,
  nombre: true,
  tipo: true,
  familia: true,
  alias: true,
  estado: true,
  atributos: true,
  categoria: { select: { slug: true, nombre: true } },
  imagenes: {
    select: { path: true, alt: true },
    orderBy: [{ orden: 'asc' }, { id: 'asc' }],
    take: 1,
  },
} satisfies Prisma.ProductSelect;

type FilaResumen = Prisma.ProductGetPayload<{ select: typeof SELECCION_RESUMEN }>;

const SELECCION_BREVE = {
  id: true,
  referencia: true,
  nombre: true,
  tipo: true,
  estado: true,
  categoria: { select: { slug: true } },
} satisfies Prisma.ProductSelect;

type FilaBreve = Prisma.ProductGetPayload<{ select: typeof SELECCION_BREVE }>;

interface Atributos {
  caracteristicas: string[];
  mecanismo: string | null;
  brazo: string | null;
}

/** Solo lo curado de `atributos` (context/13): el resto (página del catálogo, etc.) no sale. */
export function leerAtributos(json: Prisma.JsonValue): Atributos {
  const objeto = json && typeof json === 'object' && !Array.isArray(json) ? json : {};
  const texto = (valor: unknown) => (typeof valor === 'string' && valor.trim() ? valor : null);
  const lista = objeto['caracteristicas'];
  return {
    caracteristicas: Array.isArray(lista)
      ? lista.filter((c): c is string => typeof c === 'string' && c.trim() !== '')
      : [],
    mecanismo: texto(objeto['mecanismo']),
    brazo: texto(objeto['brazo']),
  };
}

const imagen = (fila: { path: string; alt: string }): Imagen => ({
  ruta: fila.path,
  alt: fila.alt,
});

function resumen(fila: FilaResumen): ProductoResumen {
  const { caracteristicas } = leerAtributos(fila.atributos);
  const primera = fila.imagenes[0];
  return {
    id: fila.id,
    codigo: fila.codigo,
    referencia: fila.referencia,
    nombre: fila.nombre,
    tipo: fila.tipo,
    categoria: fila.categoria.slug,
    familia: fila.familia,
    estado: fila.estado,
    caracteristicas: caracteristicas.slice(0, LIMITES_CATALOGO_ASESOR.caracteristicasEnResumen),
    imagen: primera ? imagen(primera) : null,
  };
}

const breve = (fila: FilaBreve): ProductoBreve => ({
  id: fila.id,
  referencia: fila.referencia,
  nombre: fila.nombre,
  tipo: fila.tipo,
  categoria: fila.categoria.slug,
  estado: fila.estado,
});

/** Lo que se compara por palabras y por código de un producto. */
function indice(fila: FilaResumen) {
  const { caracteristicas, mecanismo, brazo } = leerAtributos(fila.atributos);
  const texto = [
    fila.codigo,
    fila.referencia,
    fila.nombre,
    fila.familia,
    ...fila.alias,
    fila.categoria.nombre,
    mecanismo,
    brazo,
    ...caracteristicas,
  ]
    .filter((v): v is string => !!v)
    .join(' ');
  const codigos = [fila.codigo, fila.referencia, fila.familia, ...fila.alias]
    .filter((v): v is string => !!v)
    .map(compactar)
    .filter(Boolean);
  return {
    palabras: palabras(texto),
    codigos,
    caracteristicas: [mecanismo, brazo, ...caracteristicas].filter(Boolean).join(' · '),
  };
}

/**
 * El estado de un paquete sale de sus productos (context/09: se cotiza si **todos** están):
 * uno agotado lo agota; uno próximo lo hace próximo, con la fecha más tardía si todas se pueden
 * decir; si no, disponible.
 */
export function estadoDePaquete(
  items: readonly { estado: EstadoProducto; disponibleDesde: Date | null }[],
  ahora: Date,
): { estado: EstadoProducto; disponibleDesde: string | null } {
  if (items.some((i) => i.estado === 'AGOTADO'))
    return { estado: 'AGOTADO', disponibleDesde: null };
  const proximos = items.filter((i) => i.estado === 'PROXIMAMENTE');
  if (proximos.length === 0) return { estado: 'DISPONIBLE', disponibleDesde: null };
  const fechas = proximos.map((i) => fechaVisible(i.estado, i.disponibleDesde, ahora));
  const todas = fechas.every((f): f is string => f !== null);
  return {
    estado: 'PROXIMAMENTE',
    disponibleDesde: todas ? fechas.reduce((a, b) => (a > b ? a : b)) : null,
  };
}

/** Paquetes con al menos un producto y todos activos (los mismos que tienen precio, 3.7). */
export const PAQUETE_VIGENTE = {
  items: { some: {}, every: { producto: { activo: true } } },
} satisfies Prisma.ProductBundleWhereInput;

/**
 * Lecturas del catálogo para las herramientas del asesor (tarea 5.2, ADR-017). Solo productos
 * activos, sin precio, sin stock y sin la fuente interna de las compatibilidades.
 */
@Injectable()
export class CatalogoAsesorService {
  private readonly registro = new Logger(CatalogoAsesorService.name);

  constructor(
    @Inject(PRISMA) private readonly bd: ClientePrisma,
    @Inject(RELOJ) private readonly reloj: Reloj,
    @Inject(FABRICA_EMBEDDINGS) private readonly fabricaEmbeddings: FabricaEmbeddings,
    private readonly claves: ClavesService,
  ) {}

  /**
   * Por palabras y por significado, fusionados por rangos. Un código o referencia exactos van
   * primero. Sin la clave de OpenAI o si el embedding falla, solo por palabras
   * (`semantica: false`).
   */
  async buscar(entrada: EntradaBuscarProductos): Promise<ResultadoBusqueda> {
    const limite = entrada.limite ?? LIMITES_HERRAMIENTAS.resultadosPorDefecto;
    const filas = await this.bd.product.findMany({
      where: {
        activo: true,
        ...(entrada.categoria ? { categoria: { slug: entrada.categoria } } : {}),
        ...(entrada.tipo ? { tipo: entrada.tipo } : {}),
        ...(entrada.soloDisponibles ? { estado: { in: [...COTIZABLES] } } : {}),
      },
      select: SELECCION_RESUMEN,
      orderBy: [{ categoria: { orden: 'asc' } }, { referencia: 'asc' }, { id: 'asc' }],
    });
    const atributos = entrada.atributos ?? [];
    const candidatos = filas
      .map((fila) => ({ fila, indice: indice(fila) }))
      .filter((c) => atributos.every((a) => contieneFrase(c.indice.caracteristicas, a)));

    if (!entrada.texto) {
      return {
        productos: candidatos.slice(0, limite).map((c) => resumen(c.fila)),
        semantica: false,
      };
    }

    const consulta = compactar(entrada.texto);
    const terminos = terminosDeConsulta(entrada.texto);
    const minimo = Math.max(1, Math.ceil(terminos.length / 2));
    // Una palabra rara ("zafiro") pesa más que una que está en medio catálogo ("silla").
    const pesos = terminos.map((t) => {
      const conTermino = candidatos.filter((c) => contieneTermino(c.indice.palabras, t)).length;
      return Math.log(1 + candidatos.length / Math.max(1, conTermino));
    });
    const pesoTotal = pesos.reduce((a, b) => a + b, 0);
    const lexicos = candidatos
      .map((c) => {
        const exacto = c.indice.codigos.includes(consulta);
        const contenido = c.indice.codigos.some((k) => k.length >= 4 && consulta.includes(k));
        const halladas = terminos.map((t) => contieneTermino(c.indice.palabras, t));
        const cuantas = halladas.filter(Boolean).length;
        const peso = halladas.reduce((suma, si, i) => suma + (si ? (pesos[i] ?? 0) : 0), 0);
        const puntaje = exacto ? 3 : contenido ? 2 : pesoTotal > 0 ? peso / pesoTotal : 0;
        return { id: c.fila.id, puntaje, vale: exacto || contenido || cuantas >= minimo };
      })
      .filter((l) => l.vale)
      .sort((a, b) => b.puntaje - a.puntaje);

    const semanticos = await this.cercanos(entrada.texto);
    const porId = new Map(candidatos.map((c) => [c.fila.id, c.fila]));
    const fusion = new Map<string, number>();
    lexicos.forEach((l, i) => {
      // Todas las palabras: por encima de lo que solo trae la búsqueda por significado.
      const extra = l.puntaje >= 3 ? 10 : l.puntaje >= 2 ? 5 : l.puntaje >= 0.999 ? 0.02 : 0;
      fusion.set(l.id, 1 / (RRF + i) + extra);
    });
    (semanticos ?? [])
      .filter((id) => porId.has(id))
      .forEach((id, i) => fusion.set(id, (fusion.get(id) ?? 0) + 1 / (RRF + i)));

    const productos = [...fusion.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limite)
      .flatMap(([id]) => {
        const fila = porId.get(id);
        return fila ? [resumen(fila)] : [];
      });
    return { productos, semantica: semanticos !== null };
  }

  /** Ids de los productos activos más cercanos por significado, o `null` si no se pudo. */
  private async cercanos(texto: string): Promise<string[] | null> {
    try {
      const clave = await this.claves.claveActiva('OPENAI');
      if (!clave) {
        this.registro.warn({ evento: 'asesor.busqueda_sin_semantica', motivo: 'sin_clave' });
        return null;
      }
      const generador = this.fabricaEmbeddings(clave);
      const [vector] = await generador.generar([texto]);
      if (!vector) return null;
      const filas = await buscarProductosCercanos(this.bd, vector, {
        modelo: generador.modelo,
        limite: LIMITES_CATALOGO_ASESOR.vecinos,
      });
      return filas.map((f) => f.productId);
    } catch (error) {
      // Solo el tipo: el mensaje de un SDK puede traer el texto del cliente.
      this.registro.warn({
        evento: 'asesor.busqueda_sin_semantica',
        motivo: error instanceof Error ? error.name : 'desconocido',
      });
      return null;
    }
  }

  /** La ficha de un producto activo, o `null`. */
  async ficha(id: string): Promise<FichaProducto | null> {
    const fila = await this.bd.product.findFirst({
      where: { id, activo: true },
      select: {
        ...SELECCION_RESUMEN,
        descripcion: true,
        disponibleDesde: true,
        imagenes: {
          select: { path: true, alt: true },
          orderBy: [{ orden: 'asc' }, { id: 'asc' }],
          take: LIMITES_CATALOGO_ASESOR.imagenesEnFicha,
        },
        paquetes: {
          where: { paquete: PAQUETE_VIGENTE },
          take: LIMITES_CATALOGO_ASESOR.paquetesEnFicha,
          orderBy: { paquete: { nombre: 'asc' } },
          select: {
            paquete: {
              select: {
                id: true,
                nombre: true,
                items: {
                  orderBy: [{ orden: 'asc' }, { productId: 'asc' }],
                  select: { producto: { select: { id: true, referencia: true, nombre: true } } },
                },
              },
            },
          },
        },
      },
    });
    if (!fila) return null;
    const variantes = fila.familia
      ? await this.bd.product.findMany({
          where: { familia: fila.familia, activo: true, id: { not: fila.id } },
          select: { id: true, referencia: true, nombre: true, estado: true },
          orderBy: [{ referencia: 'asc' }, { id: 'asc' }],
          take: LIMITES_CATALOGO_ASESOR.variantes,
        })
      : [];
    const { caracteristicas, mecanismo, brazo } = leerAtributos(fila.atributos);
    const paquetes: PaqueteDeProducto[] = fila.paquetes.map(({ paquete }) => ({
      id: paquete.id,
      nombre: paquete.nombre,
      items: paquete.items.map(({ producto }) => producto),
    }));
    const base = resumen(fila);
    return {
      id: base.id,
      codigo: base.codigo,
      referencia: base.referencia,
      nombre: base.nombre,
      tipo: base.tipo,
      categoria: base.categoria,
      familia: base.familia,
      estado: base.estado,
      caracteristicas: caracteristicas.slice(0, LIMITES_CATALOGO_ASESOR.caracteristicasEnFicha),
      descripcion: fila.descripcion,
      mecanismo,
      brazo,
      disponibleDesde: fechaVisible(fila.estado, fila.disponibleDesde, new Date(this.reloj())),
      imagenes: fila.imagenes.map(imagen),
      variantes,
      paquetes,
    };
  }

  /** El estado de cada producto o paquete vigente, en el orden pedido. Sin cantidades. */
  async disponibilidad(ids: readonly string[]): Promise<Disponibilidad[]> {
    const unicos = [...new Set(ids)];
    const ahora = new Date(this.reloj());
    const [productos, paquetes] = await Promise.all([
      this.bd.product.findMany({
        where: { id: { in: unicos }, activo: true },
        select: { id: true, estado: true, disponibleDesde: true },
      }),
      this.bd.productBundle.findMany({
        where: { id: { in: unicos }, ...PAQUETE_VIGENTE },
        select: {
          id: true,
          items: { select: { producto: { select: { estado: true, disponibleDesde: true } } } },
        },
      }),
    ]);
    const encontrados = new Map<string, Disponibilidad>();
    for (const p of productos) {
      encontrados.set(p.id, {
        id: p.id,
        tipo: 'producto',
        estado: p.estado,
        disponibleDesde: fechaVisible(p.estado, p.disponibleDesde, ahora),
      });
    }
    for (const b of paquetes) {
      const estado = estadoDePaquete(
        b.items.map((i) => i.producto),
        ahora,
      );
      encontrados.set(b.id, { id: b.id, tipo: 'paquete', ...estado });
    }
    return unicos.flatMap((id) => encontrados.get(id) ?? []);
  }

  /**
   * Solo compatibilidades verificadas entre productos activos. Con los dos ids no se dice que
   * no: `null` es "no está confirmada" (docs/04 §4).
   */
  async compatibilidad(entrada: EntradaCompatibilidadPartes): Promise<ResultadoCompatibilidad> {
    const pedidos = [entrada.productoId, entrada.parteId].filter((v): v is string => !!v);
    const activos = await this.bd.product.count({ where: { id: { in: pedidos }, activo: true } });
    if (activos !== new Set(pedidos).size) {
      throw new ErrorDeHerramienta('NO_ENCONTRADO', 'Algún id no es de un producto del catálogo.');
    }
    const verificada = { verificado: true, parte: { activo: true }, producto: { activo: true } };
    if (entrada.productoId && entrada.parteId) {
      const fila = await this.bd.productCompatibility.findFirst({
        where: { ...verificada, productoId: entrada.productoId, parteId: entrada.parteId },
        select: { id: true },
      });
      return { compatible: fila ? true : null };
    }
    if (entrada.productoId) {
      const filas = await this.bd.productCompatibility.findMany({
        where: { ...verificada, productoId: entrada.productoId },
        select: { parte: { select: SELECCION_BREVE } },
        orderBy: [{ parte: { referencia: 'asc' } }, { id: 'asc' }],
        take: LIMITES_CATALOGO_ASESOR.compatibles,
      });
      return { partes: filas.map((f) => breve(f.parte)) };
    }
    const filas = await this.bd.productCompatibility.findMany({
      where: { ...verificada, parteId: entrada.parteId ?? '' },
      select: { producto: { select: SELECCION_BREVE } },
      orderBy: [{ producto: { referencia: 'asc' } }, { id: 'asc' }],
      take: LIMITES_CATALOGO_ASESOR.compatibles,
    });
    return { productos: filas.map((f) => breve(f.producto)) };
  }
}
