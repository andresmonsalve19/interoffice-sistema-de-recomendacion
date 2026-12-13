import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type Disponibilidad,
  type EntradaBuscarProductos,
  type EntradaCompatibilidadPartes,
  type EstadoProducto,
  type TipoProducto,
  type FichaProducto,
  type Imagen,
  LIMITES_HERRAMIENTAS,
  type PaqueteDeProducto,
  type ProductoBreve,
  type ProductoResumen,
  type ResultadoBusqueda,
  type ResultadoCompatibilidad,
  ErrorDeHerramienta,
} from '@interoffice/ai';
import {
  buscarProductosCercanos,
  type ClientePrisma,
  type EstadoProducto as EstadoProductoBd,
  type Prisma,
  type TipoProducto as TipoProductoBd,
} from '@interoffice/db';
import { quitarDatosPersonales, quitarInvisibles } from '@interoffice/shared';
import { PRISMA, RELOJ, type Reloj } from '../../configuracion.js';
import { GatewayIaService } from '../../ia/gateway.service.js';
import {
  compactar,
  contieneFrase,
  contieneTermino,
  fechaVisible,
  palabras,
  terminosDeConsulta,
  tramosDeConsulta,
} from './texto.js';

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
  /** Largo de los textos del catálogo que llegan al modelo (tokens e inyección, docs/03 §24). */
  largoDescripcion: 1_500,
  largoTexto: 200,
  /** Largo mínimo de un código para compararlo con un tramo de la consulta. */
  largoCodigo: 3,
} as const;

/**
 * Pesos de la búsqueda por palabras y de la fusión (ADR-017). La fusión por rangos (RRF) suma
 * `1 / (RRF + puesto)` de cada lista; los extras ordenan por encima lo que es seguro: el código
 * exacto, luego un código dentro de la consulta y luego todas las palabras.
 */
export const PESOS_BUSQUEDA = {
  /** Suaviza la diferencia entre los primeros puestos. */
  rrf: 60,
  /** La consulta entera es el código o la referencia. */
  codigoExacto: 3,
  /** Unas palabras seguidas de la consulta son un código. */
  codigoEnConsulta: 2,
  extraCodigoExacto: 10,
  extraCodigoEnConsulta: 5,
  /** Todas las palabras: apenas por encima de lo que solo trae el significado. */
  extraTodasLasPalabras: 0.02,
  /** Margen de redondeo de "todas las palabras" (la suma de pesos sobre el total). */
  todasLasPalabras: 0.999,
} as const;

/** Los enums de las herramientas son los de la BD: si el esquema cambia, esto no compila. */
type Iguales<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const ENUMS_AL_DIA: [
  Iguales<TipoProducto, TipoProductoBd>,
  Iguales<EstadoProducto, EstadoProductoBd>,
] = [true, true];
void ENUMS_AL_DIA;

/** Un texto del catálogo para el modelo: sin invisibles y recortado (defensa en profundidad). */
function limpio(texto: string, largo: number = LIMITES_CATALOGO_ASESOR.largoTexto): string {
  return quitarInvisibles(texto).slice(0, largo);
}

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
  alt: limpio(fila.alt),
});

function resumen(fila: FilaResumen, atributos = leerAtributos(fila.atributos)): ProductoResumen {
  const primera = fila.imagenes[0];
  return {
    id: fila.id,
    codigo: fila.codigo,
    referencia: limpio(fila.referencia),
    nombre: limpio(fila.nombre),
    tipo: fila.tipo,
    categoria: fila.categoria.slug,
    familia: fila.familia,
    estado: fila.estado,
    caracteristicas: atributos.caracteristicas
      .slice(0, LIMITES_CATALOGO_ASESOR.caracteristicasEnResumen)
      .map((c) => limpio(c)),
    imagen: primera ? imagen(primera) : null,
  };
}

const breve = (fila: FilaBreve): ProductoBreve => ({
  id: fila.id,
  referencia: limpio(fila.referencia),
  nombre: limpio(fila.nombre),
  tipo: fila.tipo,
  categoria: fila.categoria.slug,
  estado: fila.estado,
});

