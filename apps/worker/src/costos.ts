import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { crearClientePrisma } from '@interoffice/db';
import {
  cerrarErroresRemotos,
  iniciarErroresRemotos,
  reportarError,
} from '@interoffice/shared/errores-remotos';
import { abrirSobre } from '@interoffice/shared/sobre-costos';
import { armadorDeLectores } from './costos/configurar.js';
import { vueltaDeCostos } from './costos/costos-proveedores.js';
import { leerEntornoCostos } from './entorno.js';

/**
 * Proceso del gasto real de la IA (ADR-046, ADR-047), en su propio contenedor (`worker-costos`):
 * - entra a la BD con un rol que solo ve las tablas del gasto real;
 * - es el único con la llave privada que abre las credenciales que pegó el admin en el panel;
 * - sale a internet solo por el filtro `salida-costos`, hacia los dominios de los proveedores;
 * - solo carga lo de los costos (sin correo, PDF ni colas).
 * Cada minuto mira si a algún proveedor le toca (cada 6 horas o «Leer ahora» del panel).
 */
const entorno = leerEntornoCostos();
iniciarErroresRemotos({
  dsn: entorno.SENTRY_DSN,
  servicio: 'worker',
  entorno: entorno.NODE_ENV,
  version: entorno.VERSION_APP,
});
const VUELTA_MS = 60_000;

function llavePrivada(): string | null {
  const ruta = entorno.COSTOS_LLAVE_PRIVADA_FILE;
  if (!ruta || !isAbsolute(ruta)) return null;
  try {
    const pem = readFileSync(ruta, 'utf8');
    return pem.length < 20_000 && pem.includes('PRIVATE KEY') ? pem : null;
  } catch {
    return null;
  }
}

/** Solo el tipo y el código: el mensaje puede traer la URL de la BD o parte de una respuesta. */
function mensaje(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const codigo = (error as { code?: unknown }).code;
  return typeof codigo === 'string' ? `${error.name} ${codigo}` : error.name;
}

const privada = llavePrivada();
const bd = crearClientePrisma(entorno.DATABASE_URL, { maxConexiones: 2 });
const armar = armadorDeLectores();
let ocupado = false;

async function vuelta() {
  if (ocupado || !privada) return;
  ocupado = true;
  try {
    const resultados = await vueltaDeCostos(
      bd,
      (proveedor, sobre) => abrirSobre(privada, proveedor, sobre),
      armar,
    );
    if (resultados.length > 0) {
      console.info(
        `[costos] ${resultados
          .map(
            (r) =>
              `${r.proveedor}: ${r.estado === 'LEIDO' ? `${r.filas} filas` : (r.error ?? r.estado)}`,
          )
          .join(', ')}`,
      );
    }
  } catch (error) {
    console.error('[costos] la vuelta falló:', mensaje(error));
    reportarError(error, { origen: 'costos-vuelta' });
  } finally {
    ocupado = false;
  }
}

async function cerrar(senal: string) {
  console.info(`[costos] ${senal}: cerrando.`);
  clearInterval(reloj);
  await bd.$disconnect().catch(() => undefined);
  await cerrarErroresRemotos();
  process.exit(0);
}

if (!privada) {
  // Sin la llave no se puede abrir ninguna credencial: el contenedor queda quieto (sin terminar,
  // o se reiniciaría sin parar) y el panel dice que la conexión no está lista.
  console.warn('[costos] falta la llave privada (COSTOS_LLAVE_PRIVADA_FILE): no se lee nada.');
  reportarError(new Error('Falta la llave privada del gasto real'), { origen: 'costos-llave' });
}
const reloj = setInterval(() => void vuelta(), VUELTA_MS);
process.on('SIGTERM', () => void cerrar('SIGTERM'));
process.on('SIGINT', () => void cerrar('SIGINT'));
void vuelta();
