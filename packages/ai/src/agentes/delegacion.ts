import { generateText, isStepCount, tool, type Tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { ErrorDeIA } from '../gateway/errores.js';
import type { AgentePreparado } from '../gateway/gateway.js';
import type {
  ErrorParaModelo,
  HerramientasAsesor,
  NombreHerramienta,
} from '../herramientas/herramientas.js';
import {
  LIMITES_HERRAMIENTAS,
  type EntradaAgregarACotizacion,
  type EntradaObtenerProducto,
  type FichaProducto,
  type LineaCarrito,
} from '../herramientas/esquemas.js';
import { cerrarConTexto, LIMITE_ALCANZADO, LIMITES_TURNO, limitarLlamadas } from './limites.js';
import type { AgenteConversacional } from './prompts-iniciales.js';

/**
 * Delegación del asesor en los subagentes (tarea 5.3, ADR-018). El asesor orquesta y llama a
 * los subagentes como herramientas; cada uno corre con su prompt activo, su modelo y solo sus
 * herramientas (docs/04 §1). Los subagentes no delegan: no hay recursión.
 *
 * El guardián de políticas no es un subagente de la conversación: el asesor cita las políticas
 * con la herramienta `politicas`, que devuelve el texto literal, y la revisión de la respuesta
 * (que no prometa plazos, descuentos ni coberturas) es la de la tarea 5.4.
 */

/** Las herramientas de cada agente (docs/04 §1). Las del asesor suman las de delegación. */
export const HERRAMIENTAS_DE_AGENTE = {
  ASESOR: [
    'buscar_productos',
    'obtener_producto',
    'precio_para_cliente',
    'disponibilidad',
    'compatibilidad_partes',
    'politicas',
  ],
  REPUESTOS: ['buscar_productos', 'obtener_producto', 'compatibilidad_partes'],
  COTIZADOR: ['obtener_producto', 'disponibilidad', 'agregar_a_cotizacion'],
  GUARDIAN: ['politicas'],
} as const satisfies Record<AgenteConversacional, readonly NombreHerramienta[]>;

export type Subagente = 'REPUESTOS' | 'COTIZADOR';

/** Las herramientas de un agente, tomadas de las de la sesión. */
export function herramientasDe<A extends AgenteConversacional>(
  agente: A,
  todas: HerramientasAsesor,
): Pick<HerramientasAsesor, (typeof HERRAMIENTAS_DE_AGENTE)[A][number]> {
  const nombres: readonly NombreHerramienta[] = HERRAMIENTAS_DE_AGENTE[agente];
  return Object.fromEntries(nombres.map((n) => [n, todas[n]])) as Pick<
    HerramientasAsesor,
    (typeof HERRAMIENTAS_DE_AGENTE)[A][number]
  >;
}

/** Pasos de un subagente: llamadas a herramientas más la respuesta. */
export const PASOS_SUBAGENTE = 5;
const LARGO_CONSULTA = 1000;
const ITEMS_COTIZACION = 20;

/** Una llamada de un subagente a una herramienta, para el registro y el evaluador. */
export interface LlamadaDeSubagente {
  herramienta: string;
  entrada: unknown;
  salida: unknown;
}

export interface RegistroDelegacion {
  agente: Subagente;
  entrada: unknown;
  /** null si el subagente no pudo responder. */
  respuesta: string | null;
  llamadas: LlamadaDeSubagente[];
  tokensEntrada: number;
  tokensSalida: number;
  /** El código del error del gateway o de la IA, si falló. */
  error: string | null;
}

export interface ProductoMencionado {
  id: string;
  referencia: string;
}

export interface ProductoIdentificado {
  id: string;
  referencia: string;
  codigo: string | null;
}

export interface RespuestaDeRepuestos {
  respuesta: string;
  /** Los productos que devolvieron las herramientas y que la respuesta nombra. */
  productos: ProductoMencionado[];
}

export interface RespuestaDeCotizacion extends RespuestaDeRepuestos {
  /** El carrito después del último cambio que aceptó, o null si no cambió. */
  carrito: LineaCarrito[] | null;
  /** Los ids que se cambiaron por el del producto con la referencia exacta del ítem. */
  correcciones?: string[];
}

export interface PuertosDelegacion {
  /** El subagente con su prompt activo y su modelo; el gasto se carga a la conversación. */
  preparar: (agente: Subagente) => Promise<AgentePreparado>;
  /** Las herramientas de la sesión del cliente. */
  herramientas: HerramientasAsesor;
  alDelegar?: (registro: RegistroDelegacion) => void;
  /**
   * La referencia y el código de los productos activos con esos ids. Con este puerto,
   * `armar_cotizacion` rechaza un ítem cuyo id no es de la referencia que nombra: los ids se
   * parecen y el modelo puede copiar el de otro resultado.
   */
  productosPorId?: (ids: readonly string[]) => Promise<ProductoIdentificado[]>;
  /** Los productos activos cuya referencia es exactamente una de esas (sin distinguir mayúsculas). */
  productosPorReferencia?: (referencias: readonly string[]) => Promise<ProductoIdentificado[]>;
  /** Por defecto, `PASOS_SUBAGENTE`. */
  pasosMaximos?: number;
  /** Por defecto, `LIMITES_TURNO.delegaciones`. Es por turno: la delegación se crea en cada uno. */
  delegacionesMaximas?: number;
  /** Para el log del servidor si falla la revisión de los ítems (la BD, no el modelo). */
  alFallarRevision?: (error: unknown) => void;
}

export const entradaConsultarRepuestos = z.strictObject({
  consulta: z
    .string()
    .trim()
    .min(1)
    .max(LARGO_CONSULTA)
    .describe('La consulta del cliente, con lo que se sabe de su silla y de la pieza.'),
});
export type EntradaConsultarRepuestos = z.infer<typeof entradaConsultarRepuestos>;

const itemCotizacion = z
  .strictObject({
    productoId: z.uuid().optional(),
    paqueteId: z.uuid().optional(),
    referencia: z.string().trim().min(1).max(120),
    cantidad: z.int().min(0).max(LIMITES_HERRAMIENTAS.cantidadMaxima),
  })
  .refine((e) => (e.productoId === undefined) !== (e.paqueteId === undefined), {
    error: 'Indique productoId o paqueteId, uno solo.',
  });

export const entradaArmarCotizacion = z.strictObject({
  items: z.array(itemCotizacion).min(1).max(ITEMS_COTIZACION),
  nota: z
    .string()
    .trim()
    .max(LARGO_CONSULTA)
    .optional()
    .describe('Lo que el cotizador debe saber: mecanismo, brazo o lo que pidió el cliente.'),
});
export type EntradaArmarCotizacion = z.infer<typeof entradaArmarCotizacion>;

/** El cotizador falló, pero antes dejó el carrito así. */
export type FallaConCarrito = ErrorParaModelo & { carrito: LineaCarrito[] };

export type HerramientasDelegacion = {
  consultar_repuestos: Tool<EntradaConsultarRepuestos, RespuestaDeRepuestos | ErrorParaModelo>;
  armar_cotizacion: Tool<
    EntradaArmarCotizacion,
    RespuestaDeCotizacion | FallaConCarrito | ErrorParaModelo
  >;
};

const NO_DISPONIBLE: ErrorParaModelo = {
  error: {
    codigo: 'NO_DISPONIBLE',
    mensaje:
      'El especialista no está disponible en este momento. No inventes el dato: ofrece el ' +
      'contacto de comercial.',
  },
};

/** Los productos que trae el resultado de una herramienta (búsqueda, ficha, compatibilidad). */
function productosDe(salida: unknown): ProductoMencionado[] {
  if (typeof salida !== 'object' || salida === null) return [];
  const encontrados: ProductoMencionado[] = [];
  const agregar = (valor: unknown) => {
    if (typeof valor !== 'object' || valor === null) return;
    const { id, referencia } = valor as { id?: unknown; referencia?: unknown };
    if (typeof id === 'string' && typeof referencia === 'string') {
      encontrados.push({ id, referencia });
    }
  };
  const objeto = salida as Record<string, unknown>;
  agregar(objeto);
  for (const clave of ['productos', 'partes', 'variantes'] as const) {
    const lista = objeto[clave];
    if (Array.isArray(lista)) lista.forEach(agregar);
  }
  return encontrados;
}

/**
 * Los productos que las herramientas devolvieron y que la respuesta nombra por su referencia.
 * Así el asesor recibe ids reales para las tarjetas y el carrito, no ids que el subagente
 * pudiera escribir mal.
 */
export function productosMencionados(
  respuesta: string,
  llamadas: readonly LlamadaDeSubagente[],
): ProductoMencionado[] {
  const texto = respuesta.toLocaleUpperCase('es-CO');
  const vistos = new Map<string, ProductoMencionado>();
  for (const { salida } of llamadas) {
    for (const producto of productosDe(salida)) {
      if (vistos.has(producto.id)) continue;
      if (nombra(texto, producto.referencia.toLocaleUpperCase('es-CO'))) {
        vistos.set(producto.id, producto);
      }
    }
  }
  return [...vistos.values()];
}

/**
 * Si el texto trae la referencia como palabra completa: "PL-MS" no nombra al "MS". Un guion, un
 * punto o una barra entre letras o números une la palabra; al final de una frase, no.
 */
function nombra(texto: string, referencia: string): boolean {
  if (referencia.trim() === '') return false;
  const escapada = referencia.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const antes = '(?<![A-Z0-9]|[A-Z0-9][-./_])';
  const despues = '(?![A-Z0-9]|[-./_][A-Z0-9])';
  return new RegExp(`${antes}${escapada}${despues}`, 'u').test(texto);
}

/** La referencia en mayúsculas y sin espacios ni signos, para compararla exacta. */
function compacta(texto: string): string {
  return texto
    .toLocaleUpperCase('es-CO')
    .normalize('NFD')
    .replace(/[^A-Z0-9]/g, '');
}

/** Las palabras de una referencia o un código, en mayúsculas y sin signos. */
function palabras(texto: string): string[] {
  return texto
    .toLocaleUpperCase('es-CO')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^A-Z0-9]+/)
    .filter((p) => p.length >= 3);
}

