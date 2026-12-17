/**
 * El cupo de correos del día en Brevo (docs/11 etapa 8, ADR-043): cada 15 minutos el worker lee
 * el saldo con una clave de la API de Brevo de solo lectura (un secreto de Docker que solo ve el
 * worker) y lo guarda por día de Colombia en `EmailQuota`, para el tablero del Inicio. Al pasar
 * el 80 % del día sale un solo correo a los admins (decisión del usuario, B94 punto 19).
 *
 * La llamada no sigue redirecciones (docs/03 §41), tiene un tope de tiempo y solo lee el saldo:
 * nada del cliente va a Brevo por aquí. Si Brevo no responde, se sigue con el último saldo.
 */
import type { ClientePrisma } from '@interoffice/db';
import {
  COLA_CUPO_CORREOS,
  CUPO_DIARIO_CORREOS,
  DESFASE_COLOMBIA_MS,
  PCT_AVISO_CUPO_CORREOS,
} from '@interoffice/shared';
import { reportarError } from '@interoffice/shared/errores-remotos';
import type { PgBoss } from 'pg-boss';
import { z } from 'zod';
import type { AvisoAdmin, EnviadorAvisos } from './alertas-gasto.js';

/** La cuenta de Brevo (`GET /v3/account`); solo se lee el plan. */
export const URL_CUENTA_BREVO = 'https://api.brevo.com/v3/account';

/** Marca del secreto cuando no hay clave: el despliegue la pone para que el worker arranque. */
export const SIN_CLAVE_BREVO = 'ninguna';

const TOPE_MS = 10_000;
const CRON_CUPO = '*/15 * * * *';

/** Lo que importa de la respuesta: los planes con su saldo de envíos. */
const esquemaCuenta = z.object({
  plan: z
    .array(
      z.object({
        type: z.string().max(40),
        credits: z.number().finite().nonnegative(),
        creditsType: z.string().max(40).optional(),
      }),
    )
    .max(20),
});

export type LeerSaldo = () => Promise<number>;

/**
 * El saldo de envíos de correo: el del plan que no es de SMS y cuenta envíos (`sendLimit`). Sin
 * uno así, error: no se inventa un número.
 */
export function saldoDeCuenta(cuerpo: unknown): number {
  const { plan } = esquemaCuenta.parse(cuerpo);
  const correo = plan.find((p) => p.type !== 'sms' && p.creditsType === 'sendLimit');
  if (!correo) throw new Error('La cuenta de Brevo no trae un plan de envíos de correo.');
  return Math.floor(correo.credits);
}

