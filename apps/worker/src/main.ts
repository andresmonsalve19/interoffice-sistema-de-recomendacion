import { PgBoss } from 'pg-boss';
import { leerEntorno } from './entorno.js';

/**
 * Worker de trabajos en segundo plano. En la fase 1 solo arranca pg-boss
 * (crea su esquema en PostgreSQL) y queda a la espera; las colas reales
 * (correo, importación Excel, evaluación) llegan en las fases 3, 5 y 7.
 */
const entorno = leerEntorno();
const boss = new PgBoss({
  connectionString: entorno.DATABASE_URL,
  // El esquema lo crea infra/postgres/init/02-roles.sh, propiedad del rol de aplicación,
  // que no tiene CREATE sobre la base (mínimo privilegio).
  schema: 'pgboss',
  createSchema: false,
});

boss.on('error', (error: Error) => {
  console.error('[worker] error de pg-boss:', error.message);
});

/** Solo el mensaje: el stack o la configuración podrían incluir la URL con credenciales. */
function mensaje(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

try {
  await boss.start();
  console.info('[worker] pg-boss iniciado; esperando trabajos.');
} catch (error) {
  console.error('[worker] no se pudo iniciar pg-boss:', mensaje(error));
  process.exit(1);
}

let deteniendo = false;
async function detener(senal: string): Promise<void> {
  if (deteniendo) return;
  deteniendo = true;
  console.info(`[worker] ${senal} recibida; deteniendo con gracia…`);
  try {
    await boss.stop({ graceful: true, timeout: 10_000 });
    process.exit(0);
  } catch (error) {
    console.error('[worker] error al detener pg-boss:', mensaje(error));
    process.exit(1);
  }
}

for (const senal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(senal, () => void detener(senal));
}