/**
 * Si la referencia que el asesor escribió es la del producto: cada palabra suya con números
 * ("BR006PP", "281") está en la referencia o el código del producto, y al menos una palabra
 * coincide. Así "TREK EJ-281.B2 BR006PP" no pasa por la BR002PP y "silla trek" sí pasa.
 */
export function referenciaCoincide(escrita: string, producto: ProductoIdentificado): boolean {
  // Las referencias cortas ("MS", "MO-A-5") no dejan palabras de 3 letras: se comparan enteras.
  if (compacta(escrita) !== '' && compacta(escrita) === compacta(producto.referencia)) return true;
  const delProducto = new Set(palabras(`${producto.referencia} ${producto.codigo ?? ''}`));
  const suyas = palabras(escrita);
  return (
    suyas.some((p) => delProducto.has(p)) &&
    suyas.filter((p) => /\d/.test(p)).every((p) => delProducto.has(p))
  );
}

type Items = EntradaArmarCotizacion['items'];

/**
 * Revisa que cada id sea de la referencia que nombra el ítem. Si no lo es y la referencia es
 * exactamente la de un solo producto, usa ese: los ids se parecen y el modelo copia el vecino,
 * pero la referencia es la que dijo el cliente. Si no, devuelve el error para el modelo.
 */
