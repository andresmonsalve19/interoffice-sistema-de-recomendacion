import { generateText, isStepCount, tool, type Tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { ErrorDeIA } from '../gateway/errores.js';
import type { AgentePreparado } from '../gateway/gateway.js';
import type {
  ErrorParaModelo,
  HerramientasAsesor,
  NombreHerramienta,
} from '../herramientas/herramientas.js';
import { LIMITES_HERRAMIENTAS, type LineaCarrito } from '../herramientas/esquemas.js';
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

export interface RespuestaDeRepuestos {
  respuesta: string;
  /** Los productos que devolvieron las herramientas y que la respuesta nombra. */
  productos: ProductoMencionado[];
}

export interface RespuestaDeCotizacion extends RespuestaDeRepuestos {
  /** El carrito después del último cambio que aceptó, o null si no cambió. */
  carrito: LineaCarrito[] | null;
}

export interface PuertosDelegacion {
  /** El subagente con su prompt activo y su modelo; el gasto se carga a la conversación. */
  preparar: (agente: Subagente) => Promise<AgentePreparado>;
  /** Las herramientas de la sesión del cliente. */
  herramientas: HerramientasAsesor;
  alDelegar?: (registro: RegistroDelegacion) => void;
  /** Por defecto, `PASOS_SUBAGENTE`. */
  pasosMaximos?: number;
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

export type HerramientasDelegacion = {
  consultar_repuestos: Tool<EntradaConsultarRepuestos, RespuestaDeRepuestos | ErrorParaModelo>;
  armar_cotizacion: Tool<EntradaArmarCotizacion, RespuestaDeCotizacion | ErrorParaModelo>;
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
      if (texto.includes(producto.referencia.toLocaleUpperCase('es-CO'))) {
        vistos.set(producto.id, producto);
      }
    }
  }
  return [...vistos.values()];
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

export function crearDelegacion(puertos: PuertosDelegacion): HerramientasDelegacion {
  const pasos = puertos.pasosMaximos ?? PASOS_SUBAGENTE;

  async function ejecutarSubagente(
    agente: Subagente,
    entrada: unknown,
    mensaje: string,
    herramientas: ToolSet,
    abortSignal: AbortSignal | undefined,
  ): Promise<{ respuesta: string; llamadas: LlamadaDeSubagente[] } | null> {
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
      const resultado = await generateText({
        model: prep.modelo,
        system: prep.system,
        messages: [{ role: 'user', content: mensaje }],
        tools: herramientas,
        ...prep.ajustes,
        stopWhen: isStepCount(pasos),
        ...(abortSignal ? { abortSignal } : {}),
      });
      registro.llamadas = resultado.steps.flatMap((paso) =>
        paso.toolResults.map((r): LlamadaDeSubagente => ({
          herramienta: r.toolName,
          entrada: r.input as unknown,
          salida: r.output as unknown,
        })),
      );
      registro.tokensEntrada = resultado.totalUsage.inputTokens ?? 0;
      registro.tokensSalida = resultado.totalUsage.outputTokens ?? 0;
      const respuesta = resultado.text.trim();
      if (respuesta === '') {
        registro.error = 'SIN_RESPUESTA';
        return null;
      }
      registro.respuesta = respuesta;
      return { respuesta, llamadas: registro.llamadas };
    } catch (error) {
      // La cancelación del cliente sube: el asesor también se detiene.
      if (abortSignal?.aborted) throw error;
      registro.error = ErrorDeIA.esInstancia(error) ? error.codigo : 'PROVEEDOR';
      return null;
    } finally {
      puertos.alDelegar?.(registro);
    }
  }

  return {
    consultar_repuestos: tool({
      description:
        'Delega en el experto en repuestos: reparaciones, piezas dañadas, compatibilidad de ' +
        'partes, kits para tapizar y tapizados. Devuelve su respuesta y los productos que nombra.',
      inputSchema: entradaConsultarRepuestos,
      execute: async (entrada, { abortSignal }) => {
        const hecho = await ejecutarSubagente(
          'REPUESTOS',
          entrada,
          entrada.consulta,
          herramientasDe('REPUESTOS', puertos.herramientas),
          abortSignal,
        );
        if (!hecho) return NO_DISPONIBLE;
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
        // El cotizador recibe los ítems en JSON: así no se pierden los ids en una paráfrasis.
        const mensaje =
          `Ítems que el cliente quiere cotizar:\n${JSON.stringify(entrada.items)}` +
          (entrada.nota ? `\n\nNota del asesor: ${entrada.nota}` : '');
        const hecho = await ejecutarSubagente(
          'COTIZADOR',
          entrada,
          mensaje,
          herramientasDe('COTIZADOR', puertos.herramientas),
          abortSignal,
        );
        if (!hecho) return NO_DISPONIBLE;
        return {
          respuesta: hecho.respuesta,
          productos: productosMencionados(hecho.respuesta, hecho.llamadas),
          carrito: ultimoCarrito(hecho.llamadas),
        };
      },
    }),
  };
}
