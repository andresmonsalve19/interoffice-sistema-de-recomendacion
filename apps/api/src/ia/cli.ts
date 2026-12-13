import { parseArgs } from 'node:util';
import { crearClientePrisma } from '@interoffice/db';
import { z } from 'zod';
import { cargarPromptsIniciales } from './prompts-iniciales.js';

/**
 * La IA desde la consola (solo DATABASE_URL):
 *
 *   pnpm --filter @interoffice/api ia prompts-iniciales [--activar]
 *
 * En el VPS: `docker compose exec api node dist/ia/cli.js prompts-iniciales` (docs/05).
 * Crea la versión 1 del prompt de cada agente que no tenga ninguna (docs/04 §2, ADR-018). Sin
 * `--activar` quedan como borradores para activarlos desde el panel; con `--activar` quedan
 * activos de una vez (para el primer arranque). Los agentes con versiones no se tocan.
 */
const USO = `Uso:
  ia prompts-iniciales [--activar]`;

async function main(argumentos: string[]): Promise<number> {
  let leidos;
  try {
    leidos = parseArgs({
      args: argumentos,
      allowPositionals: true,
      options: { activar: { type: 'boolean', default: false } },
    });
  } catch {
    console.error(USO);
    return 2;
  }
  const { positionals, values } = leidos;
  if (positionals.length !== 1 || positionals[0] !== 'prompts-iniciales') {
    console.error(USO);
    return 2;
  }
  const url = z.url({ protocol: /^postgres(ql)?$/ }).safeParse(process.env['DATABASE_URL']);
  if (!url.success) {
    console.error('Falta DATABASE_URL o no es de PostgreSQL.');
    return 2;
  }
  const prisma = crearClientePrisma(url.data, { maxConexiones: 1 });
  try {
    const resultados = await cargarPromptsIniciales(prisma, { activar: values.activar });
    for (const r of resultados) {
      console.info(
        r.accion === 'omitido'
          ? `${r.agente}: ya tiene versiones; no se tocó.`
          : `${r.agente}: versión ${r.version} ${r.accion === 'activado' ? 'activa' : 'creada como borrador'}.`,
      );
    }
    return 0;
  } finally {
    await prisma.$disconnect();
  }
}

main(process.argv.slice(2)).then(
  (codigo) => process.exit(codigo),
  (error: unknown) => {
    // Un error de la BD puede traer la URL: solo su tipo.
    console.error(
      `[ia] Error inesperado (${error instanceof Error ? error.name : 'desconocido'}).`,
    );
    process.exit(1);
  },
);