async function revisarItems(
  items: Items,
  puertos: Required<Pick<PuertosDelegacion, 'productosPorId'>> &
    Pick<PuertosDelegacion, 'productosPorReferencia'>,
): Promise<{ items: Items; correcciones: string[] } | ErrorParaModelo> {
  const ids = items.flatMap((i) => (i.productoId === undefined ? [] : [i.productoId]));
  if (ids.length === 0) return { items, correcciones: [] };
  const porId = new Map((await puertos.productosPorId(ids)).map((p) => [p.id.toLowerCase(), p]));
  const malos = items.filter((i) => {
    if (i.productoId === undefined) return false;
    const producto = porId.get(i.productoId.toLowerCase());
    return !producto || !referenciaCoincide(i.referencia, producto);
  });
  if (malos.length === 0) return { items, correcciones: [] };

  const exactos = new Map<string, ProductoIdentificado[]>();
  if (puertos.productosPorReferencia) {
    for (const p of await puertos.productosPorReferencia(malos.map((i) => i.referencia))) {
      const clave = compacta(p.referencia);
      exactos.set(clave, [...(exactos.get(clave) ?? []), p]);
    }
  }
  const correcciones: string[] = [];
  const problemas: string[] = [];
  const revisados = items.map((item) => {
    if (!malos.includes(item)) return item;
    const unico = exactos.get(compacta(item.referencia));
    if (unico?.length === 1) {
      correcciones.push(`${item.referencia}: se usó el id ${unico[0]!.id}, no ${item.productoId}`);
      return { ...item, productoId: unico[0]!.id };
    }
    const producto = porId.get(item.productoId!.toLowerCase());
    problemas.push(
      producto
        ? `el id ${producto.id} es de ${producto.referencia}, no de ${item.referencia}`
        : `no hay un producto con el id ${item.productoId}`,
    );
    return item;
  });
  if (problemas.length > 0) {
    return {
      error: {
        codigo: 'ENTRADA_INVALIDA',
        mensaje:
          `No se cotizó nada: ${problemas.join('; ')}. Copia el id exacto del producto que pidió ` +
          'el cliente desde buscar_productos u obtener_producto y vuelve a llamar, sin ' +
          'preguntarle al cliente.',
      },
    };
  }
  return { items: revisados, correcciones };
}

