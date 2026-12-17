import { AjustesModule } from '../ajustes/ajustes.module.js';
import 'reflect-metadata';
import { parseArgs } from 'node:util';
import { type DynamicModule, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfiguracionModule } from '../app.module.js';
import { leerEntorno } from '../entorno.js';
import { IaModule } from '../ia/ia.module.js';
import { EvaluadorModule } from './evaluador.module.js';
import { EvaluadorService } from './evaluador.service.js';

/**
 * Una pasada del evaluador asíncrono desde la consola (tarea 7.1, ADR-025):
 *
 *   pnpm --filter @interoffice/api calificar [--confirmar]
 *
 * En el VPS: `docker compose exec api node dist/evaluador/cli.js --confirmar` (docs/05).
 * Califica un lote de conversaciones terminadas como lo hace la API con `EVALUADOR_ACTIVO=si`, y
 * gasta como ella (queda en el tablero de gasto). En producción pide `--confirmar`. Sale con 0
 * si corrió, 1 si no pudo empezar (IA detenida o sin configurar), 2 si el uso está mal y 3 si
 * algo falló.
 */
const USO = `Uso:
  calificar [--confirmar]`;

@Module({})
class EvaluadorCliModule {
  static con(): DynamicModule {
    // Sin el intervalo: solo la pasada que se pidió.
    const entorno = { ...leerEntorno(), EVALUADOR_ACTIVO: 'no' as const };
    return {
      module: EvaluadorCliModule,
      imports: [
        ConfiguracionModule.con(entorno),
        IaModule.con(),
        EvaluadorModule.con(),
        AjustesModule,
      ],
    };
  }
}

async function main(argumentos: string[]): Promise<number> {
  let leidos;
  try {
    leidos = parseArgs({
      args: argumentos,
      options: { confirmar: { type: 'boolean', default: false } },
    });
  } catch {
    console.error(USO);
    return 2;
  }
  if (process.env['NODE_ENV'] === 'production' && !leidos.values.confirmar) {
    console.error(
      'En producción la calificación gasta del presupuesto de la IA. Repita con --confirmar.',
    );
    return 2;
  }
  const app = await NestFactory.createApplicationContext(EvaluadorCliModule.con(), {
    logger: ['error', 'warn'],
  });
  try {
    const resultado = await app.get(EvaluadorService).pasada();
    if (resultado.omitida) {
      console.error(`No se calificó nada: ${resultado.omitida}.`);
      return 1;
    }
    const cuenta = new Map<string, number>();
    for (const c of resultado.conversaciones) {
      cuenta.set(c.resultado, (cuenta.get(c.resultado) ?? 0) + 1);
    }
    console.info(
      resultado.conversaciones.length === 0
        ? 'No había conversaciones por calificar.'
        : [...cuenta].map(([resultado, n]) => `${resultado}: ${n}`).join(', '),
    );
    return 0;
  } finally {
    await app.close();
  }
}

main(process.argv.slice(2)).then(
  (codigo) => process.exit(codigo),
  (error: unknown) => {
    // Un error de la BD o del entorno puede traer la URL o una clave: solo su tipo.
    new Logger('calificar').error(
      `Error inesperado (${error instanceof Error ? error.name : 'desconocido'}).`,
    );
    process.exit(3);
  },
);
