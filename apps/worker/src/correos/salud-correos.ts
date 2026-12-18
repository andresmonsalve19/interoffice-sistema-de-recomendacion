/**
 * «Envío de cotizaciones» en Uptime Kuma (ADR-049): cada 5 minutos el worker revisa que el
 * servidor de correo responda (sin enviar nada: solo saluda y se identifica) y que ninguna
 * cotización siga esperando su correo después de lo más que pueden tardar sus reintentos, y se lo
 * dice a un monitor Push de Kuma. Una que sigue pendiente después es una cola atascada; una que
 * agotó sus intentos queda FALLIDA y no lo marca caído (puede ser un correo mal escrito). Si el
 * worker se cae, Kuma deja de recibir latidos y avisa solo.
 *
 * Sin la ficha `KUMA_PUSH_CORREOS` no corre: no hay a quién avisarle.
 */
import type { ClientePrisma } from '@interoffice/db';
import { minutosMaximosEnvioCotizacion } from '@interoffice/shared';
import { reportarError } from '@interoffice/shared/errores-remotos';
import type { PgBoss } from 'pg-boss';
import type { AvisarKuma, EstadoKuma } from '../aviso-kuma.js';

export const COLA_SALUD_CORREOS = 'monitoreo.correos';
const CRON_SALUD = '*/5 * * * *';

/** Lo más que tardan los reintentos de una cotización (55 minutos) y un margen: 60 minutos. */
export const MINUTOS_ATASCADA = minutosMaximosEnvioCotizacion() + 5;

/**
 * Tras una clave rechazada (EAUTH), no se vuelve a intentar el ingreso hasta pasada una hora: 288
 * ingresos fallidos al día podrían hacer que el proveedor frene la IP, también para los envíos
 * de verdad. Mientras tanto se repite el mismo resultado.
 */
export const PAUSA_TRAS_EAUTH_MS = 60 * 60_000;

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
 * Envuelve `verify()`: si el servidor rechazó la clave, devuelve el mismo error sin conectarse
 * hasta que pase `PAUSA_TRAS_EAUTH_MS`.
 */
export function conPausaTrasEauth(
  verificar: () => Promise<unknown>,
  ahora: () => number = Date.now,
): () => Promise<unknown> {
  let rechazo: { error: unknown; hasta: number } | undefined;
  return async () => {
    if (rechazo && ahora() < rechazo.hasta) throw rechazo.error;
    rechazo = undefined;
    try {
      return await verificar();
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === 'EAUTH') {
        rechazo = { error, hasta: ahora() + PAUSA_TRAS_EAUTH_MS };
      }
      throw error;
    }
  };
}

/**
 * Revisa el correo. `verificarSmtp` es `transporte.verify()` de nodemailer: abre la conexión,
 * hace el TLS y se identifica, sin mandar ningún mensaje.
 *
 * Límite conocido: si el correo salió pero no se pudo marcar ENVIADA (la BD falló justo ahí), la
 * cotización queda PENDIENTE y el monitor sigue caído hasta que salga de la ventana de 24 horas.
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
  const verificar = conPausaTrasEauth(verificarSmtp);
  await boss.work(COLA_SALUD_CORREOS, { localConcurrency: 1 }, async () => {
    try {
      const r = await revisarCorreos(bd, verificar, new Date());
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
