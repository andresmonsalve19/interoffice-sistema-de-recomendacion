/**
 * Alertas del gasto de la IA por correo (tarea 8.5, ADR-034). El panel ya muestra los umbrales
 * alcanzados (ADR-014); esto avisa a los admins activos aunque nadie tenga el panel abierto.
 *
 * Cada pocos minutos: suma el gasto del mes de Colombia (y el del mes anterior durante los
 * primeros minutos del mes, para no perder lo que se gastó después de la última vuelta), guarda
 * en `BudgetAlert` los umbrales que alcanzó (uno por mes, porcentaje y tope: la restricción única
 * evita repetirlos) y manda un solo correo con los que faltan por avisar. Si el correo falla,
 * quedan pendientes y salen en la siguiente vuelta. El tope (100 %) siempre avisa, y con
 * `DEGRADAR` también el techo (200 %), donde la IA se detiene. Lo que dice el correo de la IA es
 * lo mismo que decide `PresupuestoService.estado()` en la API. El correo no lleva datos de
 * clientes: solo el mes, el gasto y el tope.
 */
import { conRegistro, type RegistrarCorreo, sinRegistro } from './registro.js';
import type { ClientePrisma } from '@interoffice/db';
import { reportarError } from '@interoffice/shared/errores-remotos';
import {
  alertasAlcanzadas,
  COLA_ALERTAS_GASTO,
  contarDestinos,
  type DestinosCorreo,
  mesEnColombia,
  TECHO_DEGRADAR,
  techoDegradar,
  topeAlcanzado,
  rellenarCorreo,
  repartirDestinos,
  type TextoCorreo,
  textoOriginal,
} from '@interoffice/shared';
import type { PgBoss } from 'pg-boss';
import { leerCorreo, leerDestinos } from '../ajustes.js';

export interface AvisoAdmin {
  /** Los admins: van en copia oculta. */
  para: string[];
  /** Los que agregó el admin en Configuración → Correos (ADR-050). */
  agregados?: DestinosCorreo;
  asunto: string;
  texto: string;
}

export interface EnviadorAvisos {
  enviar(aviso: AvisoAdmin): Promise<void>;
}

/** Cada 10 minutos (hora de Colombia): el gasto se mide por llamada, no hace falta más. */
const CRON_ALERTAS = '*/10 * * * *';

/** Más que el intervalo del cron: el gasto de los últimos minutos de un mes se revisa al empezar el siguiente. */
const REVISAR_MES_ANTERIOR_MS = 15 * 60_000;

/** El umbral del techo de `DEGRADAR` (en % del tope). */
const PCT_TECHO = TECHO_DEGRADAR * 100;

/** Dos workers a la vez (un despliegue) no mandan el mismo aviso dos veces. */
const CANDADO_ALERTAS = 'alertas_gasto';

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
  | { estado: 'OCUPADO' }
  | { estado: 'AL_DIA'; nuevas: number }
  | { estado: 'SIN_DESTINATARIOS'; pendientes: number }
  | { estado: 'ENVIADAS'; enviadas: number };

export interface Pendiente {
  id: string;
  mes: string;
  pct: number;
  gastoUsd: { toNumber(): number };
  topeUsd: { toNumber(): number };
}

/** El presupuesto del mes en curso: con él se dice qué hace la IA ahora. */
export interface EstadoDelMes {
  mes: string;
  gastoUsd: number;
  topeUsd: number;
  accionAlTope: string;
  /** El modelo económico configurado, `proveedor/modelo`, o null. */
  economico: string | null;
}

const DETENIDA = 'la IA está detenida hasta el próximo mes o hasta que se suba el tope.';

/** Qué hace la IA en el mes en curso, con las mismas reglas que `PresupuestoService.estado()`. */
function consecuencia(e: EstadoDelMes): string {
  const techo = usd(techoDegradar(e.topeUsd));
  if (!topeAlcanzado(e.gastoUsd, e.topeUsd)) {
    if (e.accionAlTope === 'BLOQUEAR') return 'Al llegar al tope, la IA se detiene.';
    return e.economico
      ? `Al llegar al tope, la IA pasa al modelo económico (${e.economico}) y se detiene al llegar a ${techo}.`
      : 'Al llegar al tope, la IA se detiene: no hay un modelo económico configurado.';
  }
  if (e.accionAlTope === 'BLOQUEAR') return `Con el tope alcanzado, ${DETENIDA}`;
  if (topeAlcanzado(e.gastoUsd, techoDegradar(e.topeUsd))) {
    return `El gasto llegó a ${techo}, ${TECHO_DEGRADAR} veces el tope: ${DETENIDA}`;
  }
  return e.economico
    ? `Con el tope alcanzado, la IA usa el modelo económico (${e.economico}); se detiene al llegar a ${techo}.`
    : `Con el tope alcanzado y sin un modelo económico configurado, ${DETENIDA}`;
}

