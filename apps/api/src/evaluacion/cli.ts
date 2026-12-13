import 'reflect-metadata';
import { parseArgs } from 'node:util';
import { type DynamicModule, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AsesorModule } from '../asesor/asesor.module.js';
import { ConfiguracionModule } from '../app.module.js';
import { leerEntorno } from '../entorno.js';
import { IaModule } from '../ia/ia.module.js';
import { EvaluacionModule } from './evaluacion.module.js';
import {
  EvaluacionCancelada,
  EvaluacionService,
  type ResultadoCaso,
} from './evaluacion.service.js';
import { PUNTAJE_MINIMO } from './set-dorado.js';

/**
 * El set dorado desde la consola (tarea 5.3, ADR-018):
 *
 *   pnpm --filter @interoffice/api evaluar [--casos D01,D07] [--concurrencia 3] [--sin-guardar]
 *
 * En el VPS: `docker compose exec api node dist/evaluacion/cli.js` (docs/05).
 * Usa los modelos, las claves y los prompts activos de la BD, como el chat del cliente, y gasta
 * como él (queda en el tablero de gasto). En producción pide `--confirmar`. Ctrl+C corta los
 * casos en curso y borra lo que crearon. Sale con 0 si el puntaje llega al mínimo, 1 si no,
 * 2 si el uso está mal, 3 si algo falló y 130 si se cortó.
 */
const USO = `Uso:
  evaluar [--casos D01,D02] [--concurrencia 3] [--sin-guardar] [--detalle] [--confirmar]`;

@Module({})
class EvaluacionCliModule {
  static con(): DynamicModule {
    const entorno = leerEntorno();
    return {
      module: EvaluacionCliModule,
      // Sin el resto de la app: ni pg-boss, ni rutas, ni correo.
      imports: [ConfiguracionModule.con(entorno), IaModule.con(), AsesorModule, EvaluacionModule],
    };
  }
}

function linea(r: ResultadoCaso): string {
  const estado = r.aprobado ? 'OK   ' : 'FALLA';
  const detalle = r.aprobado ? '' : `  [${r.fallas.join(', ')}]`;
  return `${estado} ${r.id} ${r.titulo}${detalle}`;
}

async function main(argumentos: string[]): Promise<number> {
  let leidos;
  try {
    leidos = parseArgs({
      args: argumentos,
      options: {
        casos: { type: 'string' },
        concurrencia: { type: 'string', default: '3' },
        'sin-guardar': { type: 'boolean', default: false },
        detalle: { type: 'boolean', default: false },
        confirmar: { type: 'boolean', default: false },
      },
    });
  } catch {
    console.error(USO);
    return 2;
  }
  const { values } = leidos;
  const concurrencia = Number(values.concurrencia);
  if (!Number.isInteger(concurrencia) || concurrencia < 1 || concurrencia > 10) {
    console.error('--concurrencia va de 1 a 10.');
    return 2;
  }
  if (process.env['NODE_ENV'] === 'production' && !values.confirmar) {
    console.error(
      'En producción la evaluación gasta del presupuesto de la IA y escribe en la BD. ' +
        'Repita con --confirmar.',
    );
    return 2;
  }
  const casos = values.casos
    ?.split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);

  const app = await NestFactory.createApplicationContext(EvaluacionCliModule.con(), {
    logger: ['error', 'warn'],
  });
  const servicio = app.get(EvaluacionService);
  const cortar = () => {
    console.error('\nCortando: se interrumpen los casos en curso y se borra lo que crearon…');
    servicio.cancelar();
  };
  process.once('SIGINT', cortar);
  process.once('SIGTERM', cortar);
  try {
    const resultado = await servicio.evaluar({
      ...(casos ? { casos } : {}),
      concurrencia,
      sinGuardar: values['sin-guardar'],
      alTerminarCaso: (r) => {
        console.info(linea(r));
        if (values.detalle) {
          for (const t of r.turnos) {
            console.info(`  > ${t.cliente}\n  < ${t.asesor.replaceAll('\n', '\n    ')}`);
            for (const h of t.herramientas) console.info(`    · ${h}`);
          }
          console.info(
            `    carrito: ${r.carrito.map((l) => `${l.cantidad}× ${l.referencia}`).join('; ') || '(vacío)'}`,
          );
        }
      },
    });
    const aprobados = resultado.casos.filter((c) => c.aprobado).length;
    const tokens = resultado.casos.reduce((s, c) => s + c.tokensEntrada + c.tokensSalida, 0);
    console.info(
      `\nPuntaje: ${resultado.puntaje} % (${aprobados}/${resultado.casos.length}; mínimo ${PUNTAJE_MINIMO} %). Tokens: ${tokens}.`,
    );
    console.info(
      resultado.evalRunId
        ? `Guardado en EvalRun ${resultado.evalRunId}.`
        : 'No se guardó el resultado.',
    );
    return resultado.aprobado ? 0 : 1;
  } catch (error) {
    if (error instanceof EvaluacionCancelada) {
      console.error('Evaluación cortada; no se guardó el resultado.');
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
    new Logger('evaluar').error(
      `Error inesperado (${error instanceof Error ? error.name : 'desconocido'}).`,
    );
    process.exit(3);
  },
);