function ultimoCarrito(llamadas: readonly LlamadaDeSubagente[]): LineaCarrito[] | null {
  for (let i = llamadas.length - 1; i >= 0; i--) {
    const { herramienta, salida } = llamadas[i]!;
    if (herramienta !== 'agregar_a_cotizacion') continue;
    const resultado = salida as { ok?: unknown; lineas?: unknown };
    if (resultado?.ok === true && Array.isArray(resultado.lineas)) {
      return resultado.lineas as LineaCarrito[];
    }
  }
  return null;
}

/**
 * Las herramientas del cotizador, con su `agregar_a_cotizacion` revisado: solo acepta los ids
 * que pidió el asesor, los paquetes de esos productos y las variantes que `obtener_producto`
 * devolvió para ellos, si su referencia es la del ítem pedido. Las variantes de un modelo tienen
 * ids casi iguales y el cotizador puede copiar la vecina (ADR-018 §7).
 */
function herramientasDelCotizador(todas: HerramientasAsesor, items: Items): ToolSet {
  const base = herramientasDe('COTIZADOR', todas);
  const pedidos = new Map<string, Items[number]>();
  for (const item of items) {
    const id = item.productoId ?? item.paqueteId;
    if (id) pedidos.set(id.toLowerCase(), item);
  }
  const permitidos = new Set(pedidos.keys());
  // Con varias herramientas a la vez, `agregar` espera las fichas que se estén pidiendo: así ve
  // las variantes que `obtener_producto` pidió en el mismo paso.
  const fichasEnCurso = new Set<Promise<unknown>>();

  const obtener = base.obtener_producto;
  const agregar = base.agregar_a_cotizacion;
  return {
    ...base,
    obtener_producto: {
      ...obtener,
      execute: async (
        entrada: EntradaObtenerProducto,
        opciones: Parameters<NonNullable<typeof obtener.execute>>[1],
      ) => {
        const enCurso = Promise.resolve(obtener.execute!(entrada, opciones));
        fichasEnCurso.add(enCurso);
        let salida: unknown;
        try {
          salida = await enCurso;
        } finally {
          fichasEnCurso.delete(enCurso);
        }
        const ficha = salida as Partial<FichaProducto>;
        const pedido = typeof ficha.id === 'string' ? pedidos.get(ficha.id.toLowerCase()) : null;
        if (pedido) {
          for (const paquete of ficha.paquetes ?? []) permitidos.add(paquete.id.toLowerCase());
          for (const variante of ficha.variantes ?? []) {
            const producto = { id: variante.id, referencia: variante.referencia, codigo: null };
            if (referenciaCoincide(pedido.referencia, producto)) {
              permitidos.add(variante.id.toLowerCase());
            }
          }
        }
        return salida;
      },
    },
    agregar_a_cotizacion: {
      ...agregar,
      execute: async (entrada: EntradaAgregarACotizacion, opciones) => {
        await Promise.allSettled([...fichasEnCurso]);
        const id = (entrada.productoId ?? entrada.paqueteId ?? '').toLowerCase();
        if (!permitidos.has(id)) {
          return {
            error: {
              codigo: 'ENTRADA_INVALIDA' as const,
              mensaje:
                'Ese id no es de los ítems que pidió el asesor ni de una variante suya con la ' +
                'misma referencia. Usa el id exacto del ítem pedido.',
            },
          };
        }
        const salida = await agregar.execute!(entrada, opciones);
        // Sin precio suelto, el servidor sugiere los paquetes que lo traen: esos también valen.
        const rechazo = salida as Partial<{
          ok: false;
          motivo: string;
          paquetes: { id: string }[];
        }>;
        if (rechazo.ok === false && rechazo.motivo === 'SIN_PRECIO') {
          for (const paquete of rechazo.paquetes ?? []) permitidos.add(paquete.id.toLowerCase());
        }
        return salida;
      },
    },
  };
}

