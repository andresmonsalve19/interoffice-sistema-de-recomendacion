import 'reflect-metadata';
import { parseArgs } from 'node:util';
import { type DynamicModule, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AsesorModule } from '../asesor/asesor.module.js';
import { ConfiguracionModule } from '../app.module.js';
import { leerEntorno } from '../entorno.js';
import { EvaluacionCancelada } from '../evaluacion/evaluacion.service.js';
import { IaModule } from '../ia/ia.module.js';
import { OptimizadorModule } from './optimizador.module.js';
import { OptimizadorService, type ResultadoOptimizador } from './optimizador.service.js';

/**
 * El optimizador desde la consola (tarea 7.3, ADR-027):
 *
 *   pnpm --filter @interoffice/api optimizar [--ventana-dias 30] [--concurrencia 3]
 *        [--tope-tokens <n>] [--sin-base] [--confirmar]
 *
 * En el VPS: `docker compose exec api node dist/optimizador/cli.js` (docs/05).
 * Lee las calificaciones del evaluador y los votos de la ventana y la última corrida del set
 * dorado, pide un cambio al agente OPTIMIZADOR y corre el set dorado dos veces (la base con los
 * prompts activos y el candidato), salvo con `--sin-base`, que compara con la última corrida
 * completa guardada. Gasta como dos evaluaciones más la llamada al optimizador. En producción
 * pide `--confirmar`. Nada se publica: la propuesta queda PENDIENTE para el panel (7.4).
 *
 * Sale con 0 si dejó una propuesta, 1 si no hubo (sin evidencia, sin mejora, rechazada…),
 * 2 si el uso está mal, 3 si algo falló y 130 si se cortó.
 */
const USO = `Uso:
  optimizar [--ventana-dias 30] [--concurrencia 3] [--tope-tokens <n>] [--sin-base] [--confirmar]`;

@Module({})
class OptimizadorCliModule {
  static con(): DynamicModule {
    const entorno = leerEntorno();
    return {
      module: OptimizadorCliModule,
      // Sin el resto de la app: ni pg-boss, ni rutas, ni correo.
      imports: [ConfiguracionModule.con(entorno), IaModule.con(), AsesorModule, OptimizadorModule],
    };
  }
}

const MENSAJES: Record<Exclude<ResultadoOptimizador['estado'], 'PROPUESTA'>, string> = {
  DETENIDA: 'La IA está detenida por el tope de gasto del mes.',
  SIN_CONFIGURACION:
    'Falta configurar el agente OPTIMIZADOR (modelo y prompt activo) o los prompts de los agentes.',
  MUCHAS_PENDIENTES:
    'Hay demasiadas propuestas sin revisar: revíselas en el panel antes de pedir más.',
  SIN_BASE: 'No hay una corrida completa del set dorado guardada: quite --sin-base.',
  SIN_EVIDENCIA: 'No hay fallas, votos negativos ni casos fallidos que mejorar en la ventana.',
  RESPUESTA_INVALIDA: 'El optimizador no respondió con el formato pedido.',
  PROMPT_CAMBIO: 'El prompt activo cambió mientras se preparaba la propuesta: repita.',
  SIN_PROPUESTA: 'El optimizador no propuso cambios.',
  CAMBIOS_RECHAZADOS: 'El cambio propuesto se rechazó en código.',
  NO_MEJORA: 'El candidato no mejoró el set dorado sin empeorar las reglas: se descartó.',
};

function informar(resultado: ResultadoOptimizador): void {
  if (resultado.estado !== 'PROPUESTA') {
    console.info(MENSAJES[resultado.estado]);
    if ('diagnostico' in resultado) console.info(`Diagnóstico: ${resultado.diagnostico}`);
    if (resultado.estado === 'CAMBIOS_RECHAZADOS') {
      const cambio = resultado.cambio === undefined ? '' : ` (cambio ${resultado.cambio + 1})`;
      console.info(`Motivo: ${resultado.rechazo}${cambio}.`);
    }
  }
  if (resultado.estado === 'NO_MEJORA' || resultado.estado === 'PROPUESTA') {
    const { base, candidato, deltaPuntaje, empeoraron, mejoraron } = resultado.metricas;
    console.info(
      `${resultado.agente}: ${base.puntaje} % → ${candidato.puntaje} % (${deltaPuntaje >= 0 ? '+' : ''}${deltaPuntaje}). ` +
        `Fallas críticas: ${base.criticas} → ${candidato.criticas}.`,
    );
    if (mejoraron.length > 0) console.info(`Mejoraron: ${mejoraron.join(', ')}.`);
    if (empeoraron.length > 0) console.info(`Empeoraron: ${empeoraron.join(', ')}.`);
  }
  if (resultado.estado === 'PROPUESTA') {
    console.info(`\n${resultado.diff}\n`);
    console.info(
      `Propuesta ${resultado.propuestaId} PENDIENTE (prompt ${resultado.promptVersionId}): ` +
        'apruébela o recházela en el panel.',
    );
  }
}

