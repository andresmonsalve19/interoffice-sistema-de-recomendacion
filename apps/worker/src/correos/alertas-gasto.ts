/**
 * Alertas del gasto de la IA por correo (tarea 8.5, ADR-034). El panel ya muestra los umbrales
 * alcanzados (ADR-014); esto avisa a los admins activos aunque nadie tenga el panel abierto.
 *
 * Cada pocos minutos: suma el gasto del mes de Colombia, guarda en `BudgetAlert` los umbrales
 * que alcanzó (uno por mes y porcentaje: la restricción única evita repetirlos) y manda un solo
 * correo con los que faltan por avisar. Si el correo falla, quedan pendientes y salen en la
 * siguiente vuelta. El tope (100 %) siempre avisa: ahí la IA se detiene o pasa al modelo
 * económico. El correo no lleva datos de clientes: solo el mes, el gasto y el tope.
 */
import type { ClientePrisma } from '@interoffice/db';
import { reportarError } from '@interoffice/shared/errores-remotos';
import {
  alertasAlcanzadas,
  COLA_ALERTAS_GASTO,
  mesEnColombia,
  topeAlcanzado,
} from '@interoffice/shared';
import type { PgBoss } from 'pg-boss';

export interface AvisoAdmin {
  para: string[];
  asunto: string;
  texto: string;
}

export interface EnviadorAvisos {
  enviar(aviso: AvisoAdmin): Promise<void>;
}

/** Cada 10 minutos (hora de Colombia): el gasto se mide por llamada, no hace falta más. */
const CRON_ALERTAS = '*/10 * * * *';

/** Los meses del correo; los meses viejos solo salen si su aviso falló a fin de mes. */
const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

function nombreMes(mes: string): string {
  const [anio, numero] = mes.split('-');
  return `${MESES[Number(numero) - 1] ?? mes} de ${anio ?? ''}`.trim();
}

