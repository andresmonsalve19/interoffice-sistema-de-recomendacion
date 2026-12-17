/**
 * Retención de las conversaciones (context/12 B91, ADR-037): se guardan 90 días desde que se
 * crearon y después se borran, cada noche. Desde el día 90 el cliente ya no las ve ni las abre
 * (`HistorialService`); esto las quita de la BD.
 *
 * Borrar una conversación borra en cascada sus mensajes, recomendaciones, calificaciones del
 * cliente, la del evaluador y los casos de la memoria sacados de ella (ADR-029 §8, con
 * `caso.borrado` en la auditoría). Las cotizaciones y el uso de la IA quedan, sin la conversación
 * (`ON DELETE SET NULL`): son de la empresa y del gasto. No se toca una conversación cuya sesión
 * sigue abierta: alguien podría estar escribiendo en ella; se borra en una noche siguiente.
 *
 * En lotes cortos, cada uno en su transacción: primero el candado del asesor (como al suprimir un
 * cliente o crear un caso: borrar casos cambia la huella de la memoria, docs/03 §37) y después
 * las filas, con `SKIP LOCKED` para no esperar al evaluador. La auditoría lleva solo conteos y
 * los campos permitidos de cada caso, nunca el texto.
 */
import type { ClientePrisma } from '@interoffice/db';
import { cambiosAuditables } from '@interoffice/db/auditoria';
import { reportarError } from '@interoffice/shared/errores-remotos';
import {
  COLA_RETENCION_CONVERSACIONES,
  CRON_RETENCION_CONVERSACIONES,
  limiteBorradoHasta,
  SEGUIMIENTO_RIESGO_ASUMIDO,
  VERSIONES_AUTORIZACION_CON_SEGUIMIENTO,
  ZONA_RETENCION_CONVERSACIONES,
} from '@interoffice/shared';
import type { PgBoss } from 'pg-boss';

/** La marca de las sesiones de las evaluaciones (`IP_EVALUACION` de la API): no es una huella. */
const IP_EVALUACION = 'evaluacion';
import { sinAvisoKuma, type AvisarKuma } from '../aviso-kuma.js';

/** El panel calcula con este horario cuándo se borra cada caso (`fechaBorradoConversacion`). */
const CRON_RETENCION = CRON_RETENCION_CONVERSACIONES;

/** Conversaciones por transacción: corta, para no retener bloqueos. */
export const LOTE_RETENCION = 200;

/** Tope de lotes por vuelta: lo que falte sigue la noche siguiente. */
export const MAX_LOTES = 50;

/** El mismo candado que `bloquearAgente(tx, 'ASESOR')` en la API. */
const CANDADO_ASESOR = 'agente_ia:ASESOR';

export interface ResultadoRetencion {
  borradas: number;
  casosBorrados: number;
  /** Enlaces para cambiar la contraseña ya vencidos (ADR-038): no se guardan sin necesidad. */
  enlacesBorrados: number;
  /**
   * Datos del tablero de más de 90 días (ADR-043): cambios del carrito, clics en «Hablar con un
   * asesor» y búsquedas sin resultado. Los de una conversación borrada se van con ella.
   */
  datosTableroBorrados: number;
  /** Quedó trabajo para la noche siguiente (se llegó a `MAX_LOTES`). */
  pendiente: boolean;
}

