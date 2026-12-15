import { parseArgs } from 'node:util';
import { crearClientePrisma } from '@interoffice/db';
import { z } from 'zod';
import { esModeloValido } from '@interoffice/ai';
import { CLAVE_API, proveedor } from './esquemas.js';
import { PreparacionRechazada, prepararEvaluacion } from './preparar-evaluacion.js';
import { cargarPromptsIniciales } from './prompts-iniciales.js';
import { variablesConSecretos } from '../entorno.js';

/**
 * La IA desde la consola (solo DATABASE_URL):
 *
 *   pnpm --filter @interoffice/api ia prompts-iniciales [--activar]
 *
 * En el VPS: `docker compose exec api node dist/ia/cli.js prompts-iniciales` (docs/05).
 * Crea la versión 1 del prompt de cada agente que no tenga ninguna (docs/04 §2, ADR-018). Sin
 * `--activar` quedan como borradores para activarlos desde el panel; con `--activar` quedan
 * activos de una vez (para el primer arranque). Los agentes con versiones no se tocan.
 *
 *   pnpm --filter @interoffice/api ia preparar-evaluacion --proveedor <P> --modelo <id>
 *     --max-tokens <n> [--temperatura <t>]
 *
 * Solo para la BD desechable del flujo `evaluaciones.yml` (tarea 7.2, ADR-026): guarda cifrada
 * la clave de `IA_CLAVE_EVALUACION` y ata el modelo a los agentes del chat. Con otro proveedor
 * que OpenAI, `IA_CLAVE_EMBEDDINGS` (opcional) guarda también la de OpenAI para los embeddings
 * de las búsquedas. Solo corre con `NODE_ENV=test` y `EVALUACION_BD_DESECHABLE=si` (los pone
 * el flujo), y se niega en una BD con cuentas de admin o clientes reales. Necesita MASTER_KEY.
 * `--max-tokens` va hasta 16.000: es el tope de cada respuesta y, con él, del gasto.
 */
const USO = `Uso:
  ia prompts-iniciales [--activar]
  ia preparar-evaluacion --proveedor <OPENAI|ANTHROPIC|GOOGLE> --modelo <id> --max-tokens <n>
    [--temperatura <0 a 2>]   (clave en IA_CLAVE_EVALUACION; solo en la BD desechable,
    con NODE_ENV=test y EVALUACION_BD_DESECHABLE=si)
    (opcional IA_CLAVE_EMBEDDINGS: clave de OpenAI para los embeddings de las búsquedas)`;

const esquemaPreparacion = z
  .object({
    proveedor,
    modelo: z.string().max(100),
    maxTokens: z.coerce.number().int().min(1).max(16_000),
    // Vacía (un input del flujo borrado) no es 0: se rechaza.
    temperatura: z.preprocess(
      (valor) => (typeof valor === 'string' && valor.trim() === '' ? undefined : valor),
      z.coerce.number().min(0).max(2),
    ),
    clave: z.string().regex(CLAVE_API),
    // Un secreto de GitHub que no existe llega como texto vacío: cuenta como ausente.
    claveEmbeddings: z.preprocess(
      (valor) => (valor === '' ? undefined : valor),
      z.string().regex(CLAVE_API).optional(),
    ),
    claveMaestra: z
      .string()
      .regex(/^[A-Za-z0-9+/]{43}=$/)
      .transform((texto) => Buffer.from(texto, 'base64')),
    versionClaveMaestra: z.coerce.number().int().min(1).max(32767),
  })
  .refine((d) => esModeloValido(d.proveedor, d.modelo), { path: ['modelo'] });

async function main(argumentos: string[]): Promise<number> {
  let leidos;
  try {
    leidos = parseArgs({
      args: argumentos,
      allowPositionals: true,
      options: {
        activar: { type: 'boolean', default: false },
        proveedor: { type: 'string' },
        modelo: { type: 'string' },
        'max-tokens': { type: 'string' },
        temperatura: { type: 'string', default: '0.3' },
      },
    });
  } catch {
    console.error(USO);
    return 2;
  }
  const { positionals, values } = leidos;
  const comando = positionals[0];
  if (
    positionals.length !== 1 ||
    (comando !== 'prompts-iniciales' && comando !== 'preparar-evaluacion')
  ) {
    console.error(USO);
    return 2;
  }
  // Afirmativa: no basta con que falte `production`; el flujo declara que la BD es desechable.
  if (
    comando === 'preparar-evaluacion' &&
    (process.env['NODE_ENV'] !== 'test' || process.env['EVALUACION_BD_DESECHABLE'] !== 'si')
  ) {
    console.error(
      'preparar-evaluacion corre solo con NODE_ENV=test y EVALUACION_BD_DESECHABLE=si ' +
        '(la BD desechable del flujo evaluaciones.yml).',
    );
    return 2;
  }
  if (
    comando === 'prompts-iniciales' &&
    (values.proveedor || values.modelo || values['max-tokens'])
  ) {
    console.error(USO);
    return 2;
  }
  if (comando === 'preparar-evaluacion' && values.activar) {
    console.error(USO);
    return 2;
  }
  let variables: NodeJS.ProcessEnv;
  try {
    // DATABASE_URL y MASTER_KEY pueden venir en archivos (secretos de Docker, docs/03 §8 P4).
    variables = variablesConSecretos();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'No se pudieron leer los secretos.');
    return 2;
  }
  const url = z.url({ protocol: /^postgres(ql)?$/ }).safeParse(variables['DATABASE_URL']);
  if (!url.success) {
    console.error('Falta DATABASE_URL o no es de PostgreSQL.');
    return 2;
  }
  if (comando === 'preparar-evaluacion') {
    const datos = esquemaPreparacion.safeParse({
      proveedor: values.proveedor,
      modelo: values.modelo,
      maxTokens: values['max-tokens'],
      temperatura: values.temperatura,
      clave: process.env['IA_CLAVE_EVALUACION'],
      claveEmbeddings: process.env['IA_CLAVE_EMBEDDINGS'],
      claveMaestra: variables['MASTER_KEY'],
      versionClaveMaestra: variables['MASTER_KEY_VERSION'] ?? '1',
    });
    if (!datos.success) {
      // Solo los nombres de los campos: el valor podría ser la clave.
      const campos = [...new Set(datos.error.issues.map((i) => String(i.path[0])))];
      console.error(`Datos inválidos o ausentes: ${campos.join(', ')}.\n${USO}`);
      return 2;
    }
    const prisma = crearClientePrisma(url.data, { maxConexiones: 1 });
    try {
      const { agentes, embeddings } = await prepararEvaluacion(prisma, datos.data);
      console.info(
        `Listo: ${agentes.join(', ')} con ${datos.data.proveedor} ${datos.data.modelo}.`,
      );
      if (!embeddings) {
        console.info('Sin clave de OpenAI: el asesor buscará solo por palabras.');
      }
      return 0;
    } catch (error) {
      if (error instanceof PreparacionRechazada) {
        console.error(error.message);
        return 2;
      }
      throw error;
    } finally {
      datos.data.claveMaestra.fill(0);
      await prisma.$disconnect();
    }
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
