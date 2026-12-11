import { z } from 'zod';

/** 32 bytes en base64 (`openssl rand -base64 32`): la clave de AES-256-GCM. */
const claveMaestra = z
  .string()
  .regex(/^[A-Za-z0-9+/]{43}=$/)
  .transform((texto) => Buffer.from(texto, 'base64'));

/** Variables de entorno de la API, validadas al arrancar (falla rápido si falta algo). */
const esquemaEntorno = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PUERTO: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    /** Cifra los secretos TOTP del admin y, desde la fase 5, las claves de IA (docs/03 §2). */
    MASTER_KEY: claveMaestra,
    /** Versión de MASTER_KEY: se guarda junto a cada dato cifrado para poder rotarla. */
    MASTER_KEY_VERSION: z.coerce.number().int().min(1).max(32767).default(1),
  })
  .refine(
    // La de las pruebas es de ceros: si se copia a producción, el cifrado no protege nada.
    (entorno) => entorno.NODE_ENV !== 'production' || new Set(entorno.MASTER_KEY).size >= 16,
    { path: ['MASTER_KEY'], message: 'Clave maestra débil' },
  );

export type Entorno = z.infer<typeof esquemaEntorno>;

export function leerEntorno(variables: NodeJS.ProcessEnv = process.env): Entorno {
  const resultado = esquemaEntorno.safeParse(variables);
  if (!resultado.success) {
    // Solo nombres de variables: nunca se imprimen valores (pueden ser secretos).
    const campos = resultado.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Variables de entorno inválidas o faltantes: ${campos}`);
  }
  return resultado.data;
}
