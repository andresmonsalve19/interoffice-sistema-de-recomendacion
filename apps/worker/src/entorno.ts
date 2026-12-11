import { z } from 'zod';

const esquemaEntorno = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
});

export type Entorno = z.infer<typeof esquemaEntorno>;

/**
 * El comando de embeddings (tarea 2.6) necesita además la clave de OpenAI. Solo en el entorno del
 * worker; desde la fase 5 la clave vive cifrada en la BD y se elige desde el admin (docs/04).
 */
const esquemaEntornoEmbeddings = esquemaEntorno.extend({
  OPENAI_API_KEY: z.string().trim().min(1),
});

export type EntornoEmbeddings = z.infer<typeof esquemaEntornoEmbeddings>;

export function leerEntorno(variables: NodeJS.ProcessEnv = process.env): Entorno {
  return validar(esquemaEntorno, variables);
}

export function leerEntornoEmbeddings(
  variables: NodeJS.ProcessEnv = process.env,
): EntornoEmbeddings {
  return validar(esquemaEntornoEmbeddings, variables);
}

function validar<T extends z.ZodType>(esquema: T, variables: NodeJS.ProcessEnv): z.infer<T> {
  const resultado = esquema.safeParse(variables);
  if (!resultado.success) {
    // Solo nombres de variables: nunca se imprimen valores (pueden ser secretos).
    const campos = resultado.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Variables de entorno inválidas o faltantes: ${campos}`);
  }
  return resultado.data;
}