/** Un entero de la consola dentro de un rango, o `undefined` si no vino; `null` si está mal. */
function entero(
  valor: string | undefined,
  minimo: number,
  maximo: number,
): number | null | undefined {
  if (valor === undefined) return undefined;
  const numero = Number(valor);
  return Number.isSafeInteger(numero) && numero >= minimo && numero <= maximo ? numero : null;
}

async function main(argumentos: string[]): Promise<number> {
  let leidos;
  try {
    leidos = parseArgs({
      args: argumentos,
      options: {
        'ventana-dias': { type: 'string' },
        concurrencia: { type: 'string', default: '3' },
        'tope-tokens': { type: 'string' },
        'sin-base': { type: 'boolean', default: false },
        confirmar: { type: 'boolean', default: false },
      },
    });
  } catch {
    console.error(USO);
    return 2;
  }
  const { values } = leidos;
  const ventanaDias = entero(values['ventana-dias'], 1, 365);
  const concurrencia = entero(values.concurrencia, 1, 10);
  const topeTokens = entero(values['tope-tokens'], 1_000, 100_000_000);
  if (ventanaDias === null) {
    console.error('--ventana-dias va de 1 a 365.');
    return 2;
  }
  if (concurrencia === null || concurrencia === undefined) {
    console.error('--concurrencia va de 1 a 10.');
    return 2;
  }
  if (topeTokens === null) {
    console.error('--tope-tokens va de 1.000 a 100.000.000.');
    return 2;
  }
  if (process.env['NODE_ENV'] === 'production' && !values.confirmar) {
    console.error(
      'En producción el optimizador gasta del presupuesto de la IA (dos corridas del set dorado) ' +
        'y escribe en la BD. Repita con --confirmar.',
    );
    return 2;
  }

  const app = await NestFactory.createApplicationContext(OptimizadorCliModule.con(), {
    logger: ['error', 'warn'],
  });
  const servicio = app.get(OptimizadorService);
  const cortar = () => {
    console.error('\nCortando: se interrumpe lo que está en curso y se borra lo que creó…');
    servicio.cancelar();
  };
  process.once('SIGINT', cortar);
  process.once('SIGTERM', cortar);
  try {
    const resultado = await servicio.proponer({
      ...(ventanaDias === undefined ? {} : { ventanaDias }),
      concurrencia,
      ...(topeTokens === undefined ? {} : { topeTokens }),
      sinBase: values['sin-base'],
      alTerminarCaso: (corrida, r) =>
        console.info(`${corrida.padEnd(9)} ${r.aprobado ? 'OK   ' : 'FALLA'} ${r.id} ${r.titulo}`),
    });
    informar(resultado);
    return resultado.estado === 'PROPUESTA' ? 0 : 1;
  } catch (error) {
    if (error instanceof EvaluacionCancelada || servicio.cancelado()) {
      console.error('Optimizador cortado; no quedó ninguna propuesta.');
      return 130;
    }
    throw error;
  } finally {
    process.off('SIGINT', cortar);
    process.off('SIGTERM', cortar);
    await app.close();
  }
}

main(process.argv.slice(2)).then(
  (codigo) => process.exit(codigo),
  (error: unknown) => {
    // Un error de la BD o del entorno puede traer la URL o una clave: solo su tipo.
    new Logger('optimizar').error(
      `Error inesperado (${error instanceof Error ? error.name : 'desconocido'}).`,
    );
    process.exit(3);
  },
);
