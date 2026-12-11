import { crearClientePrisma } from '@interoffice/db';
import { PgBoss } from 'pg-boss';
import { leerEntornoImportaciones } from './entorno.js';
import { iniciarColas } from './importaciones/colas.js';

/**
 * Proceso de la importación masiva (tarea 3.5, ADR-009). Va aparte de los correos y los OTP: un
 * Excel hostil que agote la memoria solo tumba este proceso (docs/03 §9). En producción corre en
 * su propio contenedor, con límite de memoria, sin red de salida y con el disco de solo lectura
 * salvo la carpeta de los archivos subidos.
 */
const entorno = leerEntornoImportaciones();
const bd = crearClientePrisma(entorno.DATABASE_URL, { maxConexiones: 3 });
const boss = new PgBoss({
  connectionString: entorno.DATABASE_URL,
  schema: 'pgboss',
  createSchema: false,
  max: 3,
});

/** Solo el mensaje: el stack o la configuración podrían incluir la URL con credenciales. */
function mensaje(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

boss.on('error', (error: Error) => {
  console.error('[importaciones] error de pg-boss:', error.message);
});

try {
  await boss.start();
  await iniciarColas(boss, bd, {
    dir: entorno.IMPORTACIONES_DIR,
    log: (texto) => console.warn(texto),
  });
  console.info('[importaciones] listo; esperando archivos.');
} catch (error) {
  console.error('[importaciones] no se pudo iniciar:', mensaje(error));
  process.exit(1);
}

let deteniendo = false;
async function detener(senal: string): Promise<void> {
  if (deteniendo) return;
  deteniendo = true;
  console.info(`[importaciones] ${senal} recibida; deteniendo con gracia…`);
  try {
    // Una aplicación en curso termina (o su transacción se deshace) antes de salir.
    await boss.stop({ graceful: true, timeout: 60_000 });
    await bd.$disconnect();
    process.exit(0);
  } catch (error) {
    console.error('[importaciones] error al detener:', mensaje(error));
    process.exit(1);
  }
}

for (const senal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(senal, () => void detener(senal));
}