/**
 * El correo: los umbrales pendientes y, si hay alguno del mes en curso, qué hace la IA ahora. El
 * asunto y el texto son los de Configuración (ADR-042): el primer asunto al llegar a un umbral,
 * el segundo al tope y el tercero a 2 veces el tope. Con los originales queda igual que antes.
 */
export function redactar(
  pendientes: Pendiente[],
  actual: EstadoDelMes,
  plantilla: TextoCorreo = textoOriginal('alerta_gasto'),
): Omit<AvisoAdmin, 'para'> {
  const mayor = pendientes.reduce((a, b) => (b.pct > a.pct ? b : a));
  const indice = mayor.pct >= PCT_TECHO ? 2 : mayor.pct >= 100 ? 1 : 0;
  const lineas = pendientes.map(
    (p) =>
      `- ${nombreMes(p.mes)}: ${p.pct} % del tope (${usd(p.gastoUsd.toNumber())} de ${usd(p.topeUsd.toNumber())}).`,
  );
  // Un aviso atrasado de otro mes no dice nada de lo que hace la IA hoy.
  const delMes = pendientes.some((p) => p.mes === actual.mes);
  const valores = {
    umbrales: lineas.join('\n'),
    consecuencia: delMes ? consecuencia(actual) : '',
    porcentaje: String(mayor.pct),
    mes: nombreMes(mayor.mes),
    veces: String(TECHO_DEGRADAR),
  };
  return {
    asunto: rellenarCorreo(plantilla.asuntos[indice] ?? plantilla.asuntos[0] ?? '', valores),
    texto: rellenarCorreo(plantilla.cuerpo, valores),
  };
}

/** Los umbrales que el gasto de un mes ya alcanzó, con el tope de hoy. */
function umbralesDe(gasto: number, tope: number, alertasPct: readonly number[], degradar: boolean) {
  const umbrales = new Set(alertasAlcanzadas(gasto, tope, alertasPct));
  if (topeAlcanzado(gasto, tope)) umbrales.add(100);
  if (degradar && topeAlcanzado(gasto, techoDegradar(tope))) umbrales.add(PCT_TECHO);
  return [...umbrales];
}

async function gastoDelMes(bd: Pick<ClientePrisma, 'usageEvent'>, inicioMes: Date, finMes: Date) {
  const suma = await bd.usageEvent.aggregate({
    where: { createdAt: { gte: inicioMes, lt: finMes } },
    _sum: { costoUsd: true },
  });
  return suma._sum.costoUsd?.toNumber() ?? 0;
}

