import 'reflect-metadata';
import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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
import { esquemaReporte, type Reporte, reporteMarkdown } from './reporte.js';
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
 *
 * Con `--reporte <carpeta>` escribe `reporte.json` y `reporte.md` (tarea 7.2, ADR-026): el
 * markdown compara con `--base <reporte.json>` o, sin ella, con la corrida anterior de la misma
 * versión del set guardada en la BD. En GitHub Actions el markdown va también al resumen.
 * `--tope-tokens <n>` deja de empezar casos al pasar n tokens (la corrida queda parcial).
 */
const USO = `Uso:
  evaluar [--casos D01,D02] [--concurrencia 3] [--sin-guardar] [--detalle] [--confirmar]
          [--reporte <carpeta>] [--base <reporte.json>] [--tope-tokens <n>]`;

/** Lo más que pesa un reporte: 62 casos ocupan unos 30 KB. */
const PESO_MAXIMO_BASE = 2_000_000;

/** Un reporte anterior (artefacto de otra corrida): se valida, no se confía en él. */
async function leerBase(ruta: string): Promise<Reporte | string> {
  let texto: string;
  try {
    // El tamaño antes de leer: un artefacto enorme no se carga en memoria.
    const info = await stat(ruta);
    if (!info.isFile()) return `La base ${ruta} no es un archivo.`;
    if (info.size > PESO_MAXIMO_BASE) return 'La base pesa demasiado para ser un reporte.';
    texto = await readFile(ruta, 'utf8');
  } catch {
    return `No se pudo leer la base ${ruta}.`;
  }
  try {
    const leido = esquemaReporte.safeParse(JSON.parse(texto));
    return leido.success ? leido.data : 'La base no es un reporte del set dorado.';
  } catch {
    return 'La base no es JSON.';
  }
}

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
        reporte: { type: 'string' },
        base: { type: 'string' },
        'tope-tokens': { type: 'string' },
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
  const topeTokens =
    values['tope-tokens'] === undefined ? undefined : Number(values['tope-tokens']);
  if (
    topeTokens !== undefined &&
    (!Number.isSafeInteger(topeTokens) || topeTokens < 1_000 || topeTokens > 100_000_000)
  ) {
    console.error('--tope-tokens va de 1.000 a 100.000.000.');
    return 2;
  }
  if (process.env['NODE_ENV'] === 'production' && !values.confirmar) {
    console.error(
      'En producción la evaluación gasta del presupuesto de la IA y escribe en la BD. ' +
        'Repita con --confirmar.',
    );
    return 2;
  }
  if (values.base && !values.reporte) {
    console.error('--base se usa con --reporte.');
    return 2;
  }
  let base: Reporte | undefined;
  if (values.base) {
    const leida = await leerBase(values.base);
    if (typeof leida === 'string') {
      console.error(leida);
      return 2;
    }
    base = leida;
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
      ...(topeTokens === undefined ? {} : { topeTokens }),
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
    if (!resultado.reporte.completa && topeTokens !== undefined && !casos) {
      console.warn(`Se alcanzó el tope de ${topeTokens} tokens: la corrida quedó parcial.`);
    }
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
    if (values.reporte) {
      base ??= (await servicio.ultimoReporte(resultado.evalRunId)) ?? undefined;
      const markdown = reporteMarkdown(resultado.reporte, base);
      await mkdir(values.reporte, { recursive: true });
      await writeFile(
        join(values.reporte, 'reporte.json'),
        `${JSON.stringify(resultado.reporte, null, 2)}\n`,
      );
      await writeFile(join(values.reporte, 'reporte.md'), markdown);
      const resumen = process.env['GITHUB_STEP_SUMMARY'];
      if (resumen) await appendFile(resumen, markdown);
      console.info(
        `Reporte en ${values.reporte}${base ? `, comparado con la corrida del ${base.fecha.slice(0, 10)}` : ', sin base para comparar'}.`,
      );
    }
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