/** Un lote: hasta `LOTE_RETENCION` conversaciones vencidas, borradas y auditadas juntas. */
async function borrarLote(
  bd: ClientePrisma,
  limite: Date,
  ahora: Date,
): Promise<{ borradas: number; casosBorrados: number }> {
  return bd.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${CANDADO_ASESOR}))`;
    const filas = await tx.$queryRaw<{ id: string }[]>`
      SELECT c.id FROM "Conversation" c
      LEFT JOIN "ClientSession" s ON s.id = c."clientSessionId"
      WHERE c."createdAt" < ${limite}
        AND NOT COALESCE(s."revokedAt" IS NULL AND s."expiresAt" > ${ahora}, false)
      ORDER BY c."createdAt", c.id
      LIMIT ${LOTE_RETENCION}
      FOR UPDATE OF c SKIP LOCKED`;
    if (filas.length === 0) return { borradas: 0, casosBorrados: 0 };
    const ids = filas.map((f) => f.id);
    const casos = await tx.successCase.findMany({
      where: { conversationId: { in: ids } },
      select: { id: true, agente: true, estado: true, conversationId: true, modelo: true },
      orderBy: { id: 'asc' },
    });
    // La cascada borra los casos con su conversación (ADR-029 §8).
    const { count } = await tx.conversation.deleteMany({ where: { id: { in: ids } } });
    await tx.auditLog.createMany({
      data: [
        ...casos.map(({ id, ...caso }) => {
          const { antes } = cambiosAuditables('SuccessCase', caso, null);
          return {
            actorId: null,
            accion: 'caso.borrado',
            entidad: 'SuccessCase',
            entidadId: id,
            ...(antes ? { antes } : {}),
          };
        }),
        {
          actorId: null,
          accion: 'conversaciones.retencion',
          entidad: 'Conversation',
          entidadId: null,
          // Solo conteos y la fecha de corte: ni ids de clientes ni texto.
          despues: {
            borradas: count,
            casosBorrados: casos.length,
            creadasAntesDe: limite.toISOString(),
          },
        },
      ],
    });
    return { borradas: count, casosBorrados: casos.length };
  });
}

/**
 * Borra las conversaciones creadas hace más de 90 días, en lotes. Cuenta desde la hora de la vuelta
 * programada, no desde el instante en que pg-boss toma el trabajo (segundos o un minuto después):
 * así borra justo lo que el panel anunció para hoy (`fechaBorradoConversacion`).
 */
export async function aplicarRetencion(
  bd: ClientePrisma,
  ahora: Date = new Date(),
): Promise<ResultadoRetencion> {
  const limite = limiteBorradoHasta(ahora.getTime());
  // Los enlaces vencidos primero: son pocos y no dependen de los lotes (Ley 1581, minimización).
  const { count: enlacesBorrados } = await bd.clientPasswordReset.deleteMany({
    where: { expiresAt: { lt: ahora } },
  });
  let borradas = 0;
  let casosBorrados = 0;
  for (let lote = 0; lote < MAX_LOTES; lote++) {
    const r = await borrarLote(bd, limite, ahora);
    borradas += r.borradas;
    casosBorrados += r.casosBorrados;
    if (r.borradas < LOTE_RETENCION) {
      const datosTableroBorrados = await borrarDatosTablero(bd, limite);
      return { borradas, casosBorrados, enlacesBorrados, datosTableroBorrados, pendiente: false };
    }
  }
  const datosTableroBorrados = await borrarDatosTablero(bd, limite);
  return { borradas, casosBorrados, enlacesBorrados, datosTableroBorrados, pendiente: true };
}

/**
 * Lo del tablero con el mismo corte de 90 días (ADR-043). Después de las conversaciones: si esto
 * falla, lo prometido por ADR-037 ya quedó hecho. Las visitas y el cupo del correo son contadores
 * sin datos de nadie y se quedan. La marca de cuándo una sesión empezó su carrito (ADR-044) se
 * quita con el mismo corte: la sesión se queda, pero ya no dice qué hizo el cliente.
 */
async function borrarDatosTablero(bd: ClientePrisma, limite: Date): Promise<number> {
  const viejos = { createdAt: { lt: limite } };
  const tablero = await Promise.all([
    bd.cartEvent.deleteMany({ where: viejos }),
    bd.contactClick.deleteMany({ where: viejos }),
    bd.searchMiss.deleteMany({ where: viejos }),
    bd.clientSession.updateMany({
      where: { carritoAt: { lt: limite } },
      data: { carritoAt: null },
    }),
    // La huella de la conexión de las sesiones sin uso en 90 días (ADR-045): la sesión queda,
    // sin decir desde dónde entró. Las de las evaluaciones llevan una marca, no una huella.
    bd.clientSession.updateMany({
      where: { ultimoUsoAt: { lt: limite }, ipHash: { notIn: ['', IP_EVALUACION] } },
      data: { ipHash: '' },
    }),
  ]);
  const desvinculados = await desvincularSinSeguimiento(bd);
  return tablero.reduce((suma, r) => suma + r.count, 0) + desvinculados;
}

/**
 * Quita el cliente y la conversación de los cambios del carrito y los clics que no tienen el
 * seguimiento comercial (ADR-045): de un cliente que no lo aceptó o lo retiró, o de antes de que
 * lo aceptara. Repara lo que una versión vieja del sistema (un despliegue a medias, una vuelta
 * atrás) haya guardado con nombre. Repetirla no cambia nada.
 */
async function desvincularSinSeguimiento(bd: ClientePrisma): Promise<number> {
  if (SEGUIMIENTO_RIESGO_ASUMIDO) return 0;
  const versiones = [...VERSIONES_AUTORIZACION_CON_SEGUIMIENTO];
  const [carrito, clics] = await Promise.all([
    bd.$executeRaw`
      UPDATE "CartEvent" e SET "clientId" = NULL, "conversationId" = NULL
      FROM "Client" cl
      WHERE cl.id = e."clientId"
        AND (cl."seguimientoVersion" IS NULL
          OR NOT (cl."seguimientoVersion" = ANY(${versiones}::text[]))
          OR e."createdAt" < cl."seguimientoAt")`,
    bd.$executeRaw`
      UPDATE "ContactClick" k SET "clientId" = NULL, "conversationId" = NULL
      FROM "Client" cl
      WHERE cl.id = k."clientId"
        AND (cl."seguimientoVersion" IS NULL
          OR NOT (cl."seguimientoVersion" = ANY(${versiones}::text[]))
          OR k."createdAt" < cl."seguimientoAt")`,
  ]);
  return carrito + clics;
}

const OPCIONES_COLA = {
  retryLimit: 0,
  expireInSeconds: 15 * 60,
  retentionSeconds: 24 * 60 * 60,
  deleteAfterSeconds: 24 * 60 * 60,
};

/** Como en cotizaciones.ts: dos workers que arrancan a la vez no fallan al crear la cola. */
async function asegurarCola(boss: PgBoss) {
  if (!(await boss.getQueue(COLA_RETENCION_CONVERSACIONES))) {
    const creada = await boss
      .createQueue(COLA_RETENCION_CONVERSACIONES, OPCIONES_COLA)
      .then(() => true)
      .catch(async (error: unknown) => {
        if (!(await boss.getQueue(COLA_RETENCION_CONVERSACIONES))) throw error;
        return false;
      });
    if (creada) return;
  }
  await boss.updateQueue(COLA_RETENCION_CONVERSACIONES, OPCIONES_COLA);
}

/**
 * La cola y su horario. Sin reintentos de pg-boss: lo que falte se borra la noche siguiente (los
 * lotes ya hechos quedan hechos). Un trabajo a la vez por worker; con dos (un despliegue), el
 * candado y `SKIP LOCKED` evitan que se pisen.
 *
 * Cada vuelta avisa a Kuma (docs/05 §9): «up» con los conteos, también si no había nada que
 * borrar, y «down» con el tipo del error. Si una noche no llega nada, Kuma avisa igual.
 */
export async function iniciarRetencionConversaciones(
  boss: PgBoss,
  bd: ClientePrisma,
  log: (texto: string) => void,
  avisar: AvisarKuma = sinAvisoKuma,
): Promise<void> {
  await asegurarCola(boss);
  await boss.work(COLA_RETENCION_CONVERSACIONES, { localConcurrency: 1 }, () =>
    vueltaDeRetencion(bd, log, avisar),
  );
  await boss.schedule(COLA_RETENCION_CONVERSACIONES, CRON_RETENCION, null, {
    tz: ZONA_RETENCION_CONVERSACIONES,
  });
}

/** Una vuelta del trabajo: nunca lanza, para que pg-boss no la reintente. */
export async function vueltaDeRetencion(
  bd: ClientePrisma,
  log: (texto: string) => void,
  avisar: AvisarKuma = sinAvisoKuma,
  ahora: Date = new Date(),
): Promise<void> {
  let estado: 'up' | 'down';
  let resumen: string;
  try {
    const r = await aplicarRetencion(bd, ahora);
    estado = 'up';
    resumen =
      `${r.borradas} conversaciones, ${r.casosBorrados} casos, ${r.enlacesBorrados} enlaces vencidos y ${r.datosTableroBorrados} datos del tablero borrados` +
      (r.pendiente ? '; sigue la noche siguiente.' : '.');
    if (r.borradas > 0 || r.enlacesBorrados > 0 || r.datosTableroBorrados > 0 || r.pendiente) {
      log(`[retencion] ${resumen}`);
    }
  } catch (error) {
    log(`[retencion] no se pudieron borrar las conversaciones viejas: ${nombreError(error)}`);
    reportarError(error, { cola: COLA_RETENCION_CONVERSACIONES });
    estado = 'down';
    resumen = `No se pudieron borrar: ${nombreError(error)}`;
  }
  // Fuera del try: un aviso que falla no se cuenta como un borrado que falló.
  await avisar(estado, resumen).catch((error: unknown) => {
    log(`[retencion] no se pudo avisar a Kuma: ${nombreError(error)}`);
  });
}

/** Solo el tipo y el código: el mensaje de la BD puede traer la URL con credenciales. */
function nombreError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const codigo = (error as { code?: unknown }).code;
  return typeof codigo === 'string' ? `${error.name} ${codigo}` : error.name;
}
