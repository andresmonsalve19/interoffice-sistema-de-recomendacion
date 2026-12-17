import { AjustesModule } from '../ajustes/ajustes.module.js';
import 'reflect-metadata';
import { parseArgs } from 'node:util';
import { type DynamicModule, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ErrorDeIA } from '@interoffice/ai';
import { AsesorModule } from '../asesor/asesor.module.js';
import { ConfiguracionModule } from '../app.module.js';
import { type Entorno, leerEntorno } from '../entorno.js';
import { EvaluacionCancelada } from '../evaluacion/evaluacion.service.js';
import { IaModule } from '../ia/ia.module.js';
import { entero, hostDeLaBd, pideConfirmacion } from './consola.js';
import { OptimizadorModule } from './optimizador.module.js';
import {
  OptimizadorService,
  type ResultadoOptimizador,
  TOPE_TOKENS_DEFECTO,
  TOPE_TOKENS_MAXIMO,
} from './optimizador.service.js';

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
 * completa guardada si tiene la configuración de hoy. Gasta como dos evaluaciones más la llamada
 * al optimizador, con `--tope-tokens` por corrida (por defecto TOPE_TOKENS_DEFECTO, como máximo
 * TOPE_TOKENS_MAXIMO). Con una BD con admins o clientes reales, con una BD
 * que no es local, o en producción, pide `--confirmar`. Nada se publica: la propuesta queda
 * PENDIENTE para el panel (7.4); un candidato que no mejora queda DESCARTADO.
 *
 * Sale con 0 si dejó una propuesta, 1 si no hubo (sin evidencia, sin mejora, rechazada…),
 * 2 si el uso está mal, 3 si algo falló y 130 si se cortó.
 */
const USO = `Uso:
  optimizar [--ventana-dias 30] [--concurrencia 3] [--tope-tokens <n>] [--sin-base] [--confirmar]`;

@Module({})
class OptimizadorCliModule {
  static con(entorno: Entorno): DynamicModule {
    return {
      module: OptimizadorCliModule,
      // Sin el resto de la app: ni pg-boss, ni rutas, ni correo.
      imports: [
        ConfiguracionModule.con(entorno),
        IaModule.con(),
        AsesorModule,
        OptimizadorModule,
        AjustesModule,
      ],
    };
  }
}

const MENSAJES: Record<Exclude<ResultadoOptimizador['estado'], 'PROPUESTA'>, string> = {
  DETENIDA: 'La IA está detenida por el tope de gasto del mes.',
  SIN_CUPO:
    'El gasto del mes está al tope o pasó su 80 %: el optimizador no corre (o se detuvo) para ' +
    'dejarle el presupuesto al chat.',
  SIN_CONFIGURACION:
    'Falta configurar el agente OPTIMIZADOR (modelo y prompt activo) o los prompts de los agentes.',
  MUCHAS_PENDIENTES:
    'Hay demasiadas propuestas sin revisar: revíselas en el panel antes de pedir más.',
  SIN_BASE:
    'No hay una corrida completa del set dorado guardada con los modelos y prompts de hoy: ' +
    'quite --sin-base.',
  BASE_PARCIAL:
    'La corrida base no terminó entera (tope de tokens o casos con error): no se probó el ' +
    'candidato. Suba --tope-tokens o repita.',
  SIN_EVIDENCIA: 'No hay fallas, votos negativos ni casos fallidos que mejorar en la ventana.',
  RESPUESTA_INVALIDA: 'El optimizador no respondió con el formato pedido.',
  PROMPT_CAMBIO:
    'Un prompt o un modelo de los agentes cambió mientras se preparaba la propuesta: repita.',
  SIN_PROPUESTA: 'El optimizador no propuso cambios.',
  CAMBIOS_RECHAZADOS: 'El cambio propuesto se rechazó en código.',
  NO_MEJORA:
    'El candidato no mejoró el set dorado lo suficiente sin empeorar las reglas: quedó DESCARTADO.',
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
        `Fallas críticas: ${base.criticas} → ${candidato.criticas}. ` +
        `Casos con error: ${base.errores} y ${candidato.errores}.`,
    );
    if (!resultado.metricas.mismaConfiguracion) {
      console.info('Las corridas no tuvieron los mismos modelos o prompts: no se comparan.');
    }
    if (resultado.metricas.criticasNuevas.length > 0) {
      console.info(`Fallas críticas nuevas en: ${resultado.metricas.criticasNuevas.join(', ')}.`);
    }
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

async function main(argumentos: string[]): Promise<number> {
  const entorno = leerEntorno();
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
  const topeTokens = entero(values['tope-tokens'], 1_000, TOPE_TOKENS_MAXIMO);
  if (ventanaDias === null) {
    console.error('--ventana-dias va de 1 a 365.');
    return 2;
  }
  if (concurrencia === null || concurrencia === undefined) {
    console.error('--concurrencia va de 1 a 10.');
    return 2;
  }
  if (topeTokens === null) {
    console.error(`--tope-tokens va de 1.000 a ${TOPE_TOKENS_MAXIMO.toLocaleString('es-CO')}.`);
    return 2;
  }
  const bd = hostDeLaBd(entorno.DATABASE_URL);
  if (!values.confirmar && pideConfirmacion(entorno.NODE_ENV, entorno.DATABASE_URL)) {
    console.error(
      `BD: ${bd.host}. Fuera de una BD local el optimizador gasta del presupuesto de la IA ` +
        '(dos corridas del set dorado) y escribe en la BD. Repita con --confirmar.',
    );
    return 2;
  }

  const app = await NestFactory.createApplicationContext(OptimizadorCliModule.con(entorno), {
    logger: ['error', 'warn'],
  });
  const servicio = app.get(OptimizadorService);
  // Un túnel SSH también se ve como localhost: una BD con admins o clientes reales pide lo mismo.
  if (!values.confirmar && (await servicio.bdConDatosReales())) {
    console.error(
      `BD: ${bd.host}. La BD tiene cuentas de admin o clientes reales: el optimizador gasta del ` +
        'presupuesto de la IA y escribe en ella. Repita con --confirmar.',
    );
    await app.close();
    return 2;
  }
  const estimado = await servicio.estimarTokens(values['sin-base']);
  console.info(
    `BD: ${bd.host}. Tope por corrida: ${(topeTokens ?? TOPE_TOKENS_DEFECTO).toLocaleString('es-CO')} tokens. ` +
      (estimado === null
        ? 'Sin corrida completa guardada para estimar el gasto.'
        : `Gasto estimado: unos ${estimado.toLocaleString('es-CO')} tokens.`),
  );
  const cortar = () => {
    console.error(
      '\nCortando: se interrumpe lo que está en curso y el candidato queda DESCARTADO…',
    );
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
      console.error('Optimizador cortado; no quedó ninguna propuesta (el candidato, DESCARTADO).');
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
    // Un error de la BD o del entorno puede traer la URL o una clave: solo su tipo (y el código,
    // si es de la IA: sin_clave, tope, tiempo…).
    const tipo =
      error instanceof ErrorDeIA
        ? `${error.name}: ${error.codigo}`
        : error instanceof Error
          ? error.name
          : 'desconocido';
    new Logger('optimizar').error(`Error inesperado (${tipo}).`);
    process.exit(3);
  },
);