const TOKENS_VACIOS = { inputTokens: 0, outputTokens: 0 };

export function crearDelegacion(puertos: PuertosDelegacion): HerramientasDelegacion {
  const pasos = puertos.pasosMaximos ?? PASOS_SUBAGENTE;
  const maximas = puertos.delegacionesMaximas ?? LIMITES_TURNO.delegaciones;
  let delegaciones = 0;

  /** Corre el subagente. `respuesta` es null si falló; las llamadas que alcanzó a hacer quedan. */
  async function ejecutarSubagente(
    agente: Subagente,
    entrada: unknown,
    mensaje: string,
    todas: ToolSet,
    abortSignal: AbortSignal | undefined,
  ): Promise<{ respuesta: string | null; llamadas: LlamadaDeSubagente[] }> {
    const registro: RegistroDelegacion = {
      agente,
      entrada,
      respuesta: null,
      llamadas: [],
      tokensEntrada: 0,
      tokensSalida: 0,
      error: null,
    };
    try {
      abortSignal?.throwIfAborted();
      const prep = await puertos.preparar(agente);
      const { herramientas, contador } = limitarLlamadas(todas, LIMITES_TURNO.llamadasSubagente);
      const resultado = await generateText({
        model: prep.modelo,
        system: prep.system,
        messages: [{ role: 'user', content: mensaje }],
        tools: herramientas,
        ...prep.ajustes,
        stopWhen: isStepCount(pasos),
        prepareStep: cerrarConTexto({
          pasos,
          tokensMaximos: LIMITES_TURNO.tokensSubagente,
          contador,
        }),
        toolCallConcurrency: LIMITES_TURNO.concurrencia,
        // Paso a paso: si falla un paso posterior, las llamadas hechas (y el carrito) no se pierden.
        onStepFinish: (paso) => {
          const uso = paso.usage ?? TOKENS_VACIOS;
          registro.tokensEntrada += uso.inputTokens ?? 0;
          registro.tokensSalida += uso.outputTokens ?? 0;
          registro.llamadas.push(
            ...paso.toolResults.map((r): LlamadaDeSubagente => ({
              herramienta: r.toolName,
              entrada: r.input as unknown,
              salida: r.output as unknown,
            })),
          );
        },
        ...(abortSignal ? { abortSignal } : {}),
      });
      const respuesta = resultado.text.trim();
      if (respuesta === '') {
        registro.error = 'SIN_RESPUESTA';
        return { respuesta: null, llamadas: registro.llamadas };
      }
      registro.respuesta = respuesta;
      return { respuesta, llamadas: registro.llamadas };
    } catch (error) {
      // La cancelación del cliente sube: el asesor también se detiene.
      if (abortSignal?.aborted) throw error;
      registro.error = ErrorDeIA.esInstancia(error) ? error.codigo : 'PROVEEDOR';
      return { respuesta: null, llamadas: registro.llamadas };
    } finally {
      puertos.alDelegar?.(registro);
    }
  }

  /** Cuenta la delegación; false si el turno ya usó todas. */
  const otraDelegacion = () => {
    delegaciones += 1;
    return delegaciones <= maximas;
  };

  return {
    consultar_repuestos: tool({
      description:
        'Delega en el experto en repuestos: reparaciones, piezas dañadas, compatibilidad de ' +
        'partes, kits para tapizar y tapizados. Devuelve su respuesta y los productos que nombra.',
      inputSchema: entradaConsultarRepuestos,
      execute: async (entrada, { abortSignal }) => {
        if (!otraDelegacion()) return LIMITE_ALCANZADO;
        const hecho = await ejecutarSubagente(
          'REPUESTOS',
          entrada,
          entrada.consulta,
          herramientasDe('REPUESTOS', puertos.herramientas),
          abortSignal,
        );
        if (hecho.respuesta === null) return NO_DISPONIBLE;
        return {
          respuesta: hecho.respuesta,
          productos: productosMencionados(hecho.respuesta, hecho.llamadas),
        };
      },
    }),

    armar_cotizacion: tool({
      description:
        'Delega en el cotizador: revisa variantes, paquetes y disponibilidad y deja los ítems en ' +
        'el carrito del cliente con sus cantidades (0 quita el ítem). Devuelve el carrito.',
      inputSchema: entradaArmarCotizacion,
      execute: async (entrada, { abortSignal }) => {
        let correcciones: string[] = [];
        if (puertos.productosPorId) {
          let revision: Awaited<ReturnType<typeof revisarItems>>;
          try {
            revision = await revisarItems(entrada.items, {
              productosPorId: puertos.productosPorId,
              ...(puertos.productosPorReferencia
                ? { productosPorReferencia: puertos.productosPorReferencia }
                : {}),
            });
          } catch (error) {
            // Un error de la BD no llega al modelo: puede traer la consulta.
            puertos.alFallarRevision?.(error);
            return NO_DISPONIBLE;
          }
          if ('error' in revision) return revision;
          entrada = { ...entrada, items: revision.items };
          correcciones = revision.correcciones;
        }
        if (!otraDelegacion()) return LIMITE_ALCANZADO;
        // El cotizador recibe los ítems en JSON: así no se pierden los ids en una paráfrasis.
        const mensaje =
          `Ítems que el cliente quiere cotizar:\n${JSON.stringify(entrada.items)}` +
          (entrada.nota ? `\n\nNota del asesor: ${entrada.nota}` : '');
        const hecho = await ejecutarSubagente(
          'COTIZADOR',
          entrada,
          mensaje,
          herramientasDelCotizador(puertos.herramientas, entrada.items),
          abortSignal,
        );
        const carrito = ultimoCarrito(hecho.llamadas);
        if (hecho.respuesta === null) {
          if (!carrito) return NO_DISPONIBLE;
          return {
            error: {
              codigo: 'NO_DISPONIBLE',
              mensaje:
                'El cotizador falló después de cambiar el carrito; así quedó. Dile al cliente qué ' +
                'quedó en su carrito según este dato, sin inventar lo demás.',
            },
            carrito,
          };
        }
        return {
          respuesta: hecho.respuesta,
          productos: productosMencionados(hecho.respuesta, hecho.llamadas),
          carrito,
          ...(correcciones.length > 0 ? { correcciones } : {}),
        };
      },
    }),
  };
}