/** Lee el saldo en Brevo. `pedir` es `fetch` (otro en las pruebas). */
export function lectorBrevo(clave: string, pedir: typeof fetch = fetch): LeerSaldo {
  return async () => {
    const respuesta = await pedir(URL_CUENTA_BREVO, {
      method: 'GET',
      headers: { 'api-key': clave, accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(TOPE_MS),
    });
    // Solo el estado: el cuerpo de un error puede repetir datos de la cuenta.
    if (!respuesta.ok) throw new Error(`Brevo respondió ${respuesta.status}.`);
    return saldoDeCuenta(await respuesta.json());
  };
}

/** El día de Colombia de un instante, como fecha a medianoche UTC (columna `date`). */
export function diaDeColombia(ahora: Date): Date {
  const dia = new Date(ahora.getTime() - DESFASE_COLOMBIA_MS).toISOString().slice(0, 10);
  return new Date(`${dia}T00:00:00Z`);
}

export function redactarAvisoCupo(usados: number, cupo: number): Omit<AvisoAdmin, 'para'> {
  const pct = Math.floor((usados / cupo) * 100);
  return {
    asunto: `El correo del asesor va en el ${pct} % del cupo de hoy`,
    texto: [
      `Hoy van ${usados} de ${cupo} correos del plan de Brevo (${pct} %).`,
      'Los avisos de contraseña, los enlaces para cambiarla y las cotizaciones salen del mismo',
      'cupo: si se acaba, los correos pueden no salir hasta que el cupo se renueve.',
      '',
      'El detalle está en el Inicio del panel. Este aviso sale una sola vez al día.',
    ].join('\n'),
  };
}

/** Cuántos correos anotó el sistema hoy (`EmailSent`); otra función en las pruebas. */
export type ContarPropios = (ahora: Date) => Promise<number>;

/** Los correos que salieron bien hoy en Colombia, según `EmailSent` (ADR-044 punto 12). */
export function contadorPropio(bd: Pick<ClientePrisma, 'emailSent'>): ContarPropios {
  return async (ahora) => {
    const inicio = new Date(diaDeColombia(ahora).getTime() + DESFASE_COLOMBIA_MS);
    const fin = new Date(inicio.getTime() + 24 * 60 * 60_000);
    const suma = await bd.emailSent.aggregate({
      where: { ok: true, createdAt: { gte: inicio, lt: fin } },
      _sum: { destinatarios: true },
    });
    return suma._sum.destinatarios ?? 0;
  };
}

export type ResultadoCupo =
  | { estado: 'LEIDO'; restantes: number; avisado: boolean }
  | { estado: 'SIN_DESTINATARIOS'; restantes: number };

/**
 * Lee el saldo, lo guarda en el día de hoy y, si pasó del 80 %, avisa una vez. Los usados son el
 * mayor entre lo que descontó Brevo y lo que anotó el sistema: el saldo de Brevo del plan gratis
 * no bajó con los correos que salen por SMTP (visto en producción, 2026-12-17; context/12 B94).
 * El aviso se marca
 * antes de enviarlo (así dos workers no lo mandan dos veces) y se desmarca si el envío falla,
 * para intentarlo en la vuelta siguiente.
 */
export async function revisarCupo(
  bd: Pick<ClientePrisma, 'emailQuota' | 'adminUser'>,
  leer: LeerSaldo,
  enviador: EnviadorAvisos,
  ahora: Date = new Date(),
  cupo: number = CUPO_DIARIO_CORREOS,
  contarPropios: ContarPropios = () => Promise.resolve(0),
): Promise<ResultadoCupo> {
  const restantes = Math.min(await leer(), cupo);
  const propios = await contarPropios(ahora);
  const dia = diaDeColombia(ahora);
  await bd.emailQuota.upsert({
    where: { dia },
    create: { dia, restantes, cupo, leidoAt: ahora },
    update: { restantes, cupo, leidoAt: ahora },
  });
  const usados = Math.max(cupo - restantes, propios);
  if (usados * 100 < cupo * PCT_AVISO_CUPO_CORREOS) {
    return { estado: 'LEIDO', restantes, avisado: false };
  }
  const { count } = await bd.emailQuota.updateMany({
    where: { dia, avisadoAt: null },
    data: { avisadoAt: ahora },
  });
  if (count === 0) return { estado: 'LEIDO', restantes, avisado: false };
  const admins = await bd.adminUser.findMany({
    where: { activo: true },
    select: { email: true },
    orderBy: { email: 'asc' },
  });
  if (admins.length === 0) {
    await bd.emailQuota.updateMany({ where: { dia }, data: { avisadoAt: null } });
    return { estado: 'SIN_DESTINATARIOS', restantes };
  }
  try {
    await enviador.enviar({ para: admins.map((a) => a.email), ...redactarAvisoCupo(usados, cupo) });
  } catch (error) {
    await bd.emailQuota.updateMany({ where: { dia }, data: { avisadoAt: null } });
    throw error;
  }
  return { estado: 'LEIDO', restantes, avisado: true };
}

const OPCIONES_COLA = {
  retryLimit: 0,
  expireInSeconds: 5 * 60,
  retentionSeconds: 24 * 60 * 60,
  deleteAfterSeconds: 24 * 60 * 60,
};

/** Como en cotizaciones.ts: dos workers que arrancan a la vez no fallan al crear la cola. */
async function asegurarCola(boss: PgBoss) {
  if (!(await boss.getQueue(COLA_CUPO_CORREOS))) {
    const creada = await boss
      .createQueue(COLA_CUPO_CORREOS, OPCIONES_COLA)
      .then(() => true)
      .catch(async (error: unknown) => {
        if (!(await boss.getQueue(COLA_CUPO_CORREOS))) throw error;
        return false;
      });
    if (creada) return;
  }
  await boss.updateQueue(COLA_CUPO_CORREOS, OPCIONES_COLA);
}

/**
 * La cola y su horario. Sin clave (o con la marca `ninguna`) no arranca: el tablero dirá que no
 * hay lectura. Sin reintentos: la vuelta siguiente lee otra vez.
 */
export async function iniciarCupoBrevo(
  boss: PgBoss,
  bd: ClientePrisma,
  clave: string | undefined,
  enviador: EnviadorAvisos,
  log: (texto: string) => void,
): Promise<boolean> {
  if (!clave || clave === SIN_CLAVE_BREVO) {
    log('[cupo] sin clave de Brevo: no se lee el cupo del correo.');
    // Si antes había clave, el horario quedó guardado: sin él no se crean trabajos sin atender.
    await boss.unschedule(COLA_CUPO_CORREOS);
    return false;
  }
  const leer = lectorBrevo(clave);
  const propios = contadorPropio(bd);
  await asegurarCola(boss);
  await boss.work(COLA_CUPO_CORREOS, { localConcurrency: 1 }, async () => {
    try {
      const r = await revisarCupo(bd, leer, enviador, new Date(), CUPO_DIARIO_CORREOS, propios);
      if (r.estado === 'SIN_DESTINATARIOS') log('[cupo] pasó el 80 % y no hay admins activos.');
      else if (r.avisado) log(`[cupo] aviso del 80 % enviado; quedan ${r.restantes}.`);
    } catch (error) {
      log(`[cupo] no se pudo leer o avisar el cupo de Brevo: ${nombreError(error)}`);
      reportarError(error, { cola: COLA_CUPO_CORREOS });
    }
  });
  await boss.schedule(COLA_CUPO_CORREOS, CRON_CUPO, null, { tz: 'America/Bogota' });
  return true;
}

/** Solo el tipo y el código: un mensaje de red puede traer la URL o cabeceras. */
function nombreError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const codigo = (error as { code?: unknown }).code;
  return typeof codigo === 'string' ? `${error.name} ${codigo}` : error.name;
}
