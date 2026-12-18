/**
 * El gasto real de la IA (ADR-046, ADR-047): cada 6 horas, o cuando el panel lo pide, `worker-costos`
 * relee en la cuenta de cada proveedor los últimos 35 días (los proveedores corrigen días pasados)
 * y los guarda en `CostoProveedor`. Cada proveedor va aparte: si uno falla, los demás se guardan, y
 * `LecturaCosto` anota el tipo del error (nunca el mensaje ni la clave).
 *
 * Las credenciales las pega el admin en el panel; llegan cifradas con la llave pública de este
 * contenedor (`CredencialCosto`) y solo él las abre. Sin credencial, ese proveedor no se lee.
 */
import type { ClientePrisma, ProveedorIA } from '@interoffice/db';
import { DIAS_RELECTURA_COSTOS } from '@interoffice/shared';
import { reportarError } from '@interoffice/shared/errores-remotos';
import { ErrorProveedor, type FilaCosto, type LeerCostos, rangoDeLectura } from './lectores.js';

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

/**
 * Guarda lo leído de un proveedor: reemplaza solo los días que llegaron (una respuesta vacía o
 * parcial no borra días buenos). `cubreDesde` es el primer día que alguna lectura trajo: antes de
 * él no hay datos, y el panel no lo muestra como un cobro de cero. Un candado por proveedor evita
 * que dos lecturas a la vez se pisen.
 */
async function guardar(
  bd: ClientePrisma,
  proveedor: ProveedorIA,
  filas: FilaCosto[],
  desde: Date,
  ahora: Date,
): Promise<void> {
  const hoy = dia(ahora.toISOString().slice(0, 10));
  // El último día terminado (UTC): hoy llega incompleto.
  const ayer = new Date(hoy.getTime() - 24 * 60 * 60_000);
  const dentro = filas.filter((f) => dia(f.dia) >= desde && dia(f.dia) <= hoy);
  const dias = [...new Set(dentro.map((f) => f.dia))].map(dia);
  const terminados = dias.filter((d) => d <= ayer).map((d) => d.getTime());
  const primero = dias.length === 0 ? null : new Date(Math.min(...dias.map((d) => d.getTime())));
  await bd.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`costos-${proveedor}`}))`;
    if (dias.length > 0) {
      await tx.costoProveedor.deleteMany({ where: { proveedor, dia: { in: dias } } });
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
    const previa = await tx.lecturaCosto.findUnique({ where: { proveedor } });
    const datosHasta =
      terminados.length > 0 ? new Date(Math.max(...terminados)) : (previa?.datosHasta ?? null);
    const cubreDesde =
      primero && (!previa?.cubreDesde || primero < previa.cubreDesde)
        ? primero
        : (previa?.cubreDesde ?? null);
    await tx.lecturaCosto.upsert({
      where: { proveedor },
      create: { proveedor, leidoAt: ahora, datosHasta, cubreDesde },
      update: { leidoAt: ahora, datosHasta, cubreDesde, error: null, errorAt: null },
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

/** Cada cuánto se relee un proveedor sin que lo pidan. */
export const CADA_CUANTO_MS = 6 * 60 * 60_000;

/** Si toca leer un proveedor: nunca leído, la última vuelta hace 6 horas o más, o lo pidieron. */
export function debeLeer(
  lectura: { leidoAt: Date | null; errorAt: Date | null; pedidoAt: Date | null } | null,
  ahora: Date,
): boolean {
  if (!lectura) return true;
  const ultima = Math.max(lectura.leidoAt?.getTime() ?? 0, lectura.errorAt?.getTime() ?? 0);
  if (lectura.pedidoAt && lectura.pedidoAt.getTime() > ultima) return true;
  return ahora.getTime() - ultima >= CADA_CUANTO_MS;
}

/** Arma el lector de un proveedor con su credencial ya abierta (o lanza un error con nombre). */
export type ArmarLector = (
  proveedor: ProveedorIA,
  credencial: { texto: string; tabla: string | null },
) => LeerCostos;

/**
 * Una vuelta: lee los proveedores con credencial a los que les toca. Abrir la credencial va dentro
 * de la lectura de cada uno: si un sobre no se abre (otra llave), solo ese proveedor queda con el
 * error `CredencialIlegible`.
 */
export async function vueltaDeCostos(
  bd: ClientePrisma,
  abrir: (proveedor: ProveedorIA, sobre: string) => string,
  armar: ArmarLector,
  ahora: Date = new Date(),
): Promise<ResultadoProveedor[]> {
  const [credenciales, lecturas] = await Promise.all([
    bd.credencialCosto.findMany({ select: { proveedor: true, sobre: true, tabla: true } }),
    bd.lecturaCosto.findMany({
      select: { proveedor: true, leidoAt: true, errorAt: true, pedidoAt: true },
    }),
  ]);
  const lectores: LectoresCostos = {};
  for (const c of credenciales) {
    const lectura = lecturas.find((l) => l.proveedor === c.proveedor) ?? null;
    if (!debeLeer(lectura, ahora)) continue;
    lectores[c.proveedor] = async (rango) => {
      let texto: string;
      try {
        texto = abrir(c.proveedor, c.sobre);
      } catch {
        throw new ErrorProveedor('CredencialIlegible', 'No se pudo abrir la credencial.');
      }
      return armar(c.proveedor, { texto, tabla: c.tabla })(rango);
    };
  }
  if (Object.keys(lectores).length === 0) return [];
  return leerCostosProveedores(bd, lectores, ahora);
}
