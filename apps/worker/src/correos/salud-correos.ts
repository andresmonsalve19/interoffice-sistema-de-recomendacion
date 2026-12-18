/**
 * «Envío de cotizaciones» en Uptime Kuma (ADR-049): cada 5 minutos el worker revisa que el
 * servidor de correo responda (sin enviar nada: solo saluda y se identifica) y que ninguna
 * cotización lleve más de 20 minutos esperando su correo, y se lo dice a un monitor Push de Kuma.
 * Los reintentos de una cotización (1, 2, 4 y 8 minutos) terminan antes de los 20 minutos: una
 * que sigue pendiente después es una cola atascada. Si el worker se cae, Kuma deja de recibir
 * latidos y avisa solo.
 *
 * Sin la ficha `KUMA_PUSH_CORREOS` no corre: no hay a quién avisarle.
 */
import type { ClientePrisma } from '@interoffice/db';
import type { AvisarKuma, EstadoKuma } from '@interoffice/shared/aviso-kuma';
import { reportarError } from '@interoffice/shared/errores-remotos';
import type { PgBoss } from 'pg-boss';

export const COLA_SALUD_CORREOS = 'monitoreo.correos';
const CRON_SALUD = '*/5 * * * *';

/** Más que los reintentos de una cotización (unos 15 minutos en total). */
export const MINUTOS_ATASCADA = 20;

/** Más vieja que esto ya no se cuenta: la ve el panel, y Kuma no queda caído para siempre. */
const HORAS_VENTANA = 24;

const OPCIONES_COLA = {
  retryLimit: 0,
  expireInSeconds: 2 * 60,
  retentionSeconds: 60 * 60,
  deleteAfterSeconds: 24 * 60 * 60,
};

export interface ResultadoSalud {
  estado: EstadoKuma;
  mensaje: string;
}

/** Solo el tipo y el código: el mensaje del SMTP puede traer el usuario o el servidor. */
function nombreError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const codigo = (error as { code?: unknown }).code;
  return typeof codigo === 'string' ? `${error.name} ${codigo}` : error.name;
}

/**
 * Revisa el correo. `verificarSmtp` es `transporte.verify()` de nodemailer: abre la conexión,
 * hace el TLS y se identifica, sin mandar ningún mensaje.
 */
export async function revisarCorreos(
  bd: ClientePrisma,
  verificarSmtp: () => Promise<unknown>,
  ahora: Date,
): Promise<ResultadoSalud> {
  try {
    await verificarSmtp();
  } catch (error) {
    return {
      estado: 'down',
      mensaje: `El servidor de correo no responde (${nombreError(error)}).`,
    };
  }
  const atascadas = await bd.quote.count({
    where: {
      envioEstado: 'PENDIENTE',
      createdAt: {
        lt: new Date(ahora.getTime() - MINUTOS_ATASCADA * 60_000),
        gte: new Date(ahora.getTime() - HORAS_VENTANA * 60 * 60_000),
      },
    },
  });
  if (atascadas > 0) {
    return {
      estado: 'down',
      mensaje:
        atascadas === 1
          ? `Una cotización espera su correo hace más de ${MINUTOS_ATASCADA} minutos.`
          : `${atascadas} cotizaciones esperan su correo hace más de ${MINUTOS_ATASCADA} minutos.`,
    };
  }
  return { estado: 'up', mensaje: 'El correo responde y no hay cotizaciones atascadas.' };
}

/** Como en cupo-brevo.ts: dos workers que arrancan a la vez no fallan al crear la cola. */
async function asegurarCola(boss: PgBoss) {
  if (!(await boss.getQueue(COLA_SALUD_CORREOS))) {
    const creada = await boss
      .createQueue(COLA_SALUD_CORREOS, OPCIONES_COLA)
      .then(() => true)
      .catch(async (error: unknown) => {
        if (!(await boss.getQueue(COLA_SALUD_CORREOS))) throw error;
        return false;
      });
    if (creada) return;
  }
  await boss.updateQueue(COLA_SALUD_CORREOS, OPCIONES_COLA);
}

/** La cola y su horario. Sin monitor (`avisar` nulo) no corre y quita el horario guardado. */
export async function iniciarSaludCorreos(
  boss: PgBoss,
  bd: ClientePrisma,
  verificarSmtp: () => Promise<unknown>,
  avisar: AvisarKuma | null,
  log: (texto: string) => void,
): Promise<boolean> {
  if (!avisar) {
    // Si antes había monitor, el horario quedó guardado: sin él no se crean trabajos sin atender.
    await boss.unschedule(COLA_SALUD_CORREOS);
    return false;
  }
  await asegurarCola(boss);
  await boss.work(COLA_SALUD_CORREOS, { localConcurrency: 1 }, async () => {
    try {
      const r = await revisarCorreos(bd, verificarSmtp, new Date());
      if (r.estado === 'down') log(`[monitoreo] correo: ${r.mensaje}`);
      await avisar(r.estado, r.mensaje);
    } catch (error) {
      // La BD no respondió: Kuma lo marca caído con el motivo, sin datos.
      log(`[monitoreo] no se pudo revisar el correo: ${nombreError(error)}`);
      reportarError(error, { cola: COLA_SALUD_CORREOS });
      await avisar('down', `No se pudo revisar (${nombreError(error)}).`);
    }
  });
  await boss.schedule(COLA_SALUD_CORREOS, CRON_SALUD, null, { tz: 'America/Bogota' });
  return true;
}
