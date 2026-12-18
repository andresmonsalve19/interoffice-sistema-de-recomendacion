import { crearClientePrisma } from '@interoffice/db';
import {
  cerrarErroresRemotos,
  iniciarErroresRemotos,
  reportarError,
} from '@interoffice/shared/errores-remotos';
import { PgBoss } from 'pg-boss';
import { lectoresDeCostos } from './costos/configurar.js';
import { iniciarCostosProveedores } from './costos/costos-proveedores.js';
import { leerEntornoCostos } from './entorno.js';

/**
 * Proceso del gasto real de la IA (ADR-046). Va en su propio contenedor (`worker-costos`): es el
 * único que ve las claves de administrador de OpenAI y Anthropic y la cuenta de servicio de
 * Google, y solo carga lo de los costos (sin correo ni PDF), así una falla en otra parte del
 * worker no las alcanza. Una clave mal puesta solo apaga ese proveedor.
 */
const entorno = leerEntornoCostos();
iniciarErroresRemotos({
  dsn: entorno.SENTRY_DSN,
  servicio: 'worker',
  entorno: entorno.NODE_ENV,
  version: entorno.VERSION_APP,
});
const bd = crearClientePrisma(entorno.DATABASE_URL, { maxConexiones: 2 });
const boss = new PgBoss({
  connectionString: entorno.DATABASE_URL,
  schema: 'pgboss',
  createSchema: false,
  max: 2,
});

/** Solo el tipo y el código: el mensaje puede traer la URL de la BD o parte de una respuesta. */
function mensaje(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const codigo = (error as { code?: unknown }).code;
  return typeof codigo === 'string' ? `${error.name} ${codigo}` : error.name;
}

boss.on('error', (error: Error) => {
  console.error('[costos] error de pg-boss:', mensaje(error));
  reportarError(error, { origen: 'pg-boss-costos' });
});

async function cerrar(senal: string) {
  console.info(`[costos] ${senal}: cerrando.`);
  await boss.stop({ graceful: true, timeout: 10_000 }).catch(() => undefined);
  await bd.$disconnect().catch(() => undefined);
  await cerrarErroresRemotos();
  process.exit(0);
}
process.on('SIGTERM', () => void cerrar('SIGTERM'));
process.on('SIGINT', () => void cerrar('SIGINT'));

try {
  for (const nombre of entorno.COSTOS_MALAS) {
    console.warn(`[costos] ${nombre} no tiene el formato esperado: ese proveedor no se lee.`);
  }
  const lectores = lectoresDeCostos(entorno, (texto) => console.warn(texto));
  await boss.start();
  const activo = await iniciarCostosProveedores(boss, bd, lectores, (texto) => console.info(texto));
  // Sin ningún proveedor queda quieto (no termina: el contenedor se reiniciaría sin parar).
  if (!activo) setInterval(() => undefined, 2 ** 30);
} catch (error) {
  console.error('[costos] no se pudo iniciar:', mensaje(error));
  reportarError(error, { origen: 'arranque-costos' });
  await cerrarErroresRemotos();
  process.exit(1);
}