export async function revisarAlertasDeGasto(
  bd: ClientePrisma,
  enviador: EnviadorAvisos,
  ahora: Date = new Date(),
): Promise<ResultadoAlertas> {
  // El correo sale dentro de la transacción que tiene el candado; si falla, las alertas nuevas
  // quedan guardadas (pendientes) y el error sale después.
  let fallo: { error: unknown } | undefined;
  const resultado = await bd.$transaction(
    async (tx) => {
      const [{ tomado } = { tomado: false }] = await tx.$queryRaw<{ tomado: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtext(${CANDADO_ALERTAS})) AS tomado`;
      if (!tomado) return { estado: 'OCUPADO' } as const;
      const config = await tx.budgetConfig.findUnique({
        where: { id: 1 },
        select: {
          topeMensualUsd: true,
          alertasPct: true,
          accionAlTope: true,
          proveedorEconomico: true,
          modeloEconomico: true,
        },
      });
      if (!config || !(config.topeMensualUsd.toNumber() > 0)) {
        return { estado: 'SIN_PRESUPUESTO' } as const;
      }
      const tope = config.topeMensualUsd.toNumber();
      const degradar = config.accionAlTope === 'DEGRADAR';
      const actual = mesEnColombia(ahora);
      const anterior = mesEnColombia(new Date(ahora.getTime() - REVISAR_MES_ANTERIOR_MS));
      const meses = anterior.mes === actual.mes ? [actual] : [anterior, actual];

      let nuevas = 0;
      let gastoActual = 0;
      for (const { mes, inicioMes, finMes } of meses) {
        const gasto = await gastoDelMes(tx, inicioMes, finMes);
        if (mes === actual.mes) gastoActual = gasto;
        const umbrales = umbralesDe(gasto, tope, config.alertasPct, degradar);
        if (umbrales.length === 0) continue;
        nuevas += (
          await tx.budgetAlert.createMany({
            data: umbrales.map((pct) => ({ mes, pct, gastoUsd: gasto, topeUsd: tope })),
            skipDuplicates: true,
          })
        ).count;
      }

      const pendientes = await tx.budgetAlert.findMany({
        where: { enviadaAt: null },
        orderBy: [{ mes: 'asc' }, { pct: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, mes: true, pct: true, gastoUsd: true, topeUsd: true },
      });
      if (pendientes.length === 0) return { estado: 'AL_DIA', nuevas } as const;

      const admins = await tx.adminUser.findMany({
        where: { activo: true },
        select: { email: true },
        orderBy: { email: 'asc' },
      });
      const agregados = await leerDestinos(tx, 'alerta_gasto');
      if (admins.length === 0 && contarDestinos(agregados) === 0) {
        return { estado: 'SIN_DESTINATARIOS', pendientes: pendientes.length } as const;
      }

      const plantilla = await leerCorreo(tx, 'alerta_gasto');
      const aviso = redactar(
        pendientes,
        {
          mes: actual.mes,
          gastoUsd: gastoActual,
          topeUsd: tope,
          accionAlTope: config.accionAlTope,
          economico:
            config.proveedorEconomico && config.modeloEconomico
              ? `${config.proveedorEconomico}/${config.modeloEconomico}`
              : null,
        },
        plantilla,
      );
      try {
        await enviador.enviar({ para: admins.map((a) => a.email), agregados, ...aviso });
      } catch (error) {
        fallo = { error };
        return undefined;
      }
      // Solo las que salieron en este correo: una alerta nueva de otra vuelta no se da por avisada.
      const marcadas = await tx.budgetAlert.updateMany({
        where: { id: { in: pendientes.map((p) => p.id) }, enviadaAt: null },
        data: { enviadaAt: ahora },
      });
      return { estado: 'ENVIADAS', enviadas: marcadas.count } as const;
    },
    // El SMTP tiene topes de 30 s (transporte.ts): la transacción espera al correo.
    { maxWait: 10_000, timeout: 90_000 },
  );
  if (fallo) throw fallo.error;
  if (!resultado) throw new Error('Las alertas de gasto no devolvieron un resultado.');
  return resultado;
}

/**
 * El enviador SMTP de los avisos: mismo remitente que las cotizaciones. Los admins van en copia
 * oculta: ninguno ve los correos de los demás (auditoría de la 8.5), y es un solo envío, que sale
 * entero o queda pendiente entero.
 */
export function enviadorAvisosSmtp(
  transporte: { sendMail(mensaje: object): Promise<unknown> },
  remitente: string,
  /** Anota cada envío para el tablero (ADR-044): el remitente más los admins en copia oculta. */
  registrar: RegistrarCorreo = sinRegistro,
): EnviadorAvisos {
  return {
    async enviar({ para: admins, agregados, asunto, texto }) {
      const { para, cc, cco } = repartirDestinos(agregados?.para ?? [], {
        para: [],
        cc: agregados?.cc ?? [],
        cco: [...admins, ...(agregados?.cco ?? [])],
      });
      // Sin nadie en «Para», el remitente: un correo no puede ir sin destinatario visible.
      const visibles = para.length > 0 ? para : [remitente];
      await conRegistro(registrar, 'AVISO_ADMIN', visibles.length + cc.length + cco.length, () =>
        transporte.sendMail({
          from: remitente,
          to: para.length > 0 ? para : remitente,
          ...(cc.length > 0 ? { cc } : {}),
          bcc: cco,
          subject: asunto,
          text: texto,
        }),
      );
    },
  };
}

const OPCIONES_COLA = {
  retryLimit: 0,
  expireInSeconds: 5 * 60,
  retentionSeconds: 24 * 60 * 60,
  deleteAfterSeconds: 24 * 60 * 60,
};

/** Como en cotizaciones.ts: dos workers que arrancan a la vez no fallan al crear la cola. */
async function asegurarCola(boss: PgBoss) {
  if (!(await boss.getQueue(COLA_ALERTAS_GASTO))) {
    const creada = await boss
      .createQueue(COLA_ALERTAS_GASTO, OPCIONES_COLA)
      .then(() => true)
      .catch(async (error: unknown) => {
        if (!(await boss.getQueue(COLA_ALERTAS_GASTO))) throw error;
        return false;
      });
    if (creada) return;
  }
  await boss.updateQueue(COLA_ALERTAS_GASTO, OPCIONES_COLA);
}

/**
 * La cola y su horario. Sin reintentos de pg-boss: la siguiente vuelta repite lo pendiente. Un
 * trabajo a la vez por worker, y el candado en la BD si hay dos (un despliegue), para no mandar
 * dos correos con las mismas alertas.
 */
export async function iniciarAlertasDeGasto(
  boss: PgBoss,
  bd: ClientePrisma,
  enviador: EnviadorAvisos,
  log: (texto: string) => void,
) {
  await asegurarCola(boss);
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
