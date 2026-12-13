import type { ToolSet } from 'ai';
import type { ErrorParaModelo } from '../herramientas/herramientas.js';

/**
 * Topes de un turno del chat (docs/03 §25, context/12 B48). El modelo decide cuántas
 * herramientas llama y en un paso puede pedir muchas a la vez; sin topes, un mensaje del
 * cliente podría disparar decenas de consultas a la BD y de delegaciones, cada una con su gasto.
 */
export const LIMITES_TURNO = {
  /** Llamadas a herramientas del asesor en un turno, delegaciones incluidas. */
  llamadasAsesor: 12,
  /** Llamadas a herramientas de un subagente en cada delegación. */
  llamadasSubagente: 8,
  /** Delegaciones en subagentes por turno. */
  delegaciones: 4,
  /** Tokens (entrada + salida) del asesor en un turno; al pasarlos debe responder sin herramientas. */
  tokensAsesor: 80_000,
  /** Tokens de un subagente en cada delegación. */
  tokensSubagente: 40_000,
  /** Herramientas que corren a la vez dentro de un paso. */
  concurrencia: 3,
} as const;

/** Lo que recibe el modelo cuando pide más herramientas de las que admite el turno. */
export const LIMITE_ALCANZADO: ErrorParaModelo = {
  error: {
    codigo: 'LIMITE',
    mensaje:
      'Ya no se pueden usar más herramientas en esta respuesta. Responde con lo que ya tienes, ' +
      'sin inventar datos; si falta algo, dile al cliente que lo pregunte en su siguiente mensaje.',
  },
};

/** Un contador de llamadas que comparten todas las herramientas envueltas por él. */
export interface ContadorLlamadas {
  readonly usadas: number;
  readonly maximo: number;
}

/**
 * Envuelve las herramientas para que, entre todas, no pasen de `maximo` llamadas: las de más
 * reciben `LIMITE_ALCANZADO` sin ejecutarse. Sirve también para las que piden en paralelo en un
 * solo paso, que `prepareStep` no alcanza a frenar.
 */
export function limitarLlamadas<H extends ToolSet>(
  herramientas: H,
  maximo: number,
): { herramientas: H; contador: ContadorLlamadas } {
  let usadas = 0;
  const envueltas = Object.fromEntries(
    Object.entries(herramientas).map(([nombre, herramienta]) => {
      const ejecutar = herramienta.execute;
      if (!ejecutar) return [nombre, herramienta];
      return [
        nombre,
        {
          ...herramienta,
          execute: (entrada: unknown, opciones: Parameters<typeof ejecutar>[1]) => {
            usadas += 1;
            if (usadas > maximo) return LIMITE_ALCANZADO;
            return ejecutar(entrada as never, opciones) as unknown;
          },
        },
      ];
    }),
  ) as H;
  return {
    herramientas: envueltas,
    contador: {
      get usadas() {
        return usadas;
      },
      maximo,
    },
  };
}

interface PasoConUso {
  usage: { inputTokens?: number | undefined; outputTokens?: number | undefined };
}

/**
 * Los tokens de los pasos, sumados como los cobra el proveedor: cada paso vuelve a mandar todo lo
 * anterior, así que la entrada se cuenta una vez por paso. El tope corta antes de lo que diría
 * el texto de la conversación sola, a propósito: mide el gasto.
 */
export function tokensDe(pasos: readonly PasoConUso[]): number {
  return pasos.reduce((s, p) => s + (p.usage.inputTokens ?? 0) + (p.usage.outputTokens ?? 0), 0);
}

/**
 * Para `prepareStep`: en el último paso, o si ya se gastaron los tokens o las llamadas del
 * turno, el modelo responde sin herramientas. Así el turno termina con texto y no con una
 * llamada a medias.
 */
export function cerrarConTexto(opciones: {
  pasos: number;
  tokensMaximos: number;
  contador: ContadorLlamadas;
}) {
  return ({ steps, stepNumber }: { steps: readonly PasoConUso[]; stepNumber: number }) => {
    const agotado =
      stepNumber >= opciones.pasos - 1 ||
      tokensDe(steps) >= opciones.tokensMaximos ||
      opciones.contador.usadas >= opciones.contador.maximo;
    return agotado ? { toolChoice: 'none' as const } : {};
  };
}