/** Lo que se compara por palabras y por código de un producto. */
function indice(fila: FilaResumen, atributos: Atributos) {
  const { caracteristicas, mecanismo, brazo } = atributos;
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
    caracteristicas: [mecanismo, brazo, ...caracteristicas].filter((v): v is string => !!v),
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

interface Candidato {
  fila: { id: string };
  indice: { palabras: string[]; codigos: string[] };
}

/**
 * Los candidatos que coinciden por palabras o por código, del mejor al peor. El puntaje es
 * `codigoExacto` si la consulta entera es un código, `codigoEnConsulta` si unas palabras seguidas
 * lo son, y si no la fracción del peso de las palabras halladas: una palabra rara ("zafiro") pesa
 * más que una que está en medio catálogo ("silla"). Vale con la mitad de las palabras o más.
 */
export function puntajesPorPalabras(
  texto: string,
  candidatos: readonly Candidato[],
): { id: string; puntaje: number }[] {
  const consulta = compactar(texto);
  const tramos = tramosDeConsulta(texto);
  const terminos = terminosDeConsulta(texto);
  const minimo = Math.max(1, Math.ceil(terminos.length / 2));
  const pesos = terminos.map((t) => {
    const conTermino = candidatos.filter((c) => contieneTermino(c.indice.palabras, t)).length;
    return Math.log(1 + candidatos.length / Math.max(1, conTermino));
  });
  const pesoTotal = pesos.reduce((a, b) => a + b, 0);
  return candidatos
    .map((c) => {
      const exacto = c.indice.codigos.includes(consulta);
      const enConsulta = c.indice.codigos.some(
        (k) => k.length >= LIMITES_CATALOGO_ASESOR.largoCodigo && tramos.has(k),
      );
      const halladas = terminos.map((t) => contieneTermino(c.indice.palabras, t));
      const cuantas = halladas.filter(Boolean).length;
      const peso = halladas.reduce((suma, si, i) => suma + (si ? (pesos[i] ?? 0) : 0), 0);
      const puntaje = exacto
        ? PESOS_BUSQUEDA.codigoExacto
        : enConsulta
          ? PESOS_BUSQUEDA.codigoEnConsulta
          : pesoTotal > 0
            ? peso / pesoTotal
            : 0;
      return { id: c.fila.id, puntaje, vale: exacto || enConsulta || cuantas >= minimo };
    })
    .filter((l) => l.vale)
    .sort((a, b) => b.puntaje - a.puntaje)
    .map(({ id, puntaje }) => ({ id, puntaje }));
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
    @Inject(GatewayIaService) private readonly gateway: GatewayIaService,
  ) {}

  /**
   * Por palabras y por significado, fusionados por rangos. Un código o referencia exactos van
   * primero. Sin la clave de OpenAI, si el embedding falla o si el código ya coincide exacto,
   * solo por palabras (`semantica: false`).
   */
  async buscar(entrada: EntradaBuscarProductos): Promise<ResultadoBusqueda> {
    const limite = entrada.limite ?? LIMITES_HERRAMIENTAS.resultadosPorDefecto;
    // "" es "sin filtro": los modelos lo mandan en los campos opcionales.
    const texto = entrada.texto?.trim() || undefined;
    const categoria = entrada.categoria?.trim() || undefined;
    if (categoria) await this.revisarCategoria(categoria);
    const filas = await this.bd.product.findMany({
      where: {
        activo: true,
        ...(categoria ? { categoria: { slug: categoria } } : {}),
        ...(entrada.tipo ? { tipo: entrada.tipo } : {}),
        ...(entrada.soloDisponibles ? { estado: { in: [...COTIZABLES] } } : {}),
      },
      select: SELECCION_RESUMEN,
      orderBy: [{ categoria: { orden: 'asc' } }, { referencia: 'asc' }, { id: 'asc' }],
    });
    const frases = entrada.atributos ?? [];
    const candidatos = filas
      .map((fila) => {
        const atributos = leerAtributos(fila.atributos);
        return { fila, atributos, indice: indice(fila, atributos) };
      })
      .filter((c) => frases.every((f) => contieneFrase(c.indice.caracteristicas, f)));
    const aResumen = (c: (typeof candidatos)[number]) => resumen(c.fila, c.atributos);

    if (!texto) {
      return { productos: candidatos.slice(0, limite).map(aResumen), semantica: false };
    }

    const lexicos = puntajesPorPalabras(texto, candidatos);
    const hayCodigoExacto = lexicos.some((l) => l.puntaje >= PESOS_BUSQUEDA.codigoExacto);
    const semanticos = hayCodigoExacto
      ? null
      : await this.cercanos(
          texto,
          candidatos.map((c) => c.fila.id),
        );

    const porId = new Map(candidatos.map((c) => [c.fila.id, c]));
    const fusion = new Map<string, number>();
    lexicos.forEach((l, i) => {
      const extra =
        l.puntaje >= PESOS_BUSQUEDA.codigoExacto
          ? PESOS_BUSQUEDA.extraCodigoExacto
          : l.puntaje >= PESOS_BUSQUEDA.codigoEnConsulta
            ? PESOS_BUSQUEDA.extraCodigoEnConsulta
            : l.puntaje >= PESOS_BUSQUEDA.todasLasPalabras
              ? PESOS_BUSQUEDA.extraTodasLasPalabras
              : 0;
      fusion.set(l.id, 1 / (PESOS_BUSQUEDA.rrf + i) + extra);
    });
    (semanticos ?? [])
      .filter((id) => porId.has(id))
      .forEach((id, i) => fusion.set(id, (fusion.get(id) ?? 0) + 1 / (PESOS_BUSQUEDA.rrf + i)));

    const productos = [...fusion.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limite)
      .flatMap(([id]) => {
        const c = porId.get(id);
        return c ? [aResumen(c)] : [];
      });
    return { productos, semantica: semanticos !== null };
  }

  /** Una categoría que no existe es un error con las válidas: el modelo puede corregirse. */
  private async revisarCategoria(slug: string): Promise<void> {
    const categorias = await this.bd.category.findMany({
      select: { slug: true },
      orderBy: [{ orden: 'asc' }, { slug: 'asc' }],
    });
    if (categorias.some((c) => c.slug === slug)) return;
    throw new ErrorDeHerramienta(
      'NO_ENCONTRADO',
      `No existe esa categoría. Use una de: ${categorias.map((c) => c.slug).join(', ')}.`,
    );
  }

  /**
   * Ids de los candidatos más cercanos por significado, o `null` si no se pudo. Al proveedor va
   * el texto sin correos ni números largos (docs/03 §4 y §24); si no queda nada, no se envía.
   */
  private async cercanos(texto: string, candidatos: readonly string[]): Promise<string[] | null> {
    const sinDatos = quitarDatosPersonales(texto);
    if (!sinDatos || candidatos.length === 0) return null;
    try {
      const embedding = await this.gateway.embeddingDeConsulta(sinDatos);
      if (!embedding) return null;
      const filas = await buscarProductosCercanos(this.bd, embedding.vector, {
        modelo: embedding.modelo,
        limite: LIMITES_CATALOGO_ASESOR.vecinos,
        soloIds: candidatos,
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
      nombre: limpio(paquete.nombre),
      items: paquete.items.map(({ producto }) => ({
        id: producto.id,
        referencia: limpio(producto.referencia),
        nombre: limpio(producto.nombre),
      })),
    }));
    const base = resumen(fila, { caracteristicas, mecanismo, brazo });
    return {
      id: base.id,
      codigo: base.codigo,
      referencia: base.referencia,
      nombre: base.nombre,
      tipo: base.tipo,
      categoria: base.categoria,
      familia: base.familia,
      estado: base.estado,
      caracteristicas: caracteristicas
        .slice(0, LIMITES_CATALOGO_ASESOR.caracteristicasEnFicha)
        .map((c) => limpio(c)),
      descripcion: limpio(fila.descripcion, LIMITES_CATALOGO_ASESOR.largoDescripcion),
      mecanismo: mecanismo && limpio(mecanismo),
      brazo: brazo && limpio(brazo),
      disponibleDesde: fechaVisible(fila.estado, fila.disponibleDesde, new Date(this.reloj())),
      imagenes: fila.imagenes.map(imagen),
      variantes: variantes.map((v) => ({
        ...v,
        referencia: limpio(v.referencia),
        nombre: limpio(v.nombre),
      })),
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