const usd = (valor: number) =>
  `US$ ${valor.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export type ResultadoAlertas =
  | { estado: 'SIN_PRESUPUESTO' }
  | { estado: 'AL_DIA'; nuevas: number }
  | { estado: 'SIN_DESTINATARIOS'; pendientes: number }
  | { estado: 'ENVIADAS'; enviadas: number };

interface Pendiente {
  id: string;
  mes: string;
  pct: number;
  gastoUsd: { toNumber(): number };
  topeUsd: { toNumber(): number };
}

function redactar(pendientes: Pendiente[], accionAlTope: string): Omit<AvisoAdmin, 'para'> {
  const mayor = pendientes.reduce((a, b) => (b.pct > a.pct ? b : a));
  const alTope = pendientes.some((p) => p.pct >= 100);
  const asunto = alTope
    ? `Gasto de la IA: se alcanzó el tope de ${nombreMes(mayor.mes)}`
    : `Gasto de la IA: ${mayor.pct} % del tope de ${nombreMes(mayor.mes)}`;
  const lineas = pendientes.map(
    (p) =>
      `- ${nombreMes(p.mes)}: ${p.pct} % del tope (${usd(p.gastoUsd.toNumber())} de ${usd(p.topeUsd.toNumber())}).`,
  );
  const consecuencia = alTope
    ? accionAlTope === 'BLOQUEAR'
      ? 'Con el tope alcanzado, la IA está detenida hasta el próximo mes o hasta subir el tope.'
      : 'Con el tope alcanzado, la IA usa el modelo económico; se detiene al doble del tope.'
    : 'Al llegar al tope, la IA se detiene o pasa al modelo económico, según el presupuesto.';
  return {
    asunto,
    texto: [
      'El gasto de la IA del asesor de Interoffice alcanzó estos umbrales:',
      '',
      ...lineas,
      '',
      consecuencia,
      'El detalle está en el panel, en Gasto de IA.',
      '',
      'Este aviso es automático; no responda este correo.',
    ].join('\n'),
  };
}

export async function revisarAlertasDeGasto(
  bd: ClientePrisma,
  enviador: EnviadorAvisos,
  ahora: Date = new Date(),
): Promise<ResultadoAlertas> {
  const config = await bd.budgetConfig.findUnique({
    where: { id: 1 },
    select: { topeMensualUsd: true, alertasPct: true, accionAlTope: true },
  });
  if (!config || !(config.topeMensualUsd.toNumber() > 0)) return { estado: 'SIN_PRESUPUESTO' };
  const tope = config.topeMensualUsd.toNumber();
  const { mes, inicioMes, finMes } = mesEnColombia(ahora);
  const suma = await bd.usageEvent.aggregate({
    where: { createdAt: { gte: inicioMes, lt: finMes } },
    _sum: { costoUsd: true },
  });
  const gasto = suma._sum.costoUsd?.toNumber() ?? 0;

  const umbrales = new Set(alertasAlcanzadas(gasto, tope, config.alertasPct));
  if (topeAlcanzado(gasto, tope)) umbrales.add(100);
  const nuevas =
    umbrales.size === 0
      ? 0
      : (
          await bd.budgetAlert.createMany({
            data: [...umbrales].map((pct) => ({ mes, pct, gastoUsd: gasto, topeUsd: tope })),
            skipDuplicates: true,
          })
        ).count;

  const pendientes = await bd.budgetAlert.findMany({
    where: { enviadaAt: null },
    orderBy: [{ mes: 'asc' }, { pct: 'asc' }],
    select: { id: true, mes: true, pct: true, gastoUsd: true, topeUsd: true },
  });
  if (pendientes.length === 0) return { estado: 'AL_DIA', nuevas };

  const admins = await bd.adminUser.findMany({
    where: { activo: true },
    select: { email: true },
    orderBy: { email: 'asc' },
  });
  if (admins.length === 0) return { estado: 'SIN_DESTINATARIOS', pendientes: pendientes.length };

  await enviador.enviar({
    para: admins.map((a) => a.email),
    ...redactar(pendientes, config.accionAlTope),
  });
  // Solo las que salieron en este correo: una alerta nueva de otra vuelta no se da por avisada.
  const marcadas = await bd.budgetAlert.updateMany({
    where: { id: { in: pendientes.map((p) => p.id) }, enviadaAt: null },
    data: { enviadaAt: ahora },
  });
  return { estado: 'ENVIADAS', enviadas: marcadas.count };
}

/** El enviador SMTP de los avisos: mismo remitente que las cotizaciones, a los admins. */
export function enviadorAvisosSmtp(
  transporte: { sendMail(mensaje: object): Promise<unknown> },
  remitente: string,
): EnviadorAvisos {
  return {
    async enviar({ para, asunto, texto }) {
      await transporte.sendMail({ from: remitente, to: para, subject: asunto, text: texto });
    },
  };
}

/**
 * La cola y su horario. Sin reintentos de pg-boss: la siguiente vuelta repite lo pendiente. Un
 * trabajo a la vez en la única réplica del worker, para no mandar dos correos con las mismas
 * alertas.
 */
export async function iniciarAlertasDeGasto(
  boss: PgBoss,
  bd: ClientePrisma,
  enviador: EnviadorAvisos,
  log: (texto: string) => void,
) {
  const opciones = {
    retryLimit: 0,
    expireInSeconds: 5 * 60,
    retentionSeconds: 24 * 60 * 60,
    deleteAfterSeconds: 24 * 60 * 60,
  };
  if (await boss.getQueue(COLA_ALERTAS_GASTO)) await boss.updateQueue(COLA_ALERTAS_GASTO, opciones);
  else await boss.createQueue(COLA_ALERTAS_GASTO, opciones);
  await boss.work(COLA_ALERTAS_GASTO, { localConcurrency: 1 }, async () => {
    try {
      const r = await revisarAlertasDeGasto(bd, enviador);
      if (r.estado === 'ENVIADAS') log(`[gasto] ${r.enviadas} alertas de gasto enviadas.`);
      if (r.estado === 'SIN_DESTINATARIOS') log('[gasto] hay alertas y ningún admin activo.');
    } catch (error) {
      log(`[gasto] no se pudieron revisar o enviar las alertas: ${nombreError(error)}`);
      reportarError(error, { cola: COLA_ALERTAS_GASTO });
    }
  });
  await boss.schedule(COLA_ALERTAS_GASTO, CRON_ALERTAS, null, { tz: 'America/Bogota' });
}

/** Solo el tipo y el código: el mensaje del SMTP puede traer correos o la URL. */
function nombreError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const codigo = (error as { code?: unknown }).code;
  return typeof codigo === 'string' ? `${error.name} ${codigo}` : error.name;
}
