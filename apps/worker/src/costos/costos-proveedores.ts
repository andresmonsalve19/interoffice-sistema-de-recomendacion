/**
 * El gasto real de la IA (ADR-046): cada 6 horas el worker relee en la cuenta de cada proveedor
 * los últimos 35 días (los proveedores corrigen días pasados) y los guarda en `CostoProveedor`,
 * reemplazando lo de ese rango. Cada proveedor va aparte: si uno falla, los demás se guardan, y
 * `LecturaCosto` anota el tipo del error (nunca el mensaje ni la clave).
 *
 * Las claves (de administrador en OpenAI y Anthropic; una cuenta de servicio de solo lectura en
 * Google) son secretos de Docker que solo ve el worker. Sin clave, ese proveedor no se lee.
 */
import type { ClientePrisma, ProveedorIA } from '@interoffice/db';
import { COLA_COSTOS_PROVEEDORES, DIAS_RELECTURA_COSTOS } from '@interoffice/shared';
import { reportarError } from '@interoffice/shared/errores-remotos';
import type { PgBoss } from 'pg-boss';
import { type FilaCosto, type LeerCostos, rangoDeLectura } from './lectores.js';

/** A los 17 minutos de cada 6 horas: lejos del borrado nocturno y del cupo de Brevo. */
export const CRON_COSTOS = '17 */6 * * *';

export type LectoresCostos = Partial<Record<ProveedorIA, LeerCostos>>;

export interface ResultadoProveedor {
  proveedor: ProveedorIA;
  estado: 'LEIDO' | 'ERROR';
  filas?: number;
  error?: string;
}

/** El nombre del tipo del error, corto y sin el mensaje. */
function tipoDeError(error: unknown): string {
  const nombre = error instanceof Error ? error.name : typeof error;
  return (nombre || 'Error').slice(0, 80);
}

const dia = (texto: string) => new Date(`${texto}T00:00:00Z`);

/** Guarda lo leído de un proveedor, reemplazando su rango. */
async function guardar(
  bd: ClientePrisma,
  proveedor: ProveedorIA,
  filas: FilaCosto[],
  desde: Date,
  ahora: Date,
): Promise<void> {
  const hoy = dia(ahora.toISOString().slice(0, 10));
  // El último día completo: el de ayer (UTC). Hoy llega incompleto.
  const ayer = new Date(hoy.getTime() - 24 * 60 * 60_000);
  const dentro = filas.filter((f) => dia(f.dia) >= desde && dia(f.dia) <= hoy);
  const conDatos = dentro.map((f) => dia(f.dia)).filter((d) => d <= ayer);
  const datosHasta =
    conDatos.length === 0 ? null : new Date(Math.max(...conDatos.map((d) => d.getTime())));
  await bd.$transaction(async (tx) => {
    await tx.costoProveedor.deleteMany({ where: { proveedor, dia: { gte: desde, lte: hoy } } });
    if (dentro.length > 0) {
      await tx.costoProveedor.createMany({
        data: dentro.map((f) => ({
          proveedor,
          dia: dia(f.dia),
          servicio: f.servicio,
          monto: f.monto,
          moneda: f.moneda,
          leidoAt: ahora,
        })),
      });
    }
    await tx.lecturaCosto.upsert({
      where: { proveedor },
      create: { proveedor, leidoAt: ahora, datosHasta },
      update: { leidoAt: ahora, datosHasta, error: null, errorAt: null },
    });
  });
}

/** Lee y guarda cada proveedor con clave. Un error de uno no detiene a los demás. */
export async function leerCostosProveedores(
  bd: ClientePrisma,
  lectores: LectoresCostos,
  ahora: Date = new Date(),
): Promise<ResultadoProveedor[]> {
  const rango = rangoDeLectura(ahora, DIAS_RELECTURA_COSTOS);
  const resultados: ResultadoProveedor[] = [];
  for (const [proveedor, leer] of Object.entries(lectores) as [ProveedorIA, LeerCostos][]) {
    try {
      const filas = await leer(rango);
      await guardar(bd, proveedor, filas, rango.desde, ahora);
      resultados.push({ proveedor, estado: 'LEIDO', filas: filas.length });
    } catch (error) {
      const tipo = tipoDeError(error);
      await bd.lecturaCosto
        .upsert({
          where: { proveedor },
          create: { proveedor, errorAt: ahora, error: tipo },
          update: { errorAt: ahora, error: tipo },
        })
        .catch(() => undefined);
      reportarError(error, { origen: `costos-${proveedor.toLowerCase()}` });
      resultados.push({ proveedor, estado: 'ERROR', error: tipo });
    }
  }
  return resultados;
}

const OPCIONES_COLA = {
  retryLimit: 0,
  expireInSeconds: 10 * 60,
  retentionSeconds: 24 * 60 * 60,
  deleteAfterSeconds: 24 * 60 * 60,
};

/** Como en cotizaciones.ts: dos workers que arrancan a la vez no fallan al crear la cola. */
async function asegurarCola(boss: PgBoss) {
  if (!(await boss.getQueue(COLA_COSTOS_PROVEEDORES))) {
    const creada = await boss
      .createQueue(COLA_COSTOS_PROVEEDORES, OPCIONES_COLA)
      .then(() => true)
      .catch(async (error: unknown) => {
        if (!(await boss.getQueue(COLA_COSTOS_PROVEEDORES))) throw error;
        return false;
      });
    if (creada) return;
  }
  await boss.updateQueue(COLA_COSTOS_PROVEEDORES, OPCIONES_COLA);
}

/**
 * La cola y su horario, más una lectura al arrancar. Sin ningún lector no arranca (y quita el
 * horario que hubiera). Sin reintentos: la vuelta siguiente lee otra vez.
 */
export async function iniciarCostosProveedores(
  boss: PgBoss,
  bd: ClientePrisma,
  lectores: LectoresCostos,
  log: (texto: string) => void,
): Promise<boolean> {
  const nombres = Object.keys(lectores);
  if (nombres.length === 0) {
    log('[costos] sin claves de los proveedores: no se lee el gasto real de la IA.');
    await boss.unschedule(COLA_COSTOS_PROVEEDORES);
    return false;
  }
  await asegurarCola(boss);
  await boss.work(COLA_COSTOS_PROVEEDORES, { localConcurrency: 1 }, async () => {
    const resultados = await leerCostosProveedores(bd, lectores);
    log(
      `[costos] ${resultados
        .map((r) => `${r.proveedor}: ${r.estado === 'LEIDO' ? `${r.filas} filas` : r.error}`)
        .join(', ')}`,
    );
  });
  await boss.schedule(COLA_COSTOS_PROVEEDORES, CRON_COSTOS, null, { tz: 'UTC' });
  await boss.send(COLA_COSTOS_PROVEEDORES, null, { singletonKey: 'al-arrancar' });
  log(`[costos] se lee el gasto real de: ${nombres.join(', ')}.`);
  return true;
}
